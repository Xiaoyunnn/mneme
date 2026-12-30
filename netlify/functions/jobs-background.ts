import { connection } from '../../server/db'
import { authorized } from '../../server/wake'
import { drain } from '../../server/jobs'
export default async function background(req: Request) {
  if (!authorized(req)) return new Response(null, { status: 403 })
  try {
    const store = connection()
    await store.revision()
    await drain(store)
  } catch {
    return new Response(null, { status: 503 })
  }
}
