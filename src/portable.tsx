import { Select } from './ui'
import { useState } from 'react'
import { unzipSync } from 'fflate'
import { assets, inspect, mime, pack } from '../shared/portable'
import { schema, uid, type Asset } from '../shared/core'
import { state as s, send, demo, download, upload, notify, api, sync, restoreDemo } from './store'
function save(name: string, blob: Blob) {
  const a = document.createElement('a')
  a.download = name
  a.href = URL.createObjectURL(blob)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
export function Portable() {
  const [preview, set] = useState<ReturnType<typeof inspect>>(),
    [message, report] = useState(''),
    [backup, choose] = useState<File>(),
    [zip, select] = useState<File>()
  async function attempt(fn: () => Promise<void>) {
    report('Working…')
    try {
      await fn()
      report('Done')
    } catch (e) {
      report((e as Error).message)
    }
  }
  async function load(f: File) {
    set(inspect(new Uint8Array(await f.arrayBuffer()), s))
  }
  async function commit(form: FormData) {
    if (!preview) return
    const uploads = new Map<string, Asset>()
    for (const row of preview.rows) {
      const choice = form.get(row.id)
      if (row.duplicate || choice === 'skip') continue
      const files = []
      for (const name of row.attachments) {
        if (!uploads.has(name))
          uploads.set(
            name,
            await upload(
              new File([new Uint8Array(preview.files[name])], name, { type: mime(name.toLowerCase()) }),
              name,
            ),
          )
        files.push(uploads.get(name)!)
      }
      const id = choice === 'copy' ? uid() : row.id
      if (
        !send({
          op: 'save',
          id,
          v: id === row.id ? row.old?.v || 0 : 0,
          data: {
            ...row.data,
            path: id === row.id ? row.data.path : row.data.path.replace(/\.md$/i, '-' + id + '.md'),
            files,
          },
          source: 'Obsidian',
          created: row.created,
        })
      )
        throw Error('Import paused · check conflicting note')
    }
    set(undefined)
  }
  async function restore() {
    if (!demo && s.notes.length) throw Error('Use an empty library for backup restore')
    if (!backup || !zip || !confirm('Restore the selected JSON and Markdown ZIP?')) return
    const json = JSON.parse(await backup.text())
    if (json.version !== 1) throw Error('Unsupported format')
    const next = schema.parse(json.state)
    let size = 0
    const files = unzipSync(new Uint8Array(await zip.arrayBuffer()), {
      filter: (f) => {
        if ((size += f.originalSize) > 100000000) throw Error('Backup too large')
        return f.name.startsWith('.mneme/')
      },
    })
    for (const a of assets(next)) {
      const bytes = files['.mneme/' + a.id]
      if (!bytes || bytes.length !== a.size) throw Error('Missing attachment ' + a.name)
      await upload(new File([new Uint8Array(bytes)], a.name, { type: a.mime }), a.name, a.id)
    }
    if (demo) await restoreDemo(next)
    else {
      await api('restore', next)
      await sync()
    }
  }
  return (
    <section id="import" className="stack">
      <h2>Obsidian & backup</h2>
      <label>
        Preview vault ZIP
        <input
          type="file"
          accept=".zip"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void attempt(() => load(f))
          }}
        />
      </label>
      {preview && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void attempt(() => commit(new FormData(e.currentTarget)))
          }}
        >
          <strong>
            {preview.rows.length} notes · {preview.ignored.length} excluded
          </strong>
          {preview.rows.map((row) => (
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
          <button className="primary">Import selected</button>
        </form>
      )}
      <div className="backup-actions">
        <button
          onClick={() =>
            void attempt(async () =>
              save('Mneme.zip', new Blob([new Uint8Array(await pack(s, download))])),
            )
          }
        >
          Export Markdown ZIP
        </button>
        <button
          onClick={() => save('Mneme.json', new Blob([JSON.stringify({ version: 1, state: s })]))}
        >
          Export JSON backup
        </button>
      </div>
      <label>
        Restore JSON
        <input type="file" accept=".json" onChange={(e) => choose(e.target.files?.[0])} />
      </label>
      <label>
        Companion ZIP
        <input type="file" accept=".zip" onChange={(e) => select(e.target.files?.[0])} />
      </label>
      <button onClick={() => void attempt(restore)}>Restore backup</button>
      <p role="status">{message}</p>
      <div className="backup-actions">
        <button
          onClick={() =>
            void api<string>('token', {})
              .then((token) => prompt('Copy this read-only mirror token now', token))
              .catch((e) => notify(e.message))
          }
        >
          Issue or rotate mirror token
        </button>
        <button
          onClick={() =>
            void api<string>('token', { revoke: true })
              .then(notify)
              .catch((e) => notify(e.message))
          }
        >
          Revoke mirror token
        </button>
      </div>
    </section>
  )
}
