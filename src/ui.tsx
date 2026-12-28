import * as Dialog from '@radix-ui/react-dialog'
import { useState, type ComponentProps, type ReactNode } from 'react'
import {
  Bookmark,
  ChevronDown,
  X,
  Sun,
  LibraryBig,
  Layers,
  Sparkles,
  ChartCandlestick,
  Database,
  Waves,
  Lightbulb,
  Folder,
} from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { state as s, send, zone } from './store'
import { collectionNames, day, pending, type Note } from '../shared/core'
export function Select(props: ComponentProps<'select'>) {
  return (
    <span className="select-field">
      <select {...props} />
      <ChevronDown aria-hidden="true" />
    </span>
  )
}
export const nav = [
  ['/', 'Today', Sun],
  ['/library', 'Library', LibraryBig],
  ['/review', 'Review', Layers],
  ['/ask', 'Ask', Sparkles],
] as const
export function Navigation() {
  const path = useLocation().pathname,
    count = pending(s, Date.now(), zone).length
  return (
    <nav>
      {nav.map(([url, label, Icon]) => (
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
export function Modal({
  title,
  className,
  button,
  children,
  open,
  onClose,
}: {
  title: string
  className?: string
  button?: ReactNode
  children: ReactNode
  open?: boolean
  onClose?: () => void
}) {
  const [local, set] = useState(false)
  return (
    <Dialog.Root
      open={open ?? local}
      onOpenChange={(v) => {
        set(v)
        if (!v) onClose?.()
      }}
    >
      {button && <Dialog.Trigger asChild>{button}</Dialog.Trigger>}
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className={className ? 'modal ' + className : 'modal'} aria-describedby={undefined}>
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
const collectionOrder = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })
export function collections({ includeInbox = false } = {}) {
  const names = collectionNames(s)
  if (includeInbox && !names.includes('Inbox')) names.push('Inbox')
  return names.sort(collectionOrder.compare)
}
export function Marker({ n, folder }: { n?: Note; folder?: string }) {
  const f = n?.folder || folder || 'Inbox'
  const i = ['Trading', 'Engineering', 'Personal', 'Ideas'].indexOf(f)
  const Icon = n ? [ChartCandlestick, Database, Waves, Lightbulb][i] || Folder : Folder
  return (
    <span className={'marker c' + i}>
      <Icon />
      {f}
    </span>
  )
}
export function when(at: number) {
  const d = new Date(at),
    today = day(Date.now(), zone)
  return day(at, zone) === today
    ? d.toLocaleTimeString('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' })
    : day(at + 86400000, zone) === today
      ? 'Yesterday'
      : d.toLocaleDateString('en-US', { timeZone: zone, month: 'short', day: 'numeric' })
}
export const url = (n: Note) => '/library/' + n.id
export const title = (n: Note) => n.title || n.body.slice(0, 50) || 'Untitled'
