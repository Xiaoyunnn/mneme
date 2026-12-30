import { type Checkpoint, withLease } from './lease'
import { ReservationConflict, IndexTargetChanged, SourcePreservationError, jobError } from './job-errors'
import { connection, production, env, enqueue, type Store } from './db'
import { assets } from '../shared/portable'
import { completion, processExtraction, type Extraction } from './ingest'
import { type StoredAsset, note } from '../shared/core'
import { wake } from './wake'
import { processAI, type AIJob } from './ai'
import type { Provider } from './meter'
import { telegram, daily, type Payload } from './telegram'

type ClaimedJob = { key: string; claim_id: string; tries: number } & (
  | { kind: 'ai'; payload: AIJob }
  | { kind: 'cleanup'; payload: string[] }
  | { kind: 'telegram' | 'delivery' | 'notice'; payload: Payload }
  | { kind: 'extract'; payload: Extraction }
)

const indexConcurrency = 5

export async function drain(store: Store, limit: number = indexConcurrency, provider?: Provider) {
  const end = Date.now() + 30000
  const pending = new Map<string, Promise<string>>()
  const batch = new Map<string, Promise<void>>()
  let failure: { error: unknown } | undefined

  async function finishBatch() {
    await Promise.all(batch.values())
    batch.clear()
  }

  async function run(item: ClaimedJob, waitForBatch = false) {
    const update = await withLease(store, item, async (checkpoint: Checkpoint) => {
      try {
        if (waitForBatch) {
          // Keep this claim leased while earlier work finishes, then check
          // ownership again before starting any side effects.
          await finishBatch()
          if (failure) return { status: 'ready' }
          await checkpoint('Starting job')
        }
        if (item.kind === 'ai' || item.kind === 'extract') {
          const progress =
            item.kind === 'extract'
              ? await processExtraction(store, item.payload, provider, undefined, checkpoint)
              : await processAI(store, item.payload, provider, checkpoint, pending)
          if (progress) {
            const step =
              'pages' in progress
                ? 'Transcribed ' + Object.keys(progress.pages ?? {}).length + ' scanned pages'
                : 'digest' in progress
                  ? 'Summarized a source section'
                  : undefined
            return { payload: progress, status: 'ready', step }
          }
        } else if (item.kind === 'cleanup') {
          const retained = new Set(assets((await store.read()).s).map((x: StoredAsset) => x.id))
          const paths = item.payload
            .filter((id: string) => !retained.has(id))
            .map((id: string) => store.o + '/' + id)
          await checkpoint('Checked file references')
          if (paths.length) {
            const { error } = await store.db.storage.from('attachments').remove(paths)
            if (error) throw Error('Cleanup failed')
          }
        } else if (item.kind === 'notice' && item.payload.after?.length) {
          const { data, error } = await store.db
            .from('jobs')
            .select('status')
            .eq('owner', store.o)
            .in('key', item.payload.after)
          if (error || !data) throw Error('Jobs unavailable')
          if (data.some((j: { status: string }) => j.status === 'ready' || j.status === 'running')) {
            return { status: 'ready', waiting: true, step: 'Checked related jobs' }
          } else
            await telegram(
              store,
              {
                ...item.payload,
                partial:
                  data.length < new Set(item.payload.after).size ||
                  data.some((j: { status: string }) => j.status !== 'done'),
              },
              checkpoint,
            )
        } else await telegram(store, item.payload, checkpoint)
        return {
          status: 'done',
          step: 'Finished',
          ...(item.kind === 'telegram' && item.payload.cmd === 'ask' ? {} : { payload: null }),
        }
      } catch (e) {
        if (e instanceof SourcePreservationError && item.kind === 'ai' && item.tries < 3) {
          // Record only the failed check. The next claim rebuilds the request from permitted evidence.
          return {
            status: 'ready',
            error: jobError(e),
            payload: { ...item.payload, repair: { reason: e.reason, conservative: item.tries === 2 } },
          }
        }
        if (e instanceof ReservationConflict)
          return { status: e.retryable && item.tries < 3 ? 'ready' : 'failed', error: jobError(e) }
        const msg = e instanceof Error ? e.message : ''
        const retry =
          item.tries < 3 &&
          !(e instanceof IndexTargetChanged) &&
          !(
            /block|duplicate|disabled|version changed|pricing|unsafe|limit|no readable|needs OCR/i.test(
              msg,
            ) ||
            ((item.kind === 'ai' || item.kind === 'extract') && /model unavailable/i.test(msg))
          )
        return { status: retry ? 'ready' : 'failed', error: jobError(e) }
      }
    })
    if (update?.status === 'failed') {
      const failed =
        item.kind === 'extract' && item.payload.telegram
          ? item.payload
          : item.kind === 'ai' && item.payload.notifyCapture
            ? { id: item.payload.ids[0], v: item.payload.versions[0], epoch: item.payload.epoch }
            : undefined
      if (failed) {
        const { s } = await store.read(),
          n = note(s, failed.id)
        if (n?.v === failed.v && s.epoch === failed.epoch) {
          for (const w of completion(s, n, 'failed')) await enqueue(store, w)
        }
      }
    }
  }
  // Only index distinct notes together. Other jobs and repeat claims for
  // the same note must wait for the entire preceding group.
  let claimed = 0
  try {
    while (claimed < limit && Date.now() < end && !failure) {
      const [item] = await store.rpc<ClaimedJob[]>('claim')
      if (!item) {
        if (!batch.size) return
        // Finishing a passage group can requeue the next part of a long note.
        await finishBatch()
        continue
      }
      claimed++
      const id = item.kind === 'ai' && item.payload.f === 'index' && item.payload.ids[0]
      if (!id || batch.has(id) || failure) {
        await run(item, batch.size > 0)
        continue
      }
      // Observe lease errors immediately, even while awaiting another claim.
      const work = run(item).catch((error: unknown) => {
        failure ??= { error }
      })
      batch.set(id, work)
      if (batch.size === indexConcurrency) await finishBatch()
    }
  } finally {
    // A failed claim must not abandon work already in flight.
    await finishBatch()
  }
  if (failure) throw failure.error
  // Continue a long OCR/digest chain promptly. An empty queue exits above.
  await wake()
}
export async function tick() {
  if (!production()) return
  const store = connection(),
    { s } = await store.read()
  if (env.TELEGRAM_ENABLED === 'true') for (const w of daily(s, Date.now())) await enqueue(store, w)
  await drain(store)
}
