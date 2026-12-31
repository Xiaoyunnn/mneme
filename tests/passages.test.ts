import test from 'node:test'
import assert from 'node:assert/strict'
import { chunks, passages, search } from '../server/ai'
import { hash, type Store } from '../server/db'
import type { Run } from '../server/meter'
import { dispatch, draft, empty, uid } from '../shared/core'

function library(body: string) {
  return dispatch(empty(), {
    op: 'save',
    id: uid(),
    v: 0,
    data: { ...draft(body), title: 'Cache', aliases: ['缓存'], tags: ['systems'] },
  })
}

test('Passages group adjacent paragraphs under their full heading path and reset at siblings', () => {
  const s = library(
    '# Storage\n\n## 缓存\n\nFirst.\n\nSecond.\n\n### TTL\n\nExpires.\n\n## Disk\n\nPersistent.',
  )
  assert.deepEqual(chunks(s.notes[0]), [
    'Cache\n缓存\nsystems\n# Storage\n## 缓存\n\nFirst.\n\nSecond.',
    '# Storage\n## 缓存\n### TTL\n\nExpires.',
    '# Storage\n## Disk\n\nPersistent.',
  ])
})

test('Passages recognize Setext headings and keep whole lists, GFM tables and code with blank lines', () => {
  const list = '- One\n\n- Two'
  const table = '| Name | Count |\n| --- | --- |\n| A | 12 |'
  const code = '```sh\n# comment\n\necho "ok"\n```'
  const s = library(
    ['Usage\n=====', 'x'.repeat(1320), list, table, code, '## Next\nDone'].join('\n\n'),
  )
  const result = chunks(s.notes[0])
  for (const block of [list, table, code])
    assert(result.some((text) => text.includes(block) && text.includes('Usage\n=====')))
  assert.equal(result.at(-1), 'Usage\n=====\n## Next\n\nDone')
})

test('Long bilingual passages repeat section context within the Unicode character cap', () => {
  const s = library('# Topic\n\n## Details\n\n' + '数据📝'.repeat(2000))
  const result = chunks(s.notes[0])
  const sections = result.filter((p) => p.includes('📝'))
  assert(sections.length > 2)
  for (const text of result) assert(Array.from(text).length <= 1400)
  for (const text of sections) assert(text.includes('# Topic\n## Details'))
  assert.equal(sections.map((t) => t.split('\n\n').at(-1)).join(''), '数据📝'.repeat(2000))
})

test('Retrieval accepts several sections from one note and resolves legacy embeddings by digest', async () => {
  const s = library('## One\n\n缓存 A\n\n## Two\n\n缓存 B')
  const [n] = s.notes
  const parts = chunks(n)
  const rows = parts.map((text, part) => ({ id: n.id, part, score: 1, digest: hash(text) }))
  const store = { rpc: async () => rows } as unknown as Store
  const find = async (q: string) => passages(await search(store, s, {} as Run, q, true, false))
  assert.deepEqual(
    (await find('related')).map((h) => h.text),
    parts,
  )
  assert.deepEqual(
    (await find('缓存')).map((h) => h.text),
    parts,
  )
  rows.splice(0, rows.length, { id: n.id, part: 1, score: 1, digest: hash('缓存 A') })
  assert.deepEqual(await find('related'), [{ id: n.id, text: '缓存 A' }])
  rows[0].digest = hash('unknown')
  assert.deepEqual(await find('related'), [])
  n.allow = false
  assert.deepEqual(await find('缓存'), [])
})
