import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { active, draft, uid, matches, note } from '../shared/core'
import { state as s, advancedModel, api, send } from './store'
import { title, url } from './ui'
import { Checkbox } from './components/ui/fields'

export default function Ask() {
  const [params] = useSearchParams()
  const [q, set] = useState(''),
    [advanced, toggle] = useState(false),
    [loading, wait] = useState(false)
  const [result, show] = useState<{ answer: string; hits: { id: string; text: string }[] }>()
  return (
    <main className="page stack">
      <h1>Ask Mneme</h1>
      <form
        onSubmit={async (e: React.SubmitEvent<HTMLFormElement>) => {
          e.preventDefault()
          if (loading) return
          wait(true)
          try {
            show(await api('ask', { q, advanced, id: params.get('note') }))
          } catch {
            const hits = []
            for (const n of s.notes) {
              if (!active(n) || !matches(n, q)) continue
              hits.push({ id: n.id, text: n.body.slice(0, 750) })
              if (hits.length === 5) break
            }
            show({ answer: 'Matching passages · no generated claims', hits })
          } finally {
            wait(false)
          }
        }}
      >
        <input
          required
          placeholder="Ask about your notes…"
          value={q}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => set(e.target.value)}
        />
        {s.prefs.ai && s.prefs.ask ? (
          <Checkbox
            label={advancedModel ? `Advanced · ${advancedModel}` : 'Advanced'}
            checked={advanced}
            onChange={toggle}
          />
        ) : (
          <p>AI is off. Search returns matching passages.</p>
        )}
        <button className="primary" aria-busy={loading} disabled={loading}>
          Ask
        </button>
      </form>
      {result && (
        <>
          <p>{result.answer}</p>
          {result.hits.map((x: { id: string; text: string }, i: number) => {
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
