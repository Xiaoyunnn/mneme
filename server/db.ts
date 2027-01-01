import { createClient } from '@supabase/supabase-js'
import { createHash } from 'node:crypto'
import {
  type Card,
  type CardSource,
  allowed,
  classificationCandidates,
  indexCandidates,
  empty,
  evidenceIndex,
  searchText,
  type State,
  type Note,
  type Op,
  apply,
  uid,
} from '../shared/core'
export const env = process.env
export const zone = env.APP_TIMEZONE || 'Asia/Singapore'
export const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
export const production = () =>
  env.CONTEXT === 'production' || (!env.CONTEXT && env.MNEME_PRODUCTION === 'true')
export const local = () =>
  /^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(env.SUPABASE_URL || '') &&
  !env.CONTEXT?.includes('preview') &&
  !production()
export function projectNotes(s: State) {
  const index = evidenceIndex(s)
  return s.notes.map((n: Note) => ({
    id: n.id,
    v: n.v,
    content: searchText(n),
    permitted: allowed(s, n, index),
  }))
}
export function connection() {
  const o = env.MNEME_OWNER_ID
  if (!o || !env.SUPABASE_SECRET_KEY || !env.SUPABASE_URL || (!production() && !local()))
    throw Error('Owner not configured')
  const db = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  async function revision() {
    const { data, error } = await db.from('vault').select('rev').eq('owner', o!).single()
    if (error || !data) throw Error('Owner unavailable')
    return data.rev as number
  }
  async function read(previous?: { rev: number; s: State }) {
    // Every vault mutation advances rev. Only reuse a caller's unmodified
    // snapshot after confirming the owner row still exists at that revision.
    if (previous && (await revision()) === previous.rev) return previous
    const { data, error } = await db.from('vault').select('rev,body').eq('owner', o!).single()
    if (error || !data) throw Error('Owner unavailable')
    return { rev: data.rev as number, s: (data.body ?? empty()) as State }
  }
  async function rpc<T>(fn: string, args: object = {}): Promise<T> {
    const { data, error } = await db.rpc(fn, { o, ...args })
    if (error) throw Error('Database unavailable')
    return data
  }
  async function commit(base: number, s: State, work: Work[] = []) {
    return rpc<boolean>('commit_vault', {
      base,
      doc: s,
      projection: projectNotes(s),
      work,
    })
  }
  async function mutate(fn: (s: State, work: Work[]) => State) {
    for (let i = 0; i < 4; i++) {
      const { rev, s } = await read(),
        work: Work[] = []
      const next = fn(s, work)
      if (next === s && !work.length) return s
      if (await commit(rev, next, work)) return next
    }
    throw Error('Conflict')
  }
  return { db, o, read, revision, commit, mutate, rpc }
}
export type Store = ReturnType<typeof connection>
export type Work = { key: string; kind: string; payload: unknown }
export const tasks = [
  'organize',
  'classify',
  'wiki',
  'cards',
  'index',
  'ask',
  'feedback',
  'vision',
  'ocr',
] as const
export type Feature = (typeof tasks)[number]
export function serverAIRestriction(): string | null {
  if (env.AI_ENABLED !== 'true') return 'AI is disabled on the server.'
  if (!env.OPENAI_API_KEY) return 'The server is missing its OpenAI API key.'
  return null
}
export const enabled = (s: State, f: Feature) =>
  !serverAIRestriction() && s.prefs.ai && !!s.prefs[f]
export function job(
  s: State,
  f: Feature,
  notes: Note[],
  advanced: boolean = false,
  custom: string = '',
): Work {
  if (!enabled(s, f) || !notes.length || notes.some((n: Note) => !allowed(s, n)))
    throw Error('AI disabled')
  return jobPayload(s, f, notes, advanced, custom)
}
// Reindexing a previous layout needs a fresh job even at the same note version.
export const passageLayout = 2
function jobPayload(s: State, f: Feature, notes: Note[], advanced: boolean, custom: string): Work {
  const payload = {
    f,
    ids: notes.map((n: Note) => n.id),
    versions: notes.map((n: Note) => n.v),
    epoch: s.epoch,
    advanced,
  }
  return { kind: 'ai', key: hash(JSON.stringify(payload) + custom + (f === 'index' ? ':layout:' + passageLayout : '')), payload }
}
export function automatic(s: State, n: Note, work: Work[], fresh: boolean) {
  if (!allowed(s, n) || !n.body || (n.path && fresh)) return
  if (fresh && enabled(s, 'organize') && !n.path) work.push(job(s, 'organize', [n]))
  else {
    if (enabled(s, 'index')) work.push(job(s, 'index', [n]))
    if (
      enabled(s, 'cards') &&
      n.policy === 'Generate' &&
      !s.cardReviews?.some(review => review.sources.some(source => source.id === n.id)) &&
      !s.cards.some(
        (c: Card) => !c.stale && c.generated && c.sources.some((x: CardSource) => x.id === n.id),
      )
    )
      work.push(job(s, 'cards', [n]))
  }
}
export const change = (s: State, action: Op, key: string = uid(), author: string = 'You') =>
  apply(s, { action, key }, Date.now(), author, zone)
export async function enqueue(store: Store, work: Work) {
  const { error } = await store.db
    .from('jobs')
    .upsert({ ...work, owner: store.o }, { onConflict: 'owner,key', ignoreDuplicates: true })
  if (error) throw Error('Queue unavailable')
}
// One database request and one worker wake for the whole confirmed selection.
// A repeated click cannot enqueue the same version twice.
export function queueClassification(
  store: Store,
  s: State,
  versions: Record<string, number>,
  includeOtherTypes: boolean,
) {
  return queueHistorical(store, s, versions, 'classify', includeOtherTypes)
}
export function queueIndexing(store: Store, s: State, versions: Record<string, number>) {
  return queueHistorical(store, s, versions, 'index')
}
async function queueHistorical(
  store: Store,
  s: State,
  versions: Record<string, number>,
  feature: 'index' | 'classify',
  includeOtherTypes: boolean = false,
) {
  if (!enabled(s, feature)) throw Error('AI disabled')
  // Independently check permissions on this server snapshot before building jobs.
  const notes = feature === 'index' ? indexCandidates(s) : classificationCandidates(s, includeOtherTypes)
  const rows = notes
    .filter((n: Note) => versions[n.id] === n.v)
    .map((n: Note) => ({ owner: store.o, ...jobPayload(s, feature, [n], false, '') }))
  if (!rows.length) return 0
  const { error, count } = await store.db
    .from('jobs')
    .upsert(rows, { onConflict: 'owner,key', ignoreDuplicates: true, count: 'exact' })
  if (error || count === null) throw Error('Queue unavailable')
  return count
}
export async function files(store: Store, id: string) {
  const { data, error } = await store.db.storage.from('attachments').download(store.o + '/' + id)
  if (error) throw Error('File unavailable')
  return data
}
