---
name: Roster Gaps
type: topic
tags:
  - aios
  - learning
  - ledger
  - hiring
---

# Roster Gaps

Cold, append-only SSOT of detected gaps between the work AIOS actually does and the
specialists AIOS actually has. Sibling ledger to [[friction-log]]. Read by Recruit on
every invocation and by Dispatch at every session close.

A gap here is a **ticket, not a note**. It stays `open` until a hire ships, a contract
changes, or the owner explicitly rejects it.

## Why this file exists

Duty 4 (Learning Steward) catches friction. It has one structural blind spot: **work
Dispatch does competently itself produces no friction signal at all.** Nothing breaks,
nothing gets redirected, no lesson gets logged, and the missing specialist stays missing
for as long as Dispatch keeps covering for it. Competence is the disguise.

This ledger exists because the blind spot is not theoretical. In the instance this
template was extracted from, a missing implementer role was correctly detected and written
into three separate contracts as "the future <Role>", then sat undone for seven weeks and
dozens of sessions until the owner asked about it directly. Nothing was broken. The flag
was raised correctly, Dispatch received it, and then the session ended and it became
documentation instead of a ticket.

The lesson: **a scope boundary written into a contract is an unfilled ticket.** The phrase
"future <Role>" appearing anywhere in `Agents/` means a gap is open and nobody is counting
the days.

## Entry format

    ### R-YYYY-MM-DD-NN · sig:<kebab-signature>
    - status: open · detected: YYYY-MM-DD · age-check: YYYY-MM-DD · tripwire: <1-4> · source: [[session-log]]
    - gap:      <one sentence: what work has no owner, or which specialist is underspecified>
    - evidence: <what concretely happened; cite files, counts, sessions>
    - kind:     hire | improve | reject
    - routed:   <Recruit hire, contract edit, or rejection reason once resolved>

`status`: open | raised | in-progress | resolved | rejected.
`kind`: hire (no specialist owns this) | improve (a specialist exists but its contract is
wrong, too narrow, or wrongly modeled) | reject (deliberately not filling).
`raised` means Dispatch has surfaced it to the owner in-session and is awaiting a decision.
An entry must not sit at `open` across two consecutive closes without being raised.

## The four tripwires

Dispatch checks these **in-session, not only at close**. See Duty 5 in
[[Agents/Dispatch/AGENTS]].

1. **Self-execution.** Dispatch did substantive work in the main context that no
   specialist's contract covers. This is the tripwire that fails silently, because doing
   the work yourself feels productive, not frictional. Competence is the disguise.
2. **Boundary flag.** A specialist returned a "not my lane" flag, or any contract in
   `Agents/` contains the string "future " followed by a role name.
3. **Repetition.** The same category of work appeared in 3+ sessions with no owner.
4. **Correction pattern.** The owner redirected the same specialist on the same axis 2+
   times, or a specialist's output was repeatedly wrong in a way its contract predicts.
   This is a `kind: improve`, not a hire.

## Entries

_None yet. Append below as tripwires fire._
