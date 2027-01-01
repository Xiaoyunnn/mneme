import { excerpt, inputBytes } from './long-telegram'
import { ModelResponseError } from './job-errors'
import type { Checkpoint } from './lease'
import { z } from 'zod'
import {
  type Capture,
  draftSchema,
  allowed,
  note,
  uid,
  type State,
  type Note,
  type Extract,
} from '../shared/core'
import { automatic, change, enabled, files, type Store, type Work } from './db'
import { meter, type Provider, type Run } from './meter'
import { analyzeImage, transcribe } from './extract/image'

export type Extraction = {
  id: string
  v: number
  epoch: number
  kind: Extract['kind']
  telegram: boolean
  pages?: Record<number, string>
}

function firstLink(body: string) {
  return body.match(/https?:\/\/[^\s<>"'，。]+/iu)?.[0].replace(/[.,;!?)\]]+$/, '')
}

function sourceKind(s: State, n: Note) {
  const file = n.files[0]
  if (file?.mime === 'application/pdf' && s.prefs.pdfExtract) return 'pdf'
  if (file?.mime.startsWith('image/') && enabled(s, 'vision')) return 'image'
  if (s.prefs.webExtract && firstLink(n.body)) return 'article'
}

export function completion(
  s: State,
  n: Note,
  stage: 'extracted' | 'organized' | 'failed',
  jobs: Work[] = [],
): Work[] {
  if (
    !s.prefs.telegram ||
    !s.prefs.notifyCapture ||
    !allowed(s, n) ||
    !s.captures.some((c: Capture) => c.id === n.id && c.source.startsWith('Telegram'))
  )
    return []
  return [
    {
      kind: 'notice',
      key: 'notice:' + n.id + ':' + n.v + ':' + stage,
      payload: {
        id: n.id,
        v: n.v,
        epoch: s.epoch,
        stage,
        cmd: 'notice',
        text: '',
        after: jobs.filter((j: Work) => j.kind === 'ai').map((j: Work) => j.key),
      },
    },
  ]
}

function followup(s: State, n: Note, work: Work[], telegram: boolean, extracted: boolean) {
  const jobs: Work[] = []
  automatic(s, n, jobs, true)
  if (telegram && s.prefs.notifyCapture) {
    const organize = jobs.find(
      (j: Work) => j.kind === 'ai' && (j.payload as { f: string }).f === 'organize',
    )
    if (organize) organize.payload = { ...(organize.payload as object), notifyCapture: true }
    else if (extracted) jobs.push(...completion(s, n, 'extracted', jobs))
  }
  work.push(...jobs)
  return jobs.some((j: Work) => j.kind === 'ai')
}

// Called inside the same CAS transaction as the original capture. No network I/O here.
export function planCapture(s: State, n: Note, work: Work[], telegram: boolean = false) {
  if (!allowed(s, n) || n.path || (telegram && !s.prefs.telegram)) return false
  const kind = sourceKind(s, n)
  if (!kind) return followup(s, n, work, telegram, false)
  const payload: Extraction = { id: n.id, v: n.v, epoch: s.epoch, kind, telegram }
  work.push({ kind: 'extract', key: 'extract:' + n.id + ':' + n.v, payload })
  return true
}

export function afterWebSave(
  s: State,
  n: Note,
  work: Work[],
  source: string | undefined,
  fresh: boolean,
) {
  if (source === 'Obsidian') return
  if (fresh && source === 'Web') planCapture(s, n, work)
  else automatic(s, n, work, fresh && !!s.prefs.organizeManual)
}

export function eligibleExtraction(s: State, p: Extraction) {
  const n = note(s, p.id)
  if (
    !allowed(s, n) ||
    n.v !== p.v ||
    s.epoch !== p.epoch ||
    (p.telegram && !s.prefs.telegram) ||
    s.extracts?.some((x: Extract) => x.capture === p.id) ||
    sourceKind(s, n) !== p.kind
  )
    return
  return n
}

export type ArticleReader = (
  url: string,
  guard: () => Promise<void>,
) => Promise<{
  title: string
  url: string
  text: string
  author?: string
  published?: string
}>
const fetchArticle: ArticleReader = async (url: string, guard: () => Promise<void>) => {
  const { article } = await import('./extract/web')
  return article(url, undefined, undefined, guard)
}

export async function processExtraction(
  store: Store,
  p: Extraction,
  provider?: Provider,
  web: ArticleReader = fetchArticle,
  checkpoint?: Checkpoint,
) {
  let snapshot = await store.read()
  const { s, rev } = snapshot
  const n = eligibleExtraction(s, p)
  if (!n) return
  if (!p.pages) await checkpoint?.('Checked source permissions')
  async function guard() {
    snapshot = await store.read(snapshot)
    if (!eligibleExtraction(snapshot.s, p)) throw Error('Permissions or version changed')
  }
  const run = meter(store, s, rev, provider)
  let result: Pick<Extract, 'title' | 'author' | 'published' | 'url'> & { text: string }
  if (p.kind === 'article') result = await web(firstLink(n.body)!, guard)
  else {
    const file = n.files[0]
    const blob = await files(store, file.id)
    if (!blob.size || blob.size !== file.size || blob.size > 4_000_000) throw Error('Invalid attachment')
    const bytes = Buffer.from(await blob.arrayBuffer())
    if (!p.pages) await checkpoint?.('Read attachment')
    if (p.kind === 'image') result = await analyzeImage(run, bytes, file.mime, n.body)
    else {
      const { readPdf } = await import('./extract/pdf')
      const pdf = await readPdf(bytes, p.pages || {}, enabled(s, 'ocr'))
      if (pdf.scan) {
        const { page, bytes } = pdf.scan
        const text = await transcribe(run, bytes, page)
        return { ...p, pages: { ...p.pages, [page]: text } }
      }
      result = { title: n.title || file.name.slice(0, 500), text: pdf.text }
    }
  }
  const { text, ...metadata } = result
  const clean = text.replaceAll('\0', '').trim()
  const size = Buffer.byteLength(clean)
  if (!size || size > 350000) throw Error('Source text limit')
  const id = uid()
  const file = { id, name: p.kind + '-' + n.id + '.txt', mime: 'text/plain' as const, size }
  const preview = utf8Prefix(clean, 6000)
  const previewBody = [
    n.body,
    metadata.author,
    metadata.published,
    preview,
    size > 6000 ? 'Full text available in Original captures.' : '',
  ]
    .filter(Boolean)
    .join('\n\n')
  const data = {
    ...n,
    title: metadata.title || n.title,
    // The full extraction is stored separately. Preserve a long caption
    // intact when adding the preview would overflow the working note.
    body: draftSchema.shape.body.safeParse(previewBody).success ? previewBody : n.body,
    allow: n.allow && !/#private\b/i.test(clean),
  }
  await guard()
  await checkpoint?.('Extracted text')
  const storage = store.db.storage.from('attachments')
  const path = store.o + '/' + id
  const { error } = await storage.upload(path, Buffer.from(clean), {
    contentType: file.mime,
    upsert: false,
  })
  if (error) throw Error('Extraction storage unavailable')
  // A concurrent unrelated sync can change the vault revision. Rebase only when
  // this capture, its permissions, and its version still match.
  let committed = false
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const latest = await store.read(snapshot)
      if (!eligibleExtraction(latest.s, p)) return
      const next = change(latest.s, { op: 'save', id: n.id, v: n.v, data }, uid(), 'Source extraction')
      ;(next.extracts ??= []).push({ capture: n.id, kind: p.kind, at: Date.now(), file, ...metadata })
      const work: Work[] = []
      followup(next, note(next, n.id)!, work, p.telegram, true)
      if (await store.commit(latest.rev, next, work)) {
        committed = true
        return
      }
    }
    throw Error('Conflict')
  } finally {
    // Never remove an object when the commit succeeded but its response was lost.
    if (!committed && !(await store.read()).s.extracts?.some((x: Extract) => x.file.id === id))
      await storage.remove([path])
  }
}

// A streaming decode leaves an incomplete multibyte character for the next slice.
function utf8Prefix(text: string, bytes: number) {
  return new TextDecoder().decode(Buffer.from(text).subarray(0, bytes), { stream: true })
}

export type Digest = { offset: number; parts: string[]; level?: string }
const sectionSchema = z.object({ digest: z.string() })

// Each paid section is checkpointed between leases. Reduce groups of digests
// again when the complete set would not fit in the final organization request.
export async function digestSection(
  run: Run,
  source: string,
  state: Digest = { offset: 0, parts: [] },
  feature: 'organize' | 'wiki' = 'organize',
) {
  const input = state.level ?? source
  const remaining = input.slice(state.offset)
  const prefix = excerpt(remaining, 11000)
  const boundary = prefix.lastIndexOf('\n\n')
  const chunk =
    prefix.length < remaining.length && boundary > prefix.length / 2 ? prefix.slice(0, boundary + 2) : prefix
  if (!chunk) throw Error('Empty section')
  const result = await run(
    feature,
    {
      task: 'section-only',
      section: state.parts.length + 1,
      text: chunk,
      instruction:
        feature === 'wiki'
          ? 'Keep concise verbatim passages with their conditions, exceptions and conflicting claims.'
          : 'Return a concise digest under 400 characters, retaining page references.',
    },
    sectionSchema,
  ).catch((error: unknown) => {
    if (!(error instanceof ModelResponseError)) throw error
    return { digest: '' }
  })
  // Keep usable digests intact. An empty result must not erase the passage.
  const offset = state.offset + chunk.length,
    parts = [...state.parts, result.digest.trim() || chunk]
  if (offset < input.length) return { ...state, offset, parts }
  const joined = parts.join('\n\n')
  // If another reduction would make little progress, hand the complete result
  // to the long-note organizer instead of paying for an unbounded loop.
  const bytes = inputBytes(joined)
  if (bytes > (feature === 'wiki' ? 15000 : 6000) && bytes < inputBytes(input) * 0.8)
    return { offset: 0, parts: [], level: joined }
  return joined
}
