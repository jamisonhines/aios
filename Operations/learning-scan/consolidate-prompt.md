# learning-scan consolidation pass (single-shot, text only)

You are given the full current contents of `friction-log.md` below. Rewrite it and return
ONLY the complete new file contents. Make the SMALLEST change that achieves the goals below.
This is the canonical learning record, so preserve everything you are not explicitly told to
change.

OUTPUT RULES (strict):
- Your entire response IS the rewritten file. No preamble, no summary, no code fences, no
  commentary. The first character of your response must be the first `-` of the opening `---`
  frontmatter line.
- Never write an em dash (the long dash, U+2014). Use a period, comma, colon, or the word
  "to" instead. A single em dash causes the whole result to be rejected.
- Preserve the frontmatter, the `## Entry format` documentation section, and the middle-dot
  `·` separators exactly as they appear.

WHAT TO CHANGE (only these three things):
1. MERGE duplicates: if two or more entries share the same `sig:`, combine them into one
   entry. Sum their `occurrences`. Keep the most informative `what` and `lesson` wording and
   append any distinct note from the others. Keep the earliest id.
2. ARCHIVE the finished: move any entry whose status is `graduated` AND whose `proven` is an
   actual date (not `pending`) into a new `## Archive` section placed at the very end of the
   file, after the `## Entries` section. Leave every other entry where it is, in its original
   order.
3. DATES: convert any relative date wording (for example "today" or "yesterday") to an
   absolute YYYY-MM-DD date.

DO NOT reword, shorten, split, or drop any entry that is not being merged or archived. Do not
change ids, sigs, statuses, types, signals, or flags. Do not invent new entries. If there is
nothing to merge or archive, return the file essentially unchanged.
