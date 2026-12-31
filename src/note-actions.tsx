import { useId, useSyncExternalStore } from 'react'
import { AsyncButton } from './async-button'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { noteRestriction, type Note } from '../shared/core'
import { state as s, send, api, sync, notify, subscribe, aiRestriction, queue, conflicts } from './store'
import { Modal, title, url } from './ui'

// Carry the active collection between Library views without copying transient
// actions such as search, edit or history to the next note.
export function useCollectionPath() {
  const [params] = useSearchParams()
  const folder = params.get('folder')
  return (path: string) =>
    folder ? path + (path.includes('?') ? '&' : '?') + 'folder=' + encodeURIComponent(folder) : path
}

function organizeReason(n: Note) {
  if (!navigator.onLine) return 'Reconnect to organize this note.'
  if (s.organizationReviews?.some(item => item.target === n.id)) return 'Review the existing draft in this note.'
  const restriction = noteRestriction(s, n)
  if (restriction) return restriction
  if (!s.prefs.ai) return 'Turn on “Enable AI” in Settings → Privacy & AI.'
  if (!s.prefs.organize) return 'Turn on “Organize new captures” in Settings → Privacy & AI.'
  // The server queues its saved version, which can still predate a local merge.
  if (conflicts.some(({ action }) => 'id' in action && action.id === n.id))
    return 'Resolve the sync conflict for this note before organizing it.'
  if (queue.some(({ action }) => 'id' in action && action.id === n.id))
    return 'Waiting for this note to sync before organizing it.'
  return aiRestriction
}

function OrganizeAction({ note }: { note: Note }) {
  const description = useId()
  const reason = useSyncExternalStore(subscribe, () => organizeReason(note))
  return (
    <>
      <AsyncButton
        disabled={!!reason}
        aria-describedby={reason ? description : undefined}
        onAction={() => requestAI('organize', [note.id])}
      >
        Organize with AI
      </AsyncButton>
      {reason && <small id={description}>{reason}</small>}
    </>
  )
}

export function NoteActions({ note: n, label }: { note: Note; label: string }) {
  const go = useNavigate()
  const withCollection = useCollectionPath()
  const { id, v } = n
  const loc = useLocation()
  return (
    <Modal
      key={v + loc.search + loc.pathname}
      className="note-actions"
      title={title(n)}
      triggerLabel={label}
    >
      <Link to={withCollection(url(n) + '?edit')} state={{ fromApp: true }}>
        Edit note
      </Link>
      <OrganizeAction note={n} />
      <Link to={withCollection(url(n) + '?history')}>Version history</Link>
      <Link to={withCollection(url(n) + '?source')}>Original captures</Link>
      <Link to={withCollection(url(n) + '?cards')}>Review cards</Link>
      <button
        onClick={() => {
          const status = n.status === 'active' ? 'archived' : 'active'
          if (send({ op: 'status', id, v, status })) go(withCollection('/library'))
        }}
      >
        {n.status === 'active' ? 'Archive' : 'Restore'}
      </button>
      <button
        className="delete-note"
        onClick={() => {
          if (
            !confirm(
              'Permanently delete “' +
                title(n) +
                '” and its history, links and review cards? This cannot be undone.',
            )
          )
            return
          if (send({ op: 'delete', id, v })) go(withCollection('/library'), { replace: true })
        }}
      >
        Delete permanently
      </button>
    </Modal>
  )
}
export async function requestAI(feature: string, ids: string[], advanced: boolean = false) {
  try {
    await api('generate', { feature, ids, advanced })
    await sync()
    notify('Request saved. Check jobs in Settings.')
  } catch (e) {
    notify((e as Error).message)
  }
}
