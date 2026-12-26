---
name: Friction Log
type: topic
tags:
  - aios
  - learning
  - ledger
---

# Friction Log

Cold, append-only SSOT of every friction point and sustain. Scanned by `learning-scan`,
never injected into context. Session logs link here by ID instead of holding learnings.

**Boundary against the agent journals.** This file is the ledger of everything. An agent
journal (`Agents/<Name>/journal/`) is the warm, per-specialist *view* of the small subset
that graduated because it changes how one specialist works. Friction lands here first,
always. When [[WS-003-workspace-upgrade]] graduates an entry to a journal, set `routed:`
to the journal basename so the link is auditable both ways. A journal entry with no
friction-log ancestor is a gap to back-fill, not a second ledger. Full rules in
[[SOP-write-journal-entry]].

## Entry format

    ### L-YYYY-MM-DD-NN · sig:<kebab-signature>
    - status: open · occurrences: 1 · source: [[session-log]] · type: bug · signal: session-friction · flag: none
    - what:   <symptom in one line>
    - lesson: <actionable rule>
    - routed: <target once graduated, else blank>
    - proven: pending

`status`: open | applied | graduated | rejected | reopened.
`type`: bug | detour | false-assumption | user-correction | sustain.
`signal`: session-friction | external-upgrade | engagement | graduation-decision.
`flag`: none | big-obvious (big-obvious fast-tracks promotion regardless of occurrences).
`sig`: the recurrence key. A repeat of the same `sig` increments `occurrences` on the
existing entry instead of adding a new one.

## Sig index

| sig | total occurrences | latest status | latest entry id | latest date |
|---|---|---|---|---|

## Entries

(none yet)

## Archive

(none yet)
