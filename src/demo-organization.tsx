import { useEffect, useState } from 'react'
import type { OrganizationReview } from '../shared/core'
import { OrganizationComparison } from './organization-comparison'

const raw =
  '缓存设置：Product descriptions can stay cached for 15 minutes. Prices change often, so refresh them every 60 seconds.'
const review: Pick<OrganizationReview, 'flags' | 'changes'> = {
  flags: ['number'],
  changes: {
    title: 'Product cache expiry',
    body: 'Cache product descriptions for 15 minutes.\n\nRefresh prices every 60 minutes because prices change frequently.',
    folder: 'Engineering',
    tags: ['caching'],
    type: 'Knowledge',
    policy: 'Selective',
  },
}

export default function DemoOrganization() {
  const [result, setResult] = useState<'approve' | 'retry'>()
  useEffect(() => {
    if (location.hash === '#organization') document.getElementById('organization')?.scrollIntoView()
  }, [])
  return !result ? (
    <OrganizationComparison
      n={{ body: raw, policy: 'Selective' }}
      originals={[{ id: 'sample', raw, source: 'Web' }]}
      review={review}
      onDecision={async (decision) => setResult(decision)}
    />
  ) : (
    <section className="organization-review stack">
      <p role="status">
        {result === 'approve'
          ? 'Approved in the demo. The draft kept the changed interval of 60 minutes.'
          : 'Simulated retry complete. The new draft restored the original interval of 60 seconds.'}
      </p>
      <strong>{review.changes.title}</strong>
      <p className="whitespace-pre-wrap">
        {result === 'approve'
          ? review.changes.body
          : review.changes.body.replace('60 minutes', '60 seconds')}
      </p>
      <button className="soft" onClick={() => setResult(undefined)}>
        Reset comparison
      </button>
    </section>
  )
}
