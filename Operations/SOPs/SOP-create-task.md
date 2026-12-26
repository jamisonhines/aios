# SOP - Create a Task

- **Owner:** any agent
- **Triggered by:** an agent or the user identifying a unit of work that won't finish this turn and should be picked up later
- **Output:** a new file in `Operations/tasks/open/`
- **References:** [[SOP-rebuild-task-index]], [[SOP-claim-task]], [[GL-001-file-naming-conventions]], [[GL-004-task-resource-linking]]

## Purpose

A task is a **resumption point**. Whoever opens this file later, the user, the assignee, a different agent, should be able to reconstruct the full working context one wikilink away. Creating a task well means making that resumption easy. The discipline of populating cross-references at creation is the whole job.

A task is also the **owning artifact for its working deliverables**. A Deliverables folder by itself is a working surface with no clean record of which workflow owns it. The owning task is the one place that record lives. See [[GL-004-task-resource-linking]].

## When to call this

You're talking to the user (or another agent) and a piece of work is identified that:
- Will not be finished in this turn, AND
- Should be remembered/handed off, AND
- Is not already covered by an existing task (grep first).

If those three are true, create a task. Otherwise just do it now.

## Inputs you need

| Input | Required | Notes |
|---|---|---|
| Title | yes | One sentence. No trailing period. |
| What this is | yes | A paragraph: what the work is, what success looks like. |
| **Project** | **yes** | Which project this belongs to (a slug from `Projects/`), or `null` for a standalone life/work task. If standalone, set `linked_my_life: [<key-element>]` so it groups on the dashboard. |
| Assignee | yes | Agent name or `unassigned` if routing is uncertain. |
| Priority | no | 1=urgent, 2=high, 3=normal (default), 4=low. |
| Tags | no | Lowercase, kebab- or snake-case. |
| Source | no | Where the request originated. |
| Parent | no | Task id of the parent if this is a sub-task. |
| Due date | no | ISO date. |
| **Cross-references** | **yes (each may be empty)** | The seven `linked_*` arrays. See step 4 below. |

## Steps

### 1. Check for duplicates

```bash
grep -ril "<keyword from title>" \
  "Operations/tasks/open" \
  "Operations/tasks/in-progress"
```

If a task already exists, append an update line to its `## Updates` section instead of creating a duplicate. Done.

### 2. Generate the task id

```bash
ID=$(node Operations/scripts/mint-task-id.mjs)
```

This calls the atomic claim minter, not a manual max-then-increment recipe. The old recipe
computed `MAX(existing NNN for today) + 1` from filenames and only retried if the exact file
path collided (same slug). It had no defense against two sessions computing the same `NNN`
for two *different* slugs in the same race window: both reads saw the same MAX before either
write landed, both writes succeeded because their filenames differed, and the `id:`
frontmatter silently collided. This happened four times on 2026-09-17 alone. `mint-task-id.mjs`
claims the `NNN` itself via an atomic `mkdir` before any slug is chosen, so a second session
racing for the same number gets `EEXIST` and moves on to the next one.

Need more than one id in a batch (e.g. decomposing a plan into several tasks at once)?
`node Operations/scripts/mint-task-id.mjs --count N` prints N unique ids, one per line.

### 3. Slug the title

```bash
SLUG=$(echo "<title>" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+|-+$//g' | cut -c1-50 | sed -E 's/-+$//')
FILENAME="${ID}-${SLUG}.md"
```

### 4. Confront the cross-references (the heart of this SOP)

Before writing the file, walk through the **seven** reference types and decide what applies. Empty arrays are valid; the discipline is doing the walk, not finding something to put in every slot. See [[GL-004-task-resource-linking]] for the one-way rule and slug formats.

| Reference type | Ask yourself |
|---|---|
| `linked_sops` | Is there an existing procedure in `Operations/SOPs/` that governs this kind of work? List the basenames. |
| `linked_workflows` | Is there an active arc in `Operations/Workflows/` that this fits inside? |
| `linked_guidelines` | Are there standards in `Operations/Guidelines/` that constrain how this should be done? |
| `linked_my_life` | Is there a Topic / Habit / Goal / Key Element in `Wiki/` (by subject area) that gives the user's context for why this is happening? |
| `linked_session_logs` | Which session(s) birthed or touched this? At minimum, the session you're in right now. |
| `linked_journal_entries` | Has the assignee (or anyone) written a journal entry that's relevant prior learning? Especially if the assignee is going to read this cold later. |
| `linked_deliverables` | Does this task have working artifacts in `Deliverables/`? Workups, manifests, briefs, drafts, attachments? List every single one. If the task births new deliverables later, **append them to `linked_deliverables` mid-work, do not wait for close**. The task is the one place that owns the deliverable→workflow link. |

For each, list basenames. Use grep when uncertain:

```bash
ls "Operations/SOPs/" | grep -i <keyword>
ls "Operations/Workflows/"
ls "Operations/Guidelines/"
find "Personal" -name "*.md" | grep -i <keyword>
find "Operations/session-logs" -name "*.md" | tail -5
find "Agents" -path "*/journal/*.md" | grep -i <keyword>
ls "Deliverables/" | grep -i <keyword>           # for linked_deliverables
```

Slug format for `linked_deliverables`: per [[GL-004-task-resource-linking]]. `<folder-slug>/<file-slug>` for sub-files inside a multi-file Deliverables folder, or `<folder-slug>` when pointing at the folder as a whole, or `<folder-slug>/manifest` when pointing at the manifest of a multi-file folder.

### 5. Write the file

Copy `Operations/tasks/_template.md` to `Operations/tasks/open/${FILENAME}`. Fill in:

- All identity, ownership, status, time, provenance fields
- All **seven** `linked_*` arrays (use `[]` if genuinely none, but only after walking step 4)
- Tags
- Body: `## What this is`, `## Context one click away`, `## Success criteria`, `## Updates`

The `## Context one click away` section in the body must mirror the frontmatter `linked_*` arrays as `[[wikilinks]]`. That's how the human reader gets one-click navigation. For `linked_deliverables`, use the `Working artifacts:` sub-bullet pattern in the template. Frontmatter is for machine reading; body wikilinks are for humans. Both populated, kept in sync.

`created` and `updated` are RFC3339 UTC: `date -u +%Y-%m-%dT%H:%M:%SZ`.

### 6. Append the first update line

```markdown
- 2026-05-10 12:34 (<your-agent-name>) - created
```

### 7. Rebuild the index

Run [[SOP-rebuild-task-index]]. Always.

### 8. Report back

Tell the calling user/agent:

```
Created [[<id>-<slug>]] (priority <N>, assignee <name>).
Cross-refs: <count of populated linked_* arrays>/7 populated.
```

## Project scoping (the `project:` field)

Every task carries one `project:` field in its frontmatter. It is **scoping metadata**, not a cross-reference: it decides which column the task lands in on the [[Dashboard]], and it is distinct from the one-way `linked_*` arrays in [[GL-004-task-resource-linking]].

- **Project task:** `project: <slug>` where `<slug>` is a folder under `Projects/` (e.g. `project: garden-redesign`). The task shows under that project on the dashboard.
- **Standalone task** (personal/work life stuff, not part of a project): `project: null` plus `linked_my_life: [<key-element>]`. The Key Element (one of the instance's subject areas, for example `health`, `family`, `money` or `work`) is the dashboard bucket. A standalone task with no `linked_my_life` lands in the dashboard's "Inbox."

## Lightweight quick tasks

A quick personal task does not need the full seven-array walk. "Call the plumber" is not a cold-resume project thread. For these, create a **minimal** task with only:

```yaml
id: tsk-YYYY-MM-DD-NNN
title: "Call the plumber"
status: open
project: null
linked_my_life: [family]
created: 2026-06-04T09:00:00Z
tags: [quick]
```

The `tags: [quick]` marker matters: `validation-script.sh` exempts `quick`-tagged tasks from the full seven-array requirement (it still checks the core fields: `id`, `title`, `status`, `created`, `project`). Without the marker the validator treats the file as a full task and flags the missing arrays.

The plugin's quick-add button creates exactly this shape (and tags it `quick`), and the agent may too. The heavy cross-reference walk (step 4) is for project work that needs cold resume, not errands. A quick task can be enriched later if it grows into real project work: add the missing `linked_*` arrays, set `project:`, and drop the `quick` tag then. Do not block a two-line errand on a seven-slot walk.

## Worked example (minimal - no deliverables yet)

User to Dispatch: "Tooling, the mux-webhook is throwing 401s. Please look into MUX_WEBHOOK_SECRET drift."

Dispatch's call:

```bash
TODAY=2026-05-09
NEXT=001
ID=tsk-2026-05-09-001
SLUG=mux-webhook-401
FILENAME=tsk-2026-05-09-001-mux-webhook-401.md
```

Step 4 - Dispatch walks the cross-references:

- `linked_sops` - `[SOP-claim-task]` (Tooling will follow this when picking up).
- `linked_workflows` - `[]` (no active workflow covers this; it's a one-off fire).
- `linked_guidelines` - `[]` (no standards apply; it's a config drift fix).
- `linked_my_life` - `[]` (this is internal infrastructure, not user life context).
- `linked_session_logs` - `[2026-05-09-22-30_dispatch_video-launch-coordination]` (the session it surfaced in).
- `linked_journal_entries` - `[]` (Tooling hasn't written a webhook journal entry yet. This task may birth one).
- `linked_deliverables` - `[]` (no working artifacts yet; this is a fix-in-place task, not a multi-file workup).

File written to `Operations/tasks/open/tsk-2026-05-09-001-mux-webhook-401.md`:

```markdown
---
id: tsk-2026-05-09-001
title: "Fix mux-webhook 401 / MUX_WEBHOOK_SECRET drift"
assignee: tooling
priority: 1
status: open
blocked_reason: null
blocked_by: null
created: 2026-05-09T22:37:11Z
updated: 2026-05-09T22:37:11Z
due: null
created_by: dispatch
source: dispatch-session-2026-05-09
parent: null
linked_sops: [SOP-claim-task]
linked_workflows: []
linked_guidelines: []
linked_my_life: []
linked_session_logs: [2026-05-09-22-30_dispatch_video-launch-coordination]
linked_journal_entries: []
linked_deliverables: []
tags: [infrastructure, mux, urgent]
---

# Fix mux-webhook 401 / MUX_WEBHOOK_SECRET drift

## What this is
The mux-webhook endpoint started returning 401 mid-launch. Suspected MUX_WEBHOOK_SECRET rotation that didn't propagate to the Vercel env var. User-visible impact: Mux callbacks for video processing aren't being delivered.

## Context one click away
- Procedure: [[SOP-claim-task]]
- Birthed in: [[2026-05-09-22-30_dispatch_video-launch-coordination]]

## Success criteria
- mux-webhook returns 200 on a test signed payload
- Env var documented so this can't recur silently
- Root cause noted

## Updates
- 2026-05-09 22:37 (dispatch) - created

## Outcome
_(filled when status flips to done)_
```

Then `SOP-rebuild-task-index` and report: `Created [[tsk-2026-05-09-001-mux-webhook-401]] (priority 1, assignee tooling). Cross-refs: 2/7 populated (linked_sops, linked_session_logs).`

## Worked example (with `linked_deliverables` populated)

User to Dispatch: "Tooling, install a new MCP server. There's a workup in Deliverables already, plus a security check pending."

Tooling identifies the task wraps four working artifacts already on disk under `Deliverables/2026-05-12-mcp-install/`. The seven-array walk produces:

```yaml
---
id: tsk-2026-05-12-001
title: "Install <name> MCP (workup → security check → keys → install → smoke test)"
assignee: tooling
priority: 2
status: open
blocked_reason: awaiting security re-verification + user API keys
blocked_by: null
created: 2026-05-12T12:56:20Z
updated: 2026-05-12T18:30:00Z
due: null
created_by: tooling
source: dispatch-brief-2026-05-12
parent: null
linked_sops:
  - SOP-create-task
  - SOP-claim-task
  - SOP-close-task
  - SOP-write-session-log
linked_workflows: []
linked_guidelines:
  - GL-004-task-resource-linking
linked_my_life: []
linked_session_logs:
  - 2026-05-12-23-15_recruit_shim-tool-allowlist-audit
linked_journal_entries: []
linked_deliverables:
  - 2026-05-12-mcp-install/workup
  - 2026-05-12-mcp-install/workup-v2
  - 2026-05-12-mcp-install/shim-amendments
  - 2026-05-12-mcp-install/user-checklist
tags: [mcp, install, blocked-on-user-keys]
---
```

The body's `## Context one click away` block mirrors:

```markdown
- Procedure (task moves): [[SOP-claim-task]], [[SOP-close-task]]
- Procedure (session-log at install): [[SOP-write-session-log]]
- Guideline: [[GL-004-task-resource-linking]]
- Most recent context: [[2026-05-12-23-15_recruit_shim-tool-allowlist-audit]]
- Working artifacts:
  - [[workup]]
  - [[workup-v2]]
  - [[shim-amendments]]
  - [[user-checklist]]
```

Report back: `Created [[tsk-2026-05-12-001-install-mcp]] (priority 2, assignee tooling). Cross-refs: 4/7 populated (sops, guidelines, session_logs, deliverables).`

## The `source` field and the plan-to-task bridge

When a task comes from a plan, set its provenance as a stable plan anchor:

```
source: plan:<repo-relative-plan-path>#task-N
```

This is both the task's origin and the idempotency key used by the bridge (`/decompose-plan`, backed by `Operations/scripts/decompose-plan.mjs`): re-running the bridge after a plan edit creates only genuinely new steps, never duplicates. If a plan step is later removed, the task becomes an orphan; `aios-health.mjs` drift rule 6 ("orphaned-from-plan") flags it for a confirmed cancel rather than deleting it.

Manual tasks keep `source: manual` (or a session/brief reference). Only bridge- and plan-derived tasks use the `plan:...#...` form.

## Common mistakes

- **Skipping the cross-reference walk** because "I don't know what applies." That's exactly when the walk matters most. The walk forces you to grep and confirm. Empty arrays are fine; not having walked is not.
- Creating a task for something you're about to do this turn. Just do it.
- Skipping the duplicate check.
- Forgetting `created_by`. The audit trail dies without it.
- Putting the assignee in the body instead of the frontmatter. Frontmatter is the source of truth for routing.
- Listing wikilinks in the body but forgetting to mirror them in `linked_*` frontmatter (or vice versa). They have to match.
- Wrapping basenames in `[[...]]` inside YAML frontmatter. Obsidian doesn't render YAML wikilinks reliably. YAML uses bare basenames; the body uses `[[basename]]`.
- **Adding `linked_tasks` to a resource** (deliverable / journal / session log / SOP / WS / GL / My Life entry). Pre-GL-004 violation. The link is one-way: task→resource, never the reverse. See [[GL-004-task-resource-linking]].
- **Forgetting to add a deliverable to `linked_deliverables` when you create it mid-task.** The task is the *only* place a deliverable's owning workflow is recorded. If you wrote a workup at 2pm and forgot to append it to the task's `linked_deliverables` until close, the deliverable was orphan for the entire afternoon. Anyone resuming the task in between had no way to find it from frontmatter.
