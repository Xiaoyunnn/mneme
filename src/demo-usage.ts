import type { Usage } from './usage'
import type { Row } from '../shared/usage'

// Synthetic ledger for the loopback demo. No account, network or persistent writes.
export function sampleUsage(): Usage {
  const prices = [
    {
      version: 'sample-mini',
      model: 'Example Mini',
      input: 750,
      cached: 75,
      output: 4500,
      verified: true,
    },
    {
      version: 'sample-pro',
      model: 'Example Pro',
      input: 2500,
      cached: 250,
      output: 15000,
      verified: true,
    },
    {
      version: 'sample-embed',
      model: 'Example Embed',
      input: 20,
      cached: 20,
      output: 0,
      verified: true,
    },
  ]
  const now = Date.now()
  const rows: Row[] = []
  for (let i = 0; i < 28; i++) {
    const at = new Date(now - i * 86400000).toISOString()
    function add(
      feature: string,
      route: number,
      input: number,
      output: number,
      cached: number = 0,
      attempt: number = 0,
    ) {
      const p = prices[route]
      const spent = (input - cached) * p.input + cached * p.cached + output * p.output
      rows.push({
        at,
        feature,
        version: p.version,
        status: 'settled',
        attempt,
        input,
        output,
        cached,
        spent,
        held: 0,
      })
    }
    for (let j = 0; j < 3 + ((i * 7 + 5) % 11); j++) {
      add('organize', 0, 4800, 1100, 2000)
      add('index', 2, 3200, 0)
      if (j % 2 === 0) add('ask', 1, 7600, 1200, 2000, Number(!i && !j))
      if (j % 3 === 0) add('vision', 0, 2600, 800)
    }
  }
  const empty = { at: rows[0].at, attempt: 0, input: 0, cached: 0, output: 0, spent: 0, held: 0 }
  rows.push(
    { ...empty, feature: 'ask', version: prices[1].version, status: 'failed' },
    { ...empty, feature: 'ocr', version: prices[0].version, status: 'pending', held: 24000000 },
    { ...empty, feature: 'cards', version: prices[0].version, status: 'block daily' },
  )
  return {
    server: true,
    telegram: true,
    mirror: false,
    prices,
    rows,
    routes: {
      light: prices[0].model,
      standard: prices[0].model,
      advanced: prices[1].model,
      vision: prices[0].model,
      embed: prices[2].model,
    },
    limits: { daily: 1, monthly: 10, attempts: 100 },
    jobs: [
      {
        key: 'sample-1',
        kind: 'delivery',
        status: 'failed',
        tries: 3,
        elapsed_ms: 1400,
        last_step: 'Prepared Telegram message',
        error: 'Telegram sendMessage 400 · Bad Request: chat not found',
      },
      {
        key: 'sample-2',
        kind: 'ai',
        feature: 'index',
        status: 'running',
        tries: 1,
        elapsed_ms: 32000,
        last_step: 'Indexed 7 of 12 passages',
      },
      { key: 'sample-3', kind: 'ai', feature: 'organize', status: 'ready' },
    ],
  }
}
