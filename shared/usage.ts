import { day } from './core'
export type Row = {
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
  return rows.reduce(
    (acc, x) => {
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
    },
    {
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
    },
  )
}
export const money = (n: number) => '$' + (n / 1e9).toFixed(6).replace(/0{1,4}$/, '')
export function period(rows: Row[], now = Date.now()) {
  const date = day(now),
    first = date.slice(0, 8) + '01'
  const start = Date.parse(first + 'T00:00:00+08:00')
  const next = new Date(first)
  next.setUTCMonth(next.getUTCMonth() + 1)
  const reset = next.toISOString().slice(0, 10)
  const month = totals(rows.filter((x) => day(Date.parse(x.at)).startsWith(date.slice(0, 7))))
  const today = totals(rows.filter((x) => day(Date.parse(x.at)) === date))
  return {
    date,
    first,
    month,
    today,
    reset,
    tomorrow: day(now + 86400000),
    projection:
      now - start < 86400000 || !month.attempts
        ? null
        : (month.spent * (Date.parse(reset + 'T00:00:00+08:00') - start)) / (now - start),
  }
}
