import test from 'node:test'
import { config as clock } from '../netlify/functions/clock'
import assert from 'node:assert/strict'
import { daily, finishTelegramBatch, receive, callback, valid, deliver } from '../server/telegram'
import { seed } from '../shared/seed'
import {
  type Note,
  type Card,
  type CardSource,
  apply,
  current,
  dispatch,
  uid,
  day,
  empty,
  pending,
  select,
  balance,
  types,
  weights,
  previews,
  randomNote,
  draft,
  type Kind,
} from '../shared/core'
import { type Store, type Work } from '../server/db'
const now = Date.parse('2026-12-28T00:00Z')
test('Netlify checks every ten minutes and queues a single daily delivery key', () => {
  assert.equal(clock.schedule, '*/10 * * * *')
  const s = seed(now)
  s.prefs.telegram = s.prefs.delivery = true
  s.prefs.time = '08:07'
  assert.deepEqual(daily(s, now), [])
  const first = daily(s, now + 10 * 60000)
  assert.equal(first.length, 1)
  assert.equal(daily(s, now + 20 * 60000)[0].key, first[0].key)
})
test('Singapore morning, quiet day, duplicate dispatch and offline replay', () => {
  const s = seed(now)
  s.prefs.telegram = s.prefs.delivery = true
  assert.equal(daily(s, now - 1).length, 0)
  assert.equal(new Set([...daily(s, now), ...daily(s, now + 3600000)].map((x: Work) => x.key)).size, 1)
  assert.notEqual(day(now - 28800001), day(now - 28800000))
  assert.deepEqual(pending(empty(), now), [])
  const r = dispatch(s, { op: 'start', id: uid(), extra: false }, now),
    c = current(r)!
  const button = 'rate:' + r.session!.id + ':0:' + c.v + ':3'
  const next = callback(r, button)
  assert.equal(next.events.length, 1)
  assert.throws(() => callback(next, button))
  assert.throws(() =>
    dispatch(next, { op: 'grade', id: c.id, v: c.v, session: r.session!.id, rating: 4 }),
  )
  const skip = {
    key: uid(),
    action: { op: 'grade' as const, id: current(next)!.id, v: 1, rating: 0, session: r.session!.id },
  }
  const after = apply(next, skip)
  assert.equal(apply(after, skip), after)
  assert.equal(after.events.length, 1)
  assert.equal(after.shown.length, 3)
  assert.deepEqual(randomNote(after, now, s.notes[0].id) !== s.notes[0], true)
  assert.equal(previews(c).length, 4)
})
test('separate 20-card streams, urgency, missing types and variable limits', () => {
  let s = seed(now)
  const generated: Kind[] = []
  const template = s.cards[0]
  s.cards = []
  for (let i = 0; i < 20; i++) {
    generated.push(balance(generated))
    for (const type of types)
      s.cards.push({
        ...template,
        id: uid(),
        type,
        sources: [{ id: s.notes[0].id, v: 1, quote: 'ES' }],
      })
  }
  for (let k = 0; k < 4; k++) {
    const at = now + k * 86400000
    s = dispatch(s, { op: 'start', extra: false, id: uid() }, at)
    while (current(s))
      s = dispatch(s, { op: 'grade', session: s.session!.id, id: current(s)!.id, v: 1, rating: 0 }, at)
  }
  for (const hist of [generated, s.shown])
    assert.deepEqual(
      types.map((t: Kind) => hist.filter((x: Kind) => x === t).length),
      weights,
    )
  s.prefs.limit = 3
  assert.equal(select(s, now).length, 3)
  assert.equal(balance([], ['Recognition']), 'Recognition')
  const urgent = s.cards.at(-1)!
  urgent.memory = JSON.parse(JSON.stringify(previews(urgent, now - 86400000)[0].card))
  assert.equal(select(s, now)[0], urgent.id)
})
test('tied reviews preserve order and recheck original capture privacy on every pass', () => {
  const s = seed(now)
  const [first, second] = s.cards
  second.type = first.type
  s.cards = [first, second]
  const source = s.notes.find((n: Note) => n.id === first.sources[0].id)!
  const capture = { ...s.captures[0], id: uid(), source: 'Obsidian', raw: '中文' }
  s.captures.push(capture)
  source.captures.push(capture.id)
  assert.deepEqual(select(s, now), [first.id, second.id])
  s.session = { id: uid(), queue: [second.id, first.id], pos: 0, date: day(now), extra: false }
  assert.deepEqual(pending(s, now), s.session.queue)
  capture.raw = '#private'
  assert.deepEqual(select(s, now, true), [second.id])
  assert.deepEqual(pending(s, now), [second.id])
})
test('private webhook, unrelated replies, stable operation key and private notes', () => {
  Object.assign(process.env, {
    TELEGRAM_WEBHOOK_SECRET: 'fake',
    TELEGRAM_ALLOWED_USER_ID: '7',
    TELEGRAM_CHAT_ID: '7',
  })
  const u = {
    update_id: 3,
    message: {
      chat: { type: 'private', id: 7 },
      from: { id: 7 },
      text: '成交量 daily bar',
      date: now / 1000,
      reply_to_message: { message_id: 21 },
    },
  } as unknown as Parameters<typeof valid>[0]
  assert(valid(u, 'fake'))
  assert(!valid(u, 'x'))
  const s = empty()
  s.prefs.telegram = true
  const work: Work[] = []
  const batch = receive(s, u, work, 'bot')
  const next = finishTelegramBatch(batch, [], batch.telegramBatch!.token)
  receive(s, u, work, 'bot')
  assert.equal(work[0].key, work[1].key)
  assert.equal(next.captures.length, 1)
  assert.equal(next.notes[0].body, u.message!.text)
  u.message!.from.id = 2
  assert(!valid(u, 'fake'))
  assert(
    !randomNote(
      dispatch(empty(), { op: 'save', data: draft('#private secret'), id: uid(), v: 0 }, now),
      now + 86400000,
    ),
  )
})

test('Telegram transport shares the session, supports reply, no automatic grade or casual grade', async () => {
  let s = seed(Date.now()),
    rev = 0
  s.prefs.telegram = s.prefs.delivery = true
  const store = {
    read: async () => ({ s, rev }),
    commit: async (base: number, state: typeof s) => {
      assert.equal(base, rev)
      s = state
      rev++
      return true
    },
    mutate: async (fn: (state: typeof s) => typeof s) => {
      s = fn(s)
      rev++
      return s
    },
  } as unknown as Store
  const messages: string[] = []
  const api = {
    sendMessage: async (_chat: string, text: string) => {
      messages.push(text)
      return { message_id: messages.length }
    },
  } as unknown as Parameters<typeof deliver>[2]
  const payload = { id: uid(), epoch: 0, text: '', cmd: 'review' }
  await deliver(store, { ...payload, date: day() }, api, '7')
  assert.equal(messages[0], current(s)?.question)
  assert.equal(s.shown.length, 1)
  await deliver(store, { ...payload, cmd: 'answer', reply: 1, text: 'test' }, api, '7')
  assert(messages[1].includes(current(s)!.answer))
  assert.equal(s.events.length, 0)
  const rate = { ...payload, callback: 'rate:' + s.session!.id + ':0:1:3' }
  await deliver(store, rate, api, '7')
  await deliver(store, rate, api, '7')
  assert.equal(s.events.length, 1)
  const web = dispatch(s, { op: 'start', id: uid(), extra: false })
  assert.equal(web.session!.pos, 1)
  const before = JSON.stringify([s.shown, s.events, s.cards])
  await deliver(store, { ...payload, cmd: 'random' }, api, '7')
  const first = s.last
  await deliver(store, { ...payload, cmd: 'random' }, api, '7')
  assert.notEqual(first, s.last)
  assert.equal(JSON.stringify([s.shown, s.events, s.cards]), before)
  const capture = s.notes[0]
  await deliver(store, { ...payload, cmd: 'undo' }, api, '7')
  assert.match(messages.at(-1)!, /Permanently delete/)
  await deliver(store, { ...payload, cmd: 'help', callback: 'undo:' + capture.id }, api, '7')
  assert(s.notes.some((n: Note) => n.id === capture.id))
  await deliver(store, { ...payload, cmd: 'help', callback: 'delete:' + capture.id }, api, '7')
  assert(!s.notes.some((n: Note) => n.id === capture.id))
  assert(!s.cards.some((c: Card) => c.sources.some((source: CardSource) => source.id === capture.id)))
  s = empty()
  s.prefs.telegram = s.prefs.delivery = true
  const count = messages.length
  await deliver(store, { ...payload, date: day() }, api, '7')
  assert.equal(messages.length, count)
})
