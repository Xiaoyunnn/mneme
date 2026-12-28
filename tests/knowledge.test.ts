import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { zipSync, strToU8, unzipSync } from 'fflate'
import {
  empty,
  draft,
  collectionNames,
  collectionDeletion,
  apply,
  dispatch,
  uid,
  allowed,
  related,
  resolve,
  normalize,
  types,
  eligible,
  schema,
  matches,
  type State,
} from '../shared/core'
import { seed } from '../shared/seed'
import { inspect, pack } from '../shared/portable'
import { ask, indexNote, organize, generate, consolidate, evaluate, passages } from '../server/ai'
import { routes, route, meter, type Run } from '../server/meter'
import { period, totals } from '../shared/usage'
import { type Store, enabled } from '../server/db'
test('new editor notes require a title and body without changing Markdown or raw captures', () => {
  const save = (title: string, body: string, source?: string) =>
    dispatch(empty(), { op: 'save', id: uid(), v: 0, data: { ...draft(body), title }, source })
  for (const blank of ['', ' \n\t', '　']) {
    assert.throws(() => save(blank, 'Text'), /title and body/)
    assert.throws(() => save('Title', blank), /title and body/)
  }
  assert.equal(save('标题', '    code\n').notes[0].body, '    code\n')
  assert.equal(save('', 'A quick thought', 'Web').captures[0].raw, 'A quick thought')
})
test('deleting a collection trashes nested notes atomically and preserves original captures', () => {
  const s = seed()
  s.prefs.folders = ['Trading', 'Trading/Empty', 'Trading desk']
  s.notes[1].folder = 'Trading/Spreads'
  s.notes[5].status = 'archived'
  s.notes[6].status = 'trash'
  const action = { op: 'collection', from: 'Trading', to: '  Markets  ' } as const
  const change = { key: uid(), action }
  const renamed = apply(s, change)
  assert.equal(apply(renamed, change), renamed)
  assert.throws(() => dispatch(renamed, action), /Conflict/)
  assert.deepEqual(renamed.prefs.folders, ['Markets', 'Markets/Empty', 'Trading desk'])
  assert.equal(renamed.notes[1].folder, 'Markets/Spreads')
  assert.equal(renamed.notes[0].path, s.notes[0].path)
  assert.equal(renamed.notes[0].history[0].folder, 'Trading')
  assert.equal(renamed.notes[0].v, 2)
  assert.equal(renamed.notes[2].v, 1)
  const deletion = { key: uid(), action: collectionDeletion(renamed, 'Markets') }
  const trashed = apply(renamed, deletion)
  assert.equal(apply(trashed, deletion), trashed)
  assert.deepEqual(trashed.prefs.folders, ['Trading desk'])
  assert(!collectionNames(trashed).some((f) => f.startsWith('Markets')))
  for (const [i, n] of renamed.notes.entries()) {
    if (n.folder.startsWith('Markets') && n.status !== 'trash') {
      assert.equal(trashed.notes[i].status, 'trash')
      assert.equal(trashed.notes[i].v, n.v + 1)
      assert.equal(trashed.notes[i].body, n.body)
    } else assert.deepEqual(trashed.notes[i], n)
  }
  assert.deepEqual(trashed.captures, s.captures)
  assert.deepEqual(trashed.events, s.events)
  assert(trashed.cards.every((c) => eligible(trashed, c) === !c.stale))
  assert(trashed.cards.some((c) => c.stale))
  const child = trashed.notes[1]
  const restored = dispatch(trashed, { op: 'status', id: child.id, v: child.v, status: 'active' })
  assert(collectionNames(restored).includes('Markets/Spreads'))
  assert.throws(() => dispatch(trashed, collectionDeletion(trashed, 'Inbox')), /default/)
  for (const to of ['  ', 'trading', 'Trading/Child', 'Bad/../path', 'engineering']) {
    const from = to === 'trading' ? null : 'Trading'
    assert.throws(() => dispatch(s, { op: 'collection', from, to }))
  }
})
test('stale collection deletions cannot trash new or edited notes on sync', () => {
  const s = seed()
  const deletion = collectionDeletion(s, 'Trading')
  const added = dispatch(s, { op: 'save', id: uid(), v: 0, data: draft('New', 'Trading/Sub') })
  const n = s.notes[0]
  const edited = dispatch(s, { op: 'save', id: n.id, v: n.v, data: { ...n, body: 'Edited' } })
  assert.throws(() => dispatch(added, deletion), /Conflict/)
  assert.throws(() => dispatch(edited, deletion), /Conflict/)
  assert.throws(() => dispatch(s, { op: 'collection', from: 'Trading', to: null }), /Conflict/)
})
test('collection operations keep excluded notes private without excluding the entire Inbox', () => {
  const s = seed()
  s.prefs.blocked = ['Trading', 'Trading/Child', 'Personal']
  const renamed = dispatch(s, { op: 'collection', from: 'Trading', to: '市场' })
  assert.deepEqual(renamed.prefs.blocked, ['市场', '市场/Child', 'Personal'])
  assert(!allowed(renamed, renamed.notes[0]))
  const deleted = dispatch(renamed, collectionDeletion(renamed, '市场'))
  assert.deepEqual(deleted.prefs.blocked, ['Personal'])
  assert.equal(deleted.notes[0].allow, false)
  assert(!allowed(deleted, deleted.notes[0]))
  assert(allowed(deleted, deleted.notes[2]))
})
const fake =
  (value: unknown): Run =>
  async (_f, _data, schema) =>
    schema.parse(value)
const setup = () => {
  const s = seed()
  Object.assign(s.prefs, {
    ai: true,
    cards: true,
    organize: true,
    feedback: true,
    wiki: true,
    index: true,
    ask: true,
  })
  Object.assign(process.env, { AI_ENABLED: 'true', OPENAI_API_KEY: 'synthetic' })
  return s
}
test('AI routes, guard, accounting failure, timeout retries, opt-out in flight', async () => {
  const s = setup()
  assert.deepEqual(
    types.map((t) => route('cards', t)),
    [routes.light, routes.light, routes.standard, routes.standard, routes.standard],
  )
  assert.equal(route('ask', undefined, false, true), routes.advanced)
  assert.equal(route('cards', 'Recognition', true), routes.standard)
  assert.equal(route('feedback'), routes.standard)
  assert.equal(route('wiki'), routes.standard)
  assert.equal(route('index'), routes.embed)
  let calls = 0,
    settled = 0
  const db = {
    from: () => db,
    select: () => db,
    eq: () => db,
    lte: () => db,
    order: () => db,
    limit: () => db,
    single: () => ({ data: { verified: true, input: 1000, output: 5000 } }),
    maybeSingle: () => ({}),
  }
  const store = {
    db,
    read: async () => ({ s, rev: 1 }),
    rpc: (fn: string) => {
      if (fn === 'settle') settled++
      return 'pending'
    },
  } as unknown as Store
  const fail = meter(store, s, 1, async () => {
    calls++
    throw Error()
  })
  for (const key of ['', 'fake']) {
    process.env.OPENAI_API_KEY = key
    s.prefs.ai = !key
    for (const f of ['ask', 'index', 'organize', 'cards', 'wiki', 'feedback'] as const)
      await assert.rejects(fail(f, 'x', z.string()))
  }
  assert.equal(calls, 0)
  s.prefs.ai = true
  await assert.rejects(fail('ask', 'x', z.string()))
  assert.equal(calls, 3)
  const late = meter(store, s, 1, async () => {
    s.prefs.ai = false
    return { value: '"ok"', i: 40, u: 1, c: 0, r: 0 }
  })
  await assert.rejects(late('ask', 'x', z.string()))
  assert.equal(settled, 1)
  s.prefs.ai = true
  store.rpc = async () => {
    throw Error('offline')
  }
  await assert.rejects(fail('ask', 'x', z.string()))
  assert.equal(calls, 3)
})
test('bilingual evidence, AI organization, merge ambiguity, version conflicts and links', async () => {
  const s = setup(),
    a = s.notes[3],
    b = s.notes[4]
  const out = {
    title: '游泳',
    type: 'Experience',
    folder: 'Personal',
    tags: ['换气'],
    summary: '小结',
    markdown: a.body,
    questions: ['如何练习？'],
    candidate: b.id,
    related: [],
    reason: 'similar',
    review: false,
  }
  const next = await organize(s, a, [{ id: b.id, text: b.body }], [], fake(out))
  assert.equal(next.notes[3].title, '游泳')
  assert.equal(next.notes[3].history.length, 1)
  assert.equal(next.captures.find((x) => x.id === a.id)?.raw, a.body)
  assert.throws(() => dispatch(next, { op: 'save', id: a.id, v: a.v, data: a }))
  const restored = dispatch(next, { op: 'save', id: a.id, v: 2, data: a })
  assert.equal(restored.notes[3].v, 3)
  const w = { relationship: 'ambiguous', certain: false, addition: 'evidence', quotes: [a.body, b.body] }
  const proposal = await consolidate(s, a, b, fake(w))
  assert.equal(proposal.suggestions.length, 1)
  const merged = await consolidate(s, a, b, fake({ ...w, relationship: 'complementary', certain: true }))
  assert.equal(merged.notes[3].captures.length, 2)
  assert.equal(merged.notes[4].status, 'active')
  const rename = dispatch(merged, { op: 'save', id: b.id, v: b.v, data: { ...b, title: 'changed' } })
  assert.equal(resolve(rename, b.title)?.id, b.id)
  assert(related(rename, rename.notes[3]).some((x) => x.id === b.id))
  assert(matches(s.notes[0], '成交量'))
  assert(matches(s.notes[0], 'include_off_market_trades'))
  assert.equal(
    passages(Array.from({ length: 10 }, (_, i) => ({ id: uid(), text: i + 'x'.repeat(1800) })))
      .map((x) => x.text)
      .join('').length,
    6000,
  )
})
test('multi-note generation requires both sources, partial feedback, stale sources and privacy', async () => {
  const s = setup(),
    notes = [s.notes[0], s.notes[7]]
  const out = {
    question: 'How would you test the boundary hypothesis?',
    answer: 'Compare timestamps',
    quotes: ['same total', 'Session boundaries'],
    supported: true,
    requiresAll: true,
  }
  const next = await generate(s, notes, false, fake(out)),
    card = next.cards.at(-1)!
  assert.equal(card.sources.length, 2)
  for (const text of ['correct', 'partial', 'mistaken'])
    assert.equal(
      await evaluate(next, card, text, fake({ supported: true, citations: [1, 2], answer: text })),
      text,
    )
  assert.equal(next.events.length, 0)
  await assert.rejects(generate(next, notes, false, fake(out)))
  await assert.rejects(generate(s, notes, false, fake({ ...out, quotes: ['invented'] })))
  const updated = dispatch(next, {
    op: 'save',
    id: notes[0].id,
    v: 1,
    data: { ...notes[0], body: 'revised' },
  })
  assert(updated.cards.at(-1)!.stale)
  assert(eligible(updated, updated.cards[0]))
  const hidden = dispatch(next, {
    op: 'save',
    id: notes[1].id,
    v: 1,
    data: { ...notes[1], allow: false },
  })
  assert(hidden.cards.at(-1)!.stale)
  await assert.rejects(
    evaluate(hidden, card, 'private', async () => {
      throw Error('leaked')
    }),
    /disabled/,
  )
  assert(enabled(s, 'feedback'))
})
test('portable import twice, unsafe names, unknown YAML, backup and restore', async () => {
  const bytes = zipSync({
    '交易/a.md': strToU8('---\naliases: [别名]\ncustom: 1\n---\n#private [[b]] ![[pic.png]]'),
    'b.md': strToU8('你好'),
    'pic.png': new Uint8Array([12]),
    '.git/config': new Uint8Array(),
    'skip.md': strToU8('#no-sync'),
  })
  let s: State = empty()
  const preview = inspect(bytes, s)
  assert.equal(preview.ignored.length, 2)
  assert.equal(preview.rows[0].attachments.length, 1)
  for (const row of preview.rows)
    s = apply(s, { key: uid(), action: { op: 'save', id: row.id, v: 0, data: row.data } })
  assert(inspect(bytes, s).rows.every((x) => x.duplicate))
  const n = resolve(s, '别名')!
  assert.equal(n.links.length, 1)
  assert(!allowed(s, n))
  assert.equal(normalize(' A  B '), 'a b')
  assert.throws(() => inspect(zipSync({ '../bad.md': new Uint8Array() }), s))
  const backup = schema.parse(JSON.parse(JSON.stringify(s)))
  assert.deepEqual(backup, s)
  assert(unzipSync(await pack(backup, async () => new Blob()))['交易/a.md'])
})
test('usage trend, unresolved and cached token counts', () => {
  const row = {
    at: '2026-12-28T00:00:00Z',
    feature: 'ask',
    version: 'terra1',
    status: 'settled',
    attempt: 0,
    input: 4000,
    cached: 0,
    output: 500,
    spent: 6500000,
    held: 0,
  }
  const rows = [row, { ...row, feature: 'index', held: 1000, spent: 0, status: 'pending' }]
  assert.equal(period(rows, Date.parse(row.at)).today.spent, 6500000)
  assert.equal(totals(rows).embedding, 4000)
  assert.equal(totals(rows).held, 1000)
})
test('accepted generated cards reach target independently, duplicate citations are rejected', async () => {
  let s = setup()
  s.generated = []
  const labels = [
    'lantern',
    'studio',
    'cascade',
    'velvet',
    'mystery',
    'french',
    'bilingual',
    'alpine',
    'woodcraft',
    'foghorn',
    'melody',
    'sage',
    'coral',
    'eclipse',
    'pumpkin',
    'terrace',
    'horizon',
    'calendar',
    'windmill',
    'peach',
  ]
  for (const label of labels) {
    s = await generate(
      s,
      [s.notes[0]],
      false,
      fake({ question: label + '?', answer: 'ES', quotes: ['ES'], requiresAll: false, supported: true }),
    )
  }
  assert.deepEqual(
    types.map((t) => s.generated.filter((k) => k === t).length),
    [2, 5, 5, 5, 3],
  )
  assert.deepEqual(s.shown, [])
})
test('metered call and cache reuse settle once, budget block prevents dispatch', async () => {
  const s = setup()
  let value: unknown,
    dispatches = 0,
    settles = 0,
    block = false
  const db = {
    from: () => db,
    select: () => db,
    eq: () => db,
    lte: () => db,
    order: () => db,
    limit: () => db,
    single: () => ({ data: { verified: true, input: 1000, output: 5000 } }),
    maybeSingle: () => ({ data: value ? { value } : null }),
    upsert: (x: { value: unknown }) => {
      value = x.value
    },
  }
  const store = {
    db,
    read: async () => ({ s, rev: 1 }),
    rpc: (fn: string) => {
      if (fn === 'settle') settles++
      return block ? 'block monthly' : 'pending'
    },
  } as unknown as Store
  const run = meter(store, s, 1, async () => {
    dispatches++
    return { value: '"ok"', i: 4000, u: 500, c: 0, r: 0 }
  })
  for (let i = 0; i < 2; i++) assert.equal(await run('ask', 'x', z.string()), 'ok')
  assert.equal(dispatches, 1)
  assert.equal(settles, 1)
  block = true
  value = null
  await assert.rejects(run('ask', 'new', z.string()), /monthly/)
  assert.equal(dispatches, 1)
})
test('Ask shows both conflicting sources, rejects bad citations and falls back with zero calls', async () => {
  const s = setup()
  s.prefs.index = false
  s.notes[2].allow = false
  const store = {
    read: async () => ({ s, rev: 1 }),
    rpc: async () => s.notes.slice(0, 3).map((n) => ({ id: n.id, part: 0, score: 1 })),
  } as unknown as Store
  const out = await ask(
    store,
    'why?',
    false,
    undefined,
    true,
    true,
    fake({ answer: 'Conflicting accounts [1] and [2]', supported: true, citations: [1, 2] }),
  )
  assert.match(out.answer, /Conflicting/)
  assert.equal(out.hits.length, 2)
  assert.match(
    (
      await ask(
        store,
        '?',
        false,
        undefined,
        false,
        true,
        fake({ answer: 'wrong', supported: true, citations: [42] }),
      )
    ).answer,
    /Insufficient/,
  )
  s.prefs.ai = false
  let calls = 0
  const result = await ask(store, 'why?', false, undefined, false, true, async () => {
    calls++
    throw Error()
  })
  assert.match(result.answer, /Matching passages/)
  assert.equal(calls, 0)
})
test('changed chunk indexing reuses stored vectors', async () => {
  const n = setup().notes[0],
    cache = new Map<string, string>()
  let digest = '',
    calls = 0
  const db = {
    from: () => db,
    select: () => db,
    eq: (key: string, value: string) => {
      if (key === 'hash') digest = value
      return db
    },
    limit: () => ({ data: cache.has(digest) ? [{ embedding: cache.get(digest) }] : [] }),
    rpc: async (_name: string, args: { digest: string; vec: string }) => {
      cache.set(args.digest, args.vec)
      return {}
    },
  }
  const store = { o: uid(), db } as unknown as Store
  const run: Run = async (_f, _content, schema) => {
    calls++
    return schema.parse(Array(1536).fill(1))
  }
  await indexNote(store, n, run)
  const count = calls
  await indexNote(store, n, run)
  assert.equal(calls, count)
  await indexNote(store, { ...n, v: 2, body: n.body + '\n\n新增内容' }, run)
  assert.equal(calls, count + 1)
})
