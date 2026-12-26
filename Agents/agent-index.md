<!-- aios:template start -->
# Agents - Index

Who does what on the team. Dispatch checks this table for each incoming request and sends the work to the matching specialist.

| Specialist | Role | Folder | Gets the work when |
|---|---|---|---|
| Dispatch | Orchestrator, Librarian, Session-Log Author | [[Agents/Dispatch/AGENTS]] | Every request lands here first. Dispatch never does domain work directly. Dispatch routes, then synthesizes. |
| Recruit | Hiring | [[Agents/Recruit/AGENTS]] | User wants to hire a new specialist, retire one, or audit team hygiene. Default owner of [[SOP-001-how-to-add-a-new-specialist]]. |
| Research | Research | [[Agents/Research/AGENTS]] | User asks a question that needs cross-source verification, fact-checking, or structured intelligence. |
| Capture | Journal and Capture | [[Agents/Capture/AGENTS]] | User shares thoughts, screenshots, voice notes, photos, or anything that needs to land in the Journal or Wiki. See [[WS-001-daily-journaling]]. |
| Tooling | Automation | [[Agents/Tooling/AGENTS]] | API integrations, MCP servers, webhooks, OAuth flows, automation scripts. Connection layer for external imports: fetches the bytes, hands off to Curate. Wires up external image generators when local image-gen isn't available. |
| Curate | Knowledge Base | [[Agents/Curate/AGENTS]] | External knowledge imports: primary executor of [[WS-002-import-external-knowledge-base]]. Frontmatter integrity audits, schema drift, GL-002 compliance. Optional host-memory, project-state and runbook hygiene; fact-integrity sweeps of downstream gates. |
| Coder | Implementer | [[Agents/Coder/AGENTS]] | Application code, migrations, RLS, auth, pricing, redaction and game assets. Never plan controller. |
| Reviewer | Independent merge gate | [[Agents/Reviewer/AGENTS]] | Whole branches and high-risk diffs in a fresh context. Opus pin preserved; findings only. |
| Web Builder | Browser surfaces | [[Agents/Web Builder/AGENTS]] | Layout, copy, SEO, accessibility and preview deploys. Real-browser capture, not severity verdict. Backend routes to Coder. |

## Parked specialists (not dispatchable)


## Instance-only specialists (excluded from `aios-template`)

Specialists hired for THIS instance's own domain, which a generic fork has no use for (they own a
specific business's data, accounts, or systems). They are fully dispatchable in the instance that
hired them and must never be ported into the template.

Mark each one in at least three places so no single missed file lets it leak into a fork: a row in
the `## Local` section at the end of this file (outside the template block, so template updates never
erase it), a template-scope callout at the top of its `Agents/<Name>/AGENTS.md`, and a
`TEMPLATE-EXCLUDE` HTML comment plus a "Template scope" section in its `.claude/agents/<slug>.md`
shim. Add a matching entry to the template manifest's exclusion list.

_(none in the template by definition; list them under `## Local` at the end of this file)_

## Bootstrap rule

If this table shrinks below 3 rows, Dispatch switches to Bootstrap Mode and prompts the user to hire replacements via Recruit.

## Adding a new specialist

Follow [[SOP-001-how-to-add-a-new-specialist]]. Recruit owns this procedure.

## Picking a roster per deployment

Not every AIOS install needs all of these. When setting up AIOS for a specific person or business, keep the specialists that fit the work and remove the rest. Hire more through Recruit when the need is real.
<!-- aios:template end -->

## Local

Add your own specialists here, instance-only hires included, as a table with the same columns as the template's table. Dispatch reads this section when routing, like the table above. Template updates never touch this section; they replace only the marked block above it.
