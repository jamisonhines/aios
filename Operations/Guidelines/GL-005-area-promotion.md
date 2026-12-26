# GL-005 - Area Promotion (how new wiki folders are born)

> **This Guideline governs how the `Wiki/` subject areas grow.** Capture and Curate both read it. It exists so new knowledge gets a consistent home and the top level does not sprawl.

## The principle: few stable areas, many growing topics

The `Wiki/` is organized by concrete, browsable subject area (`identity/`, `health/`, `ai/`, `web-design/`, ...), each with a folder icon and a hub note. The thing that is meant to **grow** is **topics inside areas**, not the number of areas.

- An **area** is a broad, stable subject worth browsing to on its own. There are a modest number of them.
- A **topic** (or goal or habit) is a single note that lives inside the closest area.

New material almost always lands as a topic. A new area is a deliberate, occasional event.

## The rule: Capture files, Curate promotes

**Capture** (intake) files every new note as a Topic, Goal, or Habit inside the closest existing `Wiki/<area>/` folder. Capture never creates a top-level area folder. When nothing fits, Capture:

1. Files the note in the nearest matching area anyway, and
2. Adds a `proposed_new_area: <slug>` frontmatter field with a one-line rationale, and
3. Flags it to Dispatch so it reaches Curate.

**Curate** (structure) owns area creation. Curate promotes a subject to its own folder only when one of these is true:

- the owner explicitly says "make X its own area / folder," or
- A topic cluster reaches roughly **4-5 related notes** straining its parent area, or
- Capture's `proposed_new_area` flag is confirmed by the owner.

**Promotion always passes a confirmation gate.** Curate does not auto-create areas. Areas are few and stable by design; silent folder creation reintroduces the sprawl this system avoids.

## The ingest exception: create-and-report

[[SOP-ingest-source]] is allowed to **create an area on its own** when an insight fits no existing folder, because waiting on a gate mid-ingest is friction the owner explicitly does not want. It runs the full promotion procedure below (folder, icon, hub, dashboard slug, INDEX) and then **reports the new area** to the owner in the ingest report (keep / rename / merge / kill). This is create-then-report, not silent: every auto-created area is surfaced the same session. All other area creation (manual, or via the upgrade loop) keeps the propose-then-confirm gate above.

## The promotion procedure (Curate, one pass)

1. Create `Wiki/<slug>/` and move the related notes in; update each moved note's `key_element:` to the new slug.
2. Write the hub `Wiki/<slug>/<slug>.md` with `type: key-element` and the standard hub sections (What this covers / What good looks like / What I am ignoring / In this area).
3. Add the folder icon in `.obsidian/plugins/obsidian-icon-folder/data.json` (`Wiki/<slug>`: a Lucide `Li...` name).
4. Add `{ slug: "<slug>", label: "<Label>" }` to `KEY_ELEMENTS` in both `main.ts` and the compiled `main.js` of the `aios-dashboard` plugin so tagged todos render in their own bucket.
5. Add the area to `Wiki/INDEX.md` (the list and the Mermaid map); if GL-002 §7 enumerates the area set, add it there too.

## Worked example

The owner drops a transcript about stock trading into `Intake/`.

- Capture extracts the insights and writes `Wiki/money/stock-trading.md` (`type: topic`, `key_element: money`) with `proposed_new_area: stock-trading` and a note: "could be its own area if it keeps growing."
- Dispatch surfaces the flag. If the owner confirms, Curate creates `Wiki/stock-trading/` (icon `LiTrendingUp`), moves the note in, writes the hub, and updates the dashboard slugs, INDEX, and conventions.
- If the owner does not confirm, the note simply stays a topic under `money/`. No harm, no sprawl.

## Rule of Three (learning-system promotion trigger)

A session learning graduates into a permanent home (SOP / Guideline / agent contract / code)
when EITHER:
- its `sig:` in `Operations/learning/friction-log.md` reaches `occurrences: 3`, OR
- it is flagged `big-obvious` (fast-track, promote on first occurrence).

A `sig:` that recurs after being marked `applied` or `graduated` is set to `reopened` and
escalated: the prior fix did not stick. Graduation routes through WS-003's apply table.
A lesson is `proven` only once graduated AND silent (no recurrence) for the following sessions.

## Cross-references

- [[GL-002-frontmatter-conventions]] - the `type:` and `key_element:` fields every area note carries (§7).
- [[Agents/Capture/AGENTS]] - the file-as-topic and `proposed_new_area` behavior.
- [[Agents/Curate/AGENTS]] - the area-promotion ownership and procedure.
