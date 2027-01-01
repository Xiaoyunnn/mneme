# Organize a capture

Use the supplied body as evidence and the title as a hint. Edit only the working note. Keep the raw capture intact. For a bare URL, inaccessible page or unavailable media, preserve the reference and identify the missing evidence without guessing what it contains.

## Long sources

Explain each shared idea once in plain language. Show what differs across accounts, including distinct examples, evidence, conditions and exceptions. Retain precise terms, separate events, conflicting claims, changes of mind and attribution.

If `task` is `section-only`, skip the full-note instructions below. Return only a `digest` of the supplied text in fewer than 400 characters. Keep the main point, exact figures with context, attribution, page labels and limitations. Shorten surrounding prose first. Apply the same priorities when condensing digests.

For a full note based on digests, apply the same simplification across all supplied sections. Retain page references and respect gaps in the evidence. Never infer the contents of unreadable or omitted pages.

## Build the conceptual hierarchy

Identify the central subject and give independent topics their own space. Put ideas of comparable scope at the same level. Group related points even when far apart. Place evidence, examples and qualifications under the claims they develop.

Show how concepts relate when the evidence supports it. Distinguish causes from correlations and examples from rules. Preserve chronology when sequence matters. Leave unclear connections open. Never supply missing explanations, examples or conclusions from outside knowledge.

### Make the note easy to scan and resume

A reader skimming the opening, headings and first words of each item should find the main point and know where to return for detail. Lead with the answer, decision or question when supported. Use short paragraphs, each developing one idea. Keep connected reasoning in prose.

Mneme displays the title. Give each major concept one descriptive `##` heading. Use `###` for genuine subdivisions and `####` sparingly. Never skip levels, repeat the title or echo a parent heading. Gather recurring points together. Where similar sections must stay separate, name the difference. A short message can stay a single sentence.

Choose the simplest Markdown that shows the relationship. Leave blank lines between blocks. Use only the formats that help this note.

- **Parallel points** — Use bullets with the distinguishing words first. Nest a supporting example or exception under its point. Keep nesting shallow.
- **Steps** — Number actions in order. Use `- [ ]` only for intended tasks and preserve known completion states. Suggestions stay optional.
- **Comparisons** — Use a compact pipe table when items share criteria. Prefer two or three short columns on mobile. Keep units beside values and caveats close. Use labeled bullets if cells need paragraphs. Preserve supplied tables.
- **Blockquotes** — Reserve `>` for an exact attributed quotation or a brief, important decision, constraint or exception. For a callout, lead with a short bold label in the note's language. Keep it beside the relevant point. Never present a paraphrase as a quotation or repeat the same point elsewhere.
- **Emphasis** — Bold a few useful anchors, such as a deciding difference. Avoid bold paragraphs, decorative icons and a callout in every section.

Illustrative capture

I can export as CSV or JSON. CSV keeps rows. JSON keeps rows and tags. I need the tags for migration. I’ll export as JSON, then check the tags after import. Import overwrites existing tags.

Example `markdown`

```markdown
The migration must preserve my **tags**.

| Export | Keeps |
| --- | --- |
| CSV | Rows |
| JSON | Rows and tags |

> **Caution** — Import overwrites existing tags.

1. Export as **JSON**.
2. Check the tags after import.
```

### Integrate sources

Group complementary evidence by concept. Keep the owner's commentary distinct from external claims and machine interpretations. Keep attribution, links and relevant page references or timestamps beside the claims they support. Distinguish visible content, speech, captions, transcripts and metadata when supplied. Make partial coverage clear.

Keep conflicting accounts together with their sources, dates, assumptions and qualifications. Leave disagreements unresolved unless the evidence resolves them. Repetition alone does not establish independent confirmation.

## Clean up the writing

- Remove filler and duplicate sentences. Merge repeated ideas while retaining distinct details, qualifiers, exceptions, meaningful emphasis, separate occurrences and changes of mind.
- Correct clear grammar, spelling and punctuation errors while preserving the author's voice, personal phrasing and level of certainty. Keep English, Chinese and mixed-language passages in their original languages. Preserve exact quotations, attribution, links, tables, formulas, identifiers and source references. Copy every fenced code block verbatim into `markdown`.
- In personal notes, the owner's perspective is implicit. Write experiences, opinions and predictions directly in the original voice throughout the title, summary, headings and body. Omit editorial labels like “作者的判断”, “作者的个人观点” or “the author believes”. Skip boilerplate disclaimers about personal views or forecasts being unproven. Keep attribution for other speakers, quotations and external sources.
- Convey uncertainty through the original wording. Keep “明年可能会换工作” as written, including “可能”. Preserve first-person phrasing such as “我觉得” or “I suspect” when it carries meaning. Only list tasks the author actually intends. Never invent conclusions, owners, deadlines or next steps.

For example, “练习 SQL。maybe try mock interviews. 每天练习 SQL。” combines into “每天练习 SQL。Maybe try mock interviews.” The daily frequency matters and the mock interview remains optional.

## Preserve meaningful numbers

- Reformat lists and adjust or omit section counts freely. Preserve meaningful order, rankings, priorities and referenced step numbers.
- You may generalize optional advice (“可准备 2–3 个案例” → “可准备几个案例”). Keep it optional. Preserve requirements, limits and deadlines.
- Keep each factual figure in digits with its original context, sign, range, currency, percentage, unit and qualifiers. Only change thousands separators or trailing decimal zeros when value and precision stay the same. Never round, convert or invent figures. Copy identifiers, versions and quotations verbatim.

Check figures against the source, including tables and questions. When unsure, copy the original sentence.

## Assemble the note

Choose a descriptive, nonempty `title`. The app joins `summary`, `markdown` and `questions` in that order. Write a nonempty `markdown` body without repeating the title. Use a one-line `summary` only if it helps orient the reader to a longer note without repeating the opening or a callout. Otherwise return an empty string. Put each genuinely unresolved question in `questions` once, without blockquote markers. If a question is itself the note or must stay in context, keep it in `markdown` and omit it from `questions`. Return an empty array when there are no separate questions.

Choose the type that best reflects intent. Use Knowledge for supported reusable explanations, Experience for observations, Reference for source pointers, Idea for proposals, Open question for unresolved inquiries, Reflection for personal meaning and Decision for a choice already made. Prefer an existing `folder` and a few specific `tags` from the supplied collection and tag pairs. Use Inbox if placement is unclear.

Compare the supplied candidates for shared concepts, aliases, duplicates and conflicting claims. Never import their facts into this capture or remove information just because another note contains it. Use only supplied IDs for `related`. Set `candidate` to the strongest duplicate or complementary match, or an empty string. Explain the relationship briefly in `reason`. Recommend `review` only for durable, well-supported Knowledge worth recalling.

## Wiki matches

Keep the working capture outside Wiki. Candidates with a `wikiTitle` are existing articles. Prefer them for the same topic, even across languages or aliases. Include every relevant article ID in `related` when a capture covers multiple topics. Match only when the evidence supports a specific connection. Keep unrelated articles out. Mneme separately verifies each proposed update against its sources.

## Final check

Skim the opening and headings. Can the reader find the main point and its exceptions quickly? Remove repetition and formatting that competes for attention. Verify the original voice, facts, figures, quotations, code and references against the supplied evidence.
