import { GrammyError, HttpError } from 'grammy'

// Job errors persist in Supabase. Only store known messages and validated codes.
// Provider exceptions can contain the complete URL, credentials or note body.
const localErrors = new Set([
  'block daily',
  'block monthly',
  'block attempts',
  'disabled',
  'duplicate',
  'Verify model pricing',
  'Verify vision pricing',
  'Vision model unavailable',
  'AI disabled',
  'Model unavailable',
  'Provider unavailable',
  'Invalid response',
  'Settlement failed',
  'Context limit',
  'Permissions or version changed',
  'Indexing permissions changed',
  'Indexed note version changed',
  'Indexed note was deleted',
  'Library changed during indexing',
  'Library changed during organization',
  'Version changed',
  'Changed before delivery',
  'Conflict',
  'Source preservation failed',
  'Invalid section digest',
  'Empty section',
  'Invalid extracted source',
  'Missing evidence',
  'Stale chunk',
  'Restricted',
  'Unsupported or duplicate question',
  'Scan needs OCR',
  'PDF page limit',
  'PDF text limit',
  'Source text limit',
  'Invalid PDF',
  'Invalid page',
  'No readable PDF text',
  'Invalid image',
  'No image evidence',
  'Invalid attachment',
  'No readable article',
  'Article unavailable',
  'Article too large',
  'Unsupported article encoding',
  'Unsafe article URL',
  'Unsafe article address',
  'Unsafe redirect',
  'Too many redirects',
  'Database unavailable',
  'Owner unavailable',
  'Queue unavailable',
  'Jobs unavailable',
  'Storage unavailable',
  'Extraction storage unavailable',
  'Download failed',
  'File unavailable',
  'Cleanup failed',
  'Telegram disabled',
  'Stale button',
])
const telegramReasons = new Set([
  'Bad Request: chat not found',
  'Bad Request: message is too long',
  'Bad Request: message text is empty',
  'Bad Request: BUTTON_URL_INVALID',
  'Bad Request: BUTTON_DATA_INVALID',
  'Bad Request: wrong file identifier/HTTP URL specified',
  'Forbidden: bot was blocked by the user',
  "Forbidden: bot can't initiate conversation with a user",
  'Forbidden: user is deactivated',
  'Unauthorized',
  'Not Found',
])
const providerCodes = new Set([
  'invalid_api_key',
  'insufficient_quota',
  'rate_limit_exceeded',
  'model_not_found',
  'context_length_exceeded',
  'invalid_image',
  'invalid_image_format',
  'invalid_request_error',
  'unsupported_parameter',
  'unsupported_value',
  'server_error',
  'billing_hard_limit_reached',
])

export class IndexTargetChanged extends Error {}

const preservationErrors = {
  title: 'AI returned an empty title.',
  body: 'AI returned an empty note body.',
  number: 'AI omitted or changed a number.',
  code: 'AI omitted or changed a code block.',
}

export class SourcePreservationError extends Error {
  constructor(readonly reason: keyof typeof preservationErrors) {
    super('Source preservation failed · ' + preservationErrors[reason])
  }
}

const embeddingMessages = {
  unresolved: 'An earlier embedding request is still unsettled. Check AI usage.',
  pending: 'A recent request for this passage is still pending.',
  saving: 'Waiting for another worker to save this passage’s embedding.',
  stale: 'An earlier embedding request is still unsettled. Retry limit reached. Check AI usage.',
  missing: 'The embedding request settled without a saved result. Retry limit reached.',
  failed: 'The previous embedding request failed. Retry limit reached.',
}

const organizeMessages = {
  unresolved:
    'An earlier organization request is still unsettled. Check Unresolved reservations in AI usage before retrying.',
  pending: 'An earlier organization request is still pending. Check AI usage before retrying.',
  saving: 'Waiting for another worker to save the organization result.',
  stale: 'An organization request is still unsettled. Retry limit reached. Check AI usage.',
  missing: 'The organization request settled without a saved result. Retry limit reached.',
  failed: 'The previous organization request failed. Retry limit reached.',
}

type Reason = keyof typeof embeddingMessages
export class ReservationConflict extends Error {
  constructor(readonly reason: Reason, readonly feature: 'index' | 'organize') {
    super((feature === 'index' ? embeddingMessages : organizeMessages)[reason])
  }
  get retryable() {
    return this.reason === 'pending' || this.reason === 'saving'
  }
}

export class EmbeddingConflict extends ReservationConflict {
  constructor(reason: Reason) {
    super(reason, 'index')
  }
}

export class ModelRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: unknown,
  ) {
    super('Model unavailable')
  }
}

export function jobError(error: unknown): string {
  if (error instanceof SourcePreservationError) return error.message
  if (error instanceof ReservationConflict)
    return (error.feature === 'index' ? embeddingMessages : organizeMessages)[error.reason]
  if (error instanceof GrammyError) {
    const method = error.method === 'getFile' || error.method === 'sendMessage' ? ' ' + error.method : ''
    const code = Number.isInteger(error.error_code) ? ' ' + error.error_code : ''
    const reason = telegramReasons.has(error.description)
      ? error.description
      : /^Bad Request: inline keyboard button URL/i.test(error.description)
        ? 'Invalid button URL. Check APP_URL.'
        : error.error_code === 429
          ? 'Too many requests'
          : 'Request rejected'
    return 'Telegram' + method + code + ' · ' + reason
  }
  if (error instanceof HttpError) return 'Telegram · Network request failed'
  if (error instanceof ModelRequestError && Number.isInteger(error.status)) {
    const reason =
      typeof error.code === 'string' && providerCodes.has(error.code) ? error.code : 'Request rejected'
    return 'OpenAI HTTP ' + error.status + ' · ' + reason
  }
  if (error instanceof Error) {
    if (error.name === 'TimeoutError') return 'Request timed out'
    const message = error.message.split(' · ')[0]
    if (localErrors.has(message)) return message
  }
  return 'Processing failed'
}
