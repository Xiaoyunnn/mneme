# Mneme

A single-owner notebook and spaced review app for English and Chinese. React and Netlify Functions share the operation schema, version checks, source validation and FSRS scheduling. PostgreSQL holds the canonical library. See [deployment](DEPLOYMENT.md) for remote changes and [acceptance checks](CHECKLIST.md) for coverage and limitations.

## Start without credentials

Use Node 24.4.1 and npm 11 on WSL Ubuntu, macOS or Linux. From the repository root with nvm installed, run

```sh
nvm install
nvm use
npm ci
npm run demo -- --host 127.0.0.1
```

Visit http://127.0.0.1:5173. Demo mode runs only on loopback with the explicit Vite demo mode. It uses IndexedDB, a synthetic owner and bilingual notes from `shared/seed.ts`. Clear that origin's site data to start again. Avoid storing personal information in the demo. It has no connected account, delivery, live usage ledger or model. The production build excludes its seed module.

In a fresh demo, open [Why volume totals can disagree](http://127.0.0.1:5173/library/06fb51b6-f6e3-447e-99a0-4ccc8a8e0b18) and scroll below **Create a card**. Use the arrows or swipe through three sample connections. Choose **Compare with this note** to see the matching passage. Only the action buttons change the notes or dismiss a suggestion.

Open the [source preservation demo](http://localhost:5173/settings#organization) or choose **Settings → AI usage → Organization drafts awaiting review**. The draft changes a price refresh interval from 60 seconds to 60 minutes. Swipe or use the arrows to switch versions, or expand **Compare with original capture** to see both texts. Try approval or a simulated retry, then use **Reset comparison** to try the other choice. This example makes no model calls and leaves your library untouched.

Try adding a thought on Today. In Library, search for 成交量, daily bar or include_off_market_trades. Open the Telegram source to compare the raw observation. Use Create a card, optionally add another source and narrow each quote to the exact supporting passage. Start review from Today. Reveal the answer, then choose your rating. Skip moves on without changing the card. Use the profile for Settings on mobile.

## Save preferences

In Settings, edit **Review & Telegram**, **Source ingestion**, and **Privacy & AI** together. Choose **Save changes** at the end of **Privacy & AI** to queue one update. Leaving Settings discards unsaved edits. **Sync now** and **Test delivery** use saved settings. Wait for sync before relying on changes to server permissions or spending limits.

## Capture a source

Use **Settings → Source ingestion** to opt in for new Quick Capture and Telegram messages. The original message, caption and supported attachments are retained. These options start off, including for existing libraries. A manual New note keeps your writing and chosen collection unless both organization switches are on. Existing edits and Obsidian imports do not trigger source extraction.

- **Article extraction** visits the first HTTP(S) link when there is no enabled attachment to process. The article reader requests public HTML, follows up to three validated redirects and records the URL, article title, author and publication date when available. Only share public links. A website can see the request, including any query string. Sign-in walls, script-only pages, IP literals, IPv6-only destinations and nonstandard ports are unsupported.
- **PDF text** reads up to 100 pages with numbered page headings. **Read scanned PDF pages with AI** additionally transcribes pages detected as scans. For a mixed document with OCR off, any omitted scans are marked. An image-only PDF needs OCR. For best results, use searchable PDFs.
- **Analyse images with AI** sends an eligible picture and up to 4,000 caption characters for transcription, observations, interpretation and uncertainties. Verify numbers and chart labels against the original. Quick Capture and Telegram accept PNG, JPEG, WebP and PDF files. Telegram also accepts photos. Send an image as a file to preserve its original bytes. The file limit is 4 MB.
- **Organize new captures** can revise the editable note after extraction. Long notes and extracted documents can use multiple metered section requests. This applies to manual organization as well. A truncated response can switch to section processing. If a section cannot be organized, Mneme keeps its text and flags the draft for review. Wiki, card creation and indexing still have independent switches. A source can generate multiple billable calls, particularly one per scanned page, plus retries. Check **Settings → AI usage**. Use `#private` or an excluded collection to skip automatic processing before it starts. A marker inside an image cannot protect it from being read.
- **Telegram notifications** apply to captures received through the owner bot. It acknowledges the save and can follow up with the resulting title, collection, related note and card counts or a failure notice. This is independent of daily review delivery.

The web app shows progress for the latest queued Quick Capture on Today. For other jobs see **Settings → AI usage** and refresh or retry. The first 6,000 bytes of text are available in the note before optional organization. **Original captures → Read extracted text** opens the full private extraction. Text is capped at 350,000 bytes, and website downloads at 2 MB. Unsupported or oversized sources leave the saved original intact. Back up both the Markdown ZIP and JSON to preserve the text files and their references. The local demo saves settings and notes only. See [production setup](DEPLOYMENT.md#source-ingestion) for worker and model configuration.

## Wiki updates and dates

Enable **Enable AI**, **Organize new captures** and **Automatic Wiki updates** under **Settings → Privacy & AI**. **Organize manual notes** also includes new notes written in the editor. Existing imports stay unchanged until you request organization. Each Wiki comparison or creation uses the AI budget. Long sources may require additional requests to collect supporting passages before creating an article. If the evidence still cannot fit, Mneme skips automatic article creation.

Mneme keeps the organized source and its original capture. It prioritizes matches in **Wiki** and its subcollections and can compare one capture with several articles. For an unambiguous new fact, Mneme inserts the detail beside the matching passage with a source link. Duplicates, conflicts and uncertain matches go to review. Other collections receive suggestions. When there is no matching article, a well-supported Knowledge note can start a new article in **Wiki**. Private notes, excluded collections and stale versions are skipped. Version history retains previous text.

Open any Wiki collection in Library and choose **Wiki index** for an alphabetical list grouped by collection. This index reflects current active notes, including manual edits and renames. It uses no model calls or separate index note. The Library list shows the last modification time, newest first. Use the arrow to reverse it. An edited article shows both creation and update dates.

## Permanent deletion

Deleting a note or collection requires confirmation and cannot be undone. Collection deletion includes subcollections and their notes, including archived notes and earlier Trash entries in those collections. Mneme removes affected review cards, review history and links. Inline links to deleted notes keep their visible text. Standalone source references to deleted notes are removed. Files still used by other notes are retained. Unused files are queued for cleanup after sync. Previously exported backups remain unchanged.

## Clean up broken links

Go to **Settings → Library maintenance → Clean up broken links** after syncing. The preview lists proposed changes by note and line. Select the edits you want and choose **Apply selected**. Mneme checks the note versions and link targets again before applying the changes. You can restore the previous text from **Version history**. The scan runs locally on active notes and makes no AI requests.

- Deleting a note or collection removes references to those targets on standalone `来源：`, `Source:` and `Sources:` lines. Other sources on the line stay intact. A broken inline wikilink keeps its label.
- **Organize with AI** runs the same cleanup for unresolved wikilinks. The cleanup adds no model calls.
- A plain path such as `travel/sources/example` can refer to a file that was never imported. If Mneme cannot confirm a deletion, it leaves the path unchecked in the preview. Review these paths individually.
- Ambiguous matches, external URLs, embedded files and code are preserved. The scan does not visit websites.

## Telegram commands

Enable **Settings → Review & Telegram → Telegram access** and use the owner's private chat with the [configured bot](DEPLOYMENT.md#telegram-and-scheduled-work). Send a command as a new message. A direct reply to the current review question counts as an answer, even if you type a command.

Mneme waits **5 seconds after the latest text** before saving a capture. Consecutive texts in that window become one note, joined by line breaks, with one original capture per message. Start a new message with `/save` or `/append` to begin a separate entry immediately. Other commands, attachments, button taps and review answers close the current batch and are handled separately.

With organization enabled, short Telegram captures normally use one organization request. For longer text (over 6,000 bytes including JSON escaping), Mneme plans shared headings from excerpts, organizes the full text in sections and assembles their Markdown locally. A final request supplies the title, classification and related note suggestions. Each AI step counts toward your budget. Progress is saved between steps. Eight headings is a guideline. Oversized outlines fall back to processing sections in source order. The complete draft goes through the usual preservation checks before any note revision. `/append` skips AI regardless of length.

| Message | What Mneme does |
| --- | --- |
| `/help` | Lists commands and supported files. Works with AI and daily delivery off. |
| `/save Read about spaced repetition` | Saves the text after the command. Plain text, links and supported attachments also save automatically. |
| `/append Lowest price records` | Put entries on the next line or send them within 5 seconds. Adds one dated entry to an existing note by title or alias without AI. |
| `/ask What did I learn about memory?` | Searches eligible notes. Returns matching passages and can generate a cited answer when AI and Ask are enabled. |
| `/review` | Starts or resumes a review. Reply to the question or tap **Show answer**, then rate your recall. |
| `/random` | Shows a random eligible note with a link to open it. |
| `/open` | Shows the first eligible note. Use `/open <note-id>` for a specific note, copying the ID from its Library URL. |
| `/undo` | Asks for confirmation before permanently deleting the latest eligible, unchanged Telegram capture. Edited or automatically revised captures are skipped. |

### Append to a running list

Open **Lowest price records** in Library, choose **Edit note**, add `prices` to **Aliases** and save. Send the following as one text message in the bot chat.

```text
/append prices
- Milk 2L — $4.50, FairPrice
- Eggs 30pcs — $6.90, Sheng Siong
```

You can also use the full title on the first line. Matching ignores case and extra spaces. When several eligible notes match, choose one or cancel. If the chosen version changed, send the command again. A missing match leaves the library unchanged.

Mneme keeps the existing Markdown and adds the message date in the configured time zone followed by your text. The full message stays in **Original captures**. Appending works with AI and automatic organization off and queues no AI or extraction jobs. As with `/open`, Telegram skips archived, trashed, private and excluded notes and notes with **Allow AI and resurfacing** turned off.

### If the bot stays silent

Check the Netlify **telegram** function logs around the time of the message. No request suggests a missing or misdirected webhook. A 403 can indicate a mismatched secret, user ID or chat ID. A 503 can indicate disabled Telegram access or a database issue. For a 200 response, check the queue in Supabase SQL Editor without exposing message contents.

```sql
select status, tries, lease, error
from public.jobs
where kind = 'telegram'
order by lease desc
limit 5;
```

A queued job’s lease is its earliest start time. A running worker renews its 90-second lease every 30 seconds and at each checkpoint. After three attempts, an expired claim appears as a failed job on the next queue check. **Settings → AI usage → Background jobs** shows the last completed step and the elapsed time for the latest attempt. For interrupted jobs the time ends at the last confirmed update. Check for a delivered message before retrying Telegram.

**Index historical notes** sends the confirmed note IDs and versions in one request. The server skips changed or excluded notes and reports how many new jobs it queued. Each new passage can still require a metered embedding request.

Semantic indexing groups nearby paragraphs under their Markdown heading path. Passages hold up to 1,400 characters, keeping lists, tables and code blocks together when they fit. Search can retrieve several relevant sections from the same note within the existing limit of five passages and 6,000 bytes of passage text.

Existing embeddings remain searchable using their original passage boundaries. To upgrade older notes, use **Settings → AI usage → Historical notes → Index historical notes**. Review the estimate before confirming. Unchanged passages can reuse cached embeddings and new embeddings count toward your budget.

Each background worker can index up to five different notes at once. When several notes share a passage, the worker saves its embedding once and reuses it for the other notes. Semantic indexing saves progress after each passage and yields to the queue after at most three passages. You can keep working on other notes. When concurrent saves interrupt indexing, Mneme automatically retries from the last checkpoint for up to three job attempts. Retrying a related-note suggestion reuses the saved embeddings.

Editing the indexed note or changing its AI permissions stops work on the old version. Changing the embedding model restarts indexing for that note. For a job already marked **Failed**, choose **Retry job** in Background jobs. It can resume when the model, note version and permissions still match. Each new embedding counts toward the daily and monthly spending limits. The request count is informational.

When another worker has already requested the same passage, Mneme checks for a saved response or a reusable embedding. A recent pending request or a newly settled request with no saved result gets time to finish. The queue checks again automatically. A failed request can retry immediately. After the waiting period, a missing result can also use a new metered attempt, subject to the configured retry and spending limits. An unsettled original request keeps its budget reservation. A budget block stops processing and shows the specific limit in Settings.

If organization may have changed a number, unit or code block, or returned an empty title or body, Mneme keeps the saved note unchanged and waits for review. Open the note or find the draft in **Settings → AI usage → Organization drafts awaiting review**. Compare the original captures, current text and proposed revision. **Approve organization** saves the displayed changes and allows configured follow-up jobs to run. **Disapprove and retry** discards the proposal and queues a new metered attempt. Unflagged drafts save automatically. Editing the note or changing AI permissions can invalidate a pending draft.

For overdue holds, expand **Unresolved reservations** and choose **Resolve reservation** on the matching attempt. Verify the outcome against provider records before confirming. Leave uncertain charges pending.

For a failed **Organize note** job, choose **Retry job** to check for a saved response. Once matching reservations are resolved, an explicit retry can authorize one new metered attempt per organization request, even if automatic retries ran out. A recent settlement gets time to finish saving. Outstanding holds still count against the budget. See [reconciliation instructions](DEPLOYMENT.md#reconcile-an-unresolved-reservation) if a hold persists. If the note changed, open the current version and choose **Organize with AI** instead.

If jobs stay ready, check **jobs-background**, the production `APP_URL` and the 10-minute **clock** function. For failed jobs, check the bot configuration before retrying in Settings. Keep bot tokens, webhook secrets and job payloads private.

## Work with notes in Codex

Open this checkout in Codex and supply the sources or an authorized export. The [project instructions](AGENTS.md) route knowledge requests to three repository skills. Try these prompts.

- `$mneme-ingest Preview this Obsidian ZIP and suggest collections and related notes.`
- `$mneme-query What did I observe about daily volume? Cite the supporting passages.`
- `$mneme-lint Check this export for broken links, conflicting claims and stale cards.`

Each skill lives in [skills/](skills/) with a discovery link under `.agents/skills/`. Edit the [shared and task instructions](server/prompts/) to change the guidance used by both Codex and the server. The server loads them for organization, Wiki creation and comparison, Ask, card generation and feedback. The full library audit runs in Codex. Ordinary imports retain their existing behavior and AI remains opt-in.

The skills do not grant access to a hosted library. Keep private data outside the repository. For an existing library, preview a vault ZIP in **Settings → Obsidian & backup** and review any conflicts before importing.

## Develop against local Supabase

Enable Docker Desktop WSL integration and keep the checkout in the Linux filesystem. Use a clean development checkout without hosted credentials. The repository already has Supabase CLI configuration and migrations. Leave adequate Docker space for the image set. The CLI's normal start command uses local services.

```sh
docker info
npx supabase start
npx supabase status
mkdir -p .local
cp .env.example .local/env
chmod 600 .local/env
```

Fill in the two local API keys printed by the CLI. Both URL fields must be local. Leave the owner UUID blank for the first login. For local Google OAuth, create a separate development client as described in [deployment](DEPLOYMENT.md#google-and-owner-bootstrap). Enable only the local Google entry under `auth.external.google` in `supabase/config.jsonc` and export its client ID and secret in the shell before starting Supabase. Restart local services if already running. Run

```sh
npm run stack
```

Open http://localhost:8888. The launcher isolates Netlify Dev in `.local/site` with links to the sources, runs offline, reads `.local/env` and disables Telegram. It does not import the repository's private `.env`. The callback accepts a Google session before the app has an owner. Confirm the UUID and Google identity in local Studio, execute [bootstrap SQL](scripts/bootstrap.sql) with that UUID and put it into `MNEME_OWNER_ID` in `.local/env`. Restart the stack and reload. The app starts empty. Use the demo for fixtures. No cloud keys are needed for the demo or normal verification. The local integration mode needs a development OAuth client for real Google sign-in.

```sh
curl -i http://localhost:8888/library/test
curl -i http://localhost:8888/auth/callback
curl -i -X POST http://localhost:8888/api/mneme
curl -i http://localhost:8888/api/telegram
curl -i http://localhost:8888/api/mirror
curl -i http://localhost:8888/api/missing
```

Expect HTML for the first two, JSON 401 for the third, then 403, 403 and 404. A 200 HTML response for an API route indicates a routing error.

## Classify historical notes

In **Settings → Privacy & AI**, turn on **Enable AI** and **Classify historical notes**. Choose **Save changes**, wait for sync, then choose **AI usage → Historical notes → Classify historical notes**. By default the selection covers active Knowledge notes with titles and text, including Obsidian imports. Select **Also reclassify other note types** to include existing labels. Private notes, excluded collections and notes with AI disabled are skipped.

Review the count and model before confirming. Each eligible note can use a metered request plus retries on the light model. The classifier reads the title and body, using the beginning and end for long notes. It skips attachments and leading YAML metadata. Changed types appear in version history. The note text, tags, collection, links and original captures stay unchanged. The local demo previews the selection without calling OpenAI.

Refresh Background jobs to check progress and sync to see the new badges in Library. You can correct a type in the editor. Classification is separate from semantic indexing and automatic organization.

## Import an existing backup with the initial deployment

Place the paired `Mneme.json` and `Mneme.zip` in `~/Mneme-Import/` outside the checkout. Run `npm run deploy:initial` to validate them offline without credentials. Use `-- --backup /absolute/path` to check another directory.

Follow the [one-time import instructions](DEPLOYMENT.md#one-time-import-and-production-build) for the live command after Google sign-in and owner bootstrap. It applies migrations, verifies the owner, imports into an unused vault and requests the Netlify build. Ordinary Git deployments never read the backup.

## Verify locally

Stop development servers on 5173 and 5175 before running Playwright. Default browser is installed Google Chrome. On fresh WSL use the Chromium commands below. Python tests use the standard library with Python 3.10 or later.

```sh
npm run check
npm run lint
npm test
npm run test:schedule
npm run build
npx playwright install --with-deps chromium
CI=1 npm run browser
# Or run lint, tests, build and browser together
CI=1 npm run verify
```

For independent SQL verification use this **disposable** loopback instance. Only use the test port for this container. The runner creates mock auth and Storage schemas, local roles and a temporary database, applies the actual migrations, tests two concurrent connections, then drops that temporary database. It has no hosted connection option.

```sh
docker run -d --rm --name mneme-test-pg -e POSTGRES_PASSWORD=mneme-local-only -p 127.0.0.1:55439:5432 pgvector/pgvector:pg17
docker exec mneme-test-pg pg_isready -U postgres
npm run test:db
docker stop mneme-test-pg
```

For an additional full-service check, start a **fresh disposable local checkout** using the local steps above. Verify a second Google user is denied before and after owner setup. Upload an image, download it as the owner, then check direct Storage access and API access with the other identity. Sign out and inspect IndexedDB. Do not reset any hosted project.

The browser suite captures [Today](screens/Today.png), [Library](screens/Library.png), [mobile Today](screens/Phone.png), [before reveal](screens/Prompt.png), [after reveal](screens/Review.png) and dark layouts at 320 and 800. The `screens/compare-*.png` files show the reference on the left and implementation on the right. Phones omit simulated hardware and status bars. The real FSRS intervals, adaptive dates, question classification, excerpts, stronger contrast and tap areas can differ. A production-mode build with a synthetic authenticated API adapter verifies the service worker, IDB replay and dashboard. It never calls a provider.

## Design and limits

- A single owner row holds a small versioned JSON aggregate with immutable captures, editable notes, prior versions, links, settings, review sessions and events. A compare-and-swap transaction maintains search and due-card projections, incremental changes and durable jobs. This deliberately favors a personal library of short notes. Each sync transfers the snapshot. Keep the serialized vault comfortably below 4 MB including history. Attachments are separate, up to 4 MB each. Split very large notes and exports before importing. Request and response sizes, database storage and job runtimes still apply.
- Clock checks use Asia/Singapore by default. Daily delivery is opt-in. The scheduler also drains expired or retryable jobs. SQL claims, Telegram update keys and stable operation IDs tolerate replay. A crash after Telegram accepts a message but before its receipt is stored can still cause a repeat notification. Grades and captures are independently deduplicated.
- Every signed-in device automatically caches the 15 most recently edited entries, bookmarks and session dependencies, plus queued operations. Attachments require a connection. A short session journal covers reload during writes. Resolve conflicts from Settings. Sign-out clears the local cache and asks before discarding pending work. Browser eviction can erase unsynced work. Treat device access as access to the local copy. Reconnect to refresh permissions and use a single tab for offline work.
- Images and PDFs stay in private Storage. Remote Markdown images are blocked. Image analysis and scanned PDF transcription require explicit permission and a verified vision price. Unpriced requests are denied. Exact matches and manual review continue without AI. Use short, precise quotes when making cards. A changed supporting quote or a restricted source suspends the card. Reconcile it through the source's review cards.
- The mirror reads active notes including the owner's private ones. Keep its token as sensitive as the vault. Model and Telegram privacy preferences are separate from authorized owner exports. See [portability](DEPLOYMENT.md#portability-and-rollback).

## Check staged files for credentials

Install [Gitleaks](https://github.com/gitleaks/gitleaks) v8.30.1 or later on your PATH
(`brew install gitleaks` on macOS). With Node 24 available, run `npm run hooks:install`
once per clone. This sets the local Git hooks directory to `.githooks`, replacing any
previous `core.hooksPath` setting. Run `npm run check:secrets` to check the index manually.

The pre-commit hook scans complete staged file versions locally, including partially
staged files. It blocks private paths, known local credential values, common service
tokens and Gitleaks findings. A missing scanner or scan error blocks the commit.
Remove the sensitive content and stage the corrected file again. Rotate any credential
that has already been exposed. Local hooks can be bypassed and cannot detect every
secret, especially in images or archives. Review the staged diff before publishing.
