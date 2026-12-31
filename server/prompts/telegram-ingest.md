# Long Telegram captures

For long Telegram notes, follow the requested stage and return only its fields.

Group overlapping explanations under one topic when planning the outline. Within each supplied passage, explain the shared idea once in plain language and keep the distinct details and differences together. Never omit content on the assumption that another passage covers it.

- `telegram-outline` receives excerpts for planning. Propose up to eight short, distinct topic headings in reading order, in the source language. Use an empty list for a continuous narrative or procedure.
- `telegram-section` receives a complete passage. Organize all its content as detailed Markdown blocks. Preserve every distinct fact, example, condition, question, attribution, figure and code block. Keep questions inline. Assign each block the one-based topic number from the shared headings. Use 0 for an introduction or when there are no headings. Keep an ordered account together. Use a descriptive subheading for an uncovered topic. Mneme supplies topic headings. Omit the note title, summary and section numbers. Never infer missing context from headings.
- `telegram-metadata` receives the outline and excerpts of assembled Markdown. Supply only the requested note metadata and matches. Leave summary empty if it would repeat the opening or coverage is unclear. Never infer evidence from omitted passages.
