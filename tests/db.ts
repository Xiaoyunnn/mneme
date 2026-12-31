import pg from 'pg'
import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { receive, daily, finishTelegramBatch } from '../server/telegram'
import type { Work } from '../server/db'
import { prepare } from '../scripts/initial-import'
import { pack } from '../shared/portable'
import { seed } from '../shared/seed'
import { type Note, uid, allowed, searchText, dispatch, current, schema } from '../shared/core'
// Always create a fresh ephemeral database on the loopback test port.
const connect = async (database: string) => {
  const c = new pg.Client({
    host: '127.0.0.1',
    port: 55439,
    user: 'postgres',
    password: 'mneme-local-only',
    database,
  })
  await c.connect()
  return c
}
const db = 'mneme_' + uid().replaceAll('-', '')
const root = await connect('postgres')
await root.query('create database ' + db)
const a = await connect(db),
  b = await connect(db)
try {
  for (const name of ['anon', 'authenticated', 'service_role'])
    if (!(await a.query('select 1 from pg_roles where rolname=$1', [name])).rowCount)
      await a.query('create role ' + name)
  await a.query(`create schema extensions;create schema auth;create schema storage;
create table auth.users(id uuid primary key,email_confirmed_at timestamptz,raw_app_meta_data jsonb,deleted_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
create table storage.objects(bucket_id text,name text);
alter table storage.objects enable row level security;
grant usage on schema auth,storage,extensions to anon,authenticated;
grant select,insert on storage.objects to authenticated;`)
  for (const file of readdirSync('supabase/migrations').sort())
    await a.query(readFileSync('supabase/migrations/' + file, 'utf8'))
  const bucket = await a.query(
    "select public, allowed_mime_types from storage.buckets where id='attachments'",
  )
  assert.equal(bucket.rows[0].public, false)
  assert(bucket.rows[0].allowed_mime_types.includes('text/plain'))
  assert.equal(
    (await a.query('select count(*) from prices where vision_max_tokens is not null')).rows[0].count,
    '0',
  )
  const o = uid(),
    other = uid(),
    s = seed()
  s.prefs.ai = s.prefs.ask = s.prefs.index = true
  s.prefs.daily = 10
  await a.query('insert into auth.users(id) values($1),($2)', [o, other])
  await a.query('insert into vault(owner) values($1)', [o])
  const projection = s.notes.map((n: Note) => ({
    id: n.id,
    v: n.v,
    content: searchText(n),
    permitted: allowed(s, n),
  }))
  const commit = () =>
    a.query("select commit_vault($1,0,$2,$3,'[]') ok", [o, s, JSON.stringify(projection)])
  assert((await commit()).rows[0].ok)
  assert(!(await commit()).rows[0].ok)
  const vec = JSON.stringify([1, ...Array(1535).fill(0)])
  await a.query("select save_chunk($1,$2,1,0,'embed','h',$3)", [o, s.notes[0].id, vec])
  await a.query('begin')
  await a.query('update documents set v=2 where owner=$1 and id=$2', [o, s.notes[0].id])
  assert.equal((await a.query('select v from chunks')).rows[0].v, 2)
  await a.query("update documents set v=3,content='Changed' where owner=$1 and id=$2", [
    o,
    s.notes[0].id,
  ])
  assert.equal((await a.query('select v from chunks')).rows[0].v, 2)
  await a.query('rollback')
  await a.query("select save_chunk($1,$2,1,1,'embed','second',$3,2)", [o, s.notes[0].id, vec])
  const similar = await a.query(
    "select * from find_notes($1,'different wording',$2,'embed',true,5) where id=$3",
    [o, vec, s.notes[0].id],
  )
  assert.deepEqual(similar.rows.map(r => r.digest), ['h', 'second'])
  await a.query("select save_chunk($1,$2,1,0,'embed','grouped',$3,1)", [o, s.notes[0].id, vec])
  assert.deepEqual((await a.query('select hash from chunks')).rows, [{ hash: 'grouped' }])
  for (const [q, v] of [
    ['游泳', null],
    ['different wording', vec],
    ['time & sales', null],
  ])
    assert((await a.query("select * from find_notes($1,$2,$3,'embed',true)", [o, q, v])).rowCount)
  await a.query("insert into storage.objects values('attachments',$1)", [o + '/image'])
  await a.query('set role anon')
  await assert.rejects(a.query('select * from vault'))
  await a.query('set role authenticated')
  for (const id of [other, o]) {
    await a.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
    for (const table of ['vault', 'storage.objects'])
      assert.equal((await a.query('select * from ' + table)).rowCount, id === o ? 1 : 0)
    await assert.rejects(a.query('delete from vault'))
    await assert.rejects(a.query("select find_notes($1,'x',null,'x',false)", [o]))
    await assert.rejects(a.query("select find_notes($1,'x',null,'x',false,5)", [o]))
    await assert.rejects(a.query('select claim($1)', [o]))
    await assert.rejects(a.query("select update_job($1,'job',$2,'{}')", [o, uid()]))
  }
  await a.query('reset role;update prices set verified=true')
  const reserve = async (client: pg.Client, k: string, amount: number, daily: number = 1e10) =>
    (
      await client.query(
        "select reserve($1,$2,'ask','terra1',0,$3,10000000000,$4,expected=>1) status",
        [o, k, amount, daily],
      )
    ).rows[0].status
  await a.query(
    `insert into ledger(owner,key,feature,version,attempt,held,spent,status)
     select $1,'prior-'||i,'ask','terra1',0,0,1,'settled' from generate_series(1,100) i`,
    [o],
  )
  // Simulate an upgrade with an old preference and a blocked retry key.
  await a.query("update vault set body=jsonb_set(body,'{prefs,attempts}','100') where owner=$1", [o])
  await a.query(
    `insert into ledger(owner,key,feature,version,attempt,held,status)
     values($1,'request-101','ask','terra1',0,0,'block attempts')`,
    [o],
  )
  await a.query(readFileSync('supabase/migrations/20261230000300_spending_limits.sql', 'utf8'))
  assert.equal(await reserve(a, 'request-101', 1), 'pending')
  assert.equal(await reserve(a, 'request-101', 1), 'duplicate')
  assert.equal((await a.query("select from ledger where status='block attempts'")).rowCount, 1)
  assert.equal(await reserve(a, 'daily-after-101', 1, 101), 'block daily')
  const legacy = await a.query(
    "select reserve($1,'legacy','ask','terra1',0,1,10000000000,10000000000,1,1) status",
    [o],
  )
  assert.equal(legacy.rows[0].status, 'pending')
  await a.query("update ledger set at=now()-interval '2 months'")
  await a.query(
    "insert into ledger(owner,key,feature,version,attempt,held,spent,status) values($1,'past','ask','terra1',0,0,9950000000,'settled')",
    [o],
  )
  const race = await Promise.all([reserve(a, 'a', 4e7), reserve(b, 'b', 4e7)])
  assert.deepEqual(race.sort(), ['block monthly', 'pending'])
  assert.equal(await reserve(a, 'exact', 1e7), 'pending')
  assert.equal(await reserve(a, 'over', 1), 'block monthly')
  assert.equal(await reserve(a, 'exact', 1e7), 'duplicate')
  const settle = async () =>
    (await b.query("select settle($1,'exact',4000,0,500,0,false) ok", [o])).rows[0].ok
  assert(await settle())
  assert(!(await settle()))
  assert.equal((await a.query("select spent from ledger where key='exact'")).rows[0].spent, '6500000')
  assert.equal(await reserve(a, 'daily', 1, 1), 'block daily')
  await a.query(
    "update ledger set at=date_trunc('month',now() at time zone 'Asia/Singapore') at time zone 'Asia/Singapore'-interval '1 second'",
  )
  assert.equal(await reserve(a, 'new', 1), 'pending')
  await a.query(
    "select settle(owner,key,4000,0,500,0,false) from ledger where status='pending' and key<>'new'",
  )
  assert.equal(await reserve(a, 'remaining', 1, 2), 'pending')
  s.prefs.telegram = s.prefs.delivery = true
  const update = {
    message: { text: '日线成交量', date: 1700000000 },
    update_id: 33,
  } as unknown as Parameters<typeof receive>[1]
  const work: Work[] = []
  const first = receive(s, update, work, 'fixture')
  const save = async (state: typeof s, base: number, work: Work[]) => {
    const docs = state.notes.map((n: Note) => ({
      id: n.id,
      v: n.v,
      content: searchText(n),
      permitted: allowed(state, n),
    }))
    return (
      await a.query('select commit_vault($1,$2,$3,$4,$5) ok', [
        o,
        base,
        state,
        JSON.stringify(docs),
        JSON.stringify(work),
      ])
    ).rows[0].ok
  }
  assert(await save(first, 1, work))
  assert(await save(receive(first, update, work, 'fixture'), 2, work))
  const read = async () => schema.parse((await a.query('select body from vault')).rows[0].body)
  const pending = await read()
  assert.equal(pending.captures.length, s.captures.length)
  assert.deepEqual(pending.telegramBatch?.parts.map((part) => part.raw), ['日线成交量'])
  const captured = finishTelegramBatch(pending, [], pending.telegramBatch!.token)
  assert.equal(captured.captures.length, s.captures.length + 1)
  const session = dispatch(captured, { op: 'start', id: uid(), extra: false })
  const tasks = daily(session, Date.parse('2026-12-28T00:00Z'))
  assert(await save(session, 2, tasks))
  const graded = dispatch(session, {
    op: 'grade',
    id: current(session)!.id,
    v: 1,
    rating: 3,
    session: session.session!.id,
  })
  assert(await save(graded, 3, tasks))
  assert.equal((await a.query('select * from jobs')).rowCount, 2)
  const take = async () => (await a.query('select * from claim($1)', [o])).rows[0]
  const firstClaim = await take()
  const secondClaim = await take()
  assert.notEqual(firstClaim.key, secondClaim.key)
  assert.equal(await take(), undefined)
  const report = async (token: string, patch: object, owner: string = o) =>
    (await b.query('select update_job($1,$2,$3,$4) ok', [owner, firstClaim.key, token, patch])).rows[0]
      .ok
  await a.query(
    `update jobs set started_at=now()-interval '30 seconds',
    lease=now()+interval '2 seconds' where key=$1`,
    [firstClaim.key],
  )
  assert.equal(await report(firstClaim.claim_id, {}, other), false)
  assert(
    await report(firstClaim.claim_id, {
      step: 'Indexed 1 of 4 passages',
      payload: { cursor: { next: 1 } },
    }),
  )
  assert(await report(firstClaim.claim_id, {}))
  const jobProgress = (
    await a.query(
      `select *, lease>now()+interval '80 seconds' renewed
      from jobs where key=$1`,
      [firstClaim.key],
    )
  ).rows[0]
  assert(jobProgress.renewed)
  assert(jobProgress.elapsed_ms >= 30000)
  assert.equal(jobProgress.last_step, 'Indexed 1 of 4 passages')
  const expire = () =>
    a.query("update jobs set lease=now()-interval '2 minutes' where key=$1", [firstClaim.key])
  await expire()
  assert.equal(await report(firstClaim.claim_id, {}), false)
  const reclaimed = await take()
  assert.equal(reclaimed.payload.cursor.next, 1)
  assert.equal(reclaimed.tries, 2)
  assert.equal(await report(firstClaim.claim_id, { status: 'done', payload: null }), false)
  assert(await report(reclaimed.claim_id, { status: 'ready' }))
  const resumed = await take()
  assert.equal(resumed.tries, 1)
  assert.equal(await report(firstClaim.claim_id, {}), false)
  for (const tries of [2, 3]) {
    await expire()
    assert.equal((await take()).tries, tries)
  }
  await expire()
  assert.equal(await take(), undefined)
  const failed = (await a.query('select * from jobs where key=$1', [firstClaim.key])).rows[0]
  assert.equal(failed.status, 'failed')
  assert.equal(failed.error, 'Lease expired')
  assert.equal(failed.last_step, jobProgress.last_step)
  assert.equal(failed.claim_id, null)
  await a.query("update jobs set status='ready', tries=0, lease=now() where key=$1", [firstClaim.key])
  const manual = await take()
  assert.equal(manual.payload.cursor.next, 1)
  assert(await report(manual.claim_id, { status: 'ready', error: 'Database unavailable' }))
  assert.equal(await take(), undefined)
  await expire()
  const retry = await take()
  assert.equal(retry.tries, 2)
  assert(await report(retry.claim_id, { status: 'done', payload: null, step: 'Finished' }))
  assert.equal(await report(retry.claim_id, {}), false)
  const done = (await a.query('select * from jobs where key=$1', [firstClaim.key])).rows[0]
  assert.equal(done.payload, null)
  assert.equal(done.status, 'done')
  assert.equal(done.last_step, 'Finished')
  assert.equal(done.error, null)
  const backup = await read()
  const indexed = backup.notes.find(n => n.id === s.notes[0].id)!
  const hidden = dispatch(backup, {
    op: 'save',
    id: indexed.id,
    v: 1,
    data: { ...indexed, allow: false },
  })
  await a.query(
    "insert into jobs(owner,key,kind,payload) values ($1,'scan','extract',$2),($1,'digest','ai',$3)",
    [
      o,
      { id: indexed.id, pages: { 1: 'synthetic' } },
      { ids: [indexed.id], digest: { parts: ['synthetic'] } },
    ],
  )
  assert(await save(hidden, 4, []))
  assert.equal(
    (
      await a.query(
        "select * from jobs where key in ('scan','digest') and status='cancelled' and payload is null",
      )
    ).rowCount,
    2,
  )
  assert.equal((await a.query('select * from chunks')).rowCount, 0)
  const initial = await a.query('select count(*) from ledger')
  await a.query('truncate schedule_cards,documents,chunks,changes; update vault set body=null,rev=0')
  assert(await save(backup, 0, []))
  assert.deepEqual(await read(), backup)
  assert.equal((await a.query('select count(*) from ledger')).rows[0].count, initial.rows[0].count)
  const bundle = prepare(
    Buffer.from(JSON.stringify({ version: 1, state: backup })),
    Buffer.from(await pack(backup, async () => new Blob())),
  )
  const attempt = async (
    client: pg.Client,
    owner: string = o,
    fp: string = bundle.fingerprint,
    snapshot: typeof s | null = bundle.state,
    docs: typeof bundle.projection = bundle.projection,
  ) =>
    (
      await client.query('select public.initial_import($1,$2,$3,$4) status', [
        owner,
        fp,
        snapshot,
        snapshot ? JSON.stringify(docs) : null,
      ])
    ).rows[0].status
  for (const role of ['anon', 'authenticated']) {
    await a.query('set role ' + role)
    await assert.rejects(attempt(a), /permission denied/)
    await a.query('reset role')
  }
  assert.equal(await attempt(a), 'owner_mismatch')
  await a.query(
    `update auth.users set email_confirmed_at=now(),raw_app_meta_data='{"provider":"google"}'`,
  )
  assert.equal(await attempt(a, other), 'owner_mismatch')
  assert.equal(await attempt(a), 'occupied')
  await a.query('truncate schedule_cards,documents,chunks,changes; update vault set body=null,rev=0')
  await a.query('set role service_role')
  await b.query('set role service_role')
  assert.equal(await attempt(a, o, bundle.fingerprint, null), 'ready')
  const broken = structuredClone(bundle.projection)
  broken[0].id = uid()
  await assert.rejects(attempt(a, o, bundle.fingerprint, bundle.state, broken), /verification failed/)
  assert.equal(await attempt(a, o, bundle.fingerprint, null), 'ready')
  const imports = await Promise.all([attempt(a), attempt(b)])
  assert.deepEqual(imports.sort(), ['already_imported', 'imported'])
  await a.query('reset role')
  await b.query('reset role')
  assert.deepEqual(await read(), bundle.state)
  const before = await read()
  const edited = dispatch(before, {
    op: 'save',
    id: before.notes[0].id,
    v: before.notes[0].v,
    data: { ...before.notes[0], title: 'post-import edit' },
  })
  const progress = dispatch(edited, {
    op: 'grade',
    id: current(edited)!.id,
    v: current(edited)!.v,
    session: edited.session!.id,
    rating: 3,
  })
  assert(await save(progress, 1, []))
  assert.equal(await attempt(a), 'already_imported')
  assert.equal(await attempt(a, o, 'b'.repeat(64)), 'different_backup')
  assert.deepEqual(await read(), schema.parse(JSON.parse(JSON.stringify(progress))))
  assert.equal((await a.query('select count(*) from ledger')).rows[0].count, initial.rows[0].count)
  console.log(
    'Owner-only initial import, rollback, simultaneous replay, changed backup refusal and edit/grade preservation passed',
  )
  console.log(
    'Telegram replay, shared daily review, lease recovery, privacy purge and clean vault restore passed',
  )
  console.log(
    'Clean migrations, CAS, RLS, storage policies, hybrid search, two-client budget race, caps, rollover and late settlement passed',
  )
} finally {
  await a.end()
  await b.end()
  await root.query('drop database ' + db)
  await root.end()
}
