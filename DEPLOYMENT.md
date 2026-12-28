# Deploy Mneme

These instructions are for the administrator. All actions on a hosted project, Git integration, production deployment, OAuth client, bot, provider or personal vault below require your authorization. Run local checks first. Keep private files out of Git and command history. Use a password manager and service dashboards for secrets. Never paste keys in chat.

## Supabase in Singapore

**Remote change.** Create or select a Supabase Free project in Singapore, `ap-southeast-1`. Record its reference and API URL. Get the publishable key and backend secret key under project API keys. Google credentials will go to Auth. Keep the database password separate. From the checkout use the versions in the lockfile.

```sh
nvm use
npm ci
npx supabase --version   # 3.8.0
npx netlify --version    # 27.33.0
npx supabase login
export PROJECT_REF='REPLACE_WITH_CONFIRMED_REF'
npx supabase projects list
npx supabase link --project-ref "$PROJECT_REF"
cat supabase/.temp/project-ref
npx supabase migration list --remote="$PROJECT_REF"
npx supabase db push --skip-vault --remote="$PROJECT_REF" --dry-run
```

Confirm the organization, project name, reference, region and SQL before proceeding. Use an empty project or review collisions and back up existing data first. Never use a hosted reset. **Remote change** applies the reviewed migrations without seeds.

```sh
npx supabase db push --skip-vault --remote="$PROJECT_REF"
npx supabase migration list --remote="$PROJECT_REF"
```

Run in the target SQL editor.

```sql
select extname from pg_extension where extname in ('pg_trgm','vector');
select tablename,rowsecurity from pg_tables where schemaname='public';
select schemaname,tablename,policyname,roles from pg_policies
 where schemaname in ('public','storage');
select id,public,file_size_limit from storage.buckets where id='attachments';
select owner from public.vault;
select grantee,routine_name from information_schema.routine_privileges
 where routine_name in ('commit_vault','reserve','settle','claim','find_notes')
 and grantee in ('anon','authenticated','PUBLIC');
```

Both extensions should exist. All Mneme tables should have RLS. The bucket must be private with a 4,000,000-byte limit. Expect zero owners and zero exposed privileged routines. Inspect any pre-existing Storage policies for permissive grants. The migration provisions the bucket idempotently. Use [API key guidance](https://supabase.com/docs/guides/getting-started/api-keys) and [RLS guidance](https://supabase.com/docs/guides/database/postgres/row-level-security) when reviewing access.

## Netlify and Git

**Remote change.** Create a private GitHub repository or use the intended private remote. Review `git status` and excluded files. Connect only this repository under Netlify Free → Add new project → Import an existing project. Select `main`, root base directory, `npm run build`, publish `dist` and functions `netlify/functions`. Node is pinned in `.nvmrc`. The first import may deploy immediately. Without configuration the app denies access. Note the exact HTTPS origin, for example `https://YOUR-SITE.netlify.app`. Keep the API rewrite above the SPA fallback.

Use Site configuration → Environment variables. Set **Production only** values. Leave Deploy Previews and branch builds unconfigured. If the plan lacks scope controls, use Production context and keep every backend value free of the VITE prefix. Only public variables may be read by the Vite client. Copy variable names from [the template](.env.example).

| Scope | Values |
|---|---|
| Build | VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY from this project |
| Functions | SUPABASE_URL, SUPABASE_SECRET_KEY, MNEME_PRODUCTION=true, APP_URL equal to the exact site origin without trailing slash, APP_TIMEZONE=Asia/Singapore |
| After verification | MNEME_OWNER_ID |
| Initially off | TELEGRAM_ENABLED=false, MIRROR_ENABLED=false, AI_ENABLED=false. Leave tokens and model key empty. |

**Remote change.** Trigger a production deploy from the Netlify dashboard after each environment change. Keep signups enabled only for setup. Check the deployment logs for successful build and discovered functions. Verify the following responses before signing in.

```sh
export APP_URL='https://YOUR-SITE.netlify.app'
curl -i "$APP_URL/auth/callback"
curl -i "$APP_URL/library/test"
curl -i -X POST "$APP_URL/api/mneme"
curl -i "$APP_URL/api/mirror"
curl -i "$APP_URL/api/telegram"
```

Expect two SPA responses, JSON 401 and two 403s. If the service worker serves old assets, close all tabs and reopen. Preserve pending offline work before clearing site data. If sign-in fails, verify both public build variables and that the origin matches the OAuth settings below.

## Google and owner bootstrap

**Remote change.** Create an OAuth web application in Google Cloud, configure consent and a test user where appropriate. Use separate clients for hosted and local development.

| Setting | Hosted | Local |
|---|---|---|
| Google authorized JavaScript origin | https://YOUR-SITE.netlify.app | http://localhost:8888 |
| Google authorized redirect URI | https://PROJECT_REF.supabase.co/auth/v1/callback | http://127.0.0.1:54321/auth/v1/callback |
| Supabase Site URL | https://YOUR-SITE.netlify.app | http://localhost:8888 |
| Supabase additional allowed return URL | https://YOUR-SITE.netlify.app/auth/callback | http://localhost:8888/auth/callback |

Enable Google in Supabase Authentication → Providers, supplying that client's ID and secret. Set Site URL and the exact redirect allowlist in Authentication → URL Configuration. For local use the config file and exported development variables described in the README. Never include a Google secret in client code.

Sign in once. A valid Google session with an owner configuration error is expected at this stage. Verify the email and UUID in Authentication → Users. Before the bootstrap verify a separate test account receives no data. In the SQL editor inspect

```sql
select id,email,email_confirmed_at,raw_app_meta_data->>'provider' provider
from auth.users order by created_at desc;
```

**Remote change.** Replace the placeholder in [scripts/bootstrap.sql](scripts/bootstrap.sql) in the SQL editor and execute it. The function checks confirmed Google identity, and the singleton constraint prevents a second owner. Put exactly that UUID in Netlify `MNEME_OWNER_ID`. Disable additional signups in Supabase Auth and redeploy. The owner should see an empty Today. Test again signed out and with a second authenticated test session. Use that session's browser developer console to verify `/api/mneme` refuses sync, search, usage and restore. Direct authenticated REST selects on vault and ledger must return no rows. Storage downloads with the second token must fail even given the full object name. Remove unneeded test sessions. If the owner gets 403, compare the UUID, the site's Supabase URL and the single vault owner. Do not relax RLS.

## Telegram and scheduled work

**Remote change and real messages.** Create a bot with BotFather. Keep its token in Functions. Identify your numeric user and private chat IDs from a private test update while no webhook is set. Do not use a group chat or a username. Set TELEGRAM_BOT_TOKEN, TELEGRAM_ALLOWED_USER_ID, TELEGRAM_CHAT_ID, TELEGRAM_WEBHOOK_SECRET and TELEGRAM_ENABLED=true. Use a new high-entropy secret containing Telegram-compatible characters, for example one generated locally with `openssl rand -hex 32`. Redeploy. In Settings enable Telegram access, leave daily delivery paused, then register from a private shell with tracing disabled.

```sh
read -rsp 'Bot token ' BOT; echo
read -rsp 'Webhook secret ' HOOK; echo
curl -fsS -X POST "https://api.telegram.org/bot$BOT/setWebhook" \
  --data-urlencode "url=$APP_URL/api/telegram" \
  --data-urlencode "secret_token=$HOOK" \
  --data-urlencode 'allowed_updates=["message","callback_query"]'
curl -fsS "https://api.telegram.org/bot$BOT/getWebhookInfo"
unset BOT HOOK
```

Verify the URL and last error in [Telegram webhook info](https://core.telegram.org/bots/api#setwebhook). Send a synthetic bilingual thought, check its original capture and search on mobile. Try /help, /random, /open, /ask, /review and /undo. A direct reply to an active prompt is recall. Other text saves by default. Invalid senders receive 403. Jobs are durable before acknowledgment. A failed wake-up is recovered on a scheduled tick. Check failed jobs in Settings. A 503 can indicate missing owner bootstrap, disabled access or a database outage.

Run `npm run test:schedule` locally first. This uses simulated time and no live bot. Then use Test delivery with a due card once live delivery is approved. In Netlify Functions verify `clock` has a five-minute UTC cron and `jobs-background` is present. Enable Daily delivery and set 08:00 SGT, equivalent to 00:00 UTC. The first tick at or after the time catches up within that day. A date key prevents a second daily job. A quiet day creates no message. Check job status without selecting payloads.

```sql
select key,status,tries,lease,error from public.jobs
 where kind='delivery' order by lease desc limit 10;
```

Resume the same session from the web after rating in Telegram. Repeated callbacks must leave only one grade. See [Netlify scheduling](https://docs.netlify.com/build/functions/scheduled-functions/) and [background work](https://docs.netlify.com/build/functions/background-functions/). Pause daily delivery in Settings. For an immediate shutdown disable Telegram access, call Bot API deleteWebhook using your private shell, disable the server switch and redeploy. Rotate leaked secrets.

## AI and spending

No key is required. Keep all switches off to start. The code uses the OpenAI API through a single metered server adapter. To enable, verify model availability for your account and compare [standard short-context rates](https://developers.openai.com/api/docs/pricing) and [embedding rates](https://developers.openai.com/api/docs/models/text-embedding-3-small). Model IDs and limits are listed in the environment template. The initial rows use nano-USD per token. Input, cached input and output rates are separate. Reasoning is included in the completion count. Image and other unpriced requests remain disabled. Verify the deployment's billing tier and any prompt cache charges before approving a rate.

```sql
select * from public.prices order by effective;
-- Remote change, run only for the specific rates you checked
update public.prices set verified=true
 where version in ('luna1','terra1','sol1','embed1');
```

If charges change, insert a new row with a new version and effective UTC timestamp. Never change old monetary columns. Update the server model allowlist variables if needed and redeploy. For the same model the latest effective rate wins. A new unverified rate stops dispatch. No automatic upgrades are used.

**Remote change and potential charges.** Set OPENAI_API_KEY and AI_ENABLED=true in Production Functions and redeploy. Set an independent provider budget or alert. In Settings choose lower limits as appropriate, then enable the owner switch and individual features. The defaults are $10 per Singapore month, $1 per day and 100 attempts per day. The hard monthly ceiling remains $10. Test a single synthetic note. Check that #private, excluded folders and restricted sources stay out of retrieval, model context and Telegram. Historical indexing requires confirmation. Review generated output against sources before relying on it.

For a separate opt-in **paid** smoke check, use an isolated local test project with only synthetic records, verified prices, a dedicated test key, owner permission for Ask and indexing, and nonzero local caps. Do not copy production keys. Run

```sh
ALLOW_PAID_SMOKE=yes node --env-file=.local/env --import tsx scripts/smoke.ts
```

Compare Settings → AI usage to provider usage by the original timestamps, model versions and token categories. Dashboard reads spend without model calls. The application limit excludes taxes, other clients using the key and provider corrections. Warnings begin at 80%. Timeouts or crashes keep reservations held. Retries incur separate reservations. Never delete a ledger row to free capacity.

```sql
select at,feature,version,key,attempt,status,input,cached,output,reasoning,
       spent/1e9::numeric usd, held/1e9::numeric unresolved
from public.ledger order by at desc limit 100;
-- Only after an authoritative usage check, use real counts for the original attempt
select public.settle('OWNER_UUID'::uuid,'ATTEMPT_KEY',4000,0,500,0,false);
```

The example Terra attempt settles to $0.0065 at the initial rate. A repeat settlement returns false. Leave an unknown charge pending. A confirmed zero-charge failure can be settled with four zeros and true. Disable the owner's AI switch immediately to invalidate queued work. Then set AI_ENABLED=false and redeploy. Revoke the provider key for emergency shutdown. Opt-out cannot undo a request already sent.

## Portability and rollback

1. Copy a small test vault and ZIP its contents. Remove secrets yourself, then review excluded paths, counts and ambiguity warnings in Settings → Obsidian. The client filters known secret patterns, hidden folders and no-sync notes. It cannot recognize every possible secret. Only referenced supported attachments are uploaded. Keep existing conflicts until inspected. Import twice and check aliases, images and Chinese search. Imports default to selective review.
2. Export both the versioned JSON and Markdown ZIP while online and fully synced. Store them together securely. The ZIP contains portable Markdown plus attachment copies under `.mneme/` indexed by ID. In a clean, bootstrapped empty destination choose both matching files and Restore backup. Check original captures, links, history, files, review progress and pending cards. Integration opt-ins are reset. Existing usage history stays in its original database and is never replaced by a content backup. Do not use a new project to bypass a spending limit. Use a full database backup for ledger disaster recovery.
3. **Remote change.** Set MIRROR_ENABLED=true in Functions, redeploy and issue a read-only mirror token in Settings. Save it as MNEME_MIRROR_TOKEN in the task user's secure environment. Rotation invalidates the previous token. The mirror includes active private content. Use a trusted destination. Copy the example JSON outside Git. Set origin and the absolute **vault root**. The script owns only its Mneme subdirectory. Try a temporary vault first.

```sh
python3 mirror/mneme.py --config /absolute/path/mirror.json --dry-run
python3 mirror/mneme.py --config /absolute/path/mirror.json
```

4. On Windows install Python 3.10+ and set the token for the scheduled user. Task Scheduler → Create Task → run only as that user, without elevation. Create an At log on trigger and a daily trigger repeating every 15 minutes for one day. Action → Start a program → absolute path to python.exe. Arguments should be `"C:\Tools\mneme.py" --config "C:\Private\mirror.json"`. Set Start in to `C:\Tools`. Enable running missed starts and Do not start a new instance. Run once manually, verify exit code 0, then test a Telegram capture made while the computer was offline. On macOS or Linux use the same command from a launch agent or cron with absolute paths and the token available to the task.
5. Unexpected edits are preserved under Conflicts. Remote removals and renames go to Archive. Do not edit the hidden manifest. If interrupted, retry. On path collisions or symlink errors inspect the files manually. To stop, disable the task and revoke the token. No Obsidian plugin, Git transport or two-way sync is involved.
6. For rollback, pause integrations first, retain both exports and database backups, and restore a known-good Netlify deploy compatible with the live schema. Prefer a reviewed forward migration. Test data recovery in isolation before making any production changes. Check Netlify execution and Supabase Storage, database, bandwidth and inactivity limits in their dashboards. Pause scheduled work or integrations if approaching plan limits.
