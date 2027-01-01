import { cachedResponse, checkManualRetry, recoverRequest, reservationGraceMs } from './ai-cache'
import { IndexTargetChanged, ModelRequestError, ModelResponseError, ReservationConflict } from './job-errors'
import { z } from 'zod'
import { resolution } from '../shared/usage'
import { allowed, note, type Kind, type Note, type State } from '../shared/core'
import { env, enabled, hash, type Feature, type Store } from './db'
import { instructionsFor } from './instructions'
export const routes = {
  light: env.AI_MODEL_LIGHT || 'gpt-6-luna',
  standard: env.AI_MODEL_DEFAULT || 'gpt-6.1-terra',
  advanced: env.AI_MODEL_REASONING || 'gpt-6.2-sol',
  vision: env.AI_MODEL_VISION || '',
  embed: env.AI_EMBEDDING_MODEL || 'text-embedding-3-small',
}
export function route(f: Feature, type?: Kind, cross: boolean = false, advanced: boolean = false) {
  if (advanced && (f === 'ask' || type === 'Transfer')) return routes.advanced
  if (f === 'vision' || f === 'ocr') return routes.vision
  if (f === 'index') return routes.embed
  if (
    f === 'classify' ||
    f === 'organize' ||
    (f === 'cards' && !cross && (type === 'Recall' || type === 'Recognition'))
  )
    return routes.light
  return routes.standard
}
export const limits = {
  monthly: Math.min(10, Number(env.AI_MONTHLY_BUDGET_USD || 10)),
  daily: Number(env.AI_DAILY_BUDGET_USD || 1),
}
const visualInput = z.object({
  caption: z.string().max(4000),
  mime: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  bytes: z.instanceof(Buffer).refine((b: Buffer) => b.length > 0 && b.length <= 4_000_000),
})
const maximum = {
  vision: 3000,
  ocr: 4096,
  organize: 2304,
  classify: 512,
  wiki: 1450,
  ask: 1152,
  cards: 1000,
  feedback: 650,
  index: 0,
}
export type Price = { input: number; output: number; cached: number; version: string; model: string }
type Result = { truncated?: boolean; value: unknown; i: number; c: number; u: number; r: number }
type Settlement = Omit<Result, 'value' | 'truncated'> & { k: string; failed: boolean }

export function unresolvedReservation(
  row: { at: string; status: string; held: number },
  cutoff = Date.now() - reservationGraceMs(),
) {
  return row.status === 'pending' && row.held > 0 && Date.parse(row.at) <= cutoff
}

export async function resolveReservation(store: Store, data: unknown) {
  const { key, outcome, input, cached, output, reasoning } = resolution.parse(data)
  const { data: row, error } = await store.db
    .from('ledger')
    .select('at,status,held')
    .eq('owner', store.o)
    .eq('key', key)
    .maybeSingle()
  if (error) throw Error('Database unavailable')
  if (!row || !unresolvedReservation(row)) return false
  // The ledger key is immutable. settle checks pending again if a worker wins the race.
  return store.rpc<boolean>('settle', {
    k: key,
    i: input,
    c: cached,
    u: output,
    r: reasoning,
    failed: outcome !== 'settled',
  })
}

async function settle(store: Store, usage: Settlement) {
  try {
    if (await store.rpc('settle', usage)) return
  } catch {
    // The write or just its acknowledgement may have been lost. The RPC
    // updates only a pending entry, so repeating this exact write is safe.
    if (await store.rpc('settle', usage)) return
    const { data, error } = await store.db
      .from('ledger')
      .select('status,held,input,cached,output,reasoning')
      .eq('owner', store.o)
      .eq('key', usage.k)
      .maybeSingle()
    if (
      !error && data && data.status === (usage.failed ? 'failed' : 'settled') &&
      data.held === 0 && data.input === usage.i && data.cached === usage.c &&
      data.output === usage.u && data.reasoning === usage.r
    ) return
  }
  throw Error('Settlement failed')
}
export type Provider = (request: object, embedding: boolean) => Promise<Result>
export const openAI: Provider = async (body: object, embedding: boolean) => {
  const response = await fetch(
    'https://api.openai.com/v1/' + (embedding ? 'embeddings' : 'chat/completions'),
    {
      headers: { authorization: 'Bearer ' + env.OPENAI_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      method: 'POST',
      signal: AbortSignal.timeout(+(env.AI_TIMEOUT_MS || 12000)),
      redirect: 'error',
    },
  )
  if (!response.ok) {
    const failure = await response.json().catch(() => null)
    throw new ModelRequestError(response.status, failure?.error?.code)
  }
  const data = await response.json(),
    usage = data.usage
  return {
    truncated: !embedding && data.choices[0].finish_reason === 'length',
    value: embedding ? data.data[0].embedding : data.choices[0].message.content,
    i: z.int().parse(usage.prompt_tokens),
    c: usage.prompt_tokens_details?.cached_tokens ?? 0,
    u: embedding ? 0 : z.int().parse(usage.completion_tokens),
    r: usage.completion_tokens_details?.reasoning_tokens ?? 0,
  }
}
export const vector = z.number().array().length(1536)
export function bound(body: object, p: Price, output: number) {
  return (Buffer.byteLength(JSON.stringify(body)) + 512) * p.input + output * p.output
}
type IndexTarget = Pick<Note, 'id' | 'v'>

export function checkIndexTarget(s: State, target: IndexTarget, epoch: number) {
  const current = note(s, target.id)
  if (!current) throw new IndexTargetChanged('Indexed note was deleted')
  if (s.epoch !== epoch || !enabled(s, 'index') || !allowed(s, current))
    throw new IndexTargetChanged('Indexing permissions changed')
  if (current.v !== target.v) throw new IndexTargetChanged('Indexed note version changed')
  return current
}

export function meter(
  store: Store,
  s: State,
  rev: number,
  provider: Provider = openAI,
  checks: {
    indexTarget?: IndexTarget
    organization?: (latest: State, revision: number) => void
    manualRetry?: string
    previousKey?: string
    rememberKey?: (key: string) => Promise<void>
  } = {},
) {
  let snapshot = { s, rev }
  return async function run<T>(
    feature: Feature,
    content: unknown,
    schema: z.ZodType<T>,
    model: string = route(feature),
    embedding: boolean = false,
  ): Promise<T> {
    if (!enabled(s, feature) || !Object.values(routes).includes(model)) throw Error('AI disabled')
    const image = feature === 'vision' || feature === 'ocr' ? visualInput.parse(content) : undefined
    if (image && (embedding || !routes.vision || model !== routes.vision))
      throw Error('Vision model unavailable')
    const cap = embedding ? 0 : maximum[feature]
    const body = embedding
      ? { model, input: content, dimensions: 1536 }
      : {
          model,
          max_completion_tokens: cap,
          messages: [
            { role: 'system', content: await instructionsFor(feature, content) },
            {
              role: 'user',
              content: image
                ? [
                    { type: 'text', text: JSON.stringify({ caption: image.caption }) },
                    {
                      type: 'image_url',
                      image_url: {
                        url: 'data:' + image.mime + ';base64,' + image.bytes.toString('base64'),
                        detail: 'high',
                      },
                    },
                  ]
                : JSON.stringify(content),
            },
          ],
          response_format: {
            type: 'json_schema',
            json_schema: { name: 'mneme', strict: true, schema: z.toJSONSchema(schema) },
          },
        }
    const serial = JSON.stringify(body)
    // The provider meters visual input as tokens, not the bytes of the base64 transport.
    const textBytes = Buffer.byteLength(serial) - (image ? 4 * Math.ceil(image.bytes.length / 3) : 0)
    if (textBytes > 28500 || (typeof content === 'string' && Buffer.byteLength(content) > 8000))
      throw Error('Context limit')
    // Only scoped worker requests can revalidate their inputs across revisions.
    // Search embeddings and other requests still require the original snapshot.
    const target = embedding && feature === 'index' ? checks.indexTarget : undefined
    const organization = feature === 'organize' ? checks.organization : undefined
    const manual = organization && checks.manualRetry
    async function guard() {
      const latest = await store.read(snapshot)
      if (target) checkIndexTarget(latest.s, target, s.epoch)
      else if (!enabled(latest.s, feature) || (latest.rev !== rev && !organization))
        throw Error('Permissions or version changed')
      else if (latest.rev !== snapshot.rev) organization?.(latest.s, latest.rev)
      snapshot = latest
      return latest.rev
    }
    const keyFor = (revision: number) => hash('v1' + feature + serial + ':' + revision)
    const o = store.o
    // Look up the likely cache key while checking permissions. Never consume
    // a response from a different revision, even after an unrelated edit.
    const known = snapshot.rev
    const [checked, response, { data: p }] = await Promise.all([
      guard(),
      cachedResponse(store, keyFor(known)),
      store.db
        .from('prices')
        .select('*')
        .eq('model', model)
        .lte('effective', new Date().toISOString())
        .order('effective', { ascending: false })
        .limit(1)
        .single(),
    ])
    const cached = checked === known ? response : await cachedResponse(store, keyFor(checked))
    if (!p?.verified || (!embedding && !p.output) || !Number.isSafeInteger(p.input))
      throw Error('Verify model pricing')
    if (image && (!Number.isSafeInteger(p.vision_max_tokens) || p.vision_max_tokens <= 0))
      throw Error('Verify vision pricing')
    const reservation = image
      ? (textBytes + 512 + p.vision_max_tokens) * p.input + cap * p.output
      : bound(body, p, cap)
    if (!Number.isSafeInteger(reservation)) throw Error('Verify model pricing')
    // A prompt edit changes the request hash. Only reuse the failed job's own
    // outline, on the same revision, never its section or final note output.
    if (
      cached === undefined &&
      manual &&
      checks.previousKey &&
      checks.previousKey !== keyFor(checked) &&
      typeof content === 'object' &&
      content &&
      'task' in content &&
      content.task === 'telegram-outline'
    ) {
      const saved = schema.safeParse(await cachedResponse(store, checks.previousKey, checked))
      if (saved.success && (await guard()) === checked) return saved.data
    }
    if (cached !== undefined) {
      await guard()
      return schema.parse(cached)
    }
    async function reserve(attempt: number) {
      // reserve atomically checks expected under the owner lock. Refresh on
      // retries, or when a concurrent edit invalidates the first check.
      let expected = attempt === 0 ? checked : await guard()
      for (let conflict = 0; conflict < 3; conflict++) {
        const key = keyFor(expected)
        if (manual) {
          if (checks.previousKey && checks.previousKey !== key)
            await checkManualRetry(store, checks.previousKey)
          await checkManualRetry(store, key)
        }
        if (organization && !attempt) await checks.rememberKey?.(key)
        const k = manual ? key + '-manual-' + manual + '-0' : key + '-' + attempt
        const status = await store.rpc<string>('reserve', {
          k,
          f: feature,
          ver: p.version,
          attempt_no: attempt,
          bound: reservation,
          monthly: Math.floor(limits.monthly * 1e9),
          daily: Math.floor(limits.daily * 1e9),
          expected,
        })
        if (status === 'pending') return { k, key, status }
        if (status === 'duplicate' && (target || feature === 'organize')) return { k, key, status }
        // A stale revision returns disabled before reserve creates a ledger row.
        // Retry only when a new snapshot still permits this exact request.
        if ((target || organization) && status === 'disabled') {
          const latest = await guard()
          if (latest !== expected) {
            expected = latest
            continue
          }
        }
        throw Error(status + ' · see AI usage')
      }
      throw Error(organization ? 'Library changed during organization' : 'Library changed during indexing')
    }
    const retries = manual ? 0 : Math.max(0, Math.min(2, Number(env.AI_MAX_RETRIES ?? 2)))
    for (let attempt = 0; attempt <= retries; attempt++) {
      const { k, key, status } = await reserve(attempt)
      if (status === 'duplicate') {
        if (manual) {
          const saved = await cachedResponse(store, key)
          await guard()
          if (saved !== undefined) return schema.parse(saved)
          throw new ReservationConflict('failed', 'organize')
        }
        const request =
          feature === 'organize'
            ? ({ feature } as const)
            : ({ feature: 'index', model, text: z.string().parse(content) } as const)
        const result = await recoverRequest(store, key, attempt, attempt < retries, request)
        if (result === undefined) continue
        await guard()
        return schema.parse(result)
      }
      try {
        // Close the gap between the first ledger read and the budget lock.
        // A competing reservation must stop this dispatch even if it just arrived.
        if (manual) await checkManualRetry(store, key, k)
        await guard()
      } catch (error) {
        // No provider request has left the worker, so this hold is safe to release.
        await settle(store, { k, i: 0, c: 0, u: 0, r: 0, failed: true })
        throw error
      }
      let result: Result
      try {
        result = await provider(body, embedding)
      } catch (error) {
        if (attempt < retries) continue
        if (error instanceof ModelRequestError) throw error
        throw Error('Model unavailable · use keyword search or manual editing')
      }
      const { i, c, u, r } = result
      const value = embedding ? result.value : safeJSON(result.value)
      const parsed = schema.safeParse(value)
      await settle(store, { k, i, c, u, r, failed: !!result.truncated || !parsed.success })
      const current = await guard()
      if (result.truncated) throw new ModelResponseError('length')
      if (!parsed.success) {
        if (!embedding && u >= cap) throw new ModelResponseError('length')
        if (result.value == null || (typeof result.value === 'string' && !result.value.trim()))
          throw new ModelResponseError('empty')
        throw new ModelResponseError(value === undefined ? 'json' : 'schema')
      }
      await store.db
        .from('responses')
        .upsert({ owner: o, key: keyFor(current), rev: current, value: parsed.data })
      await guard()
      return parsed.data
    }
    throw Error('Provider unavailable')
  }
}
function safeJSON(v: unknown) {
  try {
    return typeof v === 'string' ? JSON.parse(v) : v
  } catch {
    return undefined
  }
}
export type Run = ReturnType<typeof meter>
