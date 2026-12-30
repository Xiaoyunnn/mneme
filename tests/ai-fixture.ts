import { seed } from '../shared/seed'

export function aiState(classify?: boolean) {
  const s = seed()
  Object.assign(process.env, { AI_ENABLED: 'true', OPENAI_API_KEY: 'synthetic' })
  Object.assign(s.prefs, {
    ai: true,
    organize: true,
    wiki: true,
    ask: true,
    cards: true,
    feedback: true,
    index: true,
  })
  if (classify) s.prefs.classify = true
  return s
}

export function meterDb(price: object = { verified: true, input: 1000, output: 5000 }) {
  const db = {
    from: () => db,
    select: () => db,
    eq: () => db,
    lte: () => db,
    order: () => db,
    limit: () => db,
    single: () => ({ data: price }),
    maybeSingle: () => ({}),
    upsert: () => ({}),
  }
  return db
}
