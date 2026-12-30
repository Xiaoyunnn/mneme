import { join } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'

// Return at most one raster per lease. The worker checkpoints its transcription
// before asking for the next page, so retries never have to start OCR from zero.
export async function readPdf(bytes: Buffer, pages: Record<number, string>, scan: boolean) {
  if (bytes.length > 4_000_000 || !bytes.subarray(0, 5).equals(Buffer.from('%PDF-')))
    throw Error('Invalid PDF')
  const root = join(process.env.LAMBDA_TASK_ROOT || process.cwd(), 'node_modules', 'pdfjs-dist')
  const task = getDocument({
    cMapUrl: join(root, 'cmaps/'),
    standardFontDataUrl: join(root, 'standard_fonts/'),
    wasmUrl: join(root, 'wasm/'),
    iccUrl: join(root, 'iccs/'),
    data: Uint8Array.from(bytes),
    useWorkerFetch: false,
    useSystemFonts: false,
    verbosity: 0,
    maxImageSize: 16_000_000,
    disableAutoFetch: true,
    disableFontFace: true,
  })
  try {
    const doc = await task.promise
    if (doc.numPages > 100) throw Error('PDF page limit')
    const blocks: string[] = []
    let pageToScan = 0,
      missing = 0,
      length = 0,
      readable = false
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      let text = pages[i]
      if (text === undefined) {
        const content = await page.getTextContent()
        text = content.items
          .map((item: (typeof content.items)[number]) =>
            'str' in item ? item.str + (item.hasEOL ? '\n' : '') : '',
          )
          .join('')
          .trim()
        const sparse =
          text.length < 60 &&
          (await page.getOperatorList()).fnArray.some(
            (op: number) => op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject,
          )
        if (sparse) {
          if (scan && !pageToScan) pageToScan = i
          missing++
        }
      }
      length += Buffer.byteLength(text)
      if (length > 350000) throw Error('PDF text limit')
      if (text.trim()) readable = true
      blocks.push('## Page ' + i + '\n\n' + (text || '[No readable text]'))
      page.cleanup()
    }
    const text = blocks.join('\n\n')
    if (pageToScan && !/#private\b/i.test(text)) {
      const page = await doc.getPage(pageToScan)
      const size = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: Math.min(3, 1800 / Math.max(size.width, size.height)) })
      if (!(viewport.width >= 1 && viewport.height >= 1)) throw Error('Invalid page')
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
      await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise
      return { scan: { page: pageToScan, bytes: canvas.toBuffer('image/jpeg', 88) } } as const
    }
    if (!readable) throw Error(missing ? 'Scan needs OCR' : 'No readable PDF text')
    return {
      text: (missing ? '[Scanned content omitted on ' + missing + ' page(s)]\n\n' : '') + text,
    } as const
  } finally {
    await task.destroy()
  }
}
