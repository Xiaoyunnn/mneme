import type { Checkpoint } from './lease'
import { Api, InlineKeyboard, type Context } from 'grammy'
import { timingSafeEqual } from 'node:crypto'
import {
  type Note,
  type Card,
  type Capture,
  type CardSource,
  uid,
  draft,
  day,
  randomNote,
  current,
  note,
  grades,
  previews,
  allowed,
  related,
  eligible,
  fileSchema,
  type Asset,
  type State,
} from '../shared/core'
import { change, zone, production, env, hash, enabled, type Store, type Work } from './db'
import { type Hit, ask, evaluate } from './ai'
import { removedAssets } from '../shared/portable'
import { planCapture } from './ingest'
import { matchesImage } from './extract/image'
import { meter } from './meter'
import { appendReply, chooseAppend, startAppend, type AppendReceipt } from './telegram-append'
type Update = Context['update']
const extensions: Record<Asset['mime'], string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
}
export function valid(u: Update, secret: string) {
  const m = u?.message,
    cb = u?.callback_query,
    chat = m?.chat || cb?.message?.chat,
    from = m?.from || cb?.from
  return (
    !!env.TELEGRAM_WEBHOOK_SECRET &&
    timingSafeEqual(Buffer.from(hash(secret)), Buffer.from(hash(env.TELEGRAM_WEBHOOK_SECRET))) &&
    Number.isSafeInteger(u?.update_id) &&
    chat?.type === 'private' &&
    Number.isSafeInteger(from?.id) &&
    Number.isSafeInteger(chat.id) &&
    String(chat.id) === env.TELEGRAM_CHAT_ID &&
    String(from?.id) === env.TELEGRAM_ALLOWED_USER_ID
  )
}
const batchDelay = 5000
const batchCommand = /^\/(save|append)(?:@\w+)?(?:\s|$)/

// Only the timer for the latest part can finish the batch. The edit, confirmation
// and any processing jobs are committed together, including on worker redelivery.
export function finishTelegramBatch(s: State, work: Work[], token: string) {
  const batch = s.telegramBatch
  if (!batch || batch.token !== token) return s
  const next = { ...s }
  delete next.telegramBatch
  const [first, ...rest] = batch.parts
  const raw = batch.parts.map((part) => part.raw).join('\n')
  const receipt: Payload = { id: first.id, cmd: 'saved', text: '', epoch: batch.epoch }
  const current = s.prefs.telegram && batch.epoch === s.epoch
  // Only the incoming tg: key should deduplicate a webhook commit. A timer may
  // race a new command to close this batch, in which case the loser must rebase.
  if (s.prefs.telegram) work.push({ key: 'batch:' + uid(), kind: 'telegram', payload: receipt })
  if (batchCommand.exec(first.raw)?.[1] === 'append') {
    receipt.cmd = 'append'
    if (!current) {
      receipt.append = { status: 'stale' }
      return next
    }
    const [updated, append] = startAppend(next, first.id, raw, first.at, batch.parts)
    receipt.append = append
    return updated
  }
  const data = draft(raw.replace(/^\/save(?:@\w+)?(?:\s+|$)/, ''))
  data.tags = [...new Set(data.tags.filter((tag) => tag.length <= 300))].slice(0, 200)
  const saved = change(
    next,
    {
      op: 'save',
      id: first.id,
      v: 0,
      data,
      raw: first.raw,
      created: first.at,
      telegramParts: rest,
      source: first.forwarded ? 'Telegram · forwarded' : 'Telegram',
    },
    first.id,
    'Telegram',
  )
  if (current) receipt.processing = planCapture(saved, note(saved, first.id)!, work, true)
  return saved
}

export async function waitForTelegramBatch(store: Store, token: string, until: number) {
  const delay = until - Date.now()
  if (delay > 0) await new Promise((done) => setTimeout(done, delay))
  await store.mutate((s, work) => finishTelegramBatch(s, work, token))
}

export function receive(s: State, u: Update, work: Work[], bot: string, now = Date.now()) {
  if (!s.prefs.telegram) throw Error('Telegram disabled')
  const m = u.message,
    content = m?.text || m?.caption || '',
    cmd = content.match(/^\/(\w+)(?:@\w+)?(?:\s|$)/)?.[1]
  const key = 'tg:' + bot + ':' + u.update_id
  const id = uid(),
    photo = m?.photo?.at(-1),
    mime = photo ? 'image/jpeg' : fileSchema.shape.mime.safeParse(m?.document?.mime_type).data
  const file = photo || m?.document
  const reply = m?.reply_to_message?.message_id
  const answer =
    !!reply &&
    s.prompt?.message === reply &&
    s.prompt.session === s.session?.id &&
    s.prompt.card === current(s)?.id
  const button = u.callback_query?.data
  const batch = s.telegramBatch
  const text = !answer && (!cmd || cmd === 'save' || cmd === 'append') && m?.text
  if (batch?.parts.some((part) => part.update === u.update_id)) return s
  const overLimit =
    batch &&
    text &&
    batch.parts.reduce((length, part) => length + part.raw.length + 1, text.length) > 200000
  if (batch && (!text || now >= batch.until || batch.epoch !== s.epoch || overLimit))
    s = finishTelegramBatch(s, work, batch.token)
  if (text && m) {
    const part = {
      id,
      raw: text,
      at: m.date * 1000,
      forwarded: !!m.forward_origin,
      update: u.update_id,
    }
    const previous = s.telegramBatch
    const parts = [...(previous?.parts ?? []), part].sort((a, b) => a.update - b.update)
    // Concurrent webhooks can arrive out of order. Split at the command in
    // Telegram order so a late /append still owns its continuation.
    const boundary = parts.findIndex((p, i) => i > 0 && batchCommand.test(p.raw))
    if (previous && boundary > 0) {
      const older = { ...previous, parts: parts.splice(0, boundary) }
      s = finishTelegramBatch({ ...s, telegramBatch: older }, work, older.token)
    }
    const until = now + batchDelay
    const payload: Payload = { id, cmd: 'batch', text: '', epoch: s.epoch, batchUntil: until }
    work.push({ key, kind: 'telegram', payload })
    return { ...s, telegramBatch: { token: id, until, parts, epoch: s.epoch } }
  }
  if ((!answer && cmd === 'append') || button?.startsWith('append:')) {
    const [next, append] = button
      ? chooseAppend(s, button)
      : startAppend(s, id, m?.text ?? '', (m?.date ?? 0) * 1000)
    const payload: Payload = { id, cmd: 'append', text: '', append, epoch: s.epoch }
    work.push({ key, kind: 'telegram', payload })
    return next
  }
  const capture =
    m && (!m.document || mime) && !answer && (!cmd || cmd === 'save') && (content || file)
  const payload: Payload = {
    id,
    cmd: answer ? 'answer' : capture ? 'saved' : cmd || 'help',
    text: content.replace(/^\/\w+(?:@\w+)?\s*/, ''),
    callback: button,
    reply,
    file: file && mime ? { ref: file.file_id, mime, size: file.file_size } : undefined,
    epoch: s.epoch,
  }
  const receipt: Payload = { ...payload, text: capture ? '' : payload.text }
  work.push({ key, kind: 'telegram', payload: receipt })
  if (!capture) return s
  const data = draft(payload.text)
  const next = change(s, {
    op: 'save',
    id,
    v: 0,
    data,
    raw: content,
    created: m.date * 1000,
    source: m.forward_origin ? 'Telegram · forwarded' : 'Telegram',
  })
  if (!file) receipt.processing = planCapture(next, note(next, id)!, work, true)
  return next
}
export function due(s: State, now: number, tz: string = zone) {
  const clock = new Date(now).toLocaleTimeString('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
  })
  return s.prefs.telegram && s.prefs.delivery && clock >= s.prefs.time
}
export function daily(s: State, now: number, tz: string = zone): Work[] {
  return due(s, now, tz)
    ? [{ key: 'daily:' + day(now, tz), kind: 'delivery', payload: { date: day(now, tz) } }]
    : []
}
export type Payload = {
  batchUntil?: number
  append?: AppendReceipt
  id: string
  cmd: string
  text: string
  callback?: string
  reply?: number
  file?: { ref: string; size?: number; mime: Asset['mime'] }
  epoch: number
  processing?: boolean
  after?: string[]
  partial?: boolean
  stage?: 'extracted' | 'organized' | 'failed'
  v?: number
  date?: string
}
const link = (path: string = '') => env.APP_URL + path
export function callback(s: State, data: string) {
  const [action, session, pos, v, arg] = data.split(':')
  const c = current(s),
    r = s.session
  if (!c || !r || session !== r.id || +pos !== r.pos || +v !== c.v) throw Error('Stale button')
  if (action === 'learn') return change(s, { op: 'learn', session, id: c.id, v: c.v })
  if (action === 'rate') return change(s, { op: 'grade', session, id: c.id, v: c.v, rating: +arg })
  return s
}
export async function telegram(store: Store, p: Payload, checkpoint?: Checkpoint) {
  if (
    !production() ||
    env.TELEGRAM_ENABLED !== 'true' ||
    !env.TELEGRAM_BOT_TOKEN ||
    !env.TELEGRAM_CHAT_ID
  )
    return
  return deliver(store, p, new Api(env.TELEGRAM_BOT_TOKEN), env.TELEGRAM_CHAT_ID, fetch, checkpoint)
}
export async function deliver(
  store: Store,
  p: Payload,
  api: Pick<Api, 'sendMessage' | 'getFile'>,
  chat: string,
  download: typeof fetch = fetch,
  checkpoint?: Checkpoint,
) {
  let { s, rev } = await store.read()
  if (!s.prefs.telegram || (p.date && (!s.prefs.delivery || p.date !== day(Date.now(), zone))))
    return
  async function say(text: string, buttons?: InlineKeyboard) {
    await checkpoint?.('Prepared Telegram message')
    const latest = await store.read()
    if (!latest.s.prefs.telegram || latest.rev !== rev) throw Error('Changed before delivery')
    return api.sendMessage(chat, text.slice(0, 4050), {
      reply_markup: buttons,
      link_preview_options: { is_disabled: true },
    })
  }
  const open = (id: string) => new InlineKeyboard().url('Open note', link('/library/' + id))
  if (p.append) return say(...appendReply(s, p.append, open))
  if (p.stage) {
    const n = note(s, p.id)
    if (
      !s.prefs.notifyCapture ||
      p.epoch !== s.epoch ||
      !allowed(s, n) ||
      n.v !== p.v ||
      !s.captures.some((c: Capture) => c.id === n.id && c.source.startsWith('Telegram'))
    )
      return
    const status =
      p.stage === 'failed'
        ? 'Processing failed. Original saved. Retry in Settings.'
        : p.stage === 'organized'
          ? 'Note organized'
          : 'Source extracted'
    const links = related(s, n).filter((other: Note) => allowed(s, other)).length
    const cards = s.cards.filter(
      (c: Card) => c.sources.some((ref: CardSource) => ref.id === n.id) && eligible(s, c),
    ).length
    return say(
      [
        status,
        n.title,
        n.folder + ' · ' + n.type,
        p.stage !== 'failed' && links + ' related notes · ' + cards + ' review cards',
        p.partial && 'Some follow-up jobs failed. Check Settings.',
      ]
        .filter(Boolean)
        .join('\n'),
      open(n.id),
    )
  }
  if (p.cmd === 'saved') {
    const n = note(s, p.id)
    if (!n || n.status !== 'active') return
    const saved = 'Saved to ' + n.folder
    let processing = p.processing
    if (p.file && !n.files.some((x: Asset) => x.id === p.id)) {
      const f = p.file
      const rejected = (reason: string) =>
        say((n.body.trim() ? 'Caption saved to ' + n.folder + '. ' : '') + reason, open(n.id))
      if (f.size && f.size > 4000000) return rejected('File exceeds the 4 MB limit.')
      await checkpoint?.('Checked attachment size')
      const remote = await api.getFile(f.ref)
      if (!remote.file_path || !remote.file_size || remote.file_size > 4000000)
        return rejected('File unavailable.')
      const res = await download(
        'https://api.telegram.org/file/bot' + env.TELEGRAM_BOT_TOKEN + '/' + remote.file_path,
        { redirect: 'error', signal: AbortSignal.timeout(10000) },
      )
      if (!res.ok) throw Error('Download failed')
      const bytes = Buffer.from(await res.arrayBuffer())
      if (
        bytes.length !== remote.file_size ||
        (f.mime === 'application/pdf'
          ? !bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))
          : !matchesImage(bytes, f.mime))
      )
        return rejected('Unsupported file.')
      const file = {
        id: p.id,
        name: p.id + extensions[f.mime],
        size: bytes.length,
        mime: f.mime,
      }
      const { error } = await store.db.storage
        .from('attachments')
        .upload(store.o + '/' + file.id, bytes, { contentType: file.mime, upsert: false })
      if (error) {
        // Retry after a lost commit response without replacing the original bytes.
        const { data } = await store.db.storage
          .from('attachments')
          .download(store.o + '/' + file.id)
        if (!data || !bytes.equals(Buffer.from(await data.arrayBuffer())))
          throw Error('Storage unavailable')
      }
      s = change(
        s,
        { op: 'save', id: n.id, v: n.v, data: { ...n, files: [...n.files, file] } },
        uid(),
        'Telegram',
      )
      s.captures.find((x: Capture) => x.id === n.id)!.files = [file]
      const work: Work[] = []
      if (n.v === 1 && p.epoch === s.epoch) processing = planCapture(s, note(s, n.id)!, work, true)
      if (!(await store.commit(rev, s, work))) throw Error('Conflict')
      rev++
    }
    return say(
      saved + (p.file ? ' with attachment' : '') + (processing ? ' · Processing queued' : ''),
      open(n.id),
    )
  }
  if (p.cmd === 'ask' && !p.text) return say('Use /ask followed by a question.')
  if (p.cmd === 'ask') {
    const result = await ask(store, p.text, false, undefined, true, p.epoch === s.epoch)
    return say(
      result.answer +
        '\n' +
        result.hits
          .map(
            (h: Hit, i: number) =>
              '[' + (i + 1) + '] ' + h.text.slice(0, 260) + ' ' + link('/library/' + h.id),
          )
          .join('\n'),
      new InlineKeyboard().text('Save open question', 'question:' + p.id),
    )
  }
  if (p.cmd === 'random' || p.cmd === 'open') {
    const n =
      p.cmd === 'random'
        ? randomNote(s, Date.now())
        : s.notes.find((x: Note) => allowed(s, x) && (!p.text || x.id === p.text))
    if (!n) return say('No eligible notes.')
    if (p.cmd === 'random') {
      if (!(await store.commit(rev, change(s, { op: 'random', id: n.id })))) throw Error('Conflict')
      rev++
    }
    return say(n.title + '\n' + n.body.slice(0, 600), open(n.id))
  }
  if (p.cmd === 'undo') {
    const n = s.notes.find(
      (x: Note) =>
        allowed(s, x) &&
        x.v === 1 &&
        s.captures.some((y: Capture) => y.id === x.id && y.source.startsWith('Telegram')),
    )
    return n
      ? say(
          'Permanently delete the latest unchanged capture and its links and review cards? This cannot be undone.',
          new InlineKeyboard().text('Delete permanently', 'delete:' + n.id),
        )
      : say('No eligible capture.')
  }
  if (p.callback?.startsWith('undo:')) return say('Send /undo again to review permanent deletion.')
  if (p.callback?.startsWith('delete:')) {
    const n = note(s, p.callback.slice(7))
    if (
      !allowed(s, n) ||
      n.v !== 1 ||
      !s.captures.some((x: Capture) => x.id === n.id && x.source.startsWith('Telegram'))
    )
      return
    await store.mutate((latest: State, work: Work[]) => {
      const next = change(latest, { op: 'delete', id: n.id, v: 1 })
      const removed = removedAssets(latest, next)
      if (removed.length) work.push({ kind: 'cleanup', key: 'delete:' + p.id, payload: removed })
      return next
    })
    return
  }
  if (p.callback?.startsWith('question:')) {
    const { data } = await store.db
      .from('jobs')
      .select('payload')
      .eq('owner', store.o)
      .eq('kind', 'telegram')
      .contains('payload', { id: p.callback.slice(9), cmd: 'ask' })
      .maybeSingle()
    if (data)
      await store.mutate((x: State) =>
        note(x, data.payload.id)
          ? x
          : change(x, {
              op: 'save',
              id: data.payload.id,
              v: 0,
              data: { ...draft(data.payload.text), type: 'Open question' },
            }),
      )
    return
  }
  if (!p.callback && p.cmd && !['review', 'answer'].includes(p.cmd))
    return say(
      [
        'Send text, a link or a photo to save it automatically. Consecutive texts are grouped until 5 seconds of silence. Use /save or /append to start a separate entry. PNG, JPEG, WebP and PDF files up to 4 MB are also supported.',
        '',
        '/save <text> — Save the text as a new note.',
        '/append <title or alias> — Add a dated entry without AI. Put the text on the next line.',
        '/ask <question> — Search your notes for an answer.',
        '/review — Start or resume a flashcard review.',
        '/random — Rediscover a random note.',
        '/open — Preview the first available note, or use /open <note-id> for a specific note.',
        '/undo — Confirm permanent deletion of your latest unchanged Telegram capture.',
        '/help — Show this guide.',
      ].join('\n'),
    )
  if (
    p.cmd === 'answer' &&
    (!s.prompt ||
      p.reply !== s.prompt.message ||
      s.prompt.card !== current(s)?.id ||
      s.prompt.session !== s.session?.id)
  )
    return
  if (p.callback) {
    try {
      s = callback(s, p.callback)
    } catch {
      return say('Review changed. Send /review to resume.')
    }
  } else if (p.cmd !== 'answer') s = change(s, { op: 'start', id: uid(), extra: false })
  if (!(await store.commit(rev, s))) throw Error('Conflict')
  rev++
  const c = current(s),
    r = s.session
  if (!c || !r) return p.date ? undefined : say('All caught up.')
  const token = ':' + r.id + ':' + r.pos + ':' + c.v
  if (p.callback?.startsWith('learned?:'))
    return say(
      'Mark this card as learned? It will leave daily review and extra practice. You can resume it from the source note.',
      new InlineKeyboard().text('Mark as learned', 'learn' + token).text('Cancel', 'show' + token),
    )
  if (p.cmd === 'answer' || p.callback?.startsWith('show:')) {
    const keys = new InlineKeyboard()
    previews(c).forEach((x: ReturnType<typeof previews>[number], i: number) =>
      keys.text(grades[i] + ' · ' + x.label, 'rate' + token + ':' + (i + 1)).row(),
    )
    keys.text('Mark as learned', 'learned?' + token)
    await say(
      c.answer + '\n' + c.sources.map((x: CardSource) => link('/library/' + x.id)).join('\n'),
      keys,
    )
    if (p.cmd === 'answer' && p.epoch === s.epoch && enabled(s, 'feedback'))
      try {
        await say(await evaluate(s, c, p.text, meter(store, s, rev)))
      } catch {
        /* self rating remains available */
      }
    return
  }
  const message = await say(
    c.question,
    new InlineKeyboard()
      .text('Show answer', 'show' + token)
      .text('Skip', 'rate' + token + ':0')
      .row()
      .url('Review online', link('/review')),
  )
  await store.mutate((latest: State) =>
    current(latest)?.id === c.id
      ? { ...latest, prompt: { message: message.message_id, session: r.id, card: c.id } }
      : latest,
  )
}
