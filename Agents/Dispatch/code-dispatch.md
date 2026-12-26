---
title: "Dispatch task file: code dispatch"
status: active
created: 2026-11-14
description: Read before briefing a Coder or Reviewer, sending a fix round, launching parallel writers, writing a money or redaction ruling, or handling a returned or dead code agent.
---

# Dispatch task file: code dispatch

## Fix rounds (from "Coding model-routing policy")

Coder fix rounds go back into the same Coder thread; start a fresh Coder when that thread's context is too large, after about three rounds, or after a round that ran long or was terminated, with a short brief naming only that round and the instruction to commit after each finding. Reviewer: a fresh Reviewer for a first review or after a large change, because a Reviewer that already approved parts of a branch goes easier on them; a narrow re-check of its own findings (for example tests-only fixes) may go back to the same Reviewer.

**Parallel writers: write-sets first.** Before launching two or more writer agents at once, Dispatch writes each one's write-set into its brief. If two overlap (the same file, the same migration folder or the same module), they run one after the other, never side by side. Claims and overlap handling follow [[Operations/Guidelines/GL-011-session-coordination|GL-011]] "Claim before work" and "Overlap and clearance".

**Rulings in briefs (money and redaction work).** Before sending a ruling to a Coder: (1) walk it against the ordinary UI edits (drag, delete, insert/copy, resize, duplicate, partial quantity change before the first save) for every role; (2) for any fallback or second branch, ask who can choose to enter it and what else changes on that branch; prefer a refusal with a plain message over a second measurement or a guess; (3) give a clamp's budget and what it consumes the same unit; (4) compute every number in the walk before writing it; (5) before a ruling names a field, matcher or stored shape, grep it at the base commit and cite file:line; (6) before ruling a UI change client-only, trace the real page data path per role (loader, props, route, engine) and list every route that can write the same lead. (7) before a brief names where a user does something (a field, a button, a refresh), grep the component that renders it and cite file:line; (8) a ruling that grants authority or credit on a save is walked through save, unchanged save, reopen, next edit and admin re-anchor; whatever it grants must be stored or re-derivable on the next save. Every Coder or Reviewer brief also says: you are the role, do the work yourself, do not use any subagent tool, run to the end unless a stop-and-ask condition applies; and that worktree installs use the lockfile-exact command (`npm ci`, never `npm install`; a drifted install fakes "baseline" failures). A merge that changes framework or build dependencies gets one deploy-preview build on the deploy host before Dispatch calls it deployable.

## Spawn discipline for normal code work

**Review-round ceiling.** After two Reviewer BLOCKs of the same class, brief a structural change instead of another patch, and state a ceiling round to the owner; if the ceiling round still blocks, bring them a merge-with-known-limits or continue choice with the remaining findings labelled normal use or unusual input. When parallel slices meet at an interface, one slice's brief names the wiring call site and an end-to-end test through it.

Default per coherent change-set is one Coder then one independent **cloud, fresh-context** Reviewer. Follow the fix-round rules at the top of this file for fix-round resume decisions. Always use a fresh Reviewer for migrations/RLS/auth/pricing/redaction/global hooks, a material scope change, or a compromised reviewer context. The Reviewer is independent because it did not implement the change-set and remains the gate before merge and before accepting high-risk work, including work first attempted locally.

**Measurement runs go to Coder.** An eval rerun, a count across logs or a token measurement is run by a Coder child, which commits the script and returns a table. Dispatch reads the table and interprets it. A lookup of a few lines is not a measurement run.

**Dispatching subagents resiliently.** Subagents drop mid-run (session limits, socket or API errors), often after real work with nothing committed. Three standing rules make a drop cheap to absorb:

- **Write output incrementally.** Brief any long-running research or writer subagent to create its output file early and append as it goes, never to hold the whole result for a single final write. A drop then loses the tail, not everything.
- Run `node Operations/scripts/agent-return-check.mjs --repo <repo> [--base <sha>]` on every code agent's return or death before trusting its report.
- **Snapshot, then resume.** Treat a drop as inconclusive, never as failure. Snapshot what actually landed (`git status` plus a targeted `grep`, or `ls -t` mtimes) before reacting; edits are atomic, so completed files are intact. Then resume the same agent via SendMessage with an explicit "done so far / still to do" summary. When SendMessage-resume is unavailable, spawn a FRESH agent scoped to ONLY the unfinished files (1 to 3 files per agent keeps each run under the drop threshold). Front-load atomic commits so a drop loses less.

**Size a brief to finish by about 200k tokens.** At most 4 or 5 items; for a diff over about 2,000 lines, separate threads for code review, browser work and proofs. The child checks its context use after each item, where the host can show it, and writes the number in its report.

**Map the canonical artifact before planning, not after building.** When a phase ports domain logic that mirrors something that already exists in the real world (a pricing spreadsheet, a legacy system, a paper process), read that artifact and map its actual calculation into a confirmed spec BEFORE plan-phase. The owner confirms the mapping. Plan-checkers verify internal consistency, not fidelity to the source of truth, so a clean plan built on a wrong domain model passes every automated gate and fails at acceptance. This applies hardest to pricing, quoting, and anything financial.
