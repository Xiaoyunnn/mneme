import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowUpRight, BookmarkPlus, Check, Sparkles } from 'lucide-react'
import { active, draft, uid, matches, note } from '../shared/core'
import { state as s, advancedModel, api, send } from './store'
import { title, url } from './ui'
import { Checkbox } from './components/ui/fields'

type Answer = { answer: string; hits: { id: string; text: string }[] }

function Results({ question, answer, hits }: Answer & { question: string }) {
  const [saved, setSaved] = useState(false)
  // Retain the original passage numbers even if a source is no longer available.
  const sources = hits.flatMap(({ id, text }, index) => {
    const n = note(s, id)
    return n && active(n) ? [{ n, text, number: index + 1 }] : []
  })
  const status = /^(Matching passages ·|Insufficient evidence\.)/.test(answer)
  return (
    <>
      <article className="ask-answer" aria-live="polite">
        {!status && (
          <header>
            <Sparkles aria-hidden="true" /> Answer
          </header>
        )}
        <p>
          {answer.split(/(\[\d+\]|\*\*[^*\n]+\*\*|\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b)/g).map((part, i) => {
            if (i % 2 === 0) return part
            if (!part.startsWith('['))
              return <strong key={i}>{part.startsWith('**') ? part.slice(2, -2) : part}</strong>
            const number = Number(part.slice(1, -1))
            return sources.some((source) => source.number === number) ? (
              <a key={i} href={'#source-' + number} aria-label={'Source ' + number}>
                {number}
              </a>
            ) : (
              part
            )
          })}
        </p>
      </article>
      {sources.length > 0 && (
        <section className="ask-sources" aria-labelledby="ask-sources">
          <h2 id="ask-sources">
            Sources <span>{sources.length}</span>
          </h2>
          <ol>
            {sources.map(({ n, text, number }) => (
              <li key={number}>
                <Link id={'source-' + number} to={url(n)}>
                  <span>{number}</span>
                  {title(n)}
                  <ArrowUpRight aria-hidden="true" />
                </Link>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </section>
      )}
      <button
        className="ask-save"
        disabled={saved}
        onClick={() =>
          send({ op: 'save', id: uid(), v: 0, data: { ...draft(question), type: 'Open question' } }, () =>
            setSaved(true),
          )
        }
      >
        {saved ? <Check aria-hidden="true" /> : <BookmarkPlus aria-hidden="true" />}
        {saved ? 'Saved as open question' : 'Save as open question'}
      </button>
    </>
  )
}

export default function Ask() {
  const [params] = useSearchParams()
  const [q, set] = useState(''),
    [advanced, toggle] = useState(false),
    [loading, wait] = useState(false)
  const [result, show] = useState<Answer>()
  return (
    <main className="page ask" data-unsaved={!!q}>
      <h1>Ask Mneme</h1>
      <form
        className="stack"
        onSubmit={async (e: React.SubmitEvent<HTMLFormElement>) => {
          e.preventDefault()
          if (loading || !q.trim()) return
          wait(true)
          show(undefined)
          try {
            show(await api<Answer>('ask', { q, advanced, id: params.get('note') }))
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
          readOnly={loading}
          aria-label="Ask about your notes"
          placeholder="Ask about your notes…"
          value={q}
          onChange={(e) => {
            set(e.target.value)
            show(undefined)
          }}
        />
        <div className="ask-controls">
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
        </div>
      </form>
      {result && <Results question={q} {...result} />}
    </main>
  )
}
