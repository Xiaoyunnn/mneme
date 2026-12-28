import { connection, local, enabled } from '../server/db'
import { meter, vector, routes } from '../server/meter'
import { answerSchema } from '../server/ai'
if (process.env.ALLOW_PAID_SMOKE !== 'yes' || !local())
  throw Error('Explicit opt-in and local metering database required')
const store = connection(),
  { s, rev } = await store.read()
if (!enabled(s, 'ask') || !enabled(s, 'index')) throw Error('Opt in to Ask and indexing first')
const run = meter(store, s, rev)
const answer = await run(
  'ask',
  { q: 'What color is the test tile?', hits: [{ id: 'sample', text: 'The test tile is blue.' }] },
  answerSchema,
)
if (!answer.supported || !answer.citations.includes(1) || !/blue/i.test(answer.answer))
  throw Error('Synthetic Ask answer missing evidence')
await run('index', 'Synthetic smoke test', vector, routes.embed, true)
console.log('Provider and embeddings succeeded')
