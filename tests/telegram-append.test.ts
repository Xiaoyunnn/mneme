import assert from 'node:assert/strict'
import test from 'node:test'
import { allowed, dispatch, draft, empty, schema, uid, type State } from '../shared/core'
import { type Store, type Work } from '../server/db'
import { deliver, finishTelegramBatch, receive, type Payload } from '../server/telegram'

const at = Date.parse('2026-12-30T16:15:00Z')
const raw = '/append@mneme_bot Prices\n- 牛奶 2L — $4.50\n- Eggs 30pcs — $6.90'
const original = '# Offers\n\n| Store | Price |\n| --- | --- |\n| A | $5 |'
function library() {
  const s = empty()
  s.prefs.telegram = true
  return addNote(s, 'Lowest price records')
}
function addNote(s: State, title: string) {
  return dispatch(s, {
    op: 'save',
    id: uid(),
    v: 0,
    data: {
      ...draft(original, 'Shopping'),
      title,
      type: 'Reference',
      aliases: ['prices', '最低价'],
    },
  })
}

let update = 0
function send(s: State, text: string, callback?: string) {
  const u = {
    update_id: ++update,
    ...(callback ? { callback_query: { data: callback } } : { message: { text, date: at / 1000 } }),
  } as unknown as Parameters<typeof receive>[1]
  const work: Work[] = []
  let next = receive(s, u, work, 'test')
  assert.equal(work.length, 1)
  assert.equal(work[0].kind, 'telegram')
  assert.equal(work[0].key, 'tg:test:' + update)
  if (!callback) {
    const timer = work.pop()!.payload as Payload
    assert.equal(timer.cmd, 'batch')
    next = finishTelegramBatch(next, work, timer.id)
    assert.equal(work.length, 1)
  }
  const payload = work[0].payload as Payload
  assert.equal(payload.text, '')
  return { next: schema.parse(next), payload }
}

async function reply(s: State, payload: Payload) {
  let message = ''
  let buttons: { text: string; callback_data?: string; url?: string }[] = []
  const store = { read: async () => ({ s, rev: 1 }) } as unknown as Store
  const api = {
    sendMessage: async (
      _chat: string,
      text: string,
      options: { reply_markup?: { inline_keyboard: (typeof buttons)[] } },
    ) => {
      message = text
      buttons = options.reply_markup?.inline_keyboard.flat() ?? []
    },
  } as unknown as Parameters<typeof deliver>[2]
  await deliver(store, payload, api, 'fake')
  return { message, buttons }
}

test('Telegram appends dated text by exact title or alias and retains separate immutable originals', async () => {
  const s = library()
  const [before] = s.notes
  assert.equal(s.prefs.ai, false)
  const { next, payload } = send(s, raw)
  const [n] = next.notes
  assert.equal(next.notes.length, 1)
  assert.equal(n.id, before.id)
  assert.equal(n.v, before.v + 1)
  assert.equal(n.body, original + '\n\n**2026-12-31**\n\n' + raw.split('\n').slice(1).join('\n'))
  assert.equal(n.type, 'Reference')
  assert.deepEqual(n.aliases, before.aliases)
  assert.equal(n.history.at(-1)?.body, original)
  assert.deepEqual(n.history.at(-1)?.captures, before.captures)
  assert.deepEqual(next.captures[0], s.captures[0])
  assert.deepEqual(next.captures[1], {
    raw,
    at,
    source: 'Telegram · append',
    id: n.captures[1],
    language: 'zh',
    files: [],
  })
  assert(allowed(next, n))
  const confirmation = await reply(next, payload)
  assert.match(confirmation.message, /Appended to Lowest price records/)
  assert(confirmation.buttons[0].url?.endsWith('/library/' + n.id))

  Object.assign(next.prefs, {
    ai: true,
    organize: true,
    index: true,
    cards: true,
    webExtract: true,
  })
  const second = send(next, '/append LOWEST  price records\nhttps://example.org/offer').next
  assert.equal(second.notes[0].v, 3)
  assert.equal(second.notes[0].captures.length, 3)
  const third = send(second, '/append 最低价\n米 $7').next
  assert.equal(third.notes[0].v, 4)
  assert(allowed(third, third.notes[0]))
})

test('Ambiguous Telegram append waits for a versioned choice and consumes it only once', async () => {
  const s = addNote(library(), 'Weekly offers')
  const { next, payload } = send(s, raw)
  assert.deepEqual(next.notes, s.notes)
  assert.deepEqual(next.captures, s.captures)
  const { buttons } = await reply(next, payload)
  assert.equal(buttons.length, 3)
  assert.match(buttons[1].text, /Lowest price records/)
  for (const b of buttons) assert(Buffer.byteLength(b.callback_data!) <= 64)
  const malformed = send(next, '', buttons[0].callback_data!.slice(0, -1))
  assert.equal(malformed.payload.append?.status, 'stale')
  assert.deepEqual(malformed.next, next)
  const selected = send(next, '', buttons[1].callback_data)
  assert.equal(selected.next.notes[1].v, 2)
  assert.equal(selected.next.captures.at(-1)?.raw, raw)
  assert.deepEqual(selected.next.notes[0], s.notes[0])
  assert.equal(selected.next.pendingAppends?.length, 0)
  const repeat = send(selected.next, '', buttons[0].callback_data)
  assert.deepEqual(repeat.next, selected.next)
  assert.equal(repeat.payload.append?.status, 'stale')

  const cancel = send(next, '', buttons[2].callback_data)
  assert.equal(cancel.payload.append?.status, 'cancelled')
  assert.equal(cancel.next.pendingAppends?.length, 0)
  assert.deepEqual(cancel.next.notes, s.notes)

  const n = next.notes[1]
  const edited = dispatch(next, { op: 'save', id: n.id, v: n.v, data: { ...n, body: 'Edited' } })
  const stale = send(edited, '', buttons[1].callback_data)
  assert.deepEqual(stale.next, edited)
  assert.equal(stale.payload.append?.status, 'stale')
  const disabled = dispatch(next, { op: 'prefs', data: { ...s.prefs, telegram: false } })
  assert.equal(disabled.pendingAppends, undefined)
})

test('Telegram append refuses incomplete, missing, restricted and oversized targets without creating a note', async () => {
  const s = library()
  for (const text of [
    '/append',
    '/append prices',
    '/append prices\n  ',
    '/append \nMilk',
    '/append price\nMilk',
  ]) {
    const { next, payload } = send(s, text)
    assert.deepEqual(next, s)
    assert.match((await reply(next, payload)).message, /No eligible note|Send \/append/)
  }
  const [n] = s.notes
  n.body = 'a'.repeat(200000)
  const full = send(s, raw)
  assert.equal(full.payload.append?.status, 'full')
  assert.deepEqual(full.next, s)
  n.body = original
  for (const restriction of [
    { allow: false },
    { status: 'archived' },
    { status: 'trash' },
    { body: '#private' },
  ]) {
    const restricted = structuredClone(s)
    Object.assign(restricted.notes[0], restriction)
    const result = send(restricted, raw)
    assert.equal(result.payload.append?.status, 'missing')
    assert.deepEqual(result.next, restricted)
  }
  s.prefs.blocked = ['Shopping']
  assert.deepEqual(send(s, raw).next, s)
})

test('Telegram append rechecks privacy before confirming and preserves private source markers', async () => {
  const s = library()
  const { next, payload } = send(s, '/append prices\n#private 牛奶 $4')
  const [n] = next.notes
  const confirmation = await reply(next, payload)
  assert.equal(confirmation.message, 'Entry appended.')
  assert.deepEqual(confirmation.buttons, [])
  const edited = dispatch(next, { op: 'save', id: n.id, v: n.v, data: { ...n, body: original } })
  assert(!allowed(edited, edited.notes[0]))
})
