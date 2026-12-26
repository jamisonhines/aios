// Tests for aios-health.mjs's GL-011 "## Coordination drift" section:
// the coord-stale-claim rule used the same exact-match Status predicate as
// coordination-report.mjs, so it never fired on a real, prose-status ledger row. Run as an
// integration test (execFileSync) because the script does its work at import time and
// exports nothing, same approach as coordination-report.test.mjs and branch-inventory.test.mjs.
// Run: node --test Operations/scripts/tests/aios-health.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const scriptPath = path.join(here, "..", "aios-health.mjs");

function isoAgo(ms) {
  return new Date(Date.now() - ms).toISOString();
}

// Fixture vault: one project (fixture-proj, needs Projects/<slug>/<slug>.md for readProjects
// to see it at all) with a work-ledger.md carrying a prose-status ACTIVE row 3 days stale
// (must fire coord-stale-claim) and a prose-status "done" row also 3 days stale (must NOT
// fire; it was never active in the first place). Operations/tasks/ and
// Operations/session-logs/ are created because readTasks walks the former and the script
// unconditionally writes _next-session-prompt.md into the latter at the end of its run.
async function makeFixtureVault() {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ah-vault-"));
  const projectDir = path.join(vaultRoot, "Projects", "fixture-proj");
  await fs.mkdir(projectDir, { recursive: true });
  await fs.mkdir(path.join(vaultRoot, "Operations", "tasks"), { recursive: true });
  await fs.mkdir(path.join(vaultRoot, "Operations", "session-logs"), { recursive: true });

  const hub = ["---", "name: Fixture Proj", "status: active", "---", "", "# Fixture Proj", ""].join("\n");
  await fs.writeFile(path.join(projectDir, "fixture-proj.md"), hub, "utf8");

  const threeDaysAgo = isoAgo(3 * 24 * 60 * 60 * 1000);
  const ledger = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    "updated: 2026-09-02",
    "---",
    "",
    "# Work Ledger",
    "",
    "## Active sessions",
    "",
    "| Session | Branch | Worktree | Write-set | Started | Last update | Status |",
    "|---|---|---|---|---|---|---|",
    `| session-b | feat/b | /tmp/wt-b | app/foo.ts | ${threeDaysAgo} | ${threeDaysAgo} | **ACTIVE. HOLDS THE LANE FOR TESTING.** |`,
    `| session-done | feat/done | /tmp/wt-done | app/bar.ts | ${threeDaysAgo} | ${threeDaysAgo} | done (closed 2026-08-30). Nothing left on this branch. |`,
    "",
    "## Merge queue",
    "",
    "<!-- AUTO:BEGIN branch-inventory -->",
    "(none)",
    "<!-- AUTO:END -->",
    "",
  ].join("\n");
  await fs.writeFile(path.join(projectDir, "work-ledger.md"), ledger, "utf8");

  return { vaultRoot };
}

test("aios-health coord-stale-claim fires on a prose-status ACTIVE row, not on a prose-status done row", async () => {
  const { vaultRoot } = await makeFixtureVault();
  const out = execFileSync("node", [scriptPath, vaultRoot], { encoding: "utf8" });

  assert.match(
    out,
    /\[coord-stale-claim\] fixture-proj: claim "session-b" stale/,
    "the prose-wrapped ACTIVE row, 3 days stale, is flagged"
  );
  assert.doesNotMatch(
    out,
    /claim "session-done" stale/,
    "a prose 'done (...)' row must never be treated as an active claim, let alone a stale one"
  );
});

// =====================================================================
// Coord-parse-untrustworthy (the six loud channels + the
// accounting control, wired into aios-health.mjs for the first time) and its consequence
// -- coord-stale-claim SUSPENDED, not merely caveated, for the same ledger this run.
// =====================================================================

async function makeUntrustworthyFixtureVault() {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ah-untrust-vault-"));
  const projectDir = path.join(vaultRoot, "Projects", "fixture-proj");
  await fs.mkdir(projectDir, { recursive: true });
  await fs.mkdir(path.join(vaultRoot, "Operations", "tasks"), { recursive: true });
  await fs.mkdir(path.join(vaultRoot, "Operations", "session-logs"), { recursive: true });

  const hub = ["---", "name: Fixture Proj", "status: active", "---", "", "# Fixture Proj", ""].join("\n");
  await fs.writeFile(path.join(projectDir, "fixture-proj.md"), hub, "utf8");

  const threeDaysAgo = isoAgo(3 * 24 * 60 * 60 * 1000);
  // A State-column row with an out-of-set value (invalidStates), 3 days stale -- if
  // coord-stale-claim were NOT suspended, this row (state resolves to null, not "active", so it
  // would not even be iterated by the OLD `s.state === "active"` filter) actually would not have
  // fired coord-stale-claim anyway. The point of this fixture is the SUSPENSION itself: a
  // SEPARATE, genuinely active row in the SAME ledger must ALSO be held back, because the
  // untrustworthy signal applies to the whole ledger's parse, not just the row that triggered it.
  const ledger = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    "updated: 2026-09-03",
    "---",
    "",
    "# Work Ledger",
    "",
    "## Active sessions",
    "",
    "| Session | Session id | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|---|",
    `| session-bad | id-1 | pending | feat/bad | /tmp/wt-bad | app/bad.ts | ${threeDaysAgo} | ${threeDaysAgo} |`,
    `| session-real | id-2 | active | feat/real | /tmp/wt-real | app/real.ts | ${threeDaysAgo} | ${threeDaysAgo} |`,
    "",
    "## Session notes",
    "",
    "### session-real",
    "",
    "prose",
    "",
    "## Merge queue",
    "",
    "<!-- AUTO:BEGIN branch-inventory -->",
    "(none)",
    "<!-- AUTO:END -->",
    "",
  ].join("\n");
  await fs.writeFile(path.join(projectDir, "work-ledger.md"), ledger, "utf8");

  return { vaultRoot };
}

test("aios-health: coord-parse-untrustworthy fires and NAMES the invalid State row, and coord-stale-claim is SUSPENDED for the whole ledger, including for a genuinely active, genuinely stale row in the same ledger", async () => {
  const { vaultRoot } = await makeUntrustworthyFixtureVault();
  const out = execFileSync("node", [scriptPath, vaultRoot], { encoding: "utf8" });

  assert.match(
    out,
    /\[coord-parse-untrustworthy\] fixture-proj: 1 row\(s\) with an invalid State value in Active sessions \(Projects\/fixture-proj\/work-ledger\.md\): line \d+ \(session "session-bad", State="pending"\)/,
    "the invalid-State channel surfaces through aios-health's own finding format, naming the row"
  );
  assert.match(
    out,
    /\[coord-parse-untrustworthy\] fixture-proj: STALE-CLEAR SUSPENDED/,
    "the suspension notice itself is also emitted as a finding"
  );
  assert.doesNotMatch(
    out,
    /\[coord-stale-claim\]/,
    "coord-stale-claim must not fire for ANY row in this ledger while its parse is untrustworthy -- " +
      "session-real is genuinely active and genuinely 3 days stale, and is still suspended"
  );
});

test("aios-health: a trustworthy, fully migrated ledger produces neither coord-parse-untrustworthy nor a suppressed coord-stale-claim (control group)", async () => {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ah-trust-vault-"));
  const projectDir = path.join(vaultRoot, "Projects", "fixture-proj");
  await fs.mkdir(projectDir, { recursive: true });
  await fs.mkdir(path.join(vaultRoot, "Operations", "tasks"), { recursive: true });
  await fs.mkdir(path.join(vaultRoot, "Operations", "session-logs"), { recursive: true });
  const hub = ["---", "name: Fixture Proj", "status: active", "---", "", "# Fixture Proj", ""].join("\n");
  await fs.writeFile(path.join(projectDir, "fixture-proj.md"), hub, "utf8");

  const threeDaysAgo = isoAgo(3 * 24 * 60 * 60 * 1000);
  const ledger = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    "updated: 2026-09-03",
    "---",
    "",
    "# Work Ledger",
    "",
    "## Active sessions",
    "",
    "| Session | Session id | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|---|",
    `| session-real | id-2 | active | feat/real | /tmp/wt-real | app/real.ts | ${threeDaysAgo} | ${threeDaysAgo} |`,
    "",
    "## Session notes",
    "",
    "### session-real",
    "",
    "prose",
    "",
    "## Merge queue",
    "",
    "<!-- AUTO:BEGIN branch-inventory -->",
    "(none)",
    "<!-- AUTO:END -->",
    "",
  ].join("\n");
  await fs.writeFile(path.join(projectDir, "work-ledger.md"), ledger, "utf8");

  const out = execFileSync("node", [scriptPath, vaultRoot], { encoding: "utf8" });
  assert.doesNotMatch(out, /\[coord-parse-untrustworthy\]/, "a clean, contiguous, State-column ledger produces no untrustworthy finding");
  assert.match(out, /\[coord-stale-claim\] fixture-proj: claim "session-real" stale/, "coord-stale-claim fires normally once the parse is trustworthy");
});

// Reviewer Minor 4: `h > 24` mutated to `h > 0` in aios-health.mjs:87 survives green without this
// test -- a freshly-updated active row must never fire coord-stale-claim at all.
test("aios-health: a freshly-updated active row never fires coord-stale-claim (Reviewer Minor 4, the h>0 loosening direction)", async () => {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ah-fresh-vault-"));
  const projectDir = path.join(vaultRoot, "Projects", "fixture-proj");
  await fs.mkdir(projectDir, { recursive: true });
  await fs.mkdir(path.join(vaultRoot, "Operations", "tasks"), { recursive: true });
  await fs.mkdir(path.join(vaultRoot, "Operations", "session-logs"), { recursive: true });
  const hub = ["---", "name: Fixture Proj", "status: active", "---", "", "# Fixture Proj", ""].join("\n");
  await fs.writeFile(path.join(projectDir, "fixture-proj.md"), hub, "utf8");

  const now = isoAgo(0);
  const threeDaysAgo = isoAgo(3 * 24 * 60 * 60 * 1000);
  const ledger = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    "updated: 2026-09-03",
    "---",
    "",
    "# Work Ledger",
    "",
    "## Active sessions",
    "",
    "| Session | Session id | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|---|",
    `| fresh-row | id-fresh | active | feat/fresh | /tmp/wt-fresh | app/fresh.ts | ${now} | ${now} |`,
    `| stale-row | id-stale | active | feat/stale | /tmp/wt-stale | app/stale.ts | ${threeDaysAgo} | ${threeDaysAgo} |`,
    "",
    "## Session notes",
    "",
    "### fresh-row",
    "",
    "prose",
    "",
    "### stale-row",
    "",
    "prose",
    "",
    "## Merge queue",
    "",
    "<!-- AUTO:BEGIN branch-inventory -->",
    "(none)",
    "<!-- AUTO:END -->",
    "",
  ].join("\n");
  await fs.writeFile(path.join(projectDir, "work-ledger.md"), ledger, "utf8");

  const out = execFileSync("node", [scriptPath, vaultRoot], { encoding: "utf8" });
  assert.match(out, /\[coord-stale-claim\] fixture-proj: claim "stale-row" stale/, "the 3-day-old row still fires normally");
  assert.doesNotMatch(out, /claim "fresh-row" stale/, "a seconds-old active row must never fire coord-stale-claim");
});

// Reviewer Critical 1 fix: the seventh loud channel (stray claim-row scan) must reach
// aios-health.mjs too, not just coordination-report.mjs. Minimal off-by-one-below-'##
// Session notes' fixture, through the real consumer.
test("aios-health: the stray-row scan (Critical 1 fix) catches an off-by-one claim row appended below '## Session notes', which every other channel and the span control both miss", async () => {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ah-strayoff1-vault-"));
  const projectDir = path.join(vaultRoot, "Projects", "fixture-proj");
  await fs.mkdir(projectDir, { recursive: true });
  await fs.mkdir(path.join(vaultRoot, "Operations", "tasks"), { recursive: true });
  await fs.mkdir(path.join(vaultRoot, "Operations", "session-logs"), { recursive: true });
  const hub = ["---", "name: Fixture Proj", "status: active", "---", "", "# Fixture Proj", ""].join("\n");
  await fs.writeFile(path.join(projectDir, "fixture-proj.md"), hub, "utf8");

  const ledger = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    "updated: 2026-09-03",
    "---",
    "",
    "# Work Ledger",
    "",
    "## Active sessions",
    "",
    "| Session | Session id | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|---|",
    "| live-one | id-1 | active | feat/live | /tmp/wt-live | app/live.ts | 2026-09-03 | 2026-09-03 |",
    "",
    "## Session notes",
    "| newclaim | id-2 | active | feat/new | /tmp/wt-new | app/new.ts | 2026-09-03 | 2026-09-03 |",
    "",
    "### live-one",
    "",
    "prose",
    "",
    "## Merge queue",
    "",
    "<!-- AUTO:BEGIN branch-inventory -->",
    "(none)",
    "<!-- AUTO:END -->",
    "",
  ].join("\n");
  await fs.writeFile(path.join(projectDir, "work-ledger.md"), ledger, "utf8");

  const out = execFileSync("node", [scriptPath, vaultRoot], { encoding: "utf8" });
  assert.match(
    out,
    /\[coord-parse-untrustworthy\] fixture-proj: 1 stray claim-shaped row\(s\) found OUTSIDE the recognized Active sessions table/,
    "the stray scan fires through aios-health.mjs's own finding format"
  );
  assert.doesNotMatch(out, /\[coord-stale-claim\]/, "coord-stale-claim is suspended for this ledger");
});

// =====================================================================
// GL-011 unbundled. A MEMORY participant (questions.md present, no
// work-ledger.md) must fire coord-old-open-question on its own aged questions, without ever
// producing any of the four ledger-dependent findings (coord-parse-untrustworthy,
// coord-stale-claim, coord-stale-auto-block, coord-landed-branch-still-remote), since it has
// none of the ledger structures those rules read.
// =====================================================================

function isoDateDaysAgo(n) {
  const d = new Date(Date.now() - n * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

async function makeMixedLedgerAndMemoryOnlyVault() {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ah-memoryonly-vault-"));
  await fs.mkdir(path.join(vaultRoot, "Operations", "tasks"), { recursive: true });
  await fs.mkdir(path.join(vaultRoot, "Operations", "session-logs"), { recursive: true });

  // A LEDGER participant, trustworthy and quiet (no stale claim, no old question), so any
  // finding this test sees for the memory-only project cannot be misattributed to this one.
  const ledgerProjectDir = path.join(vaultRoot, "Projects", "fixture-proj");
  await fs.mkdir(ledgerProjectDir, { recursive: true });
  await fs.writeFile(
    path.join(ledgerProjectDir, "fixture-proj.md"),
    ["---", "name: Fixture Proj", "status: active", "---", "", "# Fixture Proj", ""].join("\n"),
    "utf8"
  );
  const now = isoAgo(0);
  const ledger = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    "updated: 2026-09-17",
    "---",
    "",
    "# Work Ledger",
    "",
    "## Active sessions",
    "",
    "| Session | Session id | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|---|",
    `| session-real | id-2 | active | feat/real | /tmp/wt-real | app/real.ts | ${now} | ${now} |`,
    "",
    "## Session notes",
    "",
    "### session-real",
    "",
    "prose",
    "",
    "## Merge queue",
    "",
    "<!-- AUTO:BEGIN branch-inventory -->",
    "(none)",
    "<!-- AUTO:END -->",
    "",
  ].join("\n");
  await fs.writeFile(path.join(ledgerProjectDir, "work-ledger.md"), ledger, "utf8");

  // A MEMORY-ONLY project: questions.md, no work-ledger.md, no hub .md file at all (proves
  // discovery does not depend on readProjects's hub-file requirement). One question 10 days
  // old (must fire coord-old-open-question).
  const memoryProjectDir = path.join(vaultRoot, "Projects", "memory-only-proj");
  await fs.mkdir(memoryProjectDir, { recursive: true });
  const tenDaysAgo = isoDateDaysAgo(10);
  const questions = [
    "---",
    "project: memory-only-proj",
    "convention: session-coordination v1",
    "updated: 2026-09-17",
    "---",
    "",
    "# Questions for the owner",
    "",
    "## Open",
    "",
    `### Q-${tenDaysAgo}-01 An aged question`,
    "- Context: one line",
    `- Asked by: session-x, ${tenDaysAgo}`,
    "- Answer:",
    "",
    "## Answered",
    "",
    "(none)",
    "",
  ].join("\n");
  await fs.writeFile(path.join(memoryProjectDir, "questions.md"), questions, "utf8");

  return { vaultRoot };
}

test("aios-health: coord-old-open-question fires for a memory-only project (no work-ledger.md), and none of the four ledger-dependent rules ever mention it", async () => {
  const { vaultRoot } = await makeMixedLedgerAndMemoryOnlyVault();
  const out = execFileSync("node", [scriptPath, vaultRoot], { encoding: "utf8" });

  assert.match(
    out,
    /\[coord-old-open-question\] memory-only-proj: question Q-\d{4}-\d{2}-\d{2}-01 open \d+\.\d+d, "An aged question"/,
    "coord-old-open-question fires for the memory-only project's aged question"
  );
  for (const rule of [
    "coord-parse-untrustworthy",
    "coord-stale-claim",
    "coord-stale-auto-block",
    "coord-landed-branch-still-remote",
  ]) {
    assert.doesNotMatch(
      out,
      new RegExp(`\\[${rule}\\] memory-only-proj`),
      `${rule} must never fire for memory-only-proj -- it has no ledger for that rule to read`
    );
  }
  // The ledger participant in the same vault is untouched by the memory-only project's presence.
  assert.doesNotMatch(out, /memory-only-proj.*fixture-proj|fixture-proj.*memory-only-proj/, "no finding conflates the two projects");
});
