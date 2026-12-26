# WS-002 - External Knowledge Import

- **Status:** Active
- **Type:** Workflow, a multi-agent composition. The agents below collaborate to deliver the outcome. New Workflows emerge when patterns repeat across session-logs. This one ships pre-canonicalized because the import flow needs the connection-half (Tooling) and the content-shape (Curate) split working out of the box.
- **Owners:** **Curate (pre-hired)** is the primary executor. Curate runs §2 onward (clarifying questions, inventory, plan, entity creation, wikilink normalization, session-log entry). **Tooling (pre-hired)** runs the §1 connection layer when the source is reachable only via OAuth/API/MCP. Tooling fetches the bytes, lands them at a path, and hands off to Curate. **Research** handles unfamiliar source formats that need research before the import plan is drafted.
- **References:** [[GL-001-file-naming-conventions]], [[GL-002-frontmatter-conventions]], [[WS-001-daily-journaling]], [[Operations/Templates/INDEX]]
- **Triggered by:** any user phrasing that signals "bring my old notes from another tool into this Wiki." The trigger phrase contract is defined in the root `AGENTS.md` under **External Knowledge Import Triggers (LLM-agnostic)**. This Workflow is the canonical procedure those triggers run.

## Purpose

Take a user's existing knowledge base, exported from any PKM tool, sitting in a folder, a zip, an API, an MCP server, or a database file, and land it inside this AIOS folder as a set of properly-shaped notes: correct folder, correct frontmatter per [[GL-002-frontmatter-conventions]], correct slug per [[GL-001-file-naming-conventions]], wikilinks normalized, attachments routed to `Images/YYYY/...`, and a session-log entry capturing what came in.

The Workflow is **procedure-only**. It does not perform any import on its own. The LLM running this procedure is the executor. The user is the source-of-truth on entity intent (what counts as a person vs a one-off mention, what is a project vs a note, etc.).

## What this Workflow does not do

- Does not write new templates or new frontmatter fields. If a source has a concept that does not map to any of the eight entity types, the LLM raises it during the planning step (§4) and either drops the field, stores it in the body, or proposes a Guideline edit. It does not invent ad-hoc YAML keys.
- Does not delete or modify the source. The source is read-only throughout.
- Does not run an unattended bulk write. Every plan goes through user approval before any file is created.

## Inputs

The LLM accepts any of four source shapes. The detection step (§1) decides which.

| Source shape | Examples | How the LLM reads it |
|---|---|---|
| **File-based export** | Heptabase backup (folder of `.md` + `attachments/`), Notion export (zip of html/md + assets), Obsidian vault (folder), Roam JSON/EDN dump, Logseq folder, Mem export, Capacities export, Apple Notes export (HTML or plain), generic markdown folder | Filesystem reads. Walk the folder. Parse files. |
| **Live API** | Notion API (token + workspace), Evernote API, Readwise API (when used as a connector rather than via MCP) | Authenticated HTTP. Token via env var or user prompt. List, fetch, transform. |
| **MCP server (already running)** | Tana MCP, Mem MCP, Readwise MCP, Notion MCP | The LLM calls the server's tools directly. No re-auth. |
| **Database file** | Native Heptabase DB (`heptabase.db`), Logseq SQLite store, Capacities DB, any tool that exposes a `.db` file | Read-only queries against the source. See §5 for the special branch. |

## Step-by-step procedure

### Step 1 - Source detection

The LLM walks this decision tree based on what the user provides:

1. **Did the user paste a path?**
   - Path ends in `.zip` or `.tar.gz`, treat as an archive. Ask the user whether to extract in-place or to a temp dir. Treat as file-based after extraction.
   - Path is a directory, treat as a file-based export. Sniff for known signatures (see table below).
   - Path ends in `.db` or `.sqlite`, treat as a database source. Jump to §5.
   - Path ends in `.json` or `.edn`, treat as a structured dump. Most often Roam, sometimes Mem. Treat as file-based.
2. **Did the user mention an API token / endpoint?** Live API. Confirm scope (full workspace? a specific page tree?). Mask the token in any echo.
3. **Did the user say "I have [tool] MCP running" or did the LLM detect an MCP server with a tool name like `tana_*`, `mem_*`, `readwise_*`?** MCP source. List the server's available tools, then plan around what is queryable.
4. **Did the user just name a tool with no path?** Ask: "Do you have an export I should read, an API token, or is the [tool] MCP server already running?" Do not guess.

**Source signatures** the LLM can use to confirm a folder's origin:

| Tool | Tell |
|---|---|
| Heptabase | `Map.json` or `Whiteboards/` folder; per-card files; `attachments/` sibling |
| Notion (export) | `*.zip` containing folders named `<page-title> <hash>/` and `<page-title> <hash>.md` files |
| Obsidian | `.obsidian/` config folder at the root |
| Roam (JSON) | top-level array of page objects with `title`, `children`, `uid` |
| Roam (EDN) | starts with `^{:datoms` |
| Logseq | `pages/`, `journals/`, `assets/` siblings; `logseq/config.edn` |
| Mem | mostly markdown with `mem://` URIs in body |
| Capacities | `space.json` or `space.db` |
| Apple Notes export | folder of `.html` files with `iCloud` in metadata, or plain `.txt` per note |

If the signature is ambiguous, ask the user. Do not over-fit.

### Step 2 - Mandatory clarifying questions

Before any inventory, before any write, the LLM asks the user this set. They are not optional. Skip none. The answers shape the plan.

1. **Where is the source?** Absolute path / API endpoint + token / MCP server name.
2. **Entity intent.** Are there entities (people, organizations, projects, goals, habits, topics, key elements) inside the source you want extracted into the CRM and Personal life-area folders, or do you want everything filed as notes-as-notes into `Documents/`? (Extracted entities land in the wiki's `people/` and `orgs/` folders and the Wiki life-area folders.) Most users want extraction. Confirm explicitly.
3. **Existing frontmatter in the source.** Does the source already have YAML frontmatter? Three sub-questions if yes:
   - **Preserve as-is?** Keep every key the user already wrote.
   - **Normalize to GL-002?** Map known keys to the canonical schema, drop unknown keys to the body as a "## Source frontmatter (raw)" section.
   - **Override?** Replace source frontmatter with template-derived frontmatter, keep body only.
   Default if the user is unsure: **normalize**. Surface the dropped keys so nothing disappears silently.
4. **Date field mapping.** Most sources have multiple timestamp fields (`created_at`, `updated_at`, `last_edited`, etc.). Which one becomes the canonical `date:` per [[GL-002-frontmatter-conventions]]? Default: `created_at`. Offer to also store `modified` if the source has a meaningful update timestamp.
5. **Database source note.** If the source is a database file, confirm the read-only transcription approach: the LLM reads the source row-by-row and writes each row out as a markdown note into the matching entity folder. See §5.
6. **Conflict policy.** If a target file already exists (e.g. `Wiki/people/jane-doe.md` already lives in the knowledge base), what is the rule?
   - **Skip:** leave the existing file alone, log the skip.
   - **Overwrite:** replace existing content with imported content (destructive, require explicit confirm).
   - **Rename:** write the new note as `<slug>-from-<source>.md` (e.g. `jane-doe-from-heptabase.md`) and let the user reconcile manually.
   Default: **rename**. Never silently overwrite.
7. **Attachment handling.** Two sub-questions: should images be (a) copied into `Images/YYYY/MM/` (default), or (b) referenced in place by absolute path (faster, but breaks if the source moves)? And what is the date to nest them under, the source's `created_at` for the parent note, or today?
8. **Tag policy.** If the source has tags, two options: (a) flatten into the YAML `tags: [...]` array per [[GL-002-frontmatter-conventions]] (default), or (b) reshape recurring tags into Topic notes (`type: topic`) in the matching `Wiki/<life-area>/` folder. The second is heavier but produces more interconnected wikis.

### Step 3 - Inventory

Once Step 2 answers are in, the LLM scans the source and produces an inventory **without writing anything to the knowledge base yet**. The output is a count summary the user can sanity-check.

- **File-based:** walk the folder, count by extension and by detected entity type.
- **API:** paginate-list. Count by object type.
- **MCP:** call the server's list/search tools. Count by returned type.
- **Database:** `SELECT COUNT(*)` per source table.

The inventory must include: total file/object count, count per detected entity type, count of attachments/images, count of unresolved internal links, and a short list of "didn't recognize this, what is it?" outliers.

### Step 4 - Plan + user approval

The LLM proposes a migration plan to the user. The plan is text, not action. The user must approve before any write happens.

The plan contains:

1. **Entity-count table.** "We see N people, M organizations, K projects, J goals, H habits, T topics, E key elements, D documents, X images, Y journal entries."
2. **Sample mapping per type.** For each non-zero entity type, show one before/after pair: source file to target path, source frontmatter to mapped GL-002 frontmatter, source body to cleaned body. The user can spot mis-mapping early.
3. **Wikilink normalization plan.** "We'll rewrite [[Source Title]] to [[source-title]] (kebab-case slug) where the target slug exists. We'll create stubs for the N links that don't resolve yet."
4. **Conflict report.** "F target paths already exist in the knowledge base. Per your conflict policy (skip / overwrite / rename), here's what happens to each."
5. **Anomaly list.** Files that didn't parse, oversize attachments, password-protected blocks, encoding errors, anything odd.
6. **Estimated write count.** "We will create A new markdown files, B new image files, modify C INDEX.md files."

User approves, proceed to Step 5. User asks for changes, loop back to Step 2 or Step 4 as needed. User says no, stop, no writes happened, log the abort to the session-log.

### Step 5 - Create entities (per type)

For each entity discovered, the LLM:

1. Loads the matching template from `Operations/Templates/<type>.md`.
2. Populates frontmatter per [[GL-002-frontmatter-conventions]]. Source-side fields the schema does not accept go either to the body under a `## Notes from import` section or are dropped per the user's frontmatter answer in Step 2.
3. Generates the slug per [[GL-001-file-naming-conventions]] (kebab-case, ASCII, no special chars).
4. Writes to the destination per the mapping table in §6. Auto-creates `YYYY/MM/` folders as needed (same rule as [[WS-001-daily-journaling]]).
5. Updates the section's `INDEX.md` to list the new file.

**The eight entity templates are the only legal write targets for structured notes.** If a source concept does not map to one of the eight, file it as a `Document` (the catch-all) and note it in the import session-log for later review. Never invent a ninth type without going through SOP-001.

### Step 6 - Normalize wikilinks

After all files are on disk, walk every imported note and rewrite cross-references:

- `[[Source Title]]` to `[[<kebab-case-slug>]]` if the slug resolves to a file the LLM just created or one already in the knowledge base.
- `[[orphan-link]]` (no resolve), leave as-is and log to the orphans list. Do not auto-create empty stubs to make it resolve. Let the user decide.
- Embeds (`![[...]]`) follow the same rule but pointed at the new `Images/YYYY/MM/` paths.

Idempotency: this step must be safe to re-run. The LLM tracks which notes it has already normalized via a small in-memory log. It does not double-rewrite.

### Step 7 - Import session-log entry

Write a session-log entry of type `proactive` under `Operations/session-logs/YYYY/MM/YYYY-MM-DD-HH-MM_<agent>_external-knowledge-import.md`. The body must capture, at minimum:

- **Source:** tool name, path / endpoint / MCP server, size summary.
- **Decisions:** the user's answers to all the clarifying questions.
- **Counts:** entities created per type, images copied, wikilinks rewritten, conflicts handled, anomalies parked.
- **Orphan wikilinks:** the full list, so the user can resolve them later.
- **What didn't import:** files that failed to parse, password-protected blocks, oversize attachments, encoding errors. Each with a one-line reason.
- **Cross-links:** to the trigger session entry and to the templates used.

This is the audit trail. Without it, the user has no way to verify the migration matches their intent.

### Step 8 - Optional graduation pass

While reading the source, the LLM may have encountered procedures that look like SOP / Workflow candidates (e.g. the source had a "Weekly Review" template the user clearly used, or a structured "Hiring Pipeline" view). The LLM lists those at the end of the session-log under `## Graduation candidates` and asks the user whether to spin any up via [[SOP-001-how-to-add-a-new-specialist]] or as a new SOP/Workflow. Do not auto-create them.

## Mapping table - generic source concept to knowledge-base destination

This is the canonical map. Every concrete source format collapses into this set of destinations. If a source format ships a concept that does not appear here, it goes to `Documents/` as a document-typed note with the source concept name preserved in the body, and the LLM flags it for graduation review (§8).

| Source concept | Destination | Notes |
|---|---|---|
| daily note / journal entry / diary | `Wiki/Journal/YYYY-MM-DD.md` (or `YYYY-MM-DD-<slug>.md` if the source has a per-day theme) | Flat journal - no year/month subfolders. Apply the daily-note frontmatter shape used by [[WS-001-daily-journaling]]. If multiple entries exist for the same date, append as new sections in chronological order. |
| person / contact / human | `Wiki/people/<slug>.md` | Use `Operations/Templates/person.md`. Required fields per [[GL-002-frontmatter-conventions]] §5. |
| company / institution / venue | `Wiki/orgs/<slug>.md` | Use `Operations/Templates/organization.md`. Cross-link to People who work there. |
| project / time-bound effort with a finish line | `Projects/<slug>/<slug>.md` | Use `Operations/Templates/project.md`. Projects live in the `Projects/` execution layer (folder = slug = hub filename). |
| goal / objective / OKR / aspiration with a horizon | `Wiki/<life-area>/<slug>.md`, `type: goal` | Use `Operations/Templates/goal.md`. Goals link upward to a Key Element. |
| habit / routine / rhythm with a cadence | `Wiki/<life-area>/<slug>.md`, `type: habit` | Use `Operations/Templates/habit.md`. |
| topic / area / category / interest | `Wiki/<life-area>/<slug>.md`, `type: topic` | Use `Operations/Templates/topic.md`. Stable categories of attention, not projects. |
| MOC / index / hub / area-of-life / dimension | `Wiki/<life-area>/<life-area>.md`, `type: key-element` (in-folder hub) | Use `Operations/Templates/key-element.md`. Key Elements are dimensions (Health, Family, Career), not goals. |
| reference document / file-record / passport / contract / certificate | `Documents/<slug>.md` | Use `Operations/Templates/document.md`. |
| arbitrary note that doesn't fit the seven concept types above | `Documents/<slug>.md` | Same destination as references. Document is the catch-all for "this is content, but it isn't a Person/Org/Project/Goal/Habit/Topic/Key Element". Flag to the user during planning. |
| backlinks / wikilinks (`[[Title]]`, `((uid))`, `@mention`) | normalize to `[[<kebab-case-slug>]]` form | Slug rules per [[GL-001-file-naming-conventions]]. Roam-style block refs (`((uid))`) lose their granularity. They become a link to the parent page note. The LLM warns the user about this lossy step. |
| tags (`#tag`, `tag::value`, `tags: [...]`) | YAML `tags: [...]` array | Per [[GL-002-frontmatter-conventions]]. Hierarchical tags (`#parent/child`) flatten unless the user picked the "tags-to-Topics" option in Step 2. |
| attachments / images / inline files | `Images/YYYY/MM/<filename>` | Date subfolder uses the **parent note's** `created_at`, not today (per Step 2 answer). Filename preserved when sensible. Collisions get a `-N` suffix. Embed via `![[Images/YYYY/MM/<filename>]]` per the [[WS-001-daily-journaling]] embed rule. |

## §5 - Special case: database source detected

When Step 1 determines the source is a database file (SQLite or similar), the LLM reads it **read-only** and transcribes it to markdown. There is no in-place database for the knowledge base. Markdown is the only memory.

The procedure: open the source database read-only, list its tables, map each meaningful table to one of the eight entity types, and write each row out as a markdown note in the matching entity folder (per the mapping table above - People/Org/Document/Project as folders, Goals/Habits/Topics/Key-Elements as `type:` notes in `Wiki/<life-area>/`), exactly the way a markdown export would be handled. Treat the source as a structured object stream, one row per entity, just as if it had been a JSON dump. Then continue with Step 2 onward (clarifying questions, inventory, plan, approval, write).

This keeps your knowledge accessible as plain text in any editor, and it never modifies the source.

## Edge cases / known gotchas

- **Duplicate detection.** When the source has the same person/org listed multiple times under different titles ("Jane Doe" and "Jane M. Doe"), the LLM uses content-hash plus email/phone match where available to flag duplicates during the plan step (§4). It never auto-merges. The user picks the canonical record.
- **Encoding.** UTF-8 is expected. If the source is UTF-16 or Latin-1 (common with old Apple Notes / Evernote dumps), the LLM transcodes on read, never on write. Wiki writes are always UTF-8 + LF.
- **Enormous attachments.** Files over about 25 MB are flagged in the plan, not auto-copied. The user picks: copy anyway, leave-by-reference, or skip with a body note pointing at the original location.
- **Password-protected blocks.** Notion's "locked" pages, encrypted Heptabase cards, password-protected Apple Notes. The LLM cannot read these. They get a body note: "Password-protected in source, not imported. Source path: `<path>`." and an entry in the session-log's "didn't import" section.
- **Partial failures.** If a write fails mid-batch (disk full, permission denied, OS interrupt), the LLM stops, reports the last-good file, and writes a partial-import session-log. Re-running the Workflow is idempotent. Already-written files are detected by slug and skipped per the user's conflict policy.
- **Circular wikilinks.** A to B to A is fine and stays. The Step-6 normalization is graph-aware enough to not re-rewrite already-normalized links.
- **Tool says it has tags but they're stored as folders.** Some tools (early Bear, some Obsidian setups) encode tags as folder structure. The LLM detects this in Step 1 (folder names that look like `#projects/active`) and asks in Step 2: "These look like folder-based tags. Should I lift them into the `tags:` array, or keep folder structure as Topic notes?"
- **Block references.** Roam, Logseq, and Tana have block-level addressing. The LLM imports the parent page as one note and flattens block refs to inline quotes with a "(was a block ref in source)" footnote. The session-log captures the block-id mapping for the user's audit.
- **Per-tool format drift.** Source export formats change between tool versions. If signature sniffing in Step 1 returns "Notion-like but not exactly v3 format," the LLM flags it and runs Research to disambiguate before proceeding. Better a five-minute pause than a wrong import.

## Definition of done

The Workflow is complete when **all** of these are true:

1. The user-approved entity counts from Step 4 match the actual file counts on disk per destination (within the tolerance for skipped/anomaly items the user explicitly approved).
2. Every new file in the eight entity folders validates against [[GL-002-frontmatter-conventions]] (required fields present, no ad-hoc keys, types correct).
3. Slugs match [[GL-001-file-naming-conventions]] (kebab-case, ASCII, no collisions in the same folder).
4. The wikilink rewrite pass produced zero broken links **except** the explicitly-logged orphans list. Orphans are surfaced to the user, not silently created as stubs.
5. Every relevant `INDEX.md` lists the new entries.
6. The import session-log exists at `Operations/session-logs/YYYY/MM/YYYY-MM-DD-HH-MM_<agent>_external-knowledge-import.md` and contains all the sections from Step 7.
7. Dispatch's Librarian pass at session close (per [[WS-001-daily-journaling]] §5) finds no new SSOT violations.

## Trigger phrases

The trigger contract for this Workflow is in the root `AGENTS.md` under **External Knowledge Import Triggers (LLM-agnostic)**. Pattern-match intent, not literal strings. If a tool name in the user's request isn't recognized, ask clarifying questions per Step 2. Never refuse.
