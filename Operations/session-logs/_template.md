---
agent_id: dispatch
session_id: <kebab-case-session-id>
timestamp: 2026-05-09T15:00:00Z
type: close-session  # close-session | mid-session-insight | realignment | proactive
linked_sops: []           # ["SOP-001-how-to-add-a-new-specialist"]
linked_workflows: []      # ["WS-001-daily-journaling"]
linked_guidelines: []     # ["GL-001-file-naming-conventions"]
---

# <Session theme in one line>

## Context

What was the session about. One or two sentences. What did the user come in
asking for, what state was the Wiki in.

## What we did

Bulleted list of concrete actions the team took during the session. Each
item names the specialist who did the work.

- Capture filed the dinner notes into a dated Journal entry.
- Research returned a triangulated brief on X to `Deliverables/...`.
- Dispatch consolidated two duplicate facts about Y into `[[<canonical-file>]]`.

## Decisions made

Decisions that change how the team will operate going forward. Not opinions,
decisions. Each decision states the question and the resolution.

- **Question:** Should the daily review live as an SOP or a Workflow?
  **Decision:** It involves only Capture, so it is an SOP, not a Workflow.

## Insights

Things the team learned that are worth remembering across sessions but are not
yet ready to graduate to an SOP, Workflow, or Guideline. If an insight here
keeps showing up across multiple session logs, Dispatch graduates it.

- ...

## Realignments

If the user pushed back on a plan or corrected a misread, capture the
correction verbatim. This is persistent team memory. The next session reads
it and behaves accordingly.

- _(none this session)_

## Open threads

Anything not closed during the session that the next session needs to pick up.
For close-session entries: this is what got swept into the user's working
memory or flagged for follow-up. Never let an open thread die silently. If
it is truly dead, write that explicitly here and close it.

- [ ] Follow up on the Y comparison after the user reviews v1.
- [ ] User to confirm whether Z gets renamed.

## Next steps

What the team is set up to do at the start of the next session. Concrete and
short. Not a wishlist.

- ...

## Cross-links

- `[[<previous-session-log-slug>]]` reference to the closest related prior
  session log, if any. Dispatch adds this on close-session.
