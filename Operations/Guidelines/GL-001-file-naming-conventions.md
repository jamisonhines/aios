# GL-001 - File Naming Conventions

> **This Guideline is a general rule every agent reads on every relevant action.** Every file written into AIOS, by any specialist, in any folder, follows the rules below. SOPs and Workflows `[[wikilink]]` here rather than restating the rules.

This is the source of truth for how files in AIOS are named. Every other file that needs to talk about naming `[[wikilinks]]` here.

## Core rules

### 1. kebab-case for slugs

- All lowercase.
- Words separated by single hyphens.
- No underscores, no spaces, no camelCase, no Title Case.
- ASCII only inside slugs. Use the closest ASCII equivalent for accented letters.

Good: `daily-walk`, `jane-doe`, `learn-spanish`.
Bad: `Daily_Walk`, `jane.doe`, `Learn Spanish`.

### 2. ISO date prefix on date-driven files

Files that belong to a specific calendar day start with `YYYY-MM-DD-`.

Pattern: `YYYY-MM-DD-<slug>.<ext>`

Applies to:

- Journal entries: `Wiki/Journal/YYYY-MM-DD-<slug>.md` (flat; the date prefix is in the filename, no year/month subfolders). Exception: the owner's undated raw notes also live in Journal with a plain kebab-case slug, per [[GL-007-owner-writing-provenance]].
- Images: `Images/YYYY/MM/YYYY-MM-DD-<slug>.<ext>`
- Session logs: `Operations/session-logs/YYYY/MM/YYYY-MM-DD-<slug>.md`
- Deliverables when they are time-bound: `Deliverables/YYYY-MM-DD-<slug>.md`

Examples:
- `2026-05-04-first-entry.md`
- `2026-05-04-business-card-jane-doe.png`
- `2026-05-04-pricing-research-kickoff.md`

### 3. Slug rules

- Derive the slug from the file's main subject in 2 to 5 words.
- Skip filler words ("the", "a", "of") unless they change meaning.
- For people use `firstname-lastname` or `title-lastname` if the title is part of how the user refers to them. Example: `jane-doe`.
- For organizations include enough context to disambiguate. Example: `acme-clinic` rather than `clinic`.

### 4. Folder naming for specialist contracts

Pattern: `Agents/<Name>/AGENTS.md`. The folder is just the specialist's name. Names are literal and self-descriptive (see the rule below), so no separate role suffix is needed.

Examples:
- `Agents/Dispatch/`
- `Agents/Web Builder/`

Do not use kebab-case for these folder names. Specialist folder names are display names, read by humans first.

**Specialist names are literal, not clever.** The `<Name>` is a plain job label that says what the specialist does, matching the pre-hired team (Capture, Curate, Recruit, Research, Tooling, Coder, Reviewer, Web Builder). Prefer one word; use as few as possible; never more than three. No metaphorical or evocative names (no Forge, Atlas, Sage). If the function is "builds websites," the name is Builder. The one exception is a proper-name persona deliberately chosen by the user (e.g. Nova).

### 5. INDEX.md is always uppercase

Every section that has its own index uses the literal filename `INDEX.md`. Do not lowercase it. Do not add a date prefix.

### 6. SOP, Workflow, Guideline numbering

All three use a three-digit number with leading zeros (`001`, `002`, and so on):

- SOPs: `SOP-NNN-<slug>.md`
- Workflows: `WS-NNN-<slug>.md`
- Guidelines: `GL-NNN-<slug>.md`

Numbers do not skip. Reuse a retired number only after the retirement is logged in a session log.

### 7. Image filename pattern

`YYYY-MM-DD-<slug>.<ext>` under `Images/YYYY/MM/`.

The slug should describe the image, not just say "screenshot." Good: `2026-05-04-business-card-jane-doe.png`. Less good: `2026-05-04-screenshot.png`.

If multiple images come from the same source on the same day, append `-1`, `-2`, etc.

### 8. Collision handling

If two files would end up with the same filename, append a short qualifier:

- `jane-doe.md` for the cardiologist, `jane-doe-attorney.md` for the attorney.
- Link to the qualified name in `[[wikilinks]]`: `[[jane-doe-attorney]]`.

### 9. Characters filenames may not contain

- No em dashes.
- No slashes (used for path).
- No colons, semicolons, question marks, or asterisks.
- No emoji.

## Wiki link conventions

These are not naming rules but they reference filenames, so they live here too.

- `[[filename]]` when the filename is unique in AIOS.
- `[[path/filename]]` when there is collision risk or when the link target is in a deeply nested folder and a path makes it findable.
- Image embeds: `![[Images/YYYY/MM/YYYY-MM-DD-<slug>.<ext>]]`. Always relative to the vault root.
- `[[wikilinks]]` may only point to a file inside this vault. If the target lives outside the vault (host-level memory, another vault or wiki), do not use `[[ ]]` syntax since Obsidian cannot resolve it. Use an inline backtick code path instead.

## Updates to this Guideline

If the rules change, update this file. Do not duplicate the change into SOPs or Workflows. They `[[wikilink]]` here and inherit the change automatically.
