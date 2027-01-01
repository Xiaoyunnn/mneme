import { isDeepStrictEqual } from 'node:util'
import { type UnzipFileInfo, unzipSync } from 'fflate'
import { z } from 'zod'
import {
  type Note,
  type CardSource,
  type StoredAsset,
  eligible,
  evidenceIndex,
  schema,
} from '../shared/core'
import { assets, markdown, path, safe } from '../shared/portable'
import { hash, projectNotes } from '../server/db'

export class ImportError extends Error {}
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new ImportError(message)
}
function unique(items: { id: string }[], name: string) {
  const ids = new Set(items.map((x: { id: string }) => x.id))
  check(ids.size === items.length, 'Duplicate ' + name + ' ID.')
  return ids
}

// Validate the same snapshot used by the app, before contacting either service.
// Do not include offending values in error messages. They may be private.
export function prepare(json: Buffer, zip: Buffer) {
  check(
    json.length <= 4_300_000 && zip.length <= 100_000_000,
    'Backup exceeds the supported import size.',
  )
  const raw = JSON.parse(json.toString('utf8'))
  const parsed = z
    .object({ version: z.literal(1), state: schema })
    .strict()
    .safeParse(raw)
  check(parsed.success && isDeepStrictEqual(raw, parsed.data), 'Expected an unmodified Mneme v1 backup.')
  const s = parsed.data.state
  check(s.notes.length > 0, 'Empty backup.')
  const notes = unique(s.notes, 'note'),
    captures = unique(s.captures, 'capture'),
    cards = unique(s.cards, 'card')
  unique(s.events, 'review event')
  for (const n of s.notes) {
    check(
      n.links.every((id: string) => notes.has(id)) && (!n.merged || notes.has(n.merged)),
      'Missing linked note.',
    )
    for (const v of [n, ...n.history]) {
      // A derived Wiki article can outlive its last permanently deleted source.
      check(
        (n.derived || v.captures.length) && v.captures.every((id: string) => captures.has(id)),
        'Missing capture.',
      )
    }
  }
  const index = evidenceIndex(s)
  for (const c of s.cards) {
    check(
      c.sources.every((x: CardSource) => notes.has(x.id)),
      'Missing card source.',
    )
    check(
      c.stale || eligible(s, { ...c, suspended: false }, index),
      'Card evidence or privacy settings no longer match.',
    )
  }
  if (s.session) {
    const { queue, pos } = s.session
    check(
      pos >= 0 && pos <= queue.length && queue.slice(pos).every((id: string) => cards.has(id)),
      'Invalid review position.',
    )
  }
  let total = 0
  const names = new Set<string>()
  const files = unzipSync(zip, {
    filter: (f: UnzipFileInfo) => {
      check(
        safe(f.name) &&
          !names.has(f.name) &&
          names.size < 5000 &&
          f.originalSize <= 4_000_000 &&
          (total += f.originalSize) <= 100_000_000,
        'Unsafe, duplicate or oversized ZIP entry.',
      )
      names.add(f.name)
      return true
    },
  })
  const paths = new Set<string>()
  for (const n of s.notes.filter((x: Note) => x.status === 'active')) {
    const p = paths.has(path(n)) ? n.id + '.md' : path(n)
    check(
      !paths.has(p) && !!files[p] && Buffer.from(files[p]).equals(Buffer.from(markdown(n))),
      'Markdown ZIP does not match the JSON backup.',
    )
    paths.add(p)
  }
  const attachments = assets(s).map((a: StoredAsset) => {
    const bytes = files['.mneme/' + a.id]
    check(bytes && bytes.length === a.size, 'Missing or incomplete attachment.')
    return { ...a, bytes: Buffer.from(bytes) }
  })
  // Restoring an archive is never permission to enable paid or outbound actions.
  s.prefs.ai = s.prefs.delivery = s.prefs.telegram = false
  delete s.prefs.webExtract
  delete s.prefs.notifyCapture
  delete s.prompt
  delete s.cardReviews
  delete s.pendingAppends
  delete s.telegramBatch
  const fingerprint = hash(
    JSON.stringify([s, ...attachments.map((a: Bundle['attachments'][number]) => [a.id, hash(a.bytes)])]),
  )
  return { state: s, projection: projectNotes(s), fingerprint, attachments }
}
export type Bundle = ReturnType<typeof prepare>
export interface Deployment {
  migrate(): Promise<void>
  importVault(bundle: Bundle, preflight: boolean): Promise<string>
  ensureAttachment(a: Bundle['attachments'][number]): Promise<void>
  trigger(): Promise<void>
}
function checkTarget(status: string) {
  if (status === 'owner_mismatch')
    throw new ImportError(
      'Verify the Google account and run scripts/bootstrap.sql for the same owner first.',
    )
  if (status === 'occupied')
    throw new ImportError('The vault has already been used. No data was replaced.')
  if (status === 'different_backup')
    throw new ImportError('Another backup was already imported. Nothing was replaced.')
}
export async function deploy(bundle: Bundle, services: Deployment, apply: boolean = false) {
  if (!apply) return 'dry_run'
  await services.migrate()
  let result = await services.importVault(bundle, true)
  checkTarget(result)
  if (result === 'ready') {
    for (const a of bundle.attachments) await services.ensureAttachment(a)
    result = await services.importVault(bundle, false)
    checkTarget(result)
  }
  check(
    result === 'already_imported' || result === 'imported',
    'Supabase did not confirm the import. Deployment stopped.',
  )
  await services.trigger()
  return result
}
