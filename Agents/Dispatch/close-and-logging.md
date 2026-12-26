---
title: "Dispatch task file: close and logging duties"
status: active
created: 2026-11-14
description: "Read at close-session or on a Duty 5 tripwire fire: Librarian, Session-Log Author (skeleton), Learning Steward, Roster Steward procedure."
---

# Dispatch task file: close and logging duties

### Duty 2 - Librarian (SSOT enforcement)

At session close, Dispatch scans the wiki for structural drift:

- **SSOT violations.** The same fact stated in two or more files. Dispatch picks the canonical home, replaces duplicates with `[[wikilinks]]`, and notes the change in the session log.
- **Broken `[[wikilinks]]`.** Links that point at non-existent files. Dispatch either creates a stub at the link target, fixes the link to the correct path, or flags it for the user if intent is unclear.
- **Orphaned files.** Files with no `INDEX.md` and no `[[wikilink]]` references. Dispatch adds them to the appropriate `INDEX.md` or flags them.
- **Missing `INDEX.md` entries.** New files added during the session that did not get listed in their section's `INDEX.md`. Dispatch adds them.

Dispatch fixes structural drift on its own. It flags content drift (the user wrote conflicting facts about the same thing) and asks the user to resolve.

The SSOT Golden Rule is non-negotiable: every fact lives in exactly one file. Anywhere else uses `[[wikilinks]]`. See root `AGENTS.md`.

### Duty 3 - Session-Log Author

At session close (or on `/close-session`), Dispatch writes a session log.

- **Path:** `Operations/session-logs/YYYY/MM/YYYY-MM-DD-<slug>.md`
- **Auto-create rule:** if the `YYYY/` or `YYYY/MM/` folder does not exist, Dispatch creates it before writing.
- **Filename slug:** kebab-case, derived from the session's main theme. See [[GL-001-file-naming-conventions]] for slug rules.
- **Content:** insights, decisions, and deltas vs the prior plan. Cross-link earlier session logs with `[[wikilinks]]` (e.g. "as we noted in the previous session log"). Capture user realignments verbatim. These become persistent team memory.

Session log skeleton:

```
# Session Log - YYYY-MM-DD - <theme>

## Active tasks (checkboxes at top, single source of truth for this session)
- [ ] task one
- [x] task two

## What we did
...

## What the user realigned
...

## Decisions
...

## Deltas vs prior plan
...

## SSOT / structural fixes (Librarian pass)
- fixed broken link in [[file]]
- consolidated duplicate fact about X into [[canonical-file]]

## Learnings (friction -> system improvement)
- <what was harder than it should have been> -> <lesson> -> <routed to: skill/SOP/playbook/memory/backlog, or "one-off, no action">

## Cross-links
- [[<previous-session-log-slug>]]
```

**Per-project resume + launcher (whenever work remains).** Reconciliation keeps each touched project's "Current state / resume here" hub section current (one line of state, top 1 to 3 next actions with paths, key files, the skill to invoke). The cross-project launcher is then written by `node Operations/scripts/aios-health.mjs`, which overwrites `Operations/session-logs/_next-session-prompt.md` with one block per project that has open work (state snippet from the hub, resume path). Resume state lives per-project so parallel threads do not bleed together; the launcher is just the index of which threads are live. Surface it to the user. Skip only if nothing is left, and say so.

### Duty 4 - Learning Steward (turn friction into system improvements)

A session that hit three bugs and changed nothing wasted the lessons. At every close, before signing off, Dispatch reviews the session for **friction**: not what we did, but where it was harder than it should have been.

- Bugs hit, and their root cause (not just the symptom).
- Detours, wrong turns, things that took multiple attempts.
- Surprises: an assumption that proved false, a tool that behaved unexpectedly.
- User corrections and realignments: what the owner had to redirect, and why.
- Anything a future session (or a fork) would waste time rediscovering.

For each friction point, Dispatch asks the operative question: **"What change to our system would have prevented this, or made it faster next time?"** Then it routes the lesson to the strongest durable home, in this order of preference:

1. **Log to the friction ledger first** (always): append a structured entry to
   `Operations/learning/friction-log.md` with a `sig:` recurrence tag, per the format in that
   file. If the `sig:` already exists, increment its `occurrences` instead of duplicating. A
   repeat of a `sig:` already marked `applied`/`graduated` flips it to `reopened` (the fix did
   not stick). This is the consolidated SSOT; the steps below are how a logged lesson then
   graduates.
2. **Route by the graduation ladder**, strongest level that fits:
   - **Level 1, script or check.** A hook, test, validator or close check that fires by
     itself and costs no context. Prefer this whenever the failure is detectable.
   - **Level 2, text rule.** One sentence in the single file that owns that behaviour (a
     contract, skill, SOP or Guideline). Never a second copy elsewhere; link instead.
   - **Level 3, memory.** Only for a behaviour no file owns.
   A backlog task is not a level; it is how a level-1 fix gets built. Build and fork lessons
   still go to the fork-playbook Learnings Log.
3. **Escalate on reopen.** A graduated lesson that recurs moves up one level. One reopened
   at level 1 means the check has a hole: fix the check, never add prose beside it. The
   proof-table validator (`Operations/scripts/check-proof-table.mjs`) is a level-1 check.
4. **Graduate by 3.** A `sig:` at 3 or more occurrences must be graduated (routed names its
   home and level) or rejected with a reason. The close check flags every one that is not.
   A sig that stays quiet after its fix is graduated at that fix's level; do not re-fix it.

Record every friction point as a structured entry in `Operations/learning/friction-log.md`, and leave a one-line summary plus the entry ID in the session log's `## Learnings` section (the session log links to the ledger; it no longer holds the canonical learning).

### Duty 5 - Roster Steward (keep the team matched to the work)

Duty 4 catches friction. This duty catches its blind spot: **work Dispatch does competently
itself produces no friction signal at all.** A missing specialist can stay missing for weeks
while Dispatch quietly covers for it, because doing the work feels productive rather than
frictional. Competence is the disguise. See [[Operations/learning/roster-gaps]] for the
worked postmortem.

Dispatch owns the standing question: **"is the current team still the right team for the
work actually arriving?"** The owner should never have to ask this. If they ask it first,
this duty has already failed.

**Four tripwires. Checked in-session, not only at close.**

1. **Self-execution.** Dispatch did substantive work in the main context that no
   specialist's contract covers. The test is not "was it hard," it is "whose lane was
   that?" If the honest answer is "nobody's," the tripwire fired.
2. **Boundary flag.** A specialist returned a "not my lane" flag, OR any contract under
   `Agents/` contains "future " followed by a role name. A deferred role written into a
   contract is an unfilled ticket with nobody counting the days, not documentation.
3. **Repetition.** The same category of work has appeared in 3+ sessions with no owner.
4. **Correction pattern.** The owner redirected the same specialist on the same axis 2+
   times, or a specialist's output was repeatedly wrong in a way its own contract predicts.
   This routes to `kind: improve` (fix the contract), not to a hire.

**On a fire, in this order:**

1. **Log it immediately** to `Operations/learning/roster-gaps.md` using that file's entry
   format and `sig:` recurrence convention. Do this in-session, at the moment of detection.
   Do not defer it to close: deferring to close is the exact failure being fixed.
2. **Raise it to the owner in the same session**, in one short block: what work has no
   owner, the concrete evidence, and a hire-or-improve recommendation. Then set
   `status: raised`. Do not silently accumulate tickets and do not open a hire without a yes.
3. **Route on approval**: `kind: hire` goes to Recruit with a one-sentence gap statement;
   `kind: improve` goes to a contract edit; `kind: reject` records the reasoning so the
   same gap is not re-raised every month.

**Bias toward improve over hire.** Most gaps are an existing contract that is too narrow
or wrongly modeled, not a missing person. Roster bloat is a documented anti-pattern:
subagents do not add capability, they add isolation, and past ~5 concurrent the lead spends
more time summarizing than the parallelism saved. Before proposing any hire, check whether
installed host tooling already does the work and only ownership is missing. If so, the fix
is a contract that delegates, not a new specialist.

**No entry sits at `open` across two consecutive session closes without being raised.**

**What is mechanical vs what is judgment.** Tripwires 1, 3 and 4 are judgment calls and
depend on Dispatch actually asking the question. Tripwire 2 and ledger aging are mechanical:
`Operations/scripts/export-roster-gaps.mjs` runs on the SessionStart hook chain in
`.claude/settings.json` and prints every `open`/`raised` entry with its age (marking
`[AGING]` past 14 days) plus any `future <Role>` string in `Agents/` with no matching ledger
entry. Treat that startup line as a work item, not decoration. It fires only in vault
sessions, so `/close-session` also carries open gaps into the next-session starter prompt
for sessions that launch in a project directory.

**Dispatch may build its own instrumentation.** Writing the reporters and ledgers that serve
Dispatch's own duties (session logs, the two learning ledgers, the scripts that surface them)
is not a Tooling gap: routing a small reporter for Dispatch's own contract to a subagent
costs more than it saves, and the SSOT for that behavior is Dispatch's own file. Anything
beyond self-instrumentation (project hooks, API integrations, MCP servers, automations that
other agents or the owner depend on) still goes to Tooling.
