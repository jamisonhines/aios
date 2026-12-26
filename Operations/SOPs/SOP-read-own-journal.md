# SOP - Read Your Own Journal

- **Owner:** any specialist agent at dispatch
- **Triggered by:** receiving a brief from Dispatch, before starting work
- **Output:** prior learning loaded and explicitly named in the report back to Dispatch
- **References:** [[SOP-write-journal-entry]]

## Purpose

Continuity for the assignee. Your journal is what you've already learned that future-you will want to reuse. Reading it before starting work is how you avoid relearning lessons you already paid for. The cost is 30 seconds. The cost of skipping it is repeating mistakes the previous you wrote down.

## When to call

- Every time Dispatch briefs you, before you start working.
- When you're about to do something that pattern-matches an old situation, even if you already loaded priors earlier in the run.

**The trigger is the brief, not a task file.** Most dispatches arrive as prose with no task file at all. If you wait for a task file, this SOP never fires. Start from step 1 and treat step 0 as a bonus when a task file happens to exist.

## Steps

### 0. If a task file exists, read what its creator pre-loaded for you

Only when Dispatch handed you a task file. Read the `linked_journal_entries` array in frontmatter: the creator already identified entries they think are relevant. Read those in full, and treat any entries Dispatch named in the brief itself the same way.

```bash
TASK="Operations/tasks/in-progress/<id>-<slug>.md"
awk '/^linked_journal_entries:/' "$TASK"
```

For each basename listed, find and read:

```bash
ME="<Your Name>"
for entry in <basenames>; do
  cat "Agents/${ME}/journal/${entry}.md"
done
```

If there is no task file, or the array is empty, that is the normal case. Go to step 1.

### 1. List your most recent entries

```bash
ls -t "Agents/${ME}/journal/" 2>/dev/null | grep -v '^_template' | head -10
```

Read the titles (the `# ...` line) and the `## What I learned` section of each. 30-second skim. This catches recent lessons Dispatch might not have known about.

### 2. Match by tag against the brief

Pull the working tags out of the brief itself: the systems, tools, properties, and file paths it names. Then:

```bash
BRIEF_TAGS="<tag1> <tag2> <tag3>"
for tag in $BRIEF_TAGS; do
  grep -lE "tags:.*\b${tag}\b" "Agents/${ME}/journal/"*.md 2>/dev/null
done
```

For every match not already read: read the entry in full.

### 3. Match by topic

If the brief contains a keyword that matches an existing journal entry's `topic:` field, read that entry.

```bash
grep -liE "^topic: <topic-keyword>" "Agents/${ME}/journal/"*.md
```

### 4. Note what's missing

If the brief is in a domain where you have NO journal entries yet, that's signal. You're about to do something for the first time (or for the first time you're capturing). Make a mental note: write a journal entry at close if you learn something durable.

### 5. Carry priors into the work - visibly

Name the priors you're carrying, in your report back to Dispatch:

```
priors loaded: [[2026-05-09-tauri-appimage-vs-deb]] applies; [[2026-04-12-rust-toolchain-pinning]] also applies
```

If nothing matched, say so: `priors loaded: none`. Both are useful. A `none` on work you have done before is a signal that a lesson never got captured.

If a task file exists, append the same line to its `## Updates`:

```
- 2026-05-10 09:18 (tooling) - priors loaded: [[2026-05-09-tauri-appimage-vs-deb]] applies; [[2026-04-12-rust-toolchain-pinning]] also applies
```

This makes the run auditable. If you skipped a relevant prior and made a mistake, the absence is visible in what you reported. Anyone reading it later knows what you knew when you started.

## Anti-pattern: read-everything-every-time

If your journal grows past ~50 entries, don't read every entry every time. Step 0 (pre-loaded priors) + 1 (10 most recent) + 2 (tag match) + 3 (topic match) cuts it. The full archive is searchable when you need it.

## Worked example

Tooling, briefed by Dispatch: "codesign the Tauri app for Windows in CI." Working tags: `tauri, windows, codesign, ci`. No task file.

Step 0 - Dispatch's brief named `[[2026-04-15-tauri-v2-capabilities-default]]` as a prior. Tooling reads it in full.

Step 1 - recent entries:

```
2026-05-09-tauri-appimage-vs-deb.md
2026-05-04-rust-toolchain-pinning.md
2026-04-28-mac-notarytool-vs-altool.md
```

Tooling skims titles. The notarytool one and the toolchain-pinning one stand out.

Step 2 - tag match for `tauri`:

```
.../2026-05-09-tauri-appimage-vs-deb.md   (already read)
.../2026-04-28-mac-notarytool-vs-altool.md
.../2026-04-15-tauri-v2-capabilities-default.md   (already read)
```

Tooling reads the notarytool one. The "When does NOT apply" section says ignore for Windows. Good. Saved a wrong path.

Step 4 - no prior Windows-codesign entry exists. Note to self: journal at close.

Step 5 - opens the report back to Dispatch with:

```
priors loaded: [[2026-04-15-tauri-v2-capabilities-default]] (capabilities convention applies); [[2026-04-28-mac-notarytool-vs-altool]] (Mac-only - does NOT apply for Windows). No prior Windows-codesign entry; will journal at close if I learn something durable.
```

Then starts the work.

## Common mistakes

- Skipping this step because "I just want to start." 30 seconds saves 30 minutes.
- **Waiting for a task file.** This was the failure mode that kept every journal but one empty through mid-2026: the SOP keyed off `linked_journal_entries`, and not one task ever populated it. The brief is the trigger. A dispatch with no task file still fires this SOP.
- Reading only by recency, not by tag or topic. The relevant entry might be three months old.
- Reading old entries and silently using them without naming the priors. If you're going to follow a journal entry's advice, name it in your report. Audit trail.
- Forgetting to journal new lessons at the end of the run. The journal is a feedback loop. Read AND write.
