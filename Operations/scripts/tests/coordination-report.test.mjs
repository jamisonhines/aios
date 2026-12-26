// Tests for coordination-report.mjs: session-start summary of active sessions, merge
// queue size, open questions, stale claims, and write-set overlap warnings (GL-011).
// Run: node --test Operations/scripts/tests/coordination-report.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { parseActiveSessions } from "../lib/coordination-parse.mjs";
import { checkActiveSessionsAccounting, findStrayClaimRows } from "../lib/coordination-accounting.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const scriptPath = path.join(here, "..", "coordination-report.mjs");
const FIXTURES_DIR = path.join(here, "fixtures");

// Reviewer Minor 7: only the deliberate hook-detection tests below should ever see this suite's
// hook-detection logic fire. Every OTHER execFileSync call in this file uses NO_HOOK_ENV so it is
// independent of the ambient environment: if this suite is ever run FROM inside a real
// SessionStart hook shell (where CLAUDE_ENV_FILE is genuinely, legitimately set), every exit-code
// assertion below would otherwise flip without touching a single line of production code.
const NO_HOOK_ENV = { ...process.env, CLAUDE_ENV_FILE: "" };

function isoAgo(ms) {
  return new Date(Date.now() - ms).toISOString();
}

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

// A real git repo (one commit on main) plus a second worktree of it, checked out on its
// own branch in a sibling temp dir. repoDir is the "primary" path; worktreeDir shares the
// same repository (same .git-common-dir) but is not a path-prefix of repoDir or vice versa.
async function makeGitRepoWithWorktree() {
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "cr-gitrepo-"));
  git(["init", "-q"], repoDir);
  git(["checkout", "-q", "-b", "main"], repoDir);
  git(["config", "user.email", "test@example.com"], repoDir);
  git(["config", "user.name", "Test"], repoDir);
  await fs.writeFile(path.join(repoDir, "README.md"), "hello\n");
  git(["add", "."], repoDir);
  git(["commit", "-q", "-m", "init"], repoDir);

  const worktreeDir = path.join(
    os.tmpdir(),
    `cr-worktree-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`
  );
  git(["worktree", "add", "-q", "-b", "feat/other", worktreeDir], repoDir);

  return { repoDir, worktreeDir };
}

// Fixture vault: one project with a ledger carrying two active claims (one fresh, one
// 3 days stale) and a questions.md with two Open entries. repoPathForFrontmatter stands
// in for the ledger's repo: path so --cwd matching can be exercised. Pass it explicitly to
// point the ledger at a real git repo (worktree-matching tests); omit it to get a plain,
// non-git stand-in directory (prefix-matching tests).
async function makeFixtureVault(repoPathForFrontmatter) {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), "cr-vault-"));
  const repoDir = repoPathForFrontmatter ?? (await fs.mkdtemp(path.join(os.tmpdir(), "cr-repo-")));
  const projectDir = path.join(vaultRoot, "Projects", "fixture-proj");
  await fs.mkdir(projectDir, { recursive: true });

  const today = isoAgo(0);
  const threeDaysAgo = isoAgo(3 * 24 * 60 * 60 * 1000);

  const ledger = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    `repo: ${repoDir}`,
    "updated: 2026-08-28",
    "---",
    "",
    "# Work Ledger",
    "",
    "## Active sessions",
    "",
    "| Session | Branch | Worktree | Write-set | Started | Last update | Status |",
    "|---|---|---|---|---|---|---|",
    `| session-a | feat/a | ${repoDir} | app/src/lib/pricing.ts | ${today} | ${today} | active |`,
    `| session-b | feat/b | ${repoDir} | app/src/lib/other.ts | ${threeDaysAgo} | ${threeDaysAgo} | active |`,
    "",
    "## Merge queue",
    "",
    "<!-- AUTO:BEGIN branch-inventory -->",
    "(none)",
    "<!-- AUTO:END -->",
    "",
    "### Landing order",
    "",
    "1. feat/a - ready",
    "",
  ].join("\n");
  await fs.writeFile(path.join(projectDir, "work-ledger.md"), ledger, "utf8");

  const questions = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    "updated: 2026-08-28",
    "---",
    "",
    "# Questions for the owner",
    "",
    "## Open",
    "",
    "### Q-2026-08-20-01 First question",
    "- Context: one line",
    `- Asked by: session-a, ${today}`,
    "- Answer:",
    "",
    "### Q-2026-08-21-01 Second question",
    "- Context: one line",
    `- Asked by: session-b, ${today}`,
    "- Answer:",
    "",
    "## Answered",
    "",
    "(none)",
    "",
  ].join("\n");
  await fs.writeFile(path.join(projectDir, "questions.md"), questions, "utf8");

  return { vaultRoot, repoDir };
}

test("coordination-report summarizes active sessions, questions, and stale claims", async () => {
  const { vaultRoot, repoDir } = await makeFixtureVault();
  const out = execFileSync("node", [scriptPath, "--cwd", repoDir, vaultRoot], { encoding: "utf8", env: NO_HOOK_ENV });

  assert.match(out, /2 active session\(s\)/, "counts both active rows");
  assert.match(out, /open questions for the owner: 2/, "counts open questions");
  assert.match(out, /STALE claims:.*session-b/, "flags the 3-day-old row as stale");
});

test("coordination-report --writeset overlap prints an OVERLAP WARNING", async () => {
  const { vaultRoot, repoDir } = await makeFixtureVault();
  const out = execFileSync(
    "node",
    [scriptPath, "--cwd", repoDir, "--writeset", "app/src/lib/pricing.ts", vaultRoot],
    { encoding: "utf8", env: NO_HOOK_ENV }
  );
  assert.match(
    out,
    /OVERLAP WARNING: app\/src\/lib\/pricing\.ts claimed by session-a/,
    "names the file and the claiming session"
  );
});

// GL-011 unbundled. A MEMORY participant (questions.md present, no
// work-ledger.md) is a separate, smaller tier from a LEDGER participant: no active-sessions
// or merge-queue concept, but its open questions must still be counted somewhere, not
// silently drop out of the "open questions for the owner" total Dispatch relies on.
async function addMemoryOnlyProject(vaultRoot, slug, questionTitles) {
  const projectDir = path.join(vaultRoot, "Projects", slug);
  await fs.mkdir(projectDir, { recursive: true });
  const today = isoAgo(0);
  const lines = [
    "---",
    `project: ${slug}`,
    "convention: session-coordination v1",
    "updated: 2026-09-17",
    "---",
    "",
    "# Questions for the owner",
    "",
    "## Open",
    "",
  ];
  questionTitles.forEach((title, i) => {
    lines.push(`### Q-2026-09-17-0${i + 1} ${title}`);
    lines.push("- Context: one line");
    lines.push(`- Asked by: session-x, ${today}`);
    lines.push("- Answer:");
    lines.push("");
  });
  lines.push("## Answered", "", "(none)", "");
  await fs.writeFile(path.join(projectDir, "questions.md"), lines.join("\n"), "utf8");
}

test("coordination-report: a memory-only project's open questions are counted, with no active-sessions or merge-queue line for it", async () => {
  const { vaultRoot, repoDir } = await makeFixtureVault();
  await addMemoryOnlyProject(vaultRoot, "memory-only-proj", ["First q", "Second q", "Third q"]);
  const out = execFileSync("node", [scriptPath, "--cwd", repoDir, vaultRoot], { encoding: "utf8", env: NO_HOOK_ENV });

  assert.match(
    out,
    /open questions \(no ledger\): memory-only-proj 3/,
    "memory-only project's open questions are counted and named"
  );
  assert.doesNotMatch(
    out,
    /\[coordination memory-only-proj\]/,
    "a memory-only project must never produce an active-sessions line (it has no ledger to source one from)"
  );
  const mergeQueueLines = out.match(/^merge queue: .*/gm) || [];
  assert.equal(
    mergeQueueLines.length,
    1,
    "only the one ledger participant (fixture-proj) produces a merge-queue line; the memory-only project must not add a second"
  );
});

test("coordination-report: a memory-only project with zero open questions prints no extra line at all", async () => {
  const { vaultRoot, repoDir } = await makeFixtureVault();
  await addMemoryOnlyProject(vaultRoot, "quiet-memory-proj", []);
  const out = execFileSync("node", [scriptPath, "--cwd", repoDir, vaultRoot], { encoding: "utf8", env: NO_HOOK_ENV });
  assert.doesNotMatch(out, /open questions \(no ledger\)/, "zero open questions means no summary line, not a '0' line");
});

test("coordination-report: adding a memory-only project does not change a single byte of the ledger participant's own output", async () => {
  const { vaultRoot, repoDir } = await makeFixtureVault();
  const before = execFileSync("node", [scriptPath, "--cwd", repoDir, vaultRoot], { encoding: "utf8", env: NO_HOOK_ENV });

  await addMemoryOnlyProject(vaultRoot, "memory-only-proj", ["Only q"]);
  const after = execFileSync("node", [scriptPath, "--cwd", repoDir, vaultRoot], { encoding: "utf8", env: NO_HOOK_ENV });

  const afterWithoutNewLine = after
    .split("\n")
    .filter((line) => !line.startsWith("open questions (no ledger):"))
    .join("\n");
  assert.equal(
    afterWithoutNewLine,
    before,
    "every line the ledger participant already printed must be byte-identical once the one new line is removed"
  );
});

test("coordination-report prints nothing for an unmatched cwd", async () => {
  const { vaultRoot } = await makeFixtureVault();
  const unrelated = await fs.mkdtemp(path.join(os.tmpdir(), "cr-unrelated-"));
  const out = execFileSync("node", [scriptPath, "--cwd", unrelated, vaultRoot], { encoding: "utf8", env: NO_HOOK_ENV });
  assert.equal(out, "", "no project matched, no output");
});

test("coordination-report matches a cwd in a sibling worktree of the ledger's repo", async () => {
  // repo: points at repoDir (the primary checkout); --cwd is worktreeDir, a completely
  // different path (not a prefix of repoDir either direction). Only the git-common-dir
  // fallback can make this match, which is exactly what real app sessions need: nearly
  // every session starts inside one of the ~18 sibling worktrees, not the primary path.
  const { repoDir, worktreeDir } = await makeGitRepoWithWorktree();
  const { vaultRoot } = await makeFixtureVault(repoDir);

  const out = execFileSync("node", [scriptPath, "--cwd", worktreeDir, vaultRoot], { encoding: "utf8", env: NO_HOOK_ENV });
  assert.match(out, /\[coordination fixture-proj\]/, "project summary prints for a cwd in a sibling worktree");
  assert.match(out, /2 active session\(s\)/, "still reads the same ledger data");
});

test("coordination-report prints nothing for a non-git temp dir", async () => {
  const { repoDir } = await makeGitRepoWithWorktree();
  const { vaultRoot } = await makeFixtureVault(repoDir);

  const nonGitDir = await fs.mkdtemp(path.join(os.tmpdir(), "cr-nongit-"));
  const out = execFileSync("node", [scriptPath, "--cwd", nonGitDir, vaultRoot], { encoding: "utf8", env: NO_HOOK_ENV });
  assert.equal(out, "", "not a path-prefix and not a git dir at all: the fallback must not false-match");
});

// --- GL-011 prose-status regression, now re-purposed as the
// PRE-RESTRUCTURE-shape regression ---
//
// Status cells modelled on real, prose-heavy work-ledger.md rows, keeping the emphasis markup exactly, and -- load-bearing for the test
// below -- prose glued directly into the Active sessions table between rows, exactly the shape
// the ledger format was later restructured to make structurally impossible going
// forward ("The Active sessions table is ONE contiguous block. Nothing else lives under that
// heading, ever."). Originally this fixture proved the OLD heuristic parser's exact-match bug
// (`status.toLowerCase() === "active"` matched none of these prose-wrapped cells). Under the
// STRICT parser that replaced it, this fixture proves something different
// and arguably more important: this shape is no longer silently tolerated AT ALL, prose-prefix
// matching included. The two rows glued directly under the header/separator are still read (both
// genuinely "done"); the prose in between breaks the contiguous block, and the two rows that
// follow the prose are surfaced as ORPHANS -- loud, not silently re-attached by any prefix-match
// fallback -- which suspends the 24h stale-clear rule and exits non-zero. None of these Status
// cells contain a literal "|" (that would break the row split).
async function makeProseStatusVault() {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), "cr-prose-vault-"));
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "cr-prose-repo-"));
  const projectDir = path.join(vaultRoot, "Projects", "fixture-proj");
  await fs.mkdir(projectDir, { recursive: true });

  const today = isoAgo(0);
  const threeDaysAgo = isoAgo(3 * 24 * 60 * 60 * 1000);

  const statusLandingActive =
    "**ACTIVE. I HOLD THE POSTGRES LANE.** (1) **REBUILD DONE AND VERIFIED** per the owner's yes: " +
    "ran from ~/Projects/acme-merge/app (main aaaaaa1), NOT from ~/Projects/example/app.";
  const statusMergeQueue2Active =
    "ACTIVE. **HOLDS THE POSTGRES LANE from 2026-09-02 16:10**, taken by default after a " +
    "machine restart killed both session-a and session-b mid-flight (verified via ListAgents, " +
    "not via the coordination report).";
  const statusThreeBranchDone =
    "done (closed 2026-09-02). All three branches RELEASED, unclaimed, PUSHED. " +
    "sample-access aaaaaa2 MERGE-READY. widget-math aaaaaa3 needs a fresh gate.";
  const statusMergeQueueDone =
    "**DONE, closed 2026-09-01.** LANDED AND PUSHED: fix/acme-report-totals (114, 115, 124) " +
    "and fix/acme-quota-unpin (118). Main aaaaaa4 to aaaaaa5.";

  const ledger = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    `repo: ${repoDir}`,
    "updated: 2026-09-02",
    "---",
    "",
    "# Work Ledger",
    "",
    "## Active sessions",
    "",
    "| Session | Branch | Worktree | Write-set | Started | Last update | Status |",
    "|---|---|---|---|---|---|---|",
    `| dispatch-app-three-branch-landing | fix/acme-widget-math | ${repoDir} | app/src/lib/pricing/** | ${today} | ${today} | ${statusThreeBranchDone} |`,
    // Reviewer F9: this DONE row is deliberately given a 3-day-old Last update, same age as
    // the genuinely-active dispatch-app-merge-queue-2 row below, so a predicate that (wrongly)
    // derives "stale" from ALL sessions rather than only the ACTIVE ones would still name it.
    `| dispatch-app-merge-queue | fix/acme-report-totals | ${repoDir} | app/supabase/migrations/** | ${today} | ${threeDaysAgo} | ${statusMergeQueueDone} |`,
    "",
    "**COORDINATION TOOLING IS STRUCTURALLY BLIND. See `Operations/tasks/open/tsk-2026-01-31-006-*.md`.**",
    "Do not write a second account of this here; that task is the single record. Summary only:",
    "`coordination-report.mjs:115` filters with `s.status.toLowerCase() === \"active\"`, exact string",
    "equality. GL-011 asks sessions to write detail into the Status cell, so **the report goes blind the",
    "moment anyone complies.** Found by `session-e`. the owner's call.",
    "",
    `| dispatch-app-merge-queue-2 | feat/sample-export | ${repoDir} | app/src/app/api/exports/** | ${threeDaysAgo} | ${threeDaysAgo} | ${statusMergeQueue2Active} |`,
    `| dispatch-app-landing-0902 | fix/acme-widget-math | ${repoDir} | app/src/lib/pricing/** | ${today} | ${today} | ${statusLandingActive} |`,
    "",
    "**Claim filed late, flagged honestly.** This session started 2026-08-28, before GL-011 was adopted",
    "for this project, and ran through 2026-09-01 without a ledger row. Filing it retroactively rather",
    "than leaving the branches unattributed.",
    "",
    "## Merge queue",
    "",
    "<!-- AUTO:BEGIN branch-inventory -->",
    "(none)",
    "<!-- AUTO:END -->",
    "",
    "### Landing order",
    "",
    "1. feat/a - ready",
    "",
  ].join("\n");
  await fs.writeFile(path.join(projectDir, "work-ledger.md"), ledger, "utf8");

  return { vaultRoot, repoDir };
}

test("coordination-report no longer silently tolerates a prose-interrupted Active sessions table: the two rows past the prose break surface as named orphans, the stale-clear rule is suspended, and the process exits non-zero", async () => {
  const { vaultRoot, repoDir } = await makeProseStatusVault();
  let err;
  try {
    execFileSync("node", [scriptPath, "--cwd", repoDir, vaultRoot], { encoding: "utf8", env: NO_HOOK_ENV });
    assert.fail("expected a non-zero exit: this ledger's Active sessions parse is untrustworthy");
  } catch (e) {
    err = e;
  }
  assert.equal(err.status, 1, "non-zero exit outside a SessionStart hook invocation (no --session-start-hook flag, no CLAUDE_ENV_FILE)");
  const out = err.stdout;
  const errOut = err.stderr;

  // The two rows glued directly under header+separator (dispatch-app-three-branch-landing,
  // dispatch-app-merge-queue) are still read as sessions -- both genuinely "done"/"DONE", so
  // still correctly not-active. The prose block breaks the contiguous run there; the two rows
  // AFTER it (dispatch-app-merge-queue-2, dispatch-app-landing-0902 -- the two that used to be
  // recovered by the old prefix-match fallback) are no longer read as sessions at all.
  assert.match(out, /0 active session\(s\)/, "neither contiguous row is active; the two genuinely-active rows sit past the prose break and are not counted");
  assert.match(
    out,
    /2 unparsed table row\(s\) in Active sessions \(Projects\/fixture-proj\/work-ledger\.md, lines 23, 24\), fix the ledger/,
    "names the file and the exact orphaned line numbers, not just a bare count"
  );
  assert.match(
    out,
    /STALE-CLEAR SUSPENDED \(Projects\/fixture-proj\/work-ledger\.md\)/,
    "the 24h stale-clear rule is suspended for this ledger rather than silently trusted"
  );
  assert.doesNotMatch(out, /STALE claims:/, "the STALE claims line itself must never print next to an untrustworthy-parse warning");
  assert.match(
    out,
    /OVERLAP CHECK IS A LOWER BOUND ONLY \(Projects\/fixture-proj\/work-ledger\.md\)/,
    "an overlap check against this ledger is flagged as a lower bound even though --writeset was not passed this run"
  );
  // step-3 contract: the warning block prints to BOTH stdout and stderr.
  assert.match(errOut, /2 unparsed table row\(s\) in Active sessions/, "the same warning also reaches stderr");
  assert.match(errOut, /STALE-CLEAR SUSPENDED/, "the suspension notice also reaches stderr");
});

// --- Migrated (State-column, contiguous) shape: the target format this whole restructure
// exists to produce. A prose-heavy Status cell is still present
// (transition-window convention), but it is no longer machine-read; State is a closed-set,
// emphasis-tolerant cell, and nothing else sits under the Active sessions heading. ---
async function makeMigratedStateVault() {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), "cr-state-vault-"));
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "cr-state-repo-"));
  const projectDir = path.join(vaultRoot, "Projects", "fixture-proj");
  await fs.mkdir(projectDir, { recursive: true });

  const today = isoAgo(0);
  const threeDaysAgo = isoAgo(3 * 24 * 60 * 60 * 1000);

  const ledger = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    `repo: ${repoDir}`,
    "updated: 2026-09-03",
    "---",
    "",
    "# Work Ledger",
    "",
    "## Active sessions",
    "",
    "| Session | Session id | State | Branch | Worktree | Write-set | Started | Last update | Status |",
    "|---|---|---|---|---|---|---|---|---|",
    `| session-a | aios-11 | active | feat/a | ${repoDir} | app/src/lib/pricing.ts | ${today} | ${today} | **active.** Notes: [[#session-a]] |`,
    `| session-b | aios-22 | **active** | feat/b | ${repoDir} | app/src/lib/other.ts | ${threeDaysAgo} | ${threeDaysAgo} | **active.** Notes: [[#session-b]] |`,
    `| session-c | aios-33 | done | feat/c | ${repoDir} | app/src/lib/done.ts | ${threeDaysAgo} | ${threeDaysAgo} | **done.** Notes: [[#session-c]] |`,
    "",
    "## Session notes",
    "",
    "### session-a",
    "",
    "prose",
    "",
    "### session-b",
    "",
    "prose",
    "",
    "### session-c",
    "",
    "prose",
    "",
    "## Merge queue",
    "",
    "<!-- AUTO:BEGIN branch-inventory -->",
    "(none)",
    "<!-- AUTO:END -->",
    "",
    "### Landing order",
    "",
    "1. feat/a - ready",
    "",
    "## WIP rules",
    "",
    "- Max 3 concurrent build sessions.",
    "",
  ].join("\n");
  await fs.writeFile(path.join(projectDir, "work-ledger.md"), ledger, "utf8");

  return { vaultRoot, repoDir };
}

test("coordination-report reads State (not Status) on a migrated, fully contiguous ledger: zero warnings, no stale-clear suspension, normal exit", async () => {
  const { vaultRoot, repoDir } = await makeMigratedStateVault();
  const out = execFileSync("node", [scriptPath, "--cwd", repoDir, vaultRoot], { encoding: "utf8", env: NO_HOOK_ENV });

  assert.match(out, /2 active session\(s\)/, "counts the two State='active' rows, not the State='done' row, and not 0");
  assert.match(out, /session-a/);
  assert.match(out, /session-b/);
  assert.doesNotMatch(out, /unparsed table row/, "fully contiguous table under the heading -> zero orphans");
  assert.doesNotMatch(out, /STALE-CLEAR SUSPENDED/, "a trustworthy parse must not suspend the stale-clear rule");
  assert.doesNotMatch(out, /ACCOUNTING MISMATCH/, "the accounting control balances on a healthy migrated ledger");
  assert.match(out, /STALE claims:.*session-b/, "the 3-day-stale active row is still flagged, normally, once the parse is trustworthy");
});

// Reviewer Minor 4: `h > 24` mutated to `h > 0` survived green before this test existed --
// every prior stale-claims assertion used `.match(/STALE claims:.*name/)`, which a LOOSER stale
// line ("STALE claims: fresh-row, stale-row") still satisfies via the greedy `.*`. This pins the
// LOWER boundary with an EXACT line match: a freshly-updated active row (seconds old) must be
// named nowhere on the STALE claims line, not just "somewhere before the real stale name".
test("coordination-report: a freshly-updated active row is NEVER named on the STALE claims line, exact-match (Reviewer Minor 4, the h>0 loosening direction)", async () => {
  // ROW() hardcodes both date fields to "2026-09-03"; this test needs one row seconds old and one
  // row 3 days old, so it builds the two rows directly instead of using ROW().
  const now = isoAgo(0);
  const threeDaysAgo = isoAgo(3 * 24 * 60 * 60 * 1000);
  const rows = [
    `| fresh-row | id-fresh | active | b | w | ws | ${now} | ${now} |`,
    `| stale-row | id-stale | active | b | w | ws | ${threeDaysAgo} | ${threeDaysAgo} |`,
  ];
  const { vaultRoot, repoDir } = await makeCustomVault([H8, S8, ...rows]);
  const out = execFileSync("node", [scriptPath, "--cwd", repoDir, vaultRoot], { encoding: "utf8", env: NO_HOOK_ENV });
  assert.match(out, /2 active session\(s\)/);
  // Exact-line match: the STALE claims line must name stale-row and ONLY stale-row.
  assert.match(out, /^STALE claims: stale-row$/m, "the stale line names exactly the 3-day-old row, nothing appended");
  assert.doesNotMatch(out, /STALE claims:.*fresh-row/, "a seconds-old row must never appear on the STALE claims line at all");
});

// =====================================================================
// The six loud channels + the accounting control,
// wired for the first time. Each channel gets its own MINIMAL, isolated fixture
// (only that one channel fires) so each test can go red independently of the
// others, exercised through the REAL consumer (coordination-report.mjs via
// execFileSync), not just through the parser directly.
// =====================================================================

const H8 = "| Session | Session id | State | Branch | Worktree | Write-set | Started | Last update |";
const S8 = "|---|---|---|---|---|---|---|---|";
const ROW = (n, st, id = `id-${n}`) => `| ${n} | ${id} | ${st} | b | w | ws | 2026-09-03 | 2026-09-03 |`;

// activeSessionsLines: the raw lines that go directly under "## Active sessions" (header,
// separator, rows, and any glued-in prose/headings under test). landmarkHeading: which landmark
// closes the span, defaults to "## Session notes" (present in the live ledger and used by every
// isolated-channel fixture below unless the test itself is exercising landmark behavior).
async function makeCustomVault(activeSessionsLines, { landmarkHeading = "## Session notes" } = {}) {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), "cr-custom-vault-"));
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "cr-custom-repo-"));
  const projectDir = path.join(vaultRoot, "Projects", "fixture-proj");
  await fs.mkdir(projectDir, { recursive: true });
  const lines = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    `repo: ${repoDir}`,
    "updated: 2026-09-03",
    "---",
    "",
    "# Work Ledger",
    "",
    "## Active sessions",
    "",
    ...activeSessionsLines,
    "",
  ];
  if (landmarkHeading) {
    lines.push(landmarkHeading, "", "### x", "", "prose", "");
  }
  lines.push("## Merge queue", "", "<!-- AUTO:BEGIN branch-inventory -->", "(none)", "<!-- AUTO:END -->", "");
  await fs.writeFile(path.join(projectDir, "work-ledger.md"), lines.join("\n"), "utf8");
  return { vaultRoot, repoDir };
}

function runExpectingFailure(repoDir, vaultRoot, extraArgs = []) {
  try {
    execFileSync("node", [scriptPath, "--cwd", repoDir, ...extraArgs, vaultRoot], { encoding: "utf8", env: NO_HOOK_ENV });
    assert.fail("expected coordination-report.mjs to exit non-zero for an untrustworthy ledger");
  } catch (e) {
    return e;
  }
}

test("channel: invalidRows -- a wrong-cell-count row surfaces by exact reason, isolated (no other channel fires)", async () => {
  const { vaultRoot, repoDir } = await makeCustomVault([
    H8,
    S8,
    ROW("s1", "active"),
    "| s2 | id-s2 | active | b | w | ws | 2026-09-03 |", // missing the "Last update" cell: 7, not 8
  ]);
  const err = runExpectingFailure(repoDir, vaultRoot);
  assert.match(err.stdout, /1 malformed table row\(s\) in Active sessions \(Projects\/fixture-proj\/work-ledger\.md\): line \d+ \(expected 8 cells, found 7\)/);
  assert.doesNotMatch(err.stdout, /unparsed table row/, "invalidRows must not also register as an orphan");
  assert.doesNotMatch(err.stdout, /invalid State value/, "isolated: invalidStates must not fire");
  assert.doesNotMatch(err.stdout, /ACCOUNTING MISMATCH/, "the parser's own accounting still balances (the row IS counted, just as invalidRows)");
  assert.match(err.stdout, /STALE-CLEAR SUSPENDED/);
});

test("channel: invalidStates -- a State cell outside the closed set {active,done,blocked} surfaces by session name and raw value, isolated", async () => {
  const { vaultRoot, repoDir } = await makeCustomVault([H8, S8, ROW("s1", "pending"), ROW("s2", "active")]);
  const err = runExpectingFailure(repoDir, vaultRoot);
  assert.match(
    err.stdout,
    /1 row\(s\) with an invalid State value in Active sessions \(Projects\/fixture-proj\/work-ledger\.md\): line \d+ \(session "s1", State="pending"\)/
  );
  assert.doesNotMatch(err.stdout, /unparsed table row/, "isolated: orphans must not fire");
  assert.doesNotMatch(err.stdout, /malformed table row/, "isolated: invalidRows must not fire");
  assert.doesNotMatch(err.stdout, /ACCOUNTING MISMATCH/, "an invalid-State row is still counted once via `sessions`, not lost");
});

test("channel: headingTruncations -- a deeper heading glued/blank-separated mid-table is walked past and named, isolated (no orphans, no mismatch)", async () => {
  const { vaultRoot, repoDir } = await makeCustomVault([H8, S8, ROW("s1", "active"), "", "### an intruding sub-heading", ""]);
  const err = runExpectingFailure(repoDir, vaultRoot);
  assert.match(
    err.stdout,
    /1 heading\(s\) found inside what should be one contiguous Active sessions table \(Projects\/fixture-proj\/work-ledger\.md\): line \d+ \("### an intruding sub-heading"\) -- the block was truncated, fix the ledger/
  );
  assert.doesNotMatch(err.stdout, /unparsed table row/, "nothing trails the intruding heading in this fixture, so orphans stays empty");
  assert.doesNotMatch(err.stdout, /ACCOUNTING MISMATCH/, "a deeper heading is correctly walked past by the parser, not the accepted gap; the control agrees");
});

test("channel: stateColumnMissing -- a recognized table with neither State nor Status surfaces once, isolated, and every row reads not-active", async () => {
  const H_NO_STATE = "| Session | Session id | Branch | Worktree | Write-set | Started | Last update |";
  const S_NO_STATE = "|---|---|---|---|---|---|---|";
  const { vaultRoot, repoDir } = await makeCustomVault([
    H_NO_STATE,
    S_NO_STATE,
    "| s1 | id-s1 | b | w | ws | 2026-09-03 | 2026-09-03 |",
  ]);
  const err = runExpectingFailure(repoDir, vaultRoot);
  assert.match(
    err.stdout,
    /Active sessions table \(Projects\/fixture-proj\/work-ledger\.md\) has neither a State nor a Status column -- no machine-readable liveness signal exists for any row/
  );
  assert.match(err.stdout, /0 active session\(s\)/, "with no State and no Status column, nothing can read as active");
  assert.doesNotMatch(err.stdout, /unparsed table row|malformed table row|invalid State value|ACCOUNTING MISMATCH/, "isolated: no other channel fires");
});

test("channel: headingInFence -- the heading match landing inside an unclosed-then-closed fence surfaces, isolated from the accounting control", async () => {
  // makeCustomVault always writes a real "## Active sessions" heading of its own; the fenced-
  // heading shape needs the WHOLE heading + table sitting inside a fence that opens before it
  // and closes right after the row (reproducing the round-4 "heading matched inside what an
  // unclosed-at-that-point fence makes ambiguous" shape without also blinding the landmark
  // search after it closes), so this test builds its own hand-rolled ledger instead.
  const vaultRoot2 = await fs.mkdtemp(path.join(os.tmpdir(), "cr-fence-vault-"));
  const repoDir2 = await fs.mkdtemp(path.join(os.tmpdir(), "cr-fence-repo-"));
  const projectDir = path.join(vaultRoot2, "Projects", "fixture-proj");
  await fs.mkdir(projectDir, { recursive: true });
  const ledger = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    `repo: ${repoDir2}`,
    "updated: 2026-09-03",
    "---",
    "",
    "# Work Ledger",
    "",
    "```",
    "oops never closed here, above the heading",
    "## Active sessions",
    "",
    H8,
    S8,
    ROW("s1", "active"),
    "```",
    "",
    "## Session notes",
    "",
    "### x",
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

  const err = runExpectingFailure(repoDir2, vaultRoot2);
  assert.match(
    err.stdout,
    /the '## Active sessions' heading \(Projects\/fixture-proj\/work-ledger\.md\) was matched somewhere an unclosed code fence makes ambiguous -- verify by hand/
  );
  assert.match(err.stdout, /1 active session\(s\)/, "the table under the fenced heading is still read normally (fence-gating is heading-only)");
  assert.doesNotMatch(
    err.stdout,
    /ACCOUNTING MISMATCH|unparsed table row|malformed table row|invalid State value/,
    "the fence closes again before the landmark, so the accounting control still runs and balances -- isolated"
  );
});

test("accounting control: CAUGHT -- a mid-table intruding heading on a GL-011-TEMPLATE-shaped ledger (no '## Session notes' section) is still flagged via '## Merge queue'", async () => {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), "cr-tmpl-vault-"));
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "cr-tmpl-repo-"));
  const projectDir = path.join(vaultRoot, "Projects", "fixture-proj");
  await fs.mkdir(projectDir, { recursive: true });
  // GL-011's actual template shape (Operations/guidelines/GL-011-session-coordination.md):
  // Active sessions -> Merge queue -> Landing order -> WIP rules. NO "## Session notes" section
  // -- this is the shape a "## Session notes"-only control was measured inert against.
  const H7 = "| Session | Branch | Worktree | Write-set | Started | Last update | Status |";
  const S7 = "|---|---|---|---|---|---|---|";
  const R7 = (n) => `| ${n} | b | w | ws | 2026-09-03 | 2026-09-03 | active |`;
  const ledger = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    `repo: ${repoDir}`,
    "updated: 2026-09-03",
    "---",
    "",
    "# Work Ledger",
    "",
    "## Active sessions",
    "",
    H7,
    S7,
    R7("live-1"),
    R7("live-2"),
    "",
    "## an intruding same-level heading",
    "",
    R7("live-3"),
    R7("live-4"),
    "",
    "## Merge queue",
    "",
    "<!-- AUTO:BEGIN branch-inventory -->",
    "(none)",
    "<!-- AUTO:END -->",
    "",
    "### Landing order",
    "",
    "1. (ordered)",
    "",
    "## WIP rules",
    "",
    "- Max 3.",
    "",
  ].join("\n");
  await fs.writeFile(path.join(projectDir, "work-ledger.md"), ledger, "utf8");

  const err = runExpectingFailure(repoDir, vaultRoot);
  // The parser itself is silent here (the accepted gap): only 2 of 4 live rows are read, zero
  // channels fire on the parser side. The accounting control is this gap's ONLY cover.
  assert.match(err.stdout, /2 active session\(s\)/, "the parser itself silently drops live-3 and live-4 -- the accepted gap, reproduced");
  assert.doesNotMatch(err.stdout, /unparsed table row|malformed table row|invalid State value|heading\(s\) found inside/, "every parser-side channel is clean -- this is exactly the case the control exists to cover");
  assert.match(
    err.stdout,
    /ACCOUNTING MISMATCH \(Projects\/fixture-proj\/work-ledger\.md\): parser accounted for 4 '\|' line\(s\), the control independently counted 6/,
    "CAUGHT: the control's independent count (6, spanning to '## Merge queue') disagrees with the parser's reduced total (4)"
  );
});

test("accounting control: no-landmark-heading case reports LOUDLY (ran:false), not a silent null, through the real consumer", async () => {
  // makeCustomVault still appends "## Merge queue" unconditionally after the Active sessions
  // block even when landmarkHeading is null, so this test builds its own ledger by hand with NO
  // landmark heading anywhere in the file at all, matching clause (d) exactly.
  const vaultRoot2 = await fs.mkdtemp(path.join(os.tmpdir(), "cr-nolandmark-vault-"));
  const repoDir2 = await fs.mkdtemp(path.join(os.tmpdir(), "cr-nolandmark-repo-"));
  const projectDir = path.join(vaultRoot2, "Projects", "fixture-proj");
  await fs.mkdir(projectDir, { recursive: true });
  const ledger = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    `repo: ${repoDir2}`,
    "updated: 2026-09-03",
    "---",
    "",
    "# Work Ledger",
    "",
    "## Active sessions",
    "",
    H8,
    S8,
    ROW("s1", "active"),
    "",
    "## Something else entirely",
    "",
    "no landmark heading anywhere in this file",
    "",
  ].join("\n");
  await fs.writeFile(path.join(projectDir, "work-ledger.md"), ledger, "utf8");

  const err = runExpectingFailure(repoDir2, vaultRoot2);
  assert.match(err.stdout, /1 active session\(s\)/, "sessions still print unconditionally, per the step-3 contract, even when the control cannot run");
  assert.match(
    err.stdout,
    /ACCOUNTING CONTROL COULD NOT RUN \(Projects\/fixture-proj\/work-ledger\.md\): no landmark heading/,
    "a missing landmark is reported LOUDLY, not returned as a silent null the caller could mistake for 'balanced'"
  );
  assert.match(err.stdout, /STALE-CLEAR SUSPENDED/, "no-landmark is treated as untrustworthy, same as a real mismatch");
});

test("--session-start-hook: exits 0 with a louder banner instead of the normal non-zero exit, so the warning still reaches SessionStart context", async () => {
  const { vaultRoot, repoDir } = await makeCustomVault([H8, S8, ROW("s1", "pending")]); // invalidStates -> untrustworthy
  const out = execFileSync("node", [scriptPath, "--cwd", repoDir, "--session-start-hook", vaultRoot], {
    encoding: "utf8",
    env: NO_HOOK_ENV, // isolates the FLAG's effect from the env's -- must trigger the hook path on its own
  });
  assert.match(out, /invalid State value/, "the underlying warning still prints");
  assert.match(out, /COORDINATION WARNING: at least one ledger's Active sessions parse is UNTRUSTWORTHY this session-start\./, "the louder hook-path banner prints");
  assert.match(out, /!{10,}/, "a visually loud banner line, not just prose");
});

test("CLAUDE_ENV_FILE naming 'sessionstart-hook' is sufficient to take the hook-safe exit-0 path, without the explicit flag", async () => {
  const { vaultRoot, repoDir } = await makeCustomVault([H8, S8, ROW("s1", "pending")]);
  const out = execFileSync("node", [scriptPath, "--cwd", repoDir, vaultRoot], {
    encoding: "utf8",
    env: { ...process.env, CLAUDE_ENV_FILE: "/home/owner/.claude/session-env/abc/sessionstart-hook-7.sh" },
  });
  assert.match(out, /COORDINATION WARNING: at least one ledger's Active sessions parse is UNTRUSTWORTHY this session-start\./);
});

// Reviewer Important 2.3: widened from a "/sessionstart-hook/i" substring test to a bare
// NON-EMPTY test, because the substring is an undocumented internal naming convention with no
// stability guarantee (the changelog shows CLAUDE_ENV_FILE taking a different form in a
// different context, v2.1.108: "e.g. ~/.zprofile") and only the variable's PRESENCE is
// documented at all. This test pins the WIDENED behavior directly: a CLAUDE_ENV_FILE value that
// does NOT contain "sessionstart-hook" at all must still be sufficient, since the failure
// directions are asymmetric (a false positive here just means exit-0-plus-banner instead of
// exit-1-plus-warning, both of which still print the warning; a false negative INSIDE a real hook
// is a 100% silent warning with no recovery) -- the detection is deliberately biased toward false
// positives, not toward precision.
test("CLAUDE_ENV_FILE need NOT contain 'sessionstart-hook' -- ANY non-empty value is sufficient (Reviewer Important 2.3, the asymmetric-failure-direction fix)", async () => {
  const { vaultRoot, repoDir } = await makeCustomVault([H8, S8, ROW("s1", "pending")]);
  const out = execFileSync("node", [scriptPath, "--cwd", repoDir, vaultRoot], {
    encoding: "utf8",
    env: { ...process.env, CLAUDE_ENV_FILE: "/home/owner/.zprofile" },
  });
  assert.match(
    out,
    /COORDINATION WARNING: at least one ledger's Active sessions parse is UNTRUSTWORTHY this session-start\./,
    "a CLAUDE_ENV_FILE value with no 'sessionstart-hook' substring at all still takes the hook-safe path"
  );
});

test("without --session-start-hook and without a matching CLAUDE_ENV_FILE, the untrustworthy case exits non-zero (the default, off-hook behavior)", async () => {
  const { vaultRoot, repoDir } = await makeCustomVault([H8, S8, ROW("s1", "pending")]);
  let err;
  try {
    execFileSync("node", [scriptPath, "--cwd", repoDir, vaultRoot], {
      encoding: "utf8",
      env: NO_HOOK_ENV,
    });
    assert.fail("expected non-zero exit");
  } catch (e) {
    err = e;
  }
  assert.equal(err.status, 1);
  assert.doesNotMatch(err.stdout, /COORDINATION WARNING: at least one ledger/, "the hook-path banner must not print off-hook");
});

// =====================================================================
// Direct unit coverage of the accounting control's numeric correctness
// (Operations/scripts/lib/coordination-accounting.mjs), where a full script
// round-trip through coordination-report.mjs adds process overhead without
// adding assurance beyond what parseActiveSessions + checkActiveSessionsAccounting
// already prove directly.
// =====================================================================

test("accounting control does NOT false-alarm on the committed synthetic ledger snapshot fixture", () => {
  const content = readFileSync(path.join(FIXTURES_DIR, "work-ledger-snapshot-2026-09-03.md"), "utf8");
  const parsed = parseActiveSessions(content);
  const control = checkActiveSessionsAccounting(content, parsed);
  assert.equal(control.ran, true, "the snapshot has a '## Session notes' landmark; the control must run");
  assert.equal(control.ok, true, `expected balanced, got pipeCount=${control.pipeCount} vs accountedTotal=${control.accountedTotal}`);
  assert.equal(parsed.orphans.length, 0);
  assert.equal(parsed.invalidRows.length, 0);
  assert.equal(parsed.headingTruncations.length, 0);
});

test("accounting control: '## WIP rules', the third landmark set member, is independently load-bearing -- a ledger with NO other landmark still catches an intrusion via it alone", () => {
  // Deliberately no "## Session notes" and no "## Merge queue" anywhere in this file -- if
  // "wip rules" were dropped from LANDMARK_HEADING_TITLES, this fixture would have no landmark
  // left at all and the control would go ran:false instead of catching the intrusion.
  const content = [
    "## Active sessions",
    "",
    H8,
    S8,
    ROW("live-1", "active"),
    ROW("live-2", "active"),
    "",
    "## an intruding same-level heading",
    "",
    ROW("live-3", "active"),
    ROW("live-4", "active"),
    "",
    "## WIP rules",
    "",
    "- Max 3.",
    "",
  ].join("\n");
  const parsed = parseActiveSessions(content);
  const control = checkActiveSessionsAccounting(content, parsed);
  assert.equal(parsed.sessions.length, 2, "the parser itself silently drops live-3 and live-4 -- the accepted gap, reproduced");
  assert.equal(control.ran, true, "'## WIP rules' alone must be sufficient to run the control");
  assert.equal(control.landmarkTitle, "## WIP rules");
  assert.equal(control.ok, false, "CAUGHT: the control's independent count disagrees with the parser's reduced total");
  assert.equal(control.pipeCount, 6);
  assert.equal(control.accountedTotal, 4);
});

test("accounting control START anchor (clause a): matches the parser's own '/^##\\s*Active sessions/i' rule, NOT a strict trim()-equality -- four shapes a strict form silently goes inert (ran:false) on", () => {
  const healthyBody = [H8, S8, ROW("s1", "active"), "", "## Session notes", "", "### s1", "p", ""].join("\n");
  const shapes = [
    ["a parenthetical suffix", "## Active sessions (2 live)"],
    ["a double space", "##  Active sessions"],
    ["mixed case", "## ACTIVE SESSIONS"],
  ];
  for (const [label, heading] of shapes) {
    const content = `${heading}\n\n${healthyBody}`;
    const parsed = parseActiveSessions(content);
    const control = checkActiveSessionsAccounting(content, parsed);
    assert.equal(parsed.sessions.length, 1, `${label}: the parser itself accepts this heading shape`);
    assert.equal(control.ran, true, `${label}: the control must find the SAME start line the parser does, not go inert`);
    assert.equal(control.ok, true, `${label}: expected balanced, got ${control.pipeCount} vs ${control.accountedTotal}`);
  }
});

test("accounting control formula (clause e): NEVER a hardcoded '2 +' -- three shapes where header/separator are BOTH absent still balance correctly", () => {
  const cases = [
    ["heading with no table at all", ["## Active sessions", "", "(no claims yet)", "", "## Session notes", "", "### x", "p", ""].join("\n")],
    [
      "prose before the header (every row becomes an orphan)",
      [
        "## Active sessions",
        "",
        "Claim before work.",
        "",
        H8,
        S8,
        ROW("s1", "active"),
        "",
        "## Session notes",
        "",
        "### x",
        "p",
        "",
      ].join("\n"),
    ],
    [
      "a broken separator line",
      ["## Active sessions", "", H8, "not a separator", ROW("s1", "active"), "", "## Session notes", "", "### x", "p", ""].join("\n"),
    ],
  ];
  for (const [label, content] of cases) {
    const parsed = parseActiveSessions(content);
    const control = checkActiveSessionsAccounting(content, parsed);
    assert.equal(parsed.headerLine, null, `${label}: no table recognized -> headerLine null`);
    assert.equal(parsed.separatorLine, null, `${label}: no table recognized -> separatorLine null`);
    assert.equal(control.ran, true, label);
    assert.equal(control.ok, true, `${label}: expected balanced, got ${control.pipeCount} vs ${control.accountedTotal}`);
    // A hardcoded "2 +" formula would have claimed 2 more than the correct total here, since no
    // header/separator pair was actually found -- demonstrating exactly the false alarm clause
    // (e) rules out.
    const hardcodedTwoPlus = 2 + parsed.sessions.length + parsed.orphans.length + parsed.invalidRows.length;
    assert.notEqual(hardcodedTwoPlus, control.accountedTotal, `${label}: a hardcoded '2 +' would have disagreed with the correct formula`);
  }
});

test("accounting control fence handling (clause h): a fenced example pipe-table sitting in the span's leftover prose is NOT excluded from the count (matches the parser's own un-gated pipe-line detection) -- measured against the actual parser, not assumed", () => {
  const content = [
    "## Active sessions",
    "",
    H8,
    S8,
    ROW("s1", "active"),
    "",
    "Some handoff prose. Example table format:",
    "",
    "```markdown",
    "| A | B |",
    "|---|---|",
    "| 1 | 2 |",
    "```",
    "",
    "## Session notes",
    "",
    "### s1",
    "p",
    "",
  ].join("\n");
  const parsed = parseActiveSessions(content);
  // The parser itself sweeps the fenced table's 3 pipe lines into orphans (fence-gating in
  // coordination-parse.mjs applies ONLY to heading detection, never to "|" line detection --
  // see extractTableAfterHeading's own header comment). The control must agree, or it false-
  // alarms on exactly this harmless, already-correctly-accounted-for case.
  assert.equal(parsed.orphans.length, 3, "the parser reports the fenced table's 3 pipe lines as orphans, not as silently dropped");
  const control = checkActiveSessionsAccounting(content, parsed);
  assert.equal(control.ran, true);
  assert.equal(control.ok, true, `expected balanced (fenced lines counted, matching the parser): got ${control.pipeCount} vs ${control.accountedTotal}`);
});

// Reviewer Minor 5: this test used to read the LIVE, mutable work-ledger.md directly. Per
// fixtures/PROVENANCE.txt, Reviewer round 2 of step 2 already closed a finding for exactly this
// shape (a test bound to fail for reasons unrelated to the code under test, e.g. when a live
// session's row changes shape out from under it) by introducing the committed, checksummed
// snapshot -- reading the live path again here reopened the same finding. Moved to the frozen
// snapshot; the live-ledger fact (also true today, checked by hand as part of this task's own
// report rather than baked into the automated suite) is that its span contains no fence either.
test("neither the committed synthetic ledger snapshot nor a GL-011-template-shaped ledger actually contains a fenced pipe-table inside the Active sessions span (measured, reported per clause h)", () => {
  const content = readFileSync(path.join(FIXTURES_DIR, "work-ledger-snapshot-2026-09-03.md"), "utf8");
  const start = content.indexOf("## Active sessions");
  const end = content.indexOf("## Session notes", start);
  const span = content.slice(start, end);
  assert.doesNotMatch(span, /```/, "the frozen snapshot's Active sessions span contains no code fence");
});

// =====================================================================
// CRITICAL 1 FIX (Reviewer round, 2026-09-03): the seventh loud channel, the stray
// claim-row scan. The span-accounting control above is blind BY CONSTRUCTION when an
// intruding heading's title IS ITSELF a landmark (its own END search and the parser's
// sectionEnd land on the same line and silently agree, wrongly, with each other).
// Reviewer-fuzzed 8000 malformed ledgers: 1120 silent losses, ALL from this one mechanism.
// =====================================================================

test("stray-row scan: an off-by-one claim row appended ONE LINE BELOW '## Session notes' is CAUGHT through the real consumer -- the exact shape the Critical 1 fuzzer found", async () => {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), "cr-strayoff1-vault-"));
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "cr-strayoff1-repo-"));
  const projectDir = path.join(vaultRoot, "Projects", "fixture-proj");
  await fs.mkdir(projectDir, { recursive: true });
  const ledger = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    `repo: ${repoDir}`,
    "updated: 2026-09-03",
    "---",
    "",
    "# Work Ledger",
    "",
    "## Active sessions",
    "",
    H8,
    S8,
    ROW("live-one", "active"),
    "",
    "## Session notes",
    ROW("newclaim", "active"), // <- off-by-one: appended the line immediately below the landmark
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

  // Reproduces the Reviewer's exact measurement before this fix existed: parser sessions =
  // live-one only (newclaim invisible), all SIX original channels clean, span control
  // ran:true/ok:true (BALANCED) -- so before Critical 1's fix, this ledger printed "1 active",
  // no warnings, and exited 0. The stray-row scan is the ONLY thing that catches it.
  const err = runExpectingFailure(repoDir, vaultRoot);
  assert.match(err.stdout, /1 active session\(s\): live-one/, "the parser itself still only sees live-one -- newclaim is genuinely invisible to it");
  assert.doesNotMatch(err.stdout, /ACCOUNTING MISMATCH|ACCOUNTING CONTROL COULD NOT RUN/, "the span control alone is blind here BY CONSTRUCTION -- this is the exact mechanism Critical 1 describes");
  assert.match(
    err.stdout,
    /1 stray claim-shaped row\(s\) found OUTSIDE the recognized Active sessions table \(Projects\/fixture-proj\/work-ledger\.md, lines \d+\) -- a landmark-titled heading may be masking real claim rows, fix the ledger/,
    "the seventh channel catches it, naming the line"
  );
  assert.match(err.stdout, /STALE-CLEAR SUSPENDED/, "the stray scan sets untrustworthy, suspending the stale-clear rule");
});

test("stray-row scan: a landmark-titled heading intruding MID-table is caught by the stray scan too (complementary to, not a duplicate of, the span-control catch)", async () => {
  const { vaultRoot, repoDir } = await makeCustomVault(
    [H8, S8, ROW("live-1", "active"), ROW("live-2", "active"), "", "## Session notes", "", ROW("live-3", "active"), ROW("live-4", "active")],
    { landmarkHeading: null }
  );
  // makeCustomVault appends its own trailing landmark+Merge queue after activeSessionsLines;
  // here the intruding "## Session notes" is INSIDE activeSessionsLines itself (the mid-table
  // shape), so this needs its own hand-built ledger without a second, later landmark confusing
  // the picture.
  const vaultRoot2 = await fs.mkdtemp(path.join(os.tmpdir(), "cr-straymid-vault-"));
  const repoDir2 = await fs.mkdtemp(path.join(os.tmpdir(), "cr-straymid-repo-"));
  const projectDir = path.join(vaultRoot2, "Projects", "fixture-proj");
  await fs.mkdir(projectDir, { recursive: true });
  const ledger = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    `repo: ${repoDir2}`,
    "updated: 2026-09-03",
    "---",
    "",
    "# Work Ledger",
    "",
    "## Active sessions",
    "",
    H8,
    S8,
    ROW("live-1", "active"),
    ROW("live-2", "active"),
    "",
    "## Session notes",
    "",
    ROW("live-3", "active"),
    ROW("live-4", "active"),
    "",
    "### live-1",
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

  const err = runExpectingFailure(repoDir2, vaultRoot2);
  assert.match(err.stdout, /2 active session\(s\): live-1, live-2/, "live-3 and live-4 are genuinely invisible to the parser -- the accepted gap, reproduced");
  assert.doesNotMatch(err.stdout, /ACCOUNTING MISMATCH|ACCOUNTING CONTROL COULD NOT RUN/, "the span control's END and the parser's sectionEnd land on the SAME line here -- blind by construction");
  assert.match(err.stdout, /2 stray claim-shaped row\(s\)/, "the stray scan closes exactly the gap the span control cannot cover");
});

test("stray-row scan: quiet on the real live-ledger shape -- a nested foreign 4-column table with non-closed-set State-position values is excluded TWICE OVER (wrong width AND wrong value)", () => {
  // Reconstructs the exact real shape found in Projects/example-app/work-ledger.md under
  // '### dispatch-app-three-branch-landing' (a 4-column '| Branch | Head | Migration | State |'
  // table whose State-position cells read prose like '**HANDED OFF**, not this session's...').
  // Built as a fixture, not read from the live file (Reviewer Minor 5 / PROVENANCE.txt).
  const content = [
    "## Active sessions",
    "",
    H8,
    S8,
    ROW("dispatch-app-merge-queue-5", "active"),
    "",
    "## Session notes",
    "",
    "### dispatch-app-three-branch-landing",
    "",
    "done (closed). Some prose.",
    "",
    "| Branch | Head | Migration | State |",
    "|---|---|---|---|",
    "| `feat/sample-export` | `aaaaaa6` | 121 + 125 | **HANDED OFF**, not this session's |",
    "| `feat/sample-import` | `aaaaaa7` | 122 | 5 findings fixed, needs RE-REVIEW |",
    "| `fix/sample-access` | `aaaaaa8` | 123 | Reviewed: 3 Important, 5 Minor |",
    "| `fix/acme-widget-math` | in progress | none | Pricing engine |",
    "",
    "## Merge queue",
    "",
  ].join("\n");
  const parsed = parseActiveSessions(content);
  const strays = findStrayClaimRows(content, parsed);
  assert.equal(strays.length, 0, `expected 0 strays (excluded by width AND by value), got ${strays.length}: ${JSON.stringify(strays)}`);
});

test("stray-row scan: quiet on a legitimate narrower example table quoted inside '## Session notes' prose", () => {
  const content = [
    "## Active sessions",
    "",
    H8,
    S8,
    ROW("live-1", "active"),
    "",
    "## Session notes",
    "",
    "### live-1",
    "",
    "example format:",
    "",
    "| A | B | C | D |",
    "|---|---|---|---|",
    "| x | y | active | z |",
    "",
    "## Merge queue",
    "",
  ].join("\n");
  const parsed = parseActiveSessions(content);
  const strays = findStrayClaimRows(content, parsed);
  assert.equal(strays.length, 0, `expected 0 strays, got ${strays.length}: ${JSON.stringify(strays)}`);
});

test("stray-row scan: 0 strays on the committed synthetic ledger snapshot fixture (no false alarm)", () => {
  const content = readFileSync(path.join(FIXTURES_DIR, "work-ledger-snapshot-2026-09-03.md"), "utf8");
  const parsed = parseActiveSessions(content);
  const strays = findStrayClaimRows(content, parsed);
  assert.equal(strays.length, 0, `expected 0 strays on the frozen snapshot, got ${strays.length}: ${JSON.stringify(strays)}`);
});

test("stray-row scan: template shape (healthy) 0 strays; template + non-landmark intrusion still 0 strays (the span control alone covers that shape; consistent, not double-counted)", () => {
  const H7 = "| Session | Branch | Worktree | Write-set | Started | Last update | Status |";
  const S7 = "|---|---|---|---|---|---|---|";
  const R7 = (n) => `| ${n} | b | w | ws | 2026-09-03 | 2026-09-03 | active |`;
  const tmpl = (mid) =>
    [
      "---","project: p","convention: session-coordination v1","updated: 2026-09-03","---","",
      "# Work Ledger","","Claim before work.","","## Active sessions","",H7,S7,
      R7("live-1"), R7("live-2"),
      ...(mid ? [mid] : []),
      R7("live-3"), R7("live-4"), "",
      "## Merge queue","","<!-- AUTO:BEGIN branch-inventory -->","<!-- AUTO:END -->","",
      "### Landing order","","1. (ordered)","","## WIP rules","","- Max 3.","",
    ].join("\n");
  for (const [label, content] of [
    ["healthy", tmpl(null)],
    ["+ non-landmark intrusion", tmpl("\n## Current claims\n")],
  ]) {
    const parsed = parseActiveSessions(content);
    // Template shape has NO State column (pre-step-4 template) -- the stray scan is inert here
    // by design (parsed.headers has no "state" entry), which is the correct, documented
    // division of labor: this shape is the span control's territory, not the stray scan's.
    const strays = findStrayClaimRows(content, parsed);
    assert.equal(strays.length, 0, `template ${label}: expected 0 strays (inert, no State column), got ${strays.length}`);
  }
});

// =====================================================================
// IMPORTANT 1 FIX: CRLF coverage for the landmark search AND the stray-row scan.
// =====================================================================

test("CRLF: the accounting control's landmark search is NOT permanently inert on a CRLF-line-ending ledger (Reviewer Important 1)", () => {
  const content = ["## Active sessions", "", H8, S8, ROW("s1", "active"), "", "## Session notes", "", "### s1", "p", ""].join("\r\n");
  const parsed = parseActiveSessions(content);
  assert.equal(parsed.sessions.length, 1, "the parser itself already handles CRLF correctly");
  const control = checkActiveSessionsAccounting(content, parsed);
  assert.equal(control.ran, true, "must find the landmark on a CRLF file, not go inert");
  assert.equal(control.ok, true, `expected balanced, got ${control.pipeCount} vs ${control.accountedTotal}`);
});

test("CRLF: the stray-row scan is unaffected by CRLF line endings (uses .trim(), which already strips a trailing '\\r')", () => {
  const content = [
    "## Active sessions", "", H8, S8, ROW("live-one", "active"), "",
    "## Session notes", ROW("newclaim", "active"), "", "### live-one", "p", "",
  ].join("\r\n");
  const parsed = parseActiveSessions(content);
  const strays = findStrayClaimRows(content, parsed);
  assert.equal(strays.length, 1, `expected the off-by-one row still caught on CRLF, got ${strays.length}`);
});

// =====================================================================
// MINORS
// =====================================================================

// Minor 1: `ok: pipeCount <= accountedTotal` survives green without this test -- clause A(f)'s
// OVER-account direction (the control counts FEWER '|' lines than the parser claims to have
// accounted for) is reachable but was untested. Constructed directly: a real span (2 pipe lines)
// paired with a `parsed` object whose sessions array is inflated beyond what the span actually
// contains, so accountedTotal (3) exceeds the control's own independent pipeCount (2).
test("accounting control formula (Reviewer Minor 1): a mismatch in the OVER-account direction (accountedTotal > pipeCount) is also caught, not just the under-account direction", () => {
  const content = ["## Active sessions", "", H8, S8, ROW("s1", "active"), "", "## Session notes", "", "### s1", "p", ""].join("\n");
  const realParsed = parseActiveSessions(content);
  assert.equal(realParsed.sessions.length, 1);
  const inflatedParsed = { ...realParsed, sessions: [...realParsed.sessions, { ...realParsed.sessions[0], line: 9999 }] };
  const control = checkActiveSessionsAccounting(content, inflatedParsed);
  assert.equal(control.ran, true);
  assert.equal(control.pipeCount, 3, "real span: header + separator + 1 row = 3 '|' lines");
  assert.equal(control.accountedTotal, 4, "inflated: the same 3 plus one fabricated extra session");
  assert.equal(control.ok, false, "accountedTotal (4) > pipeCount (3) must ALSO be a mismatch, not silently accepted");
});

// Minor 2: removing normalizeHeadingTitle's `.replace(/\s+/g, " ")` survives green without this
// test -- pins a landmark heading with a double space between words.
test("accounting control landmark search (Reviewer Minor 2): a double-spaced landmark heading ('## Session  notes') still matches", () => {
  const content = ["## Active sessions", "", H8, S8, ROW("s1", "active"), "", "## Session  notes", "", "### s1", "p", ""].join("\n");
  const parsed = parseActiveSessions(content);
  const control = checkActiveSessionsAccounting(content, parsed);
  assert.equal(control.ran, true, "a double-spaced landmark heading must still be recognized");
  assert.equal(control.landmarkTitle, "## Session  notes");
  assert.equal(control.ok, true);
});

// Minor 3: removing the fence gate (`if (inFence[i]) continue;`) on the landmark search survives
// green without this test -- pins that a heading-shaped line quoted inside a genuinely CLOSED
// fence must NOT be treated as the landmark; the search must continue past it to the real one.
test("accounting control landmark search (Reviewer Minor 3): a landmark heading quoted inside a closed fence is skipped, the search continues to the real one", () => {
  const content = [
    "## Active sessions", "", H8, S8, ROW("s1", "active"), "",
    "```markdown", "## Session notes", "```", "",
    "## Merge queue", "",
  ].join("\n");
  const parsed = parseActiveSessions(content);
  const control = checkActiveSessionsAccounting(content, parsed);
  assert.equal(control.ran, true);
  assert.equal(control.landmarkTitle, "## Merge queue", "the fenced '## Session notes' must be skipped; the real landmark is '## Merge queue'");
  assert.equal(control.ok, true);
});

// Reviewer re-gate, 2026-09-03: two anti-loosening guards inside findStrayClaimRows were
// UNTESTED -- the exact-width check (S9: "!==" loosened to "<", admits every WIDER unaccounted
// table) and the State-word check (S11: deleted entirely, admits every EXACT-WIDTH unaccounted
// pipe line). Both survived green because on every real shape measured so far (the live ledger,
// the frozen snapshot, the narrower nested notes table), the WIDTH guard alone already rejects
// every candidate before the STATE guard is ever reached -- so a test suite built only from real
// shapes can prove the width guard works without ever exercising the state guard at all. This is
// exactly the documented failure class ("a rule loosened to stop dropping real rows starts
// admitting fake ones, with the whole suite green") reproduced one layer up, in test coverage
// rather than in the guard itself.
//
// The fixture: a SAME-WIDTH (matches H8's 8 columns exactly) unaccounted row, with a value at
// the State position that does NOT normalize to the closed set. Correct code excludes it (0
// strays); S11 (state check deleted) accepts it purely on width (1 stray); S9 (width loosened to
// "<") is measured directly below rather than assumed to behave identically for this same-width
// case -- "!==" and "<" agree on every EQUAL-width input (neither continues), so this fixture is
// expected to isolate S11 cleanly. Whether it also happens to catch S9 is measured, not assumed;
// S9's behavioral difference from "!==" is only observable on a WIDER-than-header row, so a
// second, explicit wider-table variant is included alongside it to close that gap directly
// rather than rely on an unverified claim that one fixture covers both mutations by coincidence.
test("stray-row scan anti-loosening guards: a SAME-WIDTH unaccounted row with a non-State value at the State position is excluded (pins the State-word guard, S11)", () => {
  const content = [
    "## Active sessions",
    "",
    H8,
    S8,
    ROW("live-one", "active"),
    "",
    "## Session notes",
    "| unaccounted-same-width | id-x | pending | b | w | ws | 2026-09-03 | 2026-09-03 |",
    "",
    "### live-one",
    "",
    "prose",
    "",
    "## Merge queue",
    "",
  ].join("\n");
  const parsed = parseActiveSessions(content);
  const strays = findStrayClaimRows(content, parsed);
  assert.equal(
    strays.length,
    0,
    `expected 0 strays (same width, but State-position value "pending" is not in the closed set), got ${strays.length}: ${JSON.stringify(strays)}`
  );
});

test("stray-row scan anti-loosening guards: a WIDER-than-header unaccounted row (one extra cell) is excluded regardless of its State-position value (pins the exact-width guard, S9)", () => {
  const content = [
    "## Active sessions",
    "",
    H8,
    S8,
    ROW("live-one", "active"),
    "",
    "## Session notes",
    // 9 cells against H8's 8 columns -- one wider than the header, State-position value ("active")
    // WOULD normalize if the width guard were loosened to admit it.
    "| unaccounted-wider | id-x | active | b | w | ws | 2026-09-03 | 2026-09-03 | extra-cell |",
    "",
    "### live-one",
    "",
    "prose",
    "",
    "## Merge queue",
    "",
  ].join("\n");
  const parsed = parseActiveSessions(content);
  const strays = findStrayClaimRows(content, parsed);
  assert.equal(
    strays.length,
    0,
    `expected 0 strays (one column wider than the header, must be excluded regardless of its State-position value), got ${strays.length}: ${JSON.stringify(strays)}`
  );
});
