import { ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react'
import { useMemo, useRef, useState, type TouchEvent } from 'react'
import { Link } from 'react-router-dom'
import { active, normalize, type Note, type State } from '../shared/core'
import { useCollectionPath } from './note-actions'
import { send } from './store'
import { Marker, Modal, title, url } from './ui'

type Suggestion = State['suggestions'][number]

function matches(state: State, n: Note) {
  const body = normalize(n.body)
  const dismissed = new Set(state.dismissed)
  const suggestions = new Map<string, Suggestion>()
  for (const suggestion of state.suggestions) {
    const { a, b } = suggestion
    const other = a === n.id ? b : b === n.id ? a : undefined
    if (other && !suggestions.has(other)) suggestions.set(other, suggestion)
  }
  return state.notes.flatMap((other: Note) => {
    if (other === n || !active(other)) return []
    const suggestion = suggestions.get(other.id)
    if (!suggestion && (!n.body || normalize(other.body) !== body)) return []
    if (dismissed.has([other.id, n.id].sort().join())) return []
    return [{ other, suggestion }]
  })
}

export function Suggestions({ n, state }: { n: Note; state: State }) {
  const items = useMemo(() => matches(state, n), [state, n])
  const [position, setPosition] = useState(0)
  const touch = useRef<React.Touch | null>(null)
  if (!items.length) return null

  // Resolving a pair removes it. Stay at the same slot, or step back at the end.
  const index = Math.min(position, items.length - 1)
  const { other, suggestion } = items[index]
  function move(delta: number) {
    setPosition((index + delta + items.length) % items.length)
  }
  function swipe(e: TouchEvent) {
    const start = touch.current
    touch.current = null
    if (!start || e.touches.length || items.length < 2) return
    const end = e.changedTouches[0]
    const dx = end.clientX - start.clientX
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(end.clientY - start.clientY) * 1.5) return
    e.preventDefault()
    move(dx < 0 ? 1 : -1)
  }

  return (
    <section
      className="suggestions"
      aria-label="Suggested connections"
      onTouchStart={(e: TouchEvent) => {
        touch.current =
          e.currentTarget.contains(e.target as Node) && e.touches.length === 1 ? e.touches[0] : null
      }}
      onTouchEnd={swipe}
      onTouchCancel={() => {
        touch.current = null
      }}
      onKeyDown={(e: React.KeyboardEvent) => {
        if (!e.currentTarget.contains(e.target as Node)) return
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || items.length < 2) return
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
        e.preventDefault()
        move(e.key === 'ArrowLeft' ? -1 : 1)
      }}
    >
      <header>
        <h2>Suggested connections</h2>
        {items.length > 1 && (
          <div className="suggestion-pager">
            <button aria-label="Previous suggestion" onClick={() => move(-1)}>
              <ChevronLeft />
            </button>
            <span aria-live="polite" aria-atomic="true">
              {index + 1} of {items.length}
              <span className="sr-only"> · {title(other)}</span>
            </span>
            <button aria-label="Next suggestion" onClick={() => move(1)}>
              <ChevronRight />
            </button>
          </div>
        )}
      </header>
      <SuggestionCard
        key={other.id + ':' + other.v + ':' + n.v}
        n={n}
        other={other}
        suggestion={suggestion}
      />
    </section>
  )
}

function SuggestionCard({ n, other, suggestion }: { n: Note; other: Note; suggestion?: Suggestion }) {
  const withCollection = useCollectionPath()
  const [merging, setMerging] = useState(false)
  // Quotes follow the stored pair order. The proposed addition is directional.
  const forward = suggestion?.a === n.id
  const proposal = forward ? suggestion.proposal : undefined
  const currentQuote = suggestion?.quotes[forward ? 0 : 1]
  const excerpt = suggestion?.quotes[forward ? 1 : 0] || other.body
  function resolve(action: 'merge' | 'link' | 'separate' | 'dismiss') {
    setMerging(false)
    send({ op: 'relate', id: n.id, v: n.v, target: other.id, tv: other.v, action, proposal })
  }

  return (
    <div className="suggestion-card">
      <Marker folder={other.folder} />
      <h3>
        <Link to={withCollection(url(other))}>
          {title(other)} <ArrowUpRight aria-hidden="true" />
        </Link>
      </h3>
      <p>{suggestion?.reason || 'Exact match'}</p>
      <blockquote>{excerpt}</blockquote>
      {currentQuote && (
        <details>
          <summary>Compare with this note</summary>
          <blockquote>{currentQuote}</blockquote>
        </details>
      )}
      <div className="suggestion-actions">
        <button className="primary" onClick={() => setMerging(true)}>
          Merge
        </button>
        <button className="primary" onClick={() => resolve('link')}>
          Link
        </button>
        <button className="primary" onClick={() => resolve('separate')}>
          Keep Separate
        </button>
        <button className="dismiss" onClick={() => resolve('dismiss')}>
          Dismiss
        </button>
      </div>
      {merging && (
        <Modal title="Merge notes?" open onClose={() => setMerging(false)}>
          <p>
            Add the text below to “{title(n)}” and archive “{title(other)}”.
          </p>
          <pre>{proposal || other.body}</pre>
          <footer>
            <button onClick={() => setMerging(false)}>Cancel</button>
            <button className="primary" onClick={() => resolve('merge')}>
              Confirm merge
            </button>
          </footer>
        </Modal>
      )}
    </div>
  )
}
