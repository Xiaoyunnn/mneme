import { createHmac, timingSafeEqual } from 'node:crypto'
import { env, production } from './db'
function signature(time: string) {
  return createHmac('sha256', env.SUPABASE_SECRET_KEY!)
    .update('mneme worker ' + time)
    .digest('hex')
}
export function authorized(req: Request) {
  const time = req.headers.get('x-time') || '',
    key = req.headers.get('x-worker') || ''
  return (
    production() &&
    !!env.SUPABASE_SECRET_KEY &&
    req.method === 'POST' &&
    Math.abs(Date.now() - Number(time)) < 30000 &&
    /^[0-9a-f]{64}$/.test(key) &&
    timingSafeEqual(Buffer.from(key), Buffer.from(signature(time)))
  )
}
export async function wake() {
  if (!production() || !env.APP_URL?.startsWith('https://')) return
  const time = String(Date.now())
  // Await acceptance only. The scheduled function also picks up durable jobs.
  try {
    await fetch(new URL('/.netlify/functions/jobs-background', env.APP_URL), {
      method: 'POST',
      redirect: 'error',
      headers: { 'x-time': time, 'x-worker': signature(time) },
      signal: AbortSignal.timeout(2500),
    })
  } catch {
    /* durable queue remains */
  }
}
