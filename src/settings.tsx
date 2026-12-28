import { UsagePanel } from './usage'
import { Portable } from './portable'
import { useState, useEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  state as s,
  api,
  notify,
  send,
  logout,
  trust,
  trusted,
  sync,
  conflicts,
  resolveConflict,
  status,
} from './store'
import { title, url } from './ui'
import { active, draft, uid, matches, note, type Settings as Prefs } from '../shared/core'
export function Ask() {
  const [params] = useSearchParams()
  const [q, set] = useState(''),
    [advanced, toggle] = useState(false),
    [loading, wait] = useState(false)
  const [result, show] = useState<{ answer: string; hits: { id: string; text: string }[] }>()
  return (
    <main className="page stack">
      <h1>Ask Mneme</h1>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          wait(true)
          const local = {
            answer: 'Matching passages · no generated claims',
            hits: s.notes
              .filter((n) => active(n) && matches(n, q))
              .slice(0, 5)
              .map((n) => ({ id: n.id, text: n.body.slice(0, 750) })),
          }
          try {
            show(await api('ask', { q, advanced, id: params.get('note') }))
          } catch {
            show(local)
          } finally {
            wait(false)
          }
        }}
      >
        <input
          required
          placeholder="Ask about your notes…"
          value={q}
          onChange={(e) => set(e.target.value)}
        />
        {s.prefs.ai && s.prefs.ask ? (
          <label>
            <input type="checkbox" checked={advanced} onChange={(e) => toggle(e.target.checked)} />{' '}
            Advanced · Sol (estimated $0.03)
          </label>
        ) : (
          <p>AI is off. Search returns matching passages.</p>
        )}
        <button className="primary" disabled={loading}>
          {loading ? 'Searching…' : 'Ask'}
        </button>
      </form>
      {result && (
        <>
          <p>{result.answer}</p>
          {result.hits.map((x, i) => {
            const n = note(s, x.id)
            return (
              n && (
                <section key={i}>
                  <Link to={url(n)}>
                    [{i + 1}] {title(n)}
                  </Link>
                  {x.text}
                </section>
              )
            )
          })}
          <button
            onClick={() =>
              send({ op: 'save', id: uid(), v: 0, data: { ...draft(q), type: 'Open question' } })
            }
          >
            Save open question
          </button>
        </>
      )}
    </main>
  )
}
export function Settings() {
  const p = s.prefs
  useEffect(() => {
    if (location.hash === '#import') document.getElementById('import')?.scrollIntoView()
  }, [])
  function change(data: Partial<Prefs>) {
    send({ op: 'prefs', data: { ...p, ...data } })
  }
  return (
    <main className="page stack settings">
      <h1>Settings</h1>
      <button className="soft" onClick={() => void sync()}>
        {status} · Sync now
      </button>
      {conflicts.map((x) => (
        <div className="stack" key={x.key}>
          <pre>{JSON.stringify(x.action, null, 2)}</pre>
          {x.action.op === 'save' && (
            <button
              onClick={() => {
                if (x.action.op === 'save' && send({ ...x.action, id: uid(), v: 0 }))
                  resolveConflict(x.key)
              }}
            >
              Keep as copy
            </button>
          )}
          <button onClick={() => resolveConflict(x.key)}>Keep server version</button>
        </div>
      ))}
      <label>
        <input
          type="checkbox"
          checked={trusted}
          onChange={(e) => void trust(e.target.checked).catch((e) => notify(e.message))}
        />{' '}
        Trusted device · offline notes and review
      </label>
      <h2>Review & Telegram</h2>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(150px,1fr)] gap-2">
        <label>
          Daily cards
          <input type="number" defaultValue={p.limit} onBlur={(e) => change({ limit: +e.target.value })} />
        </label>
        <label>
          Delivery time
          <input type="time" defaultValue={p.time} onBlur={(e) => change({ time: e.target.value })} />
        </label>
      </div>
      <label>
        Question language (blank follows note)
        <input type="text" defaultValue={p.language} onBlur={(e) => change({ language: e.target.value })} />
      </label>
      {(['telegram', 'delivery'] as const).map((k) => (
        <label key={k}>
          <input type="checkbox" checked={p[k]} onChange={() => change({ [k]: !p[k] })} />
          {k === 'telegram' ? 'Telegram access' : 'Daily delivery'}
        </label>
      ))}
      <Link to="/feed">Recall Feed</Link>
      <button
        onClick={() =>
          void api('delivery')
            .then(() => notify('Delivery queued'))
            .catch((e) => notify(e.message))
        }
      >
        Test delivery
      </button>
      <h2>Privacy & AI</h2>
      <label>
        Excluded collections
        <input
          defaultValue={p.blocked.join(', ')}
          onBlur={(e) =>
            change({
              blocked: e.target.value
                .split(',')
                .map((x) => x.trim())
                .filter(Boolean),
            })
          }
        />
      </label>
      {(['ai', 'organize', 'wiki', 'index', 'ask', 'cards', 'feedback'] as const).map((k, i) => (
        <label key={k}>
          <input type="checkbox" checked={p[k]} onChange={() => change({ [k]: !p[k] })} />
          {
            [
              'Enable AI',
              'Organize new captures',
              'Automatic Wiki updates',
              'Semantic indexing',
              'Ask',
              'Generate cards',
              'Answer feedback',
            ][i]
          }
        </label>
      ))}
      {(['monthly', 'daily', 'attempts'] as const).map((k, i) => (
        <label key={k}>
          {['Monthly USD', 'Daily USD', 'Daily attempts'][i]}
          <input
            type="number"
            step="0.01"
            defaultValue={p[k]}
            onBlur={(e) => change({ [k]: +e.target.value })}
          />
        </label>
      ))}
      <UsagePanel />
      <Portable />
      <button className="danger" onClick={logout}>
        Sign out
      </button>
    </main>
  )
}
