<!-- aios:template start -->
# Workflows - Index

**Workflows are multi-agent compositions.** A Workflow describes how more than one specialist (often plus the user) collaborates to deliver a recurring outcome. Where an SOP is a single-agent skill, a Workflow is the choreography that strings skills together - think of Workflows the way Claude plugins compose skills into a flow.

Workflows are **emergent**. AIOS ships only the canonical flows that need to work on day one (daily journaling, external knowledge import). New Workflows get authored by the team when a multi-agent pattern repeats - Dispatch detects the pattern across session-logs and proposes the Workflow to the user.

Workflows reference SOPs and Guidelines via `[[wikilinks]]`. They never duplicate the steps or rules those files contain.

Filename pattern: `WS-NNN-<title>.md`. See [[GL-001-file-naming-conventions]] for slug rules.

## Active Workflows

| WS | Title | Owners | Description |
|---|---|---|---|
| WS-001 | [[WS-001-daily-journaling]] | Capture + Dispatch | How daily inputs (text, image, audio) flow into Journal, Images, and CRM. References [[SOP-001-how-to-add-a-new-specialist]] and [[GL-001-file-naming-conventions]]. |
| WS-002 | [[WS-002-import-external-knowledge-base]] | Curate (primary executor) + Tooling (connection-half when source needs OAuth/API/MCP) + Research (research for unfamiliar formats) | How an existing knowledge base (Heptabase, Notion, Obsidian, Roam, Logseq, Mem, Capacities, Apple Notes, Evernote, Tana via MCP, etc.) gets imported into your AIOS. Triggered by natural-language phrases (see root `AGENTS.md`). References [[GL-001-file-naming-conventions]], [[GL-002-frontmatter-conventions]]. |
| WS-003 | [[WS-003-workspace-upgrade]] | Curate (audit) + Dispatch (plan + apply orchestration) + relevant specialist per change | The back half of the knowledge-to-system loop: audit the AIOS against what the wiki now knows, plan specific edits, apply the approved ones (gated). Consumes the review queues that [[SOP-ingest-source]] fills. Triggered by natural-language phrases (see root `AGENTS.md`). References [[GL-001-file-naming-conventions]], [[GL-002-frontmatter-conventions]], [[GL-005-area-promotion]]. |
| WS-004 | [[WS-004-ingest-and-upgrade]] | Curate (ingest + scoped audit) + Dispatch (mini-plan + apply orchestration) + relevant specialist per change | One chained flow: ingest a single source, then immediately run a **scoped** audit of just that source's impact and surface only high-priority system changes (gated apply). Composes [[SOP-ingest-source]] (front half) with [[WS-003-workspace-upgrade]] Stage B/C mechanics. The quick-win sibling of WS-003's full sweep. Triggered by natural-language phrases (see root `AGENTS.md`). |

## When to write a new Workflow

- More than one specialist is involved.
- The activity recurs on a schedule or on a recurring trigger.
- The choreography (who hands off to whom) matters as much as the steps.

If only one specialist is involved, write an SOP instead - single-agent procedures are skills, not workflows.
If the rule is static and never executed, write a Guideline instead.
When any multi-agent handoff pattern repeats often enough to need codifying, that's the moment to author a new Workflow - not before.
<!-- aios:template end -->

## Local

Add your own rows here, as a table with the same columns as the template's table. Template updates never touch this section; they replace only the marked block above it.
