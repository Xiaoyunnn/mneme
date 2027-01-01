import { useState, useEffect, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { X, FileText, ChevronRight, Check, RotateCw } from 'lucide-react'
import { state as s, send, zone, api } from './store'
import {
  type CardSource,
  current,
  day,
  eligible,
  evidenceIndex,
  grades,
  previews,
  note,
  uid,
  type Card,
} from '../shared/core'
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
        <Modal className="review-options" title="Review options" triggerLabel="Options">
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
            {r.queue.map((id: string, i: number) => (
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
        <ReviewComplete />
      )}
    </main>
  )
}

function ReviewComplete() {
  const session = s.session!
  const count = session.queue.length
  const learned = s.cards.filter((card) => card.learnedIn === session.id).length
  const reviewed = learned + s.events.filter((event) => event.session === session.id).length
  const index = evidenceIndex(s)
  const canPractice = s.cards.some((card) => eligible(s, card, index))
  return (
    <section className="review-complete" aria-labelledby="completion-title">
      <Check aria-hidden="true" />
      <h1 id="completion-title">Review complete</h1>
      <p>
        {count === 0
          ? 'No cards were due for this session.'
          : reviewed === 0
            ? 'No cards rated this session.'
            : reviewed === count
              ? `You reviewed ${count} ${count === 1 ? 'card' : 'cards'}.`
              : `You reviewed ${reviewed} of ${count} cards.`}
      </p>
      {learned > 0 && <p>Marked {learned} {learned === 1 ? 'card' : 'cards'} as learned.</p>}
      <div className="completion-actions">
        <Link className="primary" to="/">
          Back to Today
        </Link>
        {canPractice && (
          <button className="soft" onClick={() => send({ op: 'start', extra: true, id: uid() })}>
            <RotateCw aria-hidden="true" />
            Extra practice
          </button>
        )}
      </div>
    </section>
  )
}

let returnTo = ''
function Question({ c }: { c: Card }) {
  const [shown, reveal] = useState(returnTo === c.id + ':' + c.v),
    [text, set] = useState(''),
    [feedback, report] = useState(''),
    [confirming, confirmLearned] = useState(false)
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
      <section className="question" data-unsaved={!!text}>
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
            {c.sources.map((x: CardSource, index: number) => {
              const n = note(s, x.id)!
              return (
                <Link
                  key={n.id}
                  onClick={() => (returnTo = c.id + ':' + c.v)}
                  to={url(n)}
                  state={{ back: '/review' }}
                >
                  <FileText />
                  {c.sources.length > 1 ? '[' + (index + 1) + '] ' : ''}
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
              onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => set(e.target.value)}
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
            {previews(c).map((p: ReturnType<typeof previews>[number], i: number) => (
              <button key={i} onClick={() => grade(i + 1)}>
                {grades[i]}
                <span>{p.label}</span>
              </button>
            ))}
          </div>
        </>
      )}
      <div className="review-actions">
        <button className="skip" onClick={() => grade(0)}>
          Skip for now
        </button>
        {shown && <button onClick={() => confirmLearned(true)}>Mark as learned</button>}
      </div>
      <Modal
        className="review-options"
        title="Mark as learned?"
        open={confirming}
        onClose={() => confirmLearned(false)}
      >
        <p>
          This card will leave daily review and extra practice. Your note and review history stay
          saved. You can resume the card from the note’s review cards.
        </p>
        <button
          className="primary"
          onClick={() => {
            if (lock.current) return
            lock.current = true
            returnTo = ''
            if (!send({ op: 'learn', session: s.session!.id, id: c.id, v: c.v })) lock.current = false
            window.scrollTo(0, 0)
          }}
        >
          Mark as learned
        </button>
        <button onClick={() => confirmLearned(false)}>Cancel</button>
      </Modal>
    </>
  )
}
