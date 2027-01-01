import { env, hash, type Store } from './db'
import { EmbeddingConflict, ReservationConflict } from './job-errors'

export const reservationGraceMs = () => Math.max(90_000, Number(env.AI_TIMEOUT_MS || 12000) + 30_000)

// Include every normal and manual attempt for this exact request. A timeout
// alone never proves the provider did not bill an earlier attempt.
export async function checkManualRetry(store: Store, key: string, ownReservation?: string) {
  const since = new Date(Date.now() - reservationGraceMs()).toISOString()
  const query = store.db
    .from('ledger')
    .select('status,held')
    .eq('owner', store.o)
    .eq('feature', 'organize')
    .like('key', key + '-%')
    .or(`held.gt.0,status.eq.pending,and(status.eq.settled,at.gt."${since}")`)
  if (ownReservation) query.neq('key', ownReservation)
  const { data, error } = await query.limit(1)
  if (error || !data) throw Error('Database unavailable')
  if (data.length) {
    if (data[0].status === 'settled' && !data[0].held)
      throw new ReservationConflict('saving', 'organize')
    throw new ReservationConflict('unresolved', 'organize')
  }
}

export async function cachedResponse(store: Store, key: string, rev?: number): Promise<unknown> {
  const query = store.db.from('responses').select('value').eq('owner', store.o).eq('key', key)
  const { data, error } = await (rev === undefined ? query : query.eq('rev', rev)).maybeSingle()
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
// new, separately budgeted attempt can send the request to the provider again.
export async function recoverRequest(
  store: Store,
  key: string,
  attempt: number,
  canRetry: boolean,
  request: { feature: 'organize' } | { feature: 'index'; model: string; text: string },
): Promise<unknown> {
  const { data, error } = await store.db
    .from('ledger')
    .select('status,at')
    .eq('owner', store.o)
    .eq('feature', request.feature)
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
  if (request.feature === 'index') {
    const embedding = await cachedEmbedding(store, request.model, hash(request.text))
    if (embedding) return JSON.parse(embedding)
  }
  const conflict = (reason: ReservationConflict['reason']) =>
    request.feature === 'index'
      ? new EmbeddingConflict(reason)
      : new ReservationConflict(reason, 'organize')

  if (status !== 'failed') {
    const age = Date.now() - Date.parse(at)
    if (!Number.isFinite(age)) throw Error('Database unavailable')
    // Allow at least one worker lease, including time to persist a settled result.
    if (!(age >= reservationGraceMs())) throw conflict(status === 'pending' ? 'pending' : 'saving')
  }
  if (!canRetry) {
    if (status === 'pending') throw conflict('stale')
    if (status === 'settled') throw conflict('missing')
    throw conflict('failed')
  }
  return undefined
}
