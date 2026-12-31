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
 where routine_name in ('commit_vault','reserve','settle','claim','find_notes','initial_import')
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

## One-time import and production build

Run this locally after the locked-down site, Google login and administrator bootstrap above. Keep the vault unused until import. Even saving preferences or starting a review makes the vault ineligible. If you plan to use the automated importer, skip the manual restore below. Keep the reviewed application code on the connected `main` branch. The hook builds that branch, so local unpushed changes are excluded.

### Offline validation

Keep the matching version 1 files in `~/Mneme-Import/Mneme.json` and `~/Mneme-Import/Mneme.zip`, outside this checkout. The script reads no other files from that folder. From the repository root run

```sh
npm run deploy:initial
# Alternative directory
npm run deploy:initial -- --dry-run --backup "/absolute/path/to/backup"
```

Both forms are offline. Check the reported counts. Validation checks the schema, unique IDs, captured originals, note relationships, active card evidence, Markdown contents and attachment presence and sizes. It cannot authenticate a tampered backup. Use your own trusted export.

### Administrator setup

1. Verify that the Netlify site's Production variables point to the same Supabase reference and owner as the local deployment configuration. Keep AI, Telegram, delivery and the mirror off until you inspect the restored data.
2. **Remote configuration change.** In the connected Netlify project create a [build hook](https://docs.netlify.com/build/configure-builds/build-hooks/) for `main`. Confirm it is the production branch. Anyone with this URL can trigger builds. Never commit it or put it in browser variables.
3. On macOS, Linux or WSL, create the private configuration once. Use the WSL Linux home directory for Unix permissions.

```sh
umask 077
mkdir -p "$HOME/.config/mneme"
cp -n scripts/deploy.example.env "$HOME/.config/mneme/deploy.env"
chmod 600 "$HOME/.config/mneme/deploy.env"
```

Fill the four fields in that file using a private editor. Use the canonical `https://PROJECT_REF.supabase.co` URL, a backend `sb_secret_…` key from this project, the verified owner UUID and the complete Netlify hook URL without parameters. Keep these outside the backup and the repo. The runner ignores the checkout's `.env` and `.local/env`. Authenticate the pinned Supabase CLI with `npx supabase login`. Review the target and pending migrations with the migration dry run above.

### Apply only when ready for production

**Remote writes and a production build.** Replace the reference below with the exact project you just verified. Use the same `--backup` directory as in the dry run if you changed it.

```sh
npm run deploy:initial -- --apply --project-ref YOUR_CONFIRMED_PROJECT_REF
```

The runner checks the project URL and verified Google account, applies pending migrations without seeds or Vault secrets, then checks the bound owner again inside PostgreSQL. The CLI uses an isolated temporary copy of the migration files. Private attachments, if present, are uploaded without overwriting existing objects and downloaded for a byte comparison. The database locks the owner row and commits the snapshot, search documents, review schedule, sync changes and receipt together. AI, Telegram and daily delivery are forced off on first import. No model calls, webhook registration or messages are part of this command.

Once the database confirms success the runner posts an empty JSON object to the build hook for `main`. No backup, tokens or notes are sent in the hook payload. Check Netlify → Deploys for the final build result. A successful request only confirms that Netlify accepted the build. Open the site as owner, check collections, search a known bilingual note, inspect its original and check the review count. The administrator can verify the receipt in the Supabase SQL editor.

```sql
select owner, imported_at, notes, cards from public.initial_imports;
```

**Recovery.** An identical rerun skips the entire data import and requests another build, preserving subsequent edits and grades. A different package or a previously used vault without a matching receipt stops before the hook. Never delete the receipt or reset the database to clear that error. For an existing library use the app's ZIP preview and conflict choices for Markdown instead. It will not merge review history.

If the RPC is unavailable immediately after migration, wait for the API schema refresh and retry the same package. An interrupted file upload may leave private objects, which a retry checks before committing. If Netlify fails after the import, retry the deploy in Netlify without reimporting. Rotate or revoke the temporary deployment key and hook when finished if they were created solely for this step. Leave the site's own function key active.

## Telegram and scheduled work

**Remote change and real messages.** Create a bot with BotFather. Keep its token in Functions. Identify your numeric user and private chat IDs from a private test update while no webhook is set. Do not use a group chat or a username. Set TELEGRAM_BOT_TOKEN, TELEGRAM_ALLOWED_USER_ID, TELEGRAM_CHAT_ID, TELEGRAM_WEBHOOK_SECRET and TELEGRAM_ENABLED=true. Use a new high-entropy secret containing Telegram-compatible characters, for example one generated locally with `openssl rand -hex 32`. Redeploy. In Settings enable Telegram access, leave daily delivery paused, choose **Save changes** and wait for sync. Then register from a private shell with tracing disabled.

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

Run `npm run test:schedule` locally first. This uses simulated time and no live bot. Then use Test delivery with a due card once live delivery is approved. In Netlify Functions verify `clock` runs every 10 minutes in UTC (`*/10 * * * *`) and `jobs-background` is present. Enable Daily delivery and set 08:00 SGT, equivalent to 00:00 UTC. Delivery is checked at minutes 00, 10, 20, 30, 40 and 50 of each hour. Choose a time no later than 23:50 SGT so a check falls on the same day. A date key prevents a second daily job. A quiet day creates no message. Check job status without selecting payloads.

```sql
select key,status,tries,lease,error from public.jobs
 where kind='delivery' order by lease desc limit 10;
```

Resume the same session from the web after rating in Telegram. Repeated callbacks must leave only one grade. See [Netlify scheduling](https://docs.netlify.com/build/functions/scheduled-functions/) and [background work](https://docs.netlify.com/build/functions/background-functions/). To pause daily delivery in Settings, clear **Daily delivery** and choose **Save changes**. For an immediate shutdown disable Telegram access, save the change, call Bot API deleteWebhook using your private shell, disable the server switch and redeploy. Rotate leaked secrets.

## Background job upgrades

Apply `20261230000100_job_progress.sql` through the Supabase migration workflow above **before deploying the updated Netlify functions**. The worker uses the new `update_job` RPC and Settings reads new job columns. Existing jobs keep their payloads. Older jobs have no timing data until a new attempt starts.

For troubleshooting, inspect the latest attempt without selecting private job payloads or worker tokens.

```sql
select kind, status, tries, started_at, elapsed_ms, last_step, lease, error
from public.jobs
where status in ('ready', 'running', 'failed')
order by lease desc limit 20;
```

For an interrupted worker, elapsed time ends at the last successful checkpoint or heartbeat. Renewal cannot extend a hosting provider's execution limit. If the same step repeatedly stalls, check Netlify function logs for timeouts before retrying.

## Historical classification

Apply `20261230000200_retain_note_embeddings.sql` after the job progress migration. It keeps embeddings current for permitted notes when a new version leaves the indexed text unchanged. Classification uses the existing `AI_MODEL_LIGHT` route and verified model prices. It requires server AI, the owner’s AI and classification permissions, and confirmation in Settings. See [Classify historical notes](README.md#classify-historical-notes).

Apply `20261231000100_heading_passages.sql` in migration order before deploying heading-aware search. It adds the new `find_notes` and `save_chunk` signatures while preserving the existing ones. The migration makes no model calls. Historical reindexing is optional and requires owner confirmation in Settings.

## Source ingestion

1. Apply the reviewed migration `20261229000100_extracted_sources.sql` using the migration steps above **before deploying the functions**. It adds plain text to the private attachments bucket, a nullable visual token ceiling to the price table and cleanup triggers for temporary processing data. It enables no paid features.
2. Use the project's Node version and install lockfile dependencies including optional platform packages on the Netlify build machine. The PDF reader needs the native canvas binary plus the worker, fonts, character maps and decoders listed in `netlify.toml`. Build for the destination platform. Keep `APP_URL` set to the site's own production HTTPS origin. The app wakes its background worker when jobs are queued. The clock provides 10-minute recovery. No new hosted service or browser extension is needed.
3. Website and PDF text extraction work independently of AI after the respective owner opt-in. The reader checks each redirect and pins the connection to a verified public IPv4 address. It requests no cookies or credentials and runs no page scripts. Keep private links and login tokens out of captures. See the [OWASP request forgery prevention guide](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).
4. For vision or OCR only, configure `AI_MODEL_VISION` in production Functions. Choose a model that accepts [Chat Completions image inputs](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) and structured JSON. Verify the exact model, high-detail image token cap and account rates before enabling it. This adapter requires visual tokens included in reported prompt usage and billed at the standard input token rate. Leave vision disabled if the model has separate image fees or the maximum cannot be verified.
5. In the administrator SQL editor insert a new, versioned price record for that exact model, using the verified rates in nano-USD per token and a conservative upper bound for **one** high-detail image of any supported dimensions. The example is a parameter template. Replace all placeholders with verified values. Do not repurpose a historical price version.

```sql
insert into public.prices
  (version,model,input,cached,output,reasoning,vision_max_tokens,verified)
values
  ('NEW_PRICE_VERSION','EXACT_VISION_MODEL',INPUT_RATE,CACHED_RATE,OUTPUT_RATE,OUTPUT_RATE,MAX_IMAGE_TOKENS,true);
```

6. Complete the spending controls below. In Settings enable AI and opt in to image analysis or scanned PDF reading separately. Enable PDF text extraction for scanned PDFs. Each image or page is reserved against the same budgets as other AI features. Long text is summarized in bounded sections only when organization is enabled. Enabling Telegram completion notices also requires Telegram access and the configured webhook. Article retrieval and messages are outbound actions.
7. Inspect one synthetic source of each type with the appropriate permissions. Compare the source drawer and the saved note. For failures check **Settings → AI usage → Retry job**. A changed version or withdrawn permission blocks stale work. In-flight OCR and digest progress is stored in private job payloads. It is cleared on completion, source exclusion or permanent deletion. Turning off individual switches stops pending processing. A request already sent cannot be recalled.

## AI and spending

No key is required. Keep all switches off to start. The code uses the OpenAI API through a single metered server adapter. To enable, verify model availability for your account and compare [standard short-context rates](https://developers.openai.com/api/docs/pricing) and [embedding rates](https://developers.openai.com/api/docs/models/text-embedding-3-small). Model IDs and limits are listed in the environment template. The initial rows use nano-USD per token. Input, cached input and output rates are separate. Reasoning is included in the completion count. Unpriced requests remain disabled. Vision also requires a verified image token ceiling. Verify the deployment's billing tier and any prompt cache charges before approving a rate.

```sql
select * from public.prices order by effective;
-- Remote change, run only for the specific rates you checked
update public.prices set verified=true
 where version in ('luna1','terra1','sol1','embed1');
```

If charges change, insert a new row with a new version and effective UTC timestamp. Never change old monetary columns. Update the server model allowlist variables if needed and redeploy. For the same model the latest effective rate wins. A new unverified rate stops dispatch. No automatic upgrades are used.

Apply `20261230000300_spending_limits.sql` before deploying the updated functions. The migration removes the daily request cap for both old and new workers. Remove any obsolete `AI_MAX_DAILY_REQUESTS` setting. Jobs blocked by the former cap can be retried from **Settings → AI usage**. They stay failed until retried.

**Remote change and potential charges.** Set OPENAI_API_KEY and AI_ENABLED=true in Production Functions and redeploy. Set an independent provider budget or alert. In Settings choose lower limits as appropriate, then enable the owner switch and individual features. Choose **Save changes** and wait for sync. The defaults are $10 per Singapore month and $1 per day. There is no daily request count limit. The hard monthly ceiling remains $10. Test a single synthetic note. Check that #private, excluded collections and restricted sources stay out of retrieval, model context and Telegram. Historical indexing requires confirmation. Review generated output against sources before relying on it.

For a separate opt-in **paid** smoke check, use an isolated local test project with only synthetic records, verified prices, a dedicated test key, owner permission for Ask and indexing, and nonzero local caps. Do not copy production keys. Run

```sh
ALLOW_PAID_SMOKE=yes node --env-file=.local/env --import tsx scripts/smoke.ts
```

### Reconcile an unresolved reservation

In **Settings → AI usage**, refresh and expand **Unresolved reservations**. This lists pending holds past the worker grace period across all dates. The daily and monthly bars include only their own periods. A hold is a local budget estimate. Its age alone cannot tell you whether the provider billed the request.

1. Match the UTC timestamp, model and token categories with authoritative provider records. The ledger key is internal to Mneme. If several requests could match or only aggregate usage is available, leave the hold pending.
2. Choose **Resolve reservation** on that attempt. For **Succeeded** or **Failed with usage**, enter total input, cached input, total output and reasoning tokens. Include cached and reasoning tokens in their respective totals. Choose **Failed without charge** only for a confirmed zero-charge failure.
3. Select **Confirm resolution** to record the outcome and refresh usage. If the hold changed, refresh before taking further action. Never delete a ledger row to free capacity.

Settlement does not restore a missing model response or reset the request retry limit. Retrying or deleting a job cannot clear a hold. Retries incur separate reservations. The application limit excludes taxes, other clients using the key and provider corrections. Warnings begin at 80%.

For a failed **Organize note** job, **Retry job** can authorize a fresh, budgeted attempt after earlier matching holds are resolved. The worker first checks the response cache and waits for recent settlements. Each explicit retry has a unique ID retained across worker restarts. The original ledger rows remain intact. Automatic retries keep their existing limits.

For semantic indexing, a duplicate reservation triggers a lookup of the original attempt and both embedding caches. A recent pending or settled attempt without a saved result waits for the queue's next check. The waiting period is 90 seconds from reservation or `AI_TIMEOUT_MS` plus 30 seconds, whichever is longer. After that period, a worker can reserve the next attempt under `AI_MAX_RETRIES` (default 2, maximum 2). A confirmed failure can use that next attempt immediately. Job retries do not reset these attempt numbers. A second provider call can incur a second charge. Existing failed jobs require **Retry job** after deployment.

```sql
select l.at at time zone 'UTC' as utc_time, l.feature, p.model, l.version, l.key,
       l.attempt + 1 as attempt, l.held/1e9::numeric as reserved_usd
from public.ledger l join public.prices p on p.version = l.version
where l.owner = 'OWNER_UUID'::uuid and l.key = 'ATTEMPT_KEY' and l.status = 'pending';
```

Example settlement for verified usage only

```sql
-- Only after an authoritative usage check, use real counts for the original attempt
select public.settle('OWNER_UUID'::uuid,'ATTEMPT_KEY',4000,0,500,0,false);
```

The example Terra attempt settles to $0.0065 at the initial rate. A repeat settlement returns false. Leave an unknown charge pending. A confirmed zero-charge failure can be settled with four zeros and true. To invalidate queued work, disable the owner's AI switch, choose **Save changes** and verify that the change syncs. Then set AI_ENABLED=false and redeploy. Revoke the provider key for emergency shutdown. Opt-out cannot undo a request already sent.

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
