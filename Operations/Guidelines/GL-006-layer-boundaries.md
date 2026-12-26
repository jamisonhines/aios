# GL-006 - Layer Boundaries (Wiki / Projects / Operations)

> The rule that decides which top-level layer a file belongs to. Resolves the recurring "is this a Wiki thing or an Operations thing?" question once, so it is never relitigated per file. Anchored in the SSOT Golden Rule in [[AGENTS]].

## The three layers

| Layer | Answers | Holds | Lifecycle? |
|---|---|---|---|
| **Wiki** | What do I *know*? | Facts, decisions, people, orgs, products, prices, voice, domain how-tos | No. True until edited. |
| **Projects** | What am I *working on*? | One folder per active initiative: its hub plus sub-files | Yes. The initiative completes. |
| **Operations** | How does the *system* run? | Vault SOPs, Guidelines, Workflows, the `tasks/` queue, session-logs, automation, scripts | Standing machinery. |

## The test (apply to any file)

1. Standing truth you look up → **Wiki**.
2. An initiative you are actively driving to done → **Projects**.
3. How the system itself runs, reusable across every topic → **Operations**.

## Boundary cases (where the question actually gets asked)

- **Domain how-tos are Wiki, not Operations.** "How we handle a sales objection," "how a tour is guided" is business *knowledge* you consult, so it lives in the Wiki next to the products and prices it references (e.g. a `sop-sales` page). Only **system** procedures (how to create a task, close a session, hire a specialist) are `Operations/SOPs`. Same word "SOP," two senses: domain knowledge → Wiki, system procedure → Operations.
- **Templates split by what they template.** Email and sales copy is business knowledge → Wiki. Entity scaffolds (blank person / org / project forms) are system machinery → `Operations/Templates`.
- **Tasks vs Projects.** `Projects/` holds the per-initiative hubs (the "what am I doing on X"). `Operations/tasks/` holds the flat, status-bearing atomic task queue the dashboard aggregates. Project = container; task = work-item with state. Both are real; they are not duplicates.
- **Logs.** Operational records (session-logs, a draft-learning-log) live where they are produced. Durable *learnings* extracted from them get promoted back into the Wiki. That promotion is the knowledge loop, not duplication.

## Why it matters

Two copies of one fact drift (the SSOT Golden Rule). The layer test gives every fact exactly one obvious home. When a file feels like it could live in two layers, it is almost always knowledge that belongs in the Wiki, with the machinery in Operations linking to it.
