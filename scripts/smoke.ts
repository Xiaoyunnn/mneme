import { connection, local, enabled } from '../server/db'
import { meter, vector, routes } from '../server/meter'
import { z } from 'zod'
if (process.env.ALLOW_PAID_SMOKE !== 'yes' || !local())
  throw Error('Explicit opt-in and local metering database required')
const store = connection(),
  { s, rev } = await store.read()
if (!enabled(s, 'ask') || !enabled(s, 'index')) throw Error('Opt in to Ask and indexing first')
const run = meter(store, s, rev)
await run('ask', 'Return JSON with hello set to world.', z.object({ hello: z.string() }))
await run('index', 'Synthetic smoke test', vector, routes.embed, true)
console.log('Provider and embeddings succeeded')
