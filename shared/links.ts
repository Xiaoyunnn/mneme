import type { Note, State } from './core'

export const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
const keyFor = (name: string) => normalize(name.split(/[|#]/)[0].trim().replace(/\.md$/i, ''))

// An ambiguous name is different from a missing target. Never clean it automatically.
export function linkIndex(s: State) {
  const names = new Map<string, Note | null>()
  for (const n of s.notes) {
    if (n.status === 'trash') continue
    const keys = [normalize(n.title), keyFor(n.path), ...n.aliases.map(normalize)]
    for (const key of new Set(keys)) {
      if (key) names.set(key, names.has(key) ? null : n)
    }
  }
  for (const n of s.notes) {
    if (n.status !== 'trash') names.set('mneme:' + n.id, n)
  }
  return (name: string) => {
    let target = names.get(keyFor(name))
    for (let i = 0; target?.merged && i < s.notes.length; i++)
      target = names.get('mneme:' + target.merged)
    return target
  }
}

type Lookup = ReturnType<typeof linkIndex>
export type LinkEdit = { line: number; before: string; after: string; review: boolean }
const sourceLabel = /^(\s*(?:[-*+]\s+)?(?:\*\*)?(?:来源|sources?)\s*(?:\*\*)?[:：](?:\*\*)?\s*)(.+)$/i
const wiki = /(?<!!)(?<!\\)\[\[([^\[\]\n]+)\]\]/g
const barePath = /^(?:[\p{L}\p{N}_.-]+\/)+[\p{L}\p{N}_.-]+$/u
const external = /^(?:[a-z][\w+.-]*:\/\/|mailto:|\/\/|#)/i

// Keep commas and pipes inside links intact. A bare path can refer to an
// unimported source, so its removal requires explicit selection in Settings.
function sourceEdit(line: string, lookup: Lookup, deleted?: Set<string>, preview = false) {
  const match = line.match(sourceLabel)
  if (!match) return
  const parts = match[2].split(
    /(\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s，；、]+|[,，;；、|·]+\s*)/i,
  )
  let review = false,
    changed = false,
    result = '',
    separator = ''
  for (const part of parts) {
    const token = part.trim()
    if (!token || /^[,，;；、|·]+$/.test(token)) {
      if (token || !separator) separator = part
      continue
    }
    const ref = token.match(/^\[\[([^\]]+)\]\]$/)?.[1]
    const path = token.match(/^\[[^\]]+\]\(([^)]+)\)$/)?.[1] ?? token
    if (!ref && !barePath.test(path) && !external.test(path)) return
    const name = ref ?? path
    const target = lookup(name)
    const missing =
      !external.test(name) && (deleted ? !!target && deleted.has(target.id) : target === undefined)
    if (missing && (ref || deleted || preview)) {
      changed = true
      if (!ref && !deleted) review = true
      continue
    }
    if (result) result += separator || ' '
    result += token
    separator = ''
  }
  if (changed) return { after: result ? match[1] + result : '', review }
}

export function linkEdits(body: string, lookup: Lookup, deleted?: Set<string>, preview = false) {
  const edits: LinkEdit[] = []
  let fence = ''
  const frontMatter = body.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0]
  const skip = frontMatter ? frontMatter.trimEnd().split('\n').length : 0
  const lines = body.split(/\r?\n/)
  for (const [line, before] of lines.entries()) {
    if (line < skip) continue
    if (fence) {
      if (before.trim().startsWith(fence) && /^[`~]+$/.test(before.trim())) fence = ''
      continue
    }
    fence = before.match(/^ {0,3}(`{3,}|~{3,})/)?.[1] ?? ''
    if (fence || /^(?: {4}|\t)/.test(before)) continue
    const source = sourceEdit(before, lookup, deleted, preview)
    const after =
      source?.after ??
      before
        .split(/(`+[^`]*`+)/)
        .map((part: string, i: number) =>
          i % 2
            ? part
            : part.replace(wiki, (original: string, name: string) => {
                if (external.test(name)) return original
                const target = lookup(name)
                if (deleted ? !target || !deleted.has(target.id) : target !== undefined) return original
                const [title, alias] = name.split('|')
                return alias || title
              }),
        )
        .join('')
    if (before !== after) edits.push({ line, before, after, review: source?.review ?? false })
  }
  return edits
}

export function applyLinkEdits(body: string, edits: Pick<LinkEdit, 'line' | 'after'>[]) {
  if (!edits.length) return body
  const replacements = new Map(
    edits.map(({ line, after }: Pick<LinkEdit, 'line' | 'after'>) => [line, after]),
  )
  return body
    .split('\n')
    .flatMap((text: string, line: number) => {
      const after = replacements.get(line)
      if (after === undefined) return [text]
      return after ? [after + (text.endsWith('\r') ? '\r' : '')] : []
    })
    .join('\n')
}

export function cleanLinks(body: string, lookup: Lookup, deleted?: Set<string>) {
  return applyLinkEdits(body, linkEdits(body, lookup, deleted))
}
