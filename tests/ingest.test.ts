import { meterDb } from './ai-fixture'
import assert from 'node:assert/strict'
import test from 'node:test'
import { PDFDocument, createCanvas, loadImage, type SKRSContext2D } from '@napi-rs/canvas'
import {
  type StoredAsset,
  allowed,
  empty,
  draft,
  uid,
  dispatch,
  note,
  resolve,
  schema,
  type State,
  type Asset,
} from '../shared/core'
import { assets, pack } from '../shared/portable'
import { prepare } from '../scripts/initial-import'
import { article } from '../server/extract/web'
import { readPdf } from '../server/extract/pdf'
import { afterWebSave, planCapture, processExtraction, type Extraction } from '../server/ingest'
import { chunks, decideCard, decideOrganization, manualOrganizationRetry, processAI, type AIJob } from '../server/ai'
import { meter, type Provider, routes, vector } from '../server/meter'
import { EmbeddingConflict, IndexTargetChanged, jobError } from '../server/job-errors'
import { drain } from '../server/jobs'
import { hash, job, type Store, type Work } from '../server/db'
import { deliver, finishTelegramBatch, receive, type Payload } from '../server/telegram'

Object.assign(process.env, {
  AI_ENABLED: 'true',
  OPENAI_API_KEY: 'synthetic',
  AI_MAX_RETRIES: '0',
  APP_URL: 'https://example.org',
})
routes.vision = 'synthetic-vision'
function capture(body: string, file?: Asset) {
  const data = draft(body)
  if (file) data.files.push(file)
  const s = dispatch(empty(), { op: 'save', data, id: uid(), v: 0, source: 'Web' })
  Object.assign(s.prefs, { webExtract: true, pdfExtract: true, vision: true, ocr: true, ai: true })
  return s
}
function fixture(initial: State) {
  let s = initial,
    rev = 1
  const objects = new Map<string, Buffer>()
  const work: Work[] = [],
    reservations: { f: string; bound: number }[] = []
  let settled = 0
  const price = { verified: true, input: 1, output: 2, version: 'test', vision_max_tokens: 5000 }
  const storage = {
    download: async (path: string) => ({
      data: objects.has(path) ? new Blob([new Uint8Array(objects.get(path)!)]) : null,
    }),
    upload: async (path: string, b: Buffer) => {
      objects.set(path, b)
      return {}
    },
    remove: async (paths: string[]) => paths.forEach((p: string) => objects.delete(p)),
  }
  const db = { ...meterDb(price), storage: { from: () => storage } }
  const store = {
    o: 'owner',
    db,
    read: async () => ({ s: structuredClone(s), rev }),
    commit: async (base: number, next: State, jobs: Work[] = []) => {
      if (base !== rev) return false
      s = schema.parse(next)
      rev++
      work.push(...jobs)
      return true
    },
    rpc: async (fn: string, args: { bound: number; f: string }) => {
      if (fn === 'reserve') {
        reservations.push(args)
        return 'pending'
      }
      if (fn === 'settle') {
        settled++
        return true
      }
      if (fn === 'find_notes') return []
      throw Error('Unexpected RPC')
    },
  } as unknown as Store
  return {
    store,
    objects,
    work,
    price,
    reservations,
    get state() {
      return s
    },
    get settled() {
      return settled
    },
  }
}
const provider =
  (value: unknown): Provider =>
  async () => ({ value: JSON.stringify(value), i: 60, c: 0, u: 20, r: 0 })
function extraction(s: State) {
  const work: Work[] = []
  planCapture(s, s.notes[0], work)
  assert.equal(work[0]?.kind, 'extract')
  return work[0].payload as Extraction
}
const sampleUrl = 'https://example.org/article'
const dns = async () => ['93.184.216.34']
test('article extraction keeps bilingual evidence, handles redirects and rejects unsafe destinations', async () => {
  let count = 0
  const data = await article(
    sampleUrl,
    async (url: URL, address: string) => {
      assert.equal(address, '93.184.216.34')
      if (!count++) return { redirect: '/story' }
      assert.equal(url.pathname, '/story')
      return {
        html:
          '<html><head><title>Bilingual article</title><meta name="author" content="Reader"><meta property="article:published_time" content="2026-01-01"></head><body><nav>Unrelated</nav><article><h1>Bilingual article</h1><p>' +
          '示例 article body. '.repeat(25) +
          '</p></article><script>doNotRun()</script></body></html>',
      }
    },
    dns,
  )
  assert.match(data.text, /示例/)
  assert.doesNotMatch(data.text, /Unrelated|doNotRun/)
  assert.equal(data.author, 'Reader')
  assert.equal(data.published, '2026-01-01')
  assert.equal(data.url, 'https://example.org/story')
  for (const redirect of [
    'file:///tmp/synthetic',
    'http://127.0.0.1',
    'https://[::1]/',
    'https://localhost/',
    'https://example.org:8080',
    'https://a:b@example.org',
  ]) {
    let requests = 0
    await assert.rejects(
      article(
        sampleUrl,
        async () => {
          requests++
          return { redirect }
        },
        dns,
      ),
      /Unsafe/,
    )
    assert.equal(requests, 1)
  }
  for (const ip of ['169.254.169.254', '127.0.0.1', '10.0.0.1', '172.20.0.1', '192.168.0.1', '::1']) {
    await assert.rejects(
      article(
        sampleUrl,
        async () => assert.fail('Unexpected network'),
        async () => [...(await dns()), ip],
      ),
      /Unsafe/,
    )
  }
})
test('only eligible captures opt in, edited notes and Obsidian imports are preserved', async () => {
  const s = capture(sampleUrl)
  const work: Work[] = []
  s.prefs.organize = true
  afterWebSave(s, s.notes[0], work, undefined, true)
  afterWebSave(s, s.notes[0], work, 'Obsidian', true)
  afterWebSave(s, s.notes[0], work, 'Web', false)
  assert.equal(work.length, 0)
  s.prefs.organizeManual = true
  afterWebSave(s, s.notes[0], work, undefined, true)
  assert.equal(work.pop()?.kind, 'ai')
  afterWebSave(s, s.notes[0], work, 'Web', true)
  const task = work.pop()?.payload as Extraction
  assert.equal(task.kind, 'article')
  for (const restricted of [capture('#private ' + sampleUrl), s]) {
    if (restricted === s) restricted.prefs.blocked = ['Inbox']
    assert(!planCapture(restricted, restricted.notes[0], work))
  }
  const f = fixture(s)
  await processExtraction(f.store, task, undefined, async () => assert.fail('Blocked source fetched'))
  s.prefs.blocked = []
  await processExtraction(f.store, task, undefined, async () => {
    const n = f.state.notes[0]
    await f.store.commit(1, dispatch(s, { op: 'save', id: n.id, v: n.v, data: draft('Edited') }))
    return { text: 'Synthetic', url: sampleUrl, title: 'Stale' }
  }).then(
    () => assert.fail('Stale request'),
    (e: unknown) => {
      assert(e instanceof Error)
      assert.match(e.message, /changed/)
    },
  )
  assert.equal(f.state.notes[0].body, 'Edited')
  assert.equal(f.objects.size, 0)
})
test('article is versioned and backed up separately even when AI is disabled', async () => {
  const s = capture(sampleUrl)
  s.prefs.ai = false
  const f = fixture(s),
    task = extraction(s)
  const text = '双语 evidence. '.repeat(700)
  const web = async () => ({ title: 'Evidence', url: sampleUrl, text })
  await processExtraction(f.store, task, undefined, web)
  await processExtraction(f.store, task, undefined, web)
  assert.equal(f.objects.size, 1)
  assert.equal(f.state.notes[0].v, 2)
  assert.equal(f.state.notes[0].history[0].body, sampleUrl)
  assert.deepEqual(f.state.captures, s.captures)
  assert.equal(f.work.length, 0)
  assert.match(f.state.notes[0].body, /Full text/)
  const zip = await pack(
    f.state,
    async (a: StoredAsset) => new Blob([new Uint8Array(f.objects.get('owner/' + a.id)!)]),
  )
  const bundle = prepare(Buffer.from(JSON.stringify({ version: 1, state: f.state })), Buffer.from(zip))
  assert.equal(bundle.attachments[0].bytes.toString(), text.trim())
  assert(!bundle.state.prefs.webExtract)
  const n = f.state.notes[0]
  const trash = dispatch(f.state, { op: 'status', status: 'trash', id: n.id, v: n.v })
  assert.equal(assets(dispatch(trash, { op: 'delete', id: n.id, v: n.v + 1 })).length, 0)
})
test('long articles use checkpointed metered sections before organization', async () => {
  const s = capture(sampleUrl)
  s.prefs.organize = true
  const f = fixture(s)
  await processExtraction(f.store, extraction(s), undefined, async () => ({
    url: sampleUrl,
    title: 'Test',
    text: '交易'.repeat(2400),
  }))
  const task = f.work[0].payload as AIJob
  const next = await processAI(f.store, task, provider({ digest: 'First part' }))
  assert(next?.digest)
  await processAI(f.store, next, async (body: object, embedding: boolean) => {
    if (JSON.stringify((body as { messages: unknown[] }).messages[1]).includes('section-only'))
      return provider({ digest: 'Last part' })(body, embedding)
    assert.match(JSON.stringify(body), /First part/)
    assert.match(JSON.stringify(body), /Last part/)
    return provider({
      title: 'Final',
      type: 'Reference',
      folder: 'Examples',
      tags: [],
      markdown: 'Combined',
      summary: '',
      questions: [],
      review: false,
      candidate: '',
      related: [],
      reason: '',
    })(body, embedding)
  })
  assert.equal(f.settled, 3)
  assert.equal(f.state.notes[0].folder, 'Examples')
  assert.equal(f.state.notes[0].v, 3)
})
async function pdf() {
  const doc = new PDFDocument()
  let ctx = doc.beginPage(360, 240)
  ctx.fillText('Volume 123', 20, 40)
  doc.endPage()
  ctx = doc.beginPage(360, 240)
  const c = createCanvas(240, 140)
  c.getContext('2d').fillText('Printed page', 10, 40)
  ;(ctx as SKRSContext2D).drawImage(await loadImage(c.toBuffer('image/png')), 0, 0)
  doc.endPage()
  return doc.close()
}
test('mixed PDF keeps page references and OCR checkpoints with a verified image budget', async () => {
  const bytes = await pdf()
  const partial = await readPdf(bytes, {}, false)
  assert.match(partial.text!, /Scanned content omitted/)
  const file: Asset = { id: uid(), name: 'example.pdf', mime: 'application/pdf', size: bytes.length }
  const s = capture('', file),
    f = fixture(s),
    task = extraction(s)
  f.objects.set('owner/' + file.id, bytes)
  const model = provider({ text: '扫描文字' })
  f.price.vision_max_tokens = 0
  await assert.rejects(processExtraction(f.store, task, model), /pricing/)
  assert.equal(f.reservations.length, 0)
  f.price.vision_max_tokens = 5000
  const next = await processExtraction(f.store, task, async (body: object, b: boolean) => {
    assert.match(JSON.stringify(body), /data:image\/jpeg;base64/)
    return model(body, b)
  })
  assert.equal(next?.pages?.[2], '扫描文字')
  await processExtraction(f.store, next!, async () => assert.fail('Duplicate OCR'))
  assert.match(f.state.notes[0].body, /Page 1[\s\S]*Volume 123[\s\S]*Page 2[\s\S]*扫描文字/)
  assert.equal(f.reservations[0].f, 'ocr')
  assert(f.reservations[0].bound > 5000)
  assert.equal(f.settled, 1)
  assert.equal(f.state.captures[0].raw, '')
  assert.equal(f.state.captures[0].files[0].id, file.id)
})
test('Telegram confirms Inbox saves without AI or completion notices and links to the note', async () => {
  const s = empty()
  s.prefs.telegram = true
  for (const text of ['一个想法', '/save A thought']) {
    const work: Work[] = []
    const update = { update_id: 1, message: { date: 123, text } } as unknown as Parameters<
      typeof receive
    >[1]
    const pending = receive(s, update, work, 'bot')
    const timer = work.pop()!.payload as Payload
    const f = fixture(finishTelegramBatch(pending, work, timer.id))
    const replies: string[] = []
    const api = {
      sendMessage: async (_chat: string, message: string, options: unknown) => {
        replies.push(message)
        assert.ok(JSON.stringify(options).includes('/library/' + f.state.notes[0].id))
      },
    } as unknown as Parameters<typeof deliver>[2]
    await deliver(f.store, work[0].payload as Payload, api, 'fake')
    assert.deepEqual(replies, ['Saved to Inbox'])
  }
})
test('Telegram photo and caption use metered vision and optional completion messages', async () => {
  const bytes = createCanvas(100, 80).toBuffer('image/jpeg', 90)
  const s = empty()
  Object.assign(s.prefs, { telegram: true, vision: true, ai: true, notifyCapture: true })
  const work: Work[] = []
  const f = fixture(
    receive(
      s,
      {
        update_id: 3,
        message: { date: 123, caption: '我的观察', photo: [{ file_id: 'id', file_size: bytes.length }] },
      } as unknown as Parameters<typeof receive>[1],
      work,
      'bot',
    ),
  )
  const messages: string[] = []
  const api = {
    sendMessage: async (_chat: string, text: string) => {
      messages.push(text)
    },
    getFile: async () => ({ file_path: 'test', file_size: bytes.length }),
  } as unknown as Parameters<typeof deliver>[2]
  await deliver(
    f.store,
    work[0].payload as Payload,
    api,
    'fake',
    async () => new Response(new Uint8Array(bytes)),
  )
  assert.equal(messages[0], 'Saved to Inbox with attachment · Processing queued')
  assert.equal(f.work[0].kind, 'extract')
  await processExtraction(
    f.store,
    f.work[0].payload as Extraction,
    provider({
      title: 'Chart',
      transcription: '价格',
      observations: 'Two lines',
      interpretation: 'Possible crossing',
      uncertainty: 'Labels unclear',
    }),
  )
  assert.equal(f.reservations[0].f, 'vision')
  assert.equal(f.settled, 1)
  assert.match(f.state.notes[0].body, /我的观察[\s\S]*价格[\s\S]*AI interpretation/)
  assert.equal(f.work[1].kind, 'notice')
  await deliver(f.store, f.work[1].payload as Payload, api, 'fake')
  assert.match(messages[1], /Source extracted/)
  f.state.prefs.notifyCapture = false
  await deliver(f.store, f.work[1].payload as Payload, api, 'fake')
  assert.equal(messages.length, 2)
})
test('Telegram validates image documents and retains the original file without recompressing it', async () => {
  const canvas = createCanvas(80, 60)
  const png = canvas.toBuffer('image/png')
  const samples = [
    ['image/png', png, true],
    ['image/jpeg', canvas.toBuffer('image/jpeg', 96), true],
    ['image/webp', canvas.toBuffer('image/webp', 90), true],
    ['image/webp', png, false],
  ] as const
  for (const [mime, bytes, valid] of samples) {
    const s = empty()
    Object.assign(s.prefs, { telegram: true, vision: true, ai: true })
    const work: Work[] = []
    const message = { date: 123, document: { file_id: 'sample', mime_type: mime } }
    const f = fixture(
      receive(s, { update_id: 42, message } as unknown as Parameters<typeof receive>[1], work, 'bot'),
    )
    const api = {
      sendMessage: async () => {},
      getFile: async () => ({ file_path: 'sample', file_size: bytes.length }),
    } as unknown as Parameters<typeof deliver>[2]
    const save = () =>
      deliver(
        f.store,
        work[0].payload as Payload,
        api,
        'fake',
        async () => new Response(new Uint8Array(bytes)),
      )
    await save()
    if (!valid) {
      assert.equal(f.work.length, 0)
      assert.equal(f.objects.size, 0)
      continue
    }
    await save()
    const file = f.state.captures[0].files[0]
    assert.equal(file.mime, mime)
    assert.deepEqual(f.objects.get('owner/' + file.id), bytes)
    assert.equal(f.work.length, 1)
    assert.equal((f.work[0].payload as Extraction).kind, 'image')
  }
})

function indexFixture(
  s: State,
  hooks: {
    reserve?: (expected: number) => Promise<string | undefined>
    search?: () => Promise<{ id: string; part: number; score: number }[]>
  } = {},
) {
  s.prefs.index = true
  const f = fixture(s)
  const n = s.notes[0]
  const task: AIJob = { f: 'index', epoch: s.epoch, versions: [n.v], ids: [n.id], advanced: false }
  const cache = new Map<string, string>()
  const writes: number[] = []
  let searches = 0
  let digest = ''
  const db = f.store.db
  const query = {
    select: () => query,
    eq: (key: string, value: string) => {
      if (key === 'hash') digest = value
      return query
    },
    limit: () => ({ data: cache.has(digest) ? [{ embedding: cache.get(digest) }] : [] }),
  }
  const store = {
    ...f.store,
    db: {
      ...db,
      from: (table: string) => (table === 'chunks' ? query : db.from(table)),
      rpc: async (fn: string, args: { idx: number; vec: string; digest: string }) => {
        assert.equal(fn, 'save_chunk')
        writes.push(args.idx)
        cache.set(args.digest, args.vec)
        return {}
      },
    },
    rpc: async (fn: string, args: { vec: string; expected: number }) => {
      if (fn === 'reserve' && hooks.reserve) {
        const status = await hooks.reserve(args.expected)
        if (status) return status
      }
      if (fn === 'find_notes') {
        searches++
        assert.equal(args.vec, cache.values().next().value)
        if (hooks.search) return hooks.search()
      }
      return f.store.rpc(fn, args)
    },
  } as unknown as Store
  const embed: Provider = async (_: object, embedding: boolean) => {
    assert(embedding)
    return { value: Array(1536).fill(writes.length + 1), i: 4, c: 0, u: 0, r: 0 }
  }
  return {
    store,
    task,
    f,
    embed,
    writes,
    cache,
    get searches() {
      return searches
    },
  }
}

// Simulate a second worker winning the reservation after the initial cache miss.
function competingIndex(status: string, ageMs: number = 0) {
  const s = capture('示例')
  const index = indexFixture(s)
  const { store, task, embed } = index
  const attempts: string[] = []
  const settlements: string[] = []
  const result = Array(1536).fill(0.5)
  const options = { response: false, chunk: false, revoke: false, missing: false, retryStatus: '' }
  const at = new Date(Date.now() - ageMs).toISOString()
  const from = (table: string) => {
    if (table !== 'ledger' && table !== 'responses') return store.db.from(table)
    const filters: Record<string, string> = {}
    const query = {
      select: () => query,
      eq: (key: string, value: string) => {
        filters[key] = value
        return query
      },
      maybeSingle: () => {
        assert.equal(filters.owner, store.o)
        if (table === 'responses')
          return { data: attempts.length && options.response ? { value: result } : null }
        assert.equal(filters.feature, 'index')
        assert.equal(filters.key, attempts[0])
        if (options.revoke) s.notes[0].allow = false
        return { data: options.missing ? null : { status, at } }
      },
      upsert: () => ({}),
    }
    return query
  }
  const worker = {
    ...store,
    db: { ...store.db, from },
    rpc: async (name: string, args: { k: string; attempt_no: number }) => {
      if (name === 'reserve') {
        attempts.push(args.k)
        if (args.attempt_no === 0) {
          if (options.chunk) index.cache.set(hash(chunks(s.notes[0])[0]), JSON.stringify(result))
          return 'duplicate'
        }
        if (options.retryStatus) return options.retryStatus
      }
      if (name === 'settle') settlements.push(args.k)
      return store.rpc(name, args)
    },
  } as unknown as Store
  return {
    ...index,
    worker,
    attempts,
    settlements,
    options,
    result,
    run: () => processAI(worker, task, embed),
  }
}

test('a competing embedding can finish in either cache without another paid request', async () => {
  for (const source of ['response', 'chunk'] as const) {
    const indexed = competingIndex('settled')
    indexed.options[source] = true
    await indexed.run()
    assert.deepEqual(indexed.writes, [0])
    assert.equal(indexed.cache.values().next().value, JSON.stringify(indexed.result))
    assert.deepEqual(indexed.settlements, [])
    assert.equal(indexed.attempts.length, 1)
  }
})

test('pending embeddings resume from a saved response on the next claim without paying again', async () => {
  const indexed = competingIndex('pending')
  await assert.rejects(indexed.run(), /still pending/)
  indexed.options.response = true
  await indexed.run()
  assert.deepEqual(indexed.writes, [0])
  assert.equal(indexed.attempts.length, 1)
  assert.deepEqual(indexed.settlements, [])
})

test('recent pending and settling embeddings wait in the queue and keep the checkpoint', async () => {
  for (const status of ['pending', 'settled']) {
    const { worker, task, attempts, settlements } = competingIndex(status)
    const outcomes: { status?: string; error?: string; payload?: unknown }[] = []
    for (const tries of [1, 3]) {
      const payload = { ...task, cursor: { model: routes.embed, next: 0 } }
      const queue = [{ kind: 'ai', key: 'index', claim_id: uid(), tries, payload }]
      await drain({
        ...worker,
        rpc: async (fn: string, args: { patch: object; attempt_no?: number }) => {
          if (fn === 'claim') return queue.splice(0)
          if (fn === 'update_job') {
            outcomes.push(args.patch)
            return true
          }
          assert.equal(fn, 'reserve')
          assert.equal(args.attempt_no, 0)
          return worker.rpc(fn, args)
        },
      } as unknown as Store)
    }
    assert.deepEqual(
      outcomes.map((o: { status?: string }) => o.status),
      ['ready', 'failed'],
    )
    for (const outcome of outcomes) {
      assert.match(outcome.error!, status === 'pending' ? /still pending/ : /Waiting for another worker/)
      assert(!('payload' in outcome))
    }
    assert.equal(attempts.length, 2)
    assert.deepEqual(settlements, [])
  }
})

test('failed, stale or lost embeddings get one separately metered retry without touching the original', async (t: test.TestContext) => {
  process.env.AI_MAX_RETRIES = '1'
  t.after(() => {
    process.env.AI_MAX_RETRIES = '0'
  })
  for (const status of ['failed', 'pending', 'settled']) {
    const indexed = competingIndex(status, status === 'failed' ? 0 : 300_000)
    await indexed.run()
    const [first, retry] = indexed.attempts
    assert.match(first, /-0$/)
    assert.equal(retry, first.replace(/-0$/, '-1'))
    assert.deepEqual(indexed.settlements, [retry])
    assert.equal(indexed.f.reservations.length, 1)
    assert.deepEqual(indexed.writes, [0])
  }
})

test('a fresh budget block prevents dispatch of a stale embedding retry', async (t: test.TestContext) => {
  process.env.AI_MAX_RETRIES = '2'
  t.after(() => {
    process.env.AI_MAX_RETRIES = '0'
  })
  const indexed = competingIndex('pending', 300_000)
  indexed.options.retryStatus = 'block daily'
  await assert.rejects(indexed.run(), (e: unknown) => jobError(e) === 'block daily')
  assert.equal(indexed.attempts.length, 2)
  assert.deepEqual(indexed.settlements, [])
  assert.deepEqual(indexed.writes, [])
})

test('embedding recovery respects original budget restrictions and retry limits', async () => {
  for (const status of [
    'block daily',
    'block monthly',
    'block attempts',
    'failed',
    'pending',
    'settled',
  ]) {
    const indexed = competingIndex(status, 300_000)
    await assert.rejects(indexed.run(), (error: unknown) => {
      if (status.startsWith('block')) return jobError(error) === status
      return (
        error instanceof EmbeddingConflict &&
        !error.retryable &&
        /Retry limit reached/.test(jobError(error))
      )
    })
    assert.equal(indexed.attempts.length, 1)
    assert.deepEqual(indexed.writes, [])
    assert.deepEqual(indexed.settlements, [])
  }
})

test('embedding recovery fails closed on missing accounting or revoked permissions', async () => {
  const absent = competingIndex('pending')
  absent.options.missing = true
  await assert.rejects(absent.run(), /Database unavailable/)
  const privateNote = competingIndex('settled')
  privateNote.options.revoke = privateNote.options.response = true
  await assert.rejects(privateNote.run(), /Indexing permissions changed/)
  assert.deepEqual(privateNote.writes, [])
  assert.deepEqual(privateNote.settlements, [])
})

test('index jobs resume after interruption, limit each claim and search only after the last passage', async () => {
  const s = capture('## One\nA\n\n## 二\nB\n\n## Three\nC\n\n## 四\nD\n\n## Five\nE\n\n## 六\nF')
  const index = indexFixture(s)
  const { store, task, f, embed, writes } = index
  let saved = task
  await assert.rejects(
    processAI(store, task, embed, async (step: string, payload: unknown) => {
      if (payload) {
        saved = payload as AIJob
        assert.equal(step, 'Indexed 1 of 6 passages')
        throw Error('Interrupted')
      }
    }),
    /Interrupted/,
  )
  assert.equal(saved.cursor?.next, 1)
  const next = await processAI(store, saved, embed)
  assert.equal(next?.cursor?.next, 4)
  assert.equal(index.searches, 0)
  assert.equal(await processAI(store, next!, embed), undefined)
  assert.deepEqual(writes, [0, 1, 2, 3, 4, 5])
  assert.equal(f.settled, 6)
  assert.equal(index.searches, 1)
  s.prefs.index = false
  await processAI(store, saved, embed)
  assert.equal(f.settled, 6)
})

test('indexing tolerates unrelated saves during reservation and embedding without extra calls', async () => {
  const s = capture('One\n\n## 二\n第二段')
  const revisions: number[] = []
  const { store, task, f, embed, writes } = indexFixture(s, {
    reserve: async (expected: number) => {
      revisions.push(expected)
      if (expected === 1) {
        await addNote('Other note')
        return 'disabled'
      }
    },
  })
  async function addNote(text: string) {
    const { rev, s } = await store.read()
    assert(await store.commit(rev, dispatch(s, { op: 'save', id: uid(), v: 0, data: draft(text) })))
  }
  await processAI(store, task, async (body: object, embedding: boolean) => {
    await addNote('其他 ' + writes.length)
    return embed(body, embedding)
  })
  assert.deepEqual(revisions, [1, 2, 3])
  assert.deepEqual(writes, [0, 1])
  assert.equal(f.state.notes.length, 4)
  assert.equal(f.settled, 2)
  assert.equal(f.reservations.length, 2)
})

test('a conflict saving a related note rechecks the match without repeating paid passages', async () => {
  const s = dispatch(capture('Related'), { op: 'save', id: uid(), v: 0, data: draft('目标') })
  const match = s.notes[1]
  const index = indexFixture(s, {
    search: async () => {
      if (index.searches === 1) {
        const { rev, s } = await index.store.read()
        const changed = dispatch(s, { op: 'save', id: match.id, v: match.v, data: draft('最新内容') })
        assert(await index.store.commit(rev, changed))
      }
      return [{ id: match.id, part: 0, score: 0.9 }]
    },
  })
  await processAI(index.store, index.task, index.embed)
  assert.equal(index.searches, 2)
  assert.equal(index.f.settled, 1)
  const [suggestion] = index.f.state.suggestions
  assert.equal(suggestion.av, match.v + 1)
  assert.match(suggestion.quotes[0], /最新内容/)
})

test('persistent library contention leaves the completed passage checkpoint ready for retry', async () => {
  const s = capture('One\n\n## 二\n第二段')
  let conflicts = 0
  const { store, task, f, embed, writes } = indexFixture(s, {
    reserve: async (expected: number) => {
      if (writes.length === 1 && conflicts < 3) {
        conflicts++
        assert(await store.commit(expected, f.state))
        return 'disabled'
      }
    },
  })
  let saved = task
  await assert.rejects(
    processAI(store, task, embed, async (_: string, payload: unknown) => {
      if (payload) saved = payload as AIJob
    }),
    (e: unknown) =>
      !(e instanceof IndexTargetChanged) && jobError(e) === 'Library changed during indexing',
  )
  assert.equal(saved.cursor?.next, 1)
  await processAI(store, saved, embed)
  assert.deepEqual(writes, [0, 1])
  assert.equal(f.settled, 2)
})

test('the worker automatically requeues a contested final search and keeps its cursor', async () => {
  const s = dispatch(capture('Related'), { op: 'save', id: uid(), v: 0, data: draft('目标') })
  const match = s.notes[1]
  const { store, task, f, embed } = indexFixture(s, {
    search: async () => [{ id: match.id, part: 0, score: 0.9 }],
  })
  let saved = task
  await assert.rejects(
    processAI(store, task, embed, async (_: string, payload: unknown) => {
      if (!payload) return
      saved = payload as AIJob
      throw Error('Interrupted after saving the last passage')
    }),
    /Interrupted/,
  )
  const outcomes: object[] = []
  for (const tries of [1, 2]) {
    const queue = [{ kind: 'ai', key: 'index', claim_id: uid(), tries, payload: saved }]
    await drain({
      ...store,
      commit: tries === 1 ? async () => false : store.commit,
      rpc: async (fn: string, args: { patch: object }) => {
        if (fn === 'claim') return queue.splice(0)
        if (fn === 'update_job') {
          outcomes.push(args.patch)
          return true
        }
        assert.equal(fn, 'find_notes')
        return store.rpc(fn, args)
      },
    } as unknown as Store)
  }
  assert.deepEqual(outcomes, [
    { status: 'ready', error: 'Library changed during indexing' },
    { status: 'done', step: 'Finished', payload: null },
  ])
  assert.equal(f.state.suggestions.length, 1)
  assert.equal(f.settled, 1)
})

test('in-flight indexing settles usage and discards results on edits or revoked access', async () => {
  for (const change of ['edit', 'delete', 'private', 'disable', 'epoch']) {
    const { store, task, f, embed, writes } = indexFixture(capture('Example'))
    const expected =
      change === 'edit'
        ? 'Indexed note version changed'
        : change === 'delete'
          ? 'Indexed note was deleted'
          : 'Indexing permissions changed'
    await assert.rejects(
      processAI(store, task, async (body: object, embedding: boolean) => {
        const { s, rev } = await store.read()
        const n = s.notes[0]
        if (change === 'edit') n.v++
        if (change === 'delete') s.notes = []
        if (change === 'private') n.allow = false
        if (change === 'disable') s.prefs.index = false
        if (change === 'epoch') s.epoch++
        assert(await store.commit(rev, s))
        return embed(body, embedding)
      }),
      (e: unknown) => e instanceof IndexTargetChanged && jobError(e) === expected,
    )
    assert.equal(f.settled, 1)
    assert.deepEqual(writes, [])
  }
})

test('revocation after reservation releases the unused hold without sending a passage', async () => {
  const s = capture('Example')
  const { store, task, f } = indexFixture(s, {
    reserve: async () => {
      s.notes[0].allow = false
      return undefined
    },
  })
  let calls = 0
  await assert.rejects(
    processAI(store, task, async () => {
      calls++
      throw Error('Unexpected provider request')
    }),
    /Indexing permissions changed/,
  )
  assert.equal(calls, 0)
  assert.equal(f.settled, 1)
})

test('search embeddings still require the original library revision', async () => {
  const s = capture('Example')
  const { store, f, embed } = indexFixture(s)
  const run = meter(store, s, 1, embed)
  assert(await store.commit(1, s))
  await assert.rejects(
    run('index', 'query', vector, routes.embed, true),
    /Permissions or version changed/,
  )
  assert.equal(f.reservations.length, 0)
})

test('historical classification meters a type-only revision and keeps the original intact', async () => {
  const s = capture(
    '---\nowner: synthetic\n---\n我们决定迁移。\n' + '说明'.repeat(5000) + '\nDecision made',
  )
  Object.assign(s.prefs, { classify: true, organize: false, index: true, cards: true })
  const n = s.notes[0]
  n.path = 'Example/迁移.md'
  n.tags = ['example']
  n.aliases = ['示例']
  const f = fixture(s)
  const task: AIJob = { f: 'classify', ids: [n.id], versions: [n.v], epoch: s.epoch, advanced: false }
  await processAI(f.store, task, async (body: object, embedding: boolean) => {
    assert(!embedding)
    const request = body as { model: string; messages: { content: string }[] }
    assert.equal(request.model, routes.light)
    const input = request.messages[1].content
    assert(!input.includes('owner: synthetic'))
    assert.match(input, /我们决定迁移/)
    assert.match(input, /Decision made/)
    return provider({ type: 'Decision', title: 'Injected', markdown: 'Discard' })(body, embedding)
  })
  const next = f.state.notes[0]
  assert.equal(next.v, n.v + 1)
  assert.equal(next.type, 'Decision')
  assert.equal(next.history.at(-1)?.type, 'Knowledge')
  assert.equal(next.author, 'AI classification')
  for (const field of [
    'body',
    'title',
    'folder',
    'tags',
    'aliases',
    'files',
    'path',
    'policy',
    'links',
    'allow',
  ] as const)
    assert.deepEqual(next[field], n[field])
  assert.deepEqual(f.state.captures, s.captures)
  assert.equal(f.work.length, 0)
  assert.equal(f.reservations[0].f, 'classify')
  assert.equal(f.settled, 1)
  await processAI(f.store, task, provider({ type: 'Reference' }))
  assert.equal(f.settled, 1)
  await processAI(f.store, { ...task, versions: [next.v] }, provider({ type: 'Decision' }))
  assert.equal(f.state.notes[0].v, next.v)
  assert.equal(f.settled, 2)
})

test('classification skips revoked or excluded notes and rejects invalid model types', async () => {
  const s = capture('Example')
  const f = fixture(s)
  const n = s.notes[0]
  const task: AIJob = { f: 'classify', ids: [n.id], versions: [n.v], epoch: s.epoch, advanced: false }
  const invalid = provider({ type: 'Unrecognized' })
  await processAI(f.store, task, invalid)
  s.prefs.classify = true
  s.prefs.blocked = [n.folder]
  await processAI(f.store, task, invalid)
  s.prefs.blocked = []
  await processAI(f.store, { ...task, epoch: task.epoch + 1 }, invalid)
  assert.equal(f.reservations.length, 0)
  await assert.rejects(processAI(f.store, task, invalid), /did not match the expected format/)
  assert.equal(f.state.notes[0].v, n.v)
})

function wikiFixture() {
  const s = capture('缓存 keys expire after 60 seconds.')
  Object.assign(s.prefs, { organize: true, wiki: true })
  const [source] = s.notes
  const organized = {
    title: 'Cache expiry notes',
    type: 'Knowledge',
    folder: 'Engineering',
    tags: ['缓存'],
    summary: '',
    markdown: source.body,
    questions: [],
    review: false,
    candidate: '',
    related: [] as string[],
    reason: 'Expiry',
  }
  const create = {
    certain: true,
    title: '缓存',
    markdown: 'Keys expire after 60 seconds.',
    quote: source.body,
  }
  const task = job(s, 'organize', [source]).payload as AIJob
  return { s, source, organized, create, task }
}

test('Organize checks source values across the saved note and ignores list renumbering', async () => {
  const { s, source, organized, task } = wikiFixture()
  source.body = '1. 缓存 60 seconds.\n2. Retry after 12.5 seconds?'
  const f = fixture(s)
  await processAI(
    f.store,
    task,
    provider({
      ...organized,
      summary: '缓存 60 seconds.',
      markdown: '- Cache expiry',
      questions: ['Retry after 12.5 seconds?'],
    }),
  )
  assert.equal(
    f.state.notes[0].body,
    '缓存 60 seconds.\n\n- Cache expiry\n\n> Retry after 12.5 seconds?',
  )
})

test('Organize accepts equivalent numeric formatting and common unit abbreviations', async () => {
  const { s, source, organized, task } = wikiFixture()
  source.body = '1. 费用 $1,200.00，提升 35.0％。\n2) 3.00 seconds, 1,234,567.890 ms, 12.50 kg.'
  const f = fixture(s)
  const markdown = '- 费用 $1200，提升 **35**%。\n- 3 s, 1234567.89ms, 12.5kg.'
  await processAI(f.store, task, provider({ ...organized, markdown }))
  assert.equal(f.state.notes[0].body, markdown)
})

test('Organize allows suggested counts and section counts to be rephrased', async () => {
  for (const [original, markdown] of [
    ['可准备 2–3 个合规、可讲的案例，用来说明节省了 30%。', '可准备几个合规、可讲的案例说明节省了 30%。'],
    ['以下 3 点分为 4 个部分，建议列出 5 个问题。', '建议列出几个问题。'],
    ['You could prepare 2-3 examples for the following 4 sections.', 'Consider preparing a few examples.'],
  ]) {
    const { s, source, organized, task } = wikiFixture()
    source.body = original
    const f = fixture(s)
    await processAI(f.store, task, provider({ ...organized, markdown }))
    assert.equal(f.state.notes[0].body, markdown)
  }
})

test('Organize flags changed values, currencies, percentages and measurements for review', async () => {
  for (const [original, markdown] of [
    ['可准备 2–3 个案例说明节省了 30%。', '可准备几个案例说明节省了 20%。'],
    ['必须准备 3 个案例。', '必须准备案例。'],
    ['已准备 5 个案例。', '已准备案例。'],
    ['建议准备 3 个月的案例。', '建议准备几个月的案例。'],
    ['35%', '35'],
    ['$1,200', '€1200'],
    ['60 ms', '60 seconds'],
    ['3.0 公斤', '3 米'],
    ['-3.00%', '3%'],
    ['1,200.01', '1200'],
    ['12,34', '1234'],
    ['v3.0', 'v3'],
    ['9007199254740993', '9007199254740992'],
  ]) {
    const { s, source, organized, task } = wikiFixture()
    source.body = original
    const f = fixture(s)
    await processAI(f.store, task, provider({ ...organized, markdown }))
    const [review] = f.state.organizationReviews!
    assert.deepEqual(review.flags, ['number'])
    assert.equal(review.changes.body, markdown)
    assert.deepEqual(f.state.notes[0], source)
    assert.equal(f.work.length, 0)
  }
})

test('Organization flags leave originals untouched, with safe fallbacks for empty fields', async () => {
  for (const reason of ['title', 'body', 'code', 'number'] as const) {
    const { s, source, organized, task } = wikiFixture()
    const f = fixture(s)
    if (reason === 'title') organized.title = ' '
    if (reason === 'body') organized.markdown = ''
    if (reason === 'code') source.body += '\n\n```js\nsecret()\n```'
    if (reason === 'number') organized.markdown = 'Expires after 160 seconds.'
    await processAI(f.store, task, provider(organized))
    const [review] = f.state.organizationReviews!
    assert(review.flags.includes(reason))
    assert.deepEqual(f.state.notes[0], source)
    assert.equal(f.work.length, 0)
    if (reason === 'title') assert.equal(review.changes.title, source.title)
    if (reason === 'body') assert.equal(review.changes.body, source.body)
    const work: Work[] = []
    const approved = decideOrganization(f.state, review.id, 'approve', work)!
    assert.equal(approved.organizationReviews?.length, 0)
    assert.equal(approved.notes[0].v, source.v + 1)
    assert.equal(approved.notes[0].body, review.changes.body)
    assert.deepEqual(approved.captures, s.captures)
    assert.equal(work[0].kind, 'ai')
    assert.equal(decideOrganization(approved, review.id, 'approve', []), undefined)
  }
})

test('Flagged organization finishes once and only retries after explicit disapproval', async () => {
  const { s, task, organized, source } = wikiFixture()
  const f = fixture(s)
  const queue = [{ kind: 'ai', key: 'organize', claim_id: uid(), tries: 1, payload: task }]
  const states: string[] = []
  const worker = {
    ...f.store,
    rpc: async (fn: string, args: { patch: { status?: string } }) => {
      if (fn === 'claim') return queue.splice(0)
      if (fn !== 'update_job') return f.store.rpc(fn, args)
      if (args.patch.status) states.push(args.patch.status)
      return true
    },
  } as unknown as Store
  const requests: object[] = []
  const flagged: Provider = async (body, embedding) => {
    requests.push(body)
    return provider({ ...organized, markdown: 'Expires soon.' })(body, embedding)
  }
  await drain(worker, 4, flagged)
  assert.deepEqual(states, ['done'])
  assert.equal(f.settled, 1)
  assert.equal(f.state.notes[0].v, 1)
  const [review] = f.state.organizationReviews!
  await processAI(f.store, task, provider(organized))
  assert.equal(f.settled, 1)
  const jobs: Work[] = []
  const retry = decideOrganization(f.state, review.id, 'retry', jobs)!
  assert.deepEqual(retry.notes[0], source)
  assert.equal(retry.organizationReviews?.length, 0)
  assert.equal(decideOrganization(retry, review.id, 'retry', jobs), undefined)
  assert.equal(jobs.length, 1)
  assert.notEqual(jobs[0].key, job(s, 'organize', [source]).key)
  const payload = jobs[0].payload as AIJob
  assert.deepEqual(payload, task)
  assert(await f.store.commit(2, retry))
  await processAI(f.store, payload, flagged)
  assert.equal(f.settled, 2)
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[1], requests[0])
  const [replacement] = f.state.organizationReviews!
  assert.notEqual(replacement.id, review.id)
  assert.deepEqual(replacement.flags, ['number'])
  assert.deepEqual(f.state.notes[0], source)
  assert.equal(f.work.length, 0)

  const nextJobs: Work[] = []
  const again = decideOrganization(f.state, replacement.id, 'retry', nextJobs)!
  assert.notEqual(nextJobs[0].key, jobs[0].key)
  assert(await f.store.commit(4, again))
  await processAI(f.store, nextJobs[0].payload as AIJob, provider(organized))
  assert.equal(f.settled, 3)
  assert.equal(f.state.organizationReviews?.length, 0)
  assert.equal(f.state.notes[0].v, 2)
  assert.equal(f.state.notes[0].title, organized.title)
})

test('A changed version or revoked permission invalidates the organization draft', async () => {
  const { s, task, organized, source } = wikiFixture()
  const f = fixture(s)
  await processAI(f.store, task, provider({ ...organized, markdown: 'Expires soon.' }))
  const [review] = f.state.organizationReviews!
  const edited = dispatch(f.state, { op: 'save', id: source.id, v: source.v, data: draft('变更') })
  const revoked = dispatch(f.state, { op: 'prefs', data: { ...s.prefs, organize: false } })
  for (const changed of [edited, revoked]) {
    assert.equal(changed.organizationReviews?.length, 0)
    changed.organizationReviews = [review]
    assert.equal(decideOrganization(changed, review.id, 'approve', []), undefined)
    assert.equal(decideOrganization(changed, review.id, 'retry', []), undefined)
  }
})

function mergedOrganization() {
  const { s, source, organized } = wikiFixture()
  const extra = uid()
  const both = dispatch(s, { op: 'save', id: extra, v: 0, data: draft('过期后重新加载。') })
  const merged = dispatch(both, {
    op: 'relate',
    action: 'merge',
    id: source.id,
    v: source.v,
    target: extra,
    tv: 1,
  })
  const n = note(merged, source.id)!
  const task = job(merged, 'organize', [n]).payload as AIJob
  return { merged, n, extra, task, output: { ...organized, markdown: n.body } }
}

test('Organize preserves a merge and concurrent saves with a single paid request', async () => {
  const { merged, n, extra, task, output } = mergedOrganization()
  const f = fixture(merged)
  const id = uid()
  let calls = 0
  await processAI(
    f.store,
    task,
    async (body, embedding) => {
      calls++
      assert.match(JSON.stringify(body), /过期后重新加载/)
      const { s, rev } = await f.store.read()
      assert(await f.store.commit(rev, dispatch(s, { op: 'save', id, v: 0, data: draft('Other note') })))
      return provider(output)(body, embedding)
    },
    async (step) => {
      if (step !== 'Prepared note changes') return
      const { s, rev } = await f.store.read()
      assert(await f.store.commit(rev, dispatch(s, { op: 'pin', id: n.id, value: true })))
    },
  )
  const saved = note(f.state, n.id)!
  assert.equal(saved.v, n.v + 1)
  assert.equal(saved.title, output.title)
  assert(saved.pin)
  assert.deepEqual(saved.captures, n.captures)
  assert.equal(note(f.state, extra)?.status, 'archived')
  assert.equal(note(f.state, id)?.body, 'Other note')
  assert.equal(calls, 1)
  assert.equal(f.settled, 1)
  assert.deepEqual(
    f.work.map((w) => (w.payload as AIJob).f),
    ['wiki'],
  )
})

test('Organize rechecks a changed reservation before sending a merged note', async () => {
  const { merged, n, task, output } = mergedOrganization()
  const f = fixture(merged)
  const versions: number[] = []
  const store = {
    ...f.store,
    rpc: async (fn: string, args: { expected: number }) => {
      if (fn === 'reserve') {
        versions.push(args.expected)
        if (versions.length === 1) {
          assert(await f.store.commit(1, dispatch(merged, { op: 'pin', id: n.id, value: true })))
          return 'disabled'
        }
      }
      return f.store.rpc(fn, args)
    },
  } as unknown as Store
  await processAI(store, task, provider(output))
  assert.deepEqual(versions, [1, 2])
  assert.equal(f.settled, 1)
  assert(note(f.state, n.id)?.pin)
})

test('Organize rejects edited targets and changed or restricted evidence before saving', async () => {
  for (const change of ['edit', 'source', 'candidate', 'label', 'epoch', 'deleted']) {
    const { merged, n, extra, task, output } = mergedOrganization()
    const id = uid()
    const candidate = draft('缓存策略', change === 'candidate' ? 'Wiki' : 'Examples')
    candidate.title = '缓存'
    const initial = dispatch(merged, { op: 'save', id, v: 0, data: candidate })
    const f = fixture(initial)
    await assert.rejects(
      processAI(f.store, task, async (body, embedding) => {
        const { s, rev } = await f.store.read()
        if (change === 'edit')
          assert(
            await f.store.commit(
              rev,
              dispatch(s, {
                op: 'save',
                id: n.id,
                v: n.v,
                data: { ...n, body: 'Manual edit' },
              }),
            ),
          )
        else {
          if (change === 'source') note(s, extra)!.allow = false
          if (change === 'label') note(s, id)!.tags.push('private')
          if (change === 'candidate') {
            assert.match(JSON.stringify(body), /缓存策略/)
            note(s, id)!.v++
          }
          if (change === 'epoch') s.epoch++
          if (change === 'deleted') s.notes = s.notes.filter((m) => m.id !== n.id)
          assert(await f.store.commit(rev, s))
        }
        return provider(output)(body, embedding)
      }),
      /version changed/i,
    )
    assert.equal(f.settled, 1)
    assert.equal(f.work.length, 0)
    assert.notEqual(note(f.state, n.id)?.author, 'AI')
  }
})

test('Organize stops when a merged source is restricted before dispatch or during the final save', async () => {
  for (const step of ['Checked note permissions', 'Prepared note changes']) {
    const { merged, n, extra, task, output } = mergedOrganization()
    const f = fixture(merged)
    await assert.rejects(
      processAI(f.store, task, provider(output), async (current) => {
        if (current !== step) return
        const { s, rev } = await f.store.read()
        const source = note(s, extra)!
        assert(
          await f.store.commit(
            rev,
            dispatch(s, {
              op: 'save',
              id: extra,
              v: source.v,
              data: { ...source, allow: false },
            }),
          ),
        )
      }),
      /Permissions or version changed/,
    )
    assert.equal(f.reservations.length, step === 'Checked note permissions' ? 0 : 1)
    assert.equal(f.settled, f.reservations.length)
    assert.deepEqual(note(f.state, n.id), n)
    assert.equal(f.work.length, 0)
  }
})

test('Only a current permitted organization job can receive a manual retry ID', () => {
  const { merged, n, extra, task } = mergedOrganization()
  const retry = manualOrganizationRetry(merged, task)!
  assert(retry.manualRetry)
  assert.notEqual(manualOrganizationRetry(merged, retry)?.manualRetry, retry.manualRetry)
  assert.equal(task.manualRetry, undefined)
  assert.equal(manualOrganizationRetry(merged, { ...task, f: 'index' }), undefined)
  assert.equal(manualOrganizationRetry(merged, { ...task, epoch: task.epoch + 1 }), undefined)
  assert.equal(manualOrganizationRetry(merged, { ...task, versions: [n.v - 1] }), undefined)
  note(merged, extra)!.allow = false
  assert.equal(manualOrganizationRetry(merged, task), undefined)
})

test('Manual Organize uses one fresh reservation after exhaustion and fails closed on conflicts', async (t: test.TestContext) => {
  const originalRetries = process.env.AI_MAX_RETRIES
  process.env.AI_MAX_RETRIES = '2'
  t.after(() => {
    process.env.AI_MAX_RETRIES = originalRetries
  })
  for (const scenario of [
    'failed',
    'cached',
    'pending',
    'previous',
    'race',
    'saving',
    'offline',
    'block daily',
    'block monthly',
    'duplicate',
    'revoked',
  ]) {
    const { s, task, organized } = wikiFixture()
    const f = fixture(s)
    const retry = manualOrganizationRetry(s, task)!
    if (scenario === 'previous') retry.organizationKey = 'old'
    const keys: string[] = []
    const exhausted: string[] = []
    const writes: string[] = []
    let calls = 0
    const store = {
      ...f.store,
      db: {
        ...f.store.db,
        from: (table: string) => {
          if (table === 'prices') return f.store.db.from(table)
          let pattern = '',
            excluded = ''
          const query = {
            select: () => query,
            eq: (name: string, value: string) => {
              if (name === 'owner') assert.equal(value, f.store.o)
              if (name === 'feature') assert.equal(value, 'organize')
              return query
            },
            like: (name: string, value: string) => {
              assert.equal(name, 'key')
              if (exhausted.length) assert.equal(value, exhausted[0].slice(0, -1) + '%')
              pattern = value
              return query
            },
            neq: (_name: string, value: string) => {
              excluded = value
              return query
            },
            or: (filter: string) => {
              assert.match(filter, /held.gt.0,status.eq.pending/)
              return query
            },
            limit: () => {
              assert.equal(table, 'ledger')
              assert.match(pattern, /-%$/)
              if (excluded) assert.equal(excluded, keys[0])
              if (scenario === 'offline') return { error: true }
              if (scenario === 'saving') return { data: [{ status: 'settled', held: 0 }] }
              if (scenario === 'pending' || pattern === 'old-%' || (scenario === 'race' && excluded))
                return { data: [{ status: 'pending', held: 100 }] }
              return { data: [] }
            },
            maybeSingle: () => {
              if (table === 'ledger') return { data: { status: 'failed', held: 0 } }
              return { data: scenario === 'cached' ? { value: organized } : null }
            },
            upsert: () => ({}),
          }
          return query
        },
      },
      rpc: async (fn: string, args: { k: string; failed: boolean; bound: number }) => {
        if (fn === 'reserve') {
          if (!args.k.includes('-manual-')) {
            exhausted.push(args.k)
            return 'duplicate'
          }
          keys.push(args.k)
          assert(args.bound > 0)
          if (scenario.startsWith('block') || scenario === 'duplicate') return scenario
          if (scenario === 'revoked') await f.store.commit(1, { ...s, epoch: s.epoch + 1 })
        }
        if (fn === 'settle') {
          assert.equal(args.failed, scenario !== 'failed')
          writes.push(args.k)
        }
        return f.store.rpc(fn, args)
      },
    } as unknown as Store
    if (scenario === 'failed') {
      await assert.rejects(processAI(store, task, provider(organized)), /Retry limit reached/)
      assert.equal(exhausted.length, 3)
    }
    const run = processAI(store, retry, async (body, embedding) => {
      calls++
      return provider(organized)(body, embedding)
    })
    if (scenario === 'failed' || scenario === 'cached') await run
    else
      await assert.rejects(
        run,
        /unsettled|Waiting|Database unavailable|block|Retry limit|version changed/,
      )
    assert.equal(calls, scenario === 'failed' ? 1 : 0, scenario)
    assert.equal(f.state.notes[0].v, ['cached', 'failed'].includes(scenario) ? 2 : 1)
    assert.equal(
      keys.length,
      ['cached', 'pending', 'previous', 'saving', 'offline'].includes(scenario) ? 0 : 1,
    )
    if (keys.length) assert(keys[0].endsWith('-manual-' + retry.manualRetry + '-0'))
    assert.deepEqual(writes, ['failed', 'race', 'revoked'].includes(scenario) ? keys : [])
  }
})

function competingOrganization(status: string, ageMs: number = 0) {
  const { s, organized, task } = wikiFixture()
  const { store } = fixture(s)
  const attempts: string[] = [],
    settlements: string[] = []
  const options = { cached: false, revoke: false, block: false }
  const at = new Date(Date.now() - ageMs).toISOString()
  let calls = 0
  const worker = {
    ...store,
    db: {
      ...store.db,
      from: (table: string) => {
        if (table === 'prices') return store.db.from(table)
        assert(['responses', 'ledger'].includes(table))
        const filters: Record<string, string> = {}
        const query = {
          select: () => query,
          eq: (field: string, value: string) => {
            filters[field] = value
            return query
          },
          maybeSingle: async () => {
            assert.equal(filters.owner, store.o)
            if (table === 'responses')
              return { data: attempts.length && options.cached ? { value: organized } : null }
            assert.equal(filters.feature, 'organize')
            assert.equal(filters.key, attempts[0])
            if (options.revoke) await store.commit(1, { ...s, prefs: { ...s.prefs, ai: false } })
            return { data: { status, at } }
          },
          upsert: () => ({}),
        }
        return query
      },
    },
    rpc: async (fn: string, args: { k: string; attempt_no: number }) => {
      if (fn === 'reserve') {
        attempts.push(args.k)
        if (!args.attempt_no) return 'duplicate'
        if (options.block) return 'block daily'
      }
      if (fn === 'settle') settlements.push(args.k)
      return store.rpc(fn, args)
    },
  } as unknown as Store
  const send: Provider = async (body: object, embedding: boolean) => {
    calls++
    return provider(organized)(body, embedding)
  }
  return {
    options,
    attempts,
    settlements,
    worker,
    task,
    send,
    get calls() {
      return calls
    },
    run: () => processAI(worker, task, send),
  }
}

test('A lost settlement retries only the ledger write and verifies a lost acknowledgement', async () => {
  for (const mode of ['write', 'acknowledgement', 'mismatch']) {
    const { s, task, organized } = wikiFixture()
    const f = fixture(s)
    const writes: object[] = []
    let calls = 0
    const store = {
      ...f.store,
      db: {
        ...f.store.db,
        from: (table: string) => {
          if (table !== 'ledger') return f.store.db.from(table)
          const record = {
            status: 'settled', held: 0, input: mode === 'mismatch' ? 99 : 60,
            cached: 0, output: 20, reasoning: 0,
          }
          const q = { select: () => q, eq: () => q, maybeSingle: () => ({ data: record }) }
          return q
        },
      },
      rpc: async (fn: string, args: object) => {
        if (fn !== 'settle') return f.store.rpc(fn, args)
        writes.push(args)
        if (writes.length === 1) throw Error('Connection lost')
        return mode === 'write'
      },
    } as unknown as Store
    const result = processAI(store, task, async (body, embedding) => {
      calls++
      return provider(organized)(body, embedding)
    })
    if (mode === 'mismatch') await assert.rejects(result, /Settlement failed/)
    else await result
    assert.equal(writes.length, 2)
    assert.deepEqual(writes[0], writes[1])
    assert.equal(calls, 1)
    assert.equal(f.state.notes[0].v, mode === 'mismatch' ? 1 : 2)
  }
})

test('Organize reuses a late response only while the original revision is permitted', async () => {
  for (const revoke of [false, true]) {
    const job = competingOrganization('settled')
    job.options.cached = true
    job.options.revoke = revoke
    if (revoke) await assert.rejects(job.run(), /Permissions or version changed/)
    else await job.run()
    assert.equal((await job.worker.read()).s.notes[0].v, revoke ? 1 : 2)
    assert.equal(job.calls, 0)
    assert.deepEqual(job.settlements, [])
  }
})

test('Organize waits for recent reservations without dropping job progress or dispatching', async () => {
  for (const status of ['pending', 'settled']) {
    const { worker, task, send, settlements } = competingOrganization(status)
    const queue = [{ kind: 'ai', key: 'organize', claim_id: uid(), tries: 2, payload: task }]
    const outcomes: { status?: string; error?: string }[] = []
    await drain(
      {
        ...worker,
        rpc: async (fn: string, args: { patch: { status?: string } }) => {
          if (fn === 'claim') return queue.splice(0)
          if (fn === 'update_job') {
            if (args.patch.status) outcomes.push(args.patch)
            return true
          }
          return worker.rpc(fn, args)
        },
      } as unknown as Store,
      1,
      send,
    )
    assert.equal(outcomes[0].status, 'ready')
    assert.match(outcomes[0].error!, /organization/)
    assert(!('payload' in outcomes[0]))
    assert.deepEqual(settlements, [])
  }
})

test('Organize respects retry limits and meters only a fresh retry after a failed or stale request', async (t: test.TestContext) => {
  await assert.rejects(competingOrganization('failed').run(), /Retry limit reached/)
  process.env.AI_MAX_RETRIES = '1'
  t.after(() => {
    process.env.AI_MAX_RETRIES = '0'
  })
  for (const status of ['failed', 'pending', 'settled']) {
    const job = competingOrganization(status, status === 'failed' ? 0 : 300_000)
    await job.run()
    assert.equal(job.calls, 1)
    assert.equal(job.attempts.length, 2)
    assert.equal(job.attempts[1], job.attempts[0].replace(/-0$/, '-1'))
    assert.deepEqual(job.settlements, [job.attempts[1]])
  }
  for (const block of [false, true]) {
    const job = competingOrganization(block ? 'failed' : 'block daily')
    job.options.block = block
    await assert.rejects(job.run(), /block daily/)
    assert.equal(job.calls, 0)
    assert.deepEqual(job.settlements, [])
  }
})

test('a metered Wiki creation shares raw captures, keeps stable citations and respects privacy changes', async () => {
  const { s, source, organized, create, task } = wikiFixture()
  const f = fixture(s)
  await processAI(f.store, task, provider({ ...organized, folder: 'Wiki' }))
  const wiki = f.work[0].payload as AIJob
  assert.equal(wiki.f, 'wiki')
  assert.deepEqual(wiki.ids, [source.id])
  await processAI(f.store, wiki, provider(create))
  const [article, original] = f.state.notes
  assert.equal(article.folder, 'Wiki')
  assert.equal(article.title, create.title)
  assert.equal(original.folder, 'Inbox')
  assert.equal(original.status, 'active')
  assert.deepEqual(article.captures, [source.id])
  assert.deepEqual(f.state.captures, s.captures)
  assert.deepEqual(article.links, [original.id])
  assert.deepEqual(
    f.reservations.map((r: { f: string; bound: number }) => r.f),
    ['organize', 'wiki'],
  )
  assert.equal(f.work.length, 1)
  const ref = article.body.match(/\[\[([^\]]+)\]\]/)![1]
  const hidden = dispatch(f.state, {
    op: 'save',
    id: original.id,
    v: original.v,
    data: { ...original, title: 'Renamed', allow: false },
  })
  assert.equal(resolve(hidden, ref)?.id, original.id)
  assert(!allowed(hidden, note(hidden, article.id)))
  const deleted = dispatch(hidden, { op: 'delete', id: original.id, v: original.v + 1 })
  assert(!deleted.notes[0].body.includes(source.id))
  assert(!allowed(deleted, deleted.notes[0]))
  const zip = await pack(deleted, async () => new Blob())
  const restored = prepare(Buffer.from(JSON.stringify({ version: 1, state: deleted })), Buffer.from(zip))
  assert.equal(restored.state.notes[0].id, article.id)
})

test('one capture updates multiple Wiki sections, preserving later sections, source versions and other notes', async () => {
  const { s, source, organized, task } = wikiFixture()
  const body = '## TTL\n\nKeys expire.\n\n## Other\n\nKeep this paragraph.'
  let state = s
  for (const [title, folder] of [
    ['缓存', 'Wiki'],
    ['keys', 'Wiki/Systems'],
    ['keys', 'Private'],
  ]) {
    state = dispatch(
      state,
      { op: 'save', id: uid(), v: 0, data: { ...draft(body + '\n' + title, folder), title } },
      100,
    )
  }
  const [hidden, a, b] = state.notes
  hidden.allow = false
  const f = fixture(state)
  await processAI(f.store, task, async (request: object, embedding: boolean) => {
    assert(!JSON.stringify(request).includes(hidden.id))
    assert.match(JSON.stringify(request), /wikiTitle/)
    return provider({ ...organized, candidate: a.id, related: [a.id, b.id, hidden.id] })(
      request,
      embedding,
    )
  })
  assert.equal(f.work.length, 2)
  const response = {
    relationship: 'complementary',
    certain: true,
    addition: 'TTL is 60 seconds.',
    quotes: ['Keys expire.', source.body],
  }
  for (const w of f.work) await processAI(f.store, w.payload as AIJob, provider(response))
  for (const before of [a, b]) {
    const article = note(f.state, before.id)!
    assert.match(
      article.body,
      /Keys expire\.\n\nTTL is 60 seconds\.\n\nSource: \[\[mneme:.*\]\]\n\n## Other/,
    )
    assert.equal(article.created, 100)
    assert(article.at > article.created)
    assert.equal(article.history[0].body, before.body)
    assert.equal(article.v, 2)
    assert.deepEqual(article.captures, [before.id, source.id])
  }
  assert.equal(note(f.state, source.id)?.v, 2)
  assert.deepEqual(note(f.state, hidden.id), hidden)
  assert.deepEqual(f.state.captures, state.captures)
  await processAI(f.store, f.work[0].payload as AIJob, provider(response))
  assert.equal(f.settled, 3)
})

test('Wiki jobs avoid stale writes, blocked collections and duplicate topics', async () => {
  const { s, task, organized, create, source } = wikiFixture()
  const f = fixture(s)
  await processAI(f.store, task, provider(organized))
  const wiki = f.work[0].payload as AIJob
  const edited = fixture(
    dispatch(f.state, { op: 'save', id: source.id, v: 2, data: draft('Manual edit') }),
  )
  await processAI(edited.store, wiki, provider(create))
  assert.equal(edited.settled, 0)
  const blocked = fixture(structuredClone(f.state))
  blocked.state.prefs.blocked = ['Wiki']
  await processAI(blocked.store, wiki, provider(create))
  assert.equal(blocked.settled, 0)
  await processAI(f.store, wiki, provider({ ...create, certain: false }))
  assert.equal(f.state.notes.length, 1)
  const existing = fixture(
    dispatch(f.state, { op: 'save', id: uid(), v: 0, data: { ...draft('TTL', 'Wiki'), title: '缓存' } }),
  )
  await processAI(existing.store, wiki, provider(create))
  assert.equal(existing.state.notes.length, 2)
  const comparison = existing.work[0].payload as AIJob
  assert.deepEqual(comparison.ids, [existing.state.notes[0].id, source.id])
  await processAI(
    existing.store,
    comparison,
    provider({
      relationship: 'conflicting',
      quotes: ['TTL', source.body],
      certain: true,
      addition: 'TTL changed.',
    }),
  )
  assert.equal(existing.state.suggestions[0].reason, 'conflicting')
  assert.equal(existing.state.notes[0].v, 1)
})

test('shared embedding waiters recover from a failed lookup and save each note independently', async () => {
  let s = capture('共同段落')
  for (let i = 0; i < 4; i++) s = dispatch(s, { op: 'save', id: uid(), v: 0, data: draft('共同段落') })
  const { store, embed, f } = indexFixture(s)
  const saved: string[] = []
  let lookups = 0
  const worker = {
    ...store,
    db: {
      ...store.db,
      from: (table: string) => {
        if (table === 'chunks' && ++lookups === 1) throw Error('Lookup failed')
        return store.db.from(table)
      },
      rpc: async (fn: string, args: { doc: string }) => {
        if (args.doc === s.notes[3].id) return { error: 'restricted' }
        saved.push(args.doc)
        return store.db.rpc(fn, args)
      },
    },
    rpc: (fn: string, args: object) => (fn === 'find_notes' ? [] : store.rpc(fn, args)),
  } as unknown as Store
  const pending = new Map<string, Promise<string>>()
  const results = await Promise.allSettled(
    s.notes.map((n) =>
      processAI(worker, job(s, 'index', [n]).payload as AIJob, embed, undefined, pending),
    ),
  )
  assert.deepEqual(
    results.map((r) => r.status),
    ['rejected', 'fulfilled', 'fulfilled', 'rejected', 'fulfilled'],
  )
  assert.deepEqual(new Set(saved), new Set([s.notes[1].id, s.notes[2].id, s.notes[4].id]))
  assert.equal(lookups, 2)
  assert.equal(f.reservations.length, 1)
  assert.equal(f.settled, 1)
  assert.equal(pending.size, 0)
})

test('workers index five notes at once and reuse the shared passage across all five', async () => {
  let s = capture('First\n\n## 共同主题\n共同段落')
  for (const text of ['第二', 'Third', '第四', 'Fifth', '第六', 'Seventh']) {
    s = dispatch(s, { op: 'save', id: uid(), v: 0, data: draft(text + '\n\n## 共同主题\n共同段落') })
  }
  const { store, embed, f, writes } = indexFixture(s)
  const queue = [...s.notes].reverse().map((n) => job(s, 'index', [n]))
  queue.splice(6, 0, { key: 'cleanup', kind: 'cleanup', payload: [] })
  const done: string[] = []
  let active = 0
  let peak = 0
  const worker = {
    ...store,
    rpc: async (fn: string, args: { job_key: string; patch: { status?: string } }) => {
      if (fn === 'claim')
        return queue.splice(0, 1).map((entry: Work) => ({ ...entry, tries: 1, claim_id: uid() }))
      if (fn === 'update_job') {
        if (args.job_key === 'cleanup') assert.equal(done.length, 6)
        if (args.patch.status) {
          assert.equal(args.patch.status, 'done')
          done.push(args.job_key)
        }
        return true
      }
      if (fn === 'find_notes') return []
      return store.rpc(fn, args)
    },
  } as unknown as Store
  const provider: Provider = async (body: object, embedding: boolean) => {
    peak = Math.max(peak, ++active)
    await new Promise((resolve) => setImmediate(resolve))
    active--
    return embed(body, embedding)
  }
  await drain(worker, undefined, provider)
  assert.equal(peak, 5)
  assert.equal(active, 0)
  assert.equal(done.length, 5)
  assert.equal(queue.length, 3)
  assert.equal(f.reservations.length, 6)
  assert.equal(f.settled, 6)
  assert.equal(writes.length, 10)

  // A non-index job waits for the preceding note before doing any work.
  await drain(worker, 2, provider)
  assert.equal(done.at(-1), 'cleanup')
  assert.equal(queue.length, 1)
})

test('a larger claim limit still caps active indexing at five and drains on claim failure', async () => {
  let s = capture('One')
  for (const text of ['二', 'Three', '四', 'Five', '六']) {
    s = dispatch(s, { op: 'save', id: uid(), v: 0, data: draft(text) })
  }
  const { store, embed, f } = indexFixture(s)
  const queue = s.notes.map((n) => job(s, 'index', [n]))
  let done = 0
  const worker = {
    ...store,
    rpc: async (fn: string, args: { patch: { status?: string } }) => {
      if (fn === 'claim') {
        const next = queue.shift()
        if (!next) throw Error('Claim unavailable')
        return [{ ...next, tries: 1, claim_id: uid() }]
      }
      if (fn === 'update_job') {
        if (args.patch.status === 'done') done++
        return true
      }
      if (fn === 'find_notes') return []
      return store.rpc(fn, args)
    },
  } as unknown as Store
  let active = 0
  let peak = 0
  await assert.rejects(
    drain(worker, 7, async (body: object, embedding: boolean) => {
      peak = Math.max(peak, ++active)
      await new Promise((resolve) => setImmediate(resolve))
      active--
      return embed(body, embedding)
    }),
    /Claim unavailable/,
  )
  assert.equal(peak, 5)
  assert.equal(active, 0)
  assert.equal(done, 6)
  assert.equal(f.settled, 6)
})

test('indexing drops a speculative response if the revision changed during lookup', async () => {
  const { store, task, f, embed, writes } = indexFixture(capture('版本'))
  const keys: string[] = []
  const db = store.db
  const worker = {
    ...store,
    db: {
      ...db,
      from: (table: string) => {
        if (table !== 'responses') return db.from(table)
        const query = {
          select: () => query,
          eq: (key: string, value: string) => {
            if (key === 'key') keys.push(value)
            return query
          },
          maybeSingle: () => ({ data: keys.length === 1 ? { value: 'stale' } : null }),
          upsert: () => ({}),
        }
        return query
      },
    },
  } as unknown as Store
  await processAI(worker, task, embed, async () => {
    if (!writes.length) assert(await store.commit(1, f.state))
  })
  assert.equal(new Set(keys).size, 2)
  assert.equal(f.settled, 1)
  assert.deepEqual(writes, [0])
})

function longTelegram(text: string) {
  const s = empty()
  Object.assign(s.prefs, { ai: true, organize: true, telegram: true })
  const work: Work[] = []
  let pending = s
  const messages = text.match(/[\s\S]{1,3000}/gu)!
  for (const [i, raw] of messages.entries()) {
    const update = { update_id: i, message: { text: raw, date: 100 + i } }
    pending = receive(
      pending,
      update as unknown as Parameters<typeof receive>[1],
      work,
      'bot',
      1000 + i,
    )
  }
  const ready = finishTelegramBatch(pending, work, pending.telegramBatch!.token)
  return { f: fixture(ready), task: work.find((job) => job.kind === 'ai')!.payload as AIJob, ready }
}

test('Retry reuses a nine-topic Telegram outline across prompt edits without a new outline charge', async () => {
  const { f, task, ready } = longTelegram('样本。'.repeat(1000))
  const headings = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬']
  const retry = manualOrganizationRetry(ready, { ...task, organizationKey: 'old-outline' })!
  const store = {
    ...f.store,
    db: {
      ...f.store.db,
      from(table: string) {
        if (table !== 'responses') return f.store.db.from(table)
        const filters: Record<string, unknown> = {}
        const query = {
          select: () => query,
          eq(name: string, value: unknown) {
            filters[name] = value
            return query
          },
          maybeSingle() {
            if (filters.key !== retry.organizationKey) return { data: null }
            assert.deepEqual(filters, { owner: f.store.o, key: retry.organizationKey, rev: 1 })
            return { data: { value: { headings } } }
          },
        }
        return query
      },
    },
  } as unknown as Store
  let next = await processAI(store, retry, async () => assert.fail('Unexpected outline request'))
  assert.deepEqual(next?.telegramDraft?.headings, headings)
  assert.equal(f.reservations.length, 0)
  assert.equal(next?.manualRetry, undefined)
  const sections: string[] = []
  while (next) {
    next = await processAI(f.store, next, async (request, embedding) => {
      const input = JSON.parse((request as { messages: { content: string }[] }).messages[1].content)
      assert.deepEqual(input.headings, headings)
      if (input.task === 'telegram-metadata') return provider(wikiFixture().organized)(request, embedding)
      assert.equal(input.task, 'telegram-section')
      sections.push(input.text)
      return provider({ blocks: [{ topic: 9, markdown: input.text }] })(request, embedding)
    })
  }
  assert.equal(sections.join(''), ready.notes[0].body)
  assert.equal(f.state.notes[0].body, ['## 壬', ...sections].join('\n\n'))
  assert.equal(f.settled, sections.length + 1)
})

test('Telegram assigns topic numbers after removing blank and repeated outline labels', async () => {
  const { f, task } = longTelegram('示例。'.repeat(900))
  const headings = [' 交易 ', '## 交易', '', 'Open interest', 'ＯＰＥＮ  Interest', '成交量']
  const next = await processAI(f.store, task, provider({ headings }))
  assert.deepEqual(next?.telegramDraft?.headings, ['交易', 'Open interest', '成交量'])
})

test('Oversized and malformed outlines retain every Telegram passage in order', async () => {
  for (const output of [{ headings: ['长'.repeat(1200)] }, { headings: null }]) {
    const { f, task, ready } = longTelegram('开始。' + '保留原文。'.repeat(600) + '结束。')
    let next = await processAI(f.store, task, provider(output))
    assert.deepEqual(next?.telegramDraft?.headings, [])
    while (next) {
      next = await processAI(f.store, next, async (request, embedding) => {
        const input = JSON.parse((request as { messages: { content: string }[] }).messages[1].content)
        assert.deepEqual(input.headings, [])
        if (input.task === 'telegram-metadata') return provider(wikiFixture().organized)(request, embedding)
        assert.equal(input.task, 'telegram-section')
        return provider({ blocks: [{ topic: 1, markdown: input.text }] })(request, embedding)
      })
    }
    assert.equal(f.state.notes[0].body.replaceAll('\n\n', ''), ready.notes[0].body)
  }
})

test('Telegram outline fallback never bypasses budget failures', async () => {
  const { f, task } = longTelegram('预算。'.repeat(900))
  const store = { ...f.store, rpc: async () => 'block daily' } as unknown as Store
  await assert.rejects(
    processAI(store, task, async () => assert.fail('Unbudgeted call')),
    /block daily/,
  )
})

test('Unusable AI responses have distinct safe job errors and settle once', async () => {
  for (const [value, truncated, message] of [
    ['{"private":', true, 'AI output reached the token limit'],
    ['{"private":', false, 'AI returned invalid JSON'],
    [null, false, 'AI returned an empty response'],
    ['{"private":true}', false, 'AI response did not match the expected format'],
  ] as const) {
    const { s } = wikiFixture()
    s.prefs.classify = true
    const task = job(s, 'classify', s.notes).payload as AIJob
    const f = fixture(s)
    await assert.rejects(
      processAI(f.store, task, async () => ({ value, truncated, i: 50, c: 0, u: 20, r: 0 })),
      (error: unknown) => jobError(error) === message,
    )
    assert.equal(f.settled, 1)
  }
})

test('Long Telegram batches share an outline and assemble detailed Markdown with one final save', async () => {
  const { f, task, ready } = longTelegram(
    '缓存设置与价格变动。\n\nProduct cache details.\n\n'.repeat(760) + '尾声 60 seconds.',
  )
  const original = ready.notes[0]
  const inputs: string[] = []
  const stages: string[] = []
  const headings = ['缓存设置', 'Pricing']
  const model: Provider = async (request, embedding) => {
    assert(Buffer.byteLength(JSON.stringify(request)) <= 28500)
    const input = JSON.parse((request as { messages: { content: string }[] }).messages[1].content)
    stages.push(input.task)
    if (input.task === 'telegram-outline') return provider({ headings })(request, embedding)
    assert.deepEqual(input.headings, headings)
    if (input.task === 'telegram-section') {
      inputs.push(input.text)
      assert.equal(input.section, inputs.length)
      return provider({ blocks: [{ topic: input.section % 2 ? 2 : 1, markdown: input.text }] })(
        request,
        embedding,
      )
    }
    assert.equal(input.task, 'telegram-metadata')
    assert(input.body.length < original.body.length)
    return provider(wikiFixture().organized)(request, embedding)
  }
  let next: AIJob | undefined = task
  while (next) {
    assert(stages.length < 40)
    assert.deepEqual(f.state.notes[0], original)
    assert.equal(f.work.length, 0)
    next = await processAI(f.store, JSON.parse(JSON.stringify(next)), model)
  }
  assert(inputs.length > 2)
  assert.equal(inputs.join(''), original.body)
  assert.equal(stages.length, inputs.length + 2)
  assert.equal(f.settled, stages.length)
  assert.deepEqual(f.state.captures, ready.captures)
  const saved = f.state.notes[0]
  assert.equal(saved.v, 2)
  assert.equal(
    saved.body,
    [
      '## 缓存设置',
      ...inputs.filter((_, i) => i % 2 === 1),
      '## Pricing',
      ...inputs.filter((_, i) => i % 2 === 0),
    ].join('\n\n'),
  )
})

test('Long Telegram organization checks the complete original and retains oversized fenced code', async () => {
  const fence = '```js\n' + 'const value = 3;\n'.repeat(900) + '```'
  const { f, task, ready } = longTelegram('Expire after 60 seconds.\n\n' + fence + '\n\nEnd.')
  const original = ready.notes[0]
  let next = await processAI(f.store, task, provider({ headings: [] }))
  while (next) {
    const draft = next.telegramDraft!
    next = await processAI(
      f.store,
      next,
      draft.sections.length === draft.count
        ? provider(wikiFixture().organized)
        : async (request, embedding) => {
            const input = JSON.parse(
              (request as { messages: { content: string }[] }).messages[1].content,
            )
            assert(!input.text.includes('const value'))
            return provider({
              blocks: [{ topic: 0, markdown: input.text.replace('60 seconds', '60 minutes') }],
            })(request, embedding)
          },
    )
  }
  const [review] = f.state.organizationReviews!
  assert.deepEqual(review.flags, ['number'])
  assert(review.changes.body.includes(original.body.match(/```[\s\S]*?```/)![0]))
  assert.match(review.changes.body, /60 minutes/)
  assert.deepEqual(f.state.notes[0], original)
  assert.deepEqual(f.state.captures, ready.captures)
  assert.equal(f.work.length, 0)
})

test('A changed Telegram note stops a checkpointed organization before another charge', async () => {
  const { f, task, ready } = longTelegram('交易数据。'.repeat(1800))
  const next = await processAI(f.store, task, provider({ headings: ['数据'] }))
  assert(next?.telegramDraft)
  const n = ready.notes[0]
  assert(
    await f.store.commit(
      1,
      dispatch(ready, { op: 'save', id: n.id, v: n.v, data: draft('Edited') }),
    ),
  )
  assert.equal(await processAI(f.store, next, async () => assert.fail('Stale request')), undefined)
  assert.equal(f.settled, 1)
  assert.equal(f.state.notes[0].body, 'Edited')
})

test('Blank Telegram sections retain their source and wait for approval', async () => {
  const { f, task, ready } = longTelegram('中英 text 📝'.repeat(800))
  let next = await processAI(f.store, task, provider({ headings: [] }))
  while (next) {
    const draft = next.telegramDraft!
    next = await processAI(
      f.store,
      next,
      provider(draft.sections.length === draft.count ? wikiFixture().organized : { blocks: [] }),
    )
  }
  const [review] = f.state.organizationReviews!
  assert.deepEqual(review.flags, ['body'])
  assert.equal(review.changes.body.replaceAll('\n\n', ''), ready.notes[0].body)
  assert.deepEqual(f.state.notes, ready.notes)
})

test('Short Telegram text still uses one standard organization request', async () => {
  const { f, task } = longTelegram('缓存 keys expire after 60 seconds.')
  const result = await processAI(f.store, task, async (request, embedding) => {
    assert.doesNotMatch(JSON.stringify(request), /telegram-outline|telegram-section/)
    return provider(wikiFixture().organized)(request, embedding)
  })
  assert.equal(result, undefined)
  assert.equal(f.state.notes[0].v, 2)
  assert.equal(f.settled, 1)
})

test('unsupported card jobs finish with a draft and retry can save a supported card', async () => {
  const s = capture('Water turns to ice. 水结冰。')
  s.prefs.cards = true
  const task = job(s, 'cards', s.notes).payload as AIJob
  const f = fixture(s)
  const output = {
    question: 'What can water turn into?',
    answer: 'Ice',
    quotes: ['Water turns to ice.'],
    supported: false,
    requiresAll: false,
  }
  await processAI(f.store, task, provider(output))
  const review = f.state.cardReviews![0]
  assert.deepEqual(review.flags, ['support'])
  const work: Work[] = []
  const next = decideCard(f.state, review.id, 'retry', work)!
  assert(await f.store.commit(2, next, work))
  await processAI(f.store, work[0].payload as AIJob, provider({ ...output, supported: true }))
  assert.equal(f.state.cards.length, 1)
  assert.equal(f.state.cardReviews?.length, 0)
  const saved = f.state
  await processAI(f.store, task, provider(output))
  assert.equal(f.state, saved)
})

test('A short readable article and a long document digest survive the old size cutoffs', async () => {
  const text = '短文也能提供有用的上下文。'
  const short = await article(
    sampleUrl,
    async () => ({
      html: '<html><body><article><p>' + text + '</p></article></body></html>',
    }),
    dns,
  )
  assert.match(short.text, /短文/)
  const s = capture(sampleUrl)
  s.prefs.organize = true
  const f = fixture(s)
  await processExtraction(f.store, extraction(s), undefined, async () => ({
    url: sampleUrl,
    title: 'Test',
    text: '示例'.repeat(1400),
  }))
  const digest = '摘要。'.repeat(260)
  await processAI(f.store, f.work[0].payload as AIJob, async (request, embedding) => {
    if (JSON.stringify(request).includes('Return a concise digest'))
      return provider({ digest })(request, embedding)
    assert(JSON.stringify(request).includes(digest))
    return provider({ ...wikiFixture().organized, markdown: digest })(request, embedding)
  })
  assert.equal(f.state.notes[0].body, digest)
  assert.equal(f.settled, 2)
})

test('Long web notes keep all passages and preserve failed sections for review', async () => {
  const body = '前言。' + '正文段落。'.repeat(820) + '结尾。'
  const s = capture(body)
  s.prefs.organize = true
  s.notes[0].tags = Array.from({ length: 200 }, (_, i) => 'x'.repeat(260) + i)
  const f = fixture(s)
  let next: AIJob | undefined = job(s, 'organize', s.notes).payload as AIJob
  const passages: string[] = []
  while (next) {
    next = await processAI(f.store, next, async (request, embedding) => {
      const input = JSON.parse((request as { messages: { content: string }[] }).messages[1].content)
      assert(Buffer.byteLength(JSON.stringify(request)) <= 28500)
      if (input.task === 'telegram-outline') return provider({ headings: [] })(request, embedding)
      if (input.task === 'telegram-metadata') {
        assert.deepEqual(input.labels, [])
        return provider(wikiFixture().organized)(request, embedding)
      }
      assert.equal(input.task, 'telegram-section')
      passages.push(input.text)
      return provider(input.section === 2 ? null : { blocks: [{ topic: 0, markdown: input.text }] })(
        request,
        embedding,
      )
    })
  }
  assert.equal(passages.join(''), body)
  assert.deepEqual(f.state.notes, s.notes)
  const [review] = f.state.organizationReviews!
  assert.deepEqual(review.flags, ['body'])
  assert.equal(review.changes.body, passages.join('\n\n'))
})

test('A truncated single response switches to sections once and keeps them if metadata fails', async () => {
  const { s, task, source } = wikiFixture()
  const f = fixture(s)
  let next = await processAI(f.store, task, async () => ({
    value: '{',
    i: 20,
    c: 0,
    u: 2304,
    r: 0,
    truncated: true,
  }))
  assert(next?.split)
  next = await processAI(f.store, next, provider({ headings: [] }))
  assert(next?.telegramDraft)
  const markdown = source.body + ' Edited.'
  next = await processAI(f.store, next, provider({ blocks: [{ topic: 0, markdown }] }))
  assert(next)
  await processAI(f.store, next, provider(null))
  const [review] = f.state.organizationReviews!
  assert.equal(review.changes.body, markdown)
  assert.equal(review.changes.title, source.title)
  assert.deepEqual(f.state.notes, s.notes)
  assert.equal(f.settled, 4)
})

test('Oversized generated fields preserve current values and route the proposal to review', async () => {
  const { s, source, organized, task } = wikiFixture()
  source.title = 'a'.repeat(400)
  const f = fixture(s)
  await processAI(
    f.store,
    task,
    provider({
      ...organized,
      title: 'x'.repeat(501),
      folder: 'f'.repeat(301),
      tags: ['t'.repeat(301)],
      markdown: '文'.repeat(200001),
    }),
  )
  const [review] = f.state.organizationReviews!
  assert.deepEqual(review.flags, ['size', 'metadata'])
  for (const field of ['title', 'folder', 'tags', 'body'] as const)
    assert.deepEqual(review.changes[field], source[field])
  assert.deepEqual(f.state.notes, s.notes)
  const updated = dispatch(s, { op: 'save', id: source.id, v: source.v, data: { ...source, title: 'New' } })
  assert(schema.safeParse(updated).success)
  assert.equal(updated.notes[0].history[0].title, source.title)
})

test('Generated cards use bounded excerpts and oversized questions wait for retry', async () => {
  const s = capture('Evidence. ' + '长篇。'.repeat(4000))
  s.prefs.cards = true
  const f = fixture(s)
  await processAI(f.store, job(s, 'cards', s.notes).payload as AIJob, async (request, embedding) => {
    const input = JSON.parse((request as { messages: { content: string }[] }).messages[1].content)
    assert(input.excerpts)
    assert(input.notes[0].includes('Evidence.'))
    return provider({
      supported: true,
      requiresAll: false,
      question: 'q'.repeat(3001),
      answer: 'Evidence.',
      quotes: ['Evidence.'],
    })(request, embedding)
  })
  const [review] = f.state.cardReviews!
  assert.deepEqual(review.flags, ['size'])
  assert.equal(decideCard(f.state, review.id, 'approve', []), undefined)
  assert(decideCard(f.state, review.id, 'retry', []))
})

test('Large Wiki creation uses every section, Wiki permissions and an exact original quote', async () => {
  const { s, source, create } = wikiFixture()
  s.prefs.organize = false
  source.body += '中文。'.repeat(2400)
  const f = fixture(s)
  let next: AIJob | undefined = job(s, 'wiki', [source]).payload as AIJob
  const sections: string[] = []
  while (next) {
    next = await processAI(f.store, next, async (request, embedding) => {
      const input = JSON.parse((request as { messages: { content: string }[] }).messages[1].content)
      if (input.task === 'section-only') {
        sections.push(input.text)
        return provider({ digest: input.text.slice(0, 80) })(request, embedding)
      }
      assert(input.source.includes(create.quote))
      return provider(create)(request, embedding)
    })
  }
  assert.equal(sections.join(''), source.body)
  assert.equal(f.state.notes[0].folder, 'Wiki')
  assert(f.reservations.every((r) => r.f === 'wiki'))
})
