import { Button } from './components/ui/button'
import { createRoot } from 'react-dom/client'
import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react'
import { BrowserRouter, Link, Routes, Route, useNavigate, useLocation } from 'react-router-dom'
import {
  Search,
  Plus,
  CloudCheck,
  Settings2,
  Sun,
  Layers,
  ArrowRight,
  PenLine,
  Paperclip,
  ArrowUp,
  ArrowUpRight,
  History,
  Shuffle,
  Ellipsis,
} from 'lucide-react'
import { active, draft, pending, randomNote, day, uid, older } from '../shared/core'
import {
  state as s,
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
  auth,
  logout,
} from './store'
import { Modal, Navigation, Pin, Marker, collections, url, title, when } from './ui'
import { Library, Actions } from './library'
import { Review, Feed } from './review'
import { Settings, Ask } from './settings'
import './style.css'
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
        .map((w) => w[0])
        .slice(0, 2)
        .join('')}
    </span>
  )
}
function Sidebar() {
  const [folder, set] = useState(''),
    [open, toggle] = useState(false)
  return (
    <aside>
      <Brand />
      <Link to="/library?search" className="search">
        <Search />
        Search <small>⌘ K</small>
      </Link>
      <Navigation />
      <hr />
      <header>
        <small>Collections</small>
        <button aria-label="Add collection" onClick={() => toggle(true)}>
          <Plus />
        </button>
      </header>
      <Modal title="New collection" open={open} onClose={() => toggle(false)}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            send({ op: 'prefs', data: { ...s.prefs, folders: [...s.prefs.folders, folder] } })
            toggle(false)
            set('')
          }}
        >
          <input required placeholder="Name" value={folder} onChange={(e) => set(e.target.value)} />
          <button className="primary">Create</button>
        </form>
      </Modal>
      <div className="folders">
        {collections().map((f) => (
          <Link to={'/library?folder=' + encodeURIComponent(f)} key={f}>
            <Marker folder={f} />
            <small>{s.notes.filter((n) => active(n) && n.folder === f).length}</small>
          </Link>
        ))}
      </div>
      <footer>
        <button onClick={() => void sync()}>
          <CloudCheck />
          {status}
        </button>
        <hr />
        <Link to="/settings">
          <Avatar />
          <div>
            <strong>{name}</strong>
            <small>Personal space</small>
          </div>
          <Settings2 />
        </Link>
      </footer>
    </aside>
  )
}
function Today() {
  const now = Date.now(),
    date = new Date(now),
    hour = +date.toLocaleTimeString('en-GB', { hour: '2-digit', timeZone: zone })
  const ids = pending(s, now, zone)
  const topics = new Set(
    s.cards
      .filter((c) => ids.includes(c.id))
      .map((c) => s.notes.find((n) => n.id === c.sources[0].id)?.folder),
  ).size
  const notes = s.notes.filter(active).sort((a, b) => b.at - a.at)
  const [chosen, pick] = useState(
    () =>
      older(s)
        .sort((a, b) => a.created - b.created)
        .find((x) => x.id !== s.last)?.id,
  )
  const pool = older(s),
    n = pool.find((m) => m.id === chosen) || pool[0]
  const [body, set] = useState(sessionStorage.getItem('draft:' + owner) || ''),
    [file, attach] = useState<File>(),
    [busy, wait] = useState(false)
  async function capture(e: FormEvent) {
    e.preventDefault()
    if (!body.trim() && !file) return
    wait(true)
    try {
      const data = draft(body)
      if (file) data.files.push(await upload(file))
      if (send({ op: 'save', id: uid(), v: 0, data })) {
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
  const resume = s.session?.date === day(now, zone) && ids.length
  return (
    <main className="today">
      <header className="mobile">
        <Brand />
        <Link aria-label="Search" to="/library?search">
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
        <Button asChild className="desk">
          <Link to="/library/new">
            <Plus />
            New note
          </Link>
        </Button>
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
            {topics} topic{topics !== 1 ? 's' : ''}  ·  <span className="desk">About </span>
            <span className="mobile">~</span>
            {Math.ceil(ids.length * 0.8)} min<span className="desk">utes</span>
          </p>
        )}
        <Link className="primary" to={ids.length ? '/review' : !notes.length ? '/library/new' : '/feed'}>
          {ids.length
            ? resume
              ? 'Resume review'
              : 'Start review'
            : !notes.length
              ? 'Write a note'
              : 'Recall Feed'}
          <ArrowRight />
        </Link>
      </section>
      <form className="capture" onSubmit={capture}>
        <PenLine />
        <input
          aria-label="Capture a thought"
          placeholder="Capture a thought…"
          value={body}
          onChange={(e) => {
            set(e.target.value)
            sessionStorage.setItem('draft:' + owner, e.target.value)
          }}
        />
        <label aria-label="Attach file">
          <Paperclip />
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,application/pdf"
            onChange={(e) => attach(e.target.files?.[0])}
          />
        </label>
        <button disabled={busy} aria-label="Send">
          <ArrowUp />
        </button>
      </form>
      {file && <button onClick={() => attach(undefined)}>Remove {file.name}</button>}
      <div className="columns">
        <section>
          <header>
            <h2>Recent notes</h2>
            <Link to="/library">
              View all <ArrowUpRight />
            </Link>
          </header>
          {notes.slice(0, 4).map((m) => (
            <div className="recent" key={m.id}>
              <Link to={url(m)}>
                <strong>{title(m)}</strong>
                <Marker n={m} />
                <time>{when(m.at)}</time>
              </Link>
              <Actions
                n={m}
                trigger={
                  <button aria-label="Actions">
                    <Ellipsis />
                  </button>
                }
              />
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
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        go('/library?search')
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [go])
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [loc.pathname])
  if (!ready)
    return (
      <main className="page">
        <Brand />
        <h2>{status}</h2>
        <p>{issue}</p>
        {auth && !owner && (
          <Button
            onClick={() =>
              auth!.auth.signInWithOAuth({
                provider: 'google',
                options: { redirectTo: location.origin + '/auth/callback' },
              })
            }
          >
            Continue with Google
          </Button>
        )}
        {owner && (
          <>
            <button onClick={() => location.reload()}>Retry</button>
            <button onClick={logout}>Sign out</button>
          </>
        )}
      </main>
    )
  const focus = loc.pathname === '/review'
  return (
    <div className={focus ? 'focus' : 'shell'}>
      {!focus && (
        <>
          <Sidebar />
          <div className="bottom">
            <Navigation />
          </div>
        </>
      )}
      {(issue || status !== 'All changes synced') && (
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
      <Routes>
        <Route path="/library/:id?" element={<Library />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/ask" element={<Ask />} />
        <Route path="/review" element={<Review />} />
        <Route path="/feed" element={<Feed />} />
        <Route path="*" element={<Today />} />
      </Routes>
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
