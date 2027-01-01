import { useState } from 'react'
import { Link } from 'react-router-dom'
import { type CardReview, currentCardReview, note } from '../shared/core'
import { AsyncButton } from './async-button'
import { ComparisonPanel } from './comparison-panel'
import { api, notify, state as s, sync } from './store'
import { title, url } from './ui'

const reasons = {
  support: 'The AI could not confirm that the notes support this answer.',
  number: 'A number in the answer is missing from the quoted evidence.',
  sources: 'The question may not require every selected note.',
  quote: 'The quotes did not match the selected notes. Missing passages use the full source note.',
  size: 'The question or answer exceeds the card size limit. Retry to get a shorter card.',
  incomplete: 'The question or answer is blank. Retry to get a complete card.',
}

export function CardDraft({
  review,
  currentId,
  onReviewed,
}: {
  review: CardReview
  currentId?: string
  onReviewed?: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  if (!currentCardReview(s, review)) return null
  const sources = review.sources.map((source) => {
    const n = note(s, source.id)!
    return { n, text: source.quote || n.body }
  })
  async function decide(decision: 'approve' | 'retry') {
    if (
      decision === 'retry' &&
      !confirm('Discard this card and request a new one? A retry may incur AI charges.')
    )
      return
    setBusy(true)
    try {
      await api('reviewCard', { id: review.id, decision })
      if (!(await sync())) {
        notify('Decision saved. Sync to see the latest cards.')
        return
      }
      await onReviewed?.()
      notify(decision === 'approve' ? 'Card approved.' : 'Card retry queued.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <ComparisonPanel
      heading="Card drafts awaiting review"
      itemLabel="source"
      items={sources}
      describe={(source) => title(source.n)}
    >
      {({ n, text }) => (
        <div className="suggestion-card organization-card">
          <small>{review.type}</small>
          <h3>{review.question || 'Missing question'}</h3>
          <p>{review.flags.map((flag) => reasons[flag]).join(' ')}</p>
          <strong>Proposed answer</strong>
          <blockquote>{review.answer || 'Missing answer'}</blockquote>
          <strong>Source · {n.id === currentId ? title(n) : <Link to={url(n)}>{title(n)}</Link>}</strong>
          <blockquote>{text}</blockquote>
          {text !== n.body && (
            <details key={n.id}>
              <summary>Compare with full note</summary>
              <blockquote>{n.body}</blockquote>
            </details>
          )}
          <div className="suggestion-actions">
            <AsyncButton
              className="primary"
              disabled={busy || review.flags.includes('incomplete') || review.flags.includes('size')}
              onAction={() => decide('approve')}
            >
              Approve card
            </AsyncButton>
            <AsyncButton className="primary danger" disabled={busy} onAction={() => decide('retry')}>
              Disapprove and retry
            </AsyncButton>
          </div>
        </div>
      )}
    </ComparisonPanel>
  )
}
