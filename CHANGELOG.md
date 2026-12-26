# Changelog

Newest first. Each `## <version>` heading is read by the update engine to show what an update brings.

## 0.3.4

- AIOS is now public at `https://github.com/jamisonhines/aios`. To take updates from there, put that address in `.aios-update/config.json`; the README shows how. The public copy leaves out the Telegram bridge.
- The README now explains setup from a fresh clone and how to get updates, including how to see your own edits before a first update replaces them. Your own `README.md` is never changed by an update, so read the new one online. If yours still points at `THIRD-PARTY-NOTICES.md` in the root, that file is now in `Operations/Licenses/`.
- Dispatch's contract is shorter. The details moved into four files in `Agents/Dispatch/` that are read only when a task needs them: code work, browser screens, closing a session, and writing in your name. The close-session checklist points at them.
- New shared rule: an agent stops only processes it started itself, by process id, never by name.
- Dispatch now does a step itself when the team can, and asks you only for missing access. Testers are asked to try a phone screen by touch with long content.
- Session log file names use your local time. The timestamp inside the file stays in UTC.
- Names, places, ids and notes that belonged to the AIOS these files were first written in are gone from guides, comments and test data. This cleanup changes no script or hook behaviour.
- The secret check that runs when you close a session (`Operations/scripts/close-secret-scan.mjs`) now also reads files whose type changed, for example a shortcut (symlink) replaced by a real file. Before, a key in such a file got through. It also knows the current key formats of Anthropic (`sk-ant-`), OpenAI (`sk-proj-`, `sk-svcacct-`, `sk-admin-`) and GitHub (`github_pat_` and every `gh?_` kind), which it missed before.
- This release changes files in the script, hook, command and agent folders, so the Update button will say it needs a Reviewer pass. In scripts and hooks, the only change in behaviour is that secret check; the rest is comments and tests. The command is the close-session checklist. In the agent files, only quotes were added around the description line. Whoever looks after your AIOS applies it once by hand after that pass.

## 0.3.3

- The licence files no longer sit at the top of your file tree. The licence texts and the two notices now live in `Operations/Licenses/`, and this update adds them there. Updates never delete files, and this one does not list your old copies at the root (`LICENSES/`, `THIRD-PARTY-NOTICES.md`, `NOTICE-myPKA.md`), so delete those yourself once the new folder is in.
- Your AIOS now carries the MIT licence text for its code (`Operations/Licenses/AIOS-MIT.txt`). The notices say plainly how AIOS is licensed: all prose is CC BY-SA 4.0 and all code is MIT, except two scripts adapted from myPKA, which stay CC BY-SA 4.0. The full `LICENSE` and `PROVENANCE.md` stay in the template repository.
- Web Builder, Tooling, SOP-ingest-source and the learning scanner's readme no longer link to notes that only existed in the AIOS they were first written in. The two Web Builder rules behind those links are now written out in full.
- Two script tests now use made-up branch and variable names instead of ones from the project they were first written in. What they test is unchanged.
- The 0.2.1 entry below now says AIOS became licensed for open source; the repository was private then.
- This release changes two script test files (the updater's and the coordination report's) and the learning scanner's readme, all in folders that need a Reviewer pass, so the Update button will say it needs one. Whoever looks after your AIOS applies it once by hand after that pass.

## 0.3.2

- SOP-create-task and SOP-grill-me no longer link to notes that only existed in the AIOS they were first written in (an old task and a design note). The links led nowhere in your AIOS. Docs only: the Update button applies it.

## 0.3.1

- The agent list and the guideline list each had a stray blank line that cut their table in two, so Coder, Reviewer, Web Builder, GL-011 and GL-012 showed as loose text instead of table rows. Fixed. Docs only: the Update button applies it, and your own rows under `## Local` stay as they are.

## 0.3.0

- This release changes the updater itself, so the Update button will say it needs a Reviewer pass. The release was reviewed; whoever looks after your AIOS applies it once by hand. Later docs-only updates work with the button again.
- Your own rows in the five framework lists (SOPs, Workflows, Guidelines, Templates and the agent index) now survive updates. Each of those files has a marked block the template owns and a `## Local` section that is yours: add your rows there. An update replaces only the marked block and leaves every other line of the file as you wrote it.
- If you change a row inside the marked block, the next update that changes the block asks you first, as it does for any other file you edited. If the marker lines themselves get damaged, the update stops and tells you which file to fix.
- The first time this arrives, a list file you never edited is simply replaced with the new version. A list file you already edited is flagged for review as before, so nothing of yours is overwritten without asking. Accepting that collision replaces the whole file this one time, so copy your own rows out first, then paste them under `## Local` and commit.
- Specialists hired only for your AIOS now have one home: the `## Local` section at the end of `Agents/agent-index.md`, which Dispatch reads when routing. If your `Instance/AGENTS.local.md` has an "Instance roster" section, move its rows to the `## Local` section at the end of `Agents/agent-index.md`, then delete that section. Updates never edit your `Instance/` files, so this is a one-time hand step.

## 0.2.2

- GL-002 gets back its "Filing gate" rule (section 6a): new notes start from a template, Dispatch refuses a note missing a required field, structured data goes in frontmatter, and new subject areas go through Curate. Docs only: this update needs no Reviewer pass and no code confirmation.

## 0.2.1

- AIOS is now licensed for open source: the prose (contracts, SOPs, guidelines, templates) is CC BY-SA 4.0 and credits myPKA by Paperless Movement; the code is MIT. The notices (`THIRD-PARTY-NOTICES.md`, `NOTICE-myPKA.md`, `LICENSES/`) now arrive with updates. Your own `LICENSE` and `PROVENANCE.md` are never touched.
- The last passages carried over from an early myPKA version are rewritten in new words.
- Personal details are out of the shipped files. The dashboard's default life areas are now neutral examples; set your own with `dashboard_buckets:` in `Projects/Dashboard.md`. Which launchd jobs the Automation view watches, and any extra Usage buckets for your own slash commands, now come from an optional `Instance/local-config.json` (see `Operations/scripts/README.md`). Without it, only `com.aios.` jobs show.
- Dashboard 2.15.1: the changes above, plus a test that keeps the update dialog's Update and Cancel buttons in their places.
- The updater now also asks for a Reviewer pass on pi's `.agents/` folder, on `.claude`, `.pi`, `.agents`, `.claude-plugin` and `.mcp.json` found in any subfolder, on files your vault reaches through a symlink inside one of those folders, and on scripts named by a hook whose header it cannot read cleanly.

## 0.2.0

- The dashboard now ships with AIOS. Its three built files (`main.js`, `manifest.json`, `styles.css` under `.obsidian/plugins/aios-dashboard/`) update with AIOS. Your dashboard settings (`data.json`) and any other plugins are never touched.
- Dashboard 2.15 adds an update card on the Today tab. It checks for AIOS updates when the dashboard opens (no AI, no tokens), shows what is new and how many files change, and has an Update button. It explains in plain words when an update cannot run and what to do next.
- Updates that include dashboard code ask first. The updater lists them separately and refuses them unless you confirm (`--allow-code`); that confirmation never unlocks safety settings like hooks, and it only covers the version you were shown: if the template changes after you checked, the update stops and asks you to check again.
- Adds GL-012, the build project standard, with build-project templates and a close-session step.
- Smaller rule updates: Dispatch keeps orchestration in the main session and carries rulings into briefs; hard rule 4 warns about the empty gws config folder; screenshot and capture folders are never versioned.
- The updater got stricter about anything that can run: scripts, hooks and settings need a Reviewer pass before they install. Plain readmes (`.md` files) in the scripts folder update with the button. Everything in `.claude` and `.pi` still needs a Reviewer pass, and so does any `.md` whose header grants or changes permissions, or that the updater cannot read cleanly.

## 0.1.0

- First versioned release. Adds the update engine (`Operations/scripts/aios-update.mjs`): `check` and `apply`, one commit per update, revert to roll back.
- Adds the machine-readable wall (`Operations/template-manifest.md`) and the instance addendum (`Instance/AGENTS.local.md`) so instance rules and roster additions survive every update.
- Catches up Dispatch with the "measure the target before you assert" rule and the plain-chat clarify rule, and CLAUDE.md with the specialist-subagent pointer to the shared hard rules.
