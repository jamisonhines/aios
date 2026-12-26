<!-- aios:template start -->
# Guidelines - Index

**Guidelines are general rules every agent reads on every relevant action.** Where SOPs are skills (procedures the agent runs) and Workflows are compositions (multi-agent choreography), Guidelines are the static rules and constraints that hold the whole system together. Naming, frontmatter, linking, routing. SOPs and Workflows `[[wikilink]]` to Guidelines rather than duplicating the rules.

Filename pattern: `GL-NNN-<title>.md`.

## Active Guidelines

| GL | Title | Description |
|---|---|---|
| GL-001 | [[GL-001-file-naming-conventions]] | Kebab-case rules, ISO date prefix on date-driven files, slug rules, image filename pattern. |
| GL-002 | [[GL-002-frontmatter-conventions]] | YAML frontmatter field schemas for all 8 entity types, typing rules, foreign-key convention. |
| GL-003 | [[GL-003-context-routing]] | Load only the section you need: hubs route to sections not files, CONTEXT.md per area, one-way refs, line caps. Adapted from Jake Van Clief's ICM. Added 2026-06-03. |
| GL-004 | [[GL-004-task-resource-linking]] | One-way Task → Resource linking rule, seven-array task frontmatter contract, `linked_deliverables` slug format, archive-on-close cascade. Read by [[SOP-create-task]], [[SOP-claim-task]], [[SOP-close-task]]. |
| GL-005 | [[GL-005-area-promotion]] | How new Wiki subject-area folders are born: Capture proposes, Curate promotes (or ingest creates-and-reports). Confirmation gate against sprawl. |
| GL-006 | [[GL-006-layer-boundaries]] | Wiki / Projects / Operations layer boundaries + the decision test. Domain how-tos are Wiki (SSOT); only system procedures are Operations/SOPs. Added 2026-06-09. |
| GL-007 | [[GL-007-owner-writing-provenance]] | The owner's raw writing vs AI-derived notes: Journal is the immutable raw layer (`origin: owner`, body never edited by agents), areas hold derived notes (`origin: ai`) that link back; `ingested:` flags mined entries. Added 2026-07-08. |
| GL-008 | [[GL-008-tool-use-hygiene]] | This environment's sharp edges: never rely on persisted Bash cwd (absolute-prefix every project command), and with a context-management layer active use its tools or a script FILE for any redirecting HTTP (subagents cannot fetch at all). |
| GL-009 | [[GL-009-mutation-proof-your-fix]] | A green suite is not evidence: break every fix on purpose and report the literal FAIL line before calling it verified. Commit, mutate, record FAIL, revert. Mutate the call site, not the unit. |
| GL-010 | [[GL-010-honest-absence]] | A screen that says "nothing here" must have looked. Every UI reporting absence distinguishes "checked and empty" from "could not check" from "present elsewhere". Mocks must reproduce failure shapes, not just success shapes. |
| GL-009-history | [[GL-009-history]] | Genericized pre-slim narratives and rationale; not part of agent startup reads. |
| GL-009-cat | [[GL-009-traps-catalogue]] | Companion catalogue to GL-009: short mutation-proofing and test-integrity trap entries, kept out of the host memory index. |
| GL-011 | [[GL-011-session-coordination]] | Independent memory and concurrency adoption, live claims, liveness checks, archive hygiene and accounting warnings. |
| GL-012 | [[GL-012-build-project-standard]] | One way to run every build project (code or a site that ships): hub pointer, one-page STATE.md rewritten at close, decisions and questions; PRODUCT, RULES, PRIORITIES and the ledger only when their trigger fires. Sized small, medium, large. |
| GL-011-cat | [[GL-011-traps-catalogue]] | Ledger, claim and resume failure modes. |

## When to write a new Guideline

- The rule is static and applies across many files or procedures.
- More than one SOP or Workflow needs to know about it.
- Without it, you would copy-paste the same rule into multiple files.

If you find yourself restating the same rule in two files, stop and write a Guideline. Then `[[wikilink]]` to it from both files.

*Reserved:* GL-013 onward. Do not back-fill these slots without coordinating across the team.
<!-- aios:template end -->

## Local

Add your own rows here, as a table with the same columns as the template's table. Template updates never touch this section; they replace only the marked block above it.
