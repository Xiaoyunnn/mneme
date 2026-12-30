import test from 'node:test'
import assert from 'node:assert/strict'
import { seed } from '../shared/seed'
import { pack } from '../shared/portable'
import { uid } from '../shared/core'
import { type Bundle, deploy, prepare, type Deployment } from '../scripts/initial-import'

const encode = (state: ReturnType<typeof seed>) => Buffer.from(JSON.stringify({ version: 1, state }))
async function example() {
  const s = seed()
  s.prefs.ai = s.prefs.telegram = s.prefs.delivery = true
  s.notes.at(-1)!.allow = false
  s.notes[0].files.push({ id: uid(), name: 'paper.pdf', size: 5, mime: 'application/pdf' })
  const json = encode(s),
    zip = Buffer.from(await pack(s, async () => new Blob(['%PDF-'])))
  return { s, json, zip, bundle: prepare(json, zip) }
}
test('paired backup check preserves privacy and catches mismatches before dispatch', async () => {
  const { s, json, zip, bundle } = await example()
  assert.equal(bundle.state.prefs.ai, false)
  assert.equal(bundle.state.prefs.telegram, false)
  assert.equal(bundle.state.prefs.delivery, false)
  assert.equal(bundle.projection.at(-1)?.permitted, false)
  assert.equal(bundle.attachments[0].bytes.toString(), '%PDF-')
  assert.equal(prepare(json, zip).fingerprint, bundle.fingerprint)
  const other = seed()
  assert.throws(() => prepare(encode(other), zip), /does not match/)
  s.cards[0].sources[0].quote = 'missing'
  assert.throws(() => prepare(encode(s), zip), /evidence/)
  s.notes[0].links.push(uid())
  assert.throws(() => prepare(encode(s), zip), /linked note/)
})
test('only a confirmed import triggers the build and retry skips uploaded data', async () => {
  const { bundle } = await example()
  const calls: string[] = []
  let status = 'ready',
    fail = true
  const services: Deployment = {
    async migrate() {
      calls.push('migrate')
    },
    async importVault(_bundle: Bundle, preflight: boolean) {
      calls.push(preflight ? 'check' : 'commit')
      if (preflight) return status
      status = 'already_imported'
      return 'imported'
    },
    async ensureAttachment() {
      calls.push('file')
    },
    async trigger() {
      calls.push('build')
      if (fail) throw Error('hook offline')
    },
  }
  assert.equal(await deploy(bundle, services), 'dry_run')
  assert.deepEqual(calls, [])
  await assert.rejects(deploy(bundle, services, true), /hook offline/)
  assert.deepEqual(calls, ['migrate', 'check', 'file', 'commit', 'build'])
  calls.length = 0
  fail = false
  assert.equal(await deploy(bundle, services, true), 'already_imported')
  assert.deepEqual(calls, ['migrate', 'check', 'build'])
  for (const refused of ['owner_mismatch', 'occupied', 'different_backup', 'unexpected']) {
    calls.length = 0
    status = refused
    await assert.rejects(deploy(bundle, services, true))
    assert.deepEqual(calls, ['migrate', 'check'])
  }
})
