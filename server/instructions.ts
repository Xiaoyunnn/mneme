import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Feature } from './db'

const prompts = {
  organize: 'ingest',
  classify: 'classify',
  vision: 'vision',
  ocr: 'ocr',
  wiki: 'lint',
  ask: 'query',
  cards: 'review-cards',
  feedback: 'review-cards',
} satisfies Record<Exclude<Feature, 'index'>, string>

async function instructions(name: string) {
  const root = process.env.LAMBDA_TASK_ROOT || process.cwd()
  const text = (await readFile(join(root, 'server', 'prompts', name + '.md'), 'utf8')).trim()
  if (!text) throw Error('Empty Mneme instructions')
  return text
}

export async function instructionsFor(feature: Feature, content?: unknown) {
  if (feature === 'index') throw Error('Embeddings do not use chat instructions')
  const [shared, task] = await Promise.all([instructions('shared'), instructions(prompts[feature])])
  const telegram =
    feature === 'organize' &&
    content &&
    typeof content === 'object' &&
    'task' in content &&
    typeof content.task === 'string' &&
    content.task.startsWith('telegram-')
  return [
    shared,
    task,
    ...(telegram ? [await instructions('telegram-ingest')] : []),
    `Perform only the ${feature} task. Return JSON matching the supplied schema.`,
  ].join('\n\n')
}
