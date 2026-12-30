import { type Checkpoint, withLease } from './lease'
import { EmbeddingConflict, IndexTargetChanged, jobError } from './job-errors'
import { connection, production, env, enqueue, type Store } from './db'
import { assets } from '../shared/portable'
import { completion, processExtraction, type Extraction } from './ingest'
import { type StoredAsset, note } from '../shared/core'
import { wake } from './wake'
import { processAI, type AIJob } from './ai'
import { telegram, daily, type Payload } from './telegram'
export async function drain(store: Store, limit: number = 4) {
  const end = Date.now() + 30000
  for (let i = 0; i < limit && Date.now() < end; i++) {
    const [item] =
      await store.rpc<
        Array<
          { key: string; claim_id: string; tries: number } & (
            | { kind: 'ai'; payload: AIJob }
            | { kind: 'cleanup'; payload: string[] }
            | { kind: 'telegram' | 'delivery' | 'notice'; payload: Payload }
            | { kind: 'extract'; payload: Extraction }
          )
        >
      >('claim')
    if (!item) return
    const update = await withLease(store, item, async (checkpoint: Checkpoint) => {
      try {
        if (item.kind === 'ai' || item.kind === 'extract') {
          const progress =
            item.kind === 'extract'
              ? await processExtraction(store, item.payload, undefined, undefined, checkpoint)
              : await processAI(store, item.payload, undefined, checkpoint)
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
        if (e instanceof EmbeddingConflict)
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
