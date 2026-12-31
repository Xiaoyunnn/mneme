import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Ellipsis, FolderCog, Plus, Trash2 } from 'lucide-react'
import { matchPath, useLocation, useNavigate } from 'react-router-dom'
import { collectionDeletion, collectionProblem, inCollection, normalize } from '../shared/core'
import { send, state as s } from './store'
import { collections, Marker, Modal } from './ui'

export function CollectionField({
  value,
  onChange,
}: {
  value: string
  onChange: (name: string) => void
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const original = useRef(value)
  const [query, setQuery] = useState<string | null>(null)
  const [active, setActive] = useState(-1)
  const open = query !== null
  const text = query?.trim() ?? ''
  const filter = normalize(text)
  const matches = open
    ? collections({ includeInbox: true }).filter((name: string) => normalize(name).includes(filter))
    : []
  const exact = matches.find((name: string) => normalize(name) === filter)
  const options = text && !exact ? [...matches, text] : matches
  const selection = exact || value.trim() || 'Inbox'

  function show() {
    original.current = value
    setQuery('')
    setActive(-1)
    input.current?.select()
  }
  function choose(name: string) {
    if (value !== name) onChange(name)
    original.current = name
    setQuery(null)
  }

  // Keep the choices inside the scrolling reader and above the on-screen keyboard.
  useLayoutEffect(() => {
    const field = input.current
    const menu = list.current
    if (!open || !field || !menu) return
    const reader = field.closest('.reader')
    const viewport = window.visualViewport
    const position = () => {
      const bounds = field.getBoundingClientRect()
      const top = viewport?.offsetTop ?? 0
      const bottom = Math.min(
        top + (viewport?.height ?? innerHeight),
        reader?.getBoundingClientRect().bottom ?? innerHeight,
      )
      const above = bounds.top - top
      const below = bottom - bounds.bottom
      const flip = below < 244 && above > below
      menu.classList.toggle('above', flip)
      menu.style.maxHeight = Math.max(56, Math.min(232, (flip ? above : below) - 12)) + 'px'
    }
    position()
    reader?.addEventListener('scroll', position, { passive: true })
    window.addEventListener('resize', position)
    viewport?.addEventListener('resize', position)
    viewport?.addEventListener('scroll', position, { passive: true })
    return () => {
      reader?.removeEventListener('scroll', position)
      window.removeEventListener('resize', position)
      viewport?.removeEventListener('resize', position)
      viewport?.removeEventListener('scroll', position)
    }
  }, [open])
  useLayoutEffect(() => {
    if (active >= 0) list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active])

  return (
    <div className="collection-field">
      <label htmlFor={id}>Collection</label>
      <div className="collection-picker">
        <input
          ref={input}
          id={id}
          role="combobox"
          placeholder="Choose or enter a collection"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? id + '-list' : undefined}
          aria-activedescendant={open && options[active] ? id + '-' + active : undefined}
          maxLength={300}
          value={value}
          onFocus={show}
          onClick={() => {
            if (!open) show()
          }}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            setQuery(e.target.value)
            setActive(-1)
            onChange(e.target.value)
          }}
          onBlur={() => {
            if (open) choose(selection)
          }}
          onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              if (!open) return show()
              if (e.key === 'ArrowDown') setActive((active + 1) % options.length)
              else setActive(active <= 0 ? options.length - 1 : active - 1)
            } else if (open && e.key === 'Enter') {
              e.preventDefault()
              choose(options[active] || selection)
            } else if (open && e.key === 'Escape') {
              e.preventDefault()
              choose(original.current)
            }
          }}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label="Show collections"
          aria-expanded={open}
          onMouseDown={(e: React.MouseEvent<HTMLButtonElement>) => e.preventDefault()}
          onClick={() => {
            if (open) choose(selection)
            else if (document.activeElement === input.current) show()
            else input.current?.focus()
          }}
        >
          <ChevronDown aria-hidden="true" />
        </button>
        {open && (
          <ul
            ref={list}
            id={id + '-list'}
            role="listbox"
            tabIndex={-1}
            aria-label="Collections"
            onMouseDown={(e: React.MouseEvent<HTMLUListElement>) => e.preventDefault()}
          >
            {options.map((name: string, i: number) => (
              <li
                key={name}
                id={id + '-' + i}
                role="option"
                aria-selected={i < matches.length && name === value}
                className={i === active ? 'highlighted' : undefined}
                onClick={() => choose(name)}
              >
                {i === matches.length ? (
                  <>
                    <Plus aria-hidden="true" />
                    Create “{name}”
                  </>
                ) : (
                  <>
                    <Marker folder={name} />
                    {name === value && <Check aria-hidden="true" />}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

export function CollectionButton({ folder, browse = false }: { folder?: string; browse?: boolean }) {
  const [open, setOpen] = useState(false)
  const label = browse ? 'Manage collections' : folder ? 'Manage ' + folder : 'Add collection'
  return (
    <>
      <button aria-label={label} title={label} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {browse ? <FolderCog /> : folder ? <Ellipsis /> : <Plus />}
      </button>
      {open && (
        <CollectionDialog initial={browse ? undefined : (folder ?? null)} close={() => setOpen(false)} />
      )}
    </>
  )
}

function CollectionDialog({ initial, close }: { initial?: string | null; close: () => void }) {
  const go = useNavigate()
  const loc = useLocation()
  const [from, setFrom] = useState(initial)
  const [name, setName] = useState(initial ?? '')
  const [deleting, confirmDelete] = useState(false)
  function choose(folder: string | null) {
    setFrom(folder)
    setName(folder ?? '')
  }
  if (from === undefined)
    return (
      <Modal open title="Manage collections" onClose={close}>
        <button onClick={() => choose(null)}>
          <Plus /> New collection
        </button>
        {collections()
          .filter((f: string) => f !== 'Inbox')
          .map((f: string) => (
            <button key={f} onClick={() => choose(f)}>
              <Marker folder={f} />
            </button>
          ))}
      </Modal>
    )

  const to = deleting ? null : name.trim()
  const problem = collectionProblem(s, from, to)
  const deletion = deleting && from ? collectionDeletion(s, from) : null
  const count = deletion ? Object.keys(deletion.versions).length : 0
  const nested = from && collections().some((f: string) => f !== from && inCollection(f, from))
  const title = deleting ? 'Delete collection?' : from ? 'Edit collection' : 'New collection'
  return (
    <Modal open title={title} onClose={close}>
      <form
        className="collection-form"
        onSubmit={(e: React.SubmitEvent<HTMLFormElement>) => {
          e.preventDefault()
          if (problem || to === from) return
          send(deletion ?? { op: 'collection', from, to }, () => {
            const params = new URLSearchParams(loc.search)
            const current = params.get('folder')
            const selected = matchPath('/library/:id', loc.pathname)?.params.id
            if (
              deletion &&
              ((current && inCollection(current, deletion.from)) ||
                (selected && selected in deletion.versions))
            ) {
              go('/library', { replace: true })
            } else if (from && to && current && inCollection(current, from)) {
              params.set('folder', to + current.slice(from.length))
              go({ pathname: loc.pathname, search: params.toString() }, { replace: true })
            }
            close()
          })
        }}
      >
        {deleting ? (
          <p>
            Permanently delete <strong>{from}</strong>
            {nested && ' and its subcollections'}?{' '}
            {count > 0 && (
              <>
                This will delete {count} {count === 1 ? 'note' : 'notes'}, including their version
                history, links and review cards.{' '}
              </>
            )}
            This cannot be undone.
          </p>
        ) : (
          <label>
            Collection name
            <input
              required
              maxLength={300}
              placeholder="Name"
              value={name}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
              onFocus={(e: React.FocusEvent<HTMLInputElement>) => e.target.select()}
            />
          </label>
        )}
        {problem && (deleting || name.length > 0) && <p role="alert">{problem}</p>}
        <footer>
          {from && !deleting ? (
            <button type="button" className="danger" onClick={() => confirmDelete(true)}>
              <Trash2 /> Delete collection
            </button>
          ) : (
            <button type="button" onClick={deleting ? () => confirmDelete(false) : close}>
              Cancel
            </button>
          )}
          <button
            type="submit"
            className={deleting ? 'primary danger' : 'primary'}
            disabled={!!problem || from === to}
          >
            {deleting ? 'Delete collection' : from ? 'Rename' : 'Create'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
