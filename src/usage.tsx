import { Select } from './ui'
import { useEffect, useState } from 'react'
import { state as s, api, notify, sync } from './store'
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
  jobs: { key: string; status: string; error: string; kind: string }[]
}
export function UsagePanel() {
  const [data, set] = useState<Usage>(),
    [error, report] = useState('Loading usage…')
  function load() {
    void api<Usage>('usage')
      .then(set)
      .catch((e) => report(e.message))
  }
  useEffect(load, [])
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
          {j.kind} · {j.status} {j.error}
          {j.status === 'failed' && (
            <button
              onClick={() =>
                void api('retry', { key: j.key })
                  .then(load)
                  .catch((e) => notify(e.message))
              }
            >
              Retry job
            </button>
          )}
        </div>
      ))}
      {data && (
        <button
          onClick={() =>
            void api('worker')
              .then(async () => {
                await sync()
                load()
              })
              .catch((e) => notify(e.message))
          }
        >
          Process next job
        </button>
      )}
      {data?.server && s.prefs.ai && s.prefs.index && (
        <button
          onClick={async () => {
            const list = s.notes.filter((n) => allowed(s, n)),
              bytes = list.reduce((v, n) => v + new TextEncoder().encode(n.body).length + 600, 0)
            if (
              confirm(
                'Index ' +
                  list.length +
                  ' eligible notes? Estimate ' +
                  money(bytes * 20) +
                  ' at reference rates.',
              )
            )
              try {
                for (const n of list) await api('generate', { ids: [n.id], feature: 'index' })
                load()
              } catch (e) {
                notify((e as Error).message)
              }
          }}
        >
          Index historical notes
        </button>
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
  const price = (x: Row) => d.prices.find((p) => p.version === x.version)?.model || x.version
  const rows = d.rows.filter((x) => {
    const date = day(Date.parse(x.at))
    return (
      date >= from && date <= to && (!feature || x.feature === feature) && (!model || model === price(x))
    )
  })
  const t = totals(rows)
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
        <Select aria-label="Feature" onChange={(e) => pick(e.target.value)}>
          <option value="">All features</option>
          {[...new Set(d.rows.map((x) => x.feature))].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </Select>
        <Select aria-label="Model" onChange={(e) => choose(e.target.value)}>
          <option value="">All models</option>
          {[...new Set(d.rows.map(price))].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </Select>
      </div>
      <p>
        {money(t.spent)} · {t.attempts} attempts · {t.failed} failures · {t.retries} retries · {t.blocks}{' '}
        blocked
        <br />
        {t.input} input ({t.cached} cached) · {t.output} output · {t.embedding} embedding tokens
        <br />
        Average organization cost per note ·{' '}
        {t.notes ? money(totals(rows.filter((x) => x.feature === 'organize')).spent / t.notes) : '—'}
      </p>
      {[...new Set(rows.map((x) => x.feature + ' / ' + price(x)))].map((k) => (
        <p key={k}>
          {k} · {money(totals(rows.filter((x) => x.feature + ' / ' + price(x) === k)).spent)}
        </p>
      ))}
      <details>
        <summary>Daily trend</summary>
        {Array.from(
          { length: Math.max(0, Math.min(366, 1 + (Date.parse(to) - Date.parse(from)) / 86400000)) },
          (_, i) => {
            const date = day(Date.parse(from) + i * 86400000),
              amount = totals(rows.filter((x) => day(Date.parse(x.at)) === date)).spent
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
