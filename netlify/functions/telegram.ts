import type { State } from '../../shared/core'
import { wake } from '../../server/wake'
import { type Work, connection, production, env } from '../../server/db'
import { receive, valid } from '../../server/telegram'
export default async function handler(req: Request) {
  if (
    !production() ||
    env.TELEGRAM_ENABLED !== 'true' ||
    !env.TELEGRAM_BOT_TOKEN ||
    req.method !== 'POST' ||
    !req.url.startsWith('https:')
  )
    return new Response(null, { status: 403 })
  try {
    const text = await req.text()
    if (text.length > 100000) return new Response(null, { status: 413 })
    const u = JSON.parse(text)
    if (!valid(u, req.headers.get('x-telegram-bot-api-secret-token') || ''))
      return new Response(null, { status: 403 })
    const store = connection()
    const bot = env.TELEGRAM_BOT_TOKEN.split(':')[0]
    const key = 'tg:' + bot + ':' + u.update_id
    const { data } = await store.db
      .from('jobs')
      .select('key')
      .eq('owner', store.o)
      .eq('key', key)
      .maybeSingle()
    if (!data) await store.mutate((s: State, work: Work[]) => receive(s, u, work, bot))
    if (!data) await wake()
    return new Response('ok')
  } catch {
    return new Response(null, { status: 503 })
  }
}
