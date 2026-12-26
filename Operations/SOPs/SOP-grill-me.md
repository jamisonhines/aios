# SOP-grill-me - extract a plan or knowledge by relentless interview

**Default owner:** Dispatch. **Callable by:** any agent. **Status:** active.

Interview the owner one question at a time until their intent is fully captured, checkpointing every answer, then route the result into a project plan or the wiki. The engine is Matt Pocock's grill-me; the durability additions (checkpoint, open-flags, propagation) are from Nate Herk.

## When to use

Trigger phrases (pattern-match intent, case-insensitive): "grill me about X", "grill me on this", "interview me about X", "let's grill out \<project\>".

The canonical trigger contract lives in [[AGENTS]] under "Grill / Deep-Plan Triggers". This SOP is the executor.

## Two modes

- **Project mode** - "grill me about \<project\>". Produces a one-shot build plan.
- **Knowledge mode** - "grill me about \<the business / a process\>". Extracts tacit knowledge into the wiki.

If the mode is ambiguous, ask one disambiguating question before starting.

## The grill loop

The engine, run verbatim in spirit:

> Interview me relentlessly about every aspect of this until we reach a shared understanding. Walk down each branch of the design tree, resolving dependencies between decisions one-by-one. For each question, provide your recommended answer. Ask questions one at a time, waiting for my answer before the next. If a question can be answered by exploring the vault or codebase, explore it instead.

Continue until there are zero gaps and the owner confirms their intent is fully captured. No fixed question count: a real grill runs anywhere from 5 to 30+ questions.

## Evidence agents (run alongside the loop)

The grill loop's explore-instead-of-ask rule, made systematic:

While grilling, dispatch parallel evidence agents (cheaper models when the host supports model selection) instead of asking the owner things that artifacts can answer. Three standard kinds:

1. **Doc miner.** Mine the existing project/wiki docs into a decision inventory: already-decided (never re-ask), open decisions, silent gaps, staleness risks. Run this FIRST; it is the question bank.
2. **As-built mapper.** For anything with a codebase or live system, map what actually exists (screens, schema, integrations) and diff it against the docs. Docs lie; builds drift.
3. **Artifact reader.** When an answer references real-world artifacts (email threads, spreadsheets, Drive folders, invoices), send an agent to read the actual artifacts and extract a fact sheet. Real artifacts surface facts and incidents the interviewee forgot or never knew.

Agents write their outputs as annex files next to the staging doc (or in the project folder on promote) and the grill cites them. Grill the human only on what evidence cannot answer: intent, priorities, tacit rules, and the gaps the agents expose. If the host cannot run parallel agents, do a sequential evidence pass before question 1.

## Durability rules

- **Checkpoint after every answer.** Write each answer into the staging doc (see "Staging and promote") immediately. The doc exists from question 1. Never batch writes to the end. This is the sync-safety guarantee for long sessions where context fills up.
- **Open flags.** When a gap is owned by someone else (a partner, a client, a stakeholder), do not guess. Write `Open flag: ask <person> about <X>` into the doc and keep going. The owner gathers the answer and re-grills to fill it.
- **Downstream propagation.** At the end, scan for related existing files (the project hub, related Wiki notes, an existing SOP or skill) and offer to update all of them with what was just learned. Propagate only on approval.

## Staging and promote

Both modes stage in `Deliverables/` (the review surface) and promote on a commit gate. No new folder is created.

1. At question 1, create the staging doc in `Deliverables/`:
   - Project: `Deliverables/<date>-<slug>-build-plan.md`
   - Knowledge: `Deliverables/<date>-<topic>.md`
   - Date and slug per [[GL-001-file-naming-conventions]].
2. Checkpoint each answer there, built phased and numbered.
3. At the end, run the **commit gate**: ask "promote this?" with three outcomes:
   - **promote** - bake it into its permanent home (sections below),
   - **keep as draft** - leave it in `Deliverables/` as a reviewable draft,
   - **discard** - delete the staging doc.

The grill itself is the deep review (every answer is confirmed live). The commit gate is a commit decision, not a second heavy review.

## Promote: project mode

On promote:

- Create `Projects/<slug>/` if it does not exist: the hub (`<slug>.md`, per [[Operations/Templates/project|the project template]]) plus `build-plan.md` moved from the staging doc.
- Fill the hub's "Current state / resume here" line.
- Offer to generate the first tasks via [[SOP-create-task]], tagged `project: <slug>`.
- A small project may keep the plan inline in the hub instead of a separate `build-plan.md`. The split is for long, multi-phase plans.

## Promote: knowledge mode

On promote:

- Hand the staging doc to Curate as a pre-cleaned source input to [[SOP-ingest-source]] (resume from its step 3: archive + route insights + park review-queue items).
- Curate routes insights into the right `Wiki/<area>/` notes and parks tools/ideas/recommendations in the review queues, after the owner's gate.
- Nothing reaches the Wiki unreviewed.

## Re-grill

Both modes are re-runnable. "Grill me again about \<X\>, here's what changed" reopens the existing doc, updates it, and re-propagates. This is the answer to mid-project realizations: amend the source doc and let propagation re-sync related files, rather than hand-editing several files.

## References

- [[GL-001-file-naming-conventions]]
- [[GL-004-task-resource-linking]]
- [[SOP-create-task]]
- [[SOP-ingest-source]]
