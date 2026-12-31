import { ArrowUpRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import { ComparisonPanel } from './comparison-panel'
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
  return (
    <ComparisonPanel
      heading="Suggested connections"
      itemLabel="suggestion"
      items={items}
      describe={({ other }) => title(other)}
    >
      {({ other, suggestion }) => (
        <SuggestionCard
          key={other.id + ':' + other.v + ':' + n.v}
          n={n}
          other={other}
          suggestion={suggestion}
        />
      )}
    </ComparisonPanel>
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
