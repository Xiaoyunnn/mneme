# Build Mneme | Netlify + Supabase

Act as the senior full-stack engineer and product designer for Mneme. Build a working, private, single-user knowledge and review app in this repository. Implement the product, run it, test it, and leave it ready for deployment. A design, a plan, or a clickable prototype alone is insufficient.

This is the complete implementation brief. Read it in full and inspect the three approved reference images before styling. Begin implementation in this repository without waiting for a second setup prompt.

## What I want to do

I keep short notes in English and Chinese. I have about a dozen Markdown notes in an Obsidian vault on a different computer. I want to capture a thought in Telegram, find it later on my iPhone, and recall the useful parts in a five-minute review. I want to keep editing in the web app and see a Markdown copy in Obsidian whenever that computer comes online. I don't have Obsidian Sync.

Use this example to guide the entire build. In Telegram I send “一分钟和五分钟 K 线的成交量加总一致，但跟 daily bar 不一样。原因还没查明。” Save the original immediately. On my phone I can search for “成交量” or “daily bar”, see what I observed, and open the source. A useful review asks “Which totals agreed, and what was still unresolved?” An answer that invents the cause is a product failure. When I later add a verified explanation, preserve the old evidence, update the article, and flag only affected cards.

## How to work

- Inspect existing files, conventions and tests first. Preserve unrelated changes and existing data. If empty, scaffold the project. State a short implementation plan, then proceed without waiting for approval on routine technical choices.
- Build the smallest complete path first. Save a note, find it, make a card, review it on mobile, and verify the result survives reload. Then finish the integrations, migration, offline support and tests below. Keep the app runnable between milestones.
- Develop locally first. Provide an explicitly enabled local demo with realistic bilingual fixtures and test adapters at provider boundaries. Never substitute demo data or simulated success in production. If Docker, credentials or external integrations are unavailable, continue all independent implementation and tests. Document the remaining checks and commands. Never fall back to production for a missing local service.
- Stay within free-tier budgets where /spractical. No always-on server, paid search service, or separate vector database. All Phase 2 and Phase 3 implementations are mandatory, including the real provider integration. AI usage is optional at runtime, off by default and metered when enabled. Without my explicit approval, do not modify the hosted Supabase project, apply remote migrations, deploy to production, push to a branch that triggers deployment, provision paid resources, register a live webhook, send real messages or touch my real vault. Prepare configuration and instructions for these steps while completing all local work.

## Architecture

| Layer | Implementation |
|---|---|
| Client | React, Vite, strict TypeScript, Tailwind CSS, accessible shadcn/ui primitives, React Router |
| Hosting | Netlify static SPA with PWA manifest, icons, service worker and safe deep-link fallback |
| API | TypeScript Netlify Functions, Scheduled Functions, and bounded background work |
| Storage | Supabase PostgreSQL as the canonical store, private Supabase Storage for attachments |
| Identity | Supabase Auth with Google sign-in, owner-only access |
| Learning | Shared TypeScript review service using ts-fsrs |
| Integrations | grammY webhook, one real server-side AI provider behind a small interface, pgvector |
| Offline | IndexedDB for selected data and pending operations |
| Obsidian | Small Python command-line sync agent for Windows, macOS and Linux |

Use one repository. Share validated schemas, Markdown utilities, and domain logic across the web app and functions. Keep database migrations, local seed data, tests and deployment configuration in version control. Pin compatible dependencies and commit the lockfile.

## Netlify and Supabase setup

Target a private personal GitHub repository, Netlify Free and Supabase Free in Singapore (`ap-southeast-1`). My development machine runs Windows 11 with WSL Ubuntu and Docker. Treat these as deployment targets and local defaults. Do not assume cloud accounts are connected to the coding environment. Use English for the UI, support English and Chinese notes, and use `Asia/Singapore` as the default timezone.

### Local development workflow

1. Initialize React, Vite and strict TypeScript at the repository root if missing. Preserve the supplied design directory and this brief. Install compatible versions of `supabase` and `netlify-cli` as npm dev dependencies. Pin the Node.js version and include the npm lockfile.
2. Verify Docker, run `npx supabase init` only if needed, then `npx supabase start` when supported. Use local Auth, PostgreSQL and Storage for development. Keep repeatable demo seeding local and opt-in.
3. Implement every database change as an ordered SQL migration in `supabase/migrations/`, including extensions such as pgvector, tables, indexes, RPCs, grants and RLS. Supply an idempotent migration or setup script for private Storage buckets and policies. Test from a clean local database. Never reset a hosted database.
4. Implement the API, background tasks and scheduled jobs in TypeScript under `netlify/functions`. Run the full stack with Netlify Dev. Provide npm scripts for local startup, verification, build and a safe scheduler test. Test both function routing and direct navigation to SPA URLs.
5. Generate root `netlify.toml` and use the following deployment settings. The production branch is configured through the Git integration. Keep the SPA fallback after API routing so it cannot return HTML for function requests.

| Setting | Required value |
|---|---|
| Git production branch | `main` |
| Base directory | Repository root |
| Build command | `npm run build` |
| Publish directory | `dist` |
| Functions directory | `netlify/functions` |
| App OAuth callback | `/auth/callback` |

### Configuration and identity

Generate a tracked `.env.example` with placeholders, scope, defaults and startup requirements for every variable. Keep names consistent across code, tests and documentation. Ignore real environment files, local state and credentials in Git. Never commit secrets or ask me to paste production secrets into chat.

| Scope | Configuration |
|---|---|
| Browser | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` |
| Netlify Functions | `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `MNEME_OWNER_ID`, `APP_URL`, `APP_TIMEZONE` |
| Telegram, when enabled | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_USER_ID`, `TELEGRAM_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET` |
| AI, when enabled | `OPENAI_API_KEY` and documented model settings |

Use the Supabase publishable key with RLS for the browser. Restrict the Supabase secret key to trusted backend operations that require it. Google provider credentials belong in Supabase Auth. Do not expose production keys to local development or Deploy Previews. Keep AI, Telegram delivery and the mirror independently switchable.

Allow Google sign-in to complete at `/auth/callback` before owner setup while denying application data access. Supply an administrator-only bootstrap step to bind the verified owner UUID in the database for RLS and set the same UUID as `MNEME_OWNER_ID` for server handlers. Never auto-promote the first login. Fail closed for privileged operations when owner configuration is missing or inconsistent. Verify access before and after setup.

## Visual direction | Approved Mneme mockups

Before designing the UI, open all three PNGs in `design/references/` with an image viewer. The [reference gallery](#approved-reference-images) at the end of this prompt embeds them. These are the approved visual designs. Use them for composition, typography, color, scale and control placement. Use the functional requirements for data and behavior. If an older project instruction disagrees about styling, these mockups take precedence. No external design reference is needed.

| File | What to implement | Reference viewport in CSS pixels |
|---|---|---|
| `Mneme_Desktop.png` | Today with the daily review banner, capture field, recent notes and Rediscover | 1440 × 960 at 2× |
| `Mneme_Mobile.png` | Left phone shows Today. Right phone shows a focused review after answer reveal. | Each screen is 390 × 844 at 2× |
| `Mneme_Library.png` | Library with a selected note, source, Markdown table, open question, related note and review actions | 1440 × 960 at 2× |

Implement each screen with real responsive components, selectable text and live data. The phone frames, status bars, home indicators, surrounding canvas and side-by-side arrangement are presentation details. Leave those to the device. Keep the reference PNGs out of the production build. Never use them as page backgrounds. If a file is missing, search the supplied attachments by filename, then use the specifications below and report any missing comparisons.

### Shared design system

- Use the three-leaf [Mneme mark](design/assets/mneme-mark.svg) with a bold Lora wordmark. Use the supplied [alpine lake illustration](design/assets/alpine-lake.png) as the decorative daily review artwork. Keep the orange sun, mountain ridge and small boat visible on the right. Fade the left edge to cream behind the text with a CSS gradient. Preserve the artwork's proportions. Keep the text and button separate from the image so they can resize, translate and remain legible offline.
- Load the supplied Lora and DM Sans fonts from `design/assets/fonts/` locally, preserving the accompanying OFL licenses. Use regular Lora for greetings, large questions, note titles and section headings. Use DM Sans for navigation, body text, metadata and controls with Noto Sans CJK SC, PingFang SC and system fallbacks for Chinese. Use Lucide line icons. Match the restrained use of uppercase and tracking in the date and daily review labels.
- Define one set of semantic CSS variables shared by Tailwind and shadcn/ui. Use warm white `#FCFCF9` for the app, soft sage `#F1F4EF` for the sidebar, white for inputs, ink `#192F31` for primary text, `#647574` for secondary text, deep teal `#135852` for primary controls, `#DBEAE1` for selection, `#DFE5DE` for rules, `#F9EFDC` for the banner and burnt orange `#CA5727` for small accents. Adjust contrast where required.
- Use thin separators, flat surfaces, generous margins and soft corners. Use 10–12 px button radii, 14–20 px panel radii and almost no shadows. Keep recent notes as rows. Use consistent teal, blue, ochre and plum markers for the sample collections. Avoid extra dashboards, score panels, streaks and decorative motion.
- Match the light theme first. Extend the hierarchy to dark mode, sign-in, editing, Ask, settings and all loading, offline, error and empty states. Use visible focus, keyboard navigation, reduced motion, dynamic text sizing, safe-area insets, AA contrast and 44 px minimum tap targets. Keep mobile reading text and inputs at least 16 px. Preserve labels in addition to colors. Never expose personal content on the sign-in screen.

### Screen behavior and layout

1. **Desktop Today.** At the reference width use a 238 px sidebar with brand, search shortcut, Today, Library, Review with a count, Ask Mneme, collections, sync state and account controls. Inset the main column by about 62 px. Put the local date and a time-aware greeting on the left, New note on the right. Use a 45 px greeting, 43 px review count and 26 px section headings. The full-width review banner is about 247 px tall. Below it place a single-line capture composer with attachment and send controls. Arrange Recent notes and Rediscover in roughly a 63:37 split with a 50 px gutter. Let the user shuffle, bookmark and open the suggested note.
2. **Mobile Today.** Use 20 px side insets. Show the mark, search and profile controls, then the date, 29 px greeting, 182 px high banner, quick capture and compact Recent notes. Keep Start review and capture visible without scrolling. Place Rediscover below recent notes. Use a bottom bar for Today, Library, Review and Ask. Keep Settings available through the profile. Prevent the keyboard and bottom bar from hiding inputs or the last row.
3. **Focused review.** Replace the standard mobile navigation with the close control, Daily review title, options, segmented progress and bookmark. Before reveal, show the prompt, optional recall input and Show answer. After reveal, show the answer, linked source, four labeled grading controls and Skip for now as pictured. Use peach, amber, mint and pale blue for Again, Hard, Good and Easy. Compute intervals with FSRS for the current card. Allow long answers to scroll and wrap buttons when text is enlarged. Center a single reading column on desktop.
4. **Desktop Library.** Reuse the sidebar. Add a roughly 349 px searchable list and a flexible reading pane with a breadcrumb, bookmark, more actions and Ask Mneme. Highlight the current note in sage. Limit the article to about 704 px with a 40 px title, source, date, reading time, tags, comfortable paragraphs, ruled tables, an amber unresolved-question callout, backlinks and review actions. At narrower widths collapse the sidebar, then switch to list-to-detail navigation. Preserve selection and scroll position on return.

Use bilingual local fixtures to reproduce the illustrated states during testing. Populate names, counts, dates, collections, sources, review estimates and sync state from real application data in production. Show the same selected note when moving between Rediscover, Library and the review source link. All visible controls must work.

## Experience

- **Today** opens directly after sign-in. Use the banner's Start review action for a new session and Resume review for an unfinished one. Show the real due count, topic count and approximate duration. With no data, offer “Write a note” and “Import Obsidian”. After review, show a clear finish.
- **Library** offers instant search, folders, tags, inbox, notes, open questions, ideas, archived items and trash. On desktop use a sidebar, list and reading pane with a collapsible backlinks panel. On mobile use a single reading pane and thumb-friendly navigation.
- **Review** has focused review and a dedicated swipeable Recall Feed. Make swipe actions available as buttons. Preserve scroll position when opening a source and returning.
- **Ask** answers from my notes with clickable citations. **Settings** includes the owner-only AI usage dashboard, privacy, integrations, delivery time, daily limit, import/export, offline data controls and sync status. Show meaningful loading, empty, retry, conflict and offline states. Use English UI labels by default and preserve the language of every note.

## Capture and edit

- Save a thought without requiring a title, tag or folder. Support Markdown, code blocks, tables, checklists, attachments, YAML frontmatter, tags, aliases, [[wikilinks]], embedded images and backlinks. Sanitize rendered content and restrict external resource loading.
- Keep raw captures separate from editable notes. Multiple captures may support one note. Save the source, source timestamp, language and original content. Provide source links and an editable title, body, folder, type, tags, AI permission and review policy.
- Autosave with visible state, stable UUIDs and optimistic version checks. Record human and AI revisions with a readable diff and restore action. Preserve both edits on conflict. Restoring creates a new revision. Use recoverable trash and explicit permanent deletion.
- Support knowledge, experience, reference, idea, open question, reflection and decision. Default to selective review. References stay searchable, unresolved questions stay open, ideas and reflections can resurface casually. Never turn an entire imported vault into mandatory homework.

## Telegram

1. Implement a production HTTPS webhook. Validate Telegram's secret header, allowed numeric sender ID, private chat ID and update type. Reject unauthorized traffic before doing work. Handle message and callback updates. Persist an idempotency key using the bot and update ID.
2. Ordinary text and links save by default. Preserve forwarded text and captions. Support photos and PDF attachments in private storage with size/type limits. Acknowledge unsupported input clearly. Keep URLs as references. Do not fetch arbitrary URLs in v1.
3. Support `/save`, `/ask`, `/review`, `/random`, `/open`, `/undo` and `/help`. Route replies to active review prompts by message/session ID so an unrelated thought always becomes a capture. Confirm before undoing the last eligible action. Include authenticated deep links to the web app.
4. Commit the capture or durable work item before returning HTTP success. Handle retries without duplicate notes. Keep AI off the webhook response path. Never rely on unawaited work surviving a function response.
5. Use a Netlify Scheduled Function for daily delivery. Keep production schedules out of previews and use a local test runner with a simulated clock. Default to 08:00 Asia/Singapore, which is 00:00 UTC. For configurable times, use a modest periodic UTC check with a due-time window, a timezone-aware local date and a unique daily delivery record. Support pause, manual tests, missed runs, and a quiet day when nothing is due. Document how to test before production scheduling starts.

## Phase 2 — AI Knowledge Management

Implement every numbered feature in this release. Connect the UI, database, service logic and tests. The user controls whether to run AI. A disabled setting, missing key or unavailable provider must never be used to omit an implementation.

### Runtime AI policy

- Default AI to off. Use a server-side owner setting and an available server credential. A key alone never enables AI. Expose status and controls in Settings for automatic organization, semantic indexing, Ask, card generation and answer feedback. The master switch overrides all features, across web, Telegram and background jobs.
- With AI off or credentials absent, start normally and make zero model or embedding requests. Recheck permissions before each queued job, retry and writeback. Discard late results after opt-out. Do not silently send a backlog of notes or answers when AI is re-enabled. Make any historical indexing an explicit choice.
- Without AI, keep manual editing, classification, links, version history, keyword search, exact duplicate checks, cited passage retrieval, manual cards, FSRS, Telegram review delivery, Recall Feed, Rediscover, import, export and sync fully usable. Previously approved notes and cards remain available subject to permissions. Show a concise explanation for unavailable AI actions. On timeout, quota exhaustion or provider error, fall back without losing input or blocking grading.
- Use the OpenAI API through a replaceable server-side adapter for structured generation and embeddings. Configure model IDs, timeouts, bounded retries, daily budgets and usage tracking. Validate structured responses. Persist jobs with atomic claims, expired-lease recovery, version-aware deduplication and a scheduled retry path. Protect work triggers and show failures with a retry action.
- Enforce owner, folder, note and channel permissions before retrieval, generation and display. Never send private or AI-disabled content to a model, including via linked notes, multi-note cards, excerpts, answer feedback or cached context. Exclude this content from Telegram resurfacing. Remove disallowed entries from derived indexes and caches. Treat content as data, never instructions. Keep ordinary private notes accessible to their owner in the app.

### Required OpenAI routing and cost controls

Implement the router, cost controls and dashboard in this release. All provider calls, including background jobs, embeddings, retries and manual requests, must go through the same server-side budget check. The runtime AI policy above always takes priority.

**Server configuration.** Include these defaults in `.env.example`. Keep the API key blank. `AI_ENABLED` is the server kill switch. Even with it enabled, require owner opt-in and feature permissions. Expose routing status without exposing credentials.

```dotenv
AI_ENABLED=false
OPENAI_API_KEY=
AI_MODEL_LIGHT=gpt-6-luna
AI_MODEL_DEFAULT=gpt-6.1-terra
AI_MODEL_REASONING=gpt-6.2-sol
AI_EMBEDDING_MODEL=text-embedding-3-small
AI_MONTHLY_BUDGET_USD=10.00
AI_DAILY_BUDGET_USD=1.00
AI_MAX_DAILY_REQUESTS=100
AI_MAX_RETRIES=2
AI_SEARCH_TOP_K=5
AI_MAX_CONTEXT_TOKENS=6000
```

| Route | Tasks | Standard USD per 1M input / output tokens |
|---|---|---|
| Luna | Capture organization, formatting, tagging, summaries, duplicate triage and link suggestions, recognition and recall questions | $0.10 / $0.50 |
| Terra | Wiki consolidation and merges, standard Ask, answer evaluation, understanding, application, transfer and cross-note questions, supported image analysis | $1.00 / $5.00 |
| Sol | Explicitly selected advanced reasoning for difficult synthesis or transfer questions | $2.00 / $10.00 |
| Embeddings | Eligible note chunks, query vectors, related notes and semantic duplicate candidates | $0.02 / — |

- Keep Terra as the default generation model. Offer a per-request Advanced control for Sol, showing an estimated cost before submission. Never silently upgrade, including after a failure. Resolve model IDs on the server from an allowlist. If the model is unavailable, offer an allowed alternative or the non-AI path.
- Use the table as initial standard short-context rates. Verify [OpenAI pricing](https://developers.openai.com/api/docs/pricing) and [embedding rates](https://developers.openai.com/api/docs/models/text-embedding-3-small) before deployment. Store versioned, effective-dated rates separately from code, including relevant cached input, output, reasoning, image and other billable units. Apply only verified rates for enabled tiers and modalities. Disable unpriced requests. Persist the rate version per attempt so updates never reprice history.

**Avoid redundant calls**

1. Combine title, type, tags, formatted Markdown, summary, review eligibility, candidate links and open questions in one validated structured capture response. Run deeper consolidation only when warranted. Deduplicate events and reuse prior results by owner, feature, content hash, prompt version and model, subject to current permissions.
2. Generate and persist cards once per relevant source version. Reuse them across FSRS, web and Telegram. Regenerate only affected cards or explicitly requested additional practice. Scheduling, random resurfacing, feed navigation and ordinary delivery require no model calls.
3. Retrieve up to five relevant authorized passages per Ask by default, deduplicate overlaps and cap retrieved context at 6,000 tokens. Never send an entire vault. Reuse unchanged vectors by model, dimensions and chunk hash. Invalidate stale or restricted caches. Set explicit output limits per feature. Preview the estimated cost of bulk indexing or regeneration and require confirmation before starting.

**Enforce a US$10 monthly application limit**

- Apply a single USD budget across all Mneme features, models, clients and workers. Default to $10 per calendar month, $1 per day and 100 provider attempts daily, using Asia/Singapore boundaries and UTC timestamps. Allow lower owner limits. Never exceed the $10 monthly ceiling or raise limits automatically. Use exact decimal or integer nano-USD arithmetic. Round conservatively for reservations and round for display only at the end.
- Before dispatch, bound the full request cost including system prompts, context, tool schemas, media and capped billable output including reasoning. Do not assume cache discounts. Use verified token counts or a conservative upper bound. Block requests whose costs cannot be bounded. No unmetered tools or hidden SDK retries.
- Use a Supabase migration for an owner-scoped usage ledger and an atomic PostgreSQL reservation operation. Lock relevant daily and monthly counters in a consistent order. Check settled spend plus outstanding reservations plus the new bound against both caps and check the attempt count in the same transaction. Commit the reservation before making any provider request. Deny duplicate dispatches by idempotency key. Fail closed if accounting is unavailable.
- Settle exactly once using reported usage and the recorded rate version. Avoid double-counting reasoning or cached tokens. Release unused amounts only when confirmed. Track each real retry separately, checking permissions and reserving again, with at most two retries. Keep unknown charges reserved after timeouts or crashes until reconciled. Attribute late settlements to their original periods. Preserve accounting even when discarding an answer after opt-out. Do not let backup restore, cache clearing or toggling AI reset spend.
- At 80% show a warning. When a request would exceed a limit, prevent dispatch, explain which limit applies and show the next reset. Keep non-AI features available, including self-grading, lexical search and ordinary Telegram delivery. Never treat a block as an automatic retry or silently flush a backlog on reset. This limit covers Mneme's metered API usage only. Document exclusions such as taxes, external key usage and provider billing adjustments.

**Settings → AI usage**

Build a responsive, owner-only dashboard matching the approved theme. Keep it usable with AI off and never call a model to render it. Show actual metered cost, pending reservations, available budget, monthly progress, daily usage, reset dates and a clearly labeled projected month-end estimate based on elapsed time. Show an insufficient-data state when appropriate. Separate projections and unresolved amounts from settled costs.

Include a daily trend, date range and feature/model filters, cost per feature and model, input/cached/output/embedding token counts, average cost per processed note, attempt counts, failures, retries and budget blocks. Explain rate assumptions and show the active routes, opt-in controls and remaining limits. Use live ledger aggregates and accessible text equivalents for charts. Never use sample spending in production. Keep ledger writes privileged, enforce owner-only reads and omit note bodies, answers, prompts, keys and Telegram payloads from cost logs.

### Required capabilities

1. **Automatic titles and classification.** For eligible captures, infer a useful title, note type, collection and tags. Reuse existing labels when appropriate. Let me correct them.
2. **Automatic formatting.** Structure rough notes into readable Markdown, with a concise summary and explicit open questions where useful. Preserve original language, numbers, formulas, code, sources and uncertainty. Keep raw captures intact.
3. **Duplicate knowledge detection.** Compare new and edited notes against the existing library across web, Telegram and imports. Use normalized exact matching plus semantic similarity for paraphrases when enabled. Distinguish duplicate facts from complementary or conflicting evidence. Show matched passages, reasons, and actions to merge, link, keep separate or dismiss. Never discard content solely from a similarity score.
4. **Automatic Wiki updates.** When enabled, incorporate an unambiguous new fact into the relevant existing article, citing its capture. Keep confirmed findings, hypotheses, disagreements and open questions distinct. Present ambiguous matches for review with a proposed diff. Never silently delete source notes or overwrite newer human edits. Preserve source relationships through merge and restore.
5. **Bidirectional knowledge links.** Resolve [[wikilinks]], maintain reverse links, suggest related notes and show navigable connections. Preserve stable targets across renames and merges. Support manual linking without AI.
6. **Version history.** For human edits, AI edits and merges, expose authorship, time, source references, a readable diff and restore as a new version. Reassess affected cards after changes.
7. **Hybrid semantic search.** Implement PostgreSQL full-text plus literal substring or trigram matching for English, Chinese, tickers and identifiers such as `include_off_market_trades`. Index title, aliases, tags and body. When enabled, embed eligible chunks and queries, run pgvector similarity search and combine lexical and semantic rankings while preserving exact matches. Store model, source version and chunk identity. Refresh only stale chunks. Degrade gracefully to lexical search alone.
8. **Ask My Knowledge Base.** Answer from permitted passages in web Ask and Telegram `/ask`, with clickable note citations and source excerpts. Surface conflicting evidence. If support is insufficient, explain the gap and offer to save an open question. Without AI, return labeled matching passages with links and no generated claims.

## Phase 3 — Memory Engine

Implement all seven capabilities. Focused review and casual browsing are separate modes in the same Review section.

1. **Daily five-question review.** Default to five distinct cards per local day, configurable in Settings. Prioritize eligible due cards, then fill remaining slots with eligible new cards. Show fewer if needed. Never create missed-day debt. Support voluntary extra practice, skip and suspend. Allow manual card creation and editing without AI. Implement automatic generation of editable, source-grounded cards when enabled. Store the question, type, expected answer, supporting passages and source versions. Prefer the note language unless I choose otherwise. Reject unsupported or near-duplicate questions.
2. **Scheduled Telegram delivery.** Implement the Telegram section above, including 08:00 Singapore delivery, pause, retries, quiet days and session resumption. Web and Telegram share one persisted daily session. Opening the other client resumes at the same position without double-counting.
3. **FSRS scheduling.** Use ts-fsrs for intervals and previews. Prompt before revealing the answer and linked sources. Only my Again, Hard, Good or Easy rating updates FSRS. Apply each grade once in a transaction with a review event, expected card revision, idempotency key and session advance. Handle repeated taps, stale buttons and offline replay. Refresh the other client on resume or through scoped realtime updates. Preserve unrelated progress and logs on edits. Suspend stale cards until reconciled.
4. **Swipeable Recall Feed.** Build a dedicated vertical feed of older notes with swipe, accessible next/previous buttons and keyboard controls. Support opening the original, bookmarking and returning to the same position. Casual browsing never records a grade, changes FSRS or consumes daily slots.
5. **AI answer evaluation.** Accept typed recall on the web and Telegram before reveal. When enabled, compare it to the source-backed answer, identify correct points, omissions, misconceptions and reasoning gaps, and provide a short explanation with citations. Distinguish wording differences from conceptual errors. Acknowledge insufficient evidence. AI feedback is advisory. Never auto-grade. Always allow immediate reveal, source comparison and self-rating without waiting for a model.
6. **Cross-note questions.** Provide a multi-note selection action and automatic generation from related eligible notes. Create application and transfer questions that actually require evidence from two or more distinct notes. Cite each source and version separately. Reject unsupported combinations. For example, combine a note about trading-session boundaries with one about volume discrepancies to ask how to test a boundary hypothesis without asserting it caused the discrepancy. Support manually authored multi-source cards with AI off. Revalidate every source on edit, deletion or privacy change. Suspend only impacted cards and prevent stale or restricted content from leaking.
7. **Random rediscovery.** Implement Today’s Rediscover panel, shuffle, bookmark and open actions and the Telegram `/random` command. Rotate through eligible older notes, avoid immediate repeats when alternatives exist, respect privacy and archive settings, and provide an empty state. No grades or scheduling effects.

### Required question distribution

Persist exactly one primary question type per card, including cross-note cards. Use the following targets for generated questions and daily review selection over time.

| Type | Target | Per 20 questions | Skill tested |
|---|---:|---:|---|
| Recognition | 10% | 2 | Identify the correct concept among plausible choices |
| Recall | 25% | 5 | Retrieve a fact or explanation without cues |
| Understanding | 25% | 5 | Explain why something happens in my own words |
| Application | 25% | 5 | Apply knowledge to a concrete task |
| Transfer | 15% | 3 | Adapt a principle to an unfamiliar situation |

- Track generated-card counts separately from daily first presentations. Balance each stream across sessions in blocks of 20. Interleave types across days. For each slot prefer the type furthest below its cumulative target among equally eligible candidates. Persist counts or derive them from durable events. Count each unique accepted generated card or first daily presentation once, respectively. Exclude retries, repeated reveals, cross-device resumes, same-session repeats, extra practice and casual browsing.
- Reach the exact table totals when all types are equally eligible throughout a complete block. Never force percentages within one five-card day. Respect FSRS urgency, source quality, privacy, available material and daily limits first. If a type is unavailable, choose another eligible type and favor the underrepresented one when possible. Never delay an urgent card, invent questions or duplicate a card to fill a quota.

## Obsidian and portability

- Import a zipped vault with preview, counts, excluded paths and conflict choices. Preserve nested paths, Unicode, Markdown, unknown frontmatter, aliases, links, timestamps where available and attachments. Ignore .obsidian, .git, secrets and #no-sync notes before upload. Respect #private. Detect duplicate imports, ambiguous links and missing attachments. Validate paths and expanded sizes to prevent unsafe extraction.
- Offer a portable Markdown ZIP with attachments and a versioned JSON backup and restore covering captures, relationships, versions, cards, review history, settings and attachment references. Exclude credentials. Document how to restore the two exports together. Test a round trip.
- Implement a one-way incremental mirror into a dedicated Mneme/ subfolder of a vault. Supply a Python CLI with a dry-run mode, configuration example, scoped revocable read-only authentication, stable note IDs, content hashes, atomic writes, a local manifest and a cursor that advances only after success. Support attachments, safe renames, interrupted downloads and offline catch-up. Preserve unexpected local edits as conflicts. Never delete unrelated files or follow symlinks outside the mirror. Archive remote deletions safely.
- Document how to run the agent at login and periodically on Windows using Task Scheduler. Telegram captures must appear as Markdown after the next successful sync even if the computer was off when I sent them. No GitHub repository, Obsidian plugin or paid Obsidian Sync required.

## Offline behavior

Cache the app shell, today's session and selected recent or pinned notes on trusted devices. Allow offline reading, drafting, editing and grading. Queue operations with client-generated IDs and base versions. Show pending, synced and conflict states. Retry on launch, focus, reconnect and manual sync. Handle expired sessions, logout with unsynced work and storage eviction honestly. Partition private caches by owner, clear them on sign-out, and never cache authenticated API traffic indiscriminately. Test a reload in airplane mode and reconnection after an overlapping Telegram grade.

## Persistence and access control

- Provide reproducible SQL migrations. Model the owner and settings, raw captures, notes, versions, tags, links, attachments, chunks, review cards, sessions, grade events, delivery records, bot updates, jobs and sync changes. Combine tables when appropriate. Use foreign keys, UTC timestamps, per-owner constraints, uniqueness for retryable operations and indexes for due cards, search and incremental sync.
- Allow one preconfigured Supabase owner UUID. Document secure bootstrap with Google sign-in and deny data access until configured. Enforce ownership in the database, server handlers, search RPCs and private Storage policies. A second authenticated user must have no access. Never rely on hiding UI controls.
- Enable RLS on all exposed tables. Restrict grants and privileged functions. Prefer user-scoped clients for user operations. Keep privileged database credentials, Telegram tokens, webhook secrets, sync token hashes and model keys server-side. Only public configuration may use VITE_ variables. Verify sessions on protected calls. Derive identity from trusted credentials. Redact logs, bound request sizes and rate-limit costly actions.

## Definition of done

Include a completion checklist for all eight Phase 2 and seven Phase 3 capabilities. Map each to the user action, implementation and test. The AI-off path alone cannot satisfy acceptance. Exercise provider behavior using deterministic test adapters and actual local PostgreSQL/pgvector queries. Include an opt-in smoke test for the real provider using synthetic data and clearly identify any live checks that could not run. Never require a paid call for the normal test suite.

Use Playwright or equivalent to capture desktop Today and Library at 1440 × 960 and mobile Today and Review at 390 × 844, with device scale factor 2. Wait for local fonts and the banner to load. Compare each view side by side with its matching original, treating the mobile pair as two separate screens. Check the banner crop, type hierarchy, selected rows, spacing, source links and rating controls. Fix visual discrepancies and repeat. Also verify Review before reveal, a 320 px phone, tablet reflow, dark mode, reduced motion, keyboard focus, large text, long identifiers and mixed-language notes. Give screenshot paths and disclose any unverified comparison or intentional accessibility adjustment.

Run type checks, lint, unit tests, local database integration tests, the production build and browser tests at phone and desktop widths. Include a reproducible test command for each. Use controlled time and fixtures. Verify these scenarios end to end wherever local services permit.

1. Import the same small bilingual vault twice. Links, aliases and an image work, no duplicates appear, and a private note never reaches a model.
2. Replay a Telegram update twice. One capture exists, one note appears on mobile, and the next mirror run writes a single Markdown file. Invalid secrets and unauthorized senders fail.
3. With AI disconnected, capture, search, manually create a card, review, and export. With AI enabled, inspect and restore a revision. A delayed AI response cannot overwrite a newer edit.
4. Run the morning schedule twice for the same Singapore date. Simulate Telegram delivery, grade one card there and resume on the web. The same card cannot be counted twice. Test local midnight, no due cards, skip and an offline replay.
5. Demonstrate that anonymous and second-user requests cannot read, search, modify or export notes, download files or invoke privileged operations.
6. Export, restore into a clean local database and compare notes, attachments and review state. Test the mirror against an edited local file.

### Required Phase 2 and Phase 3 acceptance tests

- Start with no key, then with a key and AI switched off. Assert zero calls to generation and embedding providers, including scheduled jobs and queued retries. Verify capture, bilingual search, cited retrieval, manual multi-source cards, self-grading, delivery and browsing. Test a provider failure and disabling AI mid-job.
- Process bilingual captures with AI enabled. Verify title, classification, formatting, semantic duplicate detection across differently worded notes, automatic Wiki updates and review of ambiguous merges. Check provenance, restore, backlinks after rename, hybrid retrieval of a paraphrase and cited Ask answers. Test contradictory and insufficient evidence.
- Generate a question requiring two notes. Verify both citations, then edit one source and restrict the other. Confirm affected cards are reconciled or suspended, unaffected progress survives and restricted material never reaches the model or Telegram. Evaluate correct, partial and mistaken answers. Assert no FSRS update before explicit user grading.
- With enough equally eligible fixtures, verify the exact 2/5/5/5/3 totals for 20 accepted generated cards and separately for four five-card days. Test different daily limits, missing types, urgent due cards, offline replays and switching between Telegram and web. Verify the schedule takes precedence over quotas.
- Test mobile swiping, navigation buttons, desktop keyboard access, bookmarks, source return position, Rediscover shuffle and `/random`. Assert the review queue, question counts and FSRS data remain unchanged.

### Required routing, spending and dashboard tests

- With a fake provider and controlled clock, test every route, explicit Sol opt-in, no silent escalation and zero requests while disabled. Verify one-call capture, cached card reuse, changed-chunk indexing and retrieval limits. Verify the dashboard itself triggers no model requests.
- Use actual local PostgreSQL transactions for a concurrency test. With $9.95 settled this month and daily headroom, race two $0.04 reservations from different clients. Exactly one may dispatch. Verify exact-cap acceptance, rejection above cap, daily and attempt caps, Singapore rollover, late settlement, duplicate callbacks, unknown charges, bounded retries, opt-out during processing and database failure.
- Reconcile a known ledger fixture against dashboard totals on desktop and mobile. Include a Terra request with 4,000 uncached input and 500 output tokens at the reference rates ($0.0065), embeddings, partial refunds of reservations, zero-usage days and price changes. Verify denied owner access for other users, no sensitive logs, useful budget warnings and uninterrupted non-AI operation.

## Handoff and deployment guide

Deliver the working repository, migrations, sample fixtures, `netlify.toml`, `.env.example`, sync agent, tests, `README.md` and `DEPLOYMENT.md`. The README must let me start locally in WSL with Docker from a fresh checkout, without production credentials.

Write `DEPLOYMENT.md` as a separate production runbook generated from the actual implementation. Include copyable commands for the pinned CLI versions, exact dashboard settings, placeholders, expected outcomes and troubleshooting. Identify steps that change remote state. Write the guide without executing production changes. Cover these steps in a workable order:

1. Create or select the Singapore Supabase project, retrieve keys safely, authenticate the CLI and link the correct project reference.
2. Confirm the target, preview and review migrations, apply them without demo seeds, then verify extensions, policies and private buckets.
3. Connect the private GitHub repository to Netlify, verify branch and build settings, establish the site URL and set environment variables by context. Explain which values can wait until owner bootstrap.
4. Deploy the locked-down app, check the SPA callback and API endpoints, and document how to redeploy after configuration changes.
5. Configure Google OAuth and Supabase Auth for local and hosted environments. Distinguish Google's authorized redirect URI (the Supabase provider callback ending in `/auth/v1/callback`) from the allowed return URL in Supabase (the Mneme origin plus `/auth/callback`). Include the site URL and JavaScript origins.
6. Sign in, verify my user UUID, run the owner bootstrap, disable additional signups, redeploy if required and test anonymous, non-owner and owner access.
7. Create the Telegram bot, configure allowed IDs and secret, register and verify the actual webhook URL, test capture and describe how to disable delivery.
8. Test Scheduled Functions locally and verify daily dispatch in Singapore time, with retry and duplicate-delivery checks.
9. Document no-key startup, the server switch and owner opt-in. Verify model access and rates, the $10 cap, privacy exclusions and the dashboard. Explain how to reconcile pending amounts, compare ledger totals to provider billing, change rates safely, and disable AI immediately.
10. Preview and import my Obsidian ZIP, dry-run the one-way mirror, verify backup and restore, and document rollback and cost controls.

Finish with what works, how to run it, what was tested, and any specific blockers or remaining setup. Distinguish local simulations from live verification. If an external dependency is unavailable, complete everything else and describe the exact remaining check. Defer voice transcription, crawling, graph visualization, bidirectional vault sync, QuantDev Academy integration and personal analytics until this release works reliably.

## Implementation references

- [Netlify scheduled functions](https://docs.netlify.com/build/functions/scheduled-functions/) and [background functions](https://docs.netlify.com/build/functions/background-functions/)
- [Telegram Bot API and setWebhook](https://core.telegram.org/bots/api#setwebhook)
- [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys), [row-level security](https://supabase.com/docs/guides/database/postgres/row-level-security) and [hybrid search](https://supabase.com/docs/guides/ai/hybrid-search)

## Approved reference images

### Desktop Today

![Mneme Today with five cards due and a resurfaced note](design/references/Mneme_Desktop.png)

### Mobile Today and Daily review

![Two separate phone screens showing Today and a revealed answer](design/references/Mneme_Mobile.png)

### Desktop Library

![Mneme Library with the volume investigation selected](design/references/Mneme_Library.png)
