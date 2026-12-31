import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { searchText, type Note } from '../shared/core'
import { hash } from './db'

const markdown = unified().use(remarkParse).use(remarkGfm)
const limit = 1400
const length = (text: string) => Array.from(text).length

// Keep the original Markdown, including the indentation and blank lines inside
// lists, tables and code. Break oversized blocks near lines or sentence ends.
function split(text: string, size: number) {
  const chars = Array.from(text)
  const parts: string[] = []
  let start = 0
  while (chars.length - start > size) {
    let end = start + size
    for (const boundary of [/\n/, /[。！？.!?]/, /\s/]) {
      let i = end
      while (i > start + size / 2 && !boundary.test(chars[i - 1])) i--
      if (i > start + size / 2) {
        end = i
        break
      }
    }
    parts.push(chars.slice(start, end).join(''))
    start = end
  }
  parts.push(chars.slice(start).join(''))
  return parts
}

export function chunks(n: Note) {
  const result: string[] = []
  const headings: string[] = []
  let metadata = [n.title, ...n.aliases, ...n.tags].filter(Boolean).join('\n')
  let prefix = ''
  let body = ''
  let lastHeading = false
  function flush() {
    if (body.trim()) result.push(prefix + body)
    body = ''
  }
  function add(block: string) {
    if (!block.trim()) return
    if (body && length(prefix + body + '\n\n' + block) <= limit) {
      body += '\n\n' + block
      return
    }
    flush()
    const path = headings.filter(Boolean).join('\n')
    prefix = path ? path + '\n\n' : ''
    if (metadata) {
      const first = metadata + '\n'
      // When the block already needs splitting, keep its first lines with
      // the title so the primary embedding represents actual note content.
      if (
        length(first + prefix + block) <= limit ||
        (length(prefix + block) > limit && length(first + prefix) <= limit / 2)
      )
        prefix = first + prefix
      else result.push(...split(metadata, limit))
      metadata = ''
    }
    // Pathological heading paths must still leave space for the actual passage.
    if (length(prefix) > limit / 2 && length(prefix + block) > limit) {
      result.push(...split(prefix, limit))
      prefix = ''
    }
    const pieces = split(block, limit - length(prefix))
    body = pieces.pop()!
    for (const piece of pieces) {
      result.push(prefix + piece)
      if (length(path) + 2 <= limit / 2) prefix = path ? path + '\n\n' : ''
    }
  }
  for (const node of markdown.parse(n.body).children) {
    const raw = n.body.slice(node.position!.start.offset, node.position!.end.offset)
    if (node.type === 'heading') {
      flush()
      if (lastHeading && node.depth <= headings.length) addHeading()
      headings.length = node.depth
      headings[node.depth - 1] = raw
      lastHeading = true
    } else {
      add(raw)
      lastHeading = false
    }
  }
  if (lastHeading) addHeading()
  flush()
  if (metadata) result.push(...split(metadata, limit))
  return result

  function addHeading() {
    const heading = headings.pop()!
    add(heading)
    flush()
  }
}

export type RankedPassage = {
  id: string
  part: number | null
  score: number
  digest: string | null
}

// A previous index used blank-line boundaries. Match its exact stored input
// until this note has been reindexed, including during a partial rebuild.
export function indexedText(n: Note, row: RankedPassage, parts: string[]) {
  if (row.part === null) return
  const text = parts[row.part]
  if (!row.digest || (text && hash(text) === row.digest)) return text
  const original = searchText(n)
    .split(/\n\n+/)
    .flatMap((s) => s.match(/[\s\S]{1,1400}/gu) || [])[row.part]
  if (original && hash(original) === row.digest) return original
}
