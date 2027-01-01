import { AsyncButton } from './async-button'
import { Loading } from './components/ui/loading'
import { createRoot } from 'react-dom/client'
import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from 'react'
import { BrowserRouter, Link, Navigate, Routes, Route, useNavigate, useLocation } from 'react-router-dom'
import {
  Search,
  Plus,
  CloudCheck,
  Settings as SettingsIcon,
  Sun,
  Layers,
  ArrowRight,
  PenLine,
  Paperclip,
  ArrowUp,
  ArrowUpRight,
  History,
  Shuffle,
} from 'lucide-react'
import { type Note, active, draft, pending, randomNote, day, uid, older } from '../shared/core'
import {
  state as s,
  demo,
  zone,
  owner,
  name,
  subscribe,
  snapshot,
  notify,
  status,
  ready,
  issue,
  sync,
  send,
  init,
  upload,
  processing,
  finishCapture,
  type CaptureStatus,
  api,
  auth,
  logout,
} from './store'
import {
  Navigation,
  Pin,
  NoteSummary,
  Marker,
  attachmentAccept,
  collections,
  url,
  title,
  noteTimeFormatter,
} from './ui'
import { CollectionButton } from './collections'
import { NoteActions } from './note-actions'
import { Review } from './review'
import { PullRefresh } from './pull-refresh'
import './style.css'
const Library = lazy(() => import('./library'))
const Settings = lazy(() => import('./settings'))
const Ask = lazy(() => import('./ask'))

const searchPath = '/library?search'
function Brand() {
  return (
    <Link to="/" className="brand">
      <img alt="" src="/mneme-mark.svg" />
      Mneme
    </Link>
  )
}
function Avatar() {
  return (
    <span className="avatar">
      {name
        .split(' ')
        .map((w: string) => w[0])
        .slice(0, 2)
        .join('')}
    </span>
  )
}
function Sidebar({ count }: { count: number }) {
  const counts = new Map<string, number>()
  for (const n of s.notes) {
    if (active(n)) counts.set(n.folder, (counts.get(n.folder) ?? 0) + 1)
  }
  return (
    <aside>
      <Brand />
      <Link to={searchPath} className="search" aria-keyshortcuts="Meta+K Control+K">
        <Search />
        Search <small>⌘ K</small>
      </Link>
      <Navigation count={count} />
      <hr />
      <header>
        <small>Collections</small>
        <CollectionButton />
      </header>
      <div className="folders">
        {collections().map((f: string) => (
          <div key={f} className="folder-row">
            <Link to={'/library?folder=' + encodeURIComponent(f)}>
              <Marker folder={f} />
              <small>{counts.get(f) ?? 0}</small>
            </Link>
            {f !== 'Inbox' && <CollectionButton folder={f} />}
          </div>
        ))}
      </div>
      <footer>
        <AsyncButton onAction={sync}>
          <CloudCheck />
          {status || 'Syncing…'}
        </AsyncButton>
        <hr />
        <Link to="/settings">
          <Avatar />
          <strong>{name}</strong>
          <SettingsIcon />
        </Link>
      </footer>
    </aside>
  )
}
function CaptureProgress({ id, phase }: CaptureStatus) {
  useEffect(() => {
    if (phase !== 'pending') return
    let active = true,
      delay = 2000
    let timer: ReturnType<typeof setTimeout>
    async function check() {
      if (document.hidden || !navigator.onLine) {
        timer = setTimeout(check, 10000)
        return
      }
      try {
        const next = await api<'pending' | 'failed' | 'complete'>('captureStatus', { id })
        if (!active) return
        if (next === 'pending') {
          delay = Math.min(30000, delay * 2)
          timer = setTimeout(check, delay)
        } else {
          finishCapture(id, next)
          await sync()
        }
      } catch {
        if (active) finishCapture(id, 'unknown')
      }
    }
    timer = setTimeout(check, delay)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [id, phase])
  return (
    <small role="status">
      {phase === 'pending' ? (
        'Processing capture…'
      ) : phase === 'complete' ? (
        <Link to={'/library/' + id}>
          {s.organizationReviews?.some(item => item.target === id) ? 'Review organization' : 'View saved note'}
        </Link>
      ) : (
        <Link to="/settings">
          {phase === 'failed' ? 'Processing failed · Retry in Settings' : 'Check processing in Settings'}
        </Link>
      )}
    </small>
  )
}

function Capture() {
  const [body, set] = useState(() => sessionStorage.getItem('draft:' + owner) || ''),
    [file, attach] = useState<File>(),
    [busy, wait] = useState(false)
  async function capture(e: FormEvent) {
    e.preventDefault()
    if (busy || (!body.trim() && !file)) return
    wait(true)
    try {
      const data = draft(body)
      if (file) data.files.push(await upload(file))
      if (send({ op: 'save', id: uid(), v: 0, data, source: 'Web' })) {
        set('')
        sessionStorage.removeItem('draft:' + owner)
        attach(undefined)
      }
    } catch (e) {
      notify((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <form className="capture" data-unsaved={!!file} onSubmit={capture}>
        <PenLine />
        <input
          aria-label="Capture a thought"
          placeholder="Capture a thought…"
          value={body}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            set(e.target.value)
            sessionStorage.setItem('draft:' + owner, e.target.value)
          }}
        />
        <label aria-label="Attach file">
          <Paperclip />
          <input
            type="file"
            accept={attachmentAccept}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => attach(e.target.files?.[0])}
          />
        </label>
        <button disabled={busy} aria-busy={busy} aria-label="Send">
          <ArrowUp />
        </button>
      </form>
      {processing && s.notes.some((n: Note) => n.id === processing?.id && active(n)) && (
        <CaptureProgress {...processing} />
      )}
      {file && <button onClick={() => attach(undefined)}>Remove {file.name}</button>}
    </>
  )
}

function Today({ ids }: { ids: string[] }) {
  const now = Date.now(),
    date = new Date(now),
    hour = +date.toLocaleTimeString('en-GB', { hour: '2-digit', timeZone: zone })
  const when = noteTimeFormatter()
  const pendingIds = new Set(ids)
  const sources = new Set<string>()
  for (const card of s.cards) {
    if (pendingIds.has(card.id)) sources.add(card.sources[0].id)
  }
  const topics = new Set<string>()
  const notes = s.notes.filter(active).sort((a: Note, b: Note) => b.at - a.at)
  for (const note of notes) {
    if (sources.has(note.id)) topics.add(note.folder)
  }
  const pool = older(s, now)
  const [chosen, pick] = useState(() => {
    let oldest
    for (const candidate of pool) {
      if (candidate.id !== s.last && (!oldest || candidate.created < oldest.created)) oldest = candidate
    }
    return oldest?.id
  })
  const n = pool.find((m: Note) => m.id === chosen) || pool[0]
  const resume = s.session?.date === day(now, zone) && ids.length
  return (
    <main className="today">
      <header className="mobile">
        <Brand />
        <Link aria-label="Search" to={searchPath}>
          <Search />
        </Link>
        <Link to="/settings" aria-label="Settings">
          <Avatar />
        </Link>
      </header>
      <header className="hello">
        <div>
          <small>
            <Sun />
            {date.toLocaleDateString('en-GB', {
              timeZone: zone,
              weekday: 'long',
              month: 'long',
              day: 'numeric',
            })}
          </small>
          <h1>
            Good {hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}, {name.split(' ')[0]}
          </h1>
        </div>
        <Link data-slot="button" className="primary desk" to="/library/new" state={{ fromApp: true }}>
          <Plus />
          New note
        </Link>
      </header>
      <section className="banner">
        <small>
          <Layers />
          Daily review
        </small>
        <h2>
          {ids.length
            ? ids.length + ' card' + (ids.length === 1 ? '' : 's') + ' ready'
            : !notes.length
              ? 'Start your library'
              : s.session?.date === day(now, zone)
                ? 'Review complete'
                : 'All caught up'}
        </h2>
        {ids.length > 0 && (
          <p>
            {topics.size} topic{topics.size !== 1 ? 's' : ''}  ·  <span className="desk">About </span>
            <span className="mobile">~</span>
            {Math.ceil(ids.length * 0.8)} min<span className="desk">utes</span>
          </p>
        )}
        <Link
          className="primary"
          to={ids.length ? '/review' : !notes.length ? '/library/new' : '/library'}
          state={{ fromApp: true }}
        >
          {ids.length
            ? resume
              ? 'Resume review'
              : 'Start review'
            : !notes.length
              ? 'Write a note'
              : 'Browse library'}
          <ArrowRight />
        </Link>
      </section>
      <Capture />
      <div className="columns">
        <section>
          <header>
            <h2>Recent notes</h2>
            <Link to="/library">
              View all <ArrowUpRight />
            </Link>
          </header>
          {notes.slice(0, 4).map((m: Note) => (
            <div className="recent" key={m.id}>
              <Link to={url(m)}>
                <NoteSummary note={m} time={when(m.at)} />
              </Link>
              <NoteActions note={m} label="Actions" />
            </div>
          ))}
          {!notes.length && <Link to="/settings#import">Import Obsidian</Link>}
        </section>
        <section>
          <header>
            <h2>
              <History />
              Rediscover
            </h2>
            <button
              aria-label="Shuffle"
              onClick={() => {
                const next = randomNote(s, now, n?.id)
                if (next) {
                  pick(next.id)
                  send({ op: 'random', id: next.id })
                }
              }}
            >
              <Shuffle />
            </button>
          </header>
          {n ? (
            <article className="rediscover">
              <header>
                <b>{n.folder}</b>
                <Pin n={n} />
              </header>
              <h2>
                <Link to={url(n)}>{title(n)}</Link>
              </h2>
              <p>
                {n.body
                  .replace(/[#>*|]/g, '')
                  .trim()
                  .slice(0, 103)}
                …
              </p>
              <footer>
                Saved{' '}
                {now - n.created > 2592000000
                  ? Math.floor((now - n.created) / 2592000000) + ' months'
                  : Math.max(1, Math.floor((now - n.created) / 86400000)) + ' days'}{' '}
                ago
                <Link to={url(n)}>
                  Open note <ArrowRight />
                </Link>
              </footer>
            </article>
          ) : (
            <p>Older notes will appear here.</p>
          )}
        </section>
      </div>
    </main>
  )
}

function App() {
  useSyncExternalStore(subscribe, snapshot)
  const go = useNavigate(),
    loc = useLocation()
  const key = useEffectEvent((e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      if (!e.repeat) go(searchPath, { replace: loc.pathname + loc.search === searchPath })
    }
  })
  useEffect(() => {
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [loc.pathname])
  if (!ready && !status) return <Loading page />
  if (!ready)
    return (
      <main className="page">
        <Brand />
        <h2>{status}</h2>
        <p>{issue}</p>
        {auth && !owner && (
          <AsyncButton
            className="primary"
            onAction={async () => {
              const { error } = await auth!.auth.signInWithOAuth({
                provider: 'google',
                options: { redirectTo: location.origin + '/auth/callback' },
              })
              if (error) throw error
            }}
          >
            Continue with Google
          </AsyncButton>
        )}
        {owner && (
          <>
            <button onClick={() => location.reload()}>Retry</button>
            <AsyncButton onAction={logout}>Sign out</AsyncButton>
          </>
        )}
      </main>
    )
  const focus = loc.pathname === '/review'
  const ids = focus ? [] : pending(s, Date.now(), zone)
  return (
    <div className={focus ? 'focus' : 'shell'}>
      <PullRefresh key={loc.key} />
      {!focus && (
        <>
          <Sidebar count={ids.length} />
          <div className="bottom">
            <Navigation count={ids.length} bottom />
          </div>
        </>
      )}
      {(issue || (status && status !== 'All changes synced')) && (
        <button
          className="notice"
          role="status"
          onClick={() => {
            notify()
            if (status.startsWith('Conflict')) go('/settings')
            else void sync()
          }}
        >
          {issue || status} · Retry
        </button>
      )}
      <Suspense fallback={<Loading page />}>
        <Routes>
          <Route path="/library/:id?" element={<Library />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/ask" element={<Ask />} />
          {import.meta.env.DEV && demo && (
            <Route path="/demo/organization" element={<Navigate replace to="/settings#organization" />} />
          )}
          <Route path="/review" element={<Review />} />
          <Route path="*" element={<Today ids={ids} />} />
        </Routes>
      </Suspense>
    </div>
  )
}
createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
)
void init()
if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js')
