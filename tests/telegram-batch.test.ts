import assert from 'node:assert/strict'
import test from 'node:test'
import { allowed, dispatch, draft, empty, schema, uid, type State } from '../shared/core'
import type { Store, Work } from '../server/db'
import { drain } from '../server/jobs'
import {
  finishTelegramBatch,
  receive,
  waitForTelegramBatch,
  type Payload,
} from '../server/telegram'

Object.assign(process.env, { AI_ENABLED: 'true', OPENAI_API_KEY: 'synthetic' })
const now = Date.parse('2026-12-31T01:00:00Z')
function library() {
  const s = empty()
  Object.assign(s.prefs, { telegram: true, ai: true, organize: true })
  return s
}

test('A restarted worker saves an overdue batch once and respects revoked AI permissions', async () => {
  const timers: Work[] = []
  let s = receive(library(), message(1, '原始记录'), timers, 'bot', Date.now() - 10000)
  s = dispatch(s, { op: 'prefs', data: { ...s.prefs, ai: false } })
  const queue = [timers[0], timers[0]].map((job) => ({ ...job, tries: 1, claim_id: uid() }))
  const followups: Work[] = []
  const store = {
    rpc: async (name: string) => {
      if (name === 'claim') return queue.splice(0, 1)
      assert.equal(name, 'update_job')
      return true
    },
    mutate: async (fn: (state: State, work: Work[]) => State) => {
      s = fn(schema.parse(s), followups)
    },
  } as unknown as Store
  await drain(store)
  assert.equal(s.telegramBatch, undefined)
  assert.equal(s.notes.length, 1)
  assert.equal(s.notes[0].body, '原始记录')
  assert.deepEqual(
    followups.map((job) => job.kind),
    ['telegram'],
  )
})
function message(update_id: number, text: string) {
  return { update_id, message: { text, date: now / 1000 + update_id } } as unknown as Parameters<
    typeof receive
  >[1]
}

test('Each text resets a durable five-second window, then queues one save receipt and organization', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now })
  let s = library()
  const work: Work[] = []
  const store = {
    mutate: async (fn: (s: State, w: Work[]) => State) => {
      s = fn(s, work)
    },
  } as unknown as Store
  function send(id: number, text: string) {
    const timers: Work[] = []
    s = schema.parse(receive(s, message(id, text), timers, 'test'))
    assert.equal(timers.length, 1)
    const timer = timers[0].payload as Payload
    assert.equal(timer.batchUntil, Date.now() + 5000)
    assert.equal(timer.text, '')
    return waitForTelegramBatch(store, timer.id, timer.batchUntil!)
  }
  const first = send(1, '/save 标题')
  t.mock.timers.tick(4000)
  const second = send(2, 'part two')
  t.mock.timers.tick(1000)
  await first
  assert.equal(s.notes.length, 0)
  t.mock.timers.tick(3000)
  const third = send(3, '第三段')
  const token = s.telegramBatch!.token
  assert.equal(receive(s, message(3, '第三段'), work, 'test'), s)
  t.mock.timers.tick(4999)
  await second
  assert.equal(s.notes.length, 0)
  assert.equal(work.length, 0)
  t.mock.timers.tick(1)
  await third
  assert.equal(s.telegramBatch, undefined)
  assert.equal(s.notes.length, 1)
  assert.equal(s.notes[0].body, '标题\npart two\n第三段')
  assert.deepEqual(
    s.captures.map((c) => c.raw),
    ['/save 标题', 'part two', '第三段'],
  )
  assert.deepEqual(
    s.notes[0].captures,
    s.captures.map((c) => c.id),
  )
  assert(allowed(s, s.notes[0]))
  assert.equal(finishTelegramBatch(s, work, token), s)
  assert.deepEqual(
    work.map((w) => w.kind),
    ['telegram', 'ai'],
  )
  assert.equal((work[1].payload as { f: string }).f, 'organize')
})

test('Commands and elapsed windows separate captures even when the earlier worker is late', () => {
  const work: Work[] = []
  let s = receive(library(), message(1, 'one'), work, 'bot', now)
  s = receive(s, message(2, '/save two'), work, 'bot', now + 500)
  assert.equal(s.notes[0].body, 'one')
  s = receive(s, message(3, 'three'), work, 'bot', now + 5500)
  assert.equal(s.notes[0].body, 'two')
  s = receive(s, message(4, '/help'), work, 'bot', now + 5600)
  assert.equal(s.telegramBatch, undefined)
  assert.equal(s.notes[0].body, 'three')
  assert.equal((work.at(-1)!.payload as Payload).cmd, 'help')
})

test('Split append creates one version, all originals and no AI work', () => {
  const target = uid()
  const initial = dispatch(library(), { op: 'save', id: target, v: 0, data: draft('Prices') })
  const work: Work[] = []
  let s = receive(initial, message(2, '- 米 $5'), work, 'bot', now)
  s = receive(s, message(1, '/append Prices'), work, 'bot', now + 200)
  s = receive(s, message(3, '- Milk $4'), work, 'bot', now + 300)
  s = finishTelegramBatch(s, work, s.telegramBatch!.token)
  assert.equal(s.notes.length, 1)
  assert.equal(s.notes[0].v, 2)
  assert.equal(s.notes[0].body, 'Prices\n\n**2026-12-31**\n\n- 米 $5\n- Milk $4')
  assert.deepEqual(
    s.captures.map((c) => c.raw),
    ['Prices', '/append Prices', '- 米 $5', '- Milk $4'],
  )
  assert(work.every((w) => w.kind === 'telegram'))
  assert.equal((work.at(-1)!.payload as Payload).append?.status, 'saved')
})

test('A private continuation protects the whole batch and message order follows Telegram update IDs', () => {
  const work: Work[] = []
  let s = receive(library(), message(2, '#private 中文'), work, 'bot', now)
  s = receive(s, message(1, 'first'), work, 'bot', now + 100)
  s = finishTelegramBatch(s, work, s.telegramBatch!.token)
  assert.equal(s.notes[0].body, 'first\n#private 中文')
  assert(!allowed(s, s.notes[0]))
  assert(work.every((w) => w.kind === 'telegram'))
})
