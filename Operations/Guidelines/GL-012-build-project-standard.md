---
id: GL-012
title: Build project standard
status: active
created: 2026-10-23
applies-to: every agent and host working a build project (anything with code or a site that ships)
---

# GL-012 - Build project standard

Every build project runs the same way, so the owner can open any of them and know where to look, and an improvement made in one project helps all of them. The standard is the lightest that works. A large product with live rules and parallel sessions needs eight files; a small site must never be forced to carry that weight. Start small and add a file only when its trigger below fires.

Added 2026-10-23. Starter files: `Operations/Templates/build-project/` (its README says which size gets which).

## What counts as a build project

Anything with code or a site that ships: an app, a website, a bot, a script that runs on a schedule. Research, admin and life projects keep the plain [[Templates/project|project hub]] and are not covered here.

Mark a build project with `type: build` in its hub frontmatter so tooling can find them. This is the one exception to GL-002's "projects do not use `type:`" rule.

## Sizes

```mermaid
flowchart LR
  S["Small<br/>core 4"] --> M(["Medium, has users<br/>core 4 + PRODUCT<br/>RULES, PRIORITIES when triggered"])
  M --> L{{"Large, concurrent<br/>all 8"}}
  style S fill:#000,color:#fff,stroke:#fff,stroke-width:2px
  style M fill:#000,color:#fff,stroke:#fff,stroke-width:2px
  style L fill:#000,color:#fff,stroke:#fff,stroke-width:2px
```

| Size | Examples | Files |
|---|---|---|
| Small | a one-page site, a small bot | Core 4 |
| Medium, has real users | a business website, an internal tool the team uses daily | Core 4 + PRODUCT; RULES and PRIORITIES only when their trigger fires |
| Large and concurrent | a full product worked by several sessions at once | All 8 |

A project moves up a size when a trigger fires, never in advance.

## Core files, every build project

1. **Hub, `<slug>.md`.** What the project is and its key files. Its "Current state / resume here" block is a two-line pointer and nothing more: date, thread id, one-line status, then "Full detail in STATE". When the status changes, the old line moves to a History section lower in the hub. Status paragraphs never stack at the top: a hub with eight stacked status paragraphs leaves a reader unable to tell which one is current.
2. **`STATE.md`.** One page, rewritten from scratch at every close, never appended. Sections, in this order:
   - **Where it stands.** A few lines.
   - **How to run it.** Repo path, branch, port, start command, test command, config paths.
   - **Next, in order.** Short and numbered, about 5 items at most. This list is the priority order unless a PRIORITIES.md exists.
   - **Follow-ups.** Minor findings parked here so Next stays short. Anti-example: a Next item that grows into a long dump of review nits.
   - **Waiting on the owner.** Every open ask. It matches `questions.md` Open, one for one.
3. **`decisions.md`.** The owner's rulings with D-ids and the alternatives he rejected. Template and rules: [[GL-011-session-coordination]] level 1.
4. **`questions.md`.** Open asks for the owner, with Open and Answered sections. Template and rules: [[GL-011-session-coordination]] level 1.

## Add when the project has real users or product rules

5. **`PRODUCT.md`.** What it does, who uses it, and the hard lines it never crosses. The owner owns this file: agents draft a change and the owner approves it before it lands.
6. **`RULES.md`.** A short digest of the rulings in force, each with its D-id, superseded rulings removed. Add it once `decisions.md` passes about 40 rulings, the point where grepping the full log stops being quick.
7. **`PRIORITIES.md`.** Only when goals compete (for example, ship the new feature versus fix the live bug). Otherwise STATE's Next list is the priority order.

## Only when two sessions work the project at the same time

8. **`work-ledger.md`.** [[GL-011-session-coordination]] level 2. Adopt it the first time two sessions are live at once, not before.

## Plans and work files

- Plans, designs, briefs and reports are date-prefixed files in `Projects/<slug>/` ([[GL-001-file-naming-conventions]]; shared hard rule 4).
- Past about 30 such files, group them by area in `work/<area>/` (for example `work/checkout/`), and put agent briefs and reports in `Deliverables/` inside the project.
- A plan generated in a scratchpad (for example `~/.claude/plans/`) that has lasting value is copied into the project as a dated file. The scratchpad is not a home.

## At close

Close-session step 12 applies this standard to every build project the session touched: rewrite STATE.md, keep the hub pointer at two lines, file decisions and questions. Source: `.claude/commands/close-session.md`.

## Adopting on an existing project

Copy the core files from `Operations/Templates/build-project/` (decisions and questions from GL-011). Move the hub's current status into STATE.md and its older status paragraphs into the hub's History section. Copy, never delete (shared hard rule 6): nothing is lost, only moved down the page.

## Related

- [[GL-011-session-coordination]] (decisions, questions and the work ledger; this guideline links them, never restates them)
- [[GL-002-frontmatter-conventions]] (project hub schema; `type: build` exception)
- [[GL-006-layer-boundaries]] (project state lives in `Projects/`)
- [[GL-003-context-routing]] (why the hub is a pointer and STATE is one page)
