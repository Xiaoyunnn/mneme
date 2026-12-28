# Working in Mneme

Mneme is a single-owner English and Chinese notebook. The versioned Mneme library is authoritative. Obsidian imports are snapshots and the mirror is a one-way export. Keep raw captures immutable and make changes through version-checked Mneme operations.

## Knowledge work in Codex

For requests about the owner's knowledge, open the matching skill from the project root before processing sources.

- [Mneme Ingest](skills/mneme-ingest/SKILL.md) prepares new sources, categorizes notes and proposes links or updates.
- [Mneme Query](skills/mneme-query/SKILL.md) answers questions and compares evidence across notes.
- [Mneme Lint](skills/mneme-lint/SKILL.md) audits note quality, relationships and review cards. Use `npm run lint` for code.

Follow [shared evidence rules](server/prompts/shared.md) and the task file named by the skill. Use [review guidance](server/prompts/review-cards.md) for card drafting and feedback. Keep common rules in `server/prompts/` so the app and terminal use the same instructions. The skills work without a separate wiki checkout.

Use only the sources and destinations authorized for this task. Keep personal content, backups, credentials and extracted text out of the checkout, logs and fixtures. Respect AI exclusions before selecting evidence. For a proposed change, distinguish a draft, a pending operation and a confirmed save. Never infer a successful import from a preview.

## Development

Preserve unrelated edits. Use synthetic bilingual fixtures, local services and injected provider adapters for tests. Run `npm run lint`, `npm test` and `npm run build` for server changes. Check relevant browser flows for UI changes. See [README](README.md) and [deployment instructions](DEPLOYMENT.md).

Keep AI opt-in, metered and behind owner and note permissions. Use explicit owner authorization for real vault changes, hosted database operations, production deployments or pushes that trigger them, paid calls, live webhooks and real messages. Never use a hosted service as a fallback for a missing local one.
