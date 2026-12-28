---
name: mneme-query
description: Answer questions from the owner's Mneme notes, reconstruct a decision, find prior observations or compare sources with citations. Use for knowledge retrieval and synthesis from an authorized library or export.
---

# Mneme Query

Read `server/prompts/shared.md` and `server/prompts/query.md` from the Mneme root.

1. Identify the question, dates, entities and relevant language variants. Use an authorized Mneme search or supplied snapshot. If unavailable, say what access or excerpts are missing. Demo notes are fixtures.
2. Restrict retrieval before reading excerpts. For Mneme state use `allowed` in `shared/core.ts`, including source dependencies. Respect private tags, blocked collections and AI permissions. Avoid exposing excluded titles, paths or tags. Never send a whole export to a model.
3. Search exact phrases, aliases, tags and Chinese or English equivalents. Follow relevant permitted links and inspect the original wording. Prefer a small set of distinct passages, including counterexamples. Keep a map of passage numbers to stable note IDs or supplied file locations.
4. Give the answer first with numbered citations. For each cited passage include a short supporting excerpt and a resolvable note link, or the supplied file and heading. Identify differences in timing, context or certainty. State the scope of any partial search. Missing evidence is not evidence of absence.

Keep retrieval read-only. If the owner asks to save a synthesis or open question, use `skills/mneme-ingest/SKILL.md` and retain the source links.
