# GL-008 - Tool-Use Hygiene (this environment's sharp edges)

> Environment facts that have repeatedly cost sessions real time. These are not preferences and not general best practice: they are how *this* machine and *this* harness actually behave. Both rules below were logged, routed to memory, and recurred anyway, because memory is not a surface any agent reads. They live here so every agent hits them on invoke.

## Rule 1 - Never rely on persisted Bash cwd

The Bash tool's working directory persists between calls, which sounds convenient and is a trap: any earlier `cd` (yours, or one from twenty calls ago) silently changes where the next relative path resolves. The failure is not an error, it is a wrong answer. A `ls Operations/` that returns "No such file or directory" in a vault that plainly has one, or a bare `npx tsc` resolving against the wrong project.

**Always prefix project commands with the absolute project directory:**

```bash
cd <absolute-project-dir> && npx tsc --noEmit
```

The compound `cd &&` form is the reliable one. For reads, pass absolute paths rather than relative ones. Do not assume you are where you were.

## Rule 2 - With context-mode active, HTTP that redirects is intercepted

When a context-management layer (context-mode or similar) is on, direct `WebFetch` and inline shell HTTP are hooked and redirected to its own tools. Anything that follows a redirect (auth-gated downloads, localhost APIs, model or asset registries) will be intercepted or blocked.

**Do this instead:**

- Use the context tools directly: the fetch-and-index tool for URLs, the sandboxed execute tool for APIs and binaries. They keep raw bytes out of context, which is the point.
- When you need plain node, write a small **script FILE** and run it (`node fetch-thing.mjs`). Never inline `node -e 'fetch(...)'` and never `curl -L`.

**Subagents cannot fetch at all.** `WebFetch` is blocked inside them and the context tools are absent from their tool schema. So never hand a subagent a scraping, download, or harvest step: it will die or silently return nothing. Do the fetch yourself in the main session and pass the subagent the resulting **file paths**.

## Why these are Guidelines and not memory

Agents read their contract every run, Guidelines and SOPs on invoke, and their journal before work. They do not read the orchestrator's memory and they do not live-read the wiki. A lesson filed only to memory changes nothing about what a subagent does, which is precisely how both rules above survived being "fixed." When a friction lesson is about *behavior*, it must land on an agent-facing surface or it will recur.

## Cross-references

- [[friction-log]] - the ledger these were graduated out of
- [[GL-003-context-routing]] - the sibling context-cost rule (load only what you need)
- [[WS-003-workspace-upgrade]] - the Workflow that promotes lessons out of the ledger
