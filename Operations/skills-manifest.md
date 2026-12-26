---
name: Skills Manifest
type: topic
tags:
  - aios
  - skills
  - setup
---

# Skills Manifest

Host-level skills (Claude Code: `~/.claude/skills/`) live on the operator's machine, NOT in this vault. They do not travel with a fork. This manifest is the contract: it lists every skill a shipped agent contract expects, so a new instance's operator knows what to install before those references resolve.

## How to use this

1. At setup, grep the `Agents/` contracts for skill references and reconcile against this list.
2. Install (or consciously skip) each listed skill on the host machine.
3. When a new hire's contract references a skill, add a row here. Recruit enforces this via [[SOP-001-how-to-add-a-new-specialist]].

## Required by shipped contracts

| Skill | Referenced by | Install source | Notes |
|---|---|---|---|
| (none) | - | - | The 6 core contracts ship with no hard skill dependencies. |

## Optional host suites the system knows how to use

| Suite | Used for | Install source |
|---|---|---|
| superpowers | Process discipline (brainstorming, debugging, plans) | operator's choice, flag for setup |
| gsd-* | Project planning/execution harness | operator's choice, flag for setup |

If a suite is absent, the contracts still work; the references degrade to "do it manually."
