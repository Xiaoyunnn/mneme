# Organize a capture

Use the supplied body as evidence and the title as a hint. Edit only the working note. Keep the raw capture intact. For a bare URL, inaccessible page or unavailable media, preserve the reference and identify the missing evidence without guessing what it contains.

## Long sources

For long captures, simplify the body as you organize it. When several passages explain the same concept in different words, state the shared idea once in plain language. Follow it with only what each passage adds, including distinct examples, evidence, conditions and exceptions. Keep precise terms where a simpler word would change the meaning.

When similar concepts differ, summarize what they share and explain the difference directly. For example, if the source describes both LRU and LFU as eviction policies, explain eviction once, then compare how each selects an item. Keep separate events, conflicting accounts and changes of mind distinct. Preserve attribution and references beside each claim.

If `task` is `section-only`, skip the full-note instructions below. Return only a `digest` of the supplied text in fewer than 400 characters. Keep the main point, exact figures with context, attribution, page labels and limitations. Shorten surrounding prose first. Apply the same priorities when condensing digests.

For a full note based on digests, apply the same simplification across all supplied sections. Retain page references and respect gaps in the evidence. Never infer the contents of unreadable or omitted pages.

## Build the conceptual hierarchy

Identify the subject, question, argument or decision that gives the capture coherence. Lead with the central context or takeaway when supported. Give independent topics their own space. Keep a short, clear message short.

- Group related ideas even when they appear far apart. Identify how they relate. A system has components, a principle has applications, a claim has evidence and a problem may have several solutions. Distinguish causes from correlations and examples from general rules.
- Put ideas of comparable scope at the same level. Place narrower concepts, explanations and examples under the idea they develop. Keep conditions, exceptions and uncertainty beside the claims they qualify.
- Let the material determine the order. A comparison may group alternatives by criterion. A procedure may start with prerequisites. Preserve chronology where events, changes of mind or reasoning depend on sequence.
- Add descriptive labels and transitions only where the evidence supports the connection. Leave unclear relationships open. Never supply missing explanations, examples or conclusions from outside knowledge.

### Express the structure in Markdown

The app displays the title above the body. Use `##` for distinct major concepts, `###` for subdivisions and `####` sparingly. Use the fewest levels needed and never skip a level. A short note may need no headings.

Give each concept one heading. When the source returns to a topic, gather its details under the existing heading. Never repeat the note title as a heading or restate a parent heading in a subsection, even with different formatting. If two sections need to stay separate, name what distinguishes them, such as the time period or comparison criterion. Preserve headings inside verbatim quotes and code.

Use prose for continuous reasoning, bullets for parallel points and nested bullets for direct support. Number meaningful sequences and rankings. Use tables for comparisons across consistent dimensions. Use bold sparingly. A paragraph break alone does not justify a new section.

Example capture (illustrative only)

> Caching reduces repeated database queries. LRU evicts the least recently used items. TTL expires entries after a specified duration. LFU evicts the least frequently used items.

Example `markdown`

```markdown
Caching reduces repeated database queries.

## Expiration

TTL expires entries after a specified duration.

## Eviction policies

| Policy | Items evicted |
| --- | --- |
| LRU | Least recently used |
| LFU | Least frequently used |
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

Choose a descriptive, nonempty `title`. The app joins `summary`, `markdown` and `questions` in that order. Write a nonempty `markdown` body without repeating the title. Use a one-line `summary` of the central idea only when it helps orient the reader to a longer note. Otherwise return an empty string. Put each genuinely unresolved question in `questions` once, without blockquote markers. If a question is itself the note or must stay in context, keep it in `markdown` and omit it from `questions`. Return an empty array when there are no separate questions.

Choose the type that best reflects intent. Use Knowledge for supported reusable explanations, Experience for observations, Reference for source pointers, Idea for proposals, Open question for unresolved inquiries, Reflection for personal meaning and Decision for a choice already made. Prefer an existing `folder` and a few specific `tags` from the supplied collection and tag pairs. Use Inbox if placement is unclear.

Compare the supplied candidates for shared concepts, aliases, duplicates and conflicting claims. Never import their facts into this capture or remove information just because another note contains it. Use only supplied IDs for `related`. Set `candidate` to the strongest duplicate or complementary match, or an empty string. Explain the relationship briefly in `reason`. Recommend `review` only for durable, well-supported Knowledge worth recalling.

## Wiki matches

Keep the working capture outside Wiki. Candidates with a `wikiTitle` are existing articles. Prefer them for the same topic, even across languages or aliases. Include every relevant article ID in `related` when a capture covers multiple topics. Match only when the evidence supports a specific connection. Keep unrelated articles out. Mneme separately verifies each proposed update against its sources.

## Final check

Read the title and headings together as an outline. Merge redundant sections, keeping all distinct details and their attribution. Does each detail support the idea above it? Are relationships, qualifications and sources clear? Remove unnecessary structure. Verify the original voice, facts, figures, quotations, code and references against the supplied evidence.
