import { Select } from './components/ui/fields'
import { SettingsAction } from './settings-action'
import { useEffect, useMemo, useRef, useState } from 'react'
import { state as s, api, sync } from './store'
import { day, allowed } from '../shared/core'
import { totals, period, money, type Row } from '../shared/usage'
interface Usage {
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
    error: string
    kind: string
    source?: string
    target?: string
    step?: string
    feature?: string
  }[]
}
export function UsagePanel() {
  const [data, set] = useState<Usage>(),
    [error, report] = useState('Loading usage…')
  const pending = useRef(false)
  function load() {
    if (pending.current) return
    pending.current = true
    void api<Usage>('usage')
      .then(set)
      .catch((e) => report(e.message))
      .finally(() => {
        pending.current = false
      })
  }
  useEffect(load, [])
  async function indexHistorical() {
    const list = s.notes.filter((n) => allowed(s, n))
    const encoder = new TextEncoder()
    const bytes = list.reduce((total, n) => total + encoder.encode(n.body).length + 600, 0)
    const estimate = money(bytes * 20)
    if (!confirm(`Index ${list.length} eligible notes? Estimate ${estimate} at reference rates.`)) return
    for (const n of list) await api('generate', { ids: [n.id], feature: 'index' })
    load()
  }
  return (
    <section className="stack">
      <header>
        <h2>AI usage</h2>
        <button className="soft" onClick={load}>
          Refresh
        </button>
      </header>
      {data ? <Dashboard data={data} /> : error}
      {data?.jobs.map((j) => (
        <div key={j.key}>
          {j.feature || j.step || j.kind} · {j.status} {j.error}{' '}
          {s.notes.find((n) => n.id === (j.source || j.target))?.title}
          {j.status === 'failed' && (
            <SettingsAction onAction={() => api('retry', { key: j.key }).then(load)}>
              Retry job
            </SettingsAction>
          )}
        </div>
      ))}
      {data && (
        <SettingsAction
          onAction={async () => {
            await api('worker')
            await sync()
            load()
          }}
        >
          Process next job
        </SettingsAction>
      )}
      {data?.server && s.prefs.ai && s.prefs.index && (
        <SettingsAction onAction={indexHistorical}>Index historical notes</SettingsAction>
      )}
    </section>
  )
}
export function Dashboard({ data: d }: { data: Usage }) {
  const { date, first, month, today, reset, tomorrow, projection } = period(d.rows)
  const [from, start] = useState(first),
    [to, end] = useState(date),
    [feature, pick] = useState(''),
    [model, choose] = useState('')
  const { ledger, features, models } = useMemo(() => {
    const modelNames = new Map(d.prices.map((p) => [p.version, p.model]))
    const features = new Set<string>()
    const models = new Set<string>()
    const ledger = d.rows.map((row) => {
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
    const groups = new Map<string, number>()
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
      const group = row.feature + ' / ' + entry.model
      daily.set(date, (daily.get(date) ?? 0) + spent)
      groups.set(group, (groups.get(group) ?? 0) + spent)
      if (row.feature === 'organize') organized += spent
    }
    return { t: totals(rows), daily, groups, organized }
  }, [ledger, from, to, feature, model])
  const attempts = Math.min(s.prefs.attempts, d.limits.attempts)
  return (
    <>
      <p>
        Server AI {d.server ? 'available' : 'off'} · Telegram {d.telegram ? 'on' : 'off'} · Mirror{' '}
        {d.mirror ? 'on' : 'off'}
      </p>
      {(
        [
          ['monthly', month, reset],
          ['daily', today, tomorrow],
        ] as const
      ).map(([k, x, when]) => {
        const cap = Math.min(s.prefs[k], d.limits[k]) * 1e9,
          used = x.held + x.spent
        return (
          <div key={k}>
            <strong>
              {k} · {money(x.spent)} settled · {money(x.held)} pending
            </strong>
            <progress className="w-full" aria-label={k} max={cap || 1} value={used} />
            {money(Math.max(0, cap - used))} available of {money(cap)} · resets {when} SGT
            {used >= cap * 0.8 && (
              <p role="alert">{used >= cap ? 'Limit reached' : '80% budget warning'}</p>
            )}
          </div>
        )
      })}
      <p>
        Today · {today.attempts} / {attempts} attempts ·{' '}
        {today.attempts >= attempts * 0.8 ? 'Near attempt limit · ' : ''} projected month-end at current
        pace · {projection === null ? 'insufficient data' : money(projection)}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <input aria-label="From" type="date" value={from} onChange={(e) => start(e.target.value)} />
        <input aria-label="To" type="date" value={to} onChange={(e) => end(e.target.value)} />
        <Select aria-label="Feature" options={features} onChange={(e) => pick(e.target.value)}>
          <option value="">All features</option>
        </Select>
        <Select aria-label="Model" options={models} onChange={(e) => choose(e.target.value)}>
          <option value="">All models</option>
        </Select>
      </div>
      <p>
        {money(t.spent)} · {t.attempts} attempts · {t.failed} failures · {t.retries} retries · {t.blocks}{' '}
        blocked
        <br />
        {t.input} input ({t.cached} cached) · {t.output} output · {t.embedding} embedding tokens
        <br />
        Average organization cost per note · {t.notes ? money(organized / t.notes) : '—'}
      </p>
      {[...groups].map(([group, spent]) => (
        <p key={group}>
          {group} · {money(spent)}
        </p>
      ))}
      <details>
        <summary>Daily trend</summary>
        {Array.from(
          { length: Math.max(0, Math.min(366, 1 + (Date.parse(to) - Date.parse(from)) / 86400000)) },
          (_, i) => {
            const date = day(Date.parse(from) + i * 86400000),
              amount = daily.get(date) ?? 0
            return (
              <p key={date}>
                {date} <progress aria-label={date} max={t.spent || 1} value={amount} /> {money(amount)}
              </p>
            )
          },
        )}
      </details>
      <details>
        <summary>Routes & prices</summary>
        {Object.entries(d.routes).map(([k, m]) => (
          <p key={k}>
            {k} · {m}
          </p>
        ))}
        {d.prices.map((p) => (
          <p key={p.version}>
            {p.model} · {p.version} · {p.verified ? 'verified' : 'disabled'} · input / cached / output
            USD per million · {p.input / 1000} / {p.cached / 1000} / {p.output / 1000}
          </p>
        ))}
      </details>
    </>
  )
}
