# Operations / scripts

Helper scripts that ship with AIOS. Two kinds:

- **Recurring utilities** - called by an SOP or Workflow as part of normal use.
- **One-shot migrations**: used a single time, or a few times at most, to convert or fix older notes. After that they can sit unused.

---

## Learning-loop checks

Run from the vault root. Node and Python 3 must be on PATH.

- `friction-log-append.py`: observations and graduate/reject/apply-batch lifecycle decisions. Resolves host memory from the owner's home and encoded absolute vault root.
- `../learning-scan/graduation_check.py`: advisory graduate-by-three check.
- `instruction-budget.mjs`: advisory byte caps from `Operations/config/instruction-budgets.json`, one quiet summary when clean. Recompute caps after intentional instruction changes.
- `close-hygiene-check.mjs`: root drift, optional meeting/memory/review-queue checks, graduation and instruction budgets. Missing scaffold-only personal stores are skipped. An optional `model-drift-check.mjs` is used if installed.
- `check-proof-table.mjs`: structural gate for completion reports per [[GL-009-mutation-proof-your-fix]].
- `agent-return-check.mjs --repo <repo> [--base <sha>]`: read-only git evidence after a code agent returns or dies.
- `context-cap-warning.mjs`: advisory Claude UserPromptSubmit warning. Hook registration is deferred pending independent safety-config review. The script alone does not register a hook.

Tests: `node --test Operations/scripts/{instruction-budget,check-proof-table,agent-return-check,context-cap-warning}.test.mjs` and `python3 -m unittest discover -s Operations/learning-scan/tests -p test_graduation.py`.

## Dashboard exporters: instance settings

`export-automation-health.mjs` and `export-usage-stats.mjs` read optional settings from `Instance/local-config.json` (instance-owned: the engine never writes it, and the template ships none). Reader and key list: `local-config.mjs`.

```json
{
  "launchdLabelPrefixes": ["com.aios.", "org.example."],
  "usageWorkflows": [
    { "key": "report", "label": "Weekly report", "command": "/report" },
    { "key": "mail", "label": "Mail automation", "commandPrefix": "/mail-" }
  ]
}
```

- `launchdLabelPrefixes`: the launchd jobs the Automation view watches. Default `com.aios.`; a comma-separated second argument to the script still overrides it. The exporter writes the list it used into `automation-health.json` as `labelPrefixes`, and the dashboard strips those prefixes for display.
- `usageWorkflows`: extra Usage buckets for sessions that start with a slash command, exact (`command`) or by prefix (`commandPrefix`). Without it, those sessions count as Interactive.

Tests: `node --test Operations/scripts/tests/local-config.test.mjs`.

## Update engine (`aios-update.mjs`)

Pulls template improvements into an instance with pure git and file operations (zero model tokens). The wall between framework and instance content is the `aios-framework-paths` block in [[Operations/template-manifest]], read from the fetched template.

```
node Operations/scripts/aios-update.mjs check [--instance DIR] [--template SRC] [--ref REF] [--dry-run] [--json]
node Operations/scripts/aios-update.mjs apply [--instance DIR] [--template SRC] [--ref REF] [--dry-run] [--adopt] [--accept-collisions] [--allow-safety-config] [--allow-code] [--expect-commit SHA] [--json]
```

- Template source and ref default from `.aios-update/config.json` (`{"template": "<url or path>", "ref": "main"}`); flags override. With no config file, the source recorded in `state.json` by the last update is used, with ref `main`.
- `check` writes `.aios-update/status.json` (versions, changelog, files that would change, collisions). `--dry-run` prints and writes nothing. `check --json` is what the dashboard's update card reads: `schema` (3), `template.commit` (the card passes it back as `apply --expect-commit`, and `apply` refuses with kind `moved` when the fetched template is at a different commit, so consent covers only what the owner saw), `blockers` (every reason a plain `apply` would refuse, as `{kind, message, paths}`, kinds `detached`, `dirty`, `collisions`, `unbaselined`, `safety`, `plugin-newer`, `hidden-edits`, `unsafe-targets`), `codeChanges` and `plugin` (`installed` and `incoming` dashboard versions from the two `manifest.json` files).
- `apply` refuses on uncommitted changes in framework paths, a detached HEAD, unreviewed collisions, or existing differing framework files with no install record (first run needs `--adopt`). Otherwise it makes exactly ONE commit and prints `COMMIT <sha>`. Roll back with `git revert <sha>`.
- Before the first write, `apply` proves every target is safe and recoverable: no symlink at any path component, no case-insensitive collision with an existing path, not gitignored, tracked and clean (or absent). Any failure refuses the whole apply with zero writes. If the commit fails, every file is restored from bytes captured before the first write, and the result is verified against the pre-apply state; the error says `ROLLBACK INCOMPLETE` and names what differs if it is not identical.
- Plugin code: exactly the dashboard's three built files (`.obsidian/plugins/aios-dashboard/main.js`, `manifest.json`, `styles.css`) are code Obsidian runs. Every other path under `.obsidian/plugins/` (another plugin, any `data.json`) is safety config by path, whatever a manifest lists, so `--allow-code` alone can never write it. `check` lists it under `codeChanges`; `apply` refuses it without `--allow-code` (the owner's consent, asked by the dashboard's Update button). The two flags are separate on purpose: `--allow-code` never unlocks safety config and `--allow-safety-config` never unlocks code. Plugin files that existed before they became framework need no `--adopt`; a dashboard newer than the incoming one is refused (`plugin-newer`) unless `--accept-collisions`. `apply --json` adds `refusals` (same shape as `blockers`) and `pluginChanged`.
- Seeds are created once. A seed path the instance deleted stays deleted (`seeded` in `state.json`).
- Safety config (hard rule 9) is decided by what can execute, never by parsing alone. `check` and `apply --dry-run` list it as "Reviewer required" with the reason per group, and `apply` refuses it without `--allow-safety-config`. Three layers: (1) by PATH, always: `.claude/**`, `.pi/**`, `.agents/**` (pi skills and pi-subagents agents), `.mcp.json`, and each of those plus `.claude-plugin/` at any depth (a host started in a subfolder reads that folder's copy), `Operations/scripts/**`, `Operations/learning-scan/**`, `Operations/dispatch-bridge/**`, `.obsidian/plugins/**` except the dashboard's three code files, and any `settings*.json` anywhere. Markdown readmes (`*.md`) under `Operations/scripts/` are exempt from the path rule (not inside a host folder); layers 2 and 3 still apply to them. A symlink at or inside a host folder of the instance (`.claude/commands -> ../docs/cmds`) makes its target part of that folder: every template path at or under the target is listed as `gated folder symlink`. Every file under `.claude/` and `.pi/` stays gated by path, markdown included (decided 2026-10-23: both folders always need a Reviewer pass); (2b) by PERMISSION FRONTMATTER: any `.md` anywhere whose leading frontmatter (template or instance copy) has a permission key is permission policy, not a document: Claude Code `tools`, `disallowedTools`, `allowed-tools`, `disallowed-tools`, `permissionMode`, `mcpServers`, `hooks`, and pi-subagents `excludeTools`, `extensions`, `subagentOnlyExtensions`, `permission(s)`, `mutationTools`, `allowNestedSubagents`, `allowedAgents`, `maxSubagentDepth`, `toolBudget`, `runner` (case-insensitive, `-` and `_` ignored; the source list is in the engine comment). The header reader fails closed: a BOM, CRLF, an opening or closing line that is not exactly `---`, a second block, a quoted, explicit, tagged or anchored key, a flow mapping or a merge key all count as gated; (2) by CONTENT TYPE, as an allowlist of inert types: a framework file is safety config UNLESS it is `.md`, `.txt` (but not `requirements*.txt` or `constraints*.txt`), `.gitkeep`, `.css`, an image (`.png .jpg .jpeg .gif .svg .webp .ico`), or exactly `LICENSE` or `VERSION`, AND it is outside the paths above. An executable bit or a shebang first line gates even those, on the template version and, for an existing file, on the instance version too. So `.gitignore`, `.env*`, `.mts`, `Makefile`, `.husky/*` and every extensionless file are gated; (3) by HOOK REFERENCE, the announcement layer: every path named by a `command` (hooks, statusLine, MCP servers with their `args`), `apiKeyHelper`, `awsAuthRefresh`, `awsCredentialExport`, `otelHeadersHelper`, `headersHelper`, any settings or MCP `env` value that names a template path, or a `hooks:` block in the frontmatter of a template or instance `.claude/**/*.md` (symlinks followed; a header the permission reader cannot read cleanly and the hooks reader finds no block in is gated broadly). A docs-only release (markdown, text, images, `VERSION`, `LICENSE` outside the gated paths) still applies freely. The cost is on purpose: most updates need a Reviewer pass and the flag. The engine never creates or edits `.claude/settings.json` or `.claude/settings.local.json`.
- **Policy (Dispatch ruling).** Markdown instructions that tell an agent to run a script are NOT safety config for the engine. Hard rule 9 names agent-host safety config (hooks, settings, matchers, extensions); framework instructions (`AGENTS.md`, `Agents/**`, SOPs) are reviewed at template-change time. A markdown file that a hook itself names (`bash x.md`) is still listed, as a hook reference.
- The command parser resolves plain `$CLAUDE_PROJECT_DIR` (bare, braced, quoted, doubled slashes), relative paths, absolute paths under this checkout or any sibling git worktree, symlinked names (the real target is gated too), registered folders (everything under them), the inner string of `bash -c` and `sh -c`, and a bare word that equals a template path. A command it cannot fully resolve (`$(...)`, backticks, `cd`, `eval`, globs, escapes, quotes in the middle of a token, `~`, a nested `-c` string, any variable other than plain `$CLAUDE_PROJECT_DIR`, flow-style or next-line YAML `hooks:`, an `env` value naming a template path) is announced as "unresolved hook command, gated broadly", and every template path that appears in it (as a substring, as a basename token, or under a folder token) is gated. Never skipped silently. Fail closed: a settings, `.mcp.json` or frontmatter source that exists but cannot be read or parsed (including a dangling symlink under `.claude/` and the walk bounds of 6 levels and 2000 files) gates EVERY path for that run. Limit: a markdown file that is executed only indirectly (a gated script reads and runs `x.md`) is inert by type and is not listed unless a hook names it.
- Refused outright: a template path with any non-ASCII character, and an apply while a framework path carries `assume-unchanged` or `skip-worktree` in the instance index. `check` refuses to write status through a symlinked `.aios-update` folder, `.gitignore` or `status.json`, and keeps `status.json` out of git with a local exclude in the git common dir (survives a revert of the update commit).
- The template fetch cache lives under the git common dir (`aios-update/cache/`), never in the working tree. Instance git hooks are not bypassed: a failing pre-commit hook rolls the update back; a post-commit hook runs after the commit like any other commit.
- Never deletes a file and never touches a path the manifest does not classify as `framework` or `seed`. Files the template stops shipping are listed as removed upstream and left in place.
- Works in a git worktree: pass the worktree as `--instance`.
- Per-file tweaks of a framework file go in `overrides/<same path>`; instance rules go in `Instance/AGENTS.local.md`.
- **Managed blocks**. A framework list file (the SOP, workflow, agent, guideline and template indexes) can carry one template-owned block between the exact lines `<!-- aios:template start -->` and `<!-- aios:template end -->`. A file is a *block file* only when the template copy has exactly one such pair (start before end, each on its own line, not inside a fenced code block), is markdown, has no override, and passes every safety layer; anything gated stays whole-file. For a block file:
  - The owner may edit anything outside the markers, usually by adding rows under `## Local`. Those edits are never local edits or collisions, and `apply` keeps every byte outside the markers identical. It replaces only the bytes between them and reports the file as `merge-block` (text and `--json`).
  - An edit inside the block is a `block-edit` collision when the incoming template changes the block (`--accept-collisions` replaces the block and still keeps everything outside it). While the template leaves the block alone, the edit is listed as a local edit and kept.
  - After the block first arrives, template changes outside the markers no longer reach the instance: the template owns only the block. That is why, in the template's five list files, the block covers every line of template text (the start marker is the first line, after frontmatter if there is any) and only the `## Local` section at the end sits outside it.
  - First arrival: an instance copy with no markers yet gets the whole template file when it is unedited, and is a `local-edit` collision when it was edited, exactly as before. The engine never guesses where a block goes. The jump to the release that brings the markers (0.3.0) is run by the instance's previous engine, which compares whole files: an edited list file is a `local-edit` collision, and `--accept-collisions` replaces the WHOLE file, your rows included (they stay in git history). Safe steps for that one jump: (1) copy your own rows out of the file; (2) run `check`, make sure the collision list holds only files you expect, then `apply --accept-collisions` (with the other flags the update asks for); (3) paste your rows under `## Local` at the end of the file and commit. From the next update on, the engine replaces only the block and your rows stay.
  - Broken markers in the instance copy (missing, duplicated, nested, out of order, indented, CRLF, inside a code fence, or a line that mentions `aios:template` but is not exactly a marker) are a `block-markers` collision: nothing is written for the whole apply, and no flag overrides it. The message names the file, says in plain words what is wrong (for example "the end marker is missing") and gives the fix: put back the two marker lines exactly as in the template, or delete the file and commit the deletion to take the template's copy.
  - A file saved with Windows line endings (CRLF) counts as broken markers and fails closed; save it with plain LF line endings.
  - `state.json` records `block` (the git blob hash of the block as last written) per block file. An older `state.json` without it still works: the baseline is read from the blob it records as `written`, and when that cannot be read the file is a `block-edit` collision (fail closed).
  - The merged bytes go through the same gates as a whole-file write, including the instance's own frontmatter outside the block: a permission key there makes the file Reviewer required.

Tests: `node --test Operations/scripts/aios-update.test.mjs Operations/scripts/aios-update-plugin.test.mjs`.

## `fetch-transcript.py` (recurring utility)

The connection-layer half of a YouTube ingest. Called by [[SOP-ingest-source]] whenever the source is a YouTube URL.

### What it does

Shells out to `yt-dlp` to pull a video's metadata and English captions, cleans the VTT (strips timestamps and rolling-caption duplicates, injects chapter headings parsed from the description), and writes an archive-ready markdown file with a Description + Transcript section. It does **not** route insights or touch the wiki - that's Curate's job in the SOP. This script only produces the clean source file and prints where it landed.

### Usage

```bash
python3 Operations/scripts/fetch-transcript.py "<youtube-url>" [--out <path>]
```

Prints a metadata summary, then a final machine-readable line:

```
RESULT {"out": "...", "slug": "...", "title": "...", "duration": "...", "chapters": N, ...}
```

Read the file at `out` and continue from step 3 of the SOP (the source is already cleaned).

### Dependency

`yt-dlp` (`brew install yt-dlp`). No `ffmpeg` or `jq` needed - VTT is parsed directly, metadata via Python's `json`.

### Exit codes

`0` success, `2` yt-dlp not installed, `3` bad/private URL, `4` no English captions.

---

## `migrate-inline-fields-to-frontmatter.py` (one-shot migration)

Optional. Safe to delete after you've migrated.

### What it does

You may have older entity notes with metadata as inline body text:

```markdown
# Jane Doe

**Full name:** Dr. Jane Doe
**Role:** practicing physician
**Organization:** [[acme-clinic]]
```

AIOS makes **YAML frontmatter** the canonical source of truth (per `Guidelines/GL-002-frontmatter-conventions.md` and the entity templates in `Templates/`). Obsidian's Properties tab parses frontmatter. Inline body fields parse to **nothing**, which means silent data loss.

This script scans your AIOS folder, detects the old `**Field:** value` pattern, and rewrites your notes with a YAML frontmatter block on top.

### What it touches

It only looks inside the canonical entity locations:

```
Wiki/people/
Wiki/orgs/
Documents/
Projects/                  (project hubs, execution layer - one folder per project)
Wiki/health/  Wiki/work/  Wiki/family/  Wiki/growth/  Wiki/money/
   (Goals, Habits, Topics, Key Elements now live by life-area in Wiki/,
    distinguished by a `type:` frontmatter field rather than a folder)
```

It **skips**:

- files that already have YAML frontmatter (no double-write)
- `INDEX.md`, `README.md`, `_template.md` files
- folders outside the entity locations above (e.g. `Wiki/Journal/`, `Images/`, anything under `Operations/`)

### How to run it

The script is **dry-run by default**. It prints unified diffs and does not touch your files until you pass `--apply`.

```bash
# 1. Preview what would change (safe; reads only)
python3 "Operations/scripts/migrate-inline-fields-to-frontmatter.py" .

# 2. Apply the rewrites (originals are saved as `<file>.bak`)
python3 "Operations/scripts/migrate-inline-fields-to-frontmatter.py" . --apply

# 3. (optional) Limit to one entity folder
python3 "Operations/scripts/migrate-inline-fields-to-frontmatter.py" . \
    --only "Wiki/people"

# 4. (optional) Quieter preview (summary only, no diffs)
python3 "Operations/scripts/migrate-inline-fields-to-frontmatter.py" . --quiet
```

The first positional argument is your **AIOS root**, the folder that contains `Wiki/`, `Operations/`, etc. Run from your AIOS folder and pass `.`, or pass an absolute path from anywhere.

### Requirements

- Python 3.9 or newer (preinstalled on macOS, most Linux distros, and Windows via the Microsoft Store)
- **No third-party packages.** Stdlib only.

### Safety

- Default mode is `--dry-run`. You will not accidentally overwrite anything.
- `--apply` writes a `.bak` sibling next to every modified file before rewriting it. To roll back a single file: `mv note.md.bak note.md`.
- Files with existing YAML frontmatter are skipped entirely. The script is idempotent. Running it twice is a no-op the second time.
- Unknown inline labels (labels not in the field map for the entity type) are **left in the body untouched** and reported in the per-file summary so you can decide what to do with them.

### When to delete this script

When the migration has done its job and the notes look right, the script can go: nothing in normal use calls `Operations/scripts/migrate-inline-fields-to-frontmatter.py`. Keep this README, which also documents the other scripts. The canonical authority for frontmatter shape going forward is `Guidelines/GL-002-frontmatter-conventions.md` and `Templates/`.

If you'd rather keep them around in case you ingest legacy notes later, that's also fine. The script will only ever rewrite files that match its strict pattern (bold-label inline fields in entity folders without existing frontmatter), so it is safe to leave installed.

### Reporting issues

If the script mis-extracts a field or mangles a note, note down:

1. The dry-run diff for the affected file
2. The inline pattern it failed on
3. The entity folder

The script's regex is conservative by design (it requires `**Label:** value` on its own line). False negatives (skipped fields) are preferred to false positives (corrupted prose).

## Coordination tests and tools

GL-011 ships with branch-inventory.mjs, coordination-report.mjs, ledger-hygiene.mjs, the strict parser and independent accounting control, and tests with synthetic fixtures. Run explicitly scoped discovery, never a bare node --test against a vault containing archived reproductions:

```bash
node --test Operations/scripts/tests/*.test.mjs Operations/scripts/lib/*.test.mjs
```

The atomic mint-task-id.mjs supplies SOP-create-task and decompose-plan; dry runs burn no claims. Task claims are runtime state and gitignored. Validation rejects duplicate ids without instance-history exemptions.

## Hook review branch

Project .claude/hooks contains portable framework dependencies and their isolated tests. Only context-cap-warning (UserPromptSubmit) and coordination-report (SessionStart, hook-safe exit flag) are newly registered here; the shipped PreToolUse, PostToolUse and compaction hooks remain unregistered pending explicit activation. No global host config is edited. Node, Python and jq resolve on PATH. Every registered script is quoted under `$CLAUDE_PROJECT_DIR`; every SessionStart script also receives that directory as its explicit root argument. The root ops-map and usage outputs are ignored. Task-index rebuilding leaves a fresh index stable, but refreshes its timestamp and file mtime when task sources are newer, including body-only edits, so the SOP staleness checks converge. SessionStart runtime tests snapshot current tracked and untracked non-ignored checkout bytes into a fresh Git fixture; no named branch or committed-only overlay is used. Recovery defaults derive from the installed vault root and accept PRECOMPACT_RECOVERY_DIR; the entire default `_recovery/` output is gitignored because it contains private conversations. The unregistered db-destructive-guard enforces remote-operation confirmation using `AIOS_DB_APPROVAL_FILE` or `~/.claude/approvals/db-operation.json`; only the human may write a time-limited approval through the project's configured procedure. Malformed hook-protocol input and unrelated hook failures fail open. Approval read or validation errors never grant permission: only an object with a finite numeric `expires` timestamp (not a boolean or quoted number) can approve a command. Invalid/missing approvals deny with exit 2; expiries more than 24 hours ahead are invalid, including accidental millisecond timestamps. Exactly 24 hours is permitted. Expired numeric approvals are deleted and still deny. Approval files are not protected from an agent's Write tool by this template. Activation needs a human-run confirmation procedure and appropriate filesystem protections; no automated approval writer ships.

```bash
python3 .claude/hooks/coordination-claim-guard.py --selftest
python3 .claude/hooks/db-destructive-guard.py --selftest  # also pinned by the unittest suite
python3 -m unittest discover -s .claude/hooks -p "test_*.py" -v
(cd .claude/hooks && uv run --with pytest --with markdown-it-py python -m pytest tests/ -q)
```

Independent Reviewer required before merging this branch. The tests do not activate host hooks or read live transcripts.
