# WS-003 - Workspace Upgrade (audit -> plan -> apply)

**Owners:** Curate (primary executor of the audit) + Dispatch (plans, routes, and orchestrates the apply) + the relevant specialist per change (Tooling for tool installs, Recruit for contract changes, etc.). **Triggered by:** natural language to Dispatch (see trigger table below) or run end-to-end on demand.

The back half of the knowledge-to-system loop. [[SOP-ingest-source]] is the front half: it turns external sources into wiki notes and parks tools/ideas/recommendations in review queues. **This Workflow turns that accumulated knowledge into actual system changes** - it audits the AIOS against what the wiki now knows, proposes specific edits, and applies the approved ones.

Adapted from an earlier "Workspace Upgrade" pipeline kept outside AIOS, retargeted to AIOS-native targets (`AGENTS.md`, the Operations layer, agent contracts) and AIOS guardrails.

## When to run it

- A batch of sources has been ingested and the review queues have grown.
- It's been a while and you want to know whether the system has drifted from what the wiki says.
- Right after a big restructure, to catch stale references.
- **Quarterly, at minimum:** the learning loop and the close-session protocol drift silently otherwise. An audit that goes too long without a look can find a write-only friction log, or a nudge nobody has checked, that no audit ever looked at.

Three stages, run in order. Each is a separate trigger so you can stop and review between them. **The apply stage is gated** - it never runs without your explicit go-ahead.

```mermaid
flowchart LR
    A[Sources ingested\nvia SOP-ingest-source] --> B[Stage A: Audit\nCurate]
    B -->|audit-findings.md| C[Stage B: Plan\nDispatch]
    C -->|upgrade-plan.md| D{You approve}
    D -->|yes| E[Stage C: Apply\nDispatch + specialists]
    D -->|edit/skip| C
    E --> F[Session log + queues updated]

    style A fill:#000,color:#fff,stroke:#fff,stroke-width:2px
    style B fill:#000,color:#fff,stroke:#fff,stroke-width:2px
    style C fill:#000,color:#fff,stroke:#fff,stroke-width:2px
    style D fill:#000,color:#fff,stroke:#fff,stroke-width:2px
    style E fill:#000,color:#fff,stroke:#fff,stroke-width:2px
    style F fill:#000,color:#fff,stroke:#fff,stroke-width:2px
```

## Trigger table

| User says (or implies) | Stage |
|---|---|
| "audit the workspace", "run a workspace audit", "check the system for drift" | **A - Audit** |
| "generate workspace upgrade plan", "plan workspace upgrades", "what should we change" | **B - Plan** |
| "apply workspace upgrades", "apply the plan", "make the approved changes" | **C - Apply** (gated) |
| "run a full workspace upgrade", "do the whole upgrade loop" | A -> B, then stop at the approval gate before C |

Pattern-match intent, not literal strings. Triggers are case-insensitive.

## Staging area

Intermediate artifacts live in `Operations/upgrade/` (deterministic paths so each stage finds the prior stage's output):

- `Operations/upgrade/audit-findings.md` - Stage A output, Stage B input.
- `Operations/upgrade/upgrade-plan.md` - Stage B output, Stage C input.

Both are overwritten each cycle. Stage C deletes `upgrade-plan.md` after applying and records the cycle in the session log, so the staging area never accumulates stale plans.

---

## Stage A - Audit (owner: Curate)

Assess the current AIOS against what the wiki now knows, and write a findings report. Read-only on the system: the audit proposes nothing, it only flags.

**Read the knowledge base** (what the system *should* reflect):
- The `Wiki/` folders that hold what you have learned about working with AI and agents: their hub notes and the pages they link. Folder names differ per instance; start from `Wiki/INDEX.md`.
- The hub notes for any other area the audit covers, and the pages they link.
- The R&D queues: `Wiki/RnD/recommendations.md`, `Wiki/RnD/tool-candidates.md`, `Wiki/RnD/initiative-candidates.md`, `Wiki/RnD/people-to-follow.md` - surface every item at 🟡 unreviewed.
- The processed summaries in `Wiki/sources/processed/` - what recent sources argued, in case a learning has not yet reached a surface.

**Read the system** (what *is* reflected):
- Root `AGENTS.md` and root `CLAUDE.md`.
- Every agent contract: `Agents/*/AGENTS.md` and `Agents/agent-index.md`.
- The Operations layer: all `SOPs/`, `Workflows/`, `Guidelines/` (and their `INDEX.md` hubs).
- The learning loop and session protocol: `Operations/learning/` (friction-log size and sig index, roster-gaps, LESSONS), the newest `Operations/learning/scans/*-review-queue.md` (recurrence rate, reopened sigs), `.claude/commands/close-session.md` and any host mirrors of it, and the memory index size (`wc -c` of the auto-memory index, against its cap). Flag: a lesson that keeps reopening, a log nobody reads, a mirror that has drifted from its source.

**Run the structural validator** (it already does the mechanical checks):
```bash
bash validation-script.sh .
```
Fold its failures/warnings into the findings.

**Flag, per area** (first match wins, one finding per issue):

1. **Knowledge not yet applied** - a pattern/rule in the wiki that no contract, SOP, or Guideline reflects (e.g. an `agent-patterns.md` technique no specialist uses).
2. **Unreviewed queue items** - each `unreviewed` recommendation / tool-candidate / initiative, surfaced as a finding for the owner to triage.
3. **Cross-contract consistency** - an `Agents/*/AGENTS.md` that contradicts root `AGENTS.md`, a sibling contract, or a Guideline.
4. **Stale references** - any SOP/Workflow/contract pointing at a moved or deleted path, an old folder name (`Personal/`, `CRM/`), a retired skill, or a model ID that no longer matches the model table.
5. **Coverage gaps** - a recurring multi-agent pattern visible across session logs that has no Workflow yet; a recurring single-agent procedure with no SOP.
6. **Structure** - orphaned files, missing `INDEX.md` entries, broken `[[wikilinks]]`, frontmatter or naming violations (per [[GL-001-file-naming-conventions]], [[GL-002-frontmatter-conventions]]) not already caught by the validator.
7. **SSOT drift** - the same fact written in two places (one should link to the other).

Write findings to `Operations/upgrade/audit-findings.md`:

```markdown
# Workspace Audit - [date]

## Findings

### [area]
**Gap/Issue:** [one sentence]
**Where:** [file or location]
**Recommendation:** [one sentence - what to do about it]

## Clean - No Issues
[areas reviewed with nothing to flag]
```

Report to Dispatch: count of findings by area, plus the count of unreviewed queue items. Then: "Run `generate workspace upgrade plan` to turn these into specific proposed changes."

---

## Stage B - Plan (owner: Dispatch)

Turn findings into specific, paste-ready proposed changes. Nothing is written to a real target file in this stage.

**Route every finding by what surface must change for it to matter** (one home each: SSOT):

| The learning is about… | Lands in… | Apply rule |
|---|---|---|
| A fact / reference | a **Wiki note** (best-fit area) | auto-write |
| Something to install / do / switch | an **R&D queue** item | auto-queue, 🟡 |
| A universal rule everyone follows | a **Guideline** (`GL-*`) | propose |
| A better / new recurring procedure | an **SOP** (edit existing, or propose new) | edit / propose |
| A better / new multi-agent flow | a **Workflow** (`WS-*`) | propose |
| One specialist's behavior | that agent's **contract** or **journal** | edit (journal default) |
| The canonical shape of an entity | a **Template** (mirrors the Guideline) | edit, after the Guideline |
| A whole capability / role the team lacks | a **new specialist** (proposed hire → Recruit + `SOP-001`) | propose, gated |

Agents do not live-read the wiki: they read their contract (every run), Guidelines/SOPs (on invoke), and their journal (before work). So a learning that should change behavior must be promoted to a contract, journal, Guideline, SOP, or Workflow: a wiki note alone changes nothing. The journal is the lightest agent-facing target; prefer it for "when this applies" habits.

1. Read `Operations/upgrade/audit-findings.md`.
2. Re-read the destination files the findings point at (so proposed text matches their voice and current state).
3. For each finding worth acting on, write the exact change. Write `Operations/upgrade/upgrade-plan.md`:

```markdown
# Workspace Upgrade Plan - [date]

## Recommended Changes

### [target file] - [section]
Priority: high / medium / low
Owner: [Dispatch / Tooling / Recruit / Curate]
> [exact text to add or replace, as it will appear in the file]

## No Action Needed
[findings reviewed but already covered, or not worth a change]
```

**Planning rules (AIOS guardrails):**
- **`AGENTS.md` and `CLAUDE.md` are flag-only.** For a finding that touches either, write `FLAG: [reason]` instead of change text. Never propose auto-edits to the root contracts - the owner edits those himself.
- **New SOPs / Workflows / Guidelines are proposals, not auto-writes.** If a coverage gap warrants one, describe it under Recommended Changes with `Owner:` and a one-line spec - do not draft the full file here. The owner confirms before Curate/Dispatch authors it (per [[GL-005-area-promotion]]'s "propose then create" pattern).
- **Tool installs stay review-only.** A tool-candidate becomes a plan item that says "install via Tooling on approval" - never an auto-install.
- **Agent contracts (`Agents/*/AGENTS.md`), SOPs, Workflows, Guidelines, and Templates are fair targets** for paste-ready replacement text when a finding is concrete (stale path, contradiction, model ID).
- **Agent journals are a first-class target.** For a learning that should change how one specialist works "when X happens," propose a journal entry under `Agents/<name>/journal/` (per [[SOP-write-journal-entry]]) instead of a heavier contract edit.
- **Role-sized gaps propose a hire.** When a finding reveals a whole capability the team lacks (e.g. a corpus exists but no specialist wields it), write a plan item `Owner: Recruit` proposing the hire via [[SOP-001-how-to-add-a-new-specialist]]. Proposed, never auto-created; gated on the owner.
- Only include changes with clear, specific text or a clear owner + spec. No vague suggestions.

Report to Dispatch: count of proposed changes by priority and owner, and how many findings need the owner's input (FLAG items, new-file proposals, tool installs). Then: "Review `upgrade-plan.md`. Reply `apply workspace upgrades` to apply, or tell me what to cut/edit first. Delete any item from the plan to skip it."

---

## Stage C - Apply (owner: Dispatch, routes to specialists) -- GATED

**Never runs without the owner's explicit go-ahead** ("apply workspace upgrades" / "apply the plan"). The plan file is the approval surface: whatever survives in `upgrade-plan.md` is what gets applied.

1. Read `Operations/upgrade/upgrade-plan.md`.
2. For each item, route to its `Owner` and apply the change exactly as written to its target file. Dispatch applies Operations/contract edits directly; Tooling runs any approved tool install; Recruit handles contract additions that are really new specialists.
3. **Skip and re-surface** any item still marked `FLAG:` - those need the owner, not auto-apply. List them back to him.
4. For applied tool-candidates / recommendations / initiatives, update their `Status:` line in the queue file (`unreviewed` -> `installed` / `applied` / `planning`).
5. Run `bash validation-script.sh .` - confirm 0 failures before declaring done.
6. Write a session-log entry (per the [[SOP-write-session-log]] schema) capturing what changed, against which findings. This replaces the earlier version's single `log.md` line - AIOS records cycles in session logs.
7. Delete `Operations/upgrade/upgrade-plan.md` (cycle complete; `audit-findings.md` may stay for reference until the next audit overwrites it).
8. Report: "Applied [N] changes. [M] FLAG items still need you: [list]. Validation clean."

**If validation fails after apply:** stop, report which change broke it, and offer to revert that one item. Never leave the vault in a failing state.

---

## Guardrails (whole workflow)

- The audit is read-only; the plan writes only to the staging area; only Stage C touches real targets, and only after the gate.
- Root `AGENTS.md` / `CLAUDE.md` are never auto-edited - flagged for the owner.
- New SOPs/Workflows/Guidelines and tool installs are proposed, never auto-created/installed.
- Any wiki the owner keeps outside AIOS is out of scope: this Workflow reads and writes AIOS only.
- Honors [[GL-001-file-naming-conventions]] and [[GL-002-frontmatter-conventions]] for anything it writes.

## Cross-references

- [[SOP-ingest-source]] - the front half (sources -> wiki + queues). This Workflow consumes its review-queue output.
- [[WS-004-ingest-and-upgrade]] - the quick-win sibling: ingest one source + a scoped upgrade pass on just that source. WS-004 reuses this Workflow's Stage B format and Stage C apply mechanics, and hands its routine (non-high-priority) queue items off to this Workflow's next full sweep.
- [[RnD/INDEX|R&D]] - [[recommendations]], [[tool-candidates]], [[initiative-candidates]], [[people-to-follow]] - the queues the audit triages.
- [[SOP-write-session-log]] - Stage C records the cycle here.
- [[GL-001-file-naming-conventions]], [[GL-002-frontmatter-conventions]], [[GL-005-area-promotion]].
- [[Agents/Curate/AGENTS]] (audit owner), [[Agents/Dispatch/AGENTS]] (plan + apply orchestration).
