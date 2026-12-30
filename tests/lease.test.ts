import assert from 'node:assert/strict'
import test from 'node:test'
import type { Store } from '../server/db'
import { type Checkpoint, withLease } from '../server/lease'

const claim = { key: 'synthetic', claim_id: 'worker-1' }

test('leases renew during long work and stop on completion', async (t: test.TestContext) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const patches: object[] = []
  const store = {
    rpc: async (name: string, args: { job_key: string; token: string; patch: object }) => {
      assert.equal(name, 'update_job')
      assert.equal(args.job_key, claim.key)
      assert.equal(args.token, claim.claim_id)
      patches.push(args.patch)
      if (patches.length === 1) throw Error('Temporary connection loss')
      return true
    },
  } as unknown as Store
  const done = await withLease(store, claim, async (checkpoint: Checkpoint) => {
    for (let i = 0; i < 4; i++) {
      t.mock.timers.tick(30_000)
      await Promise.resolve()
    }
    await checkpoint('Indexed 1 of 2 passages', { next: 1 })
    return { status: 'done', payload: null }
  })
  assert.equal(done?.status, 'done')
  t.mock.timers.tick(60_000)
  assert.deepEqual(patches, [
    {},
    {},
    {},
    {},
    { step: 'Indexed 1 of 2 passages', payload: { next: 1 } },
    done,
  ])
})

test('losing a claim prevents progress writes and completion by the previous worker', async (t: test.TestContext) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  let calls = 0
  const store = {
    rpc: async () => {
      calls++
      return false
    },
  } as unknown as Store
  const result = await withLease(store, claim, async (checkpoint: Checkpoint) => {
    t.mock.timers.tick(30_000)
    await Promise.resolve()
    await assert.rejects(checkpoint('Checked file references'), /Lease expired/)
    return { status: 'failed' }
  })
  assert.equal(result, undefined)
  assert.equal(calls, 1)
})
