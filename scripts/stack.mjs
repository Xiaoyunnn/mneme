import { spawn } from 'node:child_process'
import { readFileSync, existsSync, symlinkSync, mkdirSync, copyFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
const cwd = resolve('.local/site')
mkdirSync(cwd, { recursive: true })
for (const file of ['src', 'shared', 'public', 'server', 'netlify', 'scripts', 'node_modules'])
  if (!existsSync(cwd + '/' + file)) symlinkSync(resolve(file), cwd + '/' + file, 'dir')
for (const file of ['index.html', 'package.json', 'netlify.toml', 'vite.config.ts', 'tsconfig.json'])
  copyFileSync(file, cwd + '/' + file)
// Netlify Dev needs the Vite client and the loopback Supabase endpoint.
writeFileSync(
  cwd + '/netlify.toml',
  readFileSync('netlify.toml', 'utf8').replace(
    "connect-src 'self' https://*.supabase.co",
    "connect-src 'self' http://localhost:54321 http://127.0.0.1:54321 ws://localhost:8888 ws://localhost:5173",
  ),
)
const vars = existsSync('.local/env') ? parseEnv(readFileSync('.local/env', 'utf8')) : {}
for (const k of ['SUPABASE_URL', 'VITE_SUPABASE_URL', 'APP_URL'])
  if (vars[k] && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(vars[k]))
    throw Error('Local URLs only')
const { PATH, HOME, TMPDIR, USER, SHELL, TERM } = process.env
const child = spawn(resolve('node_modules/.bin/netlify'), ['dev', '--offline'], {
  cwd,
  stdio: 'inherit',
  env: {
    PATH,
    HOME,
    TMPDIR,
    USER,
    SHELL,
    TERM,
    NETLIFY_TELEMETRY_DISABLED: '1',
    ...vars,
    TELEGRAM_ENABLED: 'false',
    CONTEXT: 'dev',
  },
})
child.on('exit', /** @param {number | null} code */ (code) => process.exit(code ?? 1))
