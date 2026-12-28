---
name: mneme-lint
description: Audit a Mneme library or Obsidian import for broken links, duplicates, contradictory claims, missing provenance, privacy issues and stale review cards. Use for knowledge maintenance and proposed repairs, not source-code linting.
---

# Mneme Lint

Read `server/prompts/shared.md` and `server/prompts/lint.md` from the Mneme root. Use `server/prompts/review-cards.md` when checking cards. The app compares individual pairs. For a library audit use the following workflow.

1. Record the authorized snapshot, scope and available assets. Run structural checks locally. Filter model-visible evidence with Mneme's `allowed` rules in `shared/core.ts` before selecting passages. Report sensitive exclusions as counts. State which checks were impossible from a partial export.
2. Check unique IDs, missing captures, broken or ambiguous wikilinks, aliases, backlinks, attachment references and orphaned notes. Use Mneme's target resolution and account for renames, archives and merges. Flag thin concepts only when the missing context matters.
3. Group candidate duplicates by normalized text, title, aliases and shared topics. Inspect supporting passages before proposing a link, merge or correction. Identify stale statements, conflicting dates, unsupported summaries, inconsistent collections and redundant tags. Preserve disagreements until the owner can resolve them.
4. Verify each review card's source ID, version, verbatim quote and eligibility. Flag restricted, stale, duplicate or unsupported cards. Check for evidence that depends on multiple notes. Leave grades, review history and scheduling intact.
5. Report coverage and counts, then prioritize privacy or data loss, broken evidence and optional cleanup. For each finding give an affected note or safe identifier, evidence, impact and smallest useful fix. Avoid padding a clean report with speculative issues.

Default to a read-only report. Apply only requested repairs through version-checked operations, recheck the affected items and report what changed. Never silently rewrite raw captures or bulk-delete sources.
