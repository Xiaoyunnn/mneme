import { applyLinkEdits, cleanLinks, linkEdits, linkIndex, normalize, type LinkEdit } from './links'
export { normalize } from './links'
import { z } from 'zod'
import { dateChrono, defineScheduler, Rating, State as CardState } from 'ts-fsrs'
import {
  schedulerDesiredRetentionMiddleware,
  schedulerLearningStepsMiddleware,
  schedulerMaximumIntervalMiddleware,
  schedulerMonotonicIntervalMiddleware,
  schedulerScheduledDaysMiddleware,
  schedulerStatsMiddleware,
} from 'ts-fsrs/middlewares'
import { FSRS6Model, FSRS6_DEFAULT_WEIGHTS } from 'ts-fsrs/models/fsrs-6'

export const kinds = [
  'Knowledge',
  'Experience',
  'Reference',
  'Idea',
  'Open question',
  'Reflection',
  'Decision',
] as const
export const types = ['Recognition', 'Recall', 'Understanding', 'Application', 'Transfer'] as const
export type Kind = (typeof types)[number]
export const weights = [2, 5, 5, 5, 3]
export const uid = (): string => crypto.randomUUID()
const singaporeDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Singapore' })
export const day = (now: number = Date.now(), timeZone: string = 'Asia/Singapore') =>
  timeZone === 'Asia/Singapore' && Number.isFinite(now)
    ? singaporeDay.format(now)
    : new Date(now).toLocaleDateString('sv-SE', { timeZone })
const str = z.string(),
  id = z.uuid(),
  num = z.number().int(),
  flag = z.boolean(),
  maxLabels = 200,
  labels = str.max(300).array().max(maxLabels)
export const fileSchema = z.object({
  id,
  name: str.max(600),
  mime: z.enum(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']),
  size: num.min(1).max(4000000),
})
export type Asset = z.infer<typeof fileSchema>
export const draftSchema = z.object({
  title: str.max(500),
  body: str.max(200000),
  folder: str.max(300),
  type: z.enum(kinds),
  tags: labels,
  aliases: labels,
  allow: flag,
  policy: z.enum(['Selective', 'Generate', 'Never']),
  files: fileSchema.array(),
  path: str.max(600),
})
export type Draft = z.infer<typeof draftSchema>
export const hasNoteContent = (data: Draft) => !!data.title.trim() && !!data.body.trim()
export function draft(body: string = '', folder: string = 'Inbox'): Draft {
  return {
    title: body.split('\n')[0].replace(/^#+ */, '').slice(0, 65),
    body,
    folder,
    type: 'Knowledge',
    tags: [...new Set([...body.matchAll(/(?:^|\s)#([\p{L}\p{N}_-]+)/gu)].map((x) => x[1]))]
      .filter((tag) => labels.element.safeParse(tag).success)
      .slice(0, maxLabels),
    aliases: [],
    allow: !/#private\b/i.test(body),
    policy: 'Selective',
    files: [],
    path: '',
  }
}
const version = draftSchema.extend({ v: num, at: num, author: str, captures: id.array() })
const noteSchema = version.extend({
  id,
  created: num,
  history: version.array(),
  status: z.enum(['active', 'archived', 'trash']),
  pin: flag,
  links: id.array(),
  merged: id.optional(),
  derived: flag.optional(),
})
export type Note = z.infer<typeof noteSchema>
export type CardSource = z.infer<typeof source>
const source = z.object({ id, v: num, quote: str.min(1) })
export const cardInput = z.object({
  question: str.trim().min(1).max(3000),
  answer: str.trim().min(1).max(10000),
  type: z.enum(types),
  sources: source.array().min(1).max(10),
})
const memory = z.object({
  due: str,
  stability: z.number(),
  difficulty: z.number(),
  scheduled_days: num,
  reps: num,
  lapses: num,
  learning_steps: num,
  state: num,
  last_review: str.optional(),
  elapsed_days: num.optional(),
})
const cardSchema = cardInput.extend({
  id,
  v: num,
  generated: flag,
  suspended: flag,
  learnedIn: id.optional(),
  stale: flag,
  memory: memory.optional(),
})
export type Card = z.infer<typeof cardSchema>
export const settings = z.object({
  folders: labels,
  blocked: labels,
  ai: flag,
  organize: flag,
  classify: flag.optional(),
  webExtract: flag.optional(),
  pdfExtract: flag.optional(),
  vision: flag.optional(),
  ocr: flag.optional(),
  notifyCapture: flag.optional(),
  organizeManual: flag.optional(),
  index: flag,
  ask: flag,
  cards: flag,
  feedback: flag,
  wiki: flag,
  delivery: flag,
  telegram: flag,
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  limit: num.min(1).max(50),
  monthly: z.number().min(0).max(10),
  daily: z.number().min(0).max(10),
  language: str.max(40),
})
// Only display, budget and delivery settings can change without invalidating queued work.
const permissionKeys = settings
  .omit({
    folders: true,
    delivery: true,
    time: true,
    limit: true,
    monthly: true,
    daily: true,
    language: true,
  })
  .keyof().options
export type Settings = z.infer<typeof settings>
export type Capture = z.infer<typeof capture>
export const telegramAppendSource = 'Telegram · append'
const telegramPart = z.object({ id, at: num, raw: str, forwarded: flag, update: num })
export type TelegramPart = z.infer<typeof telegramPart>
const capture = z.object({
  id,
  raw: str,
  source: str,
  at: num,
  language: str,
  files: fileSchema.array(),
})
// Derived files have a separate lifecycle from immutable originals.
const extract = z.object({
  capture: id,
  kind: z.enum(['article', 'pdf', 'image']),
  at: num,
  file: fileSchema.extend({ mime: z.literal('text/plain') }),
  url: str.max(4096).optional(),
  author: str.max(500).optional(),
  published: str.max(200).optional(),
  title: str.max(500),
})
export type Extract = z.infer<typeof extract>
export type StoredAsset = Asset | Extract['file']
const session = z.object({ id, date: str, queue: id.array(), pos: num, extra: flag })
const suggestion = z.object({
  a: id,
  b: id,
  av: num,
  bv: num,
  reason: str,
  proposal: str,
  quotes: str.array(),
})
export const organizationReview = z.object({
  id,
  target: id,
  v: num,
  epoch: num,
  flags: z.enum(['title', 'body', 'number', 'code', 'metadata', 'size']).array(),
  changes: draftSchema.pick({ title: true, body: true, folder: true, tags: true, type: true, policy: true }),
  sources: z.object({ id, v: num }).array(),
  labels: id.array(),
  matches: z.object({ id, text: str }).array(),
  reason: str,
  notifyCapture: flag,
})
export type OrganizationReview = z.infer<typeof organizationReview>
export const cardReview = z.object({
  id,
  epoch: num,
  advanced: flag,
  type: z.enum(types),
  question: str,
  answer: str,
  flags: z.enum(['support', 'number', 'sources', 'quote', 'incomplete', 'size']).array(),
  sources: z.object({ id, v: num, quote: str }).array().min(1).max(10),
})
export type CardReview = z.infer<typeof cardReview>
const pendingAppend = z.object({
  id,
  raw: str,
  parts: telegramPart.array().optional(),
  at: num,
  targets: z.object({ id, v: num }).array(),
})
export type PendingAppend = z.infer<typeof pendingAppend>
export const schema = z.object({
  telegramBatch: z.object({
    token: id,
    until: num,
    epoch: num,
    parts: telegramPart.array().min(1),
  }).optional(),
  pendingAppends: pendingAppend.array().optional(),
  organizationReviews: organizationReview.array().optional(),
  cardReviews: cardReview.array().optional(),
  notes: noteSchema.array(),
  captures: capture.array(),
  extracts: extract.array().optional(),
  cards: cardSchema.array(),
  session: session.optional(),
  events: z.object({ id, session: id, card: id, at: num, rating: num, revision: num, log: str }).array(),
  generated: z.enum(types).array(),
  shown: z.enum(types).array(),
  prefs: settings,
  dismissed: str.array(),
  suggestions: suggestion.array(),
  seen: id.array(),
  last: str,
  epoch: num,
  prompt: z.object({ session: id, card: id, message: num }).optional(),
})
export type State = z.infer<typeof schema>
export function empty(): State {
  return {
    notes: [],
    captures: [],
    cards: [],
    events: [],
    shown: [],
    generated: [],
    prefs: {
      folders: [],
      blocked: [],
      ai: false,
      organize: false,
      index: false,
      ask: false,
      cards: false,
      feedback: false,
      wiki: false,
      delivery: false,
      telegram: false,
      time: '08:00',
      limit: 5,
      monthly: 10,
      daily: 1,
      language: '',
    },
    dismissed: [],
    suggestions: [],
    seen: [],
    last: '',
    epoch: 0,
  }
}
export const operation = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('save'),
      id,
      v: num,
      data: draftSchema,
      source: str.max(700).optional(),
      raw: str.optional(),
      telegramParts: telegramPart.array().optional(),
      created: num.optional(),
      capture: id.optional(),
      derivedFrom: z.object({ id, v: num }).optional(),
    })
    // A new editor note needs both fields. Captures and imports supply their own source.
    .refine(
      (a: { v: number; source?: string; data: Draft }) =>
        a.v !== 0 || !!a.source || hasNoteContent(a.data),
      'Enter a title and body.',
    ),
  z.object({ op: z.literal('setType'), id, v: num, type: z.enum(kinds) }),
  z.object({ op: z.literal('status'), id, v: num, status: noteSchema.shape.status }),
  z.object({ op: z.literal('delete'), id, v: num }),
  z.object({
    op: z.literal('cleanup'),
    notes: z
      .array(
        z.object({
          id,
          v: num,
          edits: z
            .array(z.object({ line: num.nonnegative(), before: str, after: str, review: flag }))
            .min(1),
        }),
      )
      .min(1),
  }),
  z.object({
    op: z.literal('collection'),
    from: str.min(1).max(300).nullable(),
    to: str.trim().min(1).max(300).nullable(),
    versions: z.record(id, num).optional(),
    permanent: z.literal(true).optional(),
  }),
  z.object({ op: z.literal('pin'), id, value: flag }),
  z.object({
    op: z.literal('relate'),
    id,
    v: num,
    target: id,
    tv: num,
    action: z.enum(['merge', 'link', 'dismiss', 'separate']),
    proposal: str.optional(),
  }),
  z.object({ op: z.literal('card'), id, v: num, data: cardInput }),
  z.object({ op: z.literal('suspend'), id, v: num, value: flag }),
  z.object({ op: z.literal('start'), id, extra: flag }),
  z.object({ op: z.literal('learn'), id, v: num, session: id }),
  z.object({ op: z.literal('grade'), id, v: num, session: id, rating: num.min(0).max(4) }),
  z.object({ op: z.literal('prefs'), data: settings }),
  z.object({ op: z.literal('random'), id }),
])
export type Op = z.infer<typeof operation>
export const envelope = z.object({ key: id, action: operation })
export type Envelope = z.infer<typeof envelope>
export const note = (s: State, id: string) => s.notes.find((n: Note) => n.id === id)
export const active = (n: Note) => n.status === 'active'
export function collectionNames(s: State) {
  const folders = s.notes.filter((n: Note) => n.status !== 'trash').map((n: Note) => n.folder)
  return [...new Set([...folders, ...s.prefs.folders])].filter(Boolean)
}
export const inCollection = (name: string, root: string) => name === root || name.startsWith(root + '/')
export function collectionDeletion(s: State, from: string) {
  const members = s.notes.filter((n: Note) => inCollection(n.folder, from))
  const versions = Object.fromEntries(members.map((n: Note) => [n.id, n.v]))
  return { op: 'collection', from, to: null, versions, permanent: true } as const
}
const excluded = (blocked: string[], folder: string) =>
  blocked.some((f: string) => inCollection(folder, f))
function sharingRestriction(s: State, n: Note) {
  if (/#private\b/i.test(n.body)) return 'This note contains #private.'
  if (n.tags.some((t: string) => t.toLowerCase() === 'private')) return 'This note has the private tag.'
  if (excluded(s.prefs.blocked, n.folder)) return 'This collection is excluded from AI in Settings.'
  if (!n.allow) return '“Allow AI and resurfacing” is off in Edit note.'
}

// Keep the first match, like Array.find, even for a malformed snapshot.
function byId<T extends { id: string }>(items: T[]) {
  const index = new Map<string, T>()
  for (const item of items) if (!index.has(item.id)) index.set(item.id, item)
  return index
}
const standaloneCapture = (x: Capture) =>
  x.source === 'Obsidian' || x.source === telegramAppendSource ||
  x.source === 'Telegram · continuation' || x.source === 'Telegram · forwarded continuation'
// Build indexes for one read or validation pass only. Permissions and
// capture availability can change even when a note version stays the same.
export function evidenceIndex(s: State) {
  const notes = byId(s.notes)
  let originals: Map<string, Capture> | undefined
  function original(id: string) {
    originals ??= byId(s.captures.filter(standaloneCapture))
    return originals.get(id)
  }
  return { notes, original }
}
type Evidence = ReturnType<typeof evidenceIndex>

// Use the same eligibility check for server operations and the note menu.
export function noteRestriction(s: State, n: Note, index?: Evidence): string | undefined {
  if (!active(n)) return 'Restore this note before organizing it.'
  const reason = sharingRestriction(s, n)
  if (reason) return reason
  for (const id of n.captures) {
    if (n.id === id) continue
    const source = index ? index.notes.get(id) : note(s, id)
    if (!source) {
      const original = index
        ? index.original(id)
        : s.captures.find((x: Capture) => x.id === id && standaloneCapture(x))
      if (!original) return 'A source is unavailable. Sync your library and try again.'
      if (/#private\b/i.test(original.raw)) return 'An original capture contains #private.'
      continue
    }
    if (sharingRestriction(s, source)) return 'A source note is private or excluded from AI.'
    if (!active(source) && !(source.merged === n.id && source.status === 'archived'))
      return 'A source note is archived or unavailable.'
  }
}

export const allowed = (s: State, n?: Note, index?: Evidence): n is Note =>
  !!n && !noteRestriction(s, n, index)
// Compare overlapping pairs once per question, retaining the same Dice threshold.
export function duplicateQuestion(question: string, cards: { question: string }[]) {
  const pairs = (text: string) =>
    new Set(text.match(/(?=(..))/gu)?.map((_: string, i: number) => text.slice(i, i + 2)))
  const candidate = normalize(question)
  const target = pairs(candidate)
  return cards.some((card) => {
    const text = normalize(card.question)
    if (text === candidate) return true
    const existing = pairs(text)
    let common = 0
    for (const pair of existing) if (target.has(pair)) common++
    return (2 * common) / (existing.size + target.size) > 0.82
  })
}
export function currentCardReview(s: State, review: CardReview, index = evidenceIndex(s)) {
  return (
    s.prefs.ai &&
    s.prefs.cards &&
    review.epoch === s.epoch &&
    review.sources.every(({ id, v }) => {
      const n = index.notes.get(id)
      return allowed(s, n, index) && n.policy !== 'Never' && n.v === v
    })
  )
}

export function currentOrganization(s: State, review: OrganizationReview, index = evidenceIndex(s)) {
  const n = index.notes.get(review.target)
  return (
    s.prefs.ai &&
    s.prefs.organize &&
    review.epoch === s.epoch &&
    allowed(s, n, index) &&
    n.v === review.v &&
    review.sources.every(({ id, v }) => {
      const source = index.notes.get(id)
      return allowed(s, source, index) && source.v === v
    }) &&
    review.labels.every((id) => allowed(s, index.notes.get(id), index))
  )
}

export function indexCandidates(s: State) {
  const index = evidenceIndex(s)
  return s.notes.filter((n: Note) => allowed(s, n, index))
}
export function classificationCandidates(s: State, includeOtherTypes: boolean) {
  return indexCandidates(s).filter(
    (n: Note) => (includeOtherTypes || n.type === 'Knowledge') && hasNoteContent(n),
  )
}
export function older(s: State, now: number = Date.now()) {
  const index = evidenceIndex(s)
  return s.notes.filter((n: Note) => now - n.created >= 86400000 && allowed(s, n, index))
}
export function randomNote(s: State, now: number = Date.now(), last: string = s.last) {
  const pool = older(s, now),
    choices = pool.length > 1 ? pool.filter((n: Note) => n.id !== last) : pool
  return choices[Math.floor(Math.random() * choices.length)]
}
export const searchText = (n: Draft) => [n.title, ...n.aliases, ...n.tags, n.body].join('\n')
export const matches = (n: Draft, q: string) => normalize(searchText(n)).includes(normalize(q))
export function resolve(s: State, name: string) {
  const key = normalize(name.split(/[|#]/)[0].replace(/\.md$/i, ''))
  const target = /^mneme:([0-9a-f-]{36})$/.exec(key)?.[1]
  const candidates = s.notes.filter(
    (n: Note) =>
      n.status !== 'trash' &&
      (target
        ? n.id === target
        : [n.title, n.path.replace(/\.md$/i, ''), ...n.aliases].some(
            (t: string) => t && normalize(t) === key,
          )),
  )
  let n = candidates.length === 1 ? candidates[0] : undefined
  for (let i = 0; n?.merged && i < s.notes.length; i++) n = note(s, n.merged)
  return n
}
export function related(s: State, n: Note) {
  return s.notes.filter(
    (m: Note) => active(m) && m.id !== n.id && (n.links.includes(m.id) || m.links.includes(n.id)),
  )
}
const currentBlock = (history: Kind[]) => history.slice(history.length - (history.length % 20))
export function balance(history: Kind[], choices: readonly Kind[] = types) {
  const block = currentBlock(history)
  const scores = weights.map((weight: number) => weight * (block.length + 1))
  for (const kind of block) scores[types.indexOf(kind)] -= 20
  let best = -1
  for (const [i, kind] of types.entries()) {
    if (!choices.includes(kind)) continue
    if (best < 0 || scores[i] > scores[best] || (scores[i] === scores[best] && kind === 'Understanding'))
      best = i
  }
  return types[best]
}
function reviewSource(s: State, x: CardSource, index?: Evidence) {
  const n = index ? index.notes.get(x.id) : note(s, x.id)
  return allowed(s, n, index) && n.policy !== 'Never' && n.body.includes(x.quote) ? n : undefined
}
export function eligible(s: State, c: Card, index?: Evidence) {
  return (
    !c.suspended && !c.stale && c.sources.every((x: CardSource) => reviewSource(s, x, index)?.v === x.v)
  )
}
export function select(s: State, now: number = Date.now(), extra: boolean = false) {
  if (!s.cards.length) return []
  const index = evidenceIndex(s)
  // Balance only within the earliest due time. Preserve input order for
  // ties of the same kind, with unseen cards after all scheduled cards.
  const due = new Map<number, Map<Kind, string[]>>()
  for (const c of s.cards) {
    const at = c.memory ? Date.parse(c.memory.due) : Infinity
    if (!extra && c.memory && !(at <= now)) continue
    if (!eligible(s, c, index)) continue
    if (!due.has(at)) due.set(at, new Map())
    const group = due.get(at)!
    if (!group.has(c.type)) group.set(c.type, [])
    group.get(c.type)!.push(c.id)
  }
  const hist = currentBlock(s.shown)
  const ids: string[] = []
  for (const at of [...due.keys()].sort((a, b) => a - b)) {
    const group = due.get(at)!
    while (group.size) {
      const type = balance(hist, [...group.keys()])
      const cards = group.get(type)!
      ids.push(cards.shift()!)
      if (ids.length === s.prefs.limit) return ids
      if (!cards.length) group.delete(type)
      hist.push(type)
    }
  }
  return ids
}
export const current = (s: State) =>
  s.cards.find((c: Card) => c.id === s.session?.queue[s.session.pos] && eligible(s, c))
export function pending(s: State, now: number = Date.now(), tz?: string) {
  const r = s.session
  if (r?.date !== day(now, tz)) return select(s, now)
  const queue = r.queue.slice(r.pos)
  if (!queue.length) return []
  const index = evidenceIndex(s)
  const remaining = new Set(queue)
  const ready = new Set<string>()
  for (const c of s.cards) if (remaining.has(c.id) && eligible(s, c, index)) ready.add(c.id)
  return queue.filter((id: string) => ready.has(id))
}
export const grades = ['Again', 'Hard', 'Good', 'Easy']
// Keep scheduling synchronous for offline operations and retain the FSRS-6 memory model.
const scheduler = defineScheduler({ model: FSRS6Model, chrono: dateChrono })
  .use(
    schedulerDesiredRetentionMiddleware,
    schedulerStatsMiddleware,
    schedulerScheduledDaysMiddleware,
    schedulerLearningStepsMiddleware,
    schedulerMaximumIntervalMiddleware,
    schedulerMonotonicIntervalMiddleware,
  )
  .create({
    config: {
      weights: FSRS6_DEFAULT_WEIGHTS,
      desiredRetention: 0.9,
      fractionalDays: false,
      enableShortTerm: true,
      numRelearningSteps: 1,
      learningSteps: ['1m'],
      relearningSteps: ['1m'],
    },
  })
const scheduleStatus = {
  [CardState.New]: 'new',
  [CardState.Learning]: 'learning',
  [CardState.Review]: 'review',
  [CardState.Relearning]: 'learning',
} as const
const initialDays = { [Rating.Hard]: 1, [Rating.Good]: 2, [Rating.Easy]: 4 }
export function previews(c: Card, now: number = Date.now()) {
  const at = new Date(now)
  const m = c.memory
  // Map the versioned vault format at the scheduler boundary, including old offline cards.
  const data = m
    ? {
        scheduleStatus: scheduleStatus[m.state as CardState],
        state: m.state as CardState,
        stability: m.stability,
        difficulty: m.difficulty,
        dueAt: new Date(m.due),
        lastReviewAt: m.last_review ? new Date(m.last_review) : null,
        scheduledDays: m.scheduled_days,
        learningStep: m.learning_steps,
        reps: m.reps,
        lapses: m.lapses,
      }
    : scheduler.newCard({ now: at })
  return Array.from(scheduler.preview({ card: data, now: at }), ({ grade, card: next, revlog }) => {
    const again = grade === Rating.Again
    const days = again
      ? 0
      : Math.max(initialDays[grade], data.state === CardState.Review ? next.scheduledDays : 0)
    const card = {
      due: again ? next.dueAt : new Date(now + days * 86400000),
      stability: next.stability,
      difficulty: next.difficulty,
      scheduled_days: days,
      reps: next.reps,
      lapses: next.lapses,
      learning_steps: again ? next.learningStep : 0,
      state: again ? next.state : CardState.Review,
      last_review: next.lastReviewAt,
    }
    const mins = Math.max(1, Math.round((card.due.getTime() - now) / 60000))
    return {
      card,
      log: {
        rating: grade,
        state: revlog.state,
        due: revlog.lastReviewAt ?? revlog.dueAt,
        stability: revlog.stability,
        difficulty: revlog.difficulty,
        scheduled_days: revlog.scheduledDays,
        learning_steps: revlog.learningStep,
        review: revlog.reviewTime,
      },
      label:
        mins < 60
          ? mins + ' min'
          : mins < 1440
            ? Math.round(mins / 60) + ' hr'
            : Math.round(mins / 1440) + ' day' + (mins >= 2880 ? 's' : ''),
    }
  })
}
function check(
  value: unknown,
  msg: string = 'Conflict – refresh and compare both versions',
): asserts value {
  if (!value) throw Error(msg)
}
function revise(n: Note, data: Draft, author: string, now: number, refs: string[] = n.captures) {
  n.history.push(version.parse(n))
  const aliases = [...data.aliases]
  if (
    n.title &&
    n.title !== data.title &&
    !aliases.includes(n.title) &&
    labels.safeParse([...aliases, n.title]).success
  )
    aliases.push(n.title)
  Object.assign(n, draftSchema.parse(data), { author, at: now, v: n.v + 1, captures: refs, aliases })
}
// Resolve links before removing the targets. Keep the visible label, including
// aliases, without carrying a link over to a future note with the same name.
function removeNotes(s: State, ids: Set<string>, author: string, now: number) {
  if (!ids.size) return
  const lookup = linkIndex(s)
  const remaining = s.notes.filter((n: Note) => !ids.has(n.id))
  const retained = new Set<string>()
  for (const n of remaining) {
    const body = cleanLinks(n.body, lookup, ids)
    const captures = n.captures.filter((id: string) => !ids.has(id))
    if (body !== n.body || captures.length !== n.captures.length) {
      const allow = n.allow && (captures.length === n.captures.length || allowed(s, n))
      revise(n, { ...n, body, allow }, author, now, captures)
    }
    n.links = n.links.filter((id: string) => !ids.has(id))
    if (n.merged && ids.has(n.merged)) delete n.merged
    for (const v of n.history) v.captures = v.captures.filter((id: string) => !ids.has(id))
    for (const id of captures) retained.add(id)
  }
  s.notes = remaining
  s.captures = s.captures.filter((x: Capture) => retained.has(x.id))
  if (s.extracts) s.extracts = s.extracts.filter((x: Extract) => retained.has(x.capture))
  s.dismissed = s.dismissed.filter((pair: string) => !pair.split(',').some((id: string) => ids.has(id)))
  if (ids.has(s.last)) s.last = ''

  const deletedCards = new Set<string>()
  s.cards = s.cards.filter((card: Card) => {
    if (!card.sources.some((source: CardSource) => ids.has(source.id))) return true
    deletedCards.add(card.id)
    return false
  })
  s.events = s.events.filter((event: State['events'][number]) => !deletedCards.has(event.card))
  if (s.prompt && deletedCards.has(s.prompt.card)) delete s.prompt
  const r = s.session
  if (r) {
    r.pos -= r.queue.slice(0, r.pos).filter((id: string) => deletedCards.has(id)).length
    r.queue = r.queue.filter((id: string) => !deletedCards.has(id))
  }
}

// A null source creates a collection. Permanent removal requires explicit confirmation.
export function collectionProblem(s: State, from: string | null, to: string | null) {
  const names = collectionNames(s)
  if (from === 'Inbox') return 'Inbox is the default collection.'
  if (from && !names.includes(from)) return 'This collection no longer exists.'
  if (to === null) return from ? undefined : 'Choose a collection.'
  if (!to.trim()) return 'Enter a collection name.'
  if (to.split('/').some((part: string) => !part.trim() || ['.', '..'].includes(part.trim())))
    return 'Name each collection in the path.'
  if (normalize(to) === 'inbox') return 'Inbox is the default collection.'
  if (from && inCollection(normalize(to), normalize(from)) && normalize(from) !== normalize(to))
    return 'Choose a name outside this collection.'
  if (!from && s.prefs.folders.length >= 200) return 'The collection limit has been reached.'
  const existing = new Set(names.filter((f: string) => !from || !inCollection(f, from)).map(normalize))
  const moving = from ? names.filter((f: string) => inCollection(f, from)) : ['']
  for (const f of moving) {
    const next = to + f.slice(from?.length ?? 0)
    if (next.length > 300) return 'A resulting collection name exceeds 300 characters.'
    if (existing.has(normalize(next))) return 'That collection already exists.'
  }
}
export function apply(
  state: State,
  env: Envelope,
  now: number = Date.now(),
  author: string = 'You',
  tz?: string,
): State {
  const { action: a, key } = envelope.parse(env)
  if (state.seen.includes(key)) return state
  const s = structuredClone(state),
    n = 'id' in a ? note(s, a.id) : undefined,
    c = s.cards.find((x: Card) => 'id' in a && x.id === a.id)
  s.seen.push(key)
  const old = s.session?.queue[s.session.pos]
  switch (a.op) {
    case 'save': {
      check((n?.v ?? 0) === a.v)
      check(!a.telegramParts || author === 'Telegram')
      // A derived article shares the original evidence. Never record generated text as a capture.
      const source = a.derivedFrom && note(s, a.derivedFrom.id)
      if (a.derivedFrom) {
        check(
          author === 'AI' &&
            s.prefs.ai &&
            s.prefs.wiki &&
            allowed(s, source) &&
            source !== n &&
            source.v === a.derivedFrom.v &&
            (!n || allowed(s, n)) &&
            inCollection(a.data.folder, 'Wiki') &&
            (!n || n.folder === a.data.folder) &&
            !a.source &&
            !a.raw &&
            hasNoteContent(a.data),
        )
      }
      const at = a.created ?? now
      const append = n && author === 'Telegram' && a.source === telegramAppendSource
      let captures = n?.captures ?? [a.id]
      if (source) {
        captures = n ? [...new Set([...n.captures, ...source.captures])] : [...source.captures]
      } else if (!n || a.source === 'Obsidian' || append) {
        // An append or re-import adds a separate immutable capture to the existing note.
        const id = append ? key : n ? uid() : a.id
        const raw = n && !append ? a.data.body : (a.raw ?? a.data.body)
        if (n) captures = [...n.captures, id]
        s.captures.push({
          raw,
          at,
          id,
          source: a.source || 'Web',
          language: /\p{Script=Han}/u.test(raw) ? 'zh' : 'en',
          files: append ? [] : a.data.files,
        })
        for (const part of a.telegramParts ?? []) {
          captures.push(part.id)
          s.captures.push({
            id: part.id,
            raw: part.raw,
            at: part.at,
            language: /\p{Script=Han}/u.test(part.raw) ? 'zh' : 'en',
            source: part.forwarded ? 'Telegram · forwarded continuation' : 'Telegram · continuation',
            files: [],
          })
        }
      }
      if (n) revise(n, a.data, author, now, captures)
      else {
        s.notes.unshift({
          ...a.data,
          id: a.id,
          v: 1,
          created: at,
          at,
          history: [],
          author,
          captures,
          ...(source && { derived: true }),
          status: 'active',
          pin: false,
          links: [],
        })
      }
      if (source) {
        const article = note(s, a.id)
        check(allowed(s, article))
        if (!article.links.includes(source.id)) article.links.push(source.id)
        s.dismissed.push([article.id, source.id].sort().join())
      }
      break
    }
    case 'setType': {
      check(n && n.v === a.v)
      if (n.type === a.type) break
      revise(n, { ...n, type: a.type }, author, now)
      // The evidence hasn't changed. Preserve existing matches and review progress.
      for (const card of s.cards)
        for (const ref of card.sources) if (ref.id === n.id && ref.v === a.v) ref.v = n.v
      for (const pair of s.suggestions) {
        if (pair.a === n.id && pair.av === a.v) pair.av = n.v
        if (pair.b === n.id && pair.bv === a.v) pair.bv = n.v
      }
      break
    }
    case 'collection': {
      const { from, to } = a
      const problem = collectionProblem(s, from, to)
      check(!problem, 'Conflict – ' + problem)
      if (!from) {
        s.prefs.folders.push(to!)
        break
      }
      if (to === null) {
        // A queued operation from an older client only promised a move to Trash.
        const current = collectionDeletion(s, from).versions
        const expected = a.versions
        check(
          a.permanent &&
            expected &&
            Object.keys(current).length === Object.keys(expected).length &&
            Object.entries(current).every(([id, v]: [string, number]) => expected[id] === v),
          'Conflict – review the collection before deleting it.',
        )
        // Check merged-source permissions before removing the collection exclusions.
        removeNotes(s, new Set(Object.keys(current)), author, now)
        const outside = (folder: string) => !inCollection(folder, from)
        s.prefs.folders = s.prefs.folders.filter(outside)
        const blocked = s.prefs.blocked.filter(outside)
        if (blocked.length !== s.prefs.blocked.length) s.epoch++
        s.prefs.blocked = blocked
        break
      }
      const move = (f: string) => (inCollection(f, from) ? to + f.slice(from.length) : f)
      s.prefs.folders = s.prefs.folders.map(move)
      const before = s.prefs.blocked
      const blocked = before.map(move)
      if (excluded(before, from) && !excluded(blocked, to)) blocked.push(to)
      s.prefs.blocked = labels.parse([...new Set(blocked)])
      if (JSON.stringify(before) !== JSON.stringify(s.prefs.blocked)) s.epoch++
      for (const m of s.notes) {
        if (!inCollection(m.folder, from)) continue
        const folder = move(m.folder)
        // Moving out of an excluded folder must never make its notes public to AI.
        const allow = m.allow && (!excluded(before, m.folder) || excluded(s.prefs.blocked, folder))
        revise(m, { ...m, folder, allow }, author, now)
      }
      break
    }
    case 'pin':
      check(n)
      n.pin = a.value
      break
    case 'random':
      check(n && active(n))
      s.last = a.id
      break
    case 'status':
      check(n && n.v === a.v)
      revise(n, n, author, now)
      n.status = a.status
      if (a.status === 'active') delete n.merged
      break
    case 'cleanup': {
      const lookup = linkIndex(s)
      const notes = byId(s.notes)
      for (const entry of a.notes) {
        const target = notes.get(entry.id)
        check(target && active(target) && target.v === entry.v)
        const current = new Map(
          linkEdits(target.body, lookup, undefined, true).map((e: LinkEdit) => [e.line, e]),
        )
        for (const edit of entry.edits) {
          const match = current.get(edit.line)
          check(
            match &&
              match.before === edit.before &&
              match.after === edit.after &&
              match.review === edit.review,
            'Conflict – links changed. Preview the cleanup again.',
          )
          current.delete(edit.line)
        }
        const body = applyLinkEdits(target.body, entry.edits)
        revise(target, { ...target, body }, author + ' · link cleanup', now)
      }
      break
    }
    case 'delete':
      check(n && n.v === a.v)
      removeNotes(s, new Set([n.id]), author, now)
      break
    case 'relate': {
      const m = note(s, a.target)
      check(n && m && m !== n && n.v === a.v && m.v === a.tv && active(n) && active(m))
      s.dismissed.push([n.id, m.id].sort().join())
      if (a.action === 'link') n.links = [...new Set([...n.links, m.id])]
      if (a.action === 'merge') {
        check(allowed(s, n) === allowed(s, m), 'Review privacy settings first')
        revise(
          n,
          { ...n, body: n.body + '\n\n' + (a.proposal || m.body), files: [...n.files, ...m.files] },
          author + ' · merge',
          now,
          [...new Set([...n.captures, ...m.captures])],
        )
        n.links = [...new Set([...n.links, ...m.links].filter(id => id !== n.id))]
        if (author !== 'AI') {
          revise(m, m, author, now)
          m.merged = n.id
          m.status = 'archived'
          for (const x of s.notes) {
            if (!x.links.includes(m.id)) continue
            const links = x.links.map((id) => (id === m.id ? n.id : id))
            x.links = [...new Set(links.filter((id) => id !== x.id))]
          }
        }
      }
      break
    }
    case 'prefs':
      for (const key of permissionKeys) {
        if (JSON.stringify(s.prefs[key]) !== JSON.stringify(a.data[key])) {
          s.epoch++
          break
        }
      }
      s.prefs = a.data
      break
    case 'card': {
      check((c?.v ?? 0) === a.v)
      const next = {
        ...a.data,
        id: a.id,
        v: a.v + 1,
        memory: c?.memory,
        generated: c?.generated ?? author === 'AI',
        stale: false,
        suspended: false,
      }
      check(eligible(s, next), 'Check source permissions, passages and review policy')
      check(new Set(next.sources.map((x: CardSource) => x.id)).size === next.sources.length)
      if (c) {
        if (c.learnedIn) next.suspended = true
        Object.assign(c, next)
      } else {
        s.cards.push(next)
        if (next.generated) s.generated.push(next.type)
      }
      break
    }
    case 'suspend':
      check(c && a.v === c.v)
      c.suspended = a.value
      if (!a.value) delete c.learnedIn
      c.v++
      break
    case 'start': {
      const date = day(now, tz)
      if (s.session?.date === date && (!a.extra || current(s))) return state
      s.session = { date, id: a.id, queue: select(s, now, a.extra), pos: 0, extra: a.extra }
      break
    }
    case 'learn':
    case 'grade': {
      const r = s.session
      check(
        r && r.id === a.session && c && current(s) === c && a.v === c.v,
        'Review already advanced or source changed',
      )
      if (a.op === 'learn') {
        c.learnedIn = r.id
        c.suspended = true
        c.v++
      } else if (a.rating) {
        const p = previews(c, now)[a.rating - 1]
        c.memory = memory.parse(JSON.parse(JSON.stringify(p.card)))
        c.v++
        s.events.push({
          id: key,
          card: c.id,
          session: r.id,
          at: now,
          rating: a.rating,
          revision: a.v,
          log: JSON.stringify(p.log),
        })
      }
      r.pos++
      break
    }
  }
  if (['prefs', 'save', 'relate', 'status', 'delete', 'collection', 'cleanup'].includes(a.op)) {
    let lookup: ReturnType<typeof linkIndex> | undefined
    for (const m of s.notes)
      for (const match of m.body.matchAll(/\[\[([^\]]+)]]/g)) {
        lookup ??= linkIndex(s)
        const t = lookup(match[1])
        if (t && m.id !== t.id && !m.links.includes(t.id)) m.links.push(t.id)
      }
    const index = evidenceIndex(s)
    for (const card of s.cards)
      for (const x of card.sources) {
        const m = reviewSource(s, x, index)
        if (!m) {
          if (!card.stale) card.v++
          card.stale = true
        } else x.v = m.v
      }
    const dismissed = new Set(s.suggestions.length ? s.dismissed : undefined)
    s.suggestions = s.suggestions.filter((p: State['suggestions'][number]) => {
      const a = index.notes.get(p.a),
        b = index.notes.get(p.b)
      return (
        allowed(s, a, index) &&
        a.v === p.av &&
        allowed(s, b, index) &&
        b.v === p.bv &&
        !dismissed.has([p.a, p.b].sort().join())
      )
    })
  }
  if (s.pendingAppends?.length) {
    if (s.epoch !== state.epoch || !s.prefs.telegram) delete s.pendingAppends
    else {
      const index = evidenceIndex(s)
      // Keep button positions stable until the owner chooses or all choices expire.
      s.pendingAppends = s.pendingAppends.filter((pending) =>
        pending.targets.some(({ id, v }) => {
          const target = index.notes.get(id)
          return target?.v === v && allowed(s, target, index)
        }),
      )
    }
  }
  if (s.cardReviews?.length) {
    const index = evidenceIndex(s)
    s.cardReviews = s.cardReviews.filter(review =>
      currentCardReview(s, review, index) &&
      !(a.op === 'card' && duplicateQuestion(review.question, [a.data])),
    )
  }
  if (s.organizationReviews?.length) {
    const index = evidenceIndex(s)
    s.organizationReviews = s.organizationReviews.filter(review => currentOrganization(s, review, index))
  }
  const r = s.session
  if (r) {
    while (r.pos < r.queue.length && !current(s)) r.pos++
    const next = current(s)
    if (next && !r.extra && (a.op === 'start' || old !== next.id)) s.shown.push(next.type)
  }
  return s
}
export function dispatch(s: State, action: Op, at: number = Date.now()) {
  return apply(s, { action, key: uid() }, at)
}
