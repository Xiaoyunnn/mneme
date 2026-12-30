import { get, set, del } from 'idb-keyval'
import { createClient } from '@supabase/supabase-js'
import {
  type Note,
  type Card,
  type Capture,
  type CardSource,
  type Extract,
  apply,
  empty,
  uid,
  type Envelope,
  type Op,
  type State,
  type Asset,
  day,
} from '../shared/core'
declare const __DEMO__: boolean
export const demo = __DEMO__ && ['localhost', '127.0.0.1'].includes(location.hostname)
const url = import.meta.env.VITE_SUPABASE_URL,
  key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
export const auth =
  !demo && url && key && (import.meta.env.PROD || /^http:\/\/(localhost|127\.0\.0\.1):/.test(url))
    ? createClient(url, key)
    : null
export let owner = '',
  name = '',
  zone = 'Asia/Singapore',
  trusted = false
export let aiRestriction: string | null = demo
  ? 'AI requests are unavailable in the local demo.'
  : 'Sync your library to check AI availability.'
export let state = empty(),
  status = 'Loading…',
  ready = false,
  issue = '',
  queue: Envelope[] = [],
  conflicts: Envelope[] = []
export type CaptureStatus = { id: string; phase: 'pending' | 'complete' | 'failed' | 'unknown' }
export let processing: CaptureStatus | undefined
export function finishCapture(id: string, phase: CaptureStatus['phase']) {
  if (processing?.id !== id) return
  processing = { id, phase }
  notify()
}

let serial = 0,
  busy = false
const listeners = new Set<() => void>()
export const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export const snapshot = () => serial
export function notify(error: string = '') {
  issue = error
  serial++
  listeners.forEach((fn: () => void) => fn())
}
export async function api<T = State>(action: string, data: unknown = {}): Promise<T> {
  if (demo) throw Error('Connect a local Supabase stack to use server integrations.')
  const token = (await auth?.auth.getSession())?.data.session?.access_token
  if (!token) throw Error('Sign in again to sync')
  const r = await fetch('/api/mneme', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ action, data }),
  })
  if (!r.headers.get('content-type')?.includes('json')) throw Error('API unavailable. Run Netlify Dev.')
  const out = await r.json()
  if (!r.ok) throw Object.assign(Error(out.error || 'Sync unavailable'), { status: r.status })
  return out
}
const space = () => 'mneme:' + owner
function cached() {
  if (demo) return state
  const session = new Set(state.session?.queue)
  const ids = new Set<string>()
  for (const card of state.cards) {
    if (session.has(card.id)) for (const source of card.sources) ids.add(source.id)
  }
  for (const { action } of queue) {
    if ('id' in action) ids.add(action.id)
    if (action.op === 'cleanup') for (const n of action.notes) ids.add(n.id)
  }
  for (const n of [...state.notes].sort((a: Note, b: Note) => b.at - a.at).slice(0, 15)) ids.add(n.id)
  const notes = state.notes.filter((n: Note) => n.pin || ids.has(n.id))
  const noteIds = new Set(notes.map((n: Note) => n.id))
  const captures = new Set(notes.flatMap((n: Note) => n.captures))
  return {
    ...state,
    notes,
    extracts: state.extracts?.filter((x: Extract) => captures.has(x.capture)),
    captures: state.captures.filter((x: Capture) => captures.has(x.id)),
    cards: state.cards.filter((c: Card) => c.sources.every((x: CardSource) => noteIds.has(x.id))),
    suggestions: [],
  }
}
const journal = () => space() + ':journal'
async function persist() {
  if (!trusted) return
  const writing = queue.slice()
  await set(space(), { state: cached(), queue, conflicts, name, zone })
  for (const item of writing) sessionStorage.removeItem(journal() + item.key)
}
export async function trust(value: boolean) {
  if (!value && (queue.length || conflicts.length)) throw Error('Resolve pending changes first')
  trusted = value
  if (value) {
    await persist()
    localStorage.setItem('trusted:' + owner, '1')
    await navigator.storage?.persist?.()
  } else {
    await del(space())
    localStorage.removeItem('trusted:' + owner)
  }
  notify()
}
export async function logout() {
  if (
    (queue.length || conflicts.length) &&
    !confirm('Discard unsynced changes and conflicts on this device?')
  )
    return
  for (const n of state.notes) sessionStorage.removeItem('editor:' + n.id)
  for (const k of Object.keys(sessionStorage).filter((k: string) => k.startsWith(space() + ':')))
    sessionStorage.removeItem(k)
  sessionStorage.removeItem('new-note')
  queue = []
  conflicts = []
  sessionStorage.removeItem('draft:' + owner)
  await trust(false)
  await auth?.auth.signOut({ scope: 'local' })
  location.replace('/')
}
export function send(action: Op, afterPersist?: () => void) {
  try {
    const item = { action, key: uid() }
    const before = state
    state = apply(state, item, Date.now(), 'You', zone)
    const deleting = action.op === 'delete' || (action.op === 'collection' && action.to === null)
    if (deleting) {
      const ids = action.op === 'delete' ? [action.id] : Object.keys(action.versions ?? {})
      for (const id of ids) sessionStorage.removeItem(space() + ':editor:' + id)
    }
    if (!demo) {
      queue.push(item)
      if (trusted)
        try {
          sessionStorage.setItem(journal() + item.key, JSON.stringify(item))
        } catch {
          notify('Keep this tab open until saved')
        }
    }
    if (!demo) status = 'Pending · ' + queue.length
    const after = state
    void persist()
      .then(async () => {
        if (__DEMO__ && demo && deleting) {
          const { removedAssets } = await import('../shared/portable')
          await Promise.all(removedAssets(before, after).map((id: string) => del(id)))
        }
        afterPersist?.()
        notify()
        if (!demo) void sync()
      })
      .catch(() => notify('Device storage failed. Keep this tab open.'))
    return true
  } catch (e) {
    notify((e as Error).message)
    return false
  }
}
export async function sync() {
  if (busy || !owner || demo) return
  busy = true
  let refresh = false
  try {
    do {
      refresh = false
      const item = queue[0]
      let response: { state: State; zone: string; queued?: boolean; aiRestriction?: string | null }
      try {
        response = await api('sync', item ?? null)
      } catch (e) {
        if ((e as { status: number }).status === 403) {
          ready = false
          state = empty()
          await del(space())
        }
        if (item && [400, 409].includes((e as { status: number }).status)) {
          conflicts.push(queue.shift()!)
          await persist()
          refresh = true
          continue
        }
        throw e
      }
      zone = response.zone
      aiRestriction = response.aiRestriction ?? null
      if (item?.action.op === 'save' && item.action.source === 'Web' && !item.action.v)
        processing = response.queued ? { id: item.action.id, phase: 'pending' } : undefined
      if (item) queue.shift()
      state = response.state
      for (const q of queue)
        try {
          state = apply(state, q, Date.now(), 'You', zone)
        } catch {
          /* server resolves */
        }
      ready = true
      await persist()
    } while (queue.length || refresh || !ready)
    status = conflicts.length ? 'Conflict · ' + conflicts.length : 'All changes synced'
    notify()
    return !conflicts.length
  } catch (e) {
    status = (navigator.onLine ? 'Sync paused' : 'Offline') + ' · ' + queue.length + ' pending'
    notify(navigator.onLine ? (e as Error).message : 'Offline · showing saved data')
  } finally {
    busy = false
  }
}
export function resolveConflict(key: string) {
  conflicts = conflicts.filter((q: Envelope) => q.key !== key)
  void persist()
  void sync()
  notify()
}
export async function upload(file: File, name: string = file.name, id: string = uid()) {
  if (!file.size || file.size > 4000000) throw Error('Choose a nonempty file up to 4 MB')
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const signature = (...prefix: number[]) => prefix.every((b: number, i: number) => bytes[i] === b)
  if (!(
    (file.type === 'image/jpeg' && signature(255, 216, 255)) ||
    (file.type === 'image/png' && signature(137, 80, 78, 71, 13, 10, 26, 10)) ||
    (file.type === 'image/webp' &&
      signature(82, 73, 70, 70) &&
      String.fromCharCode(...bytes.slice(8)) === 'WEBP') ||
    (file.type === 'application/pdf' && signature(37, 80, 68, 70, 45))
  ))
    throw Error('File contents do not match its type')
  const asset = { id, name, mime: file.type as Asset['mime'], size: file.size }
  if (
    !['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].includes(asset.mime) ||
    file.size > 4000000
  )
    throw Error('Choose PNG, JPG, WebP or PDF up to 4 MB')
  await storeFile(asset.id, file)
  return asset
}
export async function storeFile(id: string, file: File) {
  // Some private WebKit sessions cannot store File objects in IndexedDB.
  if (demo) await set(id, { bytes: await file.arrayBuffer(), type: file.type })
  else {
    const { error } = await auth!.storage.from('attachments').upload(owner + '/' + id, file)
    if (error) throw Error('Upload failed')
  }
}
export async function download(a: Pick<Asset, 'id'>): Promise<Blob> {
  if (demo) {
    const file = await get<Blob | { bytes: ArrayBuffer; type: string }>(a.id)
    if (!file) throw Error('File unavailable')
    return file instanceof Blob ? file : new Blob([file.bytes], { type: file.type })
  }
  const { data, error } = await auth!.storage.from('attachments').download(owner + '/' + a.id)
  if (error) throw Error('File unavailable')
  return data
}
export async function init() {
  try {
    if (demo) {
      owner = 'demo'
      name = 'Xiaoyun Wu'
    } else {
      const session = (await auth?.auth.getSession())?.data.session
      if (!session) {
        status = auth ? 'Sign in' : 'Configure local Supabase or run npm run demo'
        notify()
        return
      }
      owner = session.user.id
      name = session.user.user_metadata.full_name || session.user.email?.split('@')[0] || 'Owner'
      if (location.pathname === '/auth/callback') history.replaceState({}, '', '/')
    }
    trusted = demo || !!localStorage.getItem('trusted:' + owner)
    const cache = trusted ? await get(space()) : null
    if (cache) {
      ;({ state, queue, conflicts, name, zone } = cache)
      for (const k of Object.keys(sessionStorage).filter((k: string) => k.startsWith(journal()))) {
        const item = JSON.parse(sessionStorage.getItem(k)!)
        if (!state.seen.includes(item.key)) {
          try {
            state = apply(state, item, Date.now(), 'You', zone)
            queue.push(item)
          } catch {
            conflicts.push(item)
          }
        }
      }
      ready = true
      notify()
    }
    if (__DEMO__ && demo) {
      if (!cache) state = (await import('../shared/seed')).seed()
      ready = true
      status = 'All changes synced'
      await persist()
      notify()
    } else {
      if (!navigator.onLine && !cache) throw Error('No saved data on this device. Reconnect first.')
      await sync()
    }
    let today = day(Date.now(), zone)
    setInterval(() => {
      const date = day(Date.now(), zone)
      if (date !== today) {
        today = date
        notify()
      }
    }, 30000)
    for (const evt of ['focus', 'online', 'offline']) window.addEventListener(evt, () => void sync())
    window.addEventListener('beforeunload', (e: BeforeUnloadEvent) => {
      if (!trusted && queue.length) e.preventDefault()
    })
  } catch (e) {
    status = 'Unable to load'
    notify((e as Error).message)
  }
}
export async function restoreDemo(next: State) {
  if (!demo) return
  state = next
  await persist()
  notify()
}
