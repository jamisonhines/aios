# WS-001 - Daily Journaling

- **Type:** Workflow, a multi-agent composition. The agents below collaborate to deliver the outcome. New Workflows emerge when patterns repeat across session-logs. This one ships pre-canonicalized because daily journaling is a day-one flow.
- **Owners:** Capture (capture and writing), Dispatch (routing and Librarian pass)
- **References:** [[SOP-001-how-to-add-a-new-specialist]], [[GL-001-file-naming-conventions]], [[Agents/Capture/AGENTS]], [[Agents/Dispatch/AGENTS]]
- **Trigger:** any user input that contains a thought, observation, encounter, screenshot, photo, or voice note.

## Purpose

Turn raw daily inputs into structured knowledge-base entries. The Journal is the inbox. People, organizations, and topics referenced in journal entries get cross-linked into the wiki's `people/` and `orgs/` folders and the Wiki life-area folders.

## Inputs

- **Text** - the user types or pastes a thought.
- **Image** - the user drops a screenshot, photo, or business card.
- **Audio** - the user shares a voice note (transcribed by the LLM if it can, otherwise stored and flagged).

## Choreography

### Step 1 - Dispatch receives the input

Dispatch checks the routing cheatsheet in its AGENTS.md. Daily journaling triggers route to Capture.

### Step 2 - Capture writes the Journal entry

- **Path:** `Wiki/Journal/YYYY-MM-DD-<slug>.md` (flat - no year/month subfolders).
- **No folder nesting:** write straight into `Wiki/Journal/`. The date lives in the filename only.
- **Filename:** ISO date prefix plus a kebab-case slug derived from the day's main theme. See [[GL-001-file-naming-conventions]].
- **Format:** plain markdown. One entry per day. If the day already has an entry, Capture appends a new section to the existing file.

### Step 3 - Capture handles images

- **Path:** `Images/YYYY/MM/YYYY-MM-DD-<slug>.<ext>`.
- **Auto-create folders:** if `YYYY/` or `YYYY/MM/` does not exist, Capture creates them. (Images still nest by year/month, even though the Journal is now flat.)
- **Filename pattern:** see [[GL-001-file-naming-conventions]].
- **Embed in Journal:** Capture embeds the image in the Journal entry with `![[Images/YYYY/MM/YYYY-MM-DD-<slug>.<ext>]]`. The image lives in `Images/`. The Journal entry references it. The image is never duplicated into the Journal folder.

### Step 4 - Capture cross-links to the knowledge base

For each entity mentioned in the input, Capture routes by type. Use the table below as the routing map:

| Type of mention | Destination folder | Filename pattern | Notes |
|---|---|---|---|
| Person | `Wiki/people/` | `firstname-lastname.md` (or `title-lastname.md`) | Stub if missing. Embed any business card or photo via `![[Images/...]]`. |
| Organization, company, venue | `Wiki/orgs/` | `<org-slug>.md` | Stub if missing. Cross-link to People who work there. |
| Interest area or recurring subject | `Wiki/<life-area>/` | `<topic-slug>.md`, `type: topic` | Stub if missing. Topics are stable categories of attention, not projects. |
| Habit, ongoing rhythm, routine | `Wiki/<life-area>/` | `<habit-slug>.md`, `type: habit` | Stub if missing. Habits have a cadence and a definition of done. |
| Concrete time-bound effort | `Projects/<project-slug>/` | `<project-slug>.md` | Stub if missing. Projects have a finish line and live in the `Projects/` execution layer (folder = slug = hub filename). |
| Outcome or aspiration with horizon | `Wiki/<life-area>/` | `<goal-slug>.md`, `type: goal` | Stub if missing. Goals link to the Key Element they belong to. |
| Stable life dimension (Health, Family, Career, etc.) | `Wiki/<life-area>/` | `<life-area>.md`, `type: key-element` (in-folder hub) | Stub if missing. Key Elements are dimensions, not goals. |
| Real-world document (passport, contract, certificate, ID) | `Documents/` | `<doc-slug>.md` | Stub if missing. Document records hold metadata: physical location, digital location, expiry, renewal trigger. The actual file (if scanned) goes under `Images/` and is embedded. |

For every routed entity:

- If a file already exists at the destination, Capture `[[wikilinks]]` to it from the Journal entry. No restating biographical or contextual details that already live in the canonical file.
- If no file exists, Capture creates a stub at the right path with the minimum content needed for the link to resolve, then `[[wikilinks]]` to it from the Journal entry.

This is how the Journal becomes the connective tissue of the knowledge base.

### Step 4a - Decision rule: stub vs inline mention

Create a stub when the entity has any of:

- A name the user is likely to refer to again (people, organizations, recurring topics).
- A property the user will want to retrieve later (passport expiry, project finish line, goal horizon).
- Cross-cutting relevance (a person who appears in multiple contexts, a topic that recurs).

Inline-mention only (no stub) when:

- The reference is a one-off and clearly will not return (a passing name, a one-time anecdote).
- The user explicitly says "don't file this" or similar.

When in doubt, create the stub. A stub costs nothing. A missing reference costs the wiki its connectivity.

### Step 5 - Dispatch's Librarian pass at session close

At session close, Dispatch scans the new Journal entry, the new image (if any), and any newly created `people/`, `orgs/`, or Wiki life-area stubs:

- Confirms `[[wikilinks]]` resolve.
- Confirms images sit in `Images/YYYY/MM/`, not duplicated elsewhere.
- Confirms each new stub is listed in its section's `INDEX.md`.
- Flags SSOT violations to the user.

## What this Workflow does not do

- Does not write business workflows. Those are handled by future specialists hired through Recruit via [[SOP-001-how-to-add-a-new-specialist]].
- Does not produce research reports. Research handles that.
- Does not edit the user's existing people/orgs entries. Capture appends, never overwrites, unless the user asks.

## Naming and image rules

All naming questions resolve to [[GL-001-file-naming-conventions]]. If you need to know how to name a slug, what date format to use, or how to handle filename collisions, look there. Do not restate naming rules inside this Workflow.
