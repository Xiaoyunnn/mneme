import assert from 'node:assert/strict'
import test from 'node:test'
import { connection } from '../server/db'
import { empty, uid } from '../shared/core'

test('unchanged vault reads transfer only the revision and fail closed on missing owners', async (t) => {
  const owner = uid()
  Object.assign(process.env, {
    CONTEXT: 'test',
    MNEME_OWNER_ID: owner,
    SUPABASE_URL: 'http://127.0.0.1:54321',
    SUPABASE_SECRET_KEY: 'synthetic',
  })
  const columns: string[] = []
  let rev = 1
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input.toString())
    assert.equal(url.searchParams.get('owner'), 'eq.' + owner)
    const select = url.searchParams.get('select')!
    columns.push(select)
    if (!rev) return Response.json({}, { status: 404 })
    return Response.json(select === 'rev' ? { rev } : { rev, body: { ...empty(), epoch: rev } })
  })
  const store = connection()
  const initial = await store.read()
  assert.equal(await store.read(initial), initial)
  rev++
  const updated = await store.read(initial)
  assert.equal(updated.s.epoch, 2)
  assert.equal(updated.rev, 2)
  assert.deepEqual(columns, ['rev,body', 'rev', 'rev', 'rev,body'])
  rev = 0
  await assert.rejects(store.read(updated), /Owner unavailable/)
})
