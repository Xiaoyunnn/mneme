import { env, hash, type Store } from './db'
import { EmbeddingConflict } from './job-errors'

export async function cachedResponse(store: Store, key: string): Promise<unknown> {
  const { data, error } = await store.db
    .from('responses')
    .select('value')
    .eq('owner', store.o)
    .eq('key', key)
    .maybeSingle()
  if (error) throw Error('Database unavailable')
  return data?.value
}

export async function cachedEmbedding(store: Store, model: string, digest: string) {
  const { data, error } = await store.db
    .from('chunks')
    .select('embedding')
    .eq('owner', store.o)
    .eq('hash', digest)
    .eq('model', model)
    .limit(1)
  if (error) throw Error('Database unavailable')
  return data?.[0]?.embedding as string | undefined
}

// A duplicate reservation grants no permission to dispatch or settle. Only a
// new, separately budgeted attempt can send the passage to the provider again.
export async function recoverEmbedding(
  store: Store,
  key: string,
  attempt: number,
  model: string,
  text: string,
  canRetry: boolean,
): Promise<unknown> {
  const { data, error } = await store.db
    .from('ledger')
    .select('status,at')
    .eq('owner', store.o)
    .eq('feature', 'index')
    .eq('key', key + '-' + attempt)
    .maybeSingle()
  if (error || !data) throw Error('Database unavailable')
  const { status, at } = data
  if (['block daily', 'block monthly', 'block attempts'].includes(status)) throw Error(status)
  if (!['pending', 'settled', 'failed'].includes(status)) throw Error('Database unavailable')

  // Another worker can finish between the initial cache lookup and reserve.
  // The response is revision-specific, but saved vectors survive unrelated saves.
  const response = await cachedResponse(store, key)
  if (response !== undefined) return response
  const embedding = await cachedEmbedding(store, model, hash(text))
  if (embedding) return JSON.parse(embedding)

  if (status !== 'failed') {
    const age = Date.now() - Date.parse(at)
    if (!Number.isFinite(age)) throw Error('Database unavailable')
    // Allow at least one worker lease, including time to persist a settled result.
    const grace = Math.max(90_000, Number(env.AI_TIMEOUT_MS || 12000) + 30_000)
    if (!(age >= grace)) throw new EmbeddingConflict(status === 'pending' ? 'pending' : 'saving')
  }
  if (!canRetry) {
    if (status === 'pending') throw new EmbeddingConflict('stale')
    if (status === 'settled') throw new EmbeddingConflict('missing')
    throw new EmbeddingConflict('failed')
  }
  return undefined
}
