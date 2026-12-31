import { NoteOrganization } from './organization-comparison'
import { X } from 'lucide-react'
import { Checkbox, Select } from './components/ui/fields'
import { AsyncButton } from './async-button'
import { Loading } from './components/ui/loading'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { state as s, api, sync, demo, zone } from './store'
import { type Note, day, classificationCandidates, indexCandidates } from '../shared/core'
import { totals, period, money, resolution, type Resolution, type Row } from '../shared/usage'
export interface Usage {
  reviewIds?: string[]
  serverTime?: number
  server: boolean
  telegram: boolean
  mirror: boolean
  prices: {
    version: string
    model: string
    input: number
    cached: number
    output: number
    verified: boolean
  }[]
  rows: Row[]
  routes: Record<string, string>
  limits: { monthly: number; daily: number }
  jobs: {
    key: string
    status: string
    error?: string | null
    tries?: number
    lease?: string | null
    elapsed_ms?: number | null
    last_step?: string | null
    kind: string
    source?: string
    target?: string
    step?: string
    feature?: string
    command?: string
    attachment?: string
  }[]
}
type Job = Usage['jobs'][number]
type JobAction = (action: 'retry' | 'deleteJob', key: string) => Promise<void>

const DemoOrganization = import.meta.env.DEV && demo ? lazy(() => import('./demo-organization')) : null

export function UsagePanel() {
  const [data, set] = useState<Usage>(),
    [refreshed, setRefreshed] = useState<Date>(),
    [indexResult, showIndexResult] = useState(''),
    [error, report] = useState('')
  const loading = !data && !error
  const [receipt, setReceipt] = useState('')
  const latest = useRef(0)
  async function load(afterSettlement = false) {
    setReceipt('')
    const request = ++latest.current
    try {
      const usage =
        import.meta.env.DEV && demo
          ? (await import('./demo-usage')).sampleUsage()
          : await api<Usage>('usage')
      if (request !== latest.current) return
      if (
        usage.reviewIds &&
        usage.reviewIds.join() !== (s.organizationReviews ?? []).map((r) => r.id).join()
      )
        await sync()
      if (request !== latest.current) return
      set(usage)
      setRefreshed(new Date())
      report('')
    } catch (e) {
      if (request !== latest.current) return
      if (afterSettlement) set(undefined)
      report(e instanceof Error ? e.message : 'Usage unavailable.')
    }
  }
  useEffect(() => {
    void load()
  }, [])
  const updateJob: JobAction = async (action, key) => {
    if (!demo) {
      await api(action, { key })
      if (action === 'retry') return load()
    } else if (action === 'retry') {
      await new Promise<void>((resolve: () => void) => setTimeout(resolve, 600))
    }
    set((current: Usage | undefined) => {
      if (!current) return
      const jobs = current.jobs.flatMap((job: Job) => {
        if (job.key !== key) return [job]
        return action === 'deleteJob'
          ? []
          : [{ ...job, status: 'ready', error: null, tries: 0, elapsed_ms: null }]
      })
      return { ...current, jobs }
    })
  }
  async function resolve(result: Resolution) {
    setReceipt('')
    if (import.meta.env.DEV && demo) {
      const { simulateResolution } = await import('./demo-usage')
      set((current) => current && simulateResolution(current, result))
    } else {
      await api('resolveReservation', result)
      await load(true)
    }
    setReceipt('Reservation resolved. No request was sent to the provider.')
  }
  async function indexHistorical() {
    showIndexResult('')
    const list = indexCandidates(s)
    if (!list.length) return showIndexResult('No eligible notes to index.')
    const encoder = new TextEncoder()
    const bytes = list.reduce((total: number, n: Note) => total + encoder.encode(n.body).length + 600, 0)
    const estimate = money(bytes * 20)
    if (!confirm(`Index ${list.length} eligible notes? Estimate ${estimate} at reference rates.`)) return
    const versions = Object.fromEntries(list.map((n: Note) => [n.id, n.v]))
    const { queued } = await api<{ queued: number }>('indexHistorical', { versions })
    showIndexResult(
      queued ? 'Queued for indexing · ' + queued : 'No new indexing jobs. Check Background jobs.',
    )
    await load()
  }
  return (
    <section className="stack usage" aria-label="AI usage">
      <header>
        <h2>AI usage</h2>
        {refreshed && (
          <time dateTime={refreshed.toISOString()}>
            Last refreshed {refreshed.toLocaleTimeString('en-GB', { timeZone: zone })}
          </time>
        )}
        <AsyncButton className="soft" disabled={loading} onAction={load}>
          Refresh
        </AsyncButton>
      </header>
      {demo && (
        <p className="usage-demo">Sample data · Actions are simulated. Refresh resets the demo.</p>
      )}
      {loading && <Loading label="Loading AI usage" />}
      {error && <p role="status">{error}</p>}
      {receipt && <p role="status">{receipt}</p>}
      {data && (
        <>
          <Budget data={data} resolve={resolve} />
          {(DemoOrganization || !!s.organizationReviews?.length) && (
            <div id="organization" className="stack organization-drafts">
              {DemoOrganization && (
                <Suspense fallback={<Loading label="Loading comparison" />}>
                  <DemoOrganization />
                </Suspense>
              )}
              {s.organizationReviews?.map((review) => {
                const n = s.notes.find((note) => note.id === review.target)
                return n && (
                  <NoteOrganization
                    key={review.id}
                    n={n}
                    review={review}
                    sourceLink={'/library/' + n.id + '?source'}
                    onReviewed={load}
                  />
                )
              })}
            </div>
          )}
          <Jobs
            jobs={data.jobs}
            clockOffset={data.serverTime && refreshed ? data.serverTime - refreshed.getTime() : 0}
            load={load}
            update={updateJob}
          />
          <Activity data={data} />
          <HistoricalClassification data={data} load={load} />
          {!demo && data.server && s.prefs.ai && s.prefs.index && (
            <>
              <AsyncButton onAction={indexHistorical}>Index historical notes</AsyncButton>
              {indexResult && <p role="status">{indexResult}</p>}
            </>
          )}
        </>
      )}
    </section>
  )
}

function HistoricalClassification({ data, load }: { data: Usage; load: () => Promise<void> }) {
  const [includeOtherTypes, include] = useState(false)
  const [result, report] = useState('')
  const enabled = data.server && s.prefs.ai && s.prefs.classify
  const model = data.routes.light
  async function classify() {
    report('')
    const notes = classificationCandidates(s, includeOtherTypes)
    if (!notes.length) return report('No eligible notes in this selection.')
    const selection = includeOtherTypes ? 'eligible' : 'eligible Knowledge'
    const count = notes.length + ' ' + selection + (notes.length === 1 ? ' note' : ' notes')
    if (demo) return report(`Demo preview · ${count}. No requests sent.`)
    if (
      !confirm(
        `Classify ${count} with ${model}?\n\n` +
          'Mneme sends titles and text to OpenAI, using excerpts for long notes. ' +
          'Only the note type can change. Each note may use a paid request plus retries, subject to your AI limits.',
      )
    )
      return
    const versions = Object.fromEntries(notes.map((n: Note) => [n.id, n.v]))
    const { queued } = await api<{ queued: number }>('classifyHistorical', {
      versions,
      includeOtherTypes,
    })
    report(
      queued
        ? `${queued} new classification ${queued === 1 ? 'job' : 'jobs'} queued. Check Background jobs for progress.`
        : 'No new jobs. These versions were already submitted or changed since your last sync.',
    )
    await load()
  }
  return (
    <section className="stack">
      <h3>Historical notes</h3>
      {enabled ? (
        <>
          <p className="text-muted">
            Classify Knowledge notes by purpose. Titles, text, collections and tags stay unchanged.
          </p>
          <Checkbox
            label="Also reclassify other note types"
            checked={includeOtherTypes}
            onChange={(value: boolean) => {
              include(value)
              report('')
            }}
          />
        </>
      ) : (
        <p className="text-muted">
          {data.server
            ? 'Under Privacy & AI, turn on “Enable AI” and “Classify historical notes”.'
            : 'Server AI is off.'}
        </p>
      )}
      <AsyncButton onAction={classify} disabled={!enabled}>
        Classify historical notes
      </AsyncButton>
      {result && <p role="status">{result}</p>}
    </section>
  )
}

const labels: Record<string, string> = {
  classify: 'Classify note type',
  organize: 'Organize note',
  index: 'Semantic indexing',
  cards: 'Generate cards',
  wiki: 'Wiki update',
  ask: 'Ask Mneme',
  feedback: 'Answer feedback',
  vision: 'Image analysis',
  ocr: 'Scanned PDF reading',
  telegram: 'Telegram message',
  delivery: 'Telegram review delivery',
  notice: 'Telegram notification',
  pdf: 'PDF extraction',
  article: 'Article extraction',
  image: 'Image analysis',
  cleanup: 'File cleanup',
  light: 'Light',
  standard: 'Standard',
  advanced: 'Advanced',
  embed: 'Embeddings',
}
const label = (key: string) => labels[key] ?? key
const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const dollars = (n: number) => (n !== 0 && n < 1e7 ? money(n) : '$' + (n / 1e9).toFixed(2))

type Resolve = (result: Resolution) => Promise<void>

function Budget({ data: d, resolve }: { data: Usage; resolve: Resolve }) {
  const { month, today, reset, tomorrow, projection } = useMemo(() => period(d.rows), [d.rows])
  const unresolved = d.rows.filter((row): row is Row & { reservation: string } => !!row.reservation && row.status === 'pending' && row.held > 0)
  return (
    <>
      <div className="usage-services">
        {(
          [
            ['Server AI', d.server],
            ['Telegram', d.telegram],
            ['Mirror', d.mirror],
          ] as const
        ).map(([name, on]: readonly [string, boolean]) => (
          <span key={name} data-on={!!on}>
            {name} {on ? 'on' : 'off'}
          </span>
        ))}
      </div>
      <div className="usage-card">
        {(
          [
            ['daily', 'Today', today, tomorrow],
            ['monthly', 'This month', month, reset],
          ] as const
        ).map(
          ([k, title, x, when]: readonly [
            'daily' | 'monthly',
            string,
            ReturnType<typeof totals>,
            string,
          ]) => {
            const cap = Math.min(s.prefs[k], d.limits[k]) * 1e9
            const used = x.spent + x.held
            return (
              <div className="usage-budget" key={k}>
                <div className="usage-row">
                  <strong>{title}</strong>
                  <span>
                    {dollars(Math.max(0, cap - used))} left of {dollars(cap)}
                  </span>
                </div>
                <div className="usage-track" aria-hidden="true">
                  <span style={{ width: Math.min(100, (100 * x.spent) / (cap || 1)) + '%' }} />
                  <span style={{ width: Math.min(100, (100 * x.held) / (cap || 1)) + '%' }} />
                </div>
                <div className="usage-row text-muted">
                  <span>
                    {dollars(x.spent)} spent · {dollars(x.held)} reserved
                  </span>
                  <span>Resets {shortDate.format(Date.parse(when))}</span>
                </div>
                {used >= cap * 0.8 && (
                  <strong role="alert">
                    {used >= cap ? 'Budget limit reached' : 'Over 80% of budget used'}
                  </strong>
                )}
              </div>
            )
          },
        )}
        <div className="usage-row">
          <span>
            Attempts today <b>{today.attempts}</b>
          </span>
          <span>
            Month forecast <b>{projection === null ? '—' : dollars(projection)}</b>
          </span>
        </div>
      </div>
      <p className="text-muted">
        Estimates in USD at configured rates. Reserved funds cover pending requests. Limits reset at
        midnight Singapore time.
      </p>
      {unresolved.length > 0 && (
        <details className="usage-card">
          <summary>Unresolved reservations ({unresolved.length})</summary>
          <p className="text-muted">
            These requests passed the waiting period without a recorded outcome. Check provider usage
            before reconciling them. Retrying or deleting a job leaves its reservation in place.
          </p>
          <ul>
            {unresolved.map(row => (
              <li key={row.reservation} className="usage-job">
                <div className="usage-row">
                  <strong>{label(row.feature)}</strong>
                  <span>{money(row.held)} reserved</span>
                </div>
                <p>{d.prices.find(p => p.version === row.version)?.model ?? row.version} · Attempt {row.attempt + 1}</p>
                <time dateTime={row.at}>{new Date(row.at).toISOString()}</time>
                <p className="text-muted">Ledger key · <code>{row.reservation}</code></p>
                <ReservationAction ledgerKey={row.reservation} resolve={resolve} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
}

const tokenLabels = {
  input: 'Total input',
  cached: 'Cached input',
  output: 'Total output',
  reasoning: 'Reasoning',
}

function ReservationAction({ ledgerKey, resolve }: { ledgerKey: string; resolve: Resolve }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [outcome, choose] = useState('')
  const empty = { input: '', cached: '0', output: '', reasoning: '0' }
  const [counts, setCounts] = useState(empty)
  if (!open) return <button onClick={() => setOpen(true)}>Resolve reservation</button>

  const unbilled = outcome === 'unbilled'
  const result = resolution.safeParse({
    key: ledgerKey,
    outcome,
    ...Object.fromEntries(
      Object.entries(counts).map(([key, value]) => [
        key,
        unbilled ? 0 : value === '' ? undefined : Number(value),
      ]),
    ),
  })
  return (
    <fieldset className="stack mt-3" disabled={busy}>
      <label>
        Verified provider outcome
        <Select value={outcome} onChange={(e) => choose(e.target.value)}>
          <option value="">Choose an outcome</option>
          <option value="settled">Succeeded</option>
          <option value="failed">Failed with usage</option>
          <option value="unbilled">Failed without charge</option>
        </Select>
      </label>
      {unbilled ? (
        <p>This records a failed attempt with zero tokens and releases the full hold.</p>
      ) : (
        outcome && (
          <>
            <p>
              Enter token totals including cached input and reasoning tokens. Use zero for unused
              categories.
            </p>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(tokenLabels) as (keyof typeof counts)[]).map((key) => (
                <label key={key}>
                  {tokenLabels[key]}
                  <input
                    type="number"
                    min="0"
                    step="1"
                    placeholder="Token count"
                    value={counts[key]}
                    onChange={(e) => setCounts({ ...counts, [key]: e.target.value })}
                  />
                </label>
              ))}
            </div>
            {!result.success && Object.values(counts).every(Boolean) && (
              <p role="alert">
                Enter whole token counts with at least one token. Cached and reasoning counts cannot
                exceed their totals.
              </p>
            )}
          </>
        )
      )}
      <p className="text-muted">
        Only confirm an exact match in provider records. This cannot be undone.
      </p>
      <div className="flex flex-wrap gap-2">
        <AsyncButton
          disabled={!result.success}
          onAction={async () => {
            if (!result.success) return
            setBusy(true)
            try {
              await resolve(result.data)
            } finally {
              setBusy(false)
            }
          }}
        >
          Confirm resolution
        </AsyncButton>
        <button
          className="soft"
          onClick={() => {
            setCounts(empty)
            choose('')
            setOpen(false)
          }}
        >
          Cancel
        </button>
      </div>
    </fieldset>
  )
}

function FailedJobActions({ jobKey, update }: { jobKey: string; update: JobAction }) {
  const [busy, setBusy] = useState(false)
  async function run(action: 'retry' | 'deleteJob') {
    setBusy(true)
    try {
      await update(action, jobKey)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex items-center gap-2">
      <AsyncButton disabled={busy} onAction={() => run('retry')}>
        Retry job
      </AsyncButton>
      <AsyncButton
        className="danger"
        title="Delete failed job"
        aria-label="Delete failed job"
        disabled={busy}
        onAction={async () => {
          if (
            confirm(
              'Delete this failed job? Saved notes and files will stay. You won’t be able to retry this job.',
            )
          )
            await run('deleteJob')
        }}
      >
        <X aria-hidden="true" />
      </AsyncButton>
    </div>
  )
}

function jobMessage(job: Job) {
  switch (job.error) {
    case 'block daily':
      return 'This request would exceed the daily AI budget.'
    case 'block monthly':
      return 'This request would exceed the monthly AI budget.'
    case 'block attempts':
      return 'The former daily request limit blocked this job. Retry to continue within your budget.'
    case 'duplicate':
      if (job.feature === 'organize')
        return 'Organization was already requested.'
      if (job.feature === 'index')
        return 'This passage was already requested. Retry to check for a saved embedding and resume indexing.'
  }
  return job.error
}

function JobDetails({ job }: { job: Job }) {
  const expired = job.error === 'Lease expired'
  const seconds = job.elapsed_ms == null ? null : Math.floor(job.elapsed_ms / 1000)
  const duration =
    seconds == null
      ? ''
      : seconds < 1
        ? '<1s'
        : seconds < 60
          ? seconds + 's'
          : Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's'
  const timing = [
    job.tries ? 'Attempt ' + job.tries + ' of 3' : '',
    duration && (expired || job.status === 'running' ? 'Last update at ' : 'Last run ') + duration,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <>
      {timing && <p className="text-muted">{timing}</p>}
      {job.last_step && <p className="text-muted">Last completed step · {job.last_step}</p>}
      {expired ? (
        <p>
          The worker stopped reporting progress.{' '}
          {job.feature === 'index'
            ? 'Retry to resume indexing from the last saved passage.'
            : 'Check whether the work finished before retrying.'}
        </p>
      ) : (
        job.error && (
          <p className="text-muted">
            {job.status === 'failed' ? '' : 'Last attempt · '}
            {jobMessage(job)}
          </p>
        )
      )}
    </>
  )
}

const readyAt = (job: Job) => Date.parse(job.lease ?? '') || 0

function jobStatus(job: Job, now: number) {
  if (job.status === 'failed') return 'Failed'
  if (job.status === 'running') return 'Running'
  if (!job.error) return 'Queued'
  const due = readyAt(job)
  if (!due) return 'Retry pending'
  if (due <= now) return 'Ready to retry'
  return 'Retry pending · ' + Math.ceil((due - now) / 1000) + 's remaining'
}

function Jobs({
  jobs,
  clockOffset,
  load,
  update,
}: {
  jobs: Job[]
  clockOffset: number
  load: () => Promise<void>
  update: JobAction
}) {
  const [now, setNow] = useState(() => Date.now() + clockOffset)
  useEffect(() => {
    const until = jobs.reduce(
      (end, job) => (job.status === 'ready' ? Math.max(end, readyAt(job)) : end),
      0,
    )
    let timer: number
    function tick() {
      const time = Date.now() + clockOffset
      setNow(time)
      if (time < until) timer = window.setTimeout(tick, Math.min(1000, until - time))
    }
    tick()
    return () => window.clearTimeout(timer)
  }, [jobs, clockOffset])
  const titles = useMemo(() => new Map(s.notes.map((n: Note) => [n.id, n.title])), [s.notes])
  const failed = jobs.filter((j: Job) => j.status === 'failed')
  const active = jobs.filter((j: Job) => j.status !== 'failed')
  const ready = active.filter((j) => j.status === 'ready')
  return (
    <section className="stack" aria-label="Background jobs">
      <h3>Background jobs</h3>
      {!jobs.length ? (
        <p className="text-muted">No pending or failed jobs.</p>
      ) : (
        <>
          <p className="text-muted">
            Includes Telegram and file processing. A failed job may have used no AI tokens.
          </p>
          <ul className="usage-card">
            {[...failed, ...active].map((j: Job) => {
              const title = titles.get(j.source || j.target || '')
              const receipt = j.kind === 'telegram' && j.command === 'saved'
              const name = receipt
                ? j.attachment
                  ? 'Telegram attachment and confirmation'
                  : 'Telegram save confirmation'
                : label(j.feature || j.step || j.kind)
              return (
                <li key={j.key} className="usage-job">
                  <div className="usage-row">
                    <strong>{name}</strong>
                    <span className="usage-tag" data-state={j.status}>
                      {jobStatus(j, now)}
                    </span>
                  </div>
                  {title && <p>{title}</p>}
                  <JobDetails job={j} />
                  {j.status === 'failed' && j.feature === 'organize' && (
                    <p className="text-muted">
                      Retry job checks for a saved result first. A new request may incur a charge.
                    </p>
                  )}
                  {j.status === 'failed' && <FailedJobActions jobKey={j.key} update={update} />}
                </li>
              )
            })}
          </ul>
          {!demo && ready.length > 0 && (
            <AsyncButton
              disabled={!ready.some((j) => readyAt(j) <= now)}
              onAction={async () => {
                await api('worker')
                await sync()
                await load()
              }}
            >
              Process next job
            </AsyncButton>
          )}
        </>
      )}
    </section>
  )
}

type Cost = { feature: string; model: string; spent: number }
function Activity({ data: d }: { data: Usage }) {
  const date = day(),
    first = demo ? day(Date.now() - 27 * 86400000) : date.slice(0, 8) + '01'
  const [from, start] = useState(first),
    [to, end] = useState(date),
    [feature, pick] = useState(''),
    [model, choose] = useState('')
  const { ledger, features, models } = useMemo(() => {
    const modelNames = new Map(d.prices.map((p: Usage['prices'][number]) => [p.version, p.model]))
    const features = new Set<string>()
    const models = new Set<string>()
    const ledger = d.rows.map((row: Row) => {
      const model = modelNames.get(row.version) || row.version
      features.add(row.feature)
      models.add(model)
      return { row, date: day(Date.parse(row.at)), model }
    })
    return { ledger, features: [...features], models: [...models] }
  }, [d.prices, d.rows])
  const { t, daily, groups, organized } = useMemo(() => {
    const rows: Row[] = []
    const daily = new Map<string, number>()
    const groups = new Map<string, Cost>()
    let organized = 0
    for (const entry of ledger) {
      const { row, date } = entry
      if (
        date < from ||
        date > to ||
        (feature && row.feature !== feature) ||
        (model && entry.model !== model)
      )
        continue
      rows.push(row)
      const spent = Number(row.spent)
      daily.set(date, (daily.get(date) ?? 0) + spent)
      if (!spent) continue
      const key = row.feature + '/' + entry.model
      const group = groups.get(key)
      if (group) group.spent += spent
      else groups.set(key, { feature: row.feature, model: entry.model, spent })
      if (row.feature === 'organize') organized += spent
    }
    return { t: totals(rows), daily, groups, organized }
  }, [ledger, from, to, feature, model])
  const valid = from && to && from <= to
  const peak = Math.max(1, ...daily.values())
  return (
    <section className="stack" aria-label="AI activity">
      <h3>AI activity</h3>
      <div className="grid grid-cols-2 gap-2">
        <label>
          From
          <input
            type="date"
            value={from}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => start(e.target.value)}
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={to}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => end(e.target.value)}
          />
        </label>
        <Select
          aria-label="Feature"
          value={feature}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => pick(e.target.value)}
        >
          <option value="">All features</option>
          {features.map((f: string) => (
            <option value={f} key={f}>
              {label(f)}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Model"
          value={model}
          options={models}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => choose(e.target.value)}
        >
          <option value="">All models</option>
        </Select>
      </div>
      {!valid ? (
        <p role="alert">Choose a valid start and end date.</p>
      ) : !daily.size ? (
        <p className="usage-card text-muted">No AI requests match these filters.</p>
      ) : (
        <>
          <dl className="usage-stats">
            {Object.entries({
              'Estimated cost': money(t.spent),
              Attempts: t.attempts,
              Failures: t.failed,
              Retries: t.retries,
              Blocked: t.blocks,
              'Input tokens': t.input,
              'Cached input': t.cached,
              'Output tokens': t.output,
              'Embedding tokens': t.embedding,
            }).map(([name, value]: [string, string | number]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value.toLocaleString('en-US')}</dd>
              </div>
            ))}
          </dl>
          {t.notes > 0 && (
            <p className="text-muted">Average per organization request · {money(organized / t.notes)}</p>
          )}
          {groups.size > 0 && (
            <details>
              <summary id="cost-title">Cost by feature and model</summary>
              <div className="usage-costs">
                <table aria-labelledby="cost-title">
                  <thead>
                    <tr>
                      <th scope="col">Feature</th>
                      <th scope="col">Model</th>
                      <th scope="col">Cost (USD)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...groups]
                      .sort(([, a]: [string, Cost], [, b]: [string, Cost]) => b.spent - a.spent)
                      .map(([key, group]: [string, Cost]) => (
                        <tr key={key}>
                          <th scope="row">{label(group.feature)}</th>
                          <td>{group.model}</td>
                          <td>{money(group.spent)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
          <details>
            <summary>Daily trend</summary>
            {[...daily]
              .sort(([a]: [string, number], [b]: [string, number]) => b.localeCompare(a))
              .map(([date, amount]: [string, number]) => (
                <div className="usage-row" key={date}>
                  {date}
                  <progress aria-label={date} max={peak} value={amount} />
                  {money(amount)}
                </div>
              ))}
          </details>
        </>
      )}
      <details>
        <summary>Models and prices</summary>
        {Object.entries(d.routes).map(([k, m]: [string, string]) => (
          <div key={k} className="usage-row">
            <strong>{label(k)}</strong>
            <span>{m || 'Not configured'}</span>
          </div>
        ))}
        <p className="text-muted mt-3">USD per million tokens</p>
        {d.prices.map((p: Usage['prices'][number]) => (
          <div className="usage-job" key={p.version}>
            <div className="usage-row">
              <strong>{p.model}</strong>
              <span>{p.verified ? 'Verified' : 'Unverified'}</span>
            </div>
            <p className="text-muted">{p.version}</p>
            <p>
              Input ${p.input / 1000} · Cached ${p.cached / 1000} · Output ${p.output / 1000}
            </p>
          </div>
        ))}
      </details>
    </section>
  )
}
