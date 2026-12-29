import { AsyncButton } from './async-button'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { allowed, type Note } from '../shared/core'
import { state as s, send, api, sync, notify } from './store'
import { Modal, title, url } from './ui'

// Carry the active collection between Library views without copying transient
// actions such as search, edit or history to the next note.
export function useCollectionPath() {
  const [params] = useSearchParams()
  const folder = params.get('folder')
  return (path: string) =>
    folder ? path + (path.includes('?') ? '&' : '?') + 'folder=' + encodeURIComponent(folder) : path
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
      <Link to={withCollection(url(n) + '?history')}>Version history</Link>
      <Link to={withCollection(url(n) + '?source')}>Original captures</Link>
      <Link to={withCollection(url(n) + '?cards')}>Review cards</Link>
      {(['active', 'archived', 'trash'] as const)
        .filter((t) => n.status !== t)
        .map((status) => (
          <button
            key={status}
            onClick={() => {
              send({ op: 'status', id, v, status })
              go(withCollection('/library'))
            }}
          >
            {status === 'active' ? 'Restore' : status === 'trash' ? 'Move to trash' : 'Archive'}
          </button>
        ))}
      {n.status === 'trash' && (
        <button
          onClick={() => {
            if (confirm('Permanently delete this note and associated cards?')) {
              send({ op: 'delete', id, v })
              go(withCollection('/library'))
            }
          }}
        >
          Delete permanently
        </button>
      )}
      {s.prefs.ai && allowed(s, n) && (
        <AsyncButton onAction={() => requestAI('organize', [id])}>Organize with AI</AsyncButton>
      )}
    </Modal>
  )
}
export async function requestAI(feature: string, ids: string[], advanced = false) {
  try {
    await api('generate', { feature, ids, advanced })
    await sync()
    notify('Request saved. Check jobs in Settings.')
  } catch (e) {
    notify((e as Error).message)
  }
}
