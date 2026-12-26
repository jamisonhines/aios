---
id: GL-011
title: Session coordination
status: active
created: 2026-08-28
applies-to: every agent and host working a participating project
---

# GL-011 - Session coordination

Multiple sessions need shared state to avoid duplicate work, collisions and repeated questions. Files are canonical; live messaging negotiates collisions.

## Adoption

**Two independent levels. Adopt either without the other**. The three files solve two unrelated problems, and bundling them behind one
switch slowed adoption.

### Level 1, memory across time (`decisions.md` + `questions.md`)

**The problem:** a later session re-asks something the owner already ruled on, or re-litigates a
settled decision. This happens even when sessions never overlap, so it has nothing to do with
concurrency.

**Who adopts:** any project worked across multiple sessions.

**To adopt:** copy the `decisions.md` and `questions.md` templates below into `Projects/<slug>/`.
That is the whole cost. No claim, no ledger, no branch bookkeeping.

### Level 2, concurrency (`work-ledger.md`)

**The problem:** two sessions writing the same files at the same time.

**Who adopts:** only a project with concurrent sessions.

**Do NOT roll this out broadly.** A claim protocol on a project that never has two live sessions
fires constantly and prevents nothing, which is the same error corrected on
`context-budget-guard.py` (measured 54% fire rate against a 5% harm rate) the same day this was
unbundled. Adopt level 2 when a project first has two sessions live at once, not before.

**To adopt:** copy the `work-ledger.md` template below into `Projects/<slug>/`, set `repo:` in its
frontmatter to the project's code repo (or remove it for non-code projects), and follow the claim
rules in the next section. Level 2 presumes level 1; the ledger's close obligations write to
`decisions.md` and `questions.md`.

### What the tooling considers "participating"

`coordination-report.mjs` and `aios-health.mjs` discover BOTH levels. Before 2026-09-17 discovery
keyed on `work-ledger.md` alone, so a level-1-only project was invisible and its open questions
silently dropped out of the report entirely.

Measured behaviour after the change, verified on a live project:

- **`open questions for the owner: N` is a PER-LEDGER-PROJECT line, not a global total.** It always
  was; it prints inside the per-ledger loop. A level-1-only project does not and should not
  change it.
- A level-1-only project with open questions gets ONE extra summary line at the end,
  `open questions (no ledger): <slug> <n>, <slug> <n>`. With zero open questions it prints
  nothing at all, so seeding a project costs no banner noise until it has a real question. The
  template's placeholder `Q-YYYY-MM-DD-NN` heading does NOT match the parser's date regex, so a
  freshly copied file counts as zero.
- It correctly produces no active-sessions line, no merge-queue line and no stale-claim check,
  because it has no ledger to read.
- `aios-health.mjs` runs `coord-old-open-question` against it and none of the four
  ledger-dependent rules.

**One deliberate asymmetry.** Ledger lines are filtered by cwd (a session inside a code repo sees
only that repo's ledger). The no-ledger questions line is NOT filtered, so it shows from any
session. That is intentional: a claim is repo-scoped, but a question for the owner is the owner-scoped,
and it is one compact slug-and-count line that stays silent until there is something to ask.

## Rules

**Claim before work.** Add your row to Active sessions BEFORE touching files: a meaningful session name in the Session column (e.g. `ops-invoice-docs`, never a random id), and in the Session id column your `BB_THREAD_ID` (`echo $BB_THREAD_ID`; `thr_` plus lowercase alphanumerics, stable across resume and restart) when you run inside bb. The thread id is MANDATORY in bb: the claim guard refuses a Write, Edit, MultiEdit or Bash that puts an `active` row keyed by your host name into a work-ledger.md, and its missing-claim message tells you to claim with the thread id. Use your host session name (e.g. `aios-8b`, as shown by `ListAgents`) only outside bb. Use the BARE id only: the claim gate matches the cell by exact value, so `aios-8b [1a2b3c]` does not count; when two live sessions share a short id, disambiguate in your session note, never in the cell. Include branch, worktree, write-set (files/dirs you will touch). One file, one owner. Update Last update as you go; flip State to `done` at close. State is machine-read as a closed set, exactly `active`, `done`, `blocked`, matched by exact value after stripping emphasis markup and at most one trailing punctuation character, never by a prefix or substring (bold or italic markup around the word is fine, e.g. `**active**`). Any value outside the closed set reads as invalid, not as active. Prose between rows is tolerated. The Active sessions table is ONE contiguous block: nothing else lives under that heading, ever. All handoff prose, findings, and warnings to future readers go under `## Session notes` instead, one `###` heading per session. Insert later paragraphs under YOUR OWN heading (before the next `###`), never by appending at end of file:
a session that added its note after yours turns an end-of-file append into a paragraph under its heading
(this has happened). At close, flip State to `done` (your last HAND edit of the ledger), then run
`ledger-hygiene.mjs --archive` and `--check` (see "Archive closed rows"), then run the
final coordination report from a shell whose cwd is the vault, not the repo: the claim gate keys on the shell
cwd and the command text, so a `done` row with a repo cwd blocks every Bash call, reads included.

**Host-name claims after a restart (sessions outside bb only).** Inside bb every claim is keyed by the thread id, which does not change on restart, so nothing needs updating. Only claims keyed by a host name (non-bb hosts) need updating. A resumed session can come back under a NEW host name (for example `host-a` becomes `host-b` after the machine restarts). Re-read your name from `~/.claude/sessions/*.json` (the entry whose `sessionId` matches `CLAUDE_CODE_SESSION_ID`) and update the Session id cell of every live row you own before any subagent writes to the repo, or the claim gate stops matching you.

**Overlap and clearance.** If your write-set overlaps an active claim, run `ListAgents` first. If the owning session id is listed, message it by name to negotiate. Clear another session's row, whether for overlap or because the claim is stale (24h without update), only after `ListAgents` shows its host name absent. For a `thr_` row, run `bb thread show <id> --json` instead. Its owner is absent only when the command confirms the thread is not found or `thread.archivedAt` is set. An unarchived thread remains an owner regardless of `thread.status`, including `idle`, `active`, or `error`; these rows are not clearable. An unavailable or ambiguous result is not proof of absence. Note the clearance and that check in your session log. The coordination report is derived from this ledger and is never evidence for editing it; a report line saying zero active sessions proves nothing about who is alive. A message never replaces a ledger update. (Decided by the owner 2026-09-02, after a live 14-hour session's row was cleared on a report reading.)

**Worktree home.** Put disposable worktrees in the code repository's `.worktrees/<name>` directory; host-managed worktrees are exempt. Remove clean, merged worktrees with `git worktree remove`, never force. Keep dirty or unmerged worktrees and explain why.

**Decisions.** Before asking the owner anything, grep `decisions.md`. Every ruling he makes gets a D-entry at close, with rejected alternatives. Superseded entries are never deleted; the new entry links the old.

**Questions.** A question the owner did not answer live goes to `questions.md` Open. He answers inline in Obsidian; sessions check for fresh answers at start, file decision-shaped answers into decisions.md, and move the Q-entry to Answered.

**Archive closed rows. The table is live state, not a history.** A done row never stays in the Active sessions table. At close, after flipping your row to
`done` (your last HAND edit of the ledger), run, from the vault root:

```
node Operations/scripts/ledger-hygiene.mjs --archive    # moves every done row plus its notes
node Operations/scripts/ledger-hygiene.mjs --check      # must exit 0
node Operations/scripts/coordination-report.mjs         # must be warning-free
```

`--archive` moves every `done` row (yours and any earlier session's) with its `### <session-name>`
subsections into `work-ledger-archive.md`, in the order copy, verify, remove, and is idempotent.
`--check` exits 1 listing any `done` row still in the table, and 2 when the parser flags the
ledger (a clean result would then mean nothing). Consequence for the close check: **your row is
expected to be GONE from the table and present in the archive**, not "still there and reading
`done`". `blocked` rows stay (the tool takes `--include-blocked` only for a deliberate,
owner-approved sweep). The tool refuses to run on a ledger the parser flags, because the
suspension rule above applies to archiving exactly as it applies to clearing. It reuses
`parseActiveSessions`; it contains no second parser.

**One line per live row.** A row in the Active sessions table is a claim, not a report. Keep the
Write-set cell and the Last update cell to a sentence each, about 300 characters for the whole
row. Findings, measurements, and handoff prose go under your `### <session-name>` heading in
Session notes, which the archive pass carries out with the row. Measured 2026-09-29: the 266-row
table was 377 KB, about 1.4 KB per row, because Last update cells held whole session reports.

**The archive is a separate FILE, deliberately, and must not become a section.** This is not a
style preference. `checkActiveSessionsAccounting` in `Operations/scripts/lib/coordination-accounting.mjs`
closes the Active sessions span at the first heading matching the landmark set
`{"Session notes", "Merge queue", "WIP rules"}`. A new `## Archived sessions` heading placed
anywhere above those would not close the span, so every archived row would be silently counted
back into the active table by both the parser and the independent oracle that is supposed to
catch exactly that class of error. A separate file cannot do this. No tooling reads the archive.

**The row travels WITH its Session-notes subsection.**

- When you archive a `done` row, also move its `### <session-name>` subsection out of
  `## Session notes` into the same `## YYYY-MM` block in `work-ledger-archive.md`, directly under
  the row. A row archived without its notes leaves the expensive half behind.
- A row with no matching subsection archives on its own, normally.
- Do not archive a subsection whose row is still `active` or `blocked`, for the same reason you
  do not archive the row.

**Slice on canonical headings BY NAME, never heading level.** Content headings inside Session notes and Merge queue are not section boundaries. Match the structural landmark names.

**Merge-first (WIP rules).** Max 3 concurrent build sessions per project. No new feature claim while more than 5 ready branches sit in the Landing order. Land before you launch.

**No dated handoff or starter-prompt files** for participating projects. The next-session starter prompt is composed from the hub's single resume block plus the ledger. The hub's "Current state / resume here" is overwrite-only, exactly one block.

## Templates

### work-ledger.md

````markdown
---
project: <slug>
convention: session-coordination v1
repo: <path or remove>
updated: <YYYY-MM-DD>
---

# Work Ledger

Claim before work. One file, one owner. A message never replaces a ledger update.

## Active sessions

| Session | Session id | State | Branch | Worktree | Write-set | Started | Last update |
|---|---|---|---|---|---|---|---|

Claim rules: add your row BEFORE touching files. Update Last update as you go. Flip State to `done` at close. State is a closed set, exactly `active`, `done`, `blocked` (emphasis markup tolerated, e.g. `**active**`, `_done_`); it is the ONLY machine-read cell, matched by exact value after stripping emphasis and at most one trailing punctuation character, never by a prefix or substring. Session id is required on every claim; use the identity and liveness rules in GL-011's "Claim before work" and "Overlap and clearance" sections. A row not updated for 24h is stale; clear it only after the applicable liveness check, with a session-log note. This table is ONE contiguous block; nothing else lives under this heading, ever. All handoff prose, findings, and warnings go under `## Session notes` instead.

## Session notes

One `###` heading per session named in the Active sessions table (or once closed). All handoff prose, nested tables, findings, and warnings to future readers live here, in any shape. No parser ever reads this section.

### <session-name>
(free-form notes)

## Merge queue

<!-- AUTO:BEGIN branch-inventory -->
(regenerated by Operations/scripts/branch-inventory.mjs; distrust after 24h)
<!-- AUTO:END -->

### Landing order

1. (ordered by the project's merge sessions)

## WIP rules

- Max 3 concurrent build sessions on this project.
- No new feature claim while more than 5 ready branches sit in the queue. Land before you launch.
- Stale claim: 24h without update, clearable only after GL-011's applicable liveness check, with a session-log note.
````

### decisions.md

````markdown
---
project: <slug>
convention: session-coordination v1
updated: <YYYY-MM-DD>
---

# Decisions

Append-only, newest first. Grep this file before asking the owner anything. Superseded entries stay; the new entry links the old.

### D-YYYY-MM-DD-NN Example title
- Decision: what was ruled
- Why: the reason given
- Rejected: the alternatives considered, or "not recorded"
- Supersedes: [[link]] or none
- Source: [[session log or handoff]]
````

### questions.md

````markdown
---
project: <slug>
convention: session-coordination v1
updated: <YYYY-MM-DD>
---

# Questions for the owner

## Open

### Q-YYYY-MM-DD-NN Example question
- Context: one line + [[link]]
- Asked by: <session name>, <date>
- Answer:

## Answered

(moved here with answer and date; decision-shaped answers cross-filed to decisions.md)
````

### work-ledger-archive.md

Created on first archive pass, not at adoption. No tooling reads it.

````markdown
---
project: <slug>
convention: session-coordination v1
archive-of: work-ledger.md
updated: <YYYY-MM-DD>
---

# Work Ledger archive

Closed session rows moved out of `work-ledger.md` so the live table stays readable. Append
under the month the rows were archived in. Never edited after the fact.

## YYYY-MM

| Session | Session id | State | Branch | Worktree | Write-set | Started | Last update |
|---|---|---|---|---|---|---|---|
````

## Automation

- `Operations/scripts/branch-inventory.mjs <slug>` regenerates the ledger's AUTO block from git.
- `Operations/scripts/ledger-hygiene.mjs --check | --archive` is the close-time hygiene gate described under "Archive closed rows". Tests: `Operations/scripts/tests/ledger-hygiene.test.mjs`.
- `Operations/scripts/coordination-report.mjs` prints active sessions, merge queue size, open questions, stale claims, and overlap warnings at session start. Both it and `aios-health.mjs` read `state`, via `lib/coordination-parse.mjs`'s `parseActiveSessions`: a row's State cell is matched against the closed set (`active`, `done`, `blocked`) by exact value, after stripping emphasis markup and at most one trailing punctuation character, never by a prefix. `isActiveStatus` (the old leading-word Status match) survives only as the fallback path for a ledger with no State column at all, i.e. a project not yet migrated off the old template without that column.
- **Seven loud channels, plus an accounting control.** `parseActiveSessions` surfaces six of them directly: unparsed table rows (`orphans`), malformed rows (`invalidRows`), rows with an invalid State value (`invalidStates`), a heading found mid-table that truncated the block (`headingTruncations`), a table with neither a State nor a Status column (`stateColumnMissing`), and the heading itself sitting somewhere a code fence makes ambiguous (`headingInFence`). A seventh, `findStrayClaimRows` in `lib/coordination-accounting.mjs`, scans the whole file for claim-shaped rows the parser's own span missed entirely, which closes the one shape none of the first six can see by construction: an intruding heading whose title is itself one of the section landmarks, which makes the parser's table-end and the accounting control's table-end agree with each other, wrongly, at the same line. `checkActiveSessionsAccounting` (same file) is the independent oracle behind all of this: it re-locates the Active sessions span itself and re-counts every `|` line inside it, then compares that count against what the parser says it accounted for, closing the span at the first heading matching the landmark set `{"Session notes", "Merge queue", "WIP rules"}`. Any future edit to this template's section names must update that landmark set in the same edit, or the control goes silently inert.
- **The rule that matters most when reading the report: when any of the seven channels is non-empty, or the accounting control fails to run or mismatches, the 24h stale-clear rule is SUSPENDED for that ledger, and `findOverlaps` output is a LOWER BOUND, not a count.** A row can be missing from an untrustworthy parse entirely, so silence from the stale-claims line or the overlap line proves nothing in that state; do not clear a claim or trust an "no overlap" read against a ledger the report has flagged.
- `aios-health.mjs` flags coordination drift (stale claims, stale AUTO stamp, old open questions) and reads the same seven channels and the same suspension rule.
- **Hook exit-code fact, measured, non-obvious.** A non-zero exit from a SessionStart hook suppresses that hook's stdout AND stderr from session context entirely; there is no residual mitigation. This is why `coordination-report.mjs` exits 0 with a louder banner when called in hook context (declared by the `--session-start-hook` flag, now passed in `.claude/settings.json`) and exits non-zero everywhere else: an unconditional non-zero exit would make the warning block go silent exactly when it fires.
- A scheduled daily brief, if your AIOS has one, can report open questions and merge queue size per participating project.

## Related

- [[GL-006-layer-boundaries]] (the ledger is project state, so it lives in Projects/)
- [[GL-004-task-resource-linking]] (tasks stay in Operations/tasks/; the ledger never becomes a task list)
- [[GL-011-traps-catalogue]] (8 ledger, claim, and resume failure modes, added 2026-09-25 during the memory-index prune)
