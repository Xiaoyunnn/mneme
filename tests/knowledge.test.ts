import { meterDb, aiState } from './ai-fixture'
import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { zipSync, strToU8, unzipSync } from 'fflate'
import {
  type Note,
  type Card,
  type Capture,
  type CardSource,
  type Kind,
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
import { type ImportRow, inspect, pack, removedAssets } from '../shared/portable'
import {
  type Hit,
  ask,
  indexNote,
  organize,
  generate,
  decideCard,
  consolidate,
  evaluate,
  passages,
} from '../server/ai'
import { routes, route, meter, type Run } from '../server/meter'
import { period, totals } from '../shared/usage'
import {
  type Feature,
  type Store,
  enabled,
  job,
  queueClassification,
  queueIndexing,
  type Work,
} from '../server/db'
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
test('deleting a collection permanently removes nested, archived and trashed members atomically', () => {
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
  const deleted = apply(renamed, deletion)
  assert.equal(apply(deleted, deletion), deleted)
  assert.deepEqual(deleted.prefs.folders, ['Trading desk'])
  assert(!collectionNames(deleted).some((f: string) => f.startsWith('Markets')))
  assert.equal(Object.keys(deletion.action.versions).length, 6)
  assert.equal(deleted.notes.length, s.notes.length - 6)
  assert.equal(deleted.captures.length, s.captures.length - 6)
  for (const id of Object.keys(deletion.action.versions)) {
    assert(!JSON.stringify(deleted).includes(id))
  }
  assert.equal(deleted.cards.length, 2)
  assert(deleted.cards.every((c: Card) => eligible(deleted, c)))
  assert.throws(() => dispatch(deleted, collectionDeletion(deleted, 'Inbox')), /default/)
  for (const to of ['  ', 'trading', 'Trading/Child', 'Bad/../path', 'engineering']) {
    const from = to === 'trading' ? null : 'Trading'
    assert.throws(() => dispatch(s, { op: 'collection', from, to }))
  }
})
test('stale collection deletions cannot remove new or edited notes on sync', () => {
  const s = seed()
  const deletion = collectionDeletion(s, 'Trading')
  assert.throws(() => dispatch(s, { ...deletion, permanent: undefined }), /Conflict/)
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
  assert.equal(allowed(renamed, renamed.notes[0]), false)
  const linked = renamed.notes[4]
  linked.captures.push(renamed.notes[0].id)
  assert.equal(allowed(renamed, linked), false)
  const deleted = dispatch(renamed, collectionDeletion(renamed, '市场'))
  assert.equal(deleted.notes.find((n: Note) => n.id === linked.id)?.allow, false)
  assert.deepEqual(deleted.prefs.blocked, ['Personal'])
  assert(!deleted.notes.some((n: Note) => n.id === renamed.notes[0].id))
  assert(
    allowed(
      deleted,
      deleted.notes.find((n: Note) => n.id === renamed.notes[2].id),
    ),
  )
})
test('permanent deletion unlinks notes, review history, mixed cards and unshared files', () => {
  const s = seed()
  const [target, survivor] = s.notes
  const file = { id: uid(), name: 'document.pdf', mime: 'application/pdf', size: 10 } as const
  const shared = { ...file, id: uid() }
  target.files = [file, shared]
  survivor.files = [shared]
  survivor.body += ' See [[成交量|Volume]] and [[Daily bars vs. intraday totals]].'
  survivor.links.push(target.id)
  s.dismissed.push([target.id, survivor.id].sort().join())
  s.last = target.id
  s.suggestions.push({
    a: survivor.id,
    b: target.id,
    av: 1,
    bv: 1,
    reason: '',
    quotes: [],
    proposal: 'proposal',
  })
  const [kept, graded, mixed, next] = s.cards
  mixed.sources.push(graded.sources[0])
  s.session = {
    id: uid(),
    date: '2026-12-28',
    queue: [graded.id, kept.id, mixed.id, next.id],
    pos: 2,
    extra: false,
  }
  s.prompt = { session: s.session.id, card: mixed.id, message: 12 }
  s.events.push({
    id: uid(),
    card: graded.id,
    session: s.session.id,
    rating: 2,
    at: 123,
    revision: 1,
    log: '',
  })
  const op = { op: 'delete', id: target.id, v: target.v } as const
  assert.throws(() => dispatch(s, { ...op, v: 0 }), /Conflict/)
  const deleted = dispatch(s, op)
  assert.equal(resolve(deleted, '成交量'), undefined)
  assert.equal(deleted.notes[0].body.endsWith('See Volume and Daily bars vs. intraday totals.'), true)
  assert.equal(deleted.notes[0].v, 2)
  assert.equal(deleted.notes[0].links.length, 0)
  assert.equal(deleted.suggestions.length, 0)
  assert.equal(deleted.dismissed.length, 0)
  assert.equal(deleted.events.length, 0)
  assert.equal(deleted.prompt, undefined)
  assert.deepEqual(deleted.session?.queue, [kept.id, next.id])
  assert.equal(deleted.session?.pos, 1)
  assert(!deleted.cards.some((c: Card) => c.sources.some((x: CardSource) => x.id === target.id)))
  assert(!JSON.stringify(deleted).includes(target.id))
  assert.deepEqual(removedAssets(s, deleted), [file.id])
  assert.deepEqual(
    removedAssets(s, dispatch(s, collectionDeletion(s, 'Trading'))).sort(),
    [file.id, shared.id].sort(),
  )
  assert.equal(schema.safeParse(deleted).success, true)
})

test('deleting either side of a merge leaves no live reference to the deleted note', () => {
  const s = seed()
  const [a, b] = s.notes
  const merged = dispatch(s, { op: 'relate', action: 'merge', id: a.id, v: a.v, target: b.id, tv: b.v })
  for (const id of [a.id, b.id]) {
    const deleted = dispatch(merged, { op: 'delete', id, v: 2 })
    assert(!JSON.stringify(deleted).includes(id))
    assert.equal(deleted.notes.length, s.notes.length - 1)
  }
})
const fake =
  (value: unknown): Run =>
  async <T>(_f: Feature, _data: unknown, schema: z.ZodType<T>) =>
    schema.parse(value)
test('AI routes, guard, accounting failure, timeout retries, opt-out in flight', async () => {
  const s = aiState()
  assert.deepEqual(
    types.map((t: Kind) => route('cards', t)),
    [routes.light, routes.light, routes.standard, routes.standard, routes.standard],
  )
  assert.equal(route('ask', undefined, false, true), routes.advanced)
  assert.equal(route('cards', 'Recognition', true), routes.standard)
  assert.equal(route('feedback'), routes.standard)
  assert.equal(route('wiki'), routes.standard)
  assert.equal(route('index'), routes.embed)
  let calls = 0,
    settled = 0
  const db = meterDb()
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
  const s = aiState(),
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
  assert.equal(next.captures.find((x: Capture) => x.id === a.id)?.raw, a.body)
  assert.throws(() => dispatch(next, { op: 'save', id: a.id, v: a.v, data: a }))
  const restored = dispatch(next, { op: 'save', id: a.id, v: 2, data: a })
  assert.equal(restored.notes[3].v, 3)
  a.folder = 'Wiki'
  const w = { relationship: 'ambiguous', certain: false, addition: 'evidence', quotes: [a.body, b.body] }
  const proposal = await consolidate(s, a, b, fake(w))
  assert.equal(proposal.suggestions.length, 1)
  const merged = await consolidate(s, a, b, fake({ ...w, relationship: 'complementary', certain: true }))
  assert.equal(merged.notes[3].captures.length, 2)
  assert.equal(merged.notes[4].status, 'active')
  const rename = dispatch(merged, { op: 'save', id: b.id, v: b.v, data: { ...b, title: 'changed' } })
  assert.equal(resolve(rename, b.title)?.id, b.id)
  assert(related(rename, rename.notes[3]).some((x: Note) => x.id === b.id))
  assert(matches(s.notes[0], '成交量'))
  assert(matches(s.notes[0], 'include_off_market_trades'))
  assert.equal(
    passages(
      Array.from({ length: 10 }, (_: unknown, i: number) => ({ id: uid(), text: i + 'x'.repeat(1800) })),
    )
      .map((x: Hit) => x.text)
      .join('').length,
    6000,
  )
})
test('multi-note generation requires both sources, partial feedback, stale sources and privacy', async () => {
  const s = aiState(),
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
  assert.equal(await generate(next, notes, false, fake(out)), next)
  const flagged = await generate(s, notes, false, fake({ ...out, quotes: ['invented'] }))
  assert.equal(flagged.cards.length, s.cards.length)
  const [review] = flagged.cardReviews!
  assert.deepEqual(review.flags, ['quote'])
  const approved = decideCard(flagged, review.id, 'approve', [])!
  assert.deepEqual(approved.cards.at(-1)!.sources.map(x => x.quote), notes.map(n => n.body))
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
  assert(inspect(bytes, s).rows.every((x: ImportRow) => x.duplicate))
  const n = resolve(s, '别名')!
  assert.equal(n.links.length, 1)
  assert(!allowed(s, n))
  assert.equal(normalize(' A  B '), 'a b')
  assert.throws(() => inspect(zipSync({ '../bad.md': new Uint8Array() }), s))
  const backup = schema.parse(JSON.parse(JSON.stringify(s)))
  assert.deepEqual(backup, s)
  assert(unzipSync(await pack(backup, async () => new Blob()))['交易/a.md'])
})
test('import conflicts follow library order and prefer relative attachments', () => {
  const s = seed()
  const [a, b] = s.notes
  a.body = 'Ａ  中文'
  b.path = '交易/b.md'
  const bytes = zipSync({
    '交易/b.md': strToU8('a 中文'),
    '交易/c.md': strToU8('![[图.png]] [[d]] [[missing]]'),
    '交易/图.png': new Uint8Array(),
    'other/图.png': new Uint8Array(),
    'other/d.md': strToU8('D'),
    'more/d.md': strToU8('Other D'),
  })
  const { rows, warnings } = inspect(bytes, s)
  assert.equal(rows[0].old, a)
  assert.equal(rows[0].duplicate, false)
  assert.deepEqual(rows[1].attachments, ['交易/图.png'])
  assert.deepEqual(warnings, ['交易/c.md · ambiguous d', '交易/c.md · missing missing'])
  s.notes.reverse()
  assert.equal(inspect(bytes, s).rows[0].old, b)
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
  const midnight = Date.parse('2027-01-01T00:00:00+08:00')
  const boundary = [-1, 0, 86400000, 31 * 86400000].map((ms: number) => ({
    ...row,
    at: new Date(midnight + ms).toISOString(),
  }))
  const { today, month } = period(boundary, midnight)
  assert.equal(today.attempts, 1)
  assert.equal(month.attempts, 2)
})
test('accepted generated cards reach target independently, duplicate citations are rejected', async () => {
  let s = aiState()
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
    types.map((t: Kind) => s.generated.filter((k: Kind) => k === t).length),
    [2, 5, 5, 5, 3],
  )
  assert.deepEqual(s.shown, [])
})
test('generated questions skip normalized and near duplicates across languages', async () => {
  const s = aiState()
  s.cards[0].question = 'Why do trading totals differ? 成交量'
  for (const question of [
    'ＷＨＹ do trading totals differ?   成交量',
    'Why do trading totals differ? 成交量！',
  ]) {
    const out = { question, answer: 'ES', quotes: ['ES'], supported: false, requiresAll: false }
    assert.equal(await generate(s, [s.notes[0]], false, fake(out)), s)
  }
})

test('unsupported questions wait for a single decision with current sources and permissions', async () => {
  const s = aiState()
  const notes = [s.notes[0], s.notes[7]]
  const out = {
    question: 'Which sessions were compared?',
    answer: '3 sessions',
    quotes: ['same total', 'Session boundaries'],
    supported: false,
    requiresAll: false,
  }
  const pending = schema.parse(await generate(s, notes, true, fake(out)))
  const [review] = pending.cardReviews!
  assert.deepEqual(review.flags, ['support', 'sources', 'number'])
  assert.equal(await generate(pending, notes, true, fake(out)), pending)
  assert.deepEqual(pending.cards, s.cards)
  const work: Work[] = []
  const approved = decideCard(pending, review.id, 'approve', work)!
  assert.equal(approved.cardReviews?.length, 0)
  assert.equal(approved.cards.length, s.cards.length + 1)
  assert.equal(approved.cards.at(-1)?.generated, true)
  assert.equal(approved.cards.at(-1)?.answer, out.answer)
  assert.equal(decideCard(approved, review.id, 'approve', work), undefined)
  assert.equal(work.length, 0)
  const retry = decideCard(pending, review.id, 'retry', work)!
  assert.equal(retry.cardReviews?.length, 0)
  assert.deepEqual(retry.cards, s.cards)
  assert.equal(work.length, 1)
  assert.equal(decideCard(retry, review.id, 'retry', work), undefined)
  assert.deepEqual(work[0].payload, {
    f: 'cards',
    epoch: s.epoch,
    ids: notes.map((n) => n.id),
    versions: notes.map((n) => n.v),
    advanced: true,
    retryCardType: 'Transfer',
  })
  for (const changed of [
    dispatch(pending, { op: 'prefs', data: { ...pending.prefs, cards: false } }),
    dispatch(pending, { op: 'save', id: notes[1].id, v: notes[1].v, data: { ...notes[1], body: 'Changed' } }),
  ]) {
    assert.deepEqual(changed.cardReviews, [])
    changed.cardReviews = [review]
    assert.equal(decideCard(changed, review.id, 'approve', []), undefined)
    assert.equal(decideCard(changed, review.id, 'retry', []), undefined)
  }
})

test('merging linked notes removes self links and retains distinct same-title targets', () => {
  const s = seed()
  const [a, b, c] = s.notes
  a.links = [b.id, c.id]
  b.links = [a.id, c.id]
  c.title = a.title
  const merged = dispatch(s, { op: 'relate', action: 'merge', id: a.id, v: a.v, target: b.id, tv: b.v })
  const n = merged.notes[0]
  assert.deepEqual(n.links, [c.id])
  n.links.push(n.id)
  assert.deepEqual(
    related(merged, { ...n }).map((m) => m.id),
    [c.id],
  )
})

test('metered call and cache reuse settle once, budget block prevents dispatch', async () => {
  const s = aiState()
  let value: unknown,
    dispatches = 0,
    settles = 0,
    block = false
  const db = Object.assign(meterDb(), {
    maybeSingle: () => ({ data: value ? { value } : null }),
    upsert: (x: { value: unknown }) => {
      value = x.value
    },
  })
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
  const s = aiState()
  s.prefs.index = false
  s.notes[2].allow = false
  const store = {
    read: async () => ({ s, rev: 1 }),
    rpc: async () => s.notes.slice(0, 3).map((n: Note) => ({ id: n.id, part: 0, score: 1 })),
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
  const state = aiState()
  const n = state.notes[0],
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
  const run: Run = async <T>(_f: Feature, _content: unknown, schema: z.ZodType<T>) => {
    calls++
    return schema.parse(Array(1536).fill(1))
  }
  async function indexAll(note: typeof n) {
    let result = await indexNote(store, note, run, state.epoch)
    while (typeof result !== 'string') result = await indexNote(store, note, run, state.epoch, result)
    assert(result)
  }
  await indexAll(n)
  const count = calls
  await indexAll(n)
  assert.equal(calls, count)
  await indexAll({ ...n, v: 2, body: n.body + '\n\n新增内容' })
  assert.equal(calls, count + 1)
})

test('type changes preserve review evidence, suggestions and original captures', () => {
  const s = seed()
  const card = s.cards[0]
  const ref = card.sources[0]
  const n = s.notes.find((x: Note) => x.id === ref.id)!
  const other = s.notes.find((x: Note) => x.id !== ref.id)!
  s.suggestions = [
    {
      a: n.id,
      av: n.v,
      b: other.id,
      bv: other.v,
      reason: 'Similar',
      proposal: '',
      quotes: [],
    },
  ]
  const op = { op: 'setType', id: n.id, v: n.v, type: 'Idea' } as const
  const next = dispatch(s, op)
  assert.deepEqual(next.captures, s.captures)
  assert.deepEqual(next.cards[0].memory, card.memory)
  assert.equal(next.cards[0].sources[0].v, n.v + 1)
  assert.equal(next.cards[0].stale, card.stale)
  assert.equal(next.suggestions[0].av, n.v + 1)
  assert.throws(() => dispatch(next, op), /Conflict/)
})

test('historical queue checks server permissions and versions and deduplicates confirmed jobs', async () => {
  const s = seed()
  Object.assign(process.env, { AI_ENABLED: 'true', OPENAI_API_KEY: 'synthetic' })
  s.prefs.ai = true
  const [first, second, privateNote, changed] = s.notes
  second.type = 'Decision'
  privateNote.allow = false
  const versions = {
    [first.id]: first.v,
    [second.id]: second.v,
    [privateNote.id]: privateNote.v,
    [changed.id]: changed.v + 1,
  }
  let batches = 0
  const jobs = new Map<string, Work>()
  const store = {
    o: uid(),
    db: {
      from: (name: string) => ({
        upsert: (rows: Work[], options: object) => {
          assert.equal(name, 'jobs')
          assert.deepEqual(options, { onConflict: 'owner,key', ignoreDuplicates: true, count: 'exact' })
          batches++
          const before = jobs.size
          for (const row of rows) jobs.set(row.key, row)
          return { count: jobs.size - before }
        },
      }),
    },
  } as unknown as Store
  await assert.rejects(queueClassification(store, s, versions, false), /AI disabled/)
  s.prefs.classify = true
  assert.equal(await queueClassification(store, s, versions, false), 1)
  assert.equal(await queueClassification(store, s, versions, false), 0)
  assert.equal(await queueClassification(store, s, versions, true), 1)
  assert.deepEqual(
    [...jobs.values()].map((j: Work) => j.payload),
    [first, second].map((n: Note) => ({
      f: 'classify',
      ids: [n.id],
      versions: [n.v],
      epoch: s.epoch,
      advanced: false,
    })),
  )
  await assert.rejects(queueIndexing(store, s, versions), /AI disabled/)
  s.prefs.index = true
  const before = batches
  assert.equal(await queueIndexing(store, s, versions), 2)
  assert.equal(batches, before + 1)
  assert.equal(await queueIndexing(store, s, versions), 0)
  for (const n of [first, second]) assert(jobs.has(job(s, 'index', [n]).key))
  assert.equal(jobs.size, 4)
})
