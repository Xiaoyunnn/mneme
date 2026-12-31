import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveReservation } from '../server/meter'
import type { Store } from '../server/db'

const usage = { key: 'attempt', outcome: 'failed', input: 8, cached: 2, output: 4, reasoning: 3 }
const hold = { at: '2020-01-01T00:00:00Z', status: 'pending', held: 1000 }

function fixture(row: typeof hold | null, pending = true) {
  const calls: object[] = []
  const filters: Record<string, string> = {}
  const store = {
    o: 'owner',
    db: {
      from(table: string) {
        assert.equal(table, 'ledger')
        return {
          select() {
            return this
          },
          eq(column: string, value: string) {
            filters[column] = value
            return this
          },
          maybeSingle() {
            assert.deepEqual(filters, { owner: 'owner', key: 'attempt' })
            return { data: row }
          },
        }
      },
    },
    rpc(name: string, args: object) {
      assert.equal(name, 'settle')
      calls.push(args)
      return pending
    },
  } as unknown as Store
  return { store, calls }
}

test('manual resolution settles one verified outcome and reports a lost race', async () => {
  for (const outcome of ['settled', 'failed']) {
    const { store, calls } = fixture(hold)
    assert.equal(await resolveReservation(store, { ...usage, outcome }), true)
    assert.deepEqual(calls, [{ k: 'attempt', i: 8, c: 2, u: 4, r: 3, failed: outcome === 'failed' }])
  }
  const { store, calls } = fixture(hold, false)
  const free = { ...usage, outcome: 'unbilled', input: 0, cached: 0, output: 0, reasoning: 0 }
  assert.equal(await resolveReservation(store, free), false)
  assert.deepEqual(calls, [{ k: 'attempt', i: 0, c: 0, u: 0, r: 0, failed: true }])
})

test('manual resolution ignores missing, recent, released and completed holds', async () => {
  for (const row of [
    null,
    { ...hold, at: new Date().toISOString() },
    { ...hold, held: 0 },
    { ...hold, status: 'settled' },
  ]) {
    const { store, calls } = fixture(row)
    assert.equal(await resolveReservation(store, usage), false)
    assert.deepEqual(calls, [])
  }
})

test('manual resolution rejects invalid token counts and ambiguous zero-charge outcomes', async () => {
  const { store, calls } = fixture(hold)
  for (const invalid of [
    { cached: 9 },
    { reasoning: 5 },
    { cached: -1 },
    { output: 5.2 },
    { input: 2 ** 31 },
    { outcome: 'unbilled' },
    { input: 0, cached: 0, output: 0, reasoning: 0 },
    { o: 'other' },
  ]) {
    await assert.rejects(resolveReservation(store, { ...usage, ...invalid }), { name: 'ZodError' })
  }
  assert.deepEqual(calls, [])
})
