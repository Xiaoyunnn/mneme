import { type UnzipFileInfo, unzipSync } from 'fflate'
import { assets, inspect, mime, pack } from '../shared/portable'
import { schema, uid, type Asset } from '../shared/core'
import { state as s, send, demo, download, upload, storeFile, api, sync, restoreDemo } from './store'

export function previewVault(bytes: ArrayBuffer) {
  return inspect(new Uint8Array(bytes), s)
}

export async function exportVault() {
  return new Blob([new Uint8Array(await pack(s, download))])
}

export async function importVault(preview: ReturnType<typeof inspect>, form: FormData) {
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
}

export async function restoreVault(contents: string, zip: File) {
  if (!demo && s.notes.length) throw Error('Use an empty library for backup restore')
  const json = JSON.parse(contents)
  if (json.version !== 1) throw Error('Unsupported format')
  const next = schema.parse(json.state)
  delete next.organizationReviews
  delete next.cardReviews
  delete next.pendingAppends
  delete next.telegramBatch
  delete next.prefs.webExtract
  delete next.prefs.notifyCapture
  let size = 0
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()), {
    filter: (f: UnzipFileInfo) => {
      if ((size += f.originalSize) > 100000000) throw Error('Backup too large')
      return f.name.startsWith('.mneme/')
    },
  })
  for (const a of assets(next)) {
    const bytes = files['.mneme/' + a.id]
    if (!bytes || bytes.length !== a.size) throw Error('Missing attachment ' + a.name)
    const file = new File([new Uint8Array(bytes)], a.name, { type: a.mime })
    if (a.mime === 'text/plain') await storeFile(a.id, file)
    else await upload(file, a.name, a.id)
  }
  if (demo) await restoreDemo(next)
  else {
    await api('restore', next)
    await sync()
  }
}
