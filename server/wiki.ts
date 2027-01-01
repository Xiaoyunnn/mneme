import { z } from 'zod'
import {
  allowed,
  draft,
  draftSchema,
  inCollection,
  normalize,
  uid,
  type Note,
  type State,
} from '../shared/core'
import { change, enabled, job, type Work } from './db'
import type { Run } from './meter'

export const isWiki = (n: Note) => inCollection(n.folder, 'Wiki')
export const wikiEnabled = (s: State, source: Note) =>
  enabled(s, 'wiki') && !isWiki(source) && !s.prefs.blocked.includes('Wiki')

export function wikiMatch(s: State, title: string) {
  const key = normalize(title)
  return s.notes.filter(
    (n: Note) => isWiki(n) && [n.title, ...n.aliases].some((name: string) => normalize(name) === key),
  )
}

// Local title and alias matches still work with embeddings off and with Chinese text.
type Hit = { id: string; text: string }
export function wikiHits(s: State, source: Note, found: Hit[]) {
  const text = normalize([source.title, ...source.tags, source.body].join(' '))
  const articles = new Map<string, Hit>()
  const other: Hit[] = []
  const wikiIds = new Set<string>()
  for (const n of s.notes) {
    if (!isWiki(n) || !allowed(s, n)) continue
    wikiIds.add(n.id)
    if (
      source.links.includes(n.id) ||
      [n.title, ...n.aliases].some((t: string) => t.trim().length >= 2 && text.includes(normalize(t)))
    ) {
      articles.set(n.id, { id: n.id, text: n.body.slice(0, 900) })
    }
  }
  for (const h of found) {
    if (wikiIds.has(h.id)) articles.set(h.id, h)
    else other.push(h)
  }
  return [...articles.values(), ...other]
}

const comparison = z.object({
  relationship: z.enum(['duplicate', 'complementary', 'conflicting', 'ambiguous', 'unrelated']),
  certain: z.boolean(),
  addition: z.string(),
  quotes: z.string().array(),
})
const creation = z.object({
  certain: z.boolean(),
  title: z.string(),
  markdown: z.string(),
  quote: z.string(),
})

function citation(source: Note) {
  const label = source.title.replace(/[\[\]|\r\n]/g, ' ').trim() || 'Original note'
  return 'Source: [[mneme:' + source.id + '|' + label + ']]'
}

function supported(text: string, evidence: string) {
  const numbers = (s: string) => s.match(/\d+(?:[.,]\d+)*/g) ?? []
  const known = new Set(numbers(evidence))
  return (
    !text.includes('[[') &&
    !/#private\b/i.test(text) &&
    numbers(text).every((value: string) => known.has(value))
  )
}

// Only deduplicate generated prose. Repeated lines in code, tables and lists can be meaningful.
function newParagraphs(text: string, article: string) {
  const previous = normalize(article)
  if (previous.includes(normalize(text))) return ''
  if (/^\s*(?:```|~~~|\||[-*+] |\d+\. )/m.test(text)) return text
  const seen = new Set<string>()
  return text
    .split(/\r?\n\s*\r?\n/)
    .filter((paragraph: string) => {
      const key = normalize(paragraph)
      if (seen.has(key) || previous.includes(key)) return false
      seen.add(key)
      return true
    })
    .join('\n\n')
}

export async function createArticle(s: State, source: Note, run: Run, work: Work[], evidence = source.body) {
  if (!wikiEnabled(s, source) || !allowed(s, source) || source.type !== 'Knowledge') return s
  const out = await run('wiki', { mode: 'create', title: source.title, source: evidence }, creation)
  const title = draftSchema.shape.title.safeParse(out.title.trim()).data ?? source.title
  const markdown = newParagraphs(out.markdown.trim(), '')
  if (!out.certain || !title || !markdown) return s
  if (
    !out.quote.trim() ||
    !source.body.includes(out.quote) ||
    !supported(title + '\n' + markdown, source.body)
  )
    throw Error('Missing evidence')
  // Another capture may have created this topic since organization. Compare against
  // its current version instead of inserting a second article or overwriting it.
  const matches = wikiMatch(s, title)
  if (matches.length) {
    if (matches.length === 1 && allowed(s, matches[0]) && !matches[0].links.includes(source.id))
      work.push(job(s, 'wiki', [matches[0], source]))
    return s
  }
  return change(
    s,
    {
      op: 'save',
      id: uid(),
      v: 0,
      derivedFrom: { id: source.id, v: source.v },
      data: {
        ...draft(markdown + '\n\n' + citation(source), 'Wiki'),
        title,
        tags: source.tags,
        policy: source.policy === 'Never' ? 'Never' : 'Selective',
      },
    },
    uid(),
    'AI',
  )
}

// Place the evidence beside its unique matching passage. Never splice through
// a table, list, code fence or the citation attached to a previous addition.
function insertEvidence(body: string, anchor: string, addition: string) {
  const start = body.indexOf(anchor)
  if (start < 0 || start !== body.lastIndexOf(anchor)) return
  const end = start + anchor.length
  let boundary = body.slice(end).search(/\r?\n(?:[ \t]*\r?\n|#{1,6} )/)
  boundary = boundary === -1 ? body.length : end + boundary
  if ((body.slice(0, boundary).match(/^ {0,3}(?:```|~~~)/gm)?.length ?? 0) % 2) return
  const ref = body.slice(boundary).match(/^\s*Source: \[\[[^\n]+\]\]/)
  if (ref) boundary += ref[0].length
  return body.slice(0, boundary) + '\n\n' + addition + body.slice(boundary)
}

export async function consolidate(s: State, a: Note, b: Note, run: Run) {
  if (!isWiki(a) || !wikiEnabled(s, b) || !allowed(s, a) || !allowed(s, b)) throw Error('Restricted')
  const out = await run(
    'wiki',
    { mode: 'update', title: a.title, article: a.body, source: b.body },
    comparison,
  ).catch((error: unknown) => {
    if (!(error instanceof Error) || error.message !== 'Context limit') throw error
    // A partial article could hide a contradiction. Leave the full comparison to the owner.
    return {
      relationship: 'Article too long · compare manually',
      certain: false,
      quotes: [a.body.slice(0, 500), b.body.slice(0, 500)],
      addition: '',
    }
  })
  if (out.relationship === 'unrelated') return s
  if (
    out.quotes.length !== 2 ||
    ![a, b].every((n: Note, i: number) => out.quotes[i].trim() && n.body.includes(out.quotes[i]))
  )
    throw Error('Missing evidence')
  const addition = out.addition.trim()
  if (
    out.certain &&
    out.relationship === 'complementary' &&
    addition &&
    b.type !== 'Open question' &&
    supported(addition, out.quotes[1])
  ) {
    const fresh = newParagraphs(addition, a.body)
    if (!fresh) return s
    const body = insertEvidence(a.body, out.quotes[0], fresh + '\n\n' + citation(b))
    if (body && draftSchema.shape.body.safeParse(body).success) {
      return change(
        s,
        {
          op: 'save',
          id: a.id,
          v: a.v,
          derivedFrom: { id: b.id, v: b.v },
          data: { ...a, body },
        },
        uid(),
        'AI',
      )
    }
  }
  return {
    ...s,
    suggestions: [
      ...s.suggestions.filter((p: State['suggestions'][number]) => p.a !== a.id || p.b !== b.id),
      {
        a: a.id,
        b: b.id,
        av: a.v,
        bv: b.v,
        reason: out.relationship,
        quotes: out.quotes,
        proposal: addition || b.body,
      },
    ],
  }
}
