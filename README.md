# AIOS

> Built on the myPKA™ Scaffold by Paperless Movement® / ICOR®.
> Source: https://github.com/myICOR/myPKA
> Licensed under CC BY-SA 4.0.
>
> Built on myPKA by Paperless Movement. Not affiliated with Paperless Movement, S.L.

A personal knowledge system and AI agent team in plain markdown. Obsidian-compatible, database-free, version-controllable, and readable in any text editor.

One orchestrator (Dispatch) plus a team of specialist roles (Capture, Research, Recruit, Tooling, Curate, Coder, Reviewer, Web Builder) defined as plain-markdown contracts in `Agents/`. The team grows through a hiring procedure (SOP-001), not by editing framework code.

Made by Jamison Hines.

## Before you start

- **Shared as is.** This is the setup I use, published in case it helps you. No support is promised, and issues or pull requests may go unanswered.
- **Tested in Claude Code on macOS.** Other hosts and systems may work, but I have not tested them.
- **The Telegram bridge is not in this release.** A few files still mention it; nothing here needs it.
- You need `git`, Node.js and Python 3.11 or newer. Obsidian is optional.

## Setup

1. Get a copy. The folder name (`my-aios` here) is up to you:

   ```bash
   git clone https://github.com/jamisonhines/aios.git my-aios
   cd my-aios
   ```

2. Before you change anything, mark this starting version. Your first update needs it:

   ```bash
   git tag aios-start
   ```

3. Disconnect it from this repository, so your notes are never pushed here by accident:

   ```bash
   git remote remove origin
   ```

   To back it up online, add your own **private** repository as the remote.

4. Tell it where updates come from:

   ```bash
   mkdir -p .aios-update
   echo '{"template": "https://github.com/jamisonhines/aios.git", "ref": "main"}' > .aios-update/config.json
   ```

5. Put your first name in `.user.yaml` (`first_name: <name>`).
6. Check that the structure is intact: `./validation-script.sh .`
7. Save your starting point: `git add .user.yaml .aios-update/config.json && git commit -m "Set up my AIOS"`
8. Open the folder in Claude Code and say hello. `CLAUDE.md` is ready to use. In another host, paste `ADAPTER-PROMPT.md` as the first message; it writes the pointer files that host needs.

Optional: `Operations/skills-manifest.md` lists extra host skills. If you open the folder in Obsidian and allow community plugins, two bundled ones are already switched on: `aios-dashboard`, which shows your tasks at `Projects/Dashboard.md`, and Iconize, which adds folder icons.

The project's Claude Code hooks are in `.claude/settings.json` and `.claude/hooks/`. They run on your machine, so read them before you trust the folder.

## Getting updates

See what a new version would change (this changes none of your files):

```bash
node Operations/scripts/aios-update.mjs check --dry-run
```

An update never touches your notes, tasks or `Instance/` files. When it changes scripts or hooks it stops and says why: read those changes first, then add the flag it names. All flags are in `Operations/scripts/README.md`.

### Your first update

**The first update replaces framework files you edited, without pointing them out.** A fresh clone has no record of an earlier update, so the updater cannot tell your edits from an old version. List what you changed or deleted since Setup:

```bash
git diff --name-only --no-renames --diff-filter=a aios-start
```

A file that is on this list and also on the `check` list above will lose your edits. (In the lists that have a `## Local` section, your rows there are kept.) Commit your work, then:

```bash
node Operations/scripts/aios-update.mjs apply --adopt
```

The update is one commit. To get your edits back:

- One file, as it was before the update: `git checkout <commit>^ -- <file>`, then commit it.
- Everything: `git revert <commit>` undoes the whole update.

### Later updates

```bash
node Operations/scripts/aios-update.mjs apply
```

From the second update on, it stops and names the file if you edited a framework file it wants to change. `git revert <commit>` still undoes an update.

## Host support

Designed to run in any LLM host through `ADAPTER-PROMPT.md`. Hosts without subagents still work: the specialists become roles the one agent switches between.

The markdown part (contracts, SOPs, triggers, wiki) works anywhere. The automation part (task-index hook, dashboard plugin, learning scan) needs Node.js, Python 3.11 or newer, and Obsidian; each piece is optional.

## Where everything lives

`AGENTS.md` at the root is the canonical contract: team roster, folder map, hard rules, and triggers. Read it first. `Operations/INDEX.md` maps the operational layer (SOPs, Workflows, Guidelines, Templates).

## What changed from myPKA

AIOS started as a copy of the myPKA Scaffold. The agents, folders and procedures were renamed (Larry became Dispatch, Team Knowledge became Operations, PKM became Wiki, and so on), the text was edited and extended in daily use, and new agents (Coder, Reviewer, Web Builder), guidelines, workflows, scripts, hooks and plugins were added. History in `PROVENANCE.md`; credits in `Operations/Licenses/THIRD-PARTY-NOTICES.md`.

## License

AIOS uses two licences with one rule: all prose is CC BY-SA 4.0 and all code is MIT, whether a file was adapted from myPKA or written for AIOS. Full terms in `LICENSE`; the licence texts are in `Operations/Licenses/`.

- **Prose is CC BY-SA 4.0.** Every Markdown file (agent contracts, SOPs, guidelines, workflows, templates, indexes, READMEs), plus the two scripts adapted from myPKA (`validation-script.sh`, `Operations/scripts/migrate-inline-fields-to-frontmatter.py`), which ShareAlike keeps under CC BY-SA. Much of the prose is adapted from myPKA v5.5.2, so if you share a changed copy, it must stay CC BY-SA 4.0 and keep the credit above.
- **Code is MIT.** Every other script, hook, test, plugin and configuration file.
- **Third-party code keeps its own licence.** The bundled Iconize plugin is MIT; see `Operations/Licenses/THIRD-PARTY-NOTICES.md`.
