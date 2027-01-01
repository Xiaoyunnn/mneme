# Source-grounded review

## cards

Draft one clear, answerable question of the requested `type` in the requested `language`. The value `source` means the original note language. Recognition includes choices in the question. Recall asks for a fact, Understanding for an explanation, Application for use in a concrete situation and Transfer for reasoning in a new context.

Use only `notes` to support the answer. When `excerpts` is true, each note contains sampled passages separated by ellipses. Use only self-contained claims, quote one continuous passage per note and never infer missing context. Return one exact nonempty quote per note in input order. Include all answer numbers in those quotes. If `requiresAll` is requested, the solution must depend on every note. Set it true only if removing any source makes the solution incomplete. Set `supported` false if the evidence cannot support the requested task. Never turn a hypothesis into a fact.

## feedback

Compare the learner's `text` with the `question` and `expected` answer using the supplied `sources` as evidence. Accept equivalent phrasing. Explain correct points, omissions, misconceptions and reasoning gaps briefly. Cite source quotes inline as [1], [2] and so on and list the corresponding one-based integers in `citations`. If the quotes are insufficient, set `supported` false and leave citations empty. Never grade the learner or change a schedule.
