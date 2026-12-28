import { Api, InlineKeyboard, type Context } from 'grammy'
import { timingSafeEqual } from 'node:crypto'
import {
  uid,
  draft,
  day,
  randomNote,
  current,
  note,
  grades,
  previews,
  allowed,
  type State,
} from '../shared/core'
import { change, zone, production, automatic, env, hash, enabled, type Store, type Work } from './db'
import { ask, evaluate } from './ai'
import { meter } from './meter'
type Update = Context['update']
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
export function receive(s: State, u: Update, work: Work[], bot: string) {
  if (!s.prefs.telegram) throw Error('Telegram disabled')
  const m = u.message,
    content = m?.text || m?.caption || '',
    cmd = content.match(/^\/(\w+)(?:@\w+)?(?:\s|$)/)?.[1]
  const key = 'tg:' + bot + ':' + u.update_id
  const id = uid(),
    photo = m?.photo?.at(-1),
    pdf = m?.document?.mime_type === 'application/pdf' ? m.document : undefined
  const file = photo || pdf
  const reply = m?.reply_to_message?.message_id
  const answer =
    !!reply &&
    s.prompt?.message === reply &&
    s.prompt.session === s.session?.id &&
    s.prompt.card === current(s)?.id
  const capture = m && (!m.document || pdf) && !answer && (!cmd || cmd === 'save') && (content || file)
  const payload = {
    id,
    cmd: answer ? 'answer' : capture ? 'saved' : cmd || 'help',
    text: content.replace(/^\/\w+(?:@\w+)?\s*/, ''),
    callback: u.callback_query?.data,
    reply,
    file: file
      ? { ref: file.file_id, mime: photo ? 'image/jpeg' : 'application/pdf', size: file.file_size }
      : undefined,
    epoch: s.epoch,
  }
  work.push({ key, kind: 'telegram', payload: { ...payload, text: capture ? '' : payload.text } })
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
  if (!file) automatic(next, note(next, id)!, work, true)
  return next
}
export function due(s: State, now: number, tz = zone) {
  const clock = new Date(now).toLocaleTimeString('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
  })
  return s.prefs.telegram && s.prefs.delivery && clock >= s.prefs.time
}
export function daily(s: State, now: number, tz = zone): Work[] {
  return due(s, now, tz)
    ? [{ key: 'daily:' + day(now, tz), kind: 'delivery', payload: { date: day(now, tz) } }]
    : []
}
export type Payload = {
  id: string
  cmd: string
  text: string
  callback?: string
  reply?: number
  file?: { ref: string; size: number; mime: 'image/jpeg' | 'application/pdf' }
  epoch: number
  date?: string
}
const link = (path = '') => env.APP_URL + path
export function callback(s: State, data: string) {
  const [action, session, pos, v, arg] = data.split(':')
  const c = current(s),
    r = s.session
  if (!c || !r || session !== r.id || +pos !== r.pos || +v !== c.v) throw Error('Stale button')
  if (action === 'rate') return change(s, { op: 'grade', session, id: c.id, v: c.v, rating: +arg })
  return s
}
export async function telegram(store: Store, p: Payload) {
  if (
    !production() ||
    env.TELEGRAM_ENABLED !== 'true' ||
    !env.TELEGRAM_BOT_TOKEN ||
    !env.TELEGRAM_CHAT_ID
  )
    return
  return deliver(store, p, new Api(env.TELEGRAM_BOT_TOKEN), env.TELEGRAM_CHAT_ID)
}
export async function deliver(
  store: Store,
  p: Payload,
  api: Pick<Api, 'sendMessage' | 'getFile'>,
  chat: string,
) {
  let { s, rev } = await store.read()
  if (!s.prefs.telegram || (p.date && (!s.prefs.delivery || p.date !== day(Date.now(), zone)))) return
  async function say(text: string, buttons?: InlineKeyboard) {
    const latest = await store.read()
    if (!latest.s.prefs.telegram || latest.rev !== rev) throw Error('Changed before delivery')
    return api.sendMessage(chat, text.slice(0, 4050), {
      reply_markup: buttons,
      link_preview_options: { is_disabled: true },
    })
  }
  const open = (id: string) => new InlineKeyboard().url('Open note', link('/library/' + id))
  if (p.cmd === 'saved') {
    const n = note(s, p.id)
    if (!n) return
    if (p.file) {
      const f = p.file
      if (!f.size || f.size > 4000000) return say('Saved text. File exceeds the 4 MB limit.')
      const remote = await api.getFile(f.ref)
      if (!remote.file_path || !remote.file_size || remote.file_size > 4000000)
        return say('File unavailable.')
      const res = await fetch(
        'https://api.telegram.org/file/bot' + env.TELEGRAM_BOT_TOKEN + '/' + remote.file_path,
        { redirect: 'error', signal: AbortSignal.timeout(10000) },
      )
      if (!res.ok) throw Error('Download failed')
      const bytes = Buffer.from(await res.arrayBuffer())
      if (
        bytes.length > 4000000 ||
        (f.mime === 'image/jpeg'
          ? bytes.readUInt16BE() !== 65496
          : bytes.toString('ascii', 0, 5) !== '%PDF-')
      )
        return say('Unsupported file.')
      const file = {
        id: p.id,
        name: p.id + (f.mime === 'image/jpeg' ? '.jpg' : '.pdf'),
        size: bytes.length,
        mime: f.mime,
      }
      const { error } = await store.db.storage
        .from('attachments')
        .upload(store.o + '/' + file.id, bytes, { contentType: file.mime, upsert: true })
      if (error) throw Error('Storage unavailable')
      if (!n.files.some((x) => x.id === file.id)) {
        s = change(
          s,
          { op: 'save', id: n.id, v: n.v, data: { ...n, files: [...n.files, file] } },
          uid(),
          'Telegram',
        )
        s.captures.find((x) => x.id === n.id)!.files = [...n.files, file]
        const work: Work[] = []
        automatic(s, note(s, n.id)!, work, true)
        if (!(await store.commit(rev, s, work))) throw Error('Conflict')
        rev++
      }
    }
    return say('Saved' + (p.file ? ' with attachment' : ''), open(n.id))
  }
  if (p.cmd === 'ask' && !p.text) return say('Use /ask followed by a question.')
  if (p.cmd === 'ask') {
    const result = await ask(store, p.text, false, undefined, true, p.epoch === s.epoch)
    return say(
      result.answer +
        '\n' +
        result.hits
          .map((h, i) => '[' + (i + 1) + '] ' + h.text.slice(0, 260) + ' ' + link('/library/' + h.id))
          .join('\n'),
      new InlineKeyboard().text('Save open question', 'question:' + p.id),
    )
  }
  if (p.cmd === 'random' || p.cmd === 'open') {
    const n =
      p.cmd === 'random'
        ? randomNote(s, Date.now())
        : s.notes.find((x) => allowed(s, x) && (!p.text || x.id === p.text))
    if (!n) return say('No eligible notes.')
    if (p.cmd === 'random') {
      if (!(await store.commit(rev, change(s, { op: 'random', id: n.id })))) throw Error('Conflict')
      rev++
    }
    return say(n.title + '\n' + n.body.slice(0, 600), open(n.id))
  }
  if (p.cmd === 'undo') {
    const n = s.notes.find(
      (x) =>
        allowed(s, x) &&
        x.v === 1 &&
        s.captures.some((y) => y.id === x.id && y.source.startsWith('Telegram')),
    )
    return n
      ? say(
          'Move the latest unchanged capture to trash?',
          new InlineKeyboard().text('Confirm', 'undo:' + n.id),
        )
      : say('No eligible capture.')
  }
  if (p.callback?.startsWith('undo:')) {
    const n = note(s, p.callback.slice(5))
    if (
      !allowed(s, n) ||
      n.v !== 1 ||
      !s.captures.some((x) => x.id === n.id && x.source.startsWith('Telegram'))
    )
      return
    await store.mutate((latest) => change(latest, { op: 'status', id: n.id, v: 1, status: 'trash' }))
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
      await store.mutate((x) =>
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
      'Send text, a link, a photo or a PDF up to 4 MB. Commands: /save /ask /review /random /open /undo /help',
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
  if (p.cmd === 'answer' || p.callback?.startsWith('show:')) {
    const keys = new InlineKeyboard()
    previews(c).forEach((x, i) =>
      keys.text(grades[i] + ' · ' + x.label, 'rate' + token + ':' + (i + 1)).row(),
    )
    await say(c.answer + '\n' + c.sources.map((x) => link('/library/' + x.id)).join('\n'), keys)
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
  await store.mutate((latest) =>
    current(latest)?.id === c.id
      ? { ...latest, prompt: { message: message.message_id, session: r.id, card: c.id } }
      : latest,
  )
}
