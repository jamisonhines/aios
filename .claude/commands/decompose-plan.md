# decompose-plan

Turn a project's plan into task files, idempotently. Wraps `Operations/scripts/decompose-plan.mjs`.

## When to use
- A `planning` project has a plan doc but zero tasks (drift rule 2, "planned, not decomposed").
- A plan gained new `## Task N:` steps and you want the new ones filed as tasks.

## Usage
```
NODE=node
# preview first
$NODE Operations/scripts/decompose-plan.mjs <plan-path> <project-slug> --phase "<phase name>" --dry-run
# then write for real
$NODE Operations/scripts/decompose-plan.mjs <plan-path> <project-slug> --phase "<phase name>"
```

## What it does
- Extracts every `## Task N:` and `### Task N:` heading from the plan (milestone granularity, sub-steps are ignored).
- Sets each task's `source: plan:<repo-relative-plan-path>#task-N`. This is the idempotency key and provenance.
- Skips any task whose source anchor already exists; creates only the new ones; rebuilds INDEX.md.

## What it does not do
- It does not parse arbitrary prose plans. For non-standard formats, extract the task list by judgment and create the tasks by hand following SOP-create-task, still setting the `source: plan:...#...` anchor so rule 6 can track them.
- It does not delete or cancel tasks. Orphaned tasks (plan step removed) are flagged by `aios-health.mjs` (drift rule 6) for a confirmed cancel.

## Always confirm before a non-dry write on a project you have not decomposed before.
