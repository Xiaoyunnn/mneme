import { AsyncButton } from './async-button'
import {
  Fragment,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  memo,
  useDeferredValue,
  createContext,
  useContext,
} from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import Markdown, { type Components } from 'react-markdown'
import gfm from 'remark-gfm'
import {
  Plus,
  Search,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Folder,
  ChevronRight,
  Sparkles,
  Send,
  Pencil,
  Link2,
  Layers,
  CircleHelp,
  ArrowLeft,
  X,
} from 'lucide-react'
import { state as s, owner, send, api, notify, download, upload, zone } from './store'
import { NoteActions, requestAI, useCollectionPath } from './note-actions'
import { Checkbox, CommaListField, FileField, Select } from './components/ui/fields'
import { CollectionButton, CollectionField } from './collections'
import {
  Modal,
  Pin,
  NoteSummary,
  attachmentAccept,
  collections,
  title,
  url,
  noteTimeFormatter,
} from './ui'
import {
  type Capture,
  type CardSource,
  type Extract,
  day,
  inCollection,
  uid,
  kinds,
  types,
  note,
  active,
  allowed,
  draft,
  draftSchema,
  hasNoteContent,
  searchText,
  normalize,
  related,
  resolve,
  type Card,
  type State,
  type Note,
  type Draft,
  type Asset,
  type StoredAsset,
} from '../shared/core'

function AssetView({ a }: { a: StoredAsset }) {
  const [src, set] = useState('')
  const [text, setText] = useState<string>()
  useEffect(() => {
    let active = true,
      value = ''
    void download(a)
      .then(async (b: Blob) => {
        if (a.mime === 'text/plain') {
          const value = await b.text()
          if (active) setText(value)
        }
        if (active) set((value = URL.createObjectURL(b)))
      })
      .catch(() => {
        if (active) set('')
      })
    return () => {
      active = false
      URL.revokeObjectURL(value)
    }
  }, [a.id, a.mime])
  if (src && text !== undefined)
    return (
      <>
        <details>
          <summary>Read extracted text</summary>
          <pre>{text}</pre>
        </details>
        <a href={src} download={a.name}>
          Download extracted text
        </a>
      </>
    )
  return src ? (
    <a href={src} download={a.name}>
      {a.mime.startsWith('image') ? <img src={src} alt={a.name} /> : a.name}
    </a>
  ) : (
    <span>{a.name} · file unavailable</span>
  )
}
const NoteFiles = createContext<Asset[]>([])
const markdownComponents: Components = {
  a: function NoteLink({ href, children }: React.ComponentProps<'a'>) {
    const withCollection = useCollectionPath()
    if (href?.startsWith('/wiki/')) {
      let m
      try {
        m = resolve(s, decodeURIComponent(href.slice(6)))
      } catch {
        /* malformed link */
      }
      return m ? <Link to={withCollection(url(m))}>{children}</Link> : <span>{children} (?)</span>
    }
    return /^https?:\/\//.test(href || '') ? (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    ) : (
      <>{children}</>
    )
  },
  img: function NoteImage({ src, alt }: React.ComponentProps<'img'>) {
    const files = useContext(NoteFiles)
    const a = files.find(
      (x: Asset) =>
        typeof src === 'string' && encodeURI(x.name.split('/').pop()!) === src.split('/').pop(),
    )
    return a ? <AssetView key={a.id} a={a} /> : <span>{alt || 'Image blocked'}</span>
  },
  blockquote: ({ children }: React.ComponentProps<'blockquote'>) => (
    <blockquote>
      <strong>
        <CircleHelp /> Open question
      </strong>
      {children}
    </blockquote>
  ),
  table: ({ children }: React.ComponentProps<'table'>) => (
    <div className="table">
      <table>{children}</table>
    </div>
  ),
}

function Content({ n }: { n: Note }) {
  const body = n.body
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
    .replace(/(!?)\[\[([^\]]+)]]/g, (_: string, bang: string, name: string) =>
      bang
        ? '![](' + encodeURIComponent(name.split('|')[0]) + ')'
        : '[' + (name.split('|')[1] || name) + '](/wiki/' + encodeURIComponent(name) + ')',
    )
  return (
    <div className="prose">
      <NoteFiles.Provider value={n.files}>
        <Markdown remarkPlugins={[gfm]} components={markdownComponents}>
          {body}
        </Markdown>
      </NoteFiles.Provider>
      {n.files
        .filter((x: Asset) => !n.body.includes(x.name.split('/').pop()!))
        .map((a: Asset) => (
          <AssetView key={a.id} a={a} />
        ))}
    </div>
  )
}
const noteSelects = [
  ['type', 'Type', kinds],
  ['policy', 'Review policy', draftSchema.shape.policy.options],
] as const

function Editor({ n, folder = 'Inbox' }: { n?: Note; folder?: string }) {
  const go = useNavigate()
  const withCollection = useCollectionPath()
  const loc = useLocation()
  const key = 'mneme:' + owner + ':editor:' + (n?.id ?? 'new:' + folder)
  // Keep an unfinished draft in this tab, including the version the user started from.
  const [edit, setEdit] = useState<{ id: string; v: number; data: Draft }>(() => {
    const stored = sessionStorage.getItem(key)
    if (stored) return JSON.parse(stored)
    return {
      id: n?.id ?? uid(),
      v: n?.v ?? 0,
      data: n ? draftSchema.parse(n) : draft('', folder),
    }
  })
  const [changed, markChanged] = useState(() => !!sessionStorage.getItem(key))
  const [busy, setBusy] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const { id, v, data } = edit
  const conflict = n && n.v !== v
  const canSave = !busy && (changed || files.length > 0) && ((n && !conflict) || hasNoteContent(data))
  function change(p: Partial<Draft>) {
    const next = { ...edit, data: { ...data, ...p } }
    setEdit(next)
    markChanged(true)
    sessionStorage.setItem(key, JSON.stringify(next))
  }
  function close() {
    sessionStorage.removeItem(key)
    if (loc.state?.fromApp) go(-1)
    else go(withCollection(n ? url(n) : '/library'), { replace: true })
  }
  async function save() {
    if (!canSave) return
    setBusy(true)
    try {
      const assets = [...data.files]
      for (const file of files) assets.push(await upload(file))
      const target = conflict ? uid() : id
      if (send({ op: 'save', id: target, v: conflict ? 0 : v, data: { ...data, files: assets } })) {
        sessionStorage.removeItem(key)
        go(withCollection('/library/' + target), { replace: true })
      }
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="note-editor"
      onSubmit={(e: React.SubmitEvent<HTMLFormElement>) => {
        e.preventDefault()
        void save()
      }}
    >
      <fieldset className="stack" disabled={busy}>
        <header>
          <h2>{n ? 'Edit note' : 'New note'}</h2>
          {changed && <span>Draft in this tab</span>}
          <button type="button" aria-label="Close" title="Close without saving" onClick={close}>
            <X />
          </button>
        </header>
        <label>
          Title
          <input
            required={!n}
            value={data.title}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => change({ title: e.target.value })}
          />
        </label>
        <label>
          Body (Markdown)
          <textarea
            required={!n}
            rows={12}
            value={data.body}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => change({ body: e.target.value })}
          />
        </label>
        <CollectionField value={data.folder} onChange={(folder: string) => change({ folder })} />
        {noteSelects.map(([field, label, options]: (typeof noteSelects)[number]) => (
          <label key={field}>
            {label}
            <Select
              value={data[field]}
              options={options}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => change({ [field]: e.target.value })}
            />
          </label>
        ))}
        <CommaListField
          label="Tags"
          values={data.tags}
          onChange={(tags: string[]) => change({ tags })}
        />
        <CommaListField
          label="Aliases"
          values={data.aliases}
          onChange={(aliases: string[]) => change({ aliases })}
        />
        <Checkbox
          label="Allow AI and resurfacing"
          checked={data.allow}
          onChange={(allow: boolean) => change({ allow })}
        />
        <FileField label="Add attachment" multiple accept={attachmentAccept} onFiles={setFiles} />
        {conflict && (
          <p role="alert">
            This note changed elsewhere. Keep both versions or close to discard your draft.
          </p>
        )}
        <footer>
          {!n && !hasNoteContent(data) && <span>Enter a title and body to save.</span>}
          <button
            data-slot="button"
            className="primary disabled:pointer-events-none disabled:opacity-60"
            type="submit"
            aria-busy={busy}
            disabled={!canSave}
          >
            {conflict ? 'Keep both' : 'Save'}
          </button>
        </footer>
      </fieldset>
    </form>
  )
}
function CardForm({ n, c, close }: { n: Note; c?: Card; close: () => void }) {
  const [ids, set] = useState(() => c?.sources.map((x: CardSource) => x.id) || [n.id])
  const [advanced, toggle] = useState(false)
  return (
    <form
      className="stack"
      onSubmit={(e: React.SubmitEvent<HTMLFormElement>) => {
        e.preventDefault()
        const f = new FormData(e.currentTarget)
        if (
          send({
            op: 'card',
            id: c?.id || uid(),
            v: c?.v || 0,
            data: {
              question: String(f.get('question')),
              answer: String(f.get('answer')),
              type: f.get('type') as Card['type'],
              sources: ids.map((id: string) => ({ id, v: note(s, id)!.v, quote: String(f.get(id)) })),
            },
          })
        )
          close()
      }}
    >
      <Select
        aria-label="Add source"
        value=""
        onChange={(e: React.ChangeEvent<HTMLSelectElement>) => set([...ids, e.target.value])}
      >
        <option disabled value="">
          Add source…
        </option>
        {s.notes
          .filter((x: Note) => allowed(s, x) && !ids.includes(x.id))
          .map((m: Note) => (
            <option key={m.id} value={m.id}>
              {title(m)}
            </option>
          ))}
      </Select>
      {ids.map((id: string) => (
        <label key={id}>
          {note(s, id)?.title} · supporting passage{' '}
          <textarea
            required
            name={id}
            defaultValue={
              c?.stale
                ? note(s, id)?.body
                : c?.sources.find((x: CardSource) => x.id === id)?.quote || note(s, id)?.body
            }
          />
          {id !== n.id && (
            <button type="button" onClick={() => set(ids.filter((x: string) => x !== id))}>
              Remove
            </button>
          )}
        </label>
      ))}
      <Select
        aria-label="Question type"
        name="type"
        defaultValue={c?.type || 'Recall'}
        options={types}
      />
      <input name="question" placeholder="Question" required defaultValue={c?.question} />
      <textarea name="answer" placeholder="Expected answer" required defaultValue={c?.answer} />
      <button className="primary">Save card</button>
      {s.prefs.ai && s.prefs.cards && (
        <>
          <Checkbox
            label="Advanced transfer · Sol (estimate $0.03)"
            checked={advanced}
            onChange={toggle}
          />
          <AsyncButton
            onAction={async () => {
              await requestAI('cards', ids, advanced)
              close()
            }}
          >
            Generate with AI
          </AsyncButton>
        </>
      )}
      {c && (
        <button
          type="button"
          onClick={() => {
            send({ op: 'suspend', id: c.id, v: c.v, value: !c.suspended })
            close()
          }}
        >
          {c.suspended ? 'Resume' : 'Suspend'}
        </button>
      )}
    </form>
  )
}
function versionLines(x?: Draft) {
  return x ? [x.title, x.folder, x.type, x.tags.join(', '), ...x.body.split('\n')] : []
}

function Evidence({ n }: { n: Note }) {
  const go = useNavigate()
  const withCollection = useCollectionPath()
  const [params] = useSearchParams()
  const mode = ['history', 'source', 'cards', 'create'].find((k: string) => params.has(k))
  const [card, set] = useState<Card>()
  const cards = s.cards.filter((c: Card) => c.sources.some((x: CardSource) => x.id === n.id))
  const close = () => {
    set(undefined)
    go(withCollection(url(n)))
  }
  return (
    <>
      <footer className="cardbar">
        <Link to={withCollection('?cards')}>
          <Layers />
          {cards.length} review cards
        </Link>
        <Link className="primary" to={withCollection('?create')}>
          <Plus />
          Create a card
        </Link>
      </footer>
      <Modal
        open={!!mode}
        title={
          mode === 'source'
            ? 'Original captures'
            : mode === 'history'
              ? 'Version history'
              : 'Review cards'
        }
        onClose={close}
      >
        {mode === 'source' &&
          s.captures
            .filter((x: Capture) => n.captures.includes(x.id))
            .map((x: Capture) => (
              <section key={x.id}>
                <strong>
                  {x.source} · {new Date(x.at).toLocaleString()} · {x.language}
                </strong>
                <pre>{x.raw}</pre>
                {x.files.map((a: Asset) => (
                  <AssetView key={a.id} a={a} />
                ))}
                {s.extracts
                  ?.filter((item: Extract) => item.capture === x.id)
                  .map((item: Extract) => (
                    <section key={item.file.id}>
                      <h3>Extracted source</h3>
                      <p>{[item.title, item.author, item.published].filter(Boolean).join(' · ')}</p>
                      {item.url && <p>{item.url}</p>}
                      <AssetView a={item.file} />
                    </section>
                  ))}
              </section>
            ))}
        {mode === 'history' &&
          [...n.history, n]
            .reverse()
            .map((v: Note['history'][number], i: number, all: Note['history']) => {
              const before = versionLines(all[i + 1])
              const after = versionLines(v)
              const oldLines = new Set(before)
              const newLines = new Set(after)
              return (
                <section key={v.v}>
                  <strong>
                    v{v.v} · {v.author} · {new Date(v.at).toLocaleString()}
                  </strong>
                  <p>
                    {v.captures
                      .map((id: string) => s.captures.find((x: Capture) => x.id === id)?.source)
                      .join(', ')}
                  </p>
                  <pre>
                    {before.filter((x: string) => !newLines.has(x)).map((x: string) => '- ' + x + '\n')}
                    {after.filter((x: string) => !oldLines.has(x)).map((x: string) => '+ ' + x + '\n')}
                  </pre>
                  {!!i && (
                    <button
                      onClick={() => {
                        send({ op: 'save', id: n.id, v: n.v, data: v })
                        close()
                      }}
                    >
                      Restore v{v.v}
                    </button>
                  )}
                </section>
              )
            })}
        {mode === 'cards' && !card && (
          <>
            {cards.map((c: Card) => (
              <button key={c.id} onClick={() => set(c)}>
                {c.stale ? 'Needs revision · ' : c.suspended ? 'Suspended · ' : ''}
                {c.question}
              </button>
            ))}
            <Link to={withCollection('?create')}>Create a card</Link>
          </>
        )}
        {(mode === 'create' || card) && <CardForm n={n} c={card} close={close} />}
      </Modal>
    </>
  )
}

function ArticleDates({ created, at }: Note) {
  const changed = created !== at
  const sameDay = changed && day(created, zone) === day(at, zone)
  const format = new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeZone: zone,
    timeStyle: sameDay ? 'medium' : undefined,
  })
  return (
    <>
      <time dateTime={new Date(created).toISOString()}>
        {changed && 'Created '}
        {format.format(created)}
      </time>
      {changed && <time dateTime={new Date(at).toISOString()}>Updated {format.format(at)}</time>}
    </>
  )
}

const Reader = memo(function Reader({ n, state }: { n: Note; state: State }) {
  const withCollection = useCollectionPath()
  const loc = useLocation(),
    [params] = useSearchParams()
  const back = loc.state?.back
  const editing = params.has('edit')
  const raw = editing ? undefined : state.captures.find((x: Capture) => x.id === n.captures[0])
  const links = editing ? [] : related(state, n)
  return (
    <section className="reader" key={n.id}>
      <header>
        <Link className={back ? '' : 'mobile'} aria-label="Back" to={back || withCollection('/library')}>
          <ArrowLeft />
          {back && 'Back'}
        </Link>
        <div className="breadcrumb" role="navigation" aria-label="Breadcrumb">
          <Folder aria-hidden="true" />
          <Link to={'/library?folder=' + encodeURIComponent(n.folder)} title={n.folder}>
            {n.folder}
          </Link>
          <ChevronRight aria-hidden="true" />
          <span aria-current="page" title={title(n)}>
            {title(n)}
          </span>
        </div>
        <Pin n={n} />
        <NoteActions note={n} label="More" />
        <Link className="soft" to={'/ask?note=' + n.id}>
          <Sparkles />
          Ask Mneme
        </Link>
      </header>
      <article>
        {editing ? (
          <Editor n={n} />
        ) : (
          <>
            <h1>{title(n)}</h1>
            <div className="metadata">
              <Link to={withCollection('?source')}>
                <Send />
                {raw?.source || 'Sources'}
              </Link>
              <ArticleDates {...n} />
              <span>{Math.ceil(n.body.length / 350) || 1} min read</span>
              <Link to={withCollection('?edit')} state={{ fromApp: true }} aria-label="Edit">
                <Pencil />
              </Link>
            </div>
            {n.tags.length > 0 && (
              <div className="note-tags">
                {n.tags.map((t: string) => (
                  <Link className="note-tag" key={t} to={'/library?tag=' + encodeURIComponent(t)}>
                    <b>#{t}</b>
                  </Link>
                ))}
              </div>
            )}
            <Content n={n} />
            {links.length > 0 && (
              <details open>
                <summary className="related-toggle">
                  Related notes
                  <ChevronRight aria-hidden="true" />
                </summary>
                {links.map((m: Note) => (
                  <Link key={m.id} to={withCollection(url(m))}>
                    <Link2 />
                    {title(m)}
                  </Link>
                ))}
              </details>
            )}
            <Evidence n={n} />
            <Suggestions n={n} state={state} />
          </>
        )}
      </article>
    </section>
  )
})

function Suggestions({ n, state }: { n: Note; state: State }) {
  const withCollection = useCollectionPath()
  const body = normalize(n.body)
  const dismissed = new Set(state.dismissed)
  const suggestions = new Map<string, State['suggestions'][number]>()
  for (const suggestion of state.suggestions) {
    const { a, b } = suggestion
    const other = a === n.id ? b : b === n.id ? a : undefined
    if (other && !suggestions.has(other)) suggestions.set(other, suggestion)
  }
  return state.notes.map((m: Note) => {
    if (m === n || !active(m)) return null
    const p = suggestions.get(m.id)
    if (!p && (!n.body || normalize(m.body) !== body)) return null
    if (dismissed.has([m.id, n.id].sort().join())) return null
    return (
      <section key={m.id}>
        <h2>{p?.reason || 'Exact match'}</h2>
        <Link to={withCollection(url(m))}>{title(m)}</Link>
        <pre>{p?.quotes.join('\n') || m.body}</pre>
        <pre>+ {p?.a === n.id ? p.proposal : m.body}</pre>
        {(['merge', 'link', 'separate', 'dismiss'] as const).map(
          (action: 'merge' | 'link' | 'dismiss' | 'separate') => (
            <button
              key={action}
              onClick={() =>
                send({
                  op: 'relate',
                  id: n.id,
                  v: n.v,
                  target: m.id,
                  tv: m.v,
                  action,
                  proposal: p?.a === n.id ? p.proposal : undefined,
                })
              }
            >
              {action === 'separate' ? 'Keep separate' : action}
            </button>
          ),
        )}
      </section>
    )
  })
}

let scroll = 0,
  query = '',
  filter = 'All notes'
function WikiIndex({ notes }: { notes: Note[] }) {
  const [open, setOpen] = useState(false)
  const articles = useMemo(
    () =>
      open
        ? notes
            .filter((n: Note) => active(n) && inCollection(n.folder, 'Wiki'))
            .sort(
              (a: Note, b: Note) => a.folder.localeCompare(b.folder) || title(a).localeCompare(title(b)),
            )
        : [],
    [notes, open],
  )
  return (
    <>
      <button className="wiki-index" onClick={() => setOpen(true)}>
        Wiki index
      </button>
      <Modal title="Wiki index" open={open} onClose={() => setOpen(false)}>
        {articles.map((n: Note, i: number) => (
          <Fragment key={n.id}>
            {articles[i - 1]?.folder !== n.folder && <h3>{n.folder}</h3>}
            <Link to={url(n) + '?folder=' + encodeURIComponent(n.folder)} onClick={() => setOpen(false)}>
              {title(n)}
            </Link>
          </Fragment>
        ))}
        {!articles.length && <p>No active Wiki articles.</p>}
      </Modal>
    </>
  )
}

export default function Library() {
  const withCollection = useCollectionPath()
  const { id } = useParams(),
    go = useNavigate(),
    location = useLocation(),
    [params] = useSearchParams()
  const [q, set] = useState(query),
    [category, pick] = useState(filter),
    [reverse, toggle] = useState(false),
    ref = useRef<HTMLDivElement>(null)
  const folder = params.get('folder'),
    tag = params.get('tag')
  const search = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    // Repeated searches reuse the same input, even when navigating to the same URL.
    if (params.has('search') || params.has('folder')) pick((filter = 'All notes'))
    if (!params.has('search')) return
    search.current?.focus()
    search.current?.select()
  }, [location.key, params])
  const [results, rank] = useState<{ query: string; ids: Set<string> }>()
  useEffect(() => {
    if (!q) return
    let current = true
    const timer = setTimeout(() => {
      void api<string[]>('search', { q })
        .then((ids: string[]) => {
          if (current) rank({ query: q, ids: new Set(ids) })
        })
        .catch(() => {}) // Local matches still work offline.
    }, 500)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [q])
  const deferred = useDeferredValue(q)
  const hits = results?.query === deferred ? results.ids : undefined
  const notes = s.notes
  const folders = useMemo(() => collections({ includeInbox: true }), [notes, s.prefs.folders])
  const list = useMemo(() => {
    const term = normalize(deferred)
    const filtered = notes.filter((n: Note) => {
      if (folder && folder !== n.folder) return false
      if (tag && !n.tags.includes(tag)) return false
      const visible =
        category === 'Archived'
          ? n.status === 'archived'
          : active(n) &&
            (category === 'All notes' || category === n.type || (category === 'Bookmarks' && n.pin))
      return visible && (!term || hits?.has(n.id) || normalize(searchText(n)).includes(term))
    })
    filtered.sort((a: Note, b: Note) => b.at - a.at)
    return reverse ? filtered.reverse() : filtered
  }, [notes, deferred, hits, folder, tag, category, reverse])
  const n = id ? note(s, id) : list[0]
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = scroll
  }, [id, folder, go])
  return (
    <main className={'library ' + (id ? 'selected' : '')}>
      <section className="list">
        <header>
          <h1>Library</h1>
          <CollectionButton browse />
          <button
            className="primary"
            aria-label="New note"
            disabled={id === 'new'}
            onClick={() => go(withCollection('/library/new'), { state: { fromApp: true } })}
          >
            <Plus />
          </button>
        </header>
        <label className="search">
          <Search />
          <input
            ref={search}
            aria-label="Search notes"
            placeholder="Search notes"
            value={q}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => set((query = e.target.value))}
          />
        </label>
        <header>
          <label>
            {folder || tag || category}
            <ChevronDown />
            <select
              aria-label="Filter"
              value={folder ? 'folder:' + folder : category}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                const next = e.target.value
                if (next.startsWith('folder:')) {
                  go('/library?folder=' + encodeURIComponent(next.slice(7)))
                } else {
                  pick((filter = next))
                  go('/library')
                }
              }}
            >
              {['All notes', 'Bookmarks', 'Archived'].map((k: string) => (
                <option key={k}>{k}</option>
              ))}
              <optgroup label="Collections">
                {folders.map((f: string) => (
                  <option key={f} value={'folder:' + f}>
                    {f}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Note types">
                {kinds.map((type: Note['type']) => (
                  <option key={type}>{type}</option>
                ))}
              </optgroup>
            </select>
          </label>
          {folder && inCollection(folder, 'Wiki') && <WikiIndex notes={notes} />}
          <button
            aria-label="Reverse order"
            aria-pressed={reverse}
            title={reverse ? 'Last modified · oldest first' : 'Last modified · newest first'}
            onClick={() => toggle(!reverse)}
          >
            {reverse ? <ArrowUp /> : <ArrowDown />}
          </button>
        </header>
        <div
          ref={ref}
          onScroll={(e: React.UIEvent<HTMLDivElement, UIEvent>) => (scroll = e.currentTarget.scrollTop)}
        >
          <NoteRows list={list} selected={n} today={day(Date.now(), zone)} timeZone={zone} />
        </div>
      </section>
      {id === 'new' ? (
        <section className="reader">
          <article>
            <Editor key={folder} folder={folder || 'Inbox'} />
          </article>
        </section>
      ) : n ? (
        <Reader key={n.id} n={n} state={s} />
      ) : (
        <p className="desk page">Select a note or create one.</p>
      )}
    </main>
  )
}

const NoteRows = memo(function NoteRows({
  list,
  selected,
  today,
  timeZone,
}: {
  list: Note[]
  selected?: Note
  today: string
  timeZone: string
}) {
  const withCollection = useCollectionPath()
  const when = useMemo(() => noteTimeFormatter(today, timeZone), [today, timeZone])
  return (
    <>
      {list.map((m: Note) => (
        <Link to={withCollection(url(m))} key={m.id} aria-current={selected === m ? 'page' : undefined}>
          <NoteSummary note={m} time={when(m.at)} preview />
        </Link>
      ))}
      {!list.length && <p className="text-center">No matching notes.</p>}
    </>
  )
})
