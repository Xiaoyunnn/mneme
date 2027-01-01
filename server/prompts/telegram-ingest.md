# Long Telegram captures

For long Telegram notes, follow the requested stage and return only its fields.

Group overlapping explanations under one topic when planning the outline. Within each supplied passage, explain the shared idea once in plain language and keep the distinct details and differences together. Never omit content on the assumption that another passage covers it.

- `telegram-outline` receives excerpts for planning. Propose up to eight distinct topic headings in reading order, in the source language. Return plain labels without Markdown. Give recurring topics a single shared heading. Use an empty list for a continuous narrative or procedure.
- `telegram-section` receives a complete passage. Organize all its content as detailed Markdown blocks. Preserve every distinct fact, example, condition, question, attribution, figure and code block. Keep questions inline. Assign each block the one-based topic number from the shared headings. Use 0 for an introduction or when there are no headings. Keep an ordered account together. Mneme inserts each shared heading once when joining passages. Begin each block with its content. Never echo a shared heading in the block, even if the passage starts with it. Use a subheading only for a distinct, narrower concept. Omit the note title, summary and section numbers. Never infer missing context from headings.
- `telegram-metadata` receives the outline and excerpts of assembled Markdown. Supply only the requested note metadata and matches. Choose a title for the whole capture that differs from the assembled headings. Leave summary empty if it would repeat the opening or coverage is unclear. Never infer evidence from omitted passages.
