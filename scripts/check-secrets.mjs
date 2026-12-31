import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

function block(message) {
  console.error('Credential check blocked the commit.', message)
  process.exit(1)
}

function git(...args) {
  return execFileSync('git', args, { maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
}

function localSecrets() {
  const secrets = new Set()
  for (const file of ['.env', '.env.local', '.local/env', 'deploy.env', 'scripts/deploy.env']) {
    if (!existsSync(file) || !lstatSync(file).isFile()) continue
    for (const [key, value] of Object.entries(parseEnv(readFileSync(file, 'utf8')))) {
      if (value.length >= 8 && /TOKEN|SECRET|PASSWORD|_KEY$|_ID$|HOOK_URL$/i.test(key)) {
        secrets.add(value)
      }
    }
  }
  return secrets
}

// These formats can appear without a variable name, including in pasted URLs.
const credentials = [
  ['Telegram bot token', /(?:^|[^0-9])[0-9]{7,12}:[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/],
  ['Supabase secret key', /sb_secret_[A-Za-z0-9_-]{20,}/],
  ['Netlify build hook', /api\.netlify\.com\/build_hooks\/[a-f0-9]{20,}/i],
]

function check() {
  const scanner = existsSync('.local/bin/gitleaks') ? '.local/bin/gitleaks' : 'gitleaks'
  const secrets = localSecrets()
  // Read the index by object ID so unstaged edits cannot hide a staged secret.
  const entries = git('diff', '--cached', '--raw', '--no-abbrev', '--no-renames', '--diff-filter=d', '-z')
    .toString()
    .split('\0')
  for (let i = 0; i < entries.length - 1; i += 2) {
    const [, mode, , oid] = entries[i].split(' ')
    const path = entries[i + 1]
    const label = JSON.stringify(path)
    if (
      /(^|\/)(\.env(?!\.example$)(\..*)?|deploy\.env|\.local|\.netlify|Mneme-Import|Mneme\.(json|zip)|mirror\/(config\.json|token\.txt)|id_(rsa|ed25519)|.*\.(key|p12|pfx))(\/|$)/i.test(
        path,
      )
    ) {
      block(`Private file ${label}. Unstage it before committing.`)
    }
    if (mode === '160000') continue // Submodule pointer
    const input = git('cat-file', 'blob', oid)
    for (const secret of secrets) {
      if (input.includes(secret) || path.includes(secret))
        block('Found a local credential in staged content.')
    }
    const text = input.toString('latin1')
    for (const [name, pattern] of credentials) {
      if (pattern.test(text)) block(`Possible ${name} in ${label}.`)
    }
    // Keep reports in memory. Even redacted reports can contain surrounding source.
    const result = spawnSync(
      scanner,
      [
        'stdin',
        '--no-banner',
        '--redact=100',
        '--ignore-gitleaks-allow',
        '--exit-code=42',
        '--report-format=json',
        '--report-path=-',
      ],
      { input, encoding: 'utf8' },
    )
    if (result.status === 42) {
      const [{ RuleID, StartLine }] = JSON.parse(result.stdout)
      block(`Gitleaks detected ${RuleID} in ${label} at line ${StartLine}. Remove it and stage again.`)
    }
    if (result.error || result.status !== 0)
      block('Cannot run Gitleaks. Check your Gitleaks installation and retry.')
  }
}

try {
  check()
} catch {
  block('Could not read staged files, local configuration or scanner results.')
}
