import { useState, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import {
  Plus,
  Search,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Folder,
  ChevronRight,
  Ellipsis,
  Sparkles,
  Send,
  Pencil,
  Link2,
  Layers,
  CircleHelp,
  ArrowLeft,
  X,
} from 'lucide-react'
import { state as s, owner, send, api, notify, download, upload, zone, sync } from './store'
import { Button } from './components/ui/button'
import { CollectionButton, CollectionField } from './collections'
import { Modal, Select, Pin, Marker, collections, title, url, when } from './ui'
import {
  uid,
  kinds,
  types,
  note,
  active,
  allowed,
  draft,
  draftSchema,
  hasNoteContent,
  matches,
  normalize,
  related,
  resolve,
  type Card,
  type Note,
  type Draft,
  type Asset,
} from '../shared/core'

// Carry the active collection between Library views without copying transient
// actions such as search, edit or history to the next note.
function useCollectionPath() {
  const [params] = useSearchParams()
  const folder = params.get('folder')
  return (path: string) =>
    folder ? path + (path.includes('?') ? '&' : '?') + 'folder=' + encodeURIComponent(folder) : path
}

export function Actions({ n, trigger }: { n: Note; trigger: ReactNode }) {
  const go = useNavigate()
  const withCollection = useCollectionPath()
  const { id, v } = n
  const loc = useLocation()
  return (
    <Modal key={v + loc.search + loc.pathname} className="note-actions" title={title(n)} button={trigger}>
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
        <button onClick={() => void ai('organize', [id])}>Organize with AI</button>
      )}
    </Modal>
  )
}
async function ai(feature: string, ids: string[], advanced = false) {
  try {
    await api('generate', { feature, ids, advanced })
    await sync()
    notify('Request saved. Check jobs in Settings.')
  } catch (e) {
    notify((e as Error).message)
  }
}
function AssetView({ a }: { a: Asset }) {
  const [src, set] = useState('')
  useEffect(() => {
    let active = true,
      value = ''
    void download(a)
      .then((b) => {
        if (active) set((value = URL.createObjectURL(b)))
      })
      .catch(() => set(''))
    return () => {
      active = false
      URL.revokeObjectURL(value)
    }
  }, [a.id])
  return src ? (
    <a href={src} download={a.name}>
      {a.mime.startsWith('image') ? <img src={src} alt={a.name} /> : a.name}
    </a>
  ) : (
    <span>{a.name} · file unavailable</span>
  )
}
export function Content({ n }: { n: Note }) {
  const withCollection = useCollectionPath()
  const body = n.body
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
    .replace(/(!?)\[\[([^\]]+)]]/g, (_, bang, name) =>
      bang
        ? '![](' + encodeURIComponent(name.split('|')[0]) + ')'
        : '[' + (name.split('|')[1] || name) + '](/wiki/' + encodeURIComponent(name) + ')',
    )
  return (
    <div className="prose">
      <Markdown
        remarkPlugins={[gfm]}
        components={{
          a: ({ href, children }) => {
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
          img: ({ src, alt }) => {
            const a = n.files.find(
              (x) =>
                typeof src === 'string' && encodeURI(x.name.split('/').pop()!) === src.split('/').pop(),
            )
            return a ? <AssetView a={a} /> : <span>{alt || 'Image blocked'}</span>
          },
          blockquote: ({ children }) => (
            <blockquote>
              <strong>
                <CircleHelp /> Open question
              </strong>
              {children}
            </blockquote>
          ),
          table: ({ children }) => (
            <div className="table">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {body}
      </Markdown>
      {n.files
        .filter((x) => !n.body.includes(x.name.split('/').pop()!))
        .map((a) => (
          <AssetView key={a.id} a={a} />
        ))}
    </div>
  )
}
const split = (v: string) =>
  v
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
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
      onSubmit={(e) => {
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
          <input required={!n} value={data.title} onChange={(e) => change({ title: e.target.value })} />
        </label>
        <label>
          Body (Markdown)
          <textarea
            required={!n}
            rows={12}
            value={data.body}
            onChange={(e) => change({ body: e.target.value })}
          />
        </label>
        <CollectionField value={data.folder} onChange={(folder) => change({ folder })} />
        {(['type', 'policy'] as const).map((k) => (
          <label key={k}>
            {k === 'type' ? 'Type' : 'Review policy'}
            <Select value={data[k]} onChange={(e) => change({ [k]: e.target.value })}>
              {(k === 'type' ? kinds : ['Selective', 'Generate', 'Never']).map((t) => (
                <option key={t}>{t}</option>
              ))}
            </Select>
          </label>
        ))}
        {(['tags', 'aliases'] as const).map((k) => (
          <label key={k}>
            {k === 'tags' ? 'Tags' : 'Aliases'}
            <input
              defaultValue={data[k].join(', ')}
              onChange={(e) => change({ [k]: split(e.target.value) })}
            />
          </label>
        ))}
        <label>
          <input
            type="checkbox"
            checked={data.allow}
            onChange={(e) => change({ allow: e.target.checked })}
          />{' '}
          Allow AI and resurfacing
        </label>
        <label>
          Add attachment
          <input
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,application/pdf"
            onChange={(e) => setFiles(Array.from(e.target.files || []))}
          />
        </label>
        {conflict && (
          <p role="alert">
            This note changed elsewhere. Keep both versions or close to discard your draft.
          </p>
        )}
        <footer>
          {!n && !hasNoteContent(data) && <span>Enter a title and body to save.</span>}
          <Button type="submit" disabled={!canSave}>
            {busy ? 'Saving…' : conflict ? 'Keep both' : 'Save'}
          </Button>
        </footer>
      </fieldset>
    </form>
  )
}
function CardForm({ n, c, close }: { n: Note; c?: Card; close: () => void }) {
  const [ids, set] = useState(c?.sources.map((x) => x.id) || [n.id])
  const [advanced, toggle] = useState(false)
  return (
    <form
      className="stack"
      onSubmit={(e) => {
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
              sources: ids.map((id) => ({ id, v: note(s, id)!.v, quote: String(f.get(id)) })),
            },
          })
        )
          close()
      }}
    >
      <Select aria-label="Add source" value="" onChange={(e) => set([...ids, e.target.value])}>
        <option disabled value="">
          Add source…
        </option>
        {s.notes
          .filter((x) => allowed(s, x) && !ids.includes(x.id))
          .map((m) => (
            <option key={m.id} value={m.id}>
              {title(m)}
            </option>
          ))}
      </Select>
      {ids.map((id) => (
        <label key={id}>
          {note(s, id)?.title} · supporting passage{' '}
          <textarea
            required
            name={id}
            defaultValue={
              c?.stale
                ? note(s, id)?.body
                : c?.sources.find((x) => x.id === id)?.quote || note(s, id)?.body
            }
          />
          {id !== n.id && (
            <button type="button" onClick={() => set(ids.filter((x) => x !== id))}>
              Remove
            </button>
          )}
        </label>
      ))}
      <Select aria-label="Question type" name="type" defaultValue={c?.type || 'Recall'}>
        {types.map((t) => (
          <option key={t}>{t}</option>
        ))}
      </Select>
      <input name="question" placeholder="Question" required defaultValue={c?.question} />
      <textarea name="answer" placeholder="Expected answer" required defaultValue={c?.answer} />
      <button className="primary">Save card</button>
      {s.prefs.ai && s.prefs.cards && (
        <>
          <label>
            <input type="checkbox" checked={advanced} onChange={(e) => toggle(e.target.checked)} />{' '}
            Advanced transfer · Sol (estimate $0.03)
          </label>
          <button
            type="button"
            onClick={() => {
              void ai('cards', ids, advanced)
              close()
            }}
          >
            Generate with AI
          </button>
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
function Evidence({ n }: { n: Note }) {
  const go = useNavigate()
  const withCollection = useCollectionPath()
  const [params] = useSearchParams()
  const mode = ['history', 'source', 'cards', 'create'].find((k) => params.has(k))
  const [card, set] = useState<Card>()
  const cards = s.cards.filter((c) => c.sources.some((x) => x.id === n.id))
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
            .filter((x) => n.captures.includes(x.id))
            .map((x) => (
              <section key={x.id}>
                <strong>
                  {x.source} · {new Date(x.at).toLocaleString()} · {x.language}
                </strong>
                <pre>{x.raw}</pre>
              </section>
            ))}
        {mode === 'history' &&
          [...n.history, n].reverse().map((v, i, all) => {
            const prev = all[i + 1],
              lines = (x?: Draft) =>
                x ? [x.title, x.folder, x.type, x.tags.join(', '), ...x.body.split('\n')] : []
            return (
              <section key={v.v}>
                <strong>
                  v{v.v} · {v.author} · {new Date(v.at).toLocaleString()}
                </strong>
                <p>{v.captures.map((id) => s.captures.find((x) => x.id === id)?.source).join(', ')}</p>
                <pre>
                  {lines(prev)
                    .filter((x) => !lines(v).includes(x))
                    .map((x) => '- ' + x + '\n')}
                  {lines(v)
                    .filter((x) => !lines(prev).includes(x))
                    .map((x) => '+ ' + x + '\n')}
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
            {cards.map((c) => (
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
function Reader({ n }: { n: Note }) {
  const withCollection = useCollectionPath()
  const loc = useLocation(),
    [params] = useSearchParams()
  const back = loc.state?.back
  const raw = s.captures.find((x) => x.id === n.captures[0])
  const links = related(s, n)
  return (
    <section className="reader" key={n.id}>
      <header>
        <Link className={back ? '' : 'mobile'} aria-label="Back" to={back || withCollection('/library')}>
          <ArrowLeft />
          {back && 'Back'}
        </Link>
        <Folder />
        <Link to={'/library?folder=' + encodeURIComponent(n.folder)}>{n.folder}</Link>
        <ChevronRight />
        <span>{n.path.split('/').slice(-2, -1)[0] || n.type}</span>
        <Pin n={n} />
        <Actions
          n={n}
          trigger={
            <button aria-label="More">
              <Ellipsis />
            </button>
          }
        />
        <Link className="soft" to={'/ask?note=' + n.id}>
          <Sparkles />
          Ask Mneme
        </Link>
      </header>
      <article>
        {params.has('edit') ? (
          <Editor n={n} />
        ) : (
          <>
            <h1>{title(n)}</h1>
            <div className="metadata">
              <Link to={withCollection('?source')}>
                <Send />
                {raw?.source}
              </Link>{' '}
              ·{' '}
              <span>
                {new Date(n.created).toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                  timeZone: zone,
                })}
              </span>{' '}
              · <span>{Math.ceil(n.body.length / 350) || 1} min read</span>
              <Link to={withCollection('?edit')} state={{ fromApp: true }} aria-label="Edit">
                <Pencil />
              </Link>
            </div>
            {n.tags.map((t) => (
              <Link className="note-tag" key={t} to={'/library?tag=' + encodeURIComponent(t)}>
                <b>#{t}</b>
              </Link>
            ))}
            <Content n={n} />
            {links.length > 0 && (
              <details open>
                <summary>Related notes</summary>
                {links.map((m) => (
                  <Link key={m.id} to={withCollection(url(m))}>
                    <Link2 />
                    {title(m)}
                  </Link>
                ))}
              </details>
            )}
            <Evidence n={n} />
            {s.notes
              .filter(
                (m) =>
                  m !== n &&
                  active(m) &&
                  !s.dismissed.includes([m.id, n.id].sort().join()) &&
                  ((n.body && normalize(n.body) === normalize(m.body)) ||
                    s.suggestions.some((x) => [x.a, x.b].includes(m.id) && [x.a, x.b].includes(n.id))),
              )
              .map((m) => {
                const p = s.suggestions.find(
                  (x) => [x.a, x.b].includes(m.id) && [x.a, x.b].includes(n.id),
                )
                return (
                  <section key={m.id}>
                    <h2>{p?.reason || 'Exact match'}</h2>
                    <Link to={withCollection(url(m))}>{title(m)}</Link>
                    <pre>{p?.quotes.join('\n') || m.body}</pre>
                    <pre>+ {p?.a === n.id ? p.proposal : m.body}</pre>
                    {(['merge', 'link', 'separate', 'dismiss'] as const).map((action) => (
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
                    ))}
                  </section>
                )
              })}
          </>
        )}
      </article>
    </section>
  )
}
let scroll = 0,
  query = '',
  filter = 'All notes'
export function Library() {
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
  const [hits, rank] = useState<string[]>([])
  useEffect(() => {
    rank([])
    if (!q) return
    let current = true
    const t = setTimeout(
      () =>
        void api<string[]>('search', { q })
          .then((ids) => {
            if (current) rank(ids)
          })
          .catch(() => {}),
      500,
    )
    return () => {
      current = false
      clearTimeout(t)
    }
  }, [q])
  const list = s.notes.filter(
    (n) =>
      (matches(n, q) || hits.includes(n.id)) &&
      (!folder || folder === n.folder) &&
      (!tag || n.tags.includes(tag)) &&
      (category === 'Trash'
        ? n.status === 'trash'
        : category === 'Archived'
          ? n.status === 'archived'
          : active(n) &&
            (category === 'All notes' || category === n.type || (category === 'Bookmarks' && n.pin))),
  )
  if (reverse) list.reverse()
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
            onChange={(e) => set((query = e.target.value))}
          />
        </label>
        <header>
          <label>
            {folder || tag || category}
            <ChevronDown />
            <select
              aria-label="Filter"
              value={folder ? 'folder:' + folder : category}
              onChange={(e) => {
                const next = e.target.value
                if (next.startsWith('folder:')) {
                  go('/library?folder=' + encodeURIComponent(next.slice(7)))
                } else {
                  pick((filter = next))
                  go('/library')
                }
              }}
            >
              {['All notes', 'Bookmarks', ...kinds, 'Archived', 'Trash'].map((k) => (
                <option key={k}>{k}</option>
              ))}
              <optgroup label="Collections">
                {collections({ includeInbox: true }).map((f) => (
                  <option key={f} value={'folder:' + f}>
                    {f}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>
          <button
            aria-label="Reverse order"
            aria-pressed={reverse}
            title="Reverse order"
            onClick={() => toggle(!reverse)}
          >
            {reverse ? <ArrowUp /> : <ArrowDown />}
          </button>
        </header>
        <div ref={ref} onScroll={(e) => (scroll = e.currentTarget.scrollTop)}>
          {list.map((m) => (
            <Link to={withCollection(url(m))} key={m.id} aria-current={n === m ? 'page' : undefined}>
              <strong>{title(m)}</strong>
              <p>{m.aliases[0] || m.body}</p>
              <Marker n={m} />
              <time>{when(m.created)}</time>
            </Link>
          ))}
          {!list.length && <p className="text-center">No matching notes.</p>}
        </div>
      </section>
      {id === 'new' ? (
        <section className="reader">
          <article>
            <Editor key={folder} folder={folder || 'Inbox'} />
          </article>
        </section>
      ) : n ? (
        <Reader key={n.id} n={n} />
      ) : (
        <p className="desk page">Select a note or create one.</p>
      )}
    </main>
  )
}
