import type { Note } from '../shared/core'
import { createClient } from '@supabase/supabase-js'
import { cpSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { parseArgs, parseEnv } from 'node:util'
import { execFileSync } from 'node:child_process'
import { z } from 'zod'
import { type Bundle, deploy, prepare, ImportError, type Deployment } from './initial-import'

function externalFile(file: string, limit: number, secret: boolean = false) {
  const info = lstatSync(file)
  const rel = relative(realpathSync('.'), realpathSync(file))
  if (!info.isFile() || info.size > limit || (!isAbsolute(rel) && rel.split(/[\\/]/)[0] !== '..'))
    throw new ImportError('Use regular, size-limited backup and credential files outside this checkout.')
  if (secret && (info.mode & 0o077) !== 0)
    throw new ImportError('Restrict deploy.env to its owner with chmod 600.')
  return readFileSync(file)
}

function production(project: string): Deployment {
  const config = join(homedir(), '.config', 'mneme', 'deploy.env')
  let vars
  try {
    vars = parseEnv(externalFile(config, 16384, true).toString('utf8'))
  } catch (e) {
    if (e instanceof ImportError) throw e
    throw new ImportError('Missing protected ~/.config/mneme/deploy.env. See DEPLOYMENT.md.')
  }
  const parsed = z
    .object({
      SUPABASE_URL: z.literal('https://' + project + '.supabase.co'),
      SUPABASE_SECRET_KEY: z.string().regex(/^sb_secret_[A-Za-z0-9_-]{16,}$/),
      MNEME_OWNER_ID: z.uuid(),
      NETLIFY_BUILD_HOOK_URL: z
        .string()
        .regex(/^https:\/\/api\.netlify\.com\/build_hooks\/[a-zA-Z0-9_-]+$/),
    })
    .strict()
    .safeParse(vars)
  if (!/^[a-z]{20}$/.test(project) || !parsed.success)
    throw new ImportError(
      'Check project reference, secret key, owner UUID and Netlify hook in deploy.env.',
    )
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, MNEME_OWNER_ID: o, NETLIFY_BUILD_HOOK_URL } = parsed.data
  const db = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input: Parameters<typeof fetch>[0], init: Parameters<typeof fetch>[1]) =>
        fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(45000) }),
    },
  })
  return {
    async migrate() {
      const { data, error } = await db.auth.admin.getUserById(o)
      if (
        error ||
        data.user?.id !== o ||
        !data.user.email_confirmed_at ||
        data.user.app_metadata.provider !== 'google'
      )
        throw new ImportError('Google owner verification failed before migration.')
      // The pinned CLI only receives the migration tree and CLI credentials.
      const scratch = mkdtempSync(join(tmpdir(), 'mneme-migrations-'))
      const { HOME, PATH, USER, TMPDIR, SUPABASE_ACCESS_TOKEN, SUPABASE_DB_PASSWORD } = process.env
      try {
        for (const name of ['config.jsonc', 'migrations'])
          cpSync(join('supabase', name), join(scratch, 'supabase', name), { recursive: true })
        execFileSync(
          resolve('node_modules/.bin/supabase'),
          ['db', 'push', '--skip-vault', '--remote=' + project, '--yes'],
          {
            cwd: scratch,
            stdio: 'inherit',
            env: {
              HOME,
              PATH,
              USER,
              TMPDIR,
              SUPABASE_ACCESS_TOKEN,
              SUPABASE_DB_PASSWORD,
              SUPABASE_TELEMETRY_DISABLED: '1',
            },
          },
        )
      } catch {
        throw new ImportError(
          'Migration step failed. Review the CLI login and project migration history before retrying.',
        )
      } finally {
        rmSync(scratch, { recursive: true, force: true })
      }
    },
    async importVault(bundle: Bundle, preflight: boolean) {
      const { data, error } = await db.rpc('initial_import', {
        o,
        fingerprint: bundle.fingerprint,
        snapshot: preflight ? null : bundle.state,
        projection: preflight ? null : bundle.projection,
      })
      if (error || typeof data !== 'string')
        throw new ImportError(
          'Import RPC unavailable or unconfirmed. Check migrations and API schema refresh, then retry the same package.',
        )
      return data
    },
    async ensureAttachment(a: Bundle['attachments'][number]) {
      const bucket = db.storage.from('attachments')
      const object = o + '/' + a.id
      // A retry may encounter an object uploaded before the transaction. Never overwrite it.
      await bucket.upload(object, a.bytes, { contentType: a.mime, upsert: false })
      const { data, error } = await bucket.download(object)
      if (error || !data || !a.bytes.equals(Buffer.from(await data.arrayBuffer())))
        throw new ImportError(
          'Private attachment verification failed. No vault was committed by this attempt.',
        )
    },
    async trigger() {
      console.log('Supabase confirmed the one-time import. Requesting the main branch build.')
      const request = await fetch(NETLIFY_BUILD_HOOK_URL + '?trigger_branch=main', {
        method: 'POST',
        body: '{}',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      }).catch(() => null)
      if (!request?.ok)
        throw new ImportError(
          'Import is recorded. Netlify did not confirm the build request. Check Deploys before retrying.',
        )
    },
  }
}
async function main() {
  const { values } = parseArgs({
    options: {
      backup: { type: 'string', default: join(homedir(), 'Mneme-Import') },
      apply: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      'project-ref': { type: 'string' },
    },
  })
  const ref = values['project-ref']
  if (values.apply && (values['dry-run'] || !ref))
    throw new ImportError('Apply requires --apply --project-ref YOUR_REF without --dry-run.')
  if (values.apply && (process.env.CI || process.env.NETLIFY))
    throw new ImportError('Run this once from a trusted local terminal, outside CI and Netlify.')
  const bundle = prepare(
    externalFile(join(values.backup, 'Mneme.json'), 4_300_000),
    externalFile(join(values.backup, 'Mneme.zip'), 100_000_000),
  )
  const s = bundle.state
  console.log(
    'Validated %d notes, %d collections, %d captures, %d cards, %d review events and %d private attachments.',
    s.notes.length,
    new Set([...s.notes.map((n: Note) => n.folder), ...s.prefs.folders]).size,
    s.captures.length,
    s.cards.length,
    s.events.length,
    bundle.attachments.length,
  )
  if (!values.apply || !ref) {
    console.log('Offline dry run. No credentials read or remote changes made.')
    return
  }
  const result = await deploy(bundle, production(ref), true)
  console.log(
    result === 'imported' ? 'Imported once.' : 'Import already recorded. Preserved the current vault.',
  )
  console.log('Netlify accepted the build request. Check the production deploy status in Netlify.')
}
main().catch((e: unknown) => {
  console.error(
    e instanceof ImportError
      ? e.message
      : 'Could not validate the backup or finish deployment. Check the paired files and instructions in DEPLOYMENT.md.',
  )
  process.exitCode = 1
})
