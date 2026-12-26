---
name: Ship the Pricing Page Refresh
status: active            # closed enum (pick one): active | planning | paused | done | archived  (see GL-002)
venture: null             # venture slug if this is business work (e.g. acme-co), else null
key_element: work         # slug of the Key Element it serves if personal, else null
linked_goals:
  - hit-50k-mrr-by-q3
linked_people:
  - jane-doe
target_date: 2026-07-15
# Optional. Big multi-stage projects can declare ordered phases (milestones). The dashboard
# shows a progress bar per phase, calculated from task completion. Tasks point at a phase via
# their `phase:` field. Omit phases entirely for small projects (hub + flat tasks is fine).
phases:
  - Discovery
  - Build
  - Launch
tags:
  - marketing
---

# Ship the Pricing Page Refresh

This is a **project hub**. It lives at `Projects/<slug>/<slug>.md` (folder name = slug = filename). It holds context, not a status list to keep in sync: the live task status is shown by the [[Dashboard]]. Sub-files (research, decisions, notes) sit beside it in the same folder.

## Why this matters

Why you are doing this project. The outcome you are trying to create. If you cannot answer this in three sentences, the project is not ready to start.

## Current state / resume here

Where the project stands today and the one thing to do next. This is the human half of resume: an agent picking this up cold reads this section, then the project's open task files, then the last related session log. Keep it current (close-session updates it). Most recent state on top.

## Key files

Wikilinks to the sub-files in this folder, plus the venture or Key Element and the Goal this serves.

- Serves: [[<venture-or-key-element>]]
- Delivers: [[<goal-slug>]]
- Sub-files: [[<research-note>]], [[<decision-note>]]
- Tasks: see the [[Dashboard]] (filter `project: <slug>`).

## Decisions

A short running log of project-level decisions. Most recent on top.

- YYYY-MM-DD - decision and one-line why.
