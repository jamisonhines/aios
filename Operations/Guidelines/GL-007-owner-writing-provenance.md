# GL-007 - Owner Writing Provenance

> **This Guideline is a general rule every agent reads on every relevant action.** It decides how the owner's own writing and AI-processed notes stay distinguishable, forever.

Decided 2026-07-08 after the journal triage blurred the line by moving the owner's raw notes into subject areas. The owner's words and AI-written notes are different classes of content and must never be mixed inside one note body.

## The two layers

| Layer | Home | Who writes it | Mutability |
|---|---|---|---|
| **Raw writing** | `Wiki/Journal/` | The owner, by hand (brain dumps, reflections, idea notes, drafts) | Immutable body. Agents may ONLY touch frontmatter. |
| **Derived notes** | `Wiki/<area>/`, `people/`, `orgs/`, etc. | Agents (or the owner, when deliberately writing reference material) | Normal wiki rules apply. |

This mirrors how [[SOP-ingest-source]] already treats external sources: raw stays untouched in a source layer; insights get distilled into the wiki with links back. The owner's own writing is a first-party source and gets the same respect.

## Hard rules

1. **Agents never edit the body of a note with `origin: owner`.** Frontmatter additions (tags, `ingested`, links) are allowed. Body text, never. Not to fix typos, not to reformat.
2. **Journal is the home for the owner's personal writing**, dated or not. Dated entries follow `YYYY-MM-DD-<slug>.md`; undated raw notes use a plain kebab-case slug (this relaxes [[GL-001-file-naming-conventions]] rule 2 for undated raw writing).
3. **Ingestion creates, never converts.** When an agent mines a journal note for the wiki, it writes a NEW derived note in the right area (with `origin: ai`), links back to the source entry with a `[[wikilink]]`, and flips the source's `ingested:` to `true`. The raw note never moves out of Journal.
4. **Provenance fields** (see [[GL-002-frontmatter-conventions]]):
   - `origin: owner | ai | mixed` on every note. `mixed` means the owner asked an agent to co-write reference material; use it sparingly and never in Journal.
   - `ingested: true | false` on Journal notes only: whether an agent has already mined this entry into derived notes.
5. **Capture files INTO Journal, not out of it.** WS-001 captures the owner's inputs as journal entries with `origin: owner, ingested: false`. Routing structured entities (people, orgs) into the wiki is derivation per rule 3, not moving.

## How to find things

- All of the owner's raw writing: search `origin: owner` (or open `Wiki/Journal/`).
- Everything not yet mined: `origin: owner` + `ingested: false`.
- AI-written notes on a subject: the area folder, `origin: ai`.

## Updates to this Guideline

If the rules change, update this file. SOPs, Workflows, and agent contracts `[[wikilink]]` here rather than restating.
