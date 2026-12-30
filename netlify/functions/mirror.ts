import { connection, env, hash, files } from '../../server/db'
import { type Note, type Asset, active } from '../../shared/core'
import { path, markdown } from '../../shared/portable'
export default async function handler(req: Request) {
  const deny = new Response(null, { status: 403 })
  if (req.method !== 'GET' || env.MIRROR_ENABLED !== 'true') return deny
  try {
    const store = connection(),
      { o, db } = store
    const { data } = await db
      .from('mirror_keys')
      .select('owner')
      .eq('owner', o)
      .eq('digest', hash(req.headers.get('authorization')?.replace(/^Bearer /, '') || ''))
      .single()
    if (!data) return deny
    const { s, rev } = await store.read()
    const q = new URL(req.url).searchParams,
      headers = { 'cache-control': 'private,no-store' }
    const entries = s.notes.filter(active)
    const file = q.get('file')
    if (file && entries.some((n: Note) => n.files.some((f: Asset) => f.id === file)))
      return new Response(await files(store, file), { headers })
    const cursor = Number(q.get('cursor') || 0)
    const { data: changes, error } = await db
      .from('changes')
      .select('id')
      .eq('owner', o)
      .gt('rev', cursor)
      .lte('rev', rev)
    if (error) throw Error()
    const live = entries.flatMap((n: Note) => [n.id, ...n.files.map((f: Asset) => f.id + ':asset')])
    return Response.json(
      {
        cursor: rev,
        live,
        items: entries
          .filter(
            (n: Note) =>
              !cursor || changes.length >= 1000 || changes.some((x: { id: string }) => x.id === n.id),
          )
          .flatMap((n: Note) => [
            { id: n.id, path: path(n), text: markdown(n) },
            ...n.files.map((f: Asset) => ({ id: f.id + ':asset', path: f.name, file: f.id })),
          ]),
      },
      { headers },
    )
  } catch {
    return deny
  }
}
