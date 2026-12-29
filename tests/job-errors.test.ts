import assert from 'node:assert/strict'
import test from 'node:test'
import { GrammyError, HttpError } from 'grammy'
import { jobError, ModelRequestError } from '../server/job-errors'

test('Telegram failures retain safe details and never include the payload or private URL', () => {
  const failure = (description: string) =>
    new GrammyError('private', { ok: false, error_code: 400, description }, 'sendMessage', {
      text: 'private',
    })
  assert.equal(
    jobError(failure('Bad Request: chat not found')),
    'Telegram sendMessage 400 · Bad Request: chat not found',
  )
  assert.equal(
    jobError(failure('Bad Request: inline keyboard button URL https://example.org/private')),
    'Telegram sendMessage 400 · Invalid button URL. Check APP_URL.',
  )
  assert.equal(jobError(failure('private')), 'Telegram sendMessage 400 · Request rejected')
  assert.equal(jobError(new HttpError('private', {})), 'Telegram · Network request failed')
})

test('only known model codes and safe local errors can reach job history', () => {
  assert.equal(
    jobError(new ModelRequestError(429, 'insufficient_quota')),
    'OpenAI HTTP 429 · insufficient_quota',
  )
  assert.equal(jobError(new ModelRequestError(400, 'private')), 'OpenAI HTTP 400 · Request rejected')
  assert.equal(jobError(Error('block monthly · see AI usage')), 'block monthly')
  assert.equal(jobError(Error('Changed before delivery')), 'Changed before delivery')
  assert.equal(jobError(Error('Unknown private text')), 'Processing failed')
})
