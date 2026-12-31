import { InlineKeyboard } from 'grammy'
import {
  allowed,
  day,
  draftSchema,
  evidenceIndex,
  normalize,
  note,
  telegramAppendSource,
  type Note,
  type PendingAppend,
  type State,
  type TelegramPart,
} from '../shared/core'
import { change, zone } from './db'

export type AppendReceipt =
  | { status: 'invalid' | 'missing' | 'many' | 'stale' | 'cancelled' | 'full' }
  | { status: 'choose' | 'saved'; id: string }

const instructions =
  'Send /append followed by the exact title or alias, then the text on a new line.\n\n/append prices\n- Milk 2L — $4.50'
const replies = {
  invalid: instructions,
  missing: 'No eligible note matched that title or alias. Nothing was added.',
  many: 'Too many matches. Give the intended note a unique alias and try again.',
  stale: 'This choice is no longer available. Send /append again to add another entry.',
  cancelled: 'Append cancelled.',
  full: 'The entry would exceed the note size limit. Nothing was added.',
}

function parse(raw: string) {
  const newline = raw.indexOf('\n')
  if (newline < 0) return
  const name = normalize(raw.slice(0, newline).replace(/^\/append(?:@\w+)?\s*/i, ''))
  const text = raw.slice(newline + 1)
  if (name && text.trim()) return { name, text }
}

function matches(n: Note, name: string) {
  return [n.title, ...n.aliases].some((value) => normalize(value) === name)
}

type Result = [State, AppendReceipt]

function save(s: State, pending: PendingAppend, n: Note, text: string): Result {
  const entry = '**' + day(pending.at, zone) + '**\n\n' + text
  const body = n.body ? n.body + '\n\n' + entry : entry
  if (!draftSchema.shape.body.safeParse(body).success) return [s, { status: 'full' }]
  const next = change(
    s,
    {
      op: 'save',
      id: n.id,
      v: n.v,
      data: { ...n, body },
      source: telegramAppendSource,
      raw: pending.parts?.[0].raw ?? pending.raw,
      telegramParts: pending.parts?.slice(1),
      created: pending.at,
    },
    pending.id,
    'Telegram',
  )
  return [next, { status: 'saved', id: n.id }]
}

// Both the edit and its Telegram receipt commit under the incoming update key.
// Only an ambiguous request needs to retain its text until a button is chosen.
export function startAppend(
  s: State,
  id: string,
  raw: string,
  at: number,
  parts?: TelegramPart[],
): Result {
  const input = parse(raw)
  if (!input) return [s, { status: 'invalid' }]
  const index = evidenceIndex(s)
  const notes = s.notes.filter((n) => matches(n, input.name) && allowed(s, n, index))
  if (!notes.length) return [s, { status: 'missing' }]
  if (notes.length > 99) return [s, { status: 'many' }]
  const pending = { id, raw, at, parts, targets: notes.map(({ id, v }) => ({ id, v })) }
  if (notes.length === 1) return save(s, pending, notes[0], input.text)
  return [
    { ...s, pendingAppends: [...(s.pendingAppends ?? []), pending] },
    { status: 'choose', id },
  ]
}

export function chooseAppend(s: State, callback: string): Result {
  const action = /^append:([^:]+):(cancel|0|[1-9]\d?)$/.exec(callback)
  if (!action) return [s, { status: 'stale' }]
  const [, id, choice] = action
  const pending = s.pendingAppends?.find((item) => item.id === id)
  if (!pending) return [s, { status: 'stale' }]
  const next = { ...s, pendingAppends: s.pendingAppends?.filter((item) => item.id !== id) }
  if (choice === 'cancel') return [next, { status: 'cancelled' }]
  const target = pending.targets[Number(choice)]
  const n = target && note(s, target.id)
  const input = parse(pending.raw)
  if (!input || !allowed(s, n) || n.v !== target.v || !matches(n, input.name))
    return [s, { status: 'stale' }]
  return save(next, pending, n, input.text)
}

export function appendReply(
  s: State,
  receipt: AppendReceipt,
  open: (id: string) => InlineKeyboard,
): [string, InlineKeyboard?] {
  if (receipt.status === 'saved') {
    const n = note(s, receipt.id)
    return allowed(s, n) ? ['Appended to ' + n.title, open(n.id)] : ['Entry appended.']
  }
  if (receipt.status !== 'choose') return [replies[receipt.status]]
  const pending = s.pendingAppends?.find((item) => item.id === receipt.id)
  if (!pending) return [replies.stale]
  const keyboard = new InlineKeyboard()
  const prefix = 'append:' + pending.id + ':'
  const index = evidenceIndex(s)
  for (const [i, target] of pending.targets.entries()) {
    const n = index.notes.get(target.id)
    if (!allowed(s, n, index) || n.v !== target.v) continue
    const label = [n.title.slice(0, 32), n.folder.slice(0, 20), n.id.slice(0, 6)].join(' · ')
    keyboard.text(label, prefix + i).row()
  }
  keyboard.text('Cancel', prefix + 'cancel')
  return [
    'Choose a note for this entry.\n\n' + pending.raw.split('\n', 1)[0].slice(0, 240),
    keyboard,
  ]
}
