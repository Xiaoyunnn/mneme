import * as Dialog from '@radix-ui/react-dialog'
import type { ReactNode } from 'react'
import {
  Bookmark,
  BookOpen,
  Footprints,
  Link2,
  CircleHelp,
  NotebookPen,
  CircleCheck,
  Ellipsis,
  X,
  Sun,
  Settings,
  LibraryBig,
  Layers,
  Sparkles,
  Lightbulb,
  Folder,
} from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { state as s, send, zone } from './store'
import { collectionNames, day, fileSchema, type Note } from '../shared/core'

export const attachmentAccept = fileSchema.shape.mime.options.join(',')

export const nav = [
  ['/', 'Today', Sun],
  ['/library', 'Library', LibraryBig],
  ['/review', 'Review', Layers],
  ['/ask', 'Ask', Sparkles],
] as const
const bottomNav = [...nav, ['/settings', 'Settings', Settings]] as const

export function Navigation({ count, bottom = false }: { count: number; bottom?: boolean }) {
  const path = useLocation().pathname
  return (
    <nav>
      {(bottom ? bottomNav : nav).map(([url, label, Icon]: (typeof bottomNav)[number]) => (
        <Link
          key={url}
          to={url}
          aria-current={url === path || (url !== '/' && path.startsWith(url)) ? 'page' : undefined}
        >
          <Icon />
          {label}
          {label === 'Ask' && <span className="desk"> Mneme</span>}
          {label === 'Review' && !!count && <b>{count}</b>}
        </Link>
      ))}
    </nav>
  )
}
type ModalProps = {
  title: string
  className?: string
  children: ReactNode
} & (
  | { triggerLabel: string; open?: never; onClose?: never }
  | { triggerLabel?: never; open: boolean; onClose: () => void }
)

export function Modal({ title, className, triggerLabel, children, open, onClose }: ModalProps) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(visible: boolean) => {
        if (!visible) onClose?.()
      }}
    >
      {triggerLabel && (
        <Dialog.Trigger aria-label={triggerLabel}>
          <Ellipsis />
        </Dialog.Trigger>
      )}
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content
          className={className ? 'modal ' + className : 'modal'}
          aria-describedby={undefined}
        >
          <header>
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close aria-label="Close">
              <X />
            </Dialog.Close>
          </header>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
export function Pin({ n }: { n: Note }) {
  return (
    <button
      aria-label="Bookmark"
      aria-pressed={n.pin}
      onClick={() => send({ op: 'pin', id: n.id, value: !n.pin })}
    >
      <Bookmark fill={n.pin ? 'currentColor' : 'none'} />
    </button>
  )
}

const noteTypeIcons = {
  Knowledge: BookOpen,
  Experience: Footprints,
  Reference: Link2,
  Idea: Lightbulb,
  'Open question': CircleHelp,
  Reflection: NotebookPen,
  Decision: CircleCheck,
}

function NoteTypeBadge({ type, iconOnly = false }: Pick<Note, 'type'> & { iconOnly?: boolean }) {
  const Icon = noteTypeIcons[type]
  return (
    <span className="note-type" data-type={type} title={iconOnly ? type : undefined}>
      <Icon aria-hidden="true" />
      {iconOnly ? <span className="sr-only">{type}</span> : type}
    </span>
  )
}

export function NoteSummary({
  note,
  time,
  preview = false,
}: {
  note: Note
  time: string
  preview?: boolean
}) {
  return (
    <>
      {!preview && <NoteTypeBadge type={note.type} iconOnly />}
      <strong>{title(note)}</strong>
      {preview && <p>{note.aliases[0] || note.body}</p>}
      <span className="note-info">
        {preview ? (
          <>
            <Marker folder={note.folder} />
            <NoteTypeBadge type={note.type} />
          </>
        ) : (
          <span className="marker">{note.folder || 'Inbox'}</span>
        )}
        <time>{time}</time>
      </span>
    </>
  )
}

const collectionOrder = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })
export function collections({ includeInbox = false }: { includeInbox?: boolean } = {}) {
  const names = collectionNames(s)
  if (includeInbox && !names.includes('Inbox')) names.push('Inbox')
  return names.sort(collectionOrder.compare)
}
export function Marker({ folder }: { folder: string }) {
  return (
    <span className="marker">
      <Folder aria-hidden="true" />
      {folder || 'Inbox'}
    </span>
  )
}
// Reuse the locale formatters across every row in the same list.
export function noteTimeFormatter(today: string = day(Date.now(), zone), timeZone: string = zone) {
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone })
  const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' })
  const short = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' })
  return (at: number) => {
    if (date.format(at) === today) return time.format(at)
    if (date.format(at + 86400000) === today) return 'Yesterday'
    return short.format(at)
  }
}
export const url = (n: Note) => '/library/' + n.id
export const title = (n: Note) => n.title || n.body.slice(0, 50) || 'Untitled'
