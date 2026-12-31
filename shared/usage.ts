import { z } from 'zod'
import { day } from './core'

const tokens = z.int32().nonnegative()
export const resolution = z
  .strictObject({
    key: z.string().min(1),
    outcome: z.enum(['settled', 'failed', 'unbilled']),
    input: tokens,
    cached: tokens,
    output: tokens,
    reasoning: tokens,
  })
  .refine((x) => x.cached <= x.input && x.reasoning <= x.output)
  .refine((x) => (x.input + x.output === 0) === (x.outcome === 'unbilled'))
export type Resolution = z.infer<typeof resolution>

export type Row = {
  reservation?: string
  at: string
  feature: string
  version: string
  status: string
  attempt: number
  held: number
  spent: number
  input: number
  output: number
  cached: number
}
export function totals(rows: Row[]) {
  const initial = {
    held: 0,
    spent: 0,
    blocks: 0,
    failed: 0,
    retries: 0,
    attempts: 0,
    input: 0,
    output: 0,
    cached: 0,
    embedding: 0,
    notes: 0,
  }
  return rows.reduce((acc: typeof initial, x: Row) => {
    acc.spent += Number(x.spent)
    acc.held += Number(x.held)
    if (x.status.startsWith('block')) acc.blocks++
    else {
      acc.attempts++
      if (x.attempt) acc.retries++
      if (x.status === 'failed') acc.failed++
    }
    if (x.feature === 'index') acc.embedding += x.input
    else {
      acc.input += x.input
      acc.output += x.output
      acc.cached += x.cached
    }
    if (x.feature === 'organize' && x.status === 'settled') acc.notes++
    return acc
  }, initial)
}
export const money = (n: number) => '$' + (n / 1e9).toFixed(6).replace(/0{1,4}$/, '')
export function period(rows: Row[], now: number = Date.now()) {
  const date = day(now),
    first = date.slice(0, 8) + '01'
  const midnight = (d: string) => Date.parse(d + 'T00:00:00+08:00')
  const start = midnight(first),
    todayStart = midnight(date)
  const next = new Date(first)
  next.setUTCMonth(next.getUTCMonth() + 1)
  const reset = next.toISOString().slice(0, 10)
  const end = midnight(reset)
  const monthRows: Row[] = [],
    todayRows: Row[] = []
  for (const row of rows) {
    const at = Date.parse(row.at)
    if (at >= start && at < end) monthRows.push(row)
    if (at >= todayStart && at < todayStart + 86400000) todayRows.push(row)
  }
  const month = totals(monthRows)
  return {
    date,
    first,
    month,
    today: totals(todayRows),
    reset,
    tomorrow: day(now + 86400000),
    projection:
      now - start < 86400000 || !month.attempts ? null : (month.spent * (end - start)) / (now - start),
  }
}
