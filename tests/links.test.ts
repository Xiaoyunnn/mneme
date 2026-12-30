import assert from 'node:assert/strict'
import test from 'node:test'
import { collectionDeletion, dispatch, draft, empty, note, uid, type Op } from '../shared/core'
import { cleanLinks, linkEdits, linkIndex } from '../shared/links'
import { organize } from '../server/ai'
import type { Run } from '../server/meter'
import type { Feature } from '../server/db'
import type { z } from 'zod'

const path = 'travel/sources/synthetic-trip'
const target = uid(),
  survivor = uid()
function fixture(body: string) {
  const s = dispatch(empty(), {
    op: 'save',
    id: target,
    v: 0,
    source: 'Obsidian',
    data: {
      ...draft('Observation', 'travel/sources'),
      title: 'Trip',
      aliases: ['旅行'],
      path: path + '.md',
    },
  })
  return dispatch(s, { op: 'save', id: survivor, v: 0, data: { ...draft(body), title: 'Notes' } })
}

test('deleting one note or a collection removes only its citations and keeps inline labels', () => {
  const lines = [
    'Keep [[旅行|label]].',
    '来源：' + path,
    'Source: [[' + path + ']]',
    'Source: [[mneme:' + target + '|Trip]]',
    '来源：[[Missing]]、[[Trip]]、https://example.org',
    '来源：unknown/sources/other',
    'See `[[Trip]]` and ![[Trip]]',
  ]
  const s = fixture(lines.join('\r\n'))
  const remove: Op = { op: 'delete', id: target, v: 1 }
  for (const action of [remove, collectionDeletion(s, 'travel/sources')]) {
    const next = dispatch(s, action)
    const article = note(next, survivor)!
    assert.equal(
      article.body,
      ['Keep label.', '来源：[[Missing]]、https://example.org', ...lines.slice(5)].join('\r\n'),
    )
    assert.equal(article.history.at(-1)?.body, lines.join('\r\n'))
    assert.equal(article.v, 2)
    assert.deepEqual(article.links, [])
    assert.equal(next.captures[0].raw, lines.join('\r\n'))
  }
})

test('cleanup respects aliases, ambiguity, external links, YAML, code, embeds and unconfirmed paths', () => {
  const s = fixture('Example')
  const other = dispatch(s, { op: 'save', id: uid(), v: 0, data: { ...draft('Other'), title: 'Trip' } })
  const intact = [
    '---',
    'title: [[Missing]]',
    '---',
    '[[Trip]] [[旅行]] [[' + path + '.md]] [[#Heading]]',
    '来源：unknown/sources/article',
    'Source: [Web](https://example.org)',
    '~~~md',
    '来源：[[Missing]]',
    '~~~',
    '```',
    '[[Missing]]',
    '```',
    '    [[Missing]]',
    'Use `[[Missing]]` ![[Missing]]',
    '\\[[Missing]]',
  ].join('\n')
  const body =
    intact + '\nSources: [[旅行]], [[Missing]], [Web](https://example.org)\nInline [[Missing|name]]'
  const clean = cleanLinks(body, linkIndex(other))
  assert.equal(clean, intact + '\nSources: [[旅行]], [Web](https://example.org)\nInline name')
  assert.equal(cleanLinks(clean, linkIndex(other)), clean)
})

test('preview requires selection for plain paths and rejects changed versions, newly valid targets and forged edits', () => {
  const s = fixture('正文\n来源：missing/sources/item\nSource: [[Missing]]')
  const n = note(s, survivor)!
  const edits = linkEdits(n.body, linkIndex(s), undefined, true)
  assert.equal(edits.length, 2)
  assert(edits[0].review && !edits[1].review)
  const action: Op = { op: 'cleanup', notes: [{ id: n.id, v: n.v, edits }] }
  const done = dispatch(s, action)
  assert.equal(note(done, n.id)?.body, '正文')
  assert.deepEqual(done.captures, s.captures)
  assert.throws(() => dispatch(done, action), /Conflict/)
  const added = dispatch(s, { op: 'save', id: uid(), v: 0, data: draft('Missing') })
  assert.throws(() => dispatch(added, action), /Conflict/)
  edits[0].after = 'Forged'
  assert.throws(() => dispatch(s, action), /Conflict/)
})

test('AI organization cleans missing citations before and after the model without an extra request', async () => {
  Object.assign(process.env, { AI_ENABLED: 'true', OPENAI_API_KEY: 'synthetic' })
  const s = fixture('Keep [[Gone|label]].\n来源：[[Missing 2025]]\nSource: [[Trip]]')
  s.prefs.ai = s.prefs.organize = true
  const n = note(s, survivor)!
  let calls = 0
  const run: Run = async <T>(feature: Feature, data: unknown, schema: z.ZodType<T>) => {
    calls++
    assert.equal(feature, 'organize')
    assert.equal((data as { body: string }).body, 'Keep label.\nSource: [[Trip]]')
    return schema.parse({
      ...n,
      markdown: 'Keep label.\nSource: [[Trip]]\nSource: [[Gone]]',
      questions: [],
      related: [],
      summary: '',
      candidate: '',
      reason: '',
      review: false,
    })
  }
  const next = await organize(s, n, [], [], run)
  assert.equal(calls, 1)
  assert.equal(note(next, n.id)?.body, 'Keep label.\nSource: [[Trip]]')
  assert.equal(note(next, n.id)?.history[0].body, n.body)
  assert.deepEqual(next.captures, s.captures)
})
