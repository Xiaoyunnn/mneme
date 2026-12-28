import { connection, production, env, enqueue, type Store } from './db'
import { assets } from '../shared/portable'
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
            | { kind: 'telegram' | 'delivery'; payload: Payload }
          )
        >
      >('claim')
    if (!item) return
    let update: object = {
      status: 'done',
      error: null,
      ...(item.kind === 'telegram' && item.payload.cmd === 'ask' ? {} : { payload: null }),
    }
    try {
      if (item.kind === 'ai') await processAI(store, item.payload)
      else if (item.kind === 'cleanup') {
        const retained = new Set(assets((await store.read()).s).map((x) => x.id))
        const paths = item.payload.filter((id) => !retained.has(id)).map((id) => store.o + '/' + id)
        if (paths.length) {
          const { error } = await store.db.storage.from('attachments').remove(paths)
          if (error) throw Error('Cleanup failed')
        }
      } else await telegram(store, item.payload)
    } catch (e) {
      const msg = (e as Error).message
      const retry =
        item.tries < 3 &&
        (item.kind !== 'ai' ||
          !/block|duplicate|disabled|unavailable|version changed|pricing/i.test(msg))
      update = {
        status: retry ? 'ready' : 'failed',
        error: msg.startsWith('block') ? msg : 'Processing failed',
        lease: new Date(Date.now() + 60000).toISOString(),
      }
    }
    await store.db
      .from('jobs')
      .update(update)
      .eq('owner', store.o)
      .eq('key', item.key)
      .eq('tries', item.tries)
      .eq('status', 'running')
  }
}
export async function tick() {
  if (!production()) return
  const store = connection(),
    { s } = await store.read()
  if (env.TELEGRAM_ENABLED === 'true') for (const w of daily(s, Date.now())) await enqueue(store, w)
  await drain(store)
}
