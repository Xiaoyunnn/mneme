import { removedAssets } from '../../shared/portable'
import { wake } from '../../server/wake'
import { z } from 'zod'
import {
  type Note,
  type Card,
  type State,
  uid,
  allowed,
  envelope,
  note,
  schema,
  active,
} from '../../shared/core'
import { ask, evaluate, search, decideCard, decideOrganization, manualOrganizationRetry, type AIJob } from '../../server/ai'
import { meter, limits, routes, resolveReservation, unresolvedReservation } from '../../server/meter'
import { reservationGraceMs } from '../../server/ai-cache'
import {
  type Work,
  connection,
  change,
  env,
  hash,
  job,
  zone,
  production,
  enqueue,
  queueClassification,
  queueIndexing,
  serverAIRestriction,
} from '../../server/db'
import { afterWebSave, eligibleExtraction, type Extraction } from '../../server/ingest'
import { drain } from '../../server/jobs'
const json = (value: unknown, status: number = 200) =>
  Response.json(value, { status, headers: { 'cache-control': 'private,no-store' } })
const input = z.object({
  q: z.string().trim().min(1).max(2000),
  id: z.uuid().nullish(),
  advanced: z.boolean().optional(),
})
export default async function handler(req: Request) {
  if (req.method !== 'POST') return json({ error: 'POST required' }, 405)
  const token = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1]
  if (!token) return json({ error: 'Sign in' }, 401)
  try {
    const store = connection(),
      { db, o } = store
    const { data: user, error } = await db.auth.getUser(token)
    if (error || !user.user) return json({ error: 'Sign in again' }, 401)
    if (user.user.id !== o) return json({ error: 'Owner access required' }, 403)
    const { s, rev } = await store.read()
    if (!(await store.rpc('throttle'))) return json({ error: 'Slow down' }, 429)
    const raw = await req.text()
    if (Buffer.byteLength(raw) > 4300000) return json({ error: 'Request too large' }, 413)
    const { action, data } = JSON.parse(raw)
    if (action === 'sync') {
      const config = { zone, aiRestriction: serverAIRestriction(), advancedModel: routes.advanced }
      if (!data) return json({ state: s, ...config })
      const { action: a, key } = envelope.parse(data)
      try {
        let queued = false
        const state = await store.mutate((latest: State, work: Work[]) => {
          const next = change(latest, a, key)
          if (next !== latest && a.op === 'save')
            afterWebSave(next, note(next, a.id)!, work, a.source, !a.v)
          if (next !== latest && (a.op === 'delete' || (a.op === 'collection' && a.to === null))) {
            const removed = removedAssets(latest, next)
            if (removed.length) work.push({ kind: 'cleanup', key: 'delete:' + key, payload: removed })
          }
          queued = !!work.length
          return next
        })
        if (queued) await wake()
        return json({ state, queued, ...config })
      } catch (e) {
        if (/Conflict|advanced|source|policy/.test((e as Error).message))
          return json({ error: 'Conflict' }, 409)
        throw e
      }
    }
    if (action === 'restore') {
      const next = schema.parse(data)
      if (s.notes.length || s.events.length || s.captures.length)
        return json({ error: 'Restore requires an empty library' }, 409)
      next.prefs.ai = next.prefs.delivery = next.prefs.telegram = false
      delete next.prefs.webExtract
      delete next.prefs.notifyCapture
      delete next.prompt
      delete next.pendingAppends
      delete next.telegramBatch
      delete next.organizationReviews
      delete next.cardReviews
      next.epoch = s.epoch + 1
      if (!(await store.commit(rev, next))) return json({ error: 'Conflict' }, 409)
      return json(true)
    }
    if (action === 'ask') {
      const { q, id, advanced } = input.parse(data)
      return json(await ask(store, q, advanced, id ?? undefined))
    }
    if (action === 'search')
      return json(
        (await search(store, s, meter(store, s, rev), input.parse(data).q, false)).map(
          (x: { id: string; text: string; score: number }) => x.id,
        ),
      )
    if (action === 'feedback') {
      const { id, text } = z.object({ id: z.uuid(), text: z.string().max(4000) }).parse(data)
      const c = s.cards.find((c: Card) => c.id === id)
      if (c) return json(await evaluate(s, c, text, meter(store, s, rev)))
    }
    if (action === 'classifyHistorical' || action === 'indexHistorical') {
      const versions = z.record(z.uuid(), z.int().positive()).parse(data?.versions)
      const queued =
        action === 'indexHistorical'
          ? await queueIndexing(store, s, versions)
          : await queueClassification(store, s, versions, z.boolean().parse(data.includeOtherTypes))
      if (queued) await wake()
      return json({ queued })
    }
    if (action === 'reviewOrganization' || action === 'reviewCard') {
      const { id, decision } = z
        .strictObject({
          id: z.uuid(),
          decision: z.enum(['approve', 'retry']),
        })
        .parse(data)
      const work: Work[] = []
      const decide = action === 'reviewCard' ? decideCard : decideOrganization
      const next = decide(s, id, decision, work)
      if (!next || !(await store.commit(rev, next, work)))
        return json({ error: 'Library or permissions changed. Sync and check the draft again.' }, 409)
      if (work.length) await wake()
      return json(true)
    }
    if (action === 'generate') {
      const { feature, ids, advanced } = z
        .object({
          feature: z.enum(['organize', 'cards', 'index']),
          ids: z.uuid().array().min(1).max(10),
          advanced: z.boolean().optional(),
        })
        .parse(data)
      const notes = ids.map((id: string) => note(s, id)!)
      if (!notes.every((n: Note) => allowed(s, n))) return json({ error: 'Check permissions' }, 403)
      await enqueue(store, job(s, feature, notes, advanced, feature === 'cards' ? uid() : ''))
      await wake()
      return json(true)
    }
    if (action === 'delivery') {
      if (!production() || env.TELEGRAM_ENABLED !== 'true' || !s.prefs.telegram)
        return json({ error: 'Telegram disabled' }, 400)
      await enqueue(store, { key: uid(), kind: 'delivery', payload: { cmd: 'review' } })
      await wake()
      return json(true)
    }
    if (action === 'worker') {
      await drain(store, 1)
      return json(true)
    }
    if (action === 'deleteJob') {
      const key = z.string().min(1).parse(data.key)
      const jobs = db.from('jobs')
      // Webhook replays and repeated clock ticks must still match the original key.
      const remove =
        key.startsWith('tg:') || key.startsWith('daily:')
          ? jobs.update({ status: 'cancelled', payload: null, error: null })
          : jobs.delete()
      const { data: removed, error } = await remove
        .eq('owner', o)
        .eq('key', key)
        .eq('status', 'failed')
        .select('key')
        .maybeSingle()
      if (error) throw Error()
      if (!removed) return json({ error: 'Job no longer failed. Refresh to see its status.' }, 409)
      return json(true)
    }
    if (action === 'retry') {
      const key = z.string().parse(data.key)
      const { data: failed, error: lookupError } = await db
        .from('jobs')
        .select('payload,kind')
        .eq('owner', o)
        .eq('status', 'failed')
        .eq('key', key)
        .maybeSingle()
      if (lookupError || !failed?.payload) return json({ error: 'Job unavailable' }, 409)
      let payload = failed.payload
      if (failed.kind === 'ai' && payload.f === 'organize') {
        payload = manualOrganizationRetry(s, payload as AIJob)
        if (!payload)
          return json({ error: 'Check AI permissions and run Organize with AI on the current note version.' }, 409)
      }
      if (failed.kind === 'extract') {
        const task = payload as Extraction
        if (task.epoch !== s.epoch) {
          delete task.pages
          task.epoch = s.epoch
        }
        if (!eligibleExtraction(s, task))
          return json({ error: 'Check the source version and extraction settings.' }, 409)
      }
      const { data: retried, error } = await db
        .from('jobs')
        .update({
          payload,
          tries: 0,
          error: null,
          status: 'ready',
          lease: new Date().toISOString(),
          elapsed_ms: null,
          started_at: null,
          claim_id: null,
        })
        .eq('owner', o)
        .eq('status', 'failed')
        .eq('key', key)
        .select('key')
        .maybeSingle()
      if (error) throw Error()
      if (!retried) return json({ error: 'Job no longer failed. Refresh to see its status.' }, 409)
      await wake()
      return json(true)
    }
    const activeJobs = () =>
      db
        .from('jobs')
        .select(
          'status,key,kind,error,tries,lease,elapsed_ms,last_step,source:payload->>id,step:payload->>kind,feature:payload->>f,target:payload->ids->>0,command:payload->>cmd,attachment:payload->file->>mime',
        )
        .eq('owner', o)
        .in('status', ['failed', 'ready', 'running'])
    type ActiveJob = { source: string | null; target: string | null; status: string }
    if (action === 'captureStatus') {
      const id = z.uuid().parse(data.id)
      const { data: jobs, error } = await activeJobs().in('kind', ['ai', 'extract'])
      if (error) throw Error()
      const current = jobs.filter((j: ActiveJob) => j.source === id || j.target === id)
      return json(
        current.some((j: ActiveJob) => j.status !== 'failed')
          ? 'pending'
          : current.length
            ? 'failed'
            : 'complete',
      )
    }
    if (action === 'resolveReservation') {
      if (!(await resolveReservation(store, data)))
        return json({ error: 'Reservation no longer eligible. Refresh AI usage.' }, 409)
      return json(true)
    }
    if (action === 'usage') {
      const [{ data: prices, error }, { data: jobs, error: failure }] = await Promise.all([
        db.from('prices').select('*'),
        activeJobs(),
      ])
      if (error || failure) throw Error()
      const rows = []
      const cutoff = Date.now() - reservationGraceMs()
      for (let start = 0; ; start += 500) {
        const page = await db
          .from('ledger')
          .select('key,at,feature,version,attempt,status,input,cached,output,held,spent')
          .eq('owner', o)
          .order('at')
          .order('key')
          .range(start, start + 499)
        if (page.error) throw Error()
        for (const { key, ...row } of page.data) {
          rows.push(unresolvedReservation(row, cutoff) ? { ...row, reservation: key } : row)
        }
        if (page.data.length < 500) break
      }
      return json({
        rows,
        prices,
        jobs,
        reviewIds: [...(s.organizationReviews ?? []), ...(s.cardReviews ?? [])].map(item => item.id),
        serverTime: Date.now(),
        limits,
        routes,
        server: !serverAIRestriction(),
        telegram: env.TELEGRAM_ENABLED === 'true',
        mirror: env.MIRROR_ENABLED === 'true',
        count: s.notes.filter(active).length,
      })
    }
    if (action === 'token' && env.MIRROR_ENABLED === 'true') {
      const secret = uid() + uid()
      const { error } = data.revoke
        ? await db.from('mirror_keys').delete().eq('owner', o)
        : await db.from('mirror_keys').upsert({ owner: o, digest: hash(secret) })
      if (error) throw Error()
      return json(data.revoke ? 'Revoked' : secret)
    }
    return json({ error: 'Unavailable' }, 400)
  } catch (e) {
    if (e instanceof z.ZodError || e instanceof SyntaxError) return json({ error: 'Check input' }, 400)
    const msg = (e as Error).message
    return json(
      {
        error: /^(Owner|AI disabled|Verify model|block |Model unavailable)/.test(msg)
          ? msg
          : 'Service unavailable',
      },
      503,
    )
  }
}
