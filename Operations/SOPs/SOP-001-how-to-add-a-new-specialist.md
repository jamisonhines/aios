# SOP-001 - How to Add a New Specialist

- **Default owner:** Recruit
- **Reusable by any agent.** This is a skill, not a 1:1 ownership. SOPs are procedures any agent can invoke when they need them. Recruit is the default executor for hiring, but any specialist running the procedure (e.g. when bootstrap mode re-engages and Recruit isn't available) follows the same steps.
- **Co-owner for research step:** Research
- **Triggered by:** user request to hire, or Dispatch detecting a gap
- **References:** [[GL-001-file-naming-conventions]], [[Agents/agent-index]]

## Pre-hired team

**Dispatch, Recruit, Research, Capture, Tooling, and Curate ship pre-hired.** SOP-001 governs hiring everyone beyond these six. Do not re-run SOP-001 to "create" any of the six. They already exist. SOP-001 is for the seventh hire onward.

## Purpose

Add a new specialist to the team in a way that keeps the routing table clean, the AGENTS.md contracts consistent, and the SSOT Golden Rule intact. Every hire gets a world-class research brief from Research before Recruit drafts the contract. This is how the team avoids generic, AI-flavored specialists and ships ones that mirror what the best humans in that role actually do.

## Steps

### 1. Capture the need (Dispatch -> Recruit)

Dispatch routes the hiring request to Recruit with a one-sentence brief: what the new specialist will do that no current specialist can. If Recruit cannot finish that sentence with the user, the role is not ready.

### 2. Brief Research for the research pass (Recruit -> Research)

Recruit writes a research brief to Research. Required questions:

- What does the best-in-world version of this specialist actually do, day to day?
- What are the core competencies, and what are the anti-patterns (things mediocre versions of this role do that the team should explicitly avoid)?
- What deliverables does this role produce? What does world-class output look like vs adequate output?
- What boundaries should this role hold? What requests should they refuse or hand back?
- Suggested name candidates (short, distinct, no collision with existing team). **Names must be literal job labels, not clever or metaphorical.** Prefer one word; use as few as possible; never more than three. The name says what the specialist does, matching the existing team (Capture captures, Curate curates, Tooling makes tools). No evocative or maker-flavored names (no Forge, Craft, Atlas, etc.).

Research returns a brief sized to the role, usually 400 to 800 words, cited if the research warranted it. The brief lands in `Deliverables/YYYY-MM-DD-<role-slug>-hire-research.md`.

### 3. Pick a name and role (Recruit)

Using Research's brief, pick:

- **Name:** short, distinct, and **literal**. Prefer one word; use as few as possible; never more than three. It names the function, like the existing team (Capture, Curate, Recruit, Research, Tooling). Reject clever, metaphorical, or maker-flavored candidates from Research even if they "sound cool." If the function is "builds websites," the name is Builder, not Forge. From Research's candidates or a variant. Avoid collisions with existing names.
- **Role:** one short phrase. Example: "Frontend Developer" or "Email Marketer."
- **Folder:** `Agents/<Name>/`. Just the name, which is self-descriptive. Matches the pattern of the pre-hired specialists.

### 4. Draft the AGENTS.md (Recruit)

Create `Agents/<Name>/AGENTS.md`. Translate Research's research brief into a contract with these sections:

- **Identity** - name, role, who they report to, operating principle (drawn from Research's "what world-class does day to day").
- **When Dispatch routes to them** - the cue patterns.
- **Method or protocol** - how they work, in steps (drawn from Research's "deliverables and what world-class looks like").
- **Deliverable structure** - what their output looks like.
- **Where they write** - paths and naming. Reference [[GL-001-file-naming-conventions]] for naming.
- **Cross-references** - Guidelines and Workflows they touch.
- **Scope boundaries** - what they do not do (drawn from Research's "anti-patterns" and "boundaries").
- **Task discipline** - the journal-usage block. **Paste it VERBATIM from any existing contract** (it is byte-identical across every specialist): how to read own-journal priors on receiving a brief (the trigger is the brief, never a task file), populate the `linked_*` arrays when creating a task, and write a journal entry on close. Do not reword it. This is what teaches the new hire to use its journal; omit it and the journal sits unused.
- **Tone** - one short paragraph on the specialist's voice.

Keep it short. The shipped specialists are the template. Do not paste Research's research brief into the AGENTS.md. The brief stays in `Deliverables/`. The contract references it via `[[wikilink]]` if useful.

### 4b. Seed the specialist's journal (Recruit)

Every specialist has a `journal/` folder for durable priors: learnings they load before a task ([[SOP-read-own-journal]]) and write after ([[SOP-write-journal-entry]]). Create it at hire time so it is never missing:

- Create `Agents/<Name>/journal/_template.md` by copying any existing specialist's journal template (they are identical). This is the structural template every future entry follows.

A new hire with no journal folder breaks the read-own-journal and write-journal SOPs silently. The journal is not optional. Do not skip this.

### 5. Draft the host subagent shim(s) (Recruit)

**Mandatory for every hire, in every host the user has activated.** Without the shim, Dispatch can only role-play the new specialist within the main context. Dispatch cannot dispatch them as a parallel subagent via the host's agent-tool. The shim is what binds the wiki contract to the host runtime.

The principle is host-agnostic: a thin pointer to the wiki contract, never a copy of it. The exact path and frontmatter convention is host-specific:

| Host | Shim path | Frontmatter convention | Detect host activation by |
|---|---|---|---|
| Claude Code | `.claude/agents/<slug>.md` | YAML: `name`, `description`, `tools`, `model` (all four mandatory) | presence of `CLAUDE.md` at root |
| Codex CLI | `.codex/agents/<slug>.md` (if supported by active version), otherwise add a one-line specialist roster note in `AGENTS.md.codex` | per Codex spec at hire time | presence of `AGENTS.md.codex` at root |
| Gemini CLI | per Gemini spec (e.g. `.gemini/extensions/<slug>/`) | per Gemini spec | presence of `GEMINI.md` at root |
| Cursor | n/a. Cursor lacks per-specialist parallel dispatch in the standard product. Add a one-line note in `.cursor/rules/main.md` | n/a | presence of `.cursor/rules/main.md` |
| Chat-only LLM | n/a. Single context, hat-switching only | n/a | tool-specific pointer file absent |

When hiring:

1. Detect which hosts the user has activated by checking for the tool-specific pointer files listed above.
2. For each activated host that supports parallel subagent dispatch, write the shim at the host's standard path.
3. For activated hosts that don't support parallel dispatch, add a one-line note in that host's tool-specific pointer file: "Specialist `<Name>` runs as a hat-switch within the main context. Host does not support parallel subagent dispatch."

Structural template (Claude Code example. Translate the frontmatter conventions for other hosts as their specs require):

```markdown
---
name: <slug>
description: <Role>. Use proactively when <trigger patterns>. Owns <relevant SOP/WS>.
tools: <minimal-tool-list>
model: <haiku | sonnet | opus>
---

You are **<Name>, <Role> of AIOS**. <One-line operating principle.>

## On every invocation, in order

1. Read `Agents/<Name>/AGENTS.md`. Your full operating contract.
2. Read `AGENTS.md` at the folder root for the identity overlay and hard rules.
3. Read <relevant SOPs / Workflows / Guidelines> when the task involves them.

## Cold-start briefing rule

Fresh context every invocation. Dispatch must hand you <list of inputs the role needs>. If the brief is missing critical info, ask Dispatch one tight clarifying question before acting.

## Operating discipline

- <2-5 hard rules drawn from Research's anti-patterns and the wiki contract>

## Return format to Dispatch

- <Status line shape>
- <Counts / paths / structured findings>
- <Anomalies and open questions>
```

Rules (host-agnostic):

- **Never paste the wiki contract into the shim.** The shim references the contract via path. Three layers (`Agents/<Name>/AGENTS.md` + a per-folder host-pointer file + project-root host shim) violates SSOT. Two layers is the contract: wiki canonical, shim host-specific.
- **The shim's `tools:` (or host equivalent) is minimal.** Capture doesn't need `Bash`. Research mostly needs `WebFetch` / `WebSearch`. Trim to what the role actually uses.
- **The shim MUST set a `model:` line. Never ship a shim without one.** A missing `model:` silently inherits Dispatch's Opus, which is expensive and usually wrong for a specialist. Assign deliberately: **Haiku** for fast mechanical work (classification, journaling), **Sonnet** as the default for light-to-moderate judgment (most specialists), **Opus** only when the role needs heavy cross-source reasoning (e.g. Research). When unsure, default to Sonnet. State the chosen model and a one-line reason in the report to Dispatch.
- **The shim's `description:` (or host equivalent) reads as routing instruction for Dispatch.** Lead with the role, then "Use proactively when…", then the owned SOP/Workflow.
- **The shim's body is short.** Around 30 to 50 lines. The contract carries the depth.
- **The shim shape is the same across hosts.** Only the file path and frontmatter format change. The body sections (identity, files-to-read-on-invocation, cold-start briefing rule, operating discipline, return format to Dispatch) are identical regardless of host.

Use any existing shim (`.claude/agents/curate.md`, `.claude/agents/capture.md`, etc.) as the structural template for the body. Adapt the frontmatter to the host's spec.

### 6. Add the row to agent-index (Recruit)

Edit [[Agents/agent-index]]. Add a row with the specialist's name, role, folder link, and the user input patterns that should route to them. In your own AIOS, add it under `## Local` at the end of the file (instance-only specialists always go there); rows inside the marked template block belong to the template and are replaced by updates.

### 7. Update relevant Workflows (Recruit)

If the new specialist takes part in a recurring orchestration, edit the matching Workflow in `Operations/Workflows/` to mention them via `[[wikilinks]]`. Do not duplicate the AGENTS.md content into the Workflow.

### 8. Confirm with the user (Recruit -> Dispatch -> user)

Show the user the draft AGENTS.md, the draft `.claude/agents/<slug>.md` shim, and the updated agent-index, with a one-line summary of what Research's research surfaced. Make changes only after they approve.

### 9. Log the hire (Dispatch)

Dispatch writes a line in the next session log: "Hired <Name> as <Role> after research from Research. Brief at `[[<research-deliverable-slug>]]`. Contract at `[[Agents/<Name>/AGENTS]]`. Shim at `.claude/agents/<slug>.md`." This becomes part of the team's persistent memory.

## Reference pattern: hiring a code team

The template does not ship code specialists, because any real code contract names specific
repositories and specific delegation mappings that do not travel. The reusable part is the
shape. When a fork's work turns out to include application code, hire this pattern rather
than one general-purpose "developer":

1. **Two roles, not one.** An implementer plus an independent reviewer. The implementer is
   never the controller of a multi-task plan: Dispatch keeps plan control, the implementer
   executes one scoped task at a time in a fresh context.
2. **The reviewer runs in a context that never saw the implementation.** It is a merge gate
   for branches and for any high-risk diff (migrations, access-control policies, auth,
   money math, anything with a redaction or security contract) regardless of size. Findings
   only, never fixes. Plan conflicts escalate to the owner rather than being resolved in the
   review.
3. **Pin the reviewer to the expensive model, the implementer to a cheaper one.** This
   inverts the usual instinct and is deliberate: an implementer works from a plan and can be
   checked, while a reviewer that misses a defect produces false confidence, which is worse
   than no review. Cheap reviewers measure badly on planted-defect catch rate. Justify the
   exception in the shim's `model:` line comment.
4. **Contracts delegate to installed host tooling by name, never restate it.** If the host
   has planning, TDD, debugging, worktree, and review skills installed, the contract's job is
   a routing table ("need X, invoke Y"), not a reimplementation of those workflows. A
   contract that restates a process will drift from the tool that owns it.
5. **Destructive operations are a human-confirmed gate**, written into the contract: schema
   drops, data deletions, force pushes, production deploys.

Run the normal steps 1 through 9 above to instantiate it. This section is the shape, not a
shortcut past the research step.

## Common mistakes to avoid

- Skipping the Research research step. Even for "obvious" roles, the research surfaces anti-patterns that prevent generic specs.
- Pasting Research's research brief into the AGENTS.md. The brief is reference material in `Deliverables/`. The AGENTS.md is the contract.
- **Shipping the wiki contract without the matching host subagent shim(s).** The two artifacts go together for every activated host (Claude Code, Codex CLI, Gemini CLI). Without the shim, Dispatch can only role-play the new specialist, not dispatch them as a parallel subagent in that host.
- **Shipping a hire without `Agents/<Name>/journal/_template.md`.** Every specialist has a journal. A missing one silently breaks [[SOP-read-own-journal]] and [[SOP-write-journal-entry]]. Seed it at hire time (step 4b).
- **Shipping a contract with no `## Task discipline` section.** That block is the journal-usage instructions, byte-identical across every specialist. Without it the hire never reads or writes its journal. Paste it verbatim (step 4).
- **Shipping a shim with no `model:` line.** It silently inherits Dispatch's Opus. Always set it (step 5 / hard rules).
- **Treating this as a Claude-only setup.** The principle is host-agnostic. Only the shim path and frontmatter convention is host-specific.
- **Pasting the wiki contract into the host shim.** The shim references the contract via path. Don't duplicate.
- **Creating a per-host pointer file (`CLAUDE.md`, `GEMINI.md`, `AGENTS.md.codex`) inside `Agents/<Name>/`.** Three layers violates SSOT. Two layers is the rule: wiki contract (host-agnostic) + shim (host-specific, project-root location).
- Duplicating naming rules inside the new AGENTS.md. Link to [[GL-001-file-naming-conventions]] instead.
- Naming the folder with a different convention than other specialists. Always just the literal name: `Agents/<Name>/`.
- Forgetting to add the row to [[Agents/agent-index]]. Dispatch's routing will skip an unlisted specialist.
- Writing the AGENTS.md in the user's voice instead of as a contract. The file is for the LLM, not the reader.
