import { z } from 'zod'
import { normalize } from '../shared/links'
import { hash } from './db'
import { ModelResponseError } from './job-errors'
import type { Run } from './meter'

// The user message is JSON inside the serialized chat request. Budget for both
// layers of escaping, leaving room for the system prompt and response schema.
export const inputBytes = (value: unknown) =>
  Buffer.byteLength(JSON.stringify(JSON.stringify(value)))
const sectionBytes = 4200
const outlineSchema = z.object({ headings: z.array(z.string()) })
const sectionSchema = z.object({
  blocks: z.array(z.object({ topic: z.number().int(), markdown: z.string() })),
})
type Block = z.infer<typeof sectionSchema>['blocks'][number]
export type TelegramDraft = {
  source: string
  headings: string[]
  sections: Block[][]
  count: number
  incomplete?: boolean
}

export function excerpt(text: string, limit: number, fromEnd = false) {
  const slice = (size: number) => (fromEnd ? text.slice(text.length - size) : text.slice(0, size))
  let low = 0,
    high = Math.min(text.length, limit)
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (inputBytes(slice(mid)) <= limit) low = mid
    else high = mid - 1
  }
  const result = slice(low)
  return fromEnd ? result.replace(/^[\uDC00-\uDFFF]/, '') : result.replace(/[\uD800-\uDBFF]$/, '')
}

// Use distributed excerpts only for planning and metadata. Every passage is
// processed in full when writing the actual note.
export function sample(text: string, limit: number) {
  if (inputBytes(text) <= limit) return text
  const parts = []
  for (let i = 0; i < 7; i++) {
    let offset = Math.floor((text.length * i) / 8)
    if (/[\uDC00-\uDFFF]/.test(text[offset])) offset++
    parts.push(excerpt(text.slice(offset), Math.floor(limit / 8) - 12))
  }
  parts.push(excerpt(text, Math.floor(limit / 8) - 12, true))
  return parts.join('\n…\n')
}

export function telegramSections(text: string) {
  const sections: string[] = []
  let start = 0
  const fences = text.matchAll(/```[\s\S]*?```/g)
  let fence = fences.next().value
  while (start < text.length) {
    const chunk = excerpt(text.slice(start), sectionBytes)
    let end = start + chunk.length
    if (end < text.length) {
      for (const pattern of [/\n\n/g, /\n/g, /[。！？]|[.!?]\s/g, /\s/g]) {
        const last = [...chunk.matchAll(pattern)].at(-1)
        if (last && last.index >= chunk.length / 2) {
          end = start + last.index + last[0].length
          break
        }
      }
    }
    while (fence && fence.index + fence[0].length <= end) fence = fences.next().value
    if (fence && fence.index < end)
      end = fence.index > start ? fence.index : start + fence[0].length
    sections.push(text.slice(start, end))
    start = end
  }
  return sections
}

// Assign topic numbers only after cleanup so every passage sees the same list.
function outlineHeadings(labels: string[]) {
  const seen = new Set<string>()
  const headings: string[] = []
  for (const label of labels) {
    const heading = label.trim().replace(/^#{1,6}\s+/, '').replace(/\s+/g, ' ').trim()
    const key = normalize(heading)
    if (!key || seen.has(key)) continue
    seen.add(key)
    headings.push(heading)
  }
  // A partial outline can misclassify the remaining passages. Without an
  // outline all blocks stay in source order, including out-of-range topics.
  return inputBytes(headings) <= 3500 ? headings : []
}

// Advance by at most one metered request per worker lease. No candidate note
// text or collection labels are carried across checkpoints.
export async function organizeTelegram(run: Run, body: string, draft?: TelegramDraft) {
  const source = hash(body)
  const parts = telegramSections(body)
  if (draft && (draft.source !== source || draft.count !== parts.length))
    throw Error('Permissions or version changed')
  if (!draft) {
    const outline = await run(
      'organize',
      {
        task: 'telegram-outline',
        excerpts: sample(body, 11000),
      },
      outlineSchema,
    ).catch((error: unknown) => {
      // The outline is optional. Permission, budget and provider failures still stop the job.
      if (!(error instanceof ModelResponseError)) throw error
      return { headings: [] }
    })
    const headings = outlineHeadings(outline.headings)
    return { source, headings, sections: [] as Block[][], count: parts.length }
  }
  const index = draft.sections.length
  if (index < parts.length) {
    const text = parts[index]
    let blocks: Block[]
    let incomplete = draft.incomplete
    if (!text.trim() || inputBytes(text) > sectionBytes || /^```[\s\S]*?```$/.test(text)) {
      // Keep an oversized fenced block intact without asking the model to copy it.
      blocks = [{ topic: draft.sections.at(-1)?.at(-1)?.topic ?? 0, markdown: text }]
    } else {
      const result = await run(
        'organize',
        {
          task: 'telegram-section',
          headings: draft.headings,
          section: index + 1,
          total: parts.length,
          text,
        },
        sectionSchema,
      ).catch((error: unknown) => {
        if (!(error instanceof ModelResponseError)) throw error
        return { blocks: [] }
      })
      blocks = result.blocks
      if (!blocks.length || blocks.some((b) => !b.markdown.trim())) {
        incomplete = true
        blocks = [{ topic: draft.sections.at(-1)?.at(-1)?.topic ?? 0, markdown: text }]
      }
    }
    return { ...draft, incomplete, sections: [...draft.sections, blocks] }
  }
  const groups = Array.from({ length: draft.headings.length + 1 }, () => [] as string[])
  for (const block of draft.sections.flat()) {
    const topic = block.topic >= 0 && block.topic < groups.length ? block.topic : 0
    groups[topic].push(block.markdown)
  }
  return groups
    .flatMap((blocks, topic) => {
      if (!blocks.length) return []
      const heading = draft.headings[topic - 1]?.trim()
      return heading ? ['## ' + heading, ...blocks] : blocks
    })
    .join('\n\n')
}
