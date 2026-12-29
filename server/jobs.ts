import { connection, production, env, enqueue, type Store } from './db'
import { assets } from '../shared/portable'
import { completion, processExtraction, type Extraction } from './ingest'
import { note } from '../shared/core'
import { wake } from './wake'
import { processAI, type AIJob } from './ai'
import { telegram, daily, type Payload } from './telegram'
export async function drain(store: Store, limit = 4) {
  const end = Date.now() + 30000
  for (let i = 0; i < limit && Date.now() < end; i++) {
    const [item] =
      await store.rpc<
        Array<
          { key: string; tries: number } & (
            | { kind: 'ai'; payload: AIJob }
            | { kind: 'cleanup'; payload: string[] }
            | { kind: 'telegram' | 'delivery' | 'notice'; payload: Payload }
            | { kind: 'extract'; payload: Extraction }
          )
        >
      >('claim')
    if (!item) return
    let update: {
      status: string
      payload?: unknown
      tries?: number
      lease?: string
      error: string | null
    } = {
      status: 'done',
      error: null,
      ...(item.kind === 'telegram' && item.payload.cmd === 'ask' ? {} : { payload: null }),
    }
    try {
      if (item.kind === 'ai' || item.kind === 'extract') {
        const progress =
          item.kind === 'extract'
            ? await processExtraction(store, item.payload)
            : await processAI(store, item.payload)
        if (progress)
          update = {
            payload: progress,
            status: 'ready',
            tries: 0,
            error: null,
            lease: new Date().toISOString(),
          }
      } else if (item.kind === 'cleanup') {
        const retained = new Set(assets((await store.read()).s).map((x) => x.id))
        const paths = item.payload.filter((id) => !retained.has(id)).map((id) => store.o + '/' + id)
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
        if (data.some((j) => j.status === 'ready' || j.status === 'running')) {
          update = {
            status: 'ready',
            tries: 0,
            lease: new Date(Date.now() + 5000).toISOString(),
            error: null,
          }
        } else await telegram(store, { ...item.payload, partial: data.some((j) => j.status !== 'done') })
      } else await telegram(store, item.payload)
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      const retry =
        item.tries < 3 &&
        !(
          /block|duplicate|disabled|version changed|pricing|unsafe|limit|no readable|needs OCR/i.test(
            msg,
          ) ||
          ((item.kind === 'ai' || item.kind === 'extract') && /model unavailable/i.test(msg))
        )
      update = {
        status: retry ? 'ready' : 'failed',
        error:
          /^(block (daily|monthly|attempts)|Verify (model|vision) pricing|Scan needs OCR|PDF (page|text) limit|Source text limit|No readable article|No readable PDF text|Vision model unavailable)$/.test(
            msg.split(' · ')[0],
          )
            ? msg.split(' · ')[0]
            : 'Processing failed',
        lease: new Date(Date.now() + 60000).toISOString(),
      }
    }
    const { error } = await store.db
      .from('jobs')
      .update(update)
      .eq('owner', store.o)
      .eq('key', item.key)
      .eq('tries', item.tries)
      .eq('status', 'running')
    if (error) throw Error('Job update failed')
    if (update.status === 'failed') {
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
