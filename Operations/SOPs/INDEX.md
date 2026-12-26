<!-- aios:template start -->
# SOPs - Index

**SOPs are agent skills.** Each SOP is a canonical procedure - a step-by-step recipe for one job. They are LLM-agnostic and reusable across agents: an SOP has a **default owner** (the specialist who runs it most often), but any agent can invoke an SOP when they need its procedure. Think of SOPs the way Claude skills work: each one is separate, has a name, and can be invoked on its own.

Numbered SOPs are named `SOP-NNN-<title>.md`; slug rules are in [[GL-001-file-naming-conventions]]. Numbering follows authorship order, not topic - gaps are intentional and reserve slots for future agents.

## Active SOPs

| SOP | Title | Default owner | Description |
|---|---|---|---|
| SOP-001 | [[SOP-001-how-to-add-a-new-specialist]] | Recruit | Step-by-step procedure to draft and onboard a new team specialist. References [[GL-001-file-naming-conventions]]. |
| SOP-ingest-source | [[SOP-ingest-source]] | Curate | Ingest one external source (YouTube transcript, article, research dump): archive it to `Wiki/sources/`, route insights into the right `Wiki/<area>/` notes, park tools/ideas/recommendations in the review queues. Replaces an older `yt-ingest` skill that wrote outside AIOS. |
| SOP-grill-me | [[SOP-grill-me]] | Dispatch | Relentless one-at-a-time interview that extracts a plan (→ `Projects/`) or tacit knowledge (→ Wiki via [[SOP-ingest-source]]). Checkpoints every answer to a `Deliverables/` staging doc, promotes on a commit gate. Engine from Matt Pocock, durability additions from Nate Herk. |
| SOP-create-task | [[SOP-create-task]] | any agent | Create a task for a unit of work that won't finish this turn and should be picked up later. |
| SOP-claim-task | [[SOP-claim-task]] | the agent picking up the task | Claim an open task and start work, with sub-procedures for recording a mid-work block and unblocking when it clears. |
| SOP-close-task | [[SOP-close-task]] | the finishing agent (done) or user/Dispatch (cancel) | Close a task as Done when work ships or Cancelled when abandoned. |
| SOP-list-open-tasks | [[SOP-list-open-tasks]] | any agent | List open tasks at session start, status check, or "where did we leave off?" Dispatch runs this at every session boot. |
| SOP-rebuild-task-index | [[SOP-rebuild-task-index]] | any agent | Rebuild the task `INDEX.md`. Called automatically by every other task-touching SOP, or at session boot if the index is stale. |
| SOP-read-own-journal | [[SOP-read-own-journal]] | any specialist agent | Read your own journal at session start or before picking up a new task. |
| SOP-write-journal-entry | [[SOP-write-journal-entry]] | any specialist agent | Write a journal entry capturing an insight that will apply to future sessions, not just this one. Each agent owns their own `journal/`. |
| SOP-write-session-log | [[SOP-write-session-log]] | Dispatch (default), any specialist when independent | Write a session log at end of a working session, mid-session checkpoint, or end-of-day. |

*Two-tier naming:* numbered SOPs use the `SOP-NNN` slug and follow authorship order (gaps reserve slots for future agents: every number above SOP-001 is currently free). Named SOPs (`SOP-ingest-source`, `SOP-grill-me`, and the task / journal / session-log family above) are intentionally outside the numbered scheme: they are core system procedures, not agent-authored additions, so they carry descriptive slugs instead of numbers. Both tiers are listed in the table above. Do not back-fill numbered slots without coordinating across the team.

## How to add a new SOP

1. Pick the next unused number (`SOP-NNN`) - by authorship order, not topic. Don't reuse reserved numbers.
2. Filename: `SOP-NNN-<kebab-case-title>.md`.
3. Header includes the default owner, status, triggers, references, and an explicit "Reusable by any agent" note - the SOP is a skill, not 1:1 ownership.
4. Reference [[GL-001-file-naming-conventions]] and any other Guideline instead of duplicating its content.
5. Add a row to this index. In your own AIOS, add it under `## Local`; the template adds its rows inside the marked block.
<!-- aios:template end -->

## Local

Add your own rows here, as a table with the same columns as the template's table. Template updates never touch this section; they replace only the marked block above it.
