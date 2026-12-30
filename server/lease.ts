import type { Store } from './db'

type Claim = { key: string; claim_id: string }
export type Outcome = {
  status: 'ready' | 'failed' | 'done'
  payload?: unknown
  error?: string
  waiting?: boolean
  step?: string
}
export type Checkpoint = (step: string, payload?: unknown) => Promise<void>

// A heartbeat never writes payload or step, so it can safely overlap a checkpoint.
// If a renewal fails in transit, the database still checks expiry on every write.
export async function withLease(
  store: Store,
  item: Claim,
  work: (checkpoint: Checkpoint) => Promise<Outcome>,
) {
  const update = (patch: object) =>
    store.rpc<boolean>('update_job', { job_key: item.key, token: item.claim_id, patch })
  let lost = false
  let renewing = false
  const timer = setInterval(async () => {
    if (renewing || lost) return
    renewing = true
    try {
      if (!(await update({}))) lost = true
    } catch {
      // A transient network failure leaves another renewal window before expiry.
    } finally {
      renewing = false
    }
  }, 30_000)
  try {
    const outcome = await work(async (step: string, payload: unknown) => {
      if (lost || !(await update({ step, payload }))) {
        lost = true
        throw Error('Lease expired')
      }
    })
    if (!lost && (await update(outcome))) return outcome
  } finally {
    clearInterval(timer)
  }
}
