# Projects - Index

The **execution layer** of AIOS. A Project is a bounded effort with a finish line: the time-bound vehicle that moves a goal forward. This folder holds the *running* of projects (hubs, sub-files, resume points). Knowledge about life concepts stays in `Wiki/`. Tasks stay in `Operations/tasks/`.

This is the KM/PM split: `Wiki/` is what you *know*, `Projects/` is what you are *doing*.

## How it is organized

One folder per project, named with the project slug. The master hub file inside shares that slug:

```
Projects/
  <project-slug>/
    <project-slug>.md     <- master hub (context, resume point, key files, decisions)
    <sub-file>.md         <- research, decisions, notes as needed
```

The hub is the one place you open to remember what a project is and where you left off. Sub-files hold the detail. The live task view is the dashboard, never a hand-maintained list.

## Active projects

(none yet - this is a fresh instance)

## The dashboard

`Dashboard.md` is the live, interactive view of every project and standalone task. It is rendered by the `aios-dashboard` Obsidian plugin (ribbon icon, or the command "Open AIOS Dashboard"), which reads the task files live and writes changes back. Nothing is stored, so nothing drifts.

## Conventions

Start a new project with the template in `Operations/Templates/`. Use `Operations/Guidelines/GL-001-file-naming-conventions.md` for naming.
