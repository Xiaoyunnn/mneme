import { LinkCleanup } from './link-cleanup'
import { UsagePanel } from './usage'
import { Portable } from './portable'
import { AsyncButton } from './async-button'
import { Checkbox, parseList } from './components/ui/fields'
import { useEffect, useState, type FormEvent } from 'react'
import {
  state as s,
  api,
  notify,
  send,
  logout,
  sync,
  conflicts,
  resolveConflict,
  status,
  queue,
} from './store'
import { type Envelope, uid, settings, type Settings as Prefs } from '../shared/core'

const telegramOptions = [
  ['telegram', 'Telegram access'],
  ['delivery', 'Daily delivery'],
] as const
const sourceOptions = [
  ['webExtract', 'Extract public website articles'],
  ['pdfExtract', 'Extract PDF text'],
  ['vision', 'Analyse images with AI'],
  ['ocr', 'Read scanned PDF pages with AI'],
  ['notifyCapture', 'Notify me when Telegram captures finish processing'],
] as const
const aiOptions = [
  ['ai', 'Enable AI'],
  ['organize', 'Organize new captures'],
  ['organizeManual', 'Organize manual notes'],
  ['wiki', 'Automatic Wiki updates'],
  ['classify', 'Classify historical notes'],
  ['index', 'Semantic indexing'],
  ['ask', 'Ask'],
  ['cards', 'Generate cards'],
  ['feedback', 'Answer feedback'],
] as const
const budgetFields = [
  ['monthly', 'Monthly USD'],
  ['daily', 'Daily USD'],
] as const

function formValues(prefs: Prefs) {
  return {
    ...prefs,
    limit: String(prefs.limit),
    monthly: String(prefs.monthly),
    daily: String(prefs.daily),
    blocked: prefs.blocked.join(', '),
  }
}

type Values = ReturnType<typeof formValues>

function Preferences() {
  const [edits, setEdits] = useState<Partial<Values>>({})
  const [saved, setSaved] = useState(false)
  const base = formValues(s.prefs)
  const p = { ...base, ...edits }
  const dirty = Object.keys(edits).length > 0
  function change<K extends keyof Values>(key: K, value: Values[K]) {
    setSaved(false)
    setEdits((previous) => {
      const next = { ...previous, [key]: value }
      if (value === (base[key] ?? false)) delete next[key]
      return next
    })
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!dirty) return
    const result = settings.safeParse({
      ...p,
      limit: Number(p.limit),
      monthly: Number(p.monthly),
      daily: Number(p.daily),
      blocked: edits.blocked === undefined ? s.prefs.blocked : parseList(p.blocked),
    })
    if (!result.success) {
      notify('Check settings · ' + result.error.issues[0].message)
      return
    }
    if (send({ op: 'prefs', data: result.data }, () => setSaved(true))) setEdits({})
  }
  function renderPreference([key, label]:
    (typeof telegramOptions)[number] | (typeof aiOptions)[number] | (typeof sourceOptions)[number]) {
    return (
      <Checkbox
        key={key}
        label={label}
        checked={!!p[key]}
        onChange={(checked: boolean) => change(key, checked)}
      />
    )
  }
  return (
    <form className="stack" data-unsaved={dirty} onSubmit={save}>
      <header className="delivery-header">
        <h2>Review & Telegram</h2>
        <AsyncButton
          className="soft"
          onAction={async () => {
            await api('delivery')
            notify('Delivery queued')
          }}
        >
          Test delivery
        </AsyncButton>
      </header>
      <div className="grid grid-cols-2 gap-2">
        <label>
          Daily cards
          <input
            type="number"
            required
            min={1}
            max={50}
            placeholder="1–50"
            value={p.limit}
            onChange={(e) => change('limit', e.target.value)}
          />
        </label>
        <label>
          Delivery time
          <input type="time" required value={p.time} onChange={(e) => change('time', e.target.value)} />
        </label>
      </div>
      <label>
        Question language (blank follows note)
        <input
          type="text"
          maxLength={40}
          placeholder="e.g. English or 中文"
          value={p.language}
          onChange={(e) => change('language', e.target.value)}
        />
      </label>
      {telegramOptions.map(renderPreference)}
      <h2>Source ingestion</h2>
      <p>
        For Quick Capture and Telegram. Website extraction visits the first link. Images and scanned
        pages use your AI budget when Enable AI is on. For scanned pages, also enable PDF text
        extraction.
      </p>
      {sourceOptions.map(renderPreference)}
      <h2>Privacy & AI</h2>
      <div className="grid grid-cols-2 gap-2">
        {budgetFields.map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              type="number"
              required
              min={0}
              max={10}
              step="0.01"
              placeholder="0.00–10.00"
              value={p[key]}
              onChange={(e) => change(key, e.target.value)}
            />
          </label>
        ))}
      </div>
      <label>
        Excluded collections
        <input
          placeholder="e.g. Personal, Journal"
          value={p.blocked}
          onChange={(e) => change('blocked', e.target.value)}
        />
      </label>
      {aiOptions.map(renderPreference)}
      <div className="flex flex-wrap items-center gap-3 mt-2">
        <button type="submit" disabled={!dirty}>
          Save changes
        </button>
        <span role="status" className="text-muted text-sm">
          {dirty
            ? 'Unsaved changes'
            : saved && !conflicts.some((item) => item.action.op === 'prefs')
              ? queue.some((item) => item.action.op === 'prefs')
                ? 'Saved locally · Pending sync'
                : 'Settings saved'
              : ''}
        </span>
      </div>
    </form>
  )
}

export default function Settings() {
  useEffect(() => {
    if (location.hash === '#import') document.getElementById('import')?.scrollIntoView()
  }, [])
  return (
    <main className="page stack settings">
      <h1>Settings</h1>
      <AsyncButton className="soft" onAction={sync}>
        {status || 'Syncing…'} · Sync now
      </AsyncButton>
      {conflicts.map((x: Envelope) => (
        <div className="stack" key={x.key}>
          <pre>{JSON.stringify(x.action, null, 2)}</pre>
          {x.action.op === 'save' && (
            <button
              onClick={() => {
                if (x.action.op === 'save' && send({ ...x.action, id: uid(), v: 0 }))
                  resolveConflict(x.key)
              }}
            >
              Keep as copy
            </button>
          )}
          <button onClick={() => resolveConflict(x.key)}>Keep server version</button>
        </div>
      ))}
      <UsagePanel />
      <Preferences />
      <h2>Library maintenance</h2>
      <p>Preview broken internal links and source references. This scan runs locally without AI.</p>
      <LinkCleanup />
      <Portable />
      <AsyncButton className="danger" onAction={logout}>
        Sign out
      </AsyncButton>
    </main>
  )
}
