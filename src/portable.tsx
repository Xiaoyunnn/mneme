import type { ImportRow } from '../shared/portable'
import { FileField, Select } from './components/ui/fields'
import { AsyncButton } from './async-button'
import { useState } from 'react'
import type { previewVault } from './archive'
import { state as s, demo, notify, api } from './store'
function save(name: string, blob: Blob) {
  const a = document.createElement('a')
  a.download = name
  a.href = URL.createObjectURL(blob)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
export function Portable() {
  const [preview, set] = useState<ReturnType<typeof previewVault>>(),
    [importing, setImporting] = useState(false),
    [message, report] = useState(''),
    [backup, choose] = useState<File>(),
    [zip, select] = useState<File>()
  async function attempt(fn: () => Promise<void>) {
    report('Working…')
    try {
      await fn()
      report('Done')
    } catch (e) {
      report(e instanceof Error ? e.message : 'Unable to complete the file operation.')
    }
  }
  async function load(f: File) {
    const [{ previewVault }, bytes] = await Promise.all([import('./archive'), f.arrayBuffer()])
    set(previewVault(bytes))
  }
  async function commit(form: FormData) {
    if (!preview) return
    const { importVault } = await import('./archive')
    await importVault(preview, form)
    set(undefined)
  }
  async function restore() {
    if (!demo && s.notes.length) throw Error('Use an empty library for backup restore')
    if (!backup || !zip || !confirm('Restore the selected JSON and Markdown ZIP?')) return
    const [{ restoreVault }, contents] = await Promise.all([import('./archive'), backup.text()])
    await restoreVault(contents, zip)
  }
  return (
    <section id="import" className="stack">
      <h2>Obsidian & backup</h2>
      <FileField
        label="Preview vault ZIP"
        accept=".zip"
        onFiles={([file]: File[]) => {
          if (file) void attempt(() => load(file))
        }}
      />
      {preview && (
        <form
          onSubmit={(e: React.SubmitEvent<HTMLFormElement>) => {
            e.preventDefault()
            if (importing) return
            setImporting(true)
            const form = new FormData(e.currentTarget)
            void attempt(() => commit(form)).finally(() => setImporting(false))
          }}
        >
          <strong>
            {preview.rows.length} notes · {preview.ignored.length} excluded
          </strong>
          {preview.rows.map((row: ImportRow) => (
            <label key={row.data.path}>
              {row.data.path}{' '}
              {row.duplicate
                ? '· unchanged'
                : row.old && (
                    <Select name={row.id}>
                      <option value="skip">Skip conflict</option>
                      <option value="replace">Update existing</option>
                      <option value="copy">Keep both</option>
                    </Select>
                  )}
            </label>
          ))}
          <pre>{[...preview.ignored, ...preview.warnings].join('\n')}</pre>
          <button className="primary" disabled={importing} aria-busy={importing}>
            Import selected
          </button>
        </form>
      )}
      <div className="paired-actions">
        <AsyncButton
          onAction={() =>
            attempt(async () => {
              const { exportVault } = await import('./archive')
              save('Mneme.zip', await exportVault())
            })
          }
        >
          Export Markdown ZIP
        </AsyncButton>
        <button onClick={() => save('Mneme.json', new Blob([JSON.stringify({ version: 1, state: s })]))}>
          Export JSON backup
        </button>
      </div>
      <FileField label="Restore JSON" accept=".json" onFiles={([file]: File[]) => choose(file)} />
      <FileField label="Companion ZIP" accept=".zip" onFiles={([file]: File[]) => select(file)} />
      <AsyncButton onAction={() => attempt(restore)}>Restore backup</AsyncButton>
      <p role="status">{message}</p>
      <div className="paired-actions">
        <AsyncButton
          onAction={async () => {
            const token = await api<string>('token', {})
            prompt('Copy this read-only mirror token now', token)
          }}
        >
          Issue or rotate mirror token
        </AsyncButton>
        <AsyncButton onAction={async () => notify(await api<string>('token', { revoke: true }))}>
          Revoke mirror token
        </AsyncButton>
      </div>
    </section>
  )
}
