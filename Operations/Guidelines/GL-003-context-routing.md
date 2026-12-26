# GL-003 - Context Routing (load only the section you need)

> A general rule every agent reads when navigating the wiki. Adapted from the Interpreted Context Methodology (ICM) by Jake Van Clief: folder structure and contracts carry the routing, so an agent loads only the context a task needs.

## The rule

Do not load whole files (or whole folders) "to be safe." Load only the specific section a hub or `CONTEXT.md` points you to. Less irrelevant context means better model output and lower token cost. This is prevention, not compression.

## How

- **Hub/index notes route to sections, not files.** A hub's "Where to look" table names the file AND the section (`[[file]]` plus the section heading). Follow it, read that section only.
- **CONTEXT.md per area.** A venture or project folder may carry a `CONTEXT.md` with Inputs / What's here / Outputs tables (source | location | scope | why). It is the contract for what to load.
- **One-way references.** If A points to B, B does not point back to A. Prevents loops, scales linearly.
- **Canonical source per fact.** Every fact has one home; everything else links to it (the SSOT Golden Rule in [[AGENTS]]). The moment a fact lives in two files, they drift.

## Size caps (keep context lean)

- Hub and `CONTEXT.md` files: under ~80 lines.
- Reference / knowledge notes: under ~200 lines. Past that, split and route.

## When NOT to section-route

Small notes (a Person, a short Topic) load whole. That's fine. Routing matters for large reference material and deep external wikis (e.g. a large external operational wiki): point to the section, never pull the whole thing.
