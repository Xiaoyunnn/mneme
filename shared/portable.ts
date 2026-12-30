import { type UnzipFileInfo, unzipSync, zipSync, strFromU8, strToU8 } from 'fflate'
import { parse } from 'yaml'
import {
  type Extract,
  active,
  draft,
  normalize,
  uid,
  type State,
  type Note,
  type Asset,
  type StoredAsset,
} from './core'
export const safe = (name: string) =>
  !!name &&
  !name
    .split('/')
    .some(
      (x: string) =>
        !x ||
        x === '.' ||
        x === '..' ||
        /[\\:*?"<>|\x00-\x1f]/.test(x) ||
        /[ .]$/.test(x) ||
        /^(con|nul|prn|aux|com\d|lpt\d)(\.|$)/i.test(x),
    )
export function path(n: Note) {
  const p =
    n.path ||
    n.folder +
      '/' +
      (n.title || 'Untitled').replace(/[\\/:*?"<>|]/g, '-') +
      '-' +
      n.id.slice(0, 8) +
      '.md'
  return safe(p) ? p : n.id + '.md'
}
export function markdown(n: Note) {
  if (n.path) return n.body
  return (
    '---\nmneme_id: ' +
    n.id +
    '\ntitle: ' +
    JSON.stringify(n.title) +
    '\ntags: ' +
    JSON.stringify(n.tags) +
    '\naliases: ' +
    JSON.stringify(n.aliases) +
    '\n---\n\n' +
    n.body +
    '\n' +
    n.files.map((f: Asset) => '![[' + f.name + ']]').join('\n')
  )
}
export type ImportRow = ReturnType<typeof inspect>['rows'][number]
export function inspect(bytes: Uint8Array, s: State) {
  if (bytes.byteLength > 30000000) throw Error('ZIP exceeds 30 MB')
  let total = 0,
    count = 0
  const ignored: string[] = [],
    warnings: string[] = [],
    seen = new Set<string>()
  const files = unzipSync(bytes, {
    filter: (f: UnzipFileInfo) => {
      if (f.name.endsWith('/')) return false
      if (
        !safe(f.name) ||
        seen.has(normalize(f.name)) ||
        ++count > 1500 ||
        (total += f.originalSize) > 50000000 ||
        f.originalSize > 4000000
      )
        throw Error('Unsafe path, duplicate or expanded size')
      seen.add(normalize(f.name))
      if (
        /(^|\/)(\.|secrets?\b|credentials?\b|passwords?\b)|\.(env|key|pem)$/i.test(f.name) ||
        !/\.(md|png|jpe?g|webp|pdf)$/i.test(f.name)
      ) {
        ignored.push(f.name)
        return false
      }
      return true
    },
  })
  const paths = Object.keys(files)
  const rows = paths
    .filter((p: string) => /\.md$/i.test(p))
    .flatMap((p: string) => {
      const raw = strFromU8(files[p])
      if (
        /#no-sync\b|-----BEGIN .*PRIVATE KEY|(?:^|\s)(?:sk-[a-z0-9_-]{20,}|(?:password|api_key)\s*[:=]\s*\S+)/im.test(
          raw,
        )
      ) {
        ignored.push(p)
        return []
      }
      const front = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
      const meta = front ? parse(front[1], { maxAliasCount: 0 }) || {} : {}
      const strings = (v: unknown) =>
        Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : []
      const data = draft(raw, p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : 'Inbox')
      data.path = p
      data.title = String(meta.title || p.split('/').pop()!.slice(0, -3))
      data.aliases = strings(meta.aliases || meta.alias)
      data.tags = [...new Set([...data.tags, ...strings(meta.tags)])]
      data.allow = data.allow && !meta.private && !data.tags.includes('private')
      if (data.tags.includes('no-sync')) {
        ignored.push(p)
        return []
      }
      const attachments: string[] = []
      for (const match of raw.matchAll(/(!?)\[\[([^\]|#]+)[^\]]*]]|!?\[[^\]]*]\(([^)]+)\)/g)) {
        let target = match[2] || match[3]
        try {
          target = decodeURIComponent(target)
        } catch {
          continue
        }
        if (/^https?:/.test(target)) continue
        const relative = p.split('/').slice(0, -1)
        for (const component of target.split('/')) {
          if (component === '..') relative.pop()
          else if (component !== '.') relative.push(component)
        }
        const found = paths.includes(relative.join('/'))
          ? [relative.join('/')]
          : paths.filter(
              (k: string) =>
                k === target ||
                k.endsWith('/' + target) ||
                k === target + '.md' ||
                k.endsWith('/' + target + '.md'),
            )
        if (found.length !== 1)
          warnings.push(p + ' · ' + (found.length ? 'ambiguous ' : 'missing ') + target)
        else if (!found[0].toLowerCase().endsWith('.md')) attachments.push(found[0])
      }
      const old = s.notes.find((x: Note) => x.path === p || normalize(x.body) === normalize(raw))
      return [
        {
          id: old?.id || uid(),
          old,
          data,
          attachments: [...new Set(attachments)],
          created: Date.parse(meta.created || meta.date) || undefined,
          duplicate: old?.body === raw,
        },
      ]
    })
  return { rows, ignored, warnings, files }
}
export function assets(s: State) {
  return [
    ...new Map(
      [...s.captures, ...s.notes, ...s.notes.flatMap((n: Note) => n.history)]
        .flatMap<StoredAsset>((n: { files: Asset[] }) => n.files)
        .concat(s.extracts?.map((x: Extract) => x.file) ?? [])
        .map((x: StoredAsset) => [x.id, x]),
    ).values(),
  ]
}
export function removedAssets(before: State, after: State) {
  const keep = new Set(assets(after).map((file: StoredAsset) => file.id))
  return assets(before)
    .map((file: StoredAsset) => file.id)
    .filter((id: string) => !keep.has(id))
}
export async function pack(s: State, download: (a: StoredAsset) => Promise<Blob>) {
  const files: Record<string, Uint8Array> = Object.create(null)
  for (const n of s.notes.filter(active)) {
    const p = path(n)
    files[files[p] ? n.id + '.md' : p] = strToU8(markdown(n))
  }
  for (const a of assets(s)) {
    const bytes = new Uint8Array(await (await download(a)).arrayBuffer())
    files['.mneme/' + a.id] = bytes
    if (safe(a.name) && !files[a.name]) files[a.name] = bytes
  }
  return zipSync(files, { level: 5 })
}
export function mime(p: string): Asset['mime'] {
  return p.endsWith('.pdf')
    ? 'application/pdf'
    : p.endsWith('.png')
      ? 'image/png'
      : p.endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg'
}
