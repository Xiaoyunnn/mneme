import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { Capture, Note, OrganizationReview } from '../shared/core'
import { AsyncButton } from './async-button'
import { ComparisonPanel } from './comparison-panel'
import { Marker } from './ui'
import { api, notify, state as s, sync } from './store'

const reviewFlags = {
  number: 'A number or unit may have changed.',
  code: 'A code block may have changed.',
  title: 'The AI left the title blank. The current title is retained.',
  body: 'Some text was missing or unusable. Check the proposed text below.',
  metadata: 'Some generated details exceeded storage limits. The current values were kept for those fields.',
  size: 'The organized body exceeded the note size limit. Only metadata changes are proposed.',
}

export function OrganizationComparison({
  heading = 'Organization drafts awaiting review',
  n,
  originals,
  review,
  sourceLink,
  onDecision,
}: {
  heading?: string
  n: Pick<Note, 'body' | 'policy'>
  originals: Pick<Capture, 'id' | 'raw' | 'source'>[]
  review: Pick<OrganizationReview, 'flags' | 'changes'>
  sourceLink?: string
  onDecision: (decision: 'approve' | 'retry') => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const proposed = review.changes
  const draft = { label: 'AI organization', body: proposed.body }
  const sources = originals.map((capture, i) => ({
    label: originals.length === 1 ? 'Original capture' : 'Original capture ' + (i + 1),
    body: capture.raw || capture.source,
  }))
  if (originals.length !== 1 || originals[0].raw !== n.body)
    sources.push({ label: 'Current note', body: n.body })

  async function decide(decision: 'approve' | 'retry') {
    setBusy(true)
    try {
      await onDecision(decision)
    } finally {
      setBusy(false)
    }
  }
  return (
    <ComparisonPanel
      heading={heading}
      itemLabel="version"
      items={[draft, ...sources]}
      describe={(item) => item.label}
    >
      {(item) => (
        <div className="suggestion-card organization-card">
          <Marker folder={proposed.folder} />
          <h3>{proposed.title}</h3>
          <p>{review.flags.map((flag) => reviewFlags[flag]).join(' ')} Your note is unchanged.</p>
          <div key={item.label}>
            <strong>{item.label}</strong>
            <blockquote>{item.body}</blockquote>
            {item === draft && (
              <p className="text-muted text-sm mt-2">
                {[proposed.type, ...proposed.tags.map((tag) => '#' + tag)].join(' · ')}
                {proposed.policy !== n.policy && ' · Review policy · ' + proposed.policy}
              </p>
            )}
            <details>
              <summary>
                {item !== draft
                  ? 'Compare with AI organization'
                  : sources.length > 1
                    ? 'Compare with sources'
                    : 'Compare with ' + sources[0].label.toLowerCase()}
              </summary>
              {(item === draft ? sources : [draft]).map((other) => (
                <div key={other.label}>
                  {item === draft && sources.length > 1 && <strong>{other.label}</strong>}
                  <blockquote>{other.body}</blockquote>
                </div>
              ))}
              {sourceLink && <Link to={sourceLink}>View sources and attachments</Link>}
            </details>
          </div>
          <div className="suggestion-actions">
            <AsyncButton className="primary" disabled={busy} onAction={() => decide('approve')}>
              Approve organization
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

export function NoteOrganization({
  heading,
  n,
  review,
  sourceLink,
  onReviewed,
}: {
  heading?: string
  n: Note
  review: OrganizationReview
  sourceLink: string
  onReviewed?: () => Promise<void>
}) {
  async function decide(decision: 'approve' | 'retry') {
    if (
      decision === 'retry' &&
      !confirm('Discard this draft and request a new one? A retry may incur AI charges.')
    )
      return
    await api('reviewOrganization', { id: review.id, decision })
    if (!(await sync())) {
      notify('Decision saved. Sync to see the latest note.')
      return
    }
    await onReviewed?.()
    notify(decision === 'approve' ? 'Organization approved.' : 'Organization retry queued.')
  }
  return (
    <OrganizationComparison
      heading={heading}
      n={n}
      originals={s.captures.filter((c) => n.captures.includes(c.id))}
      review={review}
      sourceLink={sourceLink}
      onDecision={decide}
    />
  )
}
