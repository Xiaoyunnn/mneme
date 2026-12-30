import { LinkCleanup } from './link-cleanup'
import { UsagePanel } from './usage'
import { Portable } from './portable'
import { AsyncButton } from './async-button'
import { Checkbox, CommaListField } from './components/ui/fields'
import { useEffect } from 'react'
import {
  state as s,
  api,
  notify,
  send,
  logout,
  trust,
  trusted,
  sync,
  conflicts,
  resolveConflict,
  status,
} from './store'
import { type Envelope, uid, type Settings as Prefs } from '../shared/core'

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
  ['attempts', 'Daily attempts'],
] as const

export default function Settings() {
  const p = s.prefs
  useEffect(() => {
    if (location.hash === '#import') document.getElementById('import')?.scrollIntoView()
  }, [])
  function change(data: Partial<Prefs>) {
    // A blur and a checkbox click can both save before persistence triggers a render.
    send({ op: 'prefs', data: { ...s.prefs, ...data } })
  }
  function renderPreference([key, label]:
    (typeof telegramOptions)[number] | (typeof aiOptions)[number] | (typeof sourceOptions)[number]) {
    return (
      <Checkbox
        key={key}
        label={label}
        checked={!!p[key]}
        onChange={(checked: boolean) => change({ [key]: checked })}
      />
    )
  }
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
      <Checkbox
        className="trusted-device"
        label="Trusted device · offline notes and review"
        checked={trusted}
        onChange={(checked: boolean) =>
          void trust(checked).catch((e: unknown) =>
            notify(e instanceof Error ? e.message : 'Device settings could not be saved.'),
          )
        }
      />
      <h2>Review & Telegram</h2>
      <div className="grid grid-cols-2 gap-2">
        <label>
          Daily cards
          <input
            type="number"
            defaultValue={p.limit}
            onBlur={(e: React.FocusEvent<HTMLInputElement>) => change({ limit: +e.target.value })}
          />
        </label>
        <label>
          Delivery time
          <input
            type="time"
            defaultValue={p.time}
            onBlur={(e: React.FocusEvent<HTMLInputElement>) => change({ time: e.target.value })}
          />
        </label>
      </div>
      <label>
        Question language (blank follows note)
        <input
          type="text"
          defaultValue={p.language}
          onBlur={(e: React.FocusEvent<HTMLInputElement>) => change({ language: e.target.value })}
        />
      </label>
      {telegramOptions.map(renderPreference)}
      <AsyncButton
        onAction={async () => {
          await api('delivery')
          notify('Delivery queued')
        }}
      >
        Test delivery
      </AsyncButton>
      <h2>Source ingestion</h2>
      <p>
        For Quick Capture and Telegram. Website extraction visits the first link. Images and scanned
        pages use your AI budget when Enable AI is on. For scanned pages, also enable PDF text
        extraction.
      </p>
      {sourceOptions.map(renderPreference)}
      <h2>Privacy & AI</h2>
      <CommaListField
        label="Excluded collections"
        values={p.blocked}
        onBlur={(blocked: string[]) => change({ blocked })}
      />
      {aiOptions.map(renderPreference)}
      {budgetFields.map(([k, label]: (typeof budgetFields)[number]) => (
        <label key={k}>
          {label}
          <input
            type="number"
            step="0.01"
            defaultValue={p[k]}
            onBlur={(e: React.FocusEvent<HTMLInputElement>) => change({ [k]: +e.target.value })}
          />
        </label>
      ))}
      <UsagePanel />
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
