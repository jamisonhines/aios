---
id: GL-011-traps-catalogue
title: GL-011 traps catalogue
status: active
created: 2026-09-25
applies-to: every agent and host working a participating (GL-011) project
---

# GL-011 traps catalogue

Companion to [[GL-011-session-coordination]]. Short-form ledger, claim and resume failure modes. Instance memory archives and migration provenance are not shipped.

## Traps

**A session name is recycled, so "alive" can be a false yes.** `aios-NN` names get reused by
later sessions; seeing a name in the live `ListAgents` list is not evidence that the session
which wrote a claim under that name days ago is still running. (2026-09-16, source:
`session-name-reuse-makes-liveness-checks-lie`)

**Claim before dispatching, not just before writing.** A PreToolUse guard keyed on the session
also blocks every subagent that session dispatches, because the subagent inherits the parent's
session id and its missing claim. File the claim row before the first dispatch. (2026-09-07,
source: `claim-before-dispatching-not-just-before-writing`)

**The claim guard may not reach subagents.** The GL-011 claim guard resolves identity through
`~/.claude/sessions`, which only interactive sessions get and fails open on a miss, so a
dispatched subagent (Coder, Reviewer, Web Builder) may be ungated entirely. Never let the gate
substitute for an explicit write-set in the dispatch brief. (2026-09-18, source:
`claim-guard-may-not-reach-subagents`)

**A session's own id can rotate mid-session, not just get reused across sessions.** A resume
after a limit-kill or reconnect can change the live session id while the work is still
continuous, which silently invalidates a coordination-claim row filed under the old id and blocks
the next tool call until re-claimed under the new one. Distinct from name reuse: this is a false
NEGATIVE on the same logical session, not a false positive on an unrelated one. (2026-09-20,
source: `session-id-rotates-on-resume-and-silently-invalidates-a-coordination-claim`). Fix: inside bb a claim is keyed by `BB_THREAD_ID`, which does not rotate, and the claim guard refuses a host-name active row from a bb session.

**Never write a raw pipe into a ledger cell.** A literal `|` inside a markdown table cell splits
the row and corrupts it for every session sharing that ledger, suspending the stale-claim rule
and downgrading the overlap check for everyone, not just the writer. A scripted cell replacement
can also silently miscount columns; assert every row still has the expected cell count after any
programmatic edit. (2026-09-20, source: `never-write-a-raw-pipe-into-a-ledger-cell`)

**A new row needs its sibling link fields, not just correct values.** Before writing a new row
into a table whose rows reference each other, diff its field set against 3+ existing sibling rows
from live data; a row can pass review on its visible values while missing the structural link
field that makes it actually work. (2026-09-24, source: `new-row-needs-sibling-link-fields`)

**A resumed agent is a live writer again.** `SendMessage` to a finished agent turns it back into
a running one; check for a resumed reader before dispatching a writer into the same worktree, not
just whether one was originally dispatched there. (2026-09-18, source:
`a-resumed-agent-is-a-live-writer`)

**Back up inherited uncommitted work before handing it off.** Patch-file any uncommitted diff in
a worktree before dispatching anyone into it; `git checkout -- <file>` reverting a new agent's own
mutation also discards the dead session's inherited, never-committed diff underneath it, with no
reflog to recover it. Copy the patch, never move it, and confirm byte-identity after any restore.
(2026-09-23, source: `back-up-inherited-uncommitted-work-before-handing-it-off`)

## Cross-references

- [[GL-011-session-coordination]] - the parent Guideline.
- [[GL-009-traps-catalogue]] - the sibling catalogue for mutation-proofing traps.
