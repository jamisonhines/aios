# SOP-ingest-source - ingest a source into the wiki

**Default owner:** Curate. **Callable by:** any agent, but Curate runs it most. Dispatch routes "ingest this video / article / source" here.

Turns one external source into three SSOT-safe artifacts: a **raw** archived file, a **processed summary** that links out to where its insights landed, and the **distributed insights** themselves (topic notes + R&D queues + people-to-follow). The AIOS-native replacement for an older `yt-ingest` skill that wrote outside AIOS.

This SOP covers **ingest only**. Turning accumulated knowledge into system changes is the upgrade loop: [[WS-004-ingest-and-upgrade]] (scoped, one source) and [[WS-003-workspace-upgrade]] (full sweep).

## Inputs (two ways in)

1. **A YouTube URL in chat.** Fetch the transcript first (see below), then continue from step 3.
2. **A file dropped in `Intake/`.** On "process the inbox," Dispatch auto-detects: long-form external content (transcript, article, doc, course notes) routes here; short personal content (braindump, screenshot, voice memo) routes to Capture instead. Dispatch states its read; the owner can override. For a non-YouTube article URL with no fetcher, hand the fetch to **Tooling** (it owns the connection layer), then resume here with the text.

### Fetching a YouTube transcript

```bash
python3 Operations/scripts/fetch-transcript.py "<youtube-url>"
```
It shells out to `yt-dlp`, pulls metadata + English captions, cleans the VTT, and writes an archive-ready markdown file. It prints a final `RESULT <json>` line with the output path (`out`), `slug`, `title`, `duration`, `chapters`. Read the file at `out`, then continue from **step 3** (already cleaned, skip step 1). If `chapters` is high and the video is long (~60 min / 4+ chapters), do step 2 (chunk) first.

Failure exits (reason to stderr): `2` = yt-dlp missing (`brew install yt-dlp`), `3` = bad/private URL, `4` = no English captions (ask the owner to paste a transcript). On any of these, abort cleanly and tell the owner. Never leave a half-ingested source in the wiki.

## Where things land

- **Raw source** -> `Wiki/sources/YYYY-MM-DD-<slug>.md` (verbatim, citable). Append a row to [[sources/INDEX|the sources registry]].
- **Processed summary** -> `Wiki/sources/processed/YYYY-MM-DD-<slug>.md` (one page: what this source argued, in context, linking out to where each insight went). Never restate the facts: link to them.
- **Insights** -> the best-fitting `Wiki/<area>/` note. If no area fits, create one (see step 5).
- **Candidates** -> [[recommendations]], [[tool-candidates]], [[initiative-candidates]] in `Wiki/RnD/` at 🟡 unreviewed.
- **Creators** -> [[people-to-follow]] at 🟡 unreviewed.

## Recognized source types

- **Transcripts.** YouTube videos, talks, podcasts, course recordings.
- **Articles.** Blog posts, news, long-form web writing.
- **Docs.** Reports, PDFs, course notes, documents dropped in `Intake/`.
- **Email / inbox research.** When you deliberately analyze a batch of email threads to extract knowledge and update canonical docs (not routine triage), the thread corpus (or its representative export) is the raw source -> `sources/`; the synthesis is the processed summary -> `sources/processed/`; findings distribute to canonical notes. Routine hourly triage keeps its own operational logs and never creates source files.

## Steps

### 1. Clean (if the source is a raw transcript)
Strip timestamps, WEBVTT headers, filler words, duplicate blank lines, single-speaker labels. Do **not** summarize. Token efficiency only. (Cheap-model work.)

### 2. Chunk (only if very long, ~60 min / 4+ chapters)
Split by chapter headings into `<slug>-ch01.md`, etc. Run steps 3-7 per chunk in sequence.

### 3. Archive the raw source
Write the cleaned source to `Wiki/sources/YYYY-MM-DD-<slug>.md`, keeping Description + Transcript. Date = publish date if known, else ingest date.

### 4. Write the processed summary
Write `Wiki/sources/processed/YYYY-MM-DD-<slug>.md`: a tight synthesis of what **this** source argued, in context. As you route insights in step 5, add a "Where it landed" list of `[[wikilinks]]` to the notes/queues each insight went to. The summary frames and links; it does not duplicate the facts (SSOT).

### 5. Extract and route insights to the best-fit area
Pull only what is **new and non-obvious**. Route each insight to the **best-fitting** `Wiki/<area>/` note (for example work, health, money, learning, growth, ...). The old fixed table is a hint, not a cage: pick the closest real home.

**If no existing area fits** (e.g. automotive, marketing, coding): create it, following [[GL-005-area-promotion]]'s procedure, but in **create-and-report** mode (GL-005's ingest exception): create `Wiki/<slug>/`, assign a Lucide icon in `.obsidian/plugins/obsidian-icon-folder/data.json`, write the `<slug>.md` hub (which doubles as the area's agent-retrieval index), add the dashboard `KEY_ELEMENTS` slug, update `Wiki/INDEX.md`, then **report** the new area to the owner (keep / rename / merge). Do not wait for approval to create; do surface it.

### 6. Route candidates to R&D
- "X is better than Y" / switch call -> [[recommendations]] (🟡 unreviewed)
- A tool / repo / plugin / MCP worth installing -> [[tool-candidates]] (🟡 unreviewed). Search the queue and the wiki for it first to avoid dupes.
- A project / venture idea -> [[initiative-candidates]] (🟡 unreviewed). Check existing Projects first.
- A reusable workflow/recipe -> do **not** auto-write an SOP. Flag it in the report as a proposed SOP/Workflow.
- A universal rule (every session) -> flag for `AGENTS.md` / `CLAUDE.md`. **Never auto-write these.**

### 7. Capture the creator
If the source has a notable creator/author, add or update them in [[people-to-follow]] (🟡 unreviewed) with handle/channel if findable. Skip if it is anonymous or already listed.

### 8. Check for conflicts before writing
Before writing an insight, read the destination note. A conflict = the new content contradicts an existing claim or substantially overlaps with different framing. If conflict: hold it for the report, do not write it. Write all non-conflicting insights normally. Respect [[GL-002-frontmatter-conventions]] and SSOT.

### 9. Register and report
- Append a row to the [[sources/INDEX|sources registry]]: date | source | one-line headline | pages updated.
- Report to Dispatch: raw + processed files written, notes updated (and any **new area created**), R&D items added (by queue), people-to-follow added, and any conflicts (numbered, existing-vs-new quote) for the owner to resolve.

## Conflict resolution (if the owner replies)
- `keep old` / `keep new` (replace verbatim, preserve context) / `merge` (synthesize into one tight paragraph in the note's voice) / custom. Note the resolution in the session log.

## Guardrails
- Never auto-write to `AGENTS.md`, `CLAUDE.md`, or a new SOP/Workflow/Guideline. Those are flagged, not auto-applied.
- Never auto-install a tool. Candidates are review-only (🟡).
- New **areas** may be auto-created (create-and-report); new **specialists/SOPs/Workflows** may not: those are proposed via the upgrade loop.
- Any wiki the owner keeps outside AIOS is read-only; this SOP writes to AIOS only.

## Cross-references
- [[Agents/Curate/AGENTS]] - owner.
- [[sources/INDEX]] - raw archive + registry. `sources/processed/` holds the summaries.
- [[RnD/INDEX|R&D]], [[recommendations]], [[tool-candidates]], [[initiative-candidates]], [[people-to-follow]] - the review queues.
- [[WS-004-ingest-and-upgrade]], [[WS-003-workspace-upgrade]] - the upgrade loop that consumes R&D.
- [[GL-005-area-promotion]] (create-and-report exception), [[GL-002-frontmatter-conventions]], [[GL-001-file-naming-conventions]].
