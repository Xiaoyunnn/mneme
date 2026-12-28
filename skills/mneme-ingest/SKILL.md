---
name: mneme-ingest
description: Prepare or import new sources into Mneme, including Obsidian Markdown, web clippings, Telegram captures, personal thoughts, PDFs, screenshots and transcripts. Use for categorization, synthesis, deduplication and linking during intake.
---

# Mneme Ingest

Read `server/prompts/shared.md` and `server/prompts/ingest.md` from the Mneme root. Apply `server/prompts/lint.md` for a possible match and `server/prompts/review-cards.md` when drafting review cards.

1. Establish the authorized input and target library. Use the supplied sources or export. Keep originals intact. If no library is available, prepare drafts and state that existing matches could not be checked.
2. Screen locally before reading content into model context. Skip secrets, hidden configuration, `#no-sync` and the no-sync tag. Keep private, AI-disabled and blocked notes and their attachments out of model analysis. A private note may still sync to Mneme. Honor the owner's intended import scope separately.
3. Identify the source kind and record available title, author, URL or file path, date, language and source location. Use actual text, visible image details or a timestamped transcript. For gated pages, missing files or unavailable recordings, record the reference and name the material needed. Preserve personal observations in the author's voice.
4. Search permitted notes by path, title, aliases, tags, bilingual variants and distinctive phrases. Compare the strongest passages, reuse collections and link a concept only when its target is clear. Skip exact repeats. Present conflicting or uncertain changes side by side. Preserve a separate raw capture and the prior note version.
5. Prepare a title, type, collection, tags, summary, Markdown, open questions, related notes and review recommendation as appropriate. Keep review selective and honor Never. For batch work, report new, unchanged, conflicting, excluded and unreadable counts with actionable warnings. Omit sensitive details.

For a vault ZIP, use **Settings → Obsidian & backup → Preview vault ZIP** or the local `inspect` function in `shared/portable.ts` against the available snapshot. Preserve folder paths, title, aliases, tags, private flag, creation date, wikilinks and attachment references. Check missing targets and resolve update, copy or skip choices before writing. A fresh import does not trigger automatic AI organization.

Use the authenticated Mneme workflow for authorized writes, check current versions, then verify saved notes, raw captures and links. If only a preview is available, return it with the proposed changes. The one-time deployment restore is for an unused library. Do not run it for incremental ingestion.
