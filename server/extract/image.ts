import { z } from 'zod'
import type { Asset } from '../../shared/core'
import type { Run } from '../meter'

const analysis = z.object({
  title: z.string(),
  transcription: z.string(),
  observations: z.string(),
  interpretation: z.string(),
  uncertainty: z.string(),
})
export function matchesImage(bytes: Buffer, mime: Asset['mime']) {
  const signature = bytes.subarray(0, 12).toString('hex')
  return (
    (mime === 'image/png' && signature.startsWith('89504e470d0a1a0a')) ||
    (mime === 'image/jpeg' && signature.startsWith('ffd8ff')) ||
    (mime === 'image/webp' && /^52494646.{8}57454250/.test(signature))
  )
}
export async function analyzeImage(run: Run, bytes: Buffer, mime: Asset['mime'], caption: string) {
  if (!matchesImage(bytes, mime)) throw Error('Invalid image')
  const data = await run('vision', { bytes, mime, caption: caption.slice(0, 4000) }, analysis)
  if (!data.transcription.trim() && !data.observations.trim()) throw Error('No image evidence')
  const text = [
    ['Visible text', data.transcription],
    ['Observations', data.observations],
    ['AI interpretation', data.interpretation],
    ['Unclear details', data.uncertainty],
  ]
    .filter(([, value]: string[]) => value.trim())
    .map(([key, value]: string[]) => '## ' + key + '\n\n' + value)
    .join('\n\n')
  return { text, title: data.title.trim().slice(0, 500) || 'Image analysis' }
}
export async function transcribe(run: Run, bytes: Buffer, page: number) {
  const data = await run(
    'ocr',
    { bytes, mime: 'image/jpeg', caption: 'Page ' + page },
    z.object({ text: z.string() }),
  )
  return data.text.trim()
}
