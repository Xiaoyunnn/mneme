import { X } from 'lucide-react'
import { Checkbox, Select } from './components/ui/fields'
import { AsyncButton } from './async-button'
import { Loading } from './components/ui/loading'
import { useEffect, useMemo, useRef, useState } from 'react'
import { state as s, api, sync, demo, zone } from './store'
import { type Note, day, allowed, classificationCandidates } from '../shared/core'
import { totals, period, money, type Row } from '../shared/usage'
export interface Usage {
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
  limits: { monthly: number; daily: number; attempts: number }
  jobs: {
    key: string
    status: string
    error?: string | null
    tries?: number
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
export function UsagePanel() {
  const [data, set] = useState<Usage>(),
    [refreshed, setRefreshed] = useState<Date>(),
    [error, report] = useState('')
  const loading = !data && !error
  const pending = useRef(false)
  async function load() {
    if (pending.current) return
    pending.current = true
    const request =
      import.meta.env.DEV && demo
        ? import('./demo-usage').then((m: typeof import('./demo-usage')) => m.sampleUsage())
        : api<Usage>('usage')
    await request
      .then((result: Usage) => {
        set(result)
        setRefreshed(new Date())
        report('')
      })
      .catch((e: unknown) => report(e instanceof Error ? e.message : 'Usage unavailable.'))
      .finally(() => {
        pending.current = false
      })
  }
  useEffect(() => {
    void load()
  }, [])
  async function retry(key: string) {
    if (demo) {
      await new Promise<void>((resolve: () => void) => setTimeout(resolve, 600))
      set(
        (current: Usage | undefined) =>
          current && {
            ...current,
            jobs: current.jobs.map((job: Usage['jobs'][number]) =>
              job.key === key
                ? { ...job, status: 'ready', error: null, tries: 0, elapsed_ms: null }
                : job,
            ),
          },
      )
      return
    }
    await api('retry', { key })
    await load()
  }
  async function deleteJob(key: string) {
    if (!demo) await api('deleteJob', { key })
    set(
      (current: Usage | undefined) =>
        current && {
          ...current,
          jobs: current.jobs.filter((job: Usage['jobs'][number]) => job.key !== key),
        },
    )
  }
  async function indexHistorical() {
    const list = s.notes.filter((n: Note) => allowed(s, n))
    const encoder = new TextEncoder()
    const bytes = list.reduce((total: number, n: Note) => total + encoder.encode(n.body).length + 600, 0)
    const estimate = money(bytes * 20)
    if (!confirm(`Index ${list.length} eligible notes? Estimate ${estimate} at reference rates.`)) return
    for (const n of list) await api('generate', { ids: [n.id], feature: 'index' })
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
        <p className="usage-demo">Sample data · Job actions are simulated. Refresh resets the demo.</p>
      )}
      {loading && <Loading label="Loading AI usage" />}
      {error && <p role="status">{error}</p>}
      {data && (
        <>
          <Budget data={data} />
          <Jobs jobs={data.jobs} load={load} retry={retry} deleteJob={deleteJob} />
          <Activity data={data} />
          <HistoricalClassification data={data} load={load} />
          {!demo && data.server && s.prefs.ai && s.prefs.index && (
            <AsyncButton onAction={indexHistorical}>Index historical notes</AsyncButton>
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

function Budget({ data: d }: { data: Usage }) {
  const { month, today, reset, tomorrow, projection } = useMemo(() => period(d.rows), [d.rows])
  const attempts = Math.min(s.prefs.attempts, d.limits.attempts)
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
            Attempts today{' '}
            <b>
              {today.attempts} / {attempts}
            </b>
          </span>
          <span>
            Month forecast <b>{projection === null ? '—' : dollars(projection)}</b>
          </span>
        </div>
        {today.attempts >= attempts * 0.8 && (
          <p role="alert">
            {today.attempts >= attempts ? 'Attempt limit reached' : 'Near attempt limit'}
          </p>
        )}
      </div>
      <p className="text-muted">
        Estimates in USD at configured rates. Reserved funds cover pending requests. Limits reset at
        midnight Singapore time.
      </p>
    </>
  )
}

type JobAction = (key: string) => Promise<void>

function FailedJobActions({
  jobKey,
  retry,
  deleteJob,
}: {
  jobKey: string
  retry: JobAction
  deleteJob: JobAction
}) {
  const [busy, setBusy] = useState(false)
  async function run(action: JobAction) {
    setBusy(true)
    try {
      await action(jobKey)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex items-center gap-2">
      <AsyncButton disabled={busy} onAction={() => run(retry)}>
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
            await run(deleteJob)
        }}
      >
        <X aria-hidden="true" />
      </AsyncButton>
    </div>
  )
}

function jobMessage(job: Usage['jobs'][number]) {
  switch (job.error) {
    case 'block daily':
      return 'This request would exceed the daily AI budget.'
    case 'block monthly':
      return 'This request would exceed the monthly AI budget.'
    case 'block attempts':
      return 'The daily AI request limit has been reached.'
    case 'duplicate':
      if (job.feature === 'index')
        return 'This passage was already requested. Retry to check for a saved embedding and resume indexing.'
  }
  return job.error
}

function JobDetails({ job }: { job: Usage['jobs'][number] }) {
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

function Jobs({
  jobs,
  load,
  retry,
  deleteJob,
}: {
  jobs: Usage['jobs']
  load: () => Promise<void>
  retry: JobAction
  deleteJob: JobAction
}) {
  const titles = new Map(s.notes.map((n: Note) => [n.id, n.title]))
  const failed = jobs.filter((j: Usage['jobs'][number]) => j.status === 'failed')
  const active = jobs.filter((j: Usage['jobs'][number]) => j.status !== 'failed')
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
            {[...failed, ...active].map((j: Usage['jobs'][number]) => {
              const title = titles.get(j.source || j.target || '')
              const receipt = j.kind === 'telegram' && j.command === 'saved'
              const name = receipt
                ? j.attachment
                  ? 'Telegram attachment and confirmation'
                  : 'Telegram save confirmation'
                : label(j.feature || j.step || j.kind)
              const status =
                j.status === 'failed'
                  ? 'Failed'
                  : j.status === 'running'
                    ? 'Running'
                    : j.error
                      ? 'Retry pending'
                      : 'Queued'
              return (
                <li key={j.key} className="usage-job">
                  <div className="usage-row">
                    <strong>{name}</strong>
                    <span className="usage-tag" data-state={j.status}>
                      {status}
                    </span>
                  </div>
                  {title && <p>{title}</p>}
                  <JobDetails job={j} />
                  {j.status === 'failed' && (
                    <FailedJobActions jobKey={j.key} retry={retry} deleteJob={deleteJob} />
                  )}
                </li>
              )
            })}
          </ul>
          {!demo && active.some((j: Usage['jobs'][number]) => j.status === 'ready') && (
            <AsyncButton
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
    const groups = new Map<string, { feature: string; model: string; spent: number }>()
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
      const key = row.feature + '/' + entry.model
      daily.set(date, (daily.get(date) ?? 0) + spent)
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
      ) : !groups.size ? (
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
          <strong id="cost-title" className="mt-2">
            Cost by feature and model
          </strong>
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
                  .sort(
                    (
                      [, a]: [string, { feature: string; model: string; spent: number }],
                      [, b]: [string, { feature: string; model: string; spent: number }],
                    ) => b.spent - a.spent,
                  )
                  .map(([key, group]: [string, { feature: string; model: string; spent: number }]) => (
                    <tr key={key}>
                      <th scope="row">{label(group.feature)}</th>
                      <td>{group.model}</td>
                      <td>{money(group.spent)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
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
