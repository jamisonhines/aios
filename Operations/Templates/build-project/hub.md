---
name: <Project Name>
type: build               # marks a build project (GL-012); the one exception to GL-002's no-type rule for projects
status: active            # closed enum: active | planning | paused | done | archived  (see GL-002)
venture: null             # venture slug if this is business work (e.g. acme-coffee), else null
key_element: null         # slug of the Key Element it serves if personal, else null
linked_goals: []
linked_people: []
tags: []
---

# <Project Name>

Build project hub, per [[GL-012-build-project-standard]]. It lives at `Projects/<slug>/<slug>.md`. It says what the project is and where things are. The live state is in STATE.md, never here.

## What it is

Two or three sentences: what it does, who it is for, why it matters.

## Current state / resume here

YYYY-MM-DD, thr_xxxxxxxxxx: <one-line status>.
Full detail in [[Projects/<slug>/STATE|STATE]].

## Key files

- State: [[Projects/<slug>/STATE|STATE]]
- Decisions: [[Projects/<slug>/decisions|decisions]] · Questions: [[Projects/<slug>/questions|questions]]
- Code: `<repo path>`
- Serves: [[<venture-or-key-element>]]

## History

Superseded status lines move here when the resume block changes, newest first. They never stack at the top.

- YYYY-MM-DD: <old one-line status>
