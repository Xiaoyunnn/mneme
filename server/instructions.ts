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

export async function instructionsFor(feature: Feature) {
  if (feature === 'index') throw Error('Embeddings do not use chat instructions')
  const [shared, task] = await Promise.all([instructions('shared'), instructions(prompts[feature])])
  return [
    shared,
    task,
    `Perform only the ${feature} task. Return JSON matching the supplied schema.`,
  ].join('\n\n')
}
