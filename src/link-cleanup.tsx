import { useState } from 'react'
import { active } from '../shared/core'
import { linkEdits, linkIndex, type LinkEdit } from '../shared/links'
import { demo, notify, send, state, status, sync } from './store'
import { Modal, title } from './ui'
import { AsyncButton } from './async-button'

type Preview = { id: string; v: number; title: string; edits: LinkEdit[] }

export function LinkCleanup() {
  const [preview, setPreview] = useState<Preview[]>()
  const [selected, setSelected] = useState(new Set<LinkEdit>())
  const [error, setError] = useState('')

  async function scan() {
    // The trusted-device cache only includes a subset of notes.
    if (!demo && !(await sync()))
      throw Error('Finish syncing your library before scanning for broken links.')
    const lookup = linkIndex(state)
    const results: Preview[] = []
    const initial = new Set<LinkEdit>()
    for (const n of state.notes.filter(active)) {
      const edits = linkEdits(n.body, lookup, undefined, true)
      if (!edits.length) continue
      results.push({ id: n.id, v: n.v, title: title(n), edits })
      for (const edit of edits) if (!edit.review) initial.add(edit)
    }
    setError('')
    setSelected(initial)
    setPreview(results)
  }

  function close() {
    setPreview(undefined)
    setSelected(new Set())
  }

  function apply() {
    if (!preview || !selected.size) return
    const notes = preview.flatMap(({ id, v, edits }: Preview) => {
      const chosen = edits.filter((edit: LinkEdit) => selected.has(edit))
      return chosen.length ? [{ id, v, edits: chosen }] : []
    })
    if (!demo && new Blob([JSON.stringify(notes)]).size > 4_290_000) {
      setError('This selection is too large to sync. Choose fewer changes.')
      return
    }
    if ((!demo && status !== 'All changes synced') || !send({ op: 'cleanup', notes })) {
      setError('Your library changed. Close this preview, sync and scan again.')
      return
    }
    close()
    notify(demo ? 'Link cleanup applied in this demo.' : 'Link cleanup queued for sync.')
  }

  return (
    <>
      <AsyncButton onAction={scan}>Clean up broken links</AsyncButton>
      <Modal title="Clean up broken links" open={!!preview} onClose={close} className="link-cleanup">
        {preview?.length ? (
          <>
            <p>
              Review the proposed changes to {preview.length} active{' '}
              {preview.length === 1 ? 'note' : 'notes'}. Unmatched paths may refer to sources you never
              imported. Select those manually.
            </p>
            {preview.map((item: Preview) => (
              <section key={item.id} className="stack">
                <h3>{item.title}</h3>
                {item.edits.map((edit: LinkEdit) => (
                  <label key={edit.line}>
                    <input
                      type="checkbox"
                      checked={selected.has(edit)}
                      onChange={() => {
                        setError('')
                        const next = new Set(selected)
                        if (!next.delete(edit)) next.add(edit)
                        setSelected(next)
                      }}
                    />
                    <span>
                      <small>
                        Line {edit.line + 1} · {edit.review ? 'Check source path' : 'Broken link'}
                      </small>
                      <del>{edit.before}</del>
                      <span>{edit.after || 'Remove line'}</span>
                    </span>
                  </label>
                ))}
              </section>
            ))}
            {error && <p role="alert">{error}</p>}
            <footer>
              <button type="button" onClick={close}>
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                disabled={!selected.size || !!error}
                onClick={apply}
              >
                Apply selected ({selected.size})
              </button>
            </footer>
          </>
        ) : (
          <p>No broken links found in active notes.</p>
        )}
      </Modal>
    </>
  )
}
