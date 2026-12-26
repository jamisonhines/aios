# Template manifest (machine-readable wall)

This is the list the update engine reads (`Operations/scripts/aios-update.mjs`). It decides which files the template may change in an instance and which it may never touch. It is read from the fetched template, so a new framework path reaches instances in the same update that adds it.

This fenced list is the single source of truth for what is framework and what is instance-owned (hard rule 1). The author's vault manifest prose points here and does not restate the list. A test (`Operations/scripts/aios-update.test.mjs`) fails if any file in the template has no rule, or if a rule names a path the template does not ship, so the list cannot drift from the template.

Plugin code: exactly the dashboard's `main.js`, `manifest.json` and `styles.css` under `.obsidian/plugins/aios-dashboard/` are code Obsidian runs. Any other `.obsidian/plugins/` path a rule here might list is safety config, never code. `check` lists it under `codeChanges` with the installed and incoming dashboard versions, and `apply` refuses it unless `--allow-code` is passed. That flag is the owner's consent (the dashboard's Update button asks first); it never unlocks safety config, and `--allow-safety-config` never unlocks code. Plugin files an instance already had before they became framework need no `--adopt`, and an instance whose dashboard is newer than the incoming one is refused rather than downgraded.

Safety config (hard rule 9): anything under `.claude/hooks/`, `.claude/settings*.json`, `.pi/extensions/` and any `settings*.json` under `.claude/` or `.pi/` is listed under "Reviewer required" by `check` and `apply --dry-run`, and `apply` refuses to write it unless `--allow-safety-config` is passed after a Reviewer pass. The engine never creates or edits `.claude/settings.json` or `.claude/settings.local.json` whatever this list says. Registering hooks in an instance is a separate, Reviewer-gated step outside the engine.

Files in the owner's home folder, such as shell startup files, are outside the repo. They are never framework, never listed here, and the engine never touches them.

## How the rules work

One rule per line, `action: pattern`. The FIRST matching rule wins, so exceptions go above the broad rule they carve out of. `*` matches within a folder, `**` matches across folders.

| Action | Meaning on update |
|---|---|
| `framework` | Replaced with the template version, file by file. `overrides/<same path>` is laid on top afterwards. An instance copy edited outside the tool is flagged as a collision, never silently overwritten. |
| `seed` | Created only when missing. Never overwritten, never reported as a change once it exists. |
| `hold` | Ships in the template but is deliberately not synced yet. |
| `skip` | Never reaches an instance (template-repo-only, or instance-owned data inside a framework folder). |

A file the template ships with no rule is ignored by the engine (safe by default) and fails the manifest test.

The engine never deletes anything. A file the template stops shipping is listed as "removed upstream" and left in place.

Instance-owned rules go in `Instance/AGENTS.local.md`, which is a `seed` and is never touched. Instance-only specialists, and any other instance rows in the five framework lists, go in that list's `## Local` section, outside the template's marked block. Use `overrides/<path>` only for a true per-file tweak of a framework file; it is reapplied after every update and flagged when the template changes that file.

```aios-framework-paths
# skip: never reaches an instance
skip: LICENSE
skip: PROVENANCE.md
skip: Agents/*/journal/**
# builds the public copy; only the maintainer's repository has it
skip: .publish/**
# instance-owned agent-host settings: the engine never writes them
skip: .claude/settings.json

# framework exceptions that sit inside a seed folder (must stay above the seed rules)
framework: Agents/*/journal/_template.md
framework: Operations/tasks/_template.md
framework: Operations/session-logs/_template.md
framework: Operations/session-logs/README.md

# the dashboard plugin ships with AIOS: its three built files are framework and count as code
# (apply needs --allow-code). Its settings (data.json) and every other plugin folder stay instance-owned.
framework: .obsidian/plugins/aios-dashboard/main.js
framework: .obsidian/plugins/aios-dashboard/manifest.json
framework: .obsidian/plugins/aios-dashboard/styles.css
hold: .obsidian/plugins/**

# seed: instance-owned after first creation
seed: Instance/**
seed: .user.yaml
seed: .gitignore
seed: README.md
seed: .obsidian/**
seed: Projects/**
seed: Wiki/**
seed: Intake/**
seed: Deliverables/**
seed: Operations/Connections/**
seed: Operations/learning/**
seed: Operations/skills-manifest.md
seed: Operations/session-logs/**
seed: Operations/tasks/**

# framework
framework: AGENTS.md
framework: CLAUDE.md
framework: ADAPTER-PROMPT.md
# licence texts and notices travel with the framework they describe (LICENSE and PROVENANCE.md stay template-only, above)
framework: Operations/Licenses/**
framework: validation-script.sh
framework: VERSION
framework: CHANGELOG.md
framework: Agents/**
framework: .claude/agents/**
framework: .claude/commands/**
framework: .claude/hooks/**
framework: .pi/agents/**
framework: Operations/INDEX.md
framework: Operations/template-manifest.md
framework: Operations/SOPs/**
framework: Operations/Workflows/**
framework: Operations/Guidelines/**
framework: Operations/Templates/**
framework: Operations/scripts/**
framework: Operations/config/**
framework: Operations/dispatch-bridge/**
framework: Operations/learning-scan/**
```
