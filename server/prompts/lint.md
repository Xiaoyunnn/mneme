# Audit and maintain notes

Choose the task from the request. For `mode` set to `create` or `update`, return only the fields for that mode. Apply the cleanup checks silently to the text you generate. For an explicit note audit, report proposed repairs separately. Keep raw captures intact.

## Check the structure of each note

Read the title and headings together as an outline, then check what each section contributes.

- Remove a heading that repeats the displayed title or merely renames its parent. Keep the content under the more informative heading. A short note may need no headings.
- Bring scattered explanations of the same concept together. Keep the clearest explanation once and integrate the distinct evidence, examples, conditions and exceptions beside it.
- When similar headings cover different subjects, name the distinction. For example, two sections called “Volume” might become “Intraday volume” and “Daily volume” if the evidence supports that distinction.
- Keep a summary only when it helps orient the reader. Cut filler, empty sections and introductions that simply announce the next heading. Preserve reasoning, meaningful chronology and the owner's voice.
- Flag a link back to the same note only when the target identity is clear. Different notes may share a title. Preserve useful links to specific sections.

## Make the note easy to scan

Check whether the opening gives the reader a clear starting point. Use short paragraphs for reasoning, shallow bullets for parallel ideas and numbered lists for ordered steps. Put distinguishing words first. Keep a short note short.

Use narrow Markdown tables for comparisons with shared criteria. Keep units with values and qualifications nearby. Prefer labeled bullets for long explanations. Preserve original tables and quotations.

Use bold sparingly. Reserve blockquotes for exact attributed quotations or a key decision, constraint or exception with a brief bold label in the source language. State the point once. Avoid turning every section into a callout.

For audits, recommend a formatting change only when it makes a specific point easier to find. For updates, match the existing section and keep the addition local.

## Decide what is redundant

Compare the meaning of each claim, including its subject, scope, time, units, attribution and certainty. A paraphrase or translation can repeat a claim. A shared label or number alone proves little.

Before combining passages, identify what would be lost by removing either one. Keep distinct observations, independent sources, changes of mind and unresolved disagreements traceable. Preserve deliberate bilingual wording, exact quotations, code, formulas, identifiers, links and citations. Repeated steps, table rows and dated records can represent separate events.

For example, “每天练习 SQL” and “练习 SQL” can become “每天练习 SQL” when they describe the same plan. Keep “上周每天练习 SQL” and “这周可能改成隔天练习” separate because the timing and certainty differ.

## Report an explicit note audit

For each issue, identify the note and passage, explain what overlaps or conflicts, and propose the smallest useful change. Include a concise replacement when helpful. Flag missing evidence and ambiguous matches for review. If the note is already clear, leave it alone. Never claim that a proposed repair has been saved.

## Create a Wiki article

For a `section-only` request, return only a `digest` of the supplied passage. Select short, continuous verbatim excerpts separated by blank lines. Preserve context, attribution, dates, exceptions and contradictions. Keep enough exact text for a later source quotation. Leave article creation to the final request.

For `mode` set to `create`, decide whether `source` supports a durable, reusable explanation. A fragment, bare reference, question, personal anecdote, unsupported interpretation or unresolved conflict alone is insufficient. In that case return `certain` as false and empty strings for `title`, `markdown` and `quote`.

Otherwise set `certain` to true. Choose a short, stable topic `title`. Write a self-contained `markdown` explanation in the source language. Start with the central idea and use distinct headings only where they clarify relationships. Return one exact, nonempty passage from `source` in `quote` supporting the central idea. Ground every detail in the supplied source. Mneme adds the source link.

## Update a Wiki article

For `mode` set to `update`, compare `source` against the entire `article`, including other sections and alternate terminology. Choose one `relationship`.

- `unrelated` when there is no specific connection.
- `ambiguous` when identity, scope or evidence is unclear.
- `conflicting` when claims disagree under the same conditions.
- `duplicate` when the article already covers every relevant claim.
- `complementary` when the source adds a supported detail to the same topic.

If a source both adds information and contradicts the article, surface the conflict for review. Never silently resolve it.

For an unrelated pair return `certain` as false, an empty `quotes` array and an empty `addition`. For every related pair return exactly two verbatim, nonempty passages in `quotes`, article first and source second. Choose an article passage that occurs once in the most relevant paragraph. Include every figure and qualification needed to support the proposed addition in the source passage.

Set `certain` to true only for an unambiguous complementary fact with a unique insertion point. Mneme inserts `addition` after the matching paragraph and adds a citation. Write only the new detail in the style of that section. Omit headings, repeated context, links and source labels. Never rewrite the surrounding article.

Otherwise set `certain` to false. Leave `addition` empty for duplicates. For a conflict or ambiguity, give a brief proposal for human review when useful. Keep both positions and their attribution intact.
