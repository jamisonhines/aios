---
title: "Dispatch task file: browser-screen handoff and QA"
status: active
created: 2026-11-14
description: Read before handing the owner any browser screen or launching an independent tester.
---

# Dispatch task file: browser-screen handoff and QA

#### Browser-screen handoff and QA dispatch

Route every browser-screen handoff to an independent tester (a QA specialist when the roster has one), meaning an agent that did not build the screen, after the implementation is running against an isolated local or test database. Required Reviewer gates remain separate. [[Agents/Web Builder/AGENTS|Web Builder]] builds and captures; the tester owns the usage and visual findings and their calibrated severity; Dispatch decides the final handoff or ship and explicitly accepts any known limits. A missing tester report, an unseen screenshot, an unverified database destination or a failed required step cannot silently become ready. If the roster has no tester at all, that is a roster gap: raise it and start the hire per the Hire-don't-decline rule in `Agents/Dispatch/AGENTS.md`.

Launch the tester the way the Coding model-routing policy in `Agents/Dispatch/AGENTS.md` launches any specialist. Machine expectations: [[Operations/config/model-expectations.json]].

Supply the project or worktree, served revision and flags, the exact URL and steps the owner will use, approved references, current rulings, roles and fixtures, verified database isolation, permitted test-data writes, a bounded charter and time budget, and authorized report and capture paths. Cite the tester's contract for the method rather than copying it. A first use must confirm the tester can drive a real browser and read images; a model's reputation for judgment is not evidence of a completed vision check.

Ask the tester to try a phone screen by touch with content longer than the screen. A typing box can pass code review with short texts while its buttons scroll out of reach on a real phone.

For a marketing page, also supply the one sentence a cold visitor should come away with, and ask the tester to answer that first. A tester can pass every scene of a page that still sells the wrong thing.

Words before pixels: for a marketing page or section, agree its words with the owner in chat before any brief that asks a builder to lay it out.
