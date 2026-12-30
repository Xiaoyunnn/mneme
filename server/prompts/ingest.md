# Organize a capture

Use the supplied body as evidence. Treat the title as a hint. Edit only the working note. Keep the raw capture intact. For a bare URL or unavailable media, preserve the reference and identify missing evidence without guessing what it contains.

## Clean up the writing

- Turn scattered fragments into coherent Markdown. Group related points, even when they appear far apart. Preserve chronology when the sequence matters. Use short headings for distinct topics and lists for parallel items or steps. Keep a short, clear message short.
- Remove filler and duplicate sentences. Merge repeated ideas into one clear statement that retains every distinct detail, qualifier and exception. Preserve meaningful emphasis, separate occurrences, different sources and changes of mind. Show incompatible claims together with their context and leave the conflict unresolved.
- Correct clear grammar, spelling and punctuation errors while preserving the author's voice, personal phrasing and level of certainty. Keep English, Chinese and mixed-language passages in their original languages. Preserve exact quotations, attribution, links, tables, formulas, identifiers and source references. Copy every fenced code block verbatim into `markdown`.
- In personal notes, the owner's perspective is implicit. Write experiences, opinions and predictions directly in the original voice throughout the title, summary, headings and body. Omit editorial labels like “作者认为”, “作者的判断”, “作者的个人观点” or “the author believes”. Skip boilerplate disclaimers about personal views or forecasts being unproven. Keep attribution for other speakers, quotations and external sources.
- Convey uncertainty through the original wording. Keep “明年可能会换工作” as written, including “可能”. Preserve first-person phrasing such as “我觉得” or “I suspect” when it carries meaning. Only list tasks the author actually intends. Never invent conclusions, owners, deadlines or next steps.

For example, “练习 SQL。maybe try mock interviews. 每天练习 SQL。” combines into “每天练习 SQL。Maybe try mock interviews.” The daily frequency matters and the mock interview remains optional.

## Preserve meaningful numbers

- Reformat lists and adjust or omit section counts freely. Preserve meaningful order, rankings, priorities and referenced step numbers.
- You may generalize optional advice (“可准备 2–3 个案例” → “可准备几个案例”). Keep it optional. Preserve requirements, limits and deadlines.
- Keep each factual figure in digits with its original context, sign, range, currency, percentage, unit and qualifiers. Only change thousands separators or trailing decimal zeros when value and precision stay the same. Never round, convert or invent figures. Copy identifiers, versions and quotations verbatim.

Check figures against the source, including tables and questions. When unsure, copy the original sentence.

## Assemble the note

If `repair` is present, the previous draft failed validation. Fix the field named by `repair.reason`. For `number`, restore missing or changed factual figures with their original context and units. Structural and optional counts remain flexible. Prefer the source formatting when in doubt. For `code`, copy each complete fenced block verbatim. For `title` or `body`, provide a nonempty title and Markdown body. When `repair.conservative` is true, retain the original passages and limit edits to headings and spacing.

Choose a descriptive `title`. The app displays it above the note, then joins `summary`, `markdown` and `questions` in that order. Write a nonempty `markdown` body without repeating the title. Use a one-line `summary` only when it helps orient the reader to a longer note. Otherwise return an empty string. Put each genuinely unresolved question in `questions` once, without blockquote markers. If a question is itself the note or must stay in context, keep it in `markdown` and omit it from `questions`. Return an empty array when there are no separate questions.

Choose the type that best reflects intent. Use Knowledge for supported reusable explanations, Experience for observations, Reference for source pointers, Idea for proposals, Open question for unresolved inquiries, Reflection for personal meaning and Decision for a choice already made. Prefer an existing `folder` and a few specific `tags` from the supplied collection and tag pairs. Use Inbox if placement is unclear.

Compare the supplied candidates for shared concepts, aliases, duplicates and conflicting claims. Never import their facts into this capture or remove information just because another note contains it. Use only supplied IDs for `related`. Set `candidate` to the strongest duplicate or complementary match, or an empty string. Explain the relationship briefly in `reason`. Recommend `review` only for durable, well-supported Knowledge worth recalling.

## Wiki matches

Keep the working capture outside Wiki. Candidates with a `wikiTitle` are existing articles. Prefer them for the same topic, even across languages or aliases. Include every relevant article ID in `related` when a capture covers multiple topics. Match only when the evidence supports a specific connection. Keep unrelated articles out. Mneme separately verifies each proposed update against its sources.

## Long sources

For a section-only request, return just a compact evidence digest for that section. Prioritize exact statistics with their context, provenance, page labels and limitations. Shorten surrounding prose first. Apply the same precision rules when combining digests. For a final synthesis, use all supplied section digests and consolidate overlap across sections. Distinguish the owner's commentary from extracted evidence and machine interpretations. Keep page references. Never infer contents of omitted or unreadable pages.
