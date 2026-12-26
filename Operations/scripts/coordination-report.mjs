#!/usr/bin/env node
// Session-start coordination summary (GL-011): for each LEDGER participant (has a
// work-ledger.md), print active sessions, merge queue size, open questions, stale claims,
// and write-set overlap warnings. Prints nothing for ledger participants when no project
// matches the cwd.
//
// GL-011 unbundled into two independent adoption levels. A MEMORY
// participant (has questions.md or decisions.md, ledger or not) is a separate, smaller
// tier: it has no active-session or merge-queue concept, so it never gets those lines. If
// any memory-only project (no work-ledger.md) has open questions, one extra summary line
// names those slugs and counts, vault-wide, so the questions never silently drop out of the
// count Dispatch relies on. This memory-only line is NOT gated on cwd matching, since these
// files carry no repo: pointer to match against.
// Usage: node coordination-report.mjs [--cwd <path>] [--writeset a,b,c] [--session-start-hook] [vaultRoot]
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import {
  frontmatterBlock,
  fmScalar,
  expandHome,
  parseActiveSessions,
  parseLandingOrder,
  parseQuestionsOpen,
  hoursSince,
  findOverlaps,
} from "./lib/coordination-parse.mjs";
import {
  checkActiveSessionsAccounting,
  findStrayClaimRows,
  describeActiveSessionsWarnings,
  staleClearSuspensionNotice,
  overlapLowerBoundNotice,
} from "./lib/coordination-accounting.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const out = { cwd: process.cwd(), writeset: [], vaultRoot: null, sessionStartHook: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--cwd") {
      out.cwd = argv[++i];
    } else if (a === "--writeset") {
      out.writeset = (argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    } else if (a === "--session-start-hook") {
      out.sessionStartHook = true;
    } else if (!out.vaultRoot) {
      out.vaultRoot = a;
    }
  }
  return out;
}

// --- SessionStart hook exit-code design ---
//
// MEASURED 2026-09-03, not assumed. .claude/settings.json's SessionStart hook chains several
// commands with ";", ending in this script, so THIS script's exit code becomes the hook's exit
// code. Whether a non-zero exit from a SessionStart hook command suppresses that command's
// stdout from being added to session context was measured two ways:
//
// 1. Documentation (code.claude.com/docs/en/hooks): "For most events, Claude Code writes stdout
//    to the debug log and doesn't show it in the transcript. The exceptions are
//    UserPromptSubmit, UserPromptExpansion, SessionStart, and PostModelSwitch, where Claude Code
//    adds plain-text stdout as context" -- stated under "Exit code 0" specifically. Under "Other
//    exit codes": "With stdout that Claude Code treats as plain text ... it's a non-blocking
//    error for most hook events: the action proceeds, and the transcript shows a
//    '<hook name> hook error' notice followed by the first line of stderr" -- i.e. the plain-text
//    stdout itself is NOT what reaches the transcript on a non-zero, non-2 exit; only a
//    truncated stderr-derived notice does.
// 2. Empirical: a throwaway SessionStart hook in a scratch dir that echoed a marker string then
//    exited, run via two nested `claude -p` calls asking the resulting session whether the
//    marker was visible in its own context. Exit 0 -> "MARKER_FOUND" (marker was injected as
//    context). Exit 1 -> "MARKER_NOT_FOUND" (marker was NOT injected). Both consistent with (1).
//
// CONSEQUENCE: an unconditional non-zero exit here would make this script's entire warning block
// go SILENT from Claude Code's context exactly when it fires -- the one channel (the SessionStart
// hook chain) this design exists to protect, inverted. So: exit 0, with a louder banner, when
// this run is actually part of a SessionStart hook invocation; take the non-zero exit (plus the
// same warning block, printed to stdout AND stderr either way) on every other invocation (a
// session running this directly, a test, cron, etc).
//
// "Actually part of a SessionStart hook invocation" is detected two ways, either sufficient:
//   (a) an explicit `--session-start-hook` flag: a declaration of calling context a caller has to
//       construct on purpose, not a switch a session could flip by accident to silence a warning
//       it doesn't like. Reviewer round: now ALSO passed by the real .claude/settings.json
//       SessionStart hook command (authorized one-token edit, 2026-09-03), so this is the
//       documented, primary signal, not dead code.
//   (b) CLAUDE_ENV_FILE being NON-EMPTY. Reviewer round, corrected from an earlier, narrower
//       version of this check that matched only when the value CONTAINED the substring
//       "sessionstart-hook" (measured true for a SessionStart hook's own process tree, measured
//       empty for a direct Bash-tool invocation). Widened because that substring is an
//       undocumented internal naming convention with no stability guarantee -- the changelog
//       shows CLAUDE_ENV_FILE taking a different form in a different context (v2.1.108: "e.g.
//       ~/.zprofile"), and only the variable's PRESENCE is documented at all (the plugin-dev
//       hook-development skill). The two failure directions here are asymmetric, which is why the
//       check is deliberately biased toward the loose (non-empty) test rather than the strict
//       (substring) one: a FALSE POSITIVE (some other, non-hook context also sets a non-empty
//       CLAUDE_ENV_FILE) costs an exit-0-plus-banner instead of exit-1-plus-warning -- the warning
//       still prints either way, just with a different exit code, harmless. A FALSE NEGATIVE
//       (this run IS a SessionStart hook but the check misses it) costs a non-zero exit INSIDE the
//       hook, which is a SILENT warning with zero recovery -- see the exit-code measurement above.
//       Tilting toward false positives is the only choice consistent with that asymmetry.
// This needs no change to .claude/settings.json to work at all for (b) -- the real hook chain
// already runs this script as the last command in that process tree, so it inherits the var
// automatically. (a) is the documented, stable path now that settings.json passes it explicitly.
function isSessionStartHookInvocation(explicitFlag) {
  if (explicitFlag) return true;
  return (process.env.CLAUDE_ENV_FILE || "").length > 0;
}

// --- Main ---

const opts = parseArgs(process.argv.slice(2));
const vaultRoot = opts.vaultRoot || path.resolve(here, "..", "..");
const projectsRoot = path.join(vaultRoot, "Projects");
const cwd = path.resolve(opts.cwd);
const vaultRootResolved = path.resolve(vaultRoot);
const inHook = isSessionStartHookInvocation(opts.sessionStartHook);

let projectDirs = [];
try {
  projectDirs = (await fs.readdir(projectsRoot, { withFileTypes: true }))
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
} catch {
  process.exit(0);
}

const ledgers = [];
for (const slug of projectDirs) {
  let content;
  try {
    content = await fs.readFile(path.join(projectsRoot, slug, "work-ledger.md"), "utf8");
  } catch {
    continue;
  }
  const fm = frontmatterBlock(content);
  const repoRaw = fmScalar(fm, "repo");
  const parsed = parseActiveSessions(content);
  ledgers.push({
    slug,
    repo: repoRaw,
    fileLabel: `Projects/${slug}/work-ledger.md`,
    parsed,
    landingOrder: parseLandingOrder(content),
    control: checkActiveSessionsAccounting(content, parsed),
    // Critical 1 fix: the seventh loud channel, complementary to `control` -- catches the one
    // shape the span control is blind to by construction (an intruding heading whose title is
    // itself a landmark). See coordination-accounting.mjs's own header comment.
    strayRows: findStrayClaimRows(content, parsed),
  });
}

// MEMORY participants (questions.md or decisions.md present) that are
// NOT also ledger participants. Ledger participants keep their existing questions.md read
// inside the main loop below, untouched; this pass only covers the projects that would
// otherwise be invisible because they have no work-ledger.md.
const ledgerSlugs = new Set(ledgers.map((l) => l.slug));
const memoryOnly = [];
for (const slug of projectDirs) {
  if (ledgerSlugs.has(slug)) continue;
  const qPath = path.join(projectsRoot, slug, "questions.md");
  const dPath = path.join(projectsRoot, slug, "decisions.md");
  let hasQuestions = false;
  let hasDecisions = false;
  try {
    await fs.access(qPath);
    hasQuestions = true;
  } catch {
    hasQuestions = false;
  }
  try {
    await fs.access(dPath);
    hasDecisions = true;
  } catch {
    hasDecisions = false;
  }
  if (!hasQuestions && !hasDecisions) continue;
  let questionsOpen = [];
  if (hasQuestions) {
    try {
      questionsOpen = parseQuestionsOpen(await fs.readFile(qPath, "utf8"));
    } catch {
      questionsOpen = [];
    }
  }
  memoryOnly.push({ slug, questionsOpen });
}

// The shared .git dir for a worktree (identical across every worktree of the same
// repository, unlike --git-dir which is private per worktree). null when dir is not
// inside a git working tree at all; failures are swallowed on purpose (a plain, non-git
// cwd is a normal "no match" case, not an error). Cached per directory string so a run
// with many ledgers only shells out once per distinct repo/cwd pair.
const commonDirCache = new Map();
function gitCommonDir(dir) {
  if (commonDirCache.has(dir)) return commonDirCache.get(dir);
  let result = null;
  try {
    result = execFileSync("git", ["-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    result = null;
  }
  commonDirCache.set(dir, result);
  return result;
}

function insideRepo(repo) {
  if (!repo) return false;
  const r = path.resolve(expandHome(repo));
  // Fast path: literal path-prefix match (cheap, no shell-out, covers the common case
  // where cwd is the ledger's own repo: path).
  if (cwd === r || cwd.startsWith(r + path.sep)) return true;
  // Fallback: cwd is a *different* worktree of the same repository as repo: (this is the
  // normal case for app sessions, which almost always start inside one of the project's
  // ~18 sibling worktrees, not the literal repo: path). Same git-common-dir means same
  // repository regardless of which worktree checkout cwd happens to be in.
  const cwdCommon = gitCommonDir(cwd);
  if (!cwdCommon) return false;
  const repoCommon = gitCommonDir(r);
  if (!repoCommon) return false;
  return cwdCommon === repoCommon;
}

const matched = cwd === vaultRootResolved ? ledgers : ledgers.filter((l) => insideRepo(l.repo));

// Prints a line to BOTH stdout and stderr (step-3 contract: the warning block goes to both,
// regardless of which exit-code branch this run takes). Reviewer round, correcting an earlier
// version of this comment that called stderr "a belt" for the non-zero-exit-inside-a-hook case --
// MEASURED, there is no such belt: on a non-zero exit from a SessionStart hook, NEITHER stdout
// NOR stderr reaches session context (see the exit-code design comment above; the transcript gets
// only a generic truncated "<hook name> hook error" notice, not either stream verbatim). Writing
// to both streams here is still worth doing -- it helps a caller that captures only one of them
// directly (a test, a human running this by hand, a different automation) -- but it is NOT a
// mitigation for the hook-context silencing problem. That problem is solved entirely by the
// exit-code branch below (exit 0 inside a hook), not by which stream this function writes to.
function printBoth(line) {
  console.log(line);
  console.error(line);
}

let anyUntrustworthy = false;
const now = new Date();
for (const l of matched) {
  const parsed = l.parsed;
  const sessions = parsed.sessions; // ALWAYS printed below, unconditionally -- step-3 contract:
  // refuse the ACTION (stale-clear, trusting an overlap check), never the ANSWER (the parsed
  // session list itself, which is correct in the false-alarm case and is the overlap check's
  // input).
  const active = sessions.filter((s) => s.state === "active");
  const unlanded = l.landingOrder.filter((item) => !item.landed).length;

  let questionsOpen = [];
  try {
    const qContent = await fs.readFile(path.join(projectsRoot, l.slug, "questions.md"), "utf8");
    questionsOpen = parseQuestionsOpen(qContent);
  } catch {
    questionsOpen = [];
  }

  console.log(`[coordination ${l.slug}] ${active.length} active session(s): ${active.map((s) => s.session).join(", ")}`);
  console.log(`merge queue: ${unlanded} unlanded`);
  console.log(`open questions for the owner: ${questionsOpen.length}`);

  // Six loud channels + the accounting control, wired here. Before
  // this, none of them was read by any consumer, so every "fail loud, never
  // silent" claim in coordination-parse.mjs was a claim about a return value nobody read. Plus
  // the seventh channel (stray claim rows, Critical 1 fix) added in the Reviewer's fix round.
  const { untrustworthy, lines: warningLines } = describeActiveSessionsWarnings(l.fileLabel, parsed, l.control, l.strayRows);
  for (const line of warningLines) printBoth(line);

  if (untrustworthy) {
    anyUntrustworthy = true;
    // SUSPENDED, not printed-with-a-caveat: leaving the stale-clear line printed right next to
    // an untrustworthy-parse warning is itself the harm (a session under pressure reads the
    // actionable line, not the prose above it). The 24h rule reads a ROW, not a count; an
    // untrustworthy parse means a row could be missing entirely.
    printBoth(staleClearSuspensionNotice(l.fileLabel));
  } else {
    const stale = active.filter((s) => {
      const h = hoursSince(s.lastUpdate, now);
      return h !== null && h > 24;
    });
    if (stale.length > 0) {
      console.log(`STALE claims: ${stale.map((s) => s.session).join(", ")}`);
    }
  }

  if (opts.writeset.length > 0) {
    const hits = findOverlaps(opts.writeset, active);
    for (const hit of hits) {
      console.log(`OVERLAP WARNING: ${hit.file} claimed by ${hit.claimedBy}`);
    }
  }
  if (untrustworthy) {
    // Lower-bound disclaimer regardless of whether --writeset was passed THIS run: any future
    // overlap check against this ledger inherits the same blind spot (findOverlaps only sees
    // rows that made it into `sessions`).
    printBoth(overlapLowerBoundNotice(l.fileLabel));
  }
}

// Memory-only projects have no active-sessions or merge-queue line (they
// have neither), so this is the ONE line they can ever contribute, and only when nonzero --
// printing "0" for every memory-only project would drown the banner this unbundling exists to
// keep readable. Placed before the exit-code block below so it always prints regardless of
// which exit branch that block takes.
const memoryOnlyWithQuestions = memoryOnly.filter((m) => m.questionsOpen.length > 0);
if (memoryOnlyWithQuestions.length > 0) {
  const parts = memoryOnlyWithQuestions.map((m) => `${m.slug} ${m.questionsOpen.length}`).join(", ");
  console.log(`open questions (no ledger): ${parts}`);
}

// Non-skippable (step-3 contract): a non-zero exit whenever ANY matched ledger's Active sessions
// parse was untrustworthy this run, UNLESS this run is a SessionStart hook (see the exit-code
// design comment above) -- there, exit 0 with the louder banner already printed above, since a
// non-zero exit would silence the very warning that just printed.
if (anyUntrustworthy) {
  if (inHook) {
    const banner = "!".repeat(72);
    printBoth(banner);
    printBoth("COORDINATION WARNING: at least one ledger's Active sessions parse is UNTRUSTWORTHY this session-start.");
    printBoth("See the warnings printed above. Exiting 0 here on purpose (SessionStart hook context, see code comment");
    printBoth("in coordination-report.mjs) so this banner actually reaches session context instead of being silenced.");
    printBoth(banner);
    process.exit(0);
  }
  process.exit(1);
}
