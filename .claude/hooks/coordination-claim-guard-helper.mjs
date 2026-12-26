#!/usr/bin/env node
// Node-side helper for coordination-claim-guard.py (GL-011 PreToolUse claim gate).
//
// Why this file exists rather than reimplementing markdown-table parsing in Python:
// Operations/scripts/lib/coordination-parse.mjs is the EXISTING strict GL-011 ledger
// parser, with 180 tests standing behind it (frontmatter reading, Active-sessions table
// extraction, State normalization, emphasis-markup stripping, closed-set matching, etc).
// Reimplementing any of that in Python would be a second, drifting copy of logic that
// already has a maintained owner. This script imports the real module and asks it the
// two narrow questions the Python hook needs answered, nothing more:
//   1. which Projects/*/work-ledger.md files declare a `repo:` (i.e. are "participating"
//      for a code-write gate at all -- a project ledger with no `repo:` is out of scope
//      for a file/Bash write gate by construction, same convention parseLedger already
//      uses via expandHome(fmScalar(fm, "repo"))), and what repo path each expands to.
//   2. for each such ledger, whether it has a genuine "Session id" column at all (a
//      pre-migration ledger might not -- see coordination-parse.mjs's own header comment
//      on the isActiveStatus/State-column transition window), and the {sessionId, state}
//      of every row the strict parser recognized as a session (never invented, never a
//      row the parser itself reports as an orphan/invalidRow/invalidState -- those are
//      GL-011's own "loud, not silent" channels, and folding them into "yes this session
//      has claimed" would be exactly the wrong direction to be loud about here).
//
// Deliberately does ALL project-selection (git worktree matching, path prefixing) on the
// Python side; this script never has to know what "the write target" was, only what the
// ledgers themselves say. That keeps this file a pure, stateless "describe every ledger"
// dump, testable on its own with zero mocking of the calling hook.
//
// Output: a single JSON line to stdout, always an array, one entry per Projects/<slug>/
// work-ledger.md that (a) exists, (b) is readable, (c) has a non-empty `repo:` frontmatter
// scalar. Shape per entry:
//   { ledgerPath, repo, hasSessionIdColumn, sessions: [{ sessionId, state }, ...] }
// `repo` is already ~-expanded (expandHome), matching every other GL-011 consumer.
// `sessions[].state` is one of "active" | "done" | "blocked" | null, exactly as
// parseActiveSessions normalizes it (see that module for the full normalization rules:
// closed-set exact match after stripping emphasis markup and at most one trailing
// punctuation character; null covers both "explicitly invalid" and "no State column at
// all, legacy Status didn't read active either" -- this script does not need to tell
// those apart, since either way it is not an active claim).
//
// A ledger that cannot be read or parsed at all (ENOENT, EISDIR, permission error, or any
// other thrown error) is silently OMITTED from the array rather than aborting the whole
// scan or emitting a partial/guessed entry for it -- this is what gives the Python hook's
// "malformed ledger fails open" behaviour for free: a ledger missing from this output
// reads to the caller exactly like "not participating", which is the fail-open direction
// GL-011 tooling has always chosen when a signal cannot be trusted (see this module's own
// header comment on suspending the stale-clear rule and treating overlap output as a
// lower bound whenever any of its seven loud channels fires). This script does not
// forward those seven channels individually; the Python hook's job is coarse claim
// gating, not GL-011 structural linting -- that linting already exists and runs loudly
// elsewhere (coordination-report.mjs, aios-health.mjs).
//
// Usage: node coordination-claim-guard-helper.mjs <vault-projects-dir>
// Exit 0 with `[]` on stdout when the Projects dir itself cannot be read (never throws
// for that either -- same "absence reads as not-participating" contract).
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  frontmatterBlock,
  fmScalar,
  expandHome,
  parseActiveSessions,
} from "../../Operations/scripts/lib/coordination-parse.mjs";

// Mirrors parseActiveSessions's own internal normalizeHeaderName (EMPHASIS_RE stripped
// from each end, lowercased, trimmed) so "hasSessionIdColumn" agrees with how the module
// itself would resolve the "session id" column index -- this is the one piece of header
// logic duplicated rather than imported, because normalizeHeaderName is a private closure
// inside parseActiveSessions, not an export. Kept to the exact same one-line shape as the
// module's own EMPHASIS_RE (`/^[*_\`]+|[*_\`]+$/g`) so it cannot silently drift out of
// sync with what the module actually does internally.
const EMPHASIS_RE = /^[*_`]+|[*_`]+$/g;
function normalizeHeaderName(h) {
  return String(h ?? "").trim().toLowerCase().replace(EMPHASIS_RE, "");
}

async function main() {
  const projectsDir = process.argv[2];
  const out = [];

  let entries;
  try {
    entries = await fs.readdir(projectsDir, { withFileTypes: true });
  } catch {
    process.stdout.write(JSON.stringify(out) + "\n");
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const ledgerPath = path.join(projectsDir, entry.name, "work-ledger.md");
    try {
      const content = await fs.readFile(ledgerPath, "utf8");
      const fm = frontmatterBlock(content);
      const repoRaw = fmScalar(fm, "repo");
      if (!repoRaw) continue; // no repo: declared -> out of scope for a code-write gate
      const repo = expandHome(repoRaw);

      const { headers, sessions } = parseActiveSessions(content);
      const hasSessionIdColumn = headers.some(
        (h) => normalizeHeaderName(h) === "session id"
      );

      out.push({
        ledgerPath,
        repo,
        hasSessionIdColumn,
        sessions: sessions.map((s) => ({ sessionId: s.sessionId, state: s.state })),
      });
    } catch {
      continue; // unreadable/unparseable ledger -> omitted, reads as not-participating
    }
  }

  process.stdout.write(JSON.stringify(out) + "\n");
}

main();
