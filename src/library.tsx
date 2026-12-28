import { useState, useEffect, useRef, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import {
  Plus,
  Search,
  ListFilter,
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
} from 'lucide-react'
import { state as s, send, api, notify, download, upload, zone, sync } from './store'
import { Modal, Pin, Marker, collections, title, url, when } from './ui'
import {
  uid,
  kinds,
  types,
  note,
  active,
  allowed,
  draft,
  draftSchema,
  matches,
  normalize,
  related,
  resolve,
  type Card,
  type Note,
  type Draft,
  type Asset,
} from '../shared/core'
export function Actions({ n, trigger }: { n: Note; trigger: ReactNode }) {
  const go = useNavigate()
  const { id, v } = n
  const loc = useLocation()
  return (
    <Modal key={v + loc.search + loc.pathname} title={title(n)} button={trigger}>
      <Link to={url(n) + '?edit'}>Edit note</Link>
      <Link to={url(n) + '?history'}>Version history</Link>
      <Link to={url(n) + '?source'}>Original captures</Link>
      <Link to={url(n) + '?cards'}>Review cards</Link>
      {(['active', 'archived', 'trash'] as const)
        .filter((t) => n.status !== t)
        .map((status) => (
          <button
            key={status}
            onClick={() => {
              send({ op: 'status', id, v, status })
              go('/library')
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
              go('/library')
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
              return m ? <Link to={url(m)}>{children}</Link> : <span>{children} (?)</span>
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
function Editor({ n }: { n: Note }) {
  const key = 'editor:' + n.id
  const stored = sessionStorage.getItem(key)
  const [data, set] = useState<Draft>(() => (stored ? JSON.parse(stored).data : draftSchema.parse(n))),
    [label, report] = useState(stored ? 'Saving…' : 'Saved')
  const base = useRef(stored ? JSON.parse(stored).v : n.v)
  useEffect(() => {
    if (label !== 'Saving…') return
    const timer = setTimeout(() => {
      if (send({ op: 'save', id: n.id, v: base.current, data })) {
        base.current++
        sessionStorage.removeItem(key)
        report('Saved')
      } else report('Conflict · save a copy')
    }, 500)
    return () => clearTimeout(timer)
  }, [data, label, n.id])
  function change(p: Partial<Draft>) {
    sessionStorage.setItem(key, JSON.stringify({ v: base.current, data: { ...data, ...p } }))
    set({ ...data, ...p })
    report('Saving…')
  }
  return (
    <div className="stack">
      <header>
        <h2>Edit note</h2>
        <span>{label}</span>
        {label !== 'Saving…' && <Link to={base.current ? url(n) : '/library'}>Done</Link>}
      </header>
      <label>
        Title
        <input value={data.title} onChange={(e) => change({ title: e.target.value })} />
      </label>
      <textarea
        aria-label="Markdown"
        rows={12}
        value={data.body}
        onChange={(e) => change({ body: e.target.value })}
      />
      <label>
        Folder
        <input value={data.folder} list="folders" onChange={(e) => change({ folder: e.target.value })} />
      </label>
      <datalist id="folders">
        {collections().map((f) => (
          <option key={f}>{f}</option>
        ))}
      </datalist>
      {(['type', 'policy'] as const).map((k) => (
        <label key={k}>
          {k === 'type' ? 'Type' : 'Review policy'}
          <select value={data[k]} onChange={(e) => change({ [k]: e.target.value })}>
            {(k === 'type' ? kinds : ['Selective', 'Generate', 'Never']).map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
      ))}
      {(['tags', 'aliases'] as const).map((k) => (
        <label key={k}>
          {k}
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
      <input
        aria-label="Add attachment"
        type="file"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f)
            void upload(f)
              .then((a) => change({ files: [...data.files, a] }))
              .catch((e) => notify(e.message))
        }}
      />
      <button onClick={() => send({ op: 'save', id: uid(), v: 0, data })}>Save a copy</button>
    </div>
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
      <select aria-label="Add source" value="" onChange={(e) => set([...ids, e.target.value])}>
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
      </select>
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
      <select aria-label="Question type" name="type" defaultValue={c?.type || 'Recall'}>
        {types.map((t) => (
          <option key={t}>{t}</option>
        ))}
      </select>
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
  const [params] = useSearchParams()
  const mode = ['history', 'source', 'cards', 'create'].find((k) => params.has(k))
  const [card, set] = useState<Card>()
  const cards = s.cards.filter((c) => c.sources.some((x) => x.id === n.id))
  const close = () => {
    set(undefined)
    go(url(n))
  }
  return (
    <>
      <footer className="cardbar">
        <Link to="?cards">
          <Layers />
          {cards.length} review cards
        </Link>
        <Link className="primary" to="?create">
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
            <Link to="?create">Create a card</Link>
          </>
        )}
        {(mode === 'create' || card) && <CardForm n={n} c={card} close={close} />}
      </Modal>
    </>
  )
}
function Reader({ n }: { n: Note }) {
  const loc = useLocation(),
    [params] = useSearchParams()
  const back = loc.state?.back
  const raw = s.captures.find((x) => x.id === n.captures[0])
  const links = related(s, n)
  return (
    <section className="reader" key={n.id}>
      <header>
        <Link className={back ? '' : 'mobile'} aria-label="Back" to={back || '/library'}>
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
              <Link to="?source">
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
              <Link to="?edit" aria-label="Edit">
                <Pencil />
              </Link>
            </div>
            {n.tags.map((t) => (
              <Link key={t} to={'/library?tag=' + encodeURIComponent(t)}>
                <b>#{t}</b>{' '}
              </Link>
            ))}
            <Content n={n} />
            <details open={!!links.length}>
              <summary>Related notes</summary>
              {links.map((m) => (
                <Link key={m.id} to={url(m)}>
                  <Link2 />
                  {title(m)} ↗
                </Link>
              ))}
              {!links.length && <p>Use [[note title]] to link notes.</p>}
            </details>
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
                    <Link to={url(m)}>{title(m)}</Link>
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
  const { id } = useParams(),
    go = useNavigate(),
    [params] = useSearchParams()
  const [q, set] = useState(query),
    [category, pick] = useState(filter),
    [reverse, toggle] = useState(false),
    ref = useRef<HTMLDivElement>(null)
  const folder = params.get('folder'),
    tag = params.get('tag')
  const [hits, rank] = useState<string[]>([])
  useEffect(() => {
    rank([])
    if (!q) return
    const t = setTimeout(
      () =>
        void api<string[]>('search', { q })
          .then(rank)
          .catch(() => {}),
      500,
    )
    return () => clearTimeout(t)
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
            (category === 'All notes' ||
              category === n.type ||
              category === n.folder ||
              (category === 'Bookmarks' && n.pin))),
  )
  if (reverse) list.reverse()
  const [newId, resetId] = useState(() => sessionStorage.getItem('new-note') || uid())
  useEffect(() => {
    if (id === 'new') sessionStorage.setItem('new-note', newId)
    else {
      sessionStorage.removeItem('new-note')
      resetId(uid())
    }
  }, [id])
  const n = id ? note(s, id) : list[0]
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = scroll
  }, [id, folder, go])
  return (
    <main className={'library ' + (id ? 'selected' : '')}>
      <section className="list">
        <header>
          <h1>Library</h1>
          <button
            className="primary"
            aria-label="New note"
            onClick={() => go('/library/new' + (folder ? '?folder=' + encodeURIComponent(folder) : ''))}
          >
            <Plus />
          </button>
        </header>
        <label className="search">
          <Search />
          <input
            autoFocus={params.has('search')}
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
              value={category}
              onChange={(e) => {
                pick((filter = e.target.value))
                go('/library')
              }}
            >
              {[
                'All notes',
                'Inbox',
                'Bookmarks',
                ...kinds,
                'Archived',
                'Trash',
                ...collections().filter((f) => f !== 'Inbox'),
              ].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <button aria-label="Reverse order" onClick={() => toggle(!reverse)}>
            <ListFilter />
          </button>
        </header>
        <div ref={ref} onScroll={(e) => (scroll = e.currentTarget.scrollTop)}>
          {list.map((m) => (
            <Link to={url(m)} key={m.id} aria-current={n === m ? 'page' : undefined}>
              <strong>{title(m)}</strong>
              <p>{m.aliases[0] || m.body}</p>
              <Marker n={m} />
              <time>{when(m.created)}</time>
            </Link>
          ))}
          {!list.length && <p>No matching notes.</p>}
        </div>
      </section>
      {id === 'new' ? (
        <section className="reader">
          <article>
            <Editor
              key={newId}
              n={
                note(s, newId) ?? {
                  ...draft('', folder || 'Inbox'),
                  id: newId,
                  created: Date.now(),
                  v: 0,
                  at: Date.now(),
                  author: 'You',
                  captures: [],
                  history: [],
                  links: [],
                  pin: false,
                  status: 'active',
                }
              }
            />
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
