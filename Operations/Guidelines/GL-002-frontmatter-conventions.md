# GL-002 - Frontmatter Conventions

> **This Guideline is a general rule every agent reads on every relevant action.** Capture reads it before writing an entity note, Curate reads it before writing imported entities, and any agent running an audit reads it too. SOPs and Workflows `[[wikilink]]` here rather than restating the schema.

This is the source of truth for the YAML frontmatter that sits at the top of every entity note in AIOS. Every other file that needs to talk about field names `[[wikilinks]]` here.

The field names below are the canonical field schema. Keep them stable. Do not rename a field without updating this Guideline.

## Why this exists

Read this once, never again.

A note in AIOS has two layers:

1. **Structured data** lives in YAML frontmatter at the top of the file. Names, dates, links, statuses, contact details. Anything that has a clear shape and the team will want to query.
2. **Narrative** lives in the body. How you met the person. Why the project matters. What you noticed. Anything that reads like prose.

The split is load-bearing for two reasons:

- The right-sidebar **Properties tab** in Obsidian parses frontmatter and renders it as a typed key-value UI. No frontmatter, no Properties tab.
- New users (and new agents) need a predictable shape. If every note invents its own field names, search and automation collapse.

When in doubt, the rule is: structured fact goes in frontmatter, story goes in the body.

## Core rules

### 1. Frontmatter sits at the very top of the file

Open and close the block with three dashes on their own line:

```yaml
---
name: Jane Doe
role: Product Designer
---
```

Body content starts on the line after the closing `---`.

### 2. Field names are kebab-case-or-snake_case, never both

AIOS uses `snake_case` for frontmatter keys. Pick the canonical key from the schema below and use it exactly. Do not mix conventions inside one file.

Good: `full_name`, `last_contact`, `target_date`.
Bad: `fullName`, `last-contact`, `Target Date`.

### 3. Typing rules

- **Strings** - quoted only when they contain special characters (colons, hashes, leading numbers). Plain text otherwise.
- **Dates** - always ISO `YYYY-MM-DD`. No timezones, no slashes, no month names. Cross-references [[GL-001-file-naming-conventions]] rule 2.
- **Datetimes** - ISO-8601 `YYYY-MM-DDTHH:MM:SSZ` when a wall-clock time matters. Otherwise prefer date.
- **Booleans** - `true` or `false`, lowercase.
- **Lists** - YAML array, one item per line, `-` prefix:
  ```yaml
  tags:
    - work
    - design
  ```
  Inline `[a, b, c]` is allowed for short lists but the multi-line form is preferred for readability.
- **Slugs and foreign keys** - kebab-case, matching the target file's stem exactly. See [[GL-001-file-naming-conventions]] rule 1.

### 4. Foreign-key fields store the slug, not the title

Locked decision: when one entity references another, the frontmatter field stores the **slug** of the target (the filename stem), and the UI resolves the slug to the target's `name` or `title` at render time.

```yaml
# In Wiki/people/jane-doe.md
organization: acme-corp           # points to Wiki/orgs/acme-corp.md
```

Why slug not title: the slug is stable across renames inside frontmatter, the title is the field stored on the target file and may change. Storing the slug means a target rename (with file move) only needs to update one place.

The Obsidian Properties tab renders the resolved title with the slug as a tooltip.

### 5. Required fields are minimal, optional fields are abundant

The team's bias: **require only what makes the note identifiable**. Every other field is optional and can be filled when the user has it.

Per entity, the required field is the one that names the thing:

| Entity | Required |
|---|---|
| Person | `full_name` |
| Organization | `name` |
| Project | `name` |
| Goal | `name` |
| Habit | `name` |
| Topic | `name` |
| Key Element | `name` |
| Document | `title` |

Goals, Habits, Topics, and Key Elements **also require** a `type:` field (`goal | habit | topic | key-element`) since they share life-area folders and the folder no longer encodes their type. See rule 7.

Everything else is optional. A note with three frontmatter fields is fine. A note with twenty is also fine. The shape stays consistent.

### 6. Never invent ad-hoc fields

If you find yourself wanting a field that is not in this Guideline:

1. Check the entity schema below.
2. If the field is genuinely missing and you will use it more than once, edit this Guideline first. Add the field with its typing rule and any cross-references.
3. Then use it.

One-off `notes_jane_likes` style keys break tooling silently. Free-form notes go in the body.

### 6a. Filing gate

- Every new entity note starts from its template in `Operations/Templates/` (see [[Templates/INDEX]]). Templates ship every optional field pre-listed: fill what you have, delete the rest.
- Dispatch refuses to file a note whose required field (rule 5) is missing.
- The old `**Field:** value` shape in the body is not acceptable; structured data goes in frontmatter. A one-shot migration helper for older notes is `Operations/scripts/migrate-inline-fields-to-frontmatter.py` (see `Operations/scripts/README.md`).
- A genuinely new subject area is proposed by Capture and created by Curate ([[GL-005-area-promotion]]); otherwise file new material as a topic in the closest existing area.

### 7. Wiki notes carry a `type:` field, not a type folder

AIOS does not group personal knowledge by entity-type folders. **Goals, Habits, Topics, and Key Elements all live by subject area** in the wiki, mixed together in the same folder. The areas are concrete and browsable (e.g. `Wiki/{identity,health,family,money,work,learning,home,growth}/`), each with its own hub note. The set of areas is not fixed: it grows as new subjects accumulate (Capture proposes, Curate promotes, see [[GL-005-area-promotion]]). Each note declares what it is through a `type:` frontmatter field:

```yaml
type: topic        # one of: topic | goal | habit | key-element
key_element: health
```

- `type` is **required** on every Goal, Habit, Topic, and Key Element note. It is how the dashboard and queries tell a goal from a topic now that the folder no longer does.
- The **Key Element** note is the in-folder hub for its area: `Wiki/<area>/<area>.md` (e.g. `Wiki/health/health.md`), with `type: key-element`.
- `key_element` still stores the slug of the area the note belongs to (its hub note's slug, which matches the folder name).
- People (`Wiki/people/`), Organizations (`Wiki/orgs/`), Documents (`Documents/`), and Projects (`Projects/<slug>/`) keep their own folders and do **not** use `type:`. Only the four Wiki entity types do. One exception: a build project hub carries `type: build` ([[GL-012-build-project-standard]]).
- Snapshot folders imported wholesale from another tool (for example a finance export under `Wiki/finances/`) hold opaque data and are exempt from this rule; their hub note carries a snapshot banner.

## Entity schemas

These are the canonical fields per entity. Field names are case-sensitive.

### People - `Wiki/people/<slug>.md`

```yaml
---
full_name: Jane Doe                        # required
first_name: Jane                           # optional, derived if absent
last_name: Doe                             # optional, derived if absent
relation: friend                           # colleague | friend | family | client | other
role: Product Designer
company: acme-corp                         # slug of an Organization
email: jane@example.com
phone: +1-415-555-0100                     # E.164 preferred
city: San Francisco
birth_date: 1990-03-14
linkedin_url: https://www.linkedin.com/in/janedoe
last_contact: 2026-05-09
tags:
  - work
  - design
---
```

Notes:
- `company` stores the slug of an Organization note. Per rule 4, the UI resolves it to the Organization's `name`.
- `relation` prefers one of `colleague`, `friend`, `family`, `client`, `other`. Free text accepted but limits queryability.
- Body section conventions: `## How we met`, `## Topics of common interest`, `## Notes`.

### Organizations - `Wiki/orgs/<slug>.md`

```yaml
---
name: Acme Corp                            # required
org_type: company                          # company | clinic | nonprofit | government | school | other
industry: software
website: https://www.acmecorp.example
email: hello@acmecorp.example
phone: +1-415-555-0199
city: San Francisco
tags:
  - vendor
---
```

Notes:
- `org_type` is the canonical key for the organization category. The frontmatter key is `org_type` to avoid colliding with the YAML reserved-feeling word `type`.
- Body section conventions: `## What they do`, `## How we work together`, `## Notes`.

### Projects - `Projects/<slug>/<slug>.md`

Projects live in the `Projects/` execution layer (folder name = slug = hub filename), not the `Wiki/` knowledge layer. The schema is unchanged, plus one hub field (`venture`). Projects do not use a `type:` field, except a build project hub, which carries `type: build` ([[GL-012-build-project-standard]]). See [[Projects/INDEX]] and [[Templates/project]].

```yaml
---
name: Ship the Pricing Page Refresh        # required
status: active                             # closed enum: active | planning | paused | done | archived
venture: null                              # slug of a venture if business work (e.g. acme-co), else null
target_date: 2026-07-15
key_element: work                          # slug of a Key Element it serves if personal, else null
phases:                                    # optional ordered milestones; omit for small projects
  - Discovery
  - Build
  - Launch
linked_goals:
  - hit-50-mrr-by-q3
linked_people:
  - jane-doe
tags:
  - marketing
---
```

Notes:
- `status` is a **closed enum** for projects: exactly one of `active`, `planning`, `paused`, `done`, `archived`. Do not invent synonyms - these five were normalized down from 11 drifted variants on 2026-06-10, and the [[Dashboard]] groups projects into one collapsible section per state in this exact order. Meanings:
  - `active` - being worked now.
  - `planning` - scoped but not yet in active execution.
  - `paused` - deliberately on hold, intended to resume.
  - `done` - shipped or complete, kept for reference.
  - `archived` - abandoned or retired (the graveyard).
- `venture` is the hub field: set it to a venture slug for business projects, `null` for personal ones. `venture` and `key_element` are the two "what does this serve" axes; a business project sets `venture`, a personal one sets `key_element`.
- `phases` is an optional ordered list of milestone names. When present, the dashboard groups the project's tasks by phase and draws a progress bar per phase (and one for the whole project), **calculated from task completion, never hand-entered**. Tasks point at a phase through their own `phase:` field (a string matching one of these). Omit `phases` for small projects; a hub plus flat tasks is fine. This is the AIOS analog of a master-plan-plus-spokes layout, but progress is derived, not typed.
- `key_element`, `venture`, `linked_goals`, `linked_people` all store slugs per rule 4.
- Tasks reference a project via the scalar `project: <slug>` field (scoping metadata), and an optional `phase: <name>` field within it. Neither is a `linked_*` array. See [[GL-004-task-resource-linking]].
- Body section conventions: `## Why this matters`, `## Current state / resume here`, `## Key files`, `## Decisions`.

### Goals - `Wiki/<area>/<slug>.md`, `type: goal`

```yaml
---
name: Hit $50K MRR by Q3                   # required
type: goal                                 # required - personal note type
status: active                             # planning | active | paused | done | abandoned
target_date: 2026-09-30
key_element: work                          # slug of a Key Element
linked_projects:
  - ship-pricing-refresh
tags:
  - revenue
---
```

Notes:
- A Goal is the destination; a Project is the work toward it. The relationship is `linked_projects` here, mirrored as `linked_goals` from the Project side.
- Body section conventions: `## Why this matters`, `## Definition of done`, `## Progress notes`.

### Habits - `Wiki/<area>/<slug>.md`, `type: habit`

```yaml
---
name: Morning Walk                         # required
type: habit                                # required - personal note type
cadence: daily                             # daily | weekdays | weekly | monthly | adhoc
status: active                             # active | paused | abandoned
started_on: 2026-04-01
key_element: health                        # slug of a Key Element
tags:
  - health
---
```

Notes:
- `cadence` is the rhythm; `status` is whether you are currently doing it.
- Streak tracking is a body-level concern (or an extension), not a frontmatter field. Frontmatter holds the definition, not the daily log.
- Body section conventions: `## Why this habit`, `## What it looks like`, `## Reflection`.

### Topics - `Wiki/<area>/<slug>.md`, `type: topic`

```yaml
---
name: Pricing Strategy                     # required
type: topic                                # required - personal note type
key_element: work                          # slug of a Key Element
parent_topic: business-strategy            # optional, slug of a parent Topic
tags:
  - strategy
---
```

Notes:
- A Topic is a recurring subject of thought, lighter than a Project, broader than a single Document.
- Topics can nest via `parent_topic` to a single parent. Multi-parent is not supported. Keep the tree clean.
- Body section conventions: `## What I think about here`, `## Open questions`, `## Sources`.

### Key Elements - `Wiki/<area>/<area>.md` (the in-folder hub), `type: key-element`

```yaml
---
name: Work                                 # required
type: key-element                          # required - personal note type
description_short: My professional life and the businesses I run
status: active                             # active | dormant
tags:
  - life
---
```

Notes:
- Key Elements are the browsable subject areas of the wiki (for example Identity, Health, Family, Money, Work, Learning, Home, Growth). The count grows as new subjects accumulate. Each one is the hub note inside its own area folder (`Wiki/<area>/<area>.md`).
- Other entities point to a Key Element via the `key_element` field on Projects, Goals, Habits, and Topics (the slug of the life-area hub note).
- Body section conventions: `## What this covers`, `## What good looks like`, `## What I am ignoring`.

### Documents - `Documents/<slug>.md`

```yaml
---
title: Apartment Lease 2026                # required
doc_type: contract                         # contract | id | invoice | warranty | medical | tax | other
physical_location: top drawer of the desk
digital_location: Dropbox/Legal/2026-lease.pdf
issued_on: 2026-01-15
expiry_date: 2027-01-14
renewal_trigger: 2026-11-15                # date to act, not the document's own deadline
linked_people:
  - jane-doe                               # tenant, landlord, etc.
linked_organizations:
  - acme-property-management
tags:
  - housing
---
```

Notes:
- `title` is the field, not `name`. Documents are identified by their title.
- `physical_location` and `digital_location` are independent. A document can have both, either, or neither.
- `renewal_trigger` is the date you want to be reminded to act. The actual `expiry_date` may be later.
- Body section conventions: `## Summary`, `## Key terms`, `## Notes`.

## Task `source` field (optional)

Where a task originated. Free text for manual tasks (`manual`, a brief id, a session reference). For tasks created from a plan, use the structured anchor form:

```
source: plan:<repo-relative-plan-path>#task-N
```

`task-N` is the plan's `## Task N:` / `### Task N:` heading number. This form is the idempotency key for the plan-to-task bridge and the basis for drift rule 6 (orphaned-from-plan). `validation-script.sh` treats `source` as optional, so no validator change is required.

## Provenance fields (`origin`, `ingested`)

Per [[GL-007-owner-writing-provenance]], notes carry authorship provenance:

- `origin: owner | ai | mixed` - who wrote the body. `owner` bodies are immutable to agents (frontmatter-only edits). Applies to any note; required on `Wiki/Journal/` notes and on new agent-written area notes.
- `ingested: true | false` - Journal notes only. `true` once an agent has mined the entry into derived area notes. Flip it in the same action that writes the derived note.

Legacy notes without `origin:` are treated as `owner` if in Journal, otherwise unknown; stamp them when touched.

## How to extend this Guideline

AIOS grows. New fields will surface. Two acceptable extension paths:

1. **Add a new optional field to an existing entity.** Edit the entity's schema above. Add the field with its typing rule. Commit. Older notes that lack the new field stay valid; the field is simply absent.

2. **Add a new entity type.** Higher cost. Requires either a new top-level folder (for a people/orgs/Documents-style entity) or a new `type:` value (for a Wiki subject-area entity), plus a new schema in this Guideline and a new template in [[Templates/INDEX]]. Do not do this casually.

Two rules that apply to both paths:

- **Pick one, document, never invent ad-hoc.** If two notes use different field names for the same thing, search and tooling both rot.
- **Never rename a field casually.** A rename here ripples to every note and template that uses the field. Coordinate the change and update the templates in the same pass.

## Cross-references

- [[GL-001-file-naming-conventions]] - slug rules, ISO date format, filename patterns.
- [[Templates/INDEX]] - copy-and-edit starter templates for every entity type defined here.

## Updates to this Guideline

If the rules change, update this file. Do not duplicate the change into SOPs, Workflows, or templates. They `[[wikilink]]` here and inherit the change automatically.
