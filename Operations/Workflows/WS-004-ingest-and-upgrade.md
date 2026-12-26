# WS-004 - Ingest and Upgrade (one-shot: source -> wiki -> scoped system change)

**Owners:** Curate (ingest + scoped audit) + Dispatch (mini-plan + apply orchestration) + the relevant specialist per change. **Triggered by:** natural language to Dispatch (see trigger table below).

The single chained flow that turns one source into both wiki knowledge **and** an immediate, scoped system upgrade. It is the AIOS rebuild of the old `yt-ingest` feeling: "ingest this, and tell me right away if it should change how the system works."

This Workflow **composes existing pieces, it does not duplicate them**:

- The ingest half is [[SOP-ingest-source]], run verbatim.
- The apply half reuses [[WS-003-workspace-upgrade]] **Stage C** mechanics verbatim (same gate, same staging file, same validation).
- The only new thing here is a **scoped audit + mini-plan**: instead of auditing the whole wiki and whole system ([[WS-003-workspace-upgrade]] Stage A/B, which is the right tool for a *batch* sweep), WS-004 looks **only at what this one source just changed** and surfaces only high-priority system changes. That keeps each ingest cheap and ADD-friendly.

**When to use which:**

| You want... | Run |
|---|---|
| Ingest one source, immediately see if it should change the system, apply the obvious wins | **WS-004** (this file) |
| Ingest one source, no system change (just file the knowledge) | [[SOP-ingest-source]] alone |
| Sweep the whole system against everything the wiki now knows, after a batch piled up | [[WS-003-workspace-upgrade]] (full A -> B -> C) |

```mermaid
flowchart LR
    A[One source\nURL / path / text] --> B[Stage 1: Ingest\nSOP-ingest-source\nowner: Curate]
    B -->|notes updated\nqueue items added\nflags raised| C[Stage 2: Scoped Audit\nowner: Curate]
    C -->|only this source's impact\nhigh-priority only| D{Any system\nchange worth it?}
    D -->|no| E[Done: report ingest result\nqueue items left for later WS-003]
    D -->|yes| F[Stage 3: Mini-Plan\nowner: Dispatch\nupgrade-plan.md]
    F --> G{You approve}
    G -->|edit / skip| F
    G -->|yes| H[Stage 4: Apply\nWS-003 Stage C mechanics\ngated]
    H --> I[Session log + queues updated]

    style A fill:#000,color:#fff,stroke:#fff,stroke-width:2px
    style B fill:#000,color:#fff,stroke:#fff,stroke-width:2px
    style C fill:#000,color:#fff,stroke:#fff,stroke-width:2px
    style D fill:#000,color:#fff,stroke:#fff,stroke-width:2px
    style E fill:#000,color:#fff,stroke:#fff,stroke-width:2px
    style F fill:#000,color:#fff,stroke:#fff,stroke-width:2px
    style G fill:#000,color:#fff,stroke:#fff,stroke-width:2px
    style H fill:#000,color:#fff,stroke:#fff,stroke-width:2px
    style I fill:#000,color:#fff,stroke:#fff,stroke-width:2px
```

## Trigger table

| User says (or implies) | Action |
|---|---|
| "ingest and upgrade \<source\>", "ingest this and update the system", "ingest this video and tell me what to change" | Run WS-004 end-to-end (Stage 1 -> 2 -> 3, **stop at the approval gate** before Stage 4) |
| "ingest \<source\>" (no mention of system change) | Run [[SOP-ingest-source]] only. Offer at the end: "Want me to run the scoped upgrade pass on this? (WS-004)" |

Pattern-match intent, not literal strings. Triggers are case-insensitive. The **apply stage is gated** exactly like [[WS-003-workspace-upgrade]] Stage C: it never runs without an explicit go-ahead.

## Staging area

Reuses the WS-003 staging path so there is one upgrade-plan surface, never two:

- `Operations/upgrade/upgrade-plan.md` - Stage 3 output, Stage 4 input. Overwritten each cycle, deleted by Stage 4 after applying.

WS-004 does **not** write `audit-findings.md` (that is the full-sweep artifact). Its scoped audit is small enough to pass straight into the mini-plan in-session.

---

## Stage 1 - Ingest (owner: Curate)

Run [[SOP-ingest-source]] exactly as written: fetch (YouTube via `Operations/scripts/fetch-transcript.py`, other URLs via Tooling, or an Intake file auto-detected as a source), clean, archive raw to `Wiki/sources/`, write the processed summary to `Wiki/sources/processed/`, route insights to the best-fit area (creating + iconizing one if none fits), park candidates in the `Wiki/RnD/` queues at 🟡, capture the creator in [[people-to-follow]], check conflicts, register, report.

Carry forward into Stage 2 the **three things SOP-ingest-source surfaces that can drive a system change**:

1. **Queue items added** this run (new 🟡 rows in the `Wiki/RnD/` queues ([[recommendations]] / [[tool-candidates]] / [[initiative-candidates]] / [[people-to-follow]])).
2. **Proposed SOP / Workflow flags** the ingest raised (SOP-ingest-source step 4: "a reusable workflow/recipe -> flag it as a proposed SOP/Workflow").
3. **Universal-rule flags** for `AGENTS.md` / `CLAUDE.md` (SOP-ingest-source step 4, never auto-written).

If the ingest aborts (bad URL, no captions, etc.), stop here. There is nothing to upgrade.

---

## Stage 2 - Scoped Audit (owner: Curate)

**Read-only. Scoped to this source only.** Do NOT re-audit the whole wiki or the whole system - that is [[WS-003-workspace-upgrade]] Stage A's job. Look only at what Stage 1 just produced and ask one question per item: **does this new knowledge warrant a system change right now, and is it high-priority?**

Apply the same finding lenses as [[WS-003-workspace-upgrade]] Stage A, but only against this source's output:

1. **Knowledge worth applying now** - did this source add a pattern/rule (in a `Wiki/ai/` note or elsewhere) that a contract, SOP, or Guideline should reflect immediately? Only flag if it is concrete and high-value, not "might be nice someday."
2. **High-signal queue item** - is any queue item this run obviously worth acting on now (a clearly-better tool the user already wanted, a recommendation that resolves an open question)? Routine `unreviewed` items are **left in the queue for the next WS-003 sweep** - do not force every parked item through here.
3. **Coverage gap made obvious** - did this source reveal a recurring procedure that clearly needs an SOP/Workflow (propose only, never draft)?
4. **Direct contradiction** - does this source contradict an existing contract/SOP/Guideline in a way that should be fixed now (a stale model ID, a superseded recommendation)?

**Scoping rules:**
- **High-priority only.** WS-004's job is the quick win, not completeness. If nothing clears the bar, that is the expected outcome for most ingests - say so and stop.
- **Routine queue items stay queued.** They are not lost; the next [[WS-003-workspace-upgrade]] sweep triages them in batch.
- Honor every [[SOP-ingest-source]] and WS-003 guardrail: `AGENTS.md` / `CLAUDE.md` are flag-only, new SOPs/Workflows are propose-only, tools are install-on-approval only.

**Decision gate:** If no item clears the high-priority bar -> report the ingest result, note "no system change warranted; N queue items left for the next workspace audit," and **end the Workflow.** Otherwise -> Stage 3.

---

## Stage 3 - Mini-Plan (owner: Dispatch)

Turn the (small) set of Stage 2 high-priority items into paste-ready proposed changes. This is [[WS-003-workspace-upgrade]] Stage B, run on a short list. Route each high-priority item with the **same routing table as [[WS-003-workspace-upgrade]] Stage B** (wiki / R&D queue / Guideline / SOP / Workflow / contract / journal / Template / new-specialist-via-Recruit). The journal is the default lightweight agent target; role-sized gaps propose a hire. WS-004 only carries the high-priority items through; routine queue items wait for the next WS-003 sweep. Re-read each destination file so proposed text matches its voice and current state, then write `Operations/upgrade/upgrade-plan.md` in the **exact same format** WS-003 Stage B uses:

```markdown
# Workspace Upgrade Plan - [date] (scoped: [source slug])

## Recommended Changes

### [target file] - [section]
Priority: high / medium / low
Owner: [Dispatch / Tooling / Recruit / Curate]
> [exact text to add or replace, as it will appear in the file]

## No Action Needed
[Stage 2 items reviewed but not worth a change, and the count of queue items left for the next WS-003 sweep]
```

All [[WS-003-workspace-upgrade]] Stage B planning rules apply unchanged: `AGENTS.md` / `CLAUDE.md` get `FLAG:` not change-text; new SOPs/Workflows/Guidelines are one-line specs with an owner, not full drafts; tool-candidates become "install via Tooling on approval"; only concrete items with clear text or a clear owner + spec go in.

Report to Dispatch, then to the user: count of proposed changes by priority + owner, plus how many findings need the user's input (FLAG items, new-file proposals, tool installs). Then: **"Review `upgrade-plan.md`. Reply `apply workspace upgrades` to apply, or tell me what to cut first."** Stop here at the gate.

---

## Stage 4 - Apply (owner: Dispatch, routes to specialists) -- GATED

**Identical to [[WS-003-workspace-upgrade]] Stage C. Do not reimplement it - run it.** Never without the user's explicit "apply workspace upgrades" / "apply the plan." In brief (WS-003 Stage C is canonical):

1. Read `Operations/upgrade/upgrade-plan.md`.
2. Route each item to its `Owner`, apply exactly as written. Skip and re-surface any `FLAG:` item.
3. Update applied queue items' `Status:` (`unreviewed` -> `installed` / `applied` / `planning`).
4. Run `bash validation-script.sh` - confirm 0 failures.
5. Write a session-log entry (per [[SOP-write-session-log]]) capturing what changed against which source.
6. Delete `Operations/upgrade/upgrade-plan.md`.
7. Report: "Applied [N] changes. [M] FLAG items still need you: [list]. Validation clean."

If validation fails after apply: stop, report which change broke it, offer to revert that one item.

---

## Guardrails (whole workflow)

- Stages 1-3 never touch a real system file; only Stage 4 does, and only after the gate.
- Root `AGENTS.md` / `CLAUDE.md` are never auto-edited - flagged for the user.
- New SOPs/Workflows/Guidelines and tool installs are proposed, never auto-created/installed.
- The scoped audit is deliberately incomplete - it catches the quick win and leaves the rest for [[WS-003-workspace-upgrade]]. That is the design, not a gap.
- Any wiki the owner keeps outside AIOS is read-only; this Workflow writes AIOS only.
- Honors [[GL-001-file-naming-conventions]] and [[GL-002-frontmatter-conventions]] for anything it writes.

## Cross-references

- [[SOP-ingest-source]] - Stage 1, run verbatim.
- [[WS-003-workspace-upgrade]] - the full-sweep sibling; WS-004 reuses its Stage B format and Stage C mechanics, and hands routine queue items off to its next sweep.
- [[recommendations]], [[tool-candidates]], [[initiative-candidates]] - the review queues Stage 1 fills and Stage 2 triages (high-priority only).
- [[SOP-write-session-log]] - Stage 4 records the cycle here.
- [[GL-001-file-naming-conventions]], [[GL-002-frontmatter-conventions]], [[GL-005-area-promotion]].
- [[Agents/Curate/AGENTS]] (ingest + scoped audit), [[Agents/Dispatch/AGENTS]] (mini-plan + apply orchestration).
