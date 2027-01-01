import { cachedEmbedding } from './ai-cache'
import { cleanLinks, linkIndex } from '../shared/links'
import type { Checkpoint } from './lease'
import { z } from 'zod'
import {
  type Extract,
  type OrganizationReview,
  currentOrganization,
  cardReview,
  cardInput,
  draftSchema,
  currentCardReview,
  duplicateQuestion,
  type CardReview,
  organizationReview,
  allowed,
  evidenceIndex,
  inCollection,
  uid,
  normalize,
  kinds,
  balance,
  related,
  active,
  eligible,
  note,
  type Note,
  type State,
  type Card,
} from '../shared/core'
import { completion, digestSection, type Digest } from './ingest'
import { ModelResponseError } from './job-errors'
import { excerpt, inputBytes, organizeTelegram, sample, type TelegramDraft } from './long-telegram'
import {
  change,
  files,
  hash,
  env,
  enabled,
  automatic,
  passageLayout,
  job,
  type Store,
  type Feature,
  type Work,
} from './db'
import { checkIndexTarget, routes, route, meter, vector, type Run, type Provider } from './meter'
import { consolidate, createArticle, isWiki, wikiEnabled, wikiHits, wikiMatch } from './wiki'
export { consolidate } from './wiki'
import { chunks, indexedText, type RankedPassage } from './passages'
export { chunks } from './passages'
export type Hit = { id: string; text: string }
export const topK = Math.max(1, Math.min(5, Number(env.AI_SEARCH_TOP_K || 5)))
export function passages(hits: Hit[]) {
  let left = Math.min(6000, Number(env.AI_MAX_CONTEXT_TOKENS || 6000))
  const out: Hit[] = []
  for (const h of hits) {
    if (out.some((x: Hit) => normalize(x.text).includes(normalize(h.text))) || !h.text.trim()) continue
    const text = Buffer.from(h.text).subarray(0, left).toString().replace(/�$/, '')
    left -= Buffer.byteLength(text)
    if (text) out.push({ id: h.id, text })
    if (left <= 0 || out.length >= topK) break
  }
  return out
}
export async function search(
  store: Store,
  s: State,
  run: Run,
  q: string,
  restricted: boolean,
  semantic: boolean = true,
) {
  let vec: number[] | null = null
  if (semantic && enabled(s, 'index'))
    try {
      vec = await run('index', q, vector, routes.embed, true)
    } catch {
      /* lexical fallback */
    }
  const rows = await store.rpc<RankedPassage[]>('find_notes', {
    q,
    vec: vec ? JSON.stringify(vec) : null,
    which: routes.embed,
    permitted_only: restricted,
    per_note: topK,
  })
  const term = normalize(q)
  const parsed = new Map<string, string[]>()
  const hits: (Hit & { score: number })[] = []
  for (const row of rows) {
    const n = note(s, row.id)
    if (!n || !active(n) || (restricted && !allowed(s, n))) continue
    let parts = parsed.get(n.id)
    if (!parts) {
      parts = chunks(n)
      parsed.set(n.id, parts)
      const literals = term ? parts.filter(text => normalize(text).includes(term)).slice(0, topK) : []
      for (const text of literals) hits.push({ id: n.id, text, score: row.score })
      if (!literals.length && row.part === null && parts[0])
        hits.push({ id: n.id, text: parts[0], score: row.score })
    }
    const text = indexedText(n, row, parts)
    if (text && !hits.some(hit => hit.id === n.id && hit.text === text))
      hits.push({ id: n.id, text, score: row.score })
  }
  return hits
}
export const answerSchema = z.object({
  answer: z.string(),
  citations: z.number().array(),
  supported: z.boolean(),
})
export async function ask(
  store: Store,
  q: string,
  advanced: boolean = false,
  id?: string,
  telegram: boolean = false,
  allowAI: boolean = true,
  adapter?: Run,
) {
  const { s, rev } = await store.read(),
    run = adapter || meter(store, s, rev)
  const ai = allowAI && enabled(s, 'ask') && (!id || allowed(s, note(s, id)))
  const found = await search(store, s, run, q, telegram || ai, ai)
  const n = id ? note(s, id) : undefined
  if (n && (allowed(s, n) || (!telegram && !ai && active(n))))
    found.unshift({ id: n.id, text: n.body.slice(0, 1800), score: 3 })
  const hits = passages(found)
  let answer = hits.length
    ? 'Matching passages · no generated claims'
    : 'Insufficient evidence. Save an open question?'
  if (ai && hits.length)
    try {
      const out = await run('ask', { q, hits }, answerSchema, route('ask', undefined, false, advanced))
      answer =
        out.supported &&
        out.citations.length &&
        out.citations.every((i: number) => Number.isInteger(i) && i > 0 && i <= hits.length)
          ? out.answer
          : 'Insufficient evidence. Save an open question?'
    } catch {
      answer += ' · AI unavailable, check usage or retry without Advanced'
    }
  if ((await store.read({ s, rev })).rev !== rev) throw Error('Refresh sources')
  return { answer, hits }
}
export async function evaluate(s: State, c: Card, text: string, run: Run) {
  if (!eligible(s, c) || !enabled(s, 'feedback')) throw Error('Feedback disabled')
  const out = await run(
    'feedback',
    {
      question: c.question,
      expected: c.answer,
      sources: c.sources,
      text,
    },
    answerSchema,
  ).catch((error: unknown) => {
    // A partial answer or truncated evidence cannot support a fair assessment.
    if (error instanceof Error && error.message === 'Context limit') return null
    throw error
  })
  if (!out) return 'This answer and its sources are too long for AI feedback. Compare with the saved answer.'
  return out.supported && out.citations.length && out.citations.every((i: number) => c.sources[i - 1])
    ? out.answer
    : 'Insufficient evidence.'
}
const organized = z.object({
  title: z.string(),
  type: z.enum(kinds),
  folder: z.string(),
  tags: z.string().array(),
  markdown: z.string(),
  summary: z.string(),
  questions: z.string().array(),
  review: z.boolean(),
  related: z.string().array(),
  candidate: z.string(),
  reason: z.string(),
})
const telegramMetadata = organized.omit({ markdown: true, questions: true })
const question = z.object({
  question: z.string(),
  answer: z.string(),
  quotes: z.string().array(),
  supported: z.boolean(),
  requiresAll: z.boolean(),
})
export async function generate(
  s: State,
  notes: Note[],
  advanced: boolean,
  run: Run,
  retryType?: Card['type'],
) {
  if (!enabled(s, 'cards') || notes.some((n: Note) => !allowed(s, n) || n.policy === 'Never'))
    throw Error('Restricted')
  const cross = notes.length > 1
  const type =
    retryType ??
    (advanced ? 'Transfer' : balance(s.generated, cross ? ['Application', 'Transfer'] : undefined))
  const bodies = notes.map((n) => n.body)
  const partial = inputBytes(bodies) > 20000
  const out = await run(
    'cards',
    {
      type,
      requiresAll: cross,
      language: s.prefs.language || 'source',
      notes: partial ? bodies.map((body) => sample(body, Math.floor(19000 / notes.length))) : bodies,
      ...(partial && { excerpts: true }),
    },
    question,
    route('cards', type, cross, advanced),
  )
  if (duplicateQuestion(out.question, s.cards) || duplicateQuestion(out.question, s.cardReviews ?? []))
    return s

  const flags: CardReview['flags'] = []
  if (!out.supported) flags.push('support')
  if (!out.question.trim() || !out.answer.trim()) flags.push('incomplete')
  else if (
    !cardInput.shape.question.safeParse(out.question).success ||
    !cardInput.shape.answer.safeParse(out.answer).success
  )
    flags.push('size')
  if (cross && !out.requiresAll) flags.push('sources')
  const sources = notes.map((n, i) => {
    const quote = out.quotes[i]
    return { id: n.id, v: n.v, quote: quote?.trim() && n.body.includes(quote) ? quote : '' }
  })
  if (notes.length !== out.quotes.length || sources.some((x) => !x.quote)) flags.push('quote')
  if (
    [...out.answer.matchAll(/\d+(?:[.,]\d+)*/g)].some(
      ([value]) => !sources.some((x) => x.quote.includes(value)),
    )
  )
    flags.push('number')

  const data = { type, question: out.question, answer: out.answer, sources }
  if (!flags.length) return change(s, { op: 'card', id: uid(), v: 0, data }, uid(), 'AI')
  const review = cardReview.parse({ ...data, id: uid(), epoch: s.epoch, advanced, flags })
  return { ...s, cardReviews: [...(s.cardReviews ?? []), review] }
}

export function decideCard(s: State, id: string, decision: 'approve' | 'retry', work: Work[]) {
  const review = s.cardReviews?.find((item) => item.id === id)
  if (!review || !enabled(s, 'cards') || !currentCardReview(s, review)) return
  const next = { ...s, cardReviews: s.cardReviews!.filter((item) => item.id !== id) }
  if (duplicateQuestion(review.question, s.cards)) return next
  const notes = review.sources.map((source) => note(s, source.id)!)
  if (decision === 'retry') {
    const retry = job(s, 'cards', notes, review.advanced, review.id)
    retry.payload = { ...(retry.payload as AIJob), retryCardType: review.type }
    work.push(retry)
    return next
  }
  // Attach the actual note shown for approval when the proposed quote did not match.
  const data = cardInput.safeParse({
    ...review,
    sources: review.sources.map((source, i) => ({ ...source, quote: source.quote || notes[i].body })),
  })
  if (!data.success) return
  return change(next, { op: 'card', id: uid(), v: 0, data: data.data }, uid(), 'AI')
}

function organizationRequest(s: State, n: Note, hits: Hit[]) {
  if (!allowed(s, n) || !enabled(s, 'organize')) throw Error('Restricted')
  const lookup = linkIndex(s)
  const evidence = cleanLinks(n.body, lookup)
  if (!evidence.trim()) throw Error('Missing evidence')
  const maintain = wikiEnabled(s, n)
  const found = hits.filter((h: Hit) => h.id !== n.id && allowed(s, note(s, h.id)))
  const ranked = maintain ? wikiHits(s, n, found) : found
  const candidates = passages(ranked).map((h: Hit) => {
    const target = note(s, h.id)!
    return maintain && isWiki(target) ? { ...h, wikiTitle: target.title } : h
  })
  const labelSources: Note[] = []
  for (const other of s.notes) {
    if (allowed(s, other)) labelSources.push(other)
    if (labelSources.length === 30) break
  }
  const labels = labelSources.map((other) => [other.folder, other.tags])
  return {
    original: s,
    lookup,
    labelSources,
    input: { title: n.title, body: evidence, candidates, labels },
  }
}
type OrganizationRequest = ReturnType<typeof organizationRequest>

// A library revision can also be a review, a pin or a background suggestion.
// Recheck every source used by this request, including inherited merge permissions.
function checkOrganization(s: State, original: State, n: Note, request?: OrganizationRequest) {
  const index = evidenceIndex(s)
  const current = index.notes.get(n.id)
  if (s.epoch !== original.epoch || !enabled(s, 'organize') || !allowed(s, current, index))
    throw Error('Permissions or version changed')
  if (current.v !== n.v) throw Error('Version changed')
  if (!request) return
  for (const { id } of request.input.candidates) {
    const candidate = index.notes.get(id)
    if (!allowed(s, candidate, index) || candidate.v !== note(original, id)?.v)
      throw Error('Permissions or version changed')
  }
  for (const source of request.labelSources) {
    const latest = index.notes.get(source.id)
    if (
      !allowed(s, latest, index) ||
      latest.folder !== source.folder ||
      JSON.stringify(latest.tags) !== JSON.stringify(source.tags)
    )
      throw Error('Permissions or version changed')
  }
}

// Leave room for the shared instructions and response schema. Optional context
// can be dropped, but the source and every label's permission check must agree.
function fitOrganizationInput(request: OrganizationRequest, input: OrganizationRequest['input']) {
  const limit = 12000
  let bytes = inputBytes(input)
  while (input.labels.length && bytes > limit) {
    // Subtract the serialized entry, excluding the outer JSON string quotes.
    bytes -= inputBytes(input.labels.pop()) - 2 + (input.labels.length ? 1 : 0)
    request.labelSources.pop()
  }
  while (input.candidates.length && inputBytes(input) > limit) input.candidates.pop()
  if (inputBytes(input) > limit) input.title = ''
}

export async function organize(s: State, n: Note, hits: Hit[], work: Work[], run: Run) {
  const request = organizationRequest(s, n, hits)
  fitOrganizationInput(request, request.input)
  const out = await run('organize', request.input, organized)
  return applyOrganization(s, n, request, out, work)
}

// Normalize decimal notation as text so long values never lose precision.
// Leave identifiers, dotted versions and ambiguous comma groupings intact.
function numericValue(raw: string) {
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw)) return raw
  const [whole, fraction] = raw.replaceAll(',', '').split('.')
  const decimals = fraction?.match(/^.*[1-9]/)?.[0]
  return decimals ? whole + '.' + decimals : whole
}

const measurement =
  /^(?:[%‰]|毫秒|秒|分钟|小时|公斤|千克|公里|米|厘米|万元|万|亿|元|(?:ms|milliseconds?|s|secs?|seconds?|min|mins|minutes?|h|hrs?|hours?|kg|g|km|cm|mm|m|mb|gb|tb|percent)\b)/i
const unitAliases: Record<string, string> = {
  percent: '%',
  millisecond: 'ms',
  second: 's',
  sec: 's',
  minute: 'min',
  hour: 'h',
  hr: 'h',
}

// Ordered Markdown lists can become bullets. Their markers are not source values.
function proseNumbers(text: string) {
  const prose = text
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^[ \t]*\d{1,3}[.)][ \t]+/gm, '')
    .replaceAll('**', '')
    .replaceAll('％', '%')
    .replaceAll('￥', '¥')
    .replaceAll('−', '-')
    // Exempt only the count phrase. The same sentence may contain real statistics.
    .replace(
      /(?:以下|下列|分为|分成|归纳为|总结为)[ \t]*\d+[ \t]*个?(?:要点|部分|方面|章节|点(?![钟半]))/g,
      ' ',
    )
    .replace(
      /(?:可(?:以)?|建议|不妨)(?:准备|列出|整理|挑选|选取)[ \t]*\d+(?:[ \t]*[-–—~～至到][ \t]*\d+)?[ \t]*个[ \t]*(?:(?:合规|可讲|典型|具体|相关|简短|代表性|常见)[、和]?){0,3}的?(?:案例|例子|问题|要点|故事)/g,
      ' ',
    )
    .replace(
      /\b(?:the following|divided into|split into) +\d+ +(?:points|parts|sections)\b/gi,
      ' ',
    )
    .replace(
      /\b(?:you (?:can|could)|consider|try) +(?:prepar(?:e|ing)|list(?:ing)?|choos(?:e|ing)) +\d+(?: *(?:[-–—]|to) *\d+)? +(?:examples|cases|questions|stories|points)\b/gi,
      ' ',
    )
  const values = []
  for (const match of prose.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const raw = match[0]
    const before = prose.slice(Math.max(0, match.index - 16), match.index)
    const after = prose.slice(match.index + raw.length, match.index + raw.length + 32)
    const currency = /(?:\bUS\$|\bS\$|[$€£¥]|\b(?:USD|SGD|CNY|EUR|GBP))[ \t]*$/i
    const prefix = before.match(currency)?.[0] ?? ''
    const suffix = after.match(/^[ \t]*(USD|SGD|CNY|EUR|GBP)\b/i)?.[1] ?? ''
    const sign = /(?<!\d)-$/.test(before.slice(0, before.length - prefix.length)) ? '-' : ''
    const unit = after.replace(/^[ \t]+/, '').match(measurement)?.[0].toLowerCase() ?? ''
    const value = !prefix && /[a-z]$/i.test(before) ? raw : numericValue(raw)
    values.push(
      sign +
        (prefix.trim() || suffix).toUpperCase() +
        value +
        (unitAliases[unit.replace(/s$/, '')] ?? unit),
    )
  }
  return values
}

function applyOrganization(
  s: State,
  n: Note,
  request: OrganizationRequest,
  out: z.infer<typeof organized>,
  work: Work[],
  notifyCapture = false,
  incomplete = false,
) {
  const { body: evidence, candidates } = request.input
  const flags: OrganizationReview['flags'] = []
  if (!out.title.trim()) flags.push('title')
  const organizedBody = [out.summary, out.markdown, ...out.questions.map((q: string) => '> ' + q)]
    .filter(Boolean)
    .join('\n\n')
  let body = cleanLinks(organizedBody, s === request.original ? request.lookup : linkIndex(s))
  if (!draftSchema.shape.body.safeParse(body).success) {
    flags.push('size')
    body = n.body
  }
  if (incomplete || !out.markdown.trim() || !body.trim()) flags.push('body')
  if (evidence.match(/```[\s\S]*?```/g)?.some((block) => !body.includes(block))) flags.push('code')
  const numbers = new Set(proseNumbers(body))
  if (proseNumbers(evidence).some((value) => !numbers.has(value))) flags.push('number')

  const title = draftSchema.shape.title.safeParse(out.title)
  const folder = draftSchema.shape.folder.safeParse(out.folder)
  const tags = draftSchema.shape.tags.safeParse([...new Set(out.tags)])
  if (!title.success || !folder.success || !tags.success) flags.push('metadata')
  const changes: OrganizationReview['changes'] = {
    title: title.data?.trim() ? title.data : n.title,
    body: body.trim() ? body : n.body,
    folder: !folder.success || isWiki(n) || inCollection(out.folder, 'Wiki') ? n.folder : folder.data,
    type: out.type,
    tags: tags.data ?? n.tags,
    policy:
      n.policy !== 'Never' && out.review && out.type === 'Knowledge' && s.prefs.cards ? 'Generate' : n.policy,
  }
  const matches = candidates.filter((h, i) =>
    (out.related.includes(h.id) || h.id === out.candidate) && candidates.findIndex(c => c.id === h.id) === i,
  )
  const proposal = { changes, matches, reason: out.reason, notifyCapture }
  if (!flags.length) return saveOrganization(s, n, proposal, work)

  const review = organizationReview.parse({
    ...proposal,
    id: uid(),
    target: n.id,
    v: n.v,
    epoch: s.epoch,
    flags,
    sources: candidates.map(({ id }) => ({ id, v: note(s, id)!.v })),
    labels: request.labelSources.map((source) => source.id),
  })
  return { ...s, organizationReviews: [...(s.organizationReviews ?? []), review] }
}

function saveOrganization(
  s: State,
  n: Note,
  proposal: Pick<OrganizationReview, 'changes' | 'matches' | 'reason' | 'notifyCapture'>,
  work: Work[],
) {
  const next = change(
    s,
    {
      op: 'save',
      id: n.id,
      v: n.v,
      data: { ...n, ...proposal.changes },
    },
    uid(),
    'AI',
  )
  const m = note(next, n.id)!
  if (!allowed(next, m)) return next
  const update = wikiEnabled(s, n) && m.type !== 'Open question'
  const exact = update ? wikiMatch(next, m.title) : []
  const targets = new Set<string>()
  if (exact.length === 1 && allowed(next, exact[0])) targets.add(exact[0].id)
  for (const h of proposal.matches) {
    const target = note(next, h.id)!
    if (update && isWiki(target) && !(exact.length > 1 && exact.includes(target))) targets.add(h.id)
    else
      next.suggestions.push({
        a: target.id,
        av: target.v,
        b: m.id,
        bv: m.v,
        quotes: [h.text, m.body],
        proposal: m.body,
        reason: proposal.reason,
      })
  }
  if (update) {
    for (const id of targets) {
      if (!next.dismissed.includes([id, m.id].sort().join()))
        work.push(job(next, 'wiki', [note(next, id)!, m]))
    }
    if (!targets.size && !exact.length && m.type === 'Knowledge') work.push(job(next, 'wiki', [m]))
  }
  automatic(next, m, work, false)
  if (proposal.notifyCapture) work.push(...completion(next, m, 'organized', work))
  return next
}

export function decideOrganization(s: State, id: string, decision: 'approve' | 'retry', work: Work[]) {
  const review = s.organizationReviews?.find((item) => item.id === id)
  if (!review || !enabled(s, 'organize') || !currentOrganization(s, review)) return
  const n = note(s, review.target)!
  if (decision === 'approve') return saveOrganization(s, n, review, work)

  const retry = job(s, 'organize', [n], false, review.id)
  if (review.notifyCapture) retry.payload = { ...(retry.payload as AIJob), notifyCapture: true }
  work.push(retry)
  return { ...s, organizationReviews: s.organizationReviews!.filter((item) => item.id !== id) }
}
type IndexCursor = { model: string; layout?: number; next: number }
export async function indexNote(
  store: Store,
  n: Note,
  run: Run,
  epoch: number,
  cursor?: IndexCursor,
  saved?: (cursor: IndexCursor, total: number) => Promise<void>,
  pending = new Map<string, Promise<string>>(),
) {
  const model = routes.embed,
    owner = store.o
  const parts = chunks(n)
  // A model change invalidates the cursor. Note version and permissions are
  // checked on every claim and again by save_chunk.
  const start = cursor?.model === model && cursor.layout === passageLayout ? cursor.next : 0
  const end = Math.min(parts.length, start + 3)
  let primary = ''
  async function savePart(part: number, digest: string, shared?: string) {
    const embedding =
      shared ||
      (await cachedEmbedding(store, model, digest)) ||
      JSON.stringify(await run('index', parts[part], vector, model, true))
    const { error } = await store.db.rpc('save_chunk', {
      o: owner,
      doc: n.id,
      version: n.v,
      idx: part,
      total: parts.length,
      which: model,
      digest,
      vec: embedding,
    })
    if (error) {
      checkIndexTarget((await store.read()).s, n, epoch)
      throw Error('Database unavailable')
    }
    return embedding
  }
  async function saveShared(part: number) {
    const digest = hash(parts[part])
    const key = owner + ':' + model + ':' + digest
    // Wait for one successful save before sharing. Every follower still writes
    // through save_chunk, which checks its own note version and access.
    while (pending.has(key)) {
      const shared = await pending.get(key)!.catch(() => undefined)
      if (shared) return savePart(part, digest, shared)
      // A failed leader releases the key. Only one waiter can take its place.
    }
    const saving = savePart(part, digest)
    pending.set(key, saving)
    try {
      return await saving
    } finally {
      pending.delete(key)
    }
  }
  for (let part = start; part < end; part++) {
    const embedding = await saveShared(part)
    if (!part) primary = embedding
    await saved?.({ model, layout: passageLayout, next: part + 1 }, parts.length)
  }
  if (end < parts.length) return { model, layout: passageLayout, next: end }
  // Keep vectors out of job payloads, even across a retry of the final search.
  if (start) {
    primary = (await cachedEmbedding(store, model, hash(parts[0]))) || ''
    if (!primary) {
      checkIndexTarget((await store.read()).s, n, epoch)
      throw Error('Stale chunk')
    }
  }
  return primary
}

async function suggestRelated(
  store: Store,
  target: Note,
  epoch: number,
  vec: string,
  snapshot: { s: State; rev: number },
) {
  // A concurrent save can change a match, dismiss a suggestion or revoke access.
  // Recompute against the latest snapshot without embedding the note again.
  retry: for (let attempt = 0; attempt < 3; attempt++) {
    snapshot = await store.read(snapshot)
    const { s, rev } = snapshot
    const n = checkIndexTarget(s, target, epoch)
    const hits = await store.rpc<RankedPassage[]>('find_notes', {
      per_note: 1,
      q: n.body.slice(0, 500),
      vec,
      which: routes.embed,
      permitted_only: true,
    })
    for (const h of hits) {
      const m = note(s, h.id)
      if (
        !allowed(s, m) ||
        m.id === n.id ||
        h.score < 0.72 ||
        s.dismissed.includes([m.id, n.id].sort().join()) ||
        s.suggestions.some(
          (x: State['suggestions'][number]) => [x.a, x.b].includes(m.id) && [x.a, x.b].includes(n.id),
        )
      )
        continue
      const quote = h.part === null ? chunks(m)[0] : indexedText(m, h, chunks(m))
      if (!quote) continue
      const suggestion = {
        a: m.id,
        b: n.id,
        av: m.v,
        bv: n.v,
        reason: 'Similar passage · compare for overlap or disagreement',
        quotes: [quote, chunks(n)[0]],
        proposal: n.body,
      }
      if (await store.commit(rev, { ...s, suggestions: [...s.suggestions, suggestion] })) return
      continue retry
    }
    return
  }
  checkIndexTarget((await store.read()).s, target, epoch)
  throw Error('Library changed during indexing')
}

const classification = z.object({ type: z.enum(kinds) })

// Sample both ends of long notes so conclusions are represented. Bound the
// sample by UTF-8 bytes and remove import metadata from the model input.
function typeEvidence(n: Note) {
  const text = n.body.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim()
  if (inputBytes(text) <= 12000) return { title: n.title, text }
  return {
    title: n.title,
    beginning: excerpt(text, 8000),
    ending: excerpt(text, 4000, true),
  }
}

export type AIJob = {
  retryCardType?: Card['type']
  manualRetry?: string
  organizationKey?: string
  cursor?: IndexCursor
  digest?: Digest
  completedDigest?: string
  split?: boolean
  telegramDraft?: TelegramDraft
  notifyCapture?: boolean
  ids: string[]
  versions: number[]
  epoch: number
  f: Feature
  advanced: boolean
}

// Only the authenticated failed-to-ready transition issues a new retry ID.
// Queue redelivery and lease recovery retain the same ID.
export function manualOrganizationRetry(s: State, p: AIJob) {
  if (p.f !== 'organize' || p.epoch !== s.epoch || !enabled(s, 'organize') || !p.ids.length) return
  for (const [i, id] of p.ids.entries()) {
    const n = note(s, id)
    if (!allowed(s, n) || n.v !== p.versions[i]) return
  }
  return { ...p, manualRetry: uid() }
}

export async function processAI(
  store: Store,
  p: AIJob,
  provider?: Provider,
  checkpoint?: Checkpoint,
  pending?: Map<string, Promise<string>>,
): Promise<AIJob | undefined> {
  const { s, rev } = await store.read()
  const notes = p.ids.map((id: string) => note(s, id)!)
  if (
    s.epoch !== p.epoch ||
    !enabled(s, p.f) ||
    notes.some((n: Note, i: number) => !allowed(s, n) || n.v !== p.versions[i])
  ) {
    if (p.f === 'organize' && p.manualRetry) throw Error('Permissions or version changed')
    return
  }
  const n = notes[0]
  if (p.f === 'organize' && s.organizationReviews?.some((item) => item.target === n.id)) return
  const retry = {
    manualRetry: p.manualRetry,
    previousKey: p.organizationKey,
    rememberKey: async (key: string) => {
      if (p.organizationKey !== key)
        await checkpoint?.('Prepared organization request', { ...p, organizationKey: key })
    },
  }
  const run = meter(store, s, rev, provider, {
    indexTarget: p.f === 'index' ? n : undefined,
    ...retry,
    organization: p.f === 'organize' ? (latest) => checkOrganization(latest, s, n) : undefined,
  })
  const work: Work[] = []
  if (!p.cursor && !p.digest && !p.telegramDraft) await checkpoint?.('Checked note permissions')
  if (p.f === 'wiki') {
    const source = notes[1] ?? n
    if (!wikiEnabled(s, source) || (notes[1] && !isWiki(n))) return
    let evidence = source.body
    if (!notes[1] && p.digest) {
      const digest = await digestSection(run, source.body, p.digest, 'wiki')
      if (typeof digest !== 'string') return { ...p, digest }
      evidence = digest
    }
    let next: State
    try {
      next = notes[1]
        ? await consolidate(s, n, source, run)
        : await createArticle(s, source, run, work, evidence)
    } catch (error) {
      // The meter checks the serialized request before reserving funds. Only
      // pay for section digests when the complete creation request cannot fit.
      if (notes[1] || !(error instanceof Error) || error.message !== 'Context limit') throw error
      if (!p.digest) return { ...p, digest: { offset: 0, parts: [] } }
      // The evidence still cannot fit. Don't publish from a partial source.
      return
    }
    if (next === s && !work.length) return
    const article = notes[1] ? note(next, n.id)! : next.notes[0]
    if (next !== s && (!notes[1] || article.v !== n.v)) automatic(next, article, work, false)
    await checkpoint?.('Prepared Wiki changes')
    if (!(await store.commit(rev, next, work))) throw Error('Version changed')
    return
  }
  if (p.f === 'classify') {
    const { type } = await run('classify', typeEvidence(n), classification)
    if (type === n.type) return
    await checkpoint?.('Selected note type')
    const next = change(s, { op: 'setType', id: n.id, v: n.v, type }, uid(), 'AI classification')
    if (!(await store.commit(rev, next))) throw Error('Version changed')
    return
  }
  if (p.f === 'index') {
    const vec = await indexNote(
      store,
      n,
      run,
      p.epoch,
      p.cursor,
      async (cursor: IndexCursor, total: number) => {
        await checkpoint?.('Indexed ' + cursor.next + ' of ' + total + ' passages', {
          ...p,
          cursor,
        })
      },
      pending,
    )
    if (typeof vec !== 'string') return { ...p, cursor: vec }
    if (vec) await suggestRelated(store, n, p.epoch, vec, { s, rev })
    return
  }
  if (p.f === 'cards' && !p.retryCardType && notes.length === 1 && !p.advanced && n.policy === 'Generate') {
    const other = related(s, n).find((x: Note) => allowed(s, x) && x.policy === 'Generate')
    if (other) notes.push(other)
  }
  let evidence = n
  let completedDigest = p.completedDigest
  if (p.f === 'organize' && n.author === 'Source extraction') {
    const source = s.extracts?.find((x: Extract) => x.capture === n.id)
    const caption = n.history.at(-1)?.body
    if (source && (source.file.size > 6000 || caption === n.body)) {
      if (completedDigest === undefined) {
        const blob = await files(store, source.file.id)
        if (blob.size !== source.file.size || blob.size > 350000) throw Error('Invalid extracted source')
        const text = await blob.text()
        const digest = source.file.size > 6000 ? await digestSection(run, text, p.digest) : text
        if (typeof digest !== 'string') return { ...p, digest }
        completedDigest = digest
      }
      evidence = {
        ...n,
        body: [caption, source.author, source.published, completedDigest].filter(Boolean).join('\n\n'),
      }
    }
  }
  if (p.f === 'organize') {
    // Keep the existing checkpoint format for running Telegram jobs. The same
    // section workflow also protects long pasted, imported and extracted notes.
    const body = cleanLinks(evidence.body, linkIndex(s))
    let assembled: string | undefined
    if (p.telegramDraft || p.split || inputBytes(body) > 6000) {
      if (!body.trim()) throw Error('Missing evidence')
      const result = await organizeTelegram(run, body, p.telegramDraft)
      if (typeof result !== 'string')
        return {
          ...p,
          digest: undefined,
          completedDigest,
          telegramDraft: result,
          manualRetry: undefined,
          organizationKey: undefined,
        }
      assembled = result
    }
    const hits = await search(store, s, run, evidence.body.slice(0, 500), true)
    const request = organizationRequest(s, evidence, hits)
    let base = { s, rev }
    const organization = (latest: State, revision: number) => {
      checkOrganization(latest, s, n, request)
      base = { s: latest, rev: revision }
    }
    const send = meter(store, s, rev, provider, { organization, ...retry })
    // Keep the complete original evidence in request for preservation checks.
    // Only the final metadata call uses excerpts and optional context is trimmed first.
    const input =
      assembled === undefined
        ? request.input
        : {
            ...request.input,
            task: 'telegram-metadata',
            body: sample(assembled, 6000),
            headings: p.telegramDraft!.headings,
          }
    fitOrganizationInput(request, input)
    const out =
      assembled === undefined
        ? await send('organize', input, organized).catch((error: unknown) => {
            if (error instanceof ModelResponseError && error.reason === 'length') return null
            throw error
          })
        : {
            ...(await send('organize', input, telegramMetadata).catch((error: unknown) => {
              if (!(error instanceof ModelResponseError)) throw error
              // Keep the assembled passages for review even if the final title
              // and classification could not be generated.
              return {
                title: '',
                type: n.type,
                folder: n.folder,
                tags: n.tags,
                summary: '',
                review: false,
                related: [],
                candidate: '',
                reason: '',
              }
            })),
            markdown: assembled,
            questions: [],
          }
    // A truncated single response cannot be recovered by replaying the same
    // request. Start the section workflow once on the next lease.
    if (!out)
      return {
        ...p,
        digest: undefined,
        completedDigest,
        split: true,
        manualRetry: undefined,
        organizationKey: undefined,
      }
    // Retry only the version-checked save. Never rerun the model or carry
    // follow-up jobs from a rejected write into a newer library snapshot.
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) {
        const latest = await store.read()
        organization(latest.s, latest.rev)
      }
      const jobs: Work[] = []
      if (base.s.organizationReviews?.some((item) => item.target === n.id)) return
      const next = applyOrganization(
        base.s,
        note(base.s, n.id)!,
        request,
        out,
        jobs,
        p.notifyCapture,
        p.telegramDraft?.incomplete,
      )
      if (!attempt) await checkpoint?.('Prepared note changes')
      if (await store.commit(base.rev, next, jobs)) return
    }
    throw Error('Version changed')
  }
  if (p.f !== 'cards') throw Error('Restricted')
  const next = await generate(s, notes, p.advanced, run, p.retryCardType)
  if (next === s) return
  await checkpoint?.('Prepared note changes')
  if (!enabled(next, p.f) || !(await store.commit(rev, next, work))) throw Error('Version changed')
}
