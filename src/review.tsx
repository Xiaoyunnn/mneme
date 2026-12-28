import { useState, useEffect, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Ellipsis, X, FileText, ChevronRight } from 'lucide-react'
import { state as s, send, zone, api } from './store'
import { older, current, day, grades, previews, note, uid, type Card } from '../shared/core'
import { Pin, Modal, url, title } from './ui'
export function Review() {
  const r = s.session,
    c = current(s),
    go = useNavigate(),
    date = day(Date.now(), zone)
  useEffect(() => {
    if (r?.date !== date) send({ op: 'start', id: uid(), extra: false })
  }, [date, r?.date])
  if (!r || r.date !== date) return <main className="page">Preparing review…</main>
  return (
    <main className="review">
      <header>
        <button aria-label="Close" onClick={() => go('/')}>
          <X />
        </button>
        <strong>{r.extra ? 'Extra practice' : 'Daily review'}</strong>
        <Modal
          title="Review options"
          button={
            <button aria-label="Options">
              <Ellipsis />
            </button>
          }
        >
          <Link to="/feed">Recall Feed</Link>
          <Link to="/settings">Settings</Link>
          {c && (
            <button
              onClick={() => {
                send({ op: 'suspend', id: c.id, v: c.v, value: true })
                go('/')
              }}
            >
              Suspend card
            </button>
          )}
        </Modal>
      </header>
      {c ? (
        <>
          <div className="progress">
            {r.queue.map((id, i) => (
              <i className={i <= r.pos ? 'filled' : ''} key={id} />
            ))}
          </div>
          <header className="count">
            Card {r.pos + 1} of {r.queue.length}
            <Pin n={note(s, c.sources[0].id)!} />
          </header>
          <Question key={c.id + r.id} c={c} />
        </>
      ) : (
        <div className="stack">
          <h1>Review complete</h1>
          <Link to="/">Back to Today</Link>
          <Link to="/feed">Recall Feed</Link>
          <button onClick={() => send({ op: 'start', extra: true, id: uid() })}>Extra practice</button>
        </div>
      )}
    </main>
  )
}
let returnTo = ''
function Question({ c }: { c: Card }) {
  const [shown, reveal] = useState(returnTo === c.id + ':' + c.v),
    [text, set] = useState(''),
    [feedback, report] = useState('')
  const lock = useRef(false)
  function grade(rating: number) {
    returnTo = ''
    if (lock.current) return
    lock.current = true
    if (!send({ op: 'grade', rating, session: s.session!.id, v: c.v, id: c.id })) lock.current = false
    window.scrollTo(0, 0)
  }
  return (
    <>
      <section className="question">
        <header>
          <b>{note(s, c.sources[0].id)?.folder}</b>
          <small>{c.type}</small>
        </header>
        <h2>{c.question}</h2>
        <hr />
        {shown ? (
          <>
            <small>Answer</small>
            <p>{c.answer}</p>
            {feedback && <p>{feedback}</p>}
            {c.sources.map((x) => {
              const n = note(s, x.id)!
              return (
                <Link
                  key={n.id}
                  onClick={() => (returnTo = c.id + ':' + c.v)}
                  to={url(n)}
                  state={{ back: '/review' }}
                >
                  <FileText />
                  {c.sources.length > 1 ? '[' + (c.sources.indexOf(x) + 1) + '] ' : ''}
                  {title(n)}
                  <ChevronRight />
                </Link>
              )
            })}
          </>
        ) : (
          <>
            <textarea
              placeholder="Recall in your own words (optional)"
              value={text}
              onChange={(e) => set(e.target.value)}
            />
            <button
              className="primary"
              onClick={() => {
                reveal(true)
                if (text && s.prefs.ai && s.prefs.feedback)
                  void api<string>('feedback', { id: c.id, text })
                    .then(report)
                    .catch(() => report('Feedback unavailable. Compare your answer with the source.'))
              }}
            >
              Show answer
            </button>
          </>
        )}
      </section>
      {shown && (
        <>
          <strong>How well did you remember?</strong>
          <div className="grades">
            {previews(c).map((p, i) => (
              <button key={i} onClick={() => grade(i + 1)}>
                {grades[i]}
                <span>{p.label}</span>
              </button>
            ))}
          </div>
        </>
      )}
      <button className="skip" onClick={() => grade(0)}>
        Skip for now
      </button>
    </>
  )
}
let position = 0
export function Feed() {
  const notes = older(s),
    [i, set] = useState(Math.min(position, notes.length - 1)),
    n = notes[i],
    touch = useRef(0)
  function step(by: number) {
    if (notes.length) set((position = (i + by + notes.length) % notes.length))
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'ArrowUp') step(-1)
      if (e.key === 'ArrowDown') step(1)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  return (
    <main
      className="page"
      onTouchStart={(e) => (touch.current = e.touches[0].clientY)}
      onTouchEnd={(e) => {
        const delta = touch.current - e.changedTouches[0].clientY
        if (Math.abs(delta) > 60) step(Math.sign(delta))
      }}
    >
      <header>
        <h1>Recall Feed</h1>
        <Link to="/review">Review</Link>
      </header>
      {n ? (
        <article className="question">
          <header>
            <b>{n.folder}</b>
            <Pin n={n} />
          </header>
          <h2>{title(n)}</h2>
          <p>{n.body.slice(0, 450)}</p>
          <Link to={url(n)} state={{ back: '/feed' }}>
            Open original
          </Link>
          <header>
            <button onClick={() => step(-1)}>Previous</button>
            {i + 1} / {notes.length}
            <button onClick={() => step(1)}>Next</button>
          </header>
        </article>
      ) : (
        <p>No older notes available.</p>
      )}
    </main>
  )
}
