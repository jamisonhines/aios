// Shared parsers for the GL-011 session-coordination files (work-ledger.md,
// questions.md). Node builtins only, and no top-level node:* imports: this
// module is also bundled into the aios-dashboard Obsidian plugin (imported
// by model.mjs), and the repo convention there is no top-level Node builtin
// imports in bundled code (see main.ts's lazy require("child_process")).
// Consumed by branch-inventory.mjs, coordination-report.mjs, aios-health.mjs's
// Coordination drift section, and (via model.mjs) the aios-dashboard plugin.
// Frontmatter parsing mirrors lib/vault.mjs (line-based, not a full YAML parser).
//
// STRICT REWRITE. This module supersedes the version that
// carried MAX_MISSING/isOurHeader overlap scoring, buildColumnMap and its
// positional fallback, options.legacyHeaderNames, the expectingHeader gate,
// foreign-table detection with bounded foreign-body consumption, and defensive
// branches for a stray separator line and a header-without-separator line. All
// of that existed to make a heuristic parser tolerate a table interrupted by
// prose and nested foreign tables (two Reviewer
// BLOCKs). The decision, 2026-09-03: fix the format, not the parser. The target format makes the
// Active sessions table ONE contiguous block under its heading, nothing else
// ever placed there, so none of that machinery has anything left to defend
// against. It is deleted, not preserved "just in case".
//
// The one new safety property this rewrite adds: FAIL LOUD, NEVER SILENT. Once
// the contiguous "|" run under a table's header ends, extractTableAfterHeading
// keeps scanning to the next heading (or EOF) and reports every further "|"
// line it finds as an orphan -- {line, text} -- instead of parsing it or
// dropping it. A well-formed ledger never produces one. A malformed edit
// produces a loud, locatable warning instead of a silently wrong report. This
// is what closes both open Criticals from the second Reviewer round by
// construction rather than by another defended-against heuristic: a nested
// foreign table (or anything else) placed after the contiguous block can never
// be adopted as "our" header (there is no header-adoption logic left at all).
//
// ROUND 2 (independent Reviewer BLOCK, 2 Critical + 5 Important). The
// accounting invariant this module is actually held to, stated once so every
// branch below can be checked against it directly: every "|" line inside the
// Active sessions section is EITHER a parsed session row, a reported invalid
// row (wrong cell count), or a reported orphan. There is no fourth outcome --
// nothing is ever silently dropped, and nothing ever silently becomes null
// with no trace of why. Three things changed to make that true instead of
// aspirational:
//
// 1. (Critical 1) When the header+separator pair cannot be located
//    immediately under the heading -- prose glued in the way, or a broken
//    separator -- extractTableAfterHeading no longer returns null and drops
//    the whole span. It scans the ENTIRE heading-to-next-heading span for
//    "|" lines and reports every one of them as an orphan. Only when that
//    span holds zero "|" lines at all does it still return null (nothing was
//    lost, so nothing needs reporting -- this is the one case null still
//    means "empty", not "swallowed").
// 2. (Important 1) The old claim that a table glued on with no blank line
//    "can never silently swallow a real row" was true for the space AFTER a
//    break, never for a foreign table glued directly onto an open block
//    (no header-adoption is required for THIS harm -- a same-width foreign
//    DATA row can land its own unrelated column on our State position by
//    sheer positional coincidence and read as a phantom active session,
//    Reviewer's measured repro). Fixed structurally, not heuristically: a
//    separator-like line encountered while still accumulating rows
//    (i.e. glued onto an already-open block, not immediately under the
//    header where it is required) is the one unambiguous signal left once
//    header-recognition is gone, and it ends the block on the spot.
//    Everything from that line onward -- including the separator line
//    itself -- flows into the same orphan report used after any other break.
// 3. (Important 2 / C2) rows and orphans now carry their own 1-based source
//    line (`rowLines`/`rowText` alongside `rows`, already true of orphans),
//    so a caller-side accounting check (or a mutation proof) can verify every
//    "|" line is accounted for by line number, not by guessing from cell
//    content.

export const AUTO_BEGIN = "<!-- AUTO:BEGIN branch-inventory -->";
export const AUTO_END = "<!-- AUTO:END -->";

// --- Frontmatter ---

export function frontmatterBlock(content) {
  const m = content.match(/^---\n([\s\S]*?)\n---/);
  return m ? m[1] : "";
}

export function fmScalar(fmText, key) {
  const re = new RegExp("^" + key + ":\\s*(.*)$", "m");
  const m = fmText.match(re);
  if (!m) return null;
  const v = m[1].trim().replace(/^["']|["']$/g, "");
  if (v === "" || v === "null") return null;
  return v;
}

// os.homedir() ultimately reads $HOME on POSIX; every consumer of this
// module (the vault's own Node scripts, and this developer's machine) runs
// with HOME set, so process.env.HOME is equivalent here without pulling in
// node:os. path.join(home, rest) has no normalization work to do for the
// "~/" case (rest never starts with "/"), so string concatenation replaces
// it too (macOS/POSIX only; this codebase never runs this path on Windows).
function homeDir() {
  return process.env.HOME || "";
}

export function expandHome(p) {
  if (!p) return p;
  const t = p.trim();
  if (t === "~") return homeDir();
  if (t.startsWith("~/")) return homeDir() + "/" + t.slice(2);
  return t;
}

// --- AUTO:BEGIN/AUTO:END splice block ---

// Returns {beginIdx, endIdx, bodyStart, body} for the branch-inventory AUTO block, or
// null when the markers are absent or out of order.
export function findAutoBlock(content) {
  const beginIdx = content.indexOf(AUTO_BEGIN);
  if (beginIdx === -1) return null;
  const endIdx = content.indexOf(AUTO_END, beginIdx + AUTO_BEGIN.length);
  if (endIdx === -1) return null;
  const bodyStart = beginIdx + AUTO_BEGIN.length;
  return { beginIdx, endIdx, bodyStart, body: content.slice(bodyStart, endIdx) };
}

// Replaces only the text between the markers, leaving everything else byte-identical.
// Returns null when the markers are missing (caller decides how to report that).
export function spliceAutoBlock(content, newBody) {
  const block = findAutoBlock(content);
  if (!block) return null;
  const before = content.slice(0, block.bodyStart);
  const after = content.slice(block.endIdx);
  return `${before}\n${newBody}\n${after}`;
}

// The "Generated <ISO> by branch-inventory.mjs." stamp inside an AUTO block body.
// null when the body was never machine-generated (e.g. still hand-seeded).
export function parseGeneratedStamp(autoBody) {
  const m = autoBody.match(/^Generated\s+(\S+)\s+by branch-inventory\.mjs/m);
  if (!m) return null;
  const d = new Date(m[1]);
  return Number.isNaN(d.getTime()) ? null : d;
}

// --- Markdown table parsing (split on `|` cells) ---

function splitRow(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
}

function isSeparatorLike(trimmed) {
  return /^\|?[\s:|-]+\|?$/.test(trimmed);
}

function isPipeLine(line) {
  return line.trim().startsWith("|");
}

// A "|" line's raw text for an orphan/invalid-row report, with a trailing "\r"
// stripped. content.split("\n") on CRLF input leaves "\r" attached to the END
// of the line it terminates; splitRow already tolerates this silently
// (.trim() eats it before cells are split), but a reported raw `text` is
// shown to a human as evidence of what is wrong, so it must not carry an
// invisible control character (Reviewer round 2, Minor).
function reportText(line) {
  return line.replace(/\r$/, "");
}

// --- Round 3: fenced code blocks are not headings ---
//
// A markdown fenced code block (``` or ~~~, three or more) can legitimately
// quote a "## " line as example text -- the task file for this very rewrite
// does exactly that, showing the target ledger format inside a ```markdown
// fence. Without fence-awareness, every heading-regex test below would treat
// a quoted line like that as a real heading and truncate a section at the
// wrong point: the same silent-loss shape as the rest of this Critical, just
// a different way to produce a false heading match (Reviewer round 3, logged
// as "the same defect"). computeFencedLines marks each line TRUE when it
// sits inside an open fence; a fence delimiter line itself is never marked
// true (its own content starts with backticks/tildes, not "#", so it would
// never match a heading regex regardless). Every heading-regex test in this
// module is gated on `!inFence[i]`. Deliberately scoped to HEADING detection
// only, not to "|" line detection inside a fence: leaving a fenced example
// table's own pipe lines eligible to be read as orphans is the SAFE
// direction for this module's whole philosophy (an extra, spurious orphan is
// a nuisance a human can dismiss; a silently vanished heading match is the
// Critical this fix exists to close), so that half is left alone rather than
// grown into a second, unrequested change.
function computeFencedLines(lines) {
  const inFence = new Array(lines.length).fill(false);
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (/^(`{3,}|~{3,})/.test(t)) {
      fenced = !fenced;
      continue;
    }
    inFence[i] = fenced;
  }
  return inFence;
}

// The number of leading "#" characters on a heading line ("##" -> 2), or
// null when the line does not match "^#+\s" at all.
function headingLevel(line) {
  const m = line.match(/^(#+)\s/);
  return m ? m[1].length : null;
}

// Generic: find `headingRegex` and read the table immediately under it (its
// header line, its separator line, then the run of "|" lines that follows) --
// no thresholds, no header-recognition, no reshape tolerance. Returns null
// only when the heading itself is absent, OR when the heading is found but
// nothing at all -- no header, no separator, no row, no orphan, no
// heading-truncation event -- was ever found under it (genuinely nothing to
// report; see the accounting invariant in this module's header comment).
// Every other outcome, including a malformed one, returns an object; nothing
// is ever silently swallowed back into null.
//
// Three structural rules close the things Round 2 and Round 3 found could
// still make a "|" line (or a whole trapped table) disappear:
//
// 1. If a valid header+separator pair is NOT found immediately under the
//    heading (only blank lines may separate them) -- prose in the way, a
//    missing/broken separator, or nothing at all before the next heading --
//    this does not return null and drop the span. It scans the WHOLE span
//    for "|" lines and reports every one as an orphan. `headers`/`rows` are
//    empty in this case: nothing was recognized as a table, so nothing was
//    recognized as a row either -- but the raw material is not lost.
// 2. Once a valid header+separator IS found, contiguous "|" lines are read as
//    rows -- EXCEPT a separator-like "|" line encountered here (i.e. NOT
//    immediately under the header, where a separator is required, but glued
//    onto an already-open block). That line ends the block on the spot,
//    exactly like a blank-line break, and it (plus everything after it, up
//    to the next heading) flows into the SAME orphan scan used after any
//    other break. This is the one unambiguous signal left, with no
//    header-recognition to lean on, that distinguishes "still our table" from
//    "something else glued on".
// 3. (Round 3, Critical 1) `sectionEnd` below is still, deliberately, the
//    first heading of ANY level after the section heading -- Coder's
//    resolution of the Reviewer's escalated section-boundary question was
//    "do not change what ends the recognized block, make the truncation
//    loud", not "change the boundary rule". What was missing is a second
//    pass PAST that boundary: a heading is only a genuine end of the
//    ENCLOSING section when (a) its own level is <= the section's level (a
//    deeper heading, e.g. a "###" under our "##", is a sub-heading WITHIN
//    the section in standard outline semantics, never a boundary of it) AND
//    (b) it is not glued directly onto a "|" line immediately above it (a
//    same-level heading interrupting an in-progress, still-flowing run of
//    table rows is a malformed edit, not a legitimate sibling section -- a
//    genuine sibling, e.g. "## Session notes" after a real blank-line-closed
//    table, or a heading with nothing at all above it, is always preceded by
//    a non-"|" line). When a heading fails either check, the scan keeps
//    walking past it exactly like this: a further heading is tested by the
//    identical two-part rule (recorded in `headingTruncations` and walked
//    past when it also fails), any "|" line found along the way joins the
//    SAME `orphans` list used by rules 1-2 above (one accounting channel, not
//    two), and anything else (prose, blank lines) is skipped, until a
//    heading finally passes both checks, or EOF. Verified silent on the real,
//    healthy live-ledger fixture: "## Session notes" is same-level and
//    blank-line-preceded, so nothing past it is ever inspected.
//
// On success, `rows[k]` (an array of raw cell strings, unvalidated -- a
// malformed-width row's shape is a caller concern, see parseActiveSessions)
// has its own 1-based source line at `rowLines[k]` and raw source text at
// `rowText[k]`, so a caller can report a malformed row by exact location, not
// just by content. `headerLine`/`sepLine` (1-based) are the header and
// separator rows' own source lines, null when no table was recognized.
// `headingTruncations` ({line, text}[]) names every heading found sitting
// illegitimately inside what should have been one contiguous block, in the
// order encountered; empty when sectionEnd was already a genuine boundary
// (including every EOF case, where there is no heading to name at all).
export function extractTableAfterHeading(content, headingRegex) {
  const lines = content.split("\n");
  const inFence = computeFencedLines(lines);

  // Round 4, Important 1: this search used to skip a heading match sitting
  // inside what computeFencedLines considers an open fence. That is correct
  // for a heading found LATER in an already-open, well-formed fence (a
  // deliberate quoted example), but computeFencedLines cannot tell that
  // apart from an UNCLOSED fence earlier in the document: a single stray
  // opening ``` anywhere above this heading, with no closing ```, marks
  // EVERY line from there to EOF as "inFence", including the real heading,
  // which then silently vanishes (start stays -1, this function returns
  // null, and parseActiveSessions reports the all-empty, zero-signal shape
  // -- indistinguishable from "this file genuinely has no such section" even
  // though the section is right there). Measured: pre-round-3 and the
  // currently-installed parser both still find the heading and return 1 row
  // on this exact input; this was a round-3 regression.
  //
  // Fixed by no longer gating the match on fence state at all -- the heading
  // is found by plain text match, full stop -- and instead RECORDING whether
  // the match landed on a line computeFencedLines called fenced, so a
  // caller-visible signal exists for "found, but sitting somewhere an
  // unclosed fence made suspicious" (see headingInFence below and the
  // null-collapse guard past the end of this function). This trades away
  // skipping a heading-shaped line INSIDE a genuinely well-formed, closed
  // fence appearing before the real heading; no fixture in this suite
  // exercises that shape (all four fence fixtures place their fence AFTER
  // the table), and the alternative -- silently losing the whole section to
  // one stray unclosed ``` anywhere earlier in a growing document -- is the
  // worse failure by far.
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (headingRegex.test(lines[i])) {
      start = i;
      break;
    }
  }
  if (start === -1) return null;
  const startInFence = inFence[start];

  const sectionLevel = headingLevel(lines[start]) ?? 2;

  // This heading's own span: everything from directly after it up to (but
  // excluding) the next heading, or EOF. A line inside a fenced code block is
  // never treated as a heading (see computeFencedLines above).
  let sectionEnd = lines.length;
  for (let k = start + 1; k < lines.length; k++) {
    if (!inFence[k] && /^#+\s/.test(lines[k])) {
      sectionEnd = k;
      break;
    }
  }

  // Skip blank lines between the heading and the header row.
  let i = start + 1;
  while (i < sectionEnd && lines[i].trim() === "") i++;

  const headerFound = i < sectionEnd && isPipeLine(lines[i]);
  const sepLineText = headerFound ? (lines[i + 1] || "") : "";
  const sepValid = headerFound && i + 1 < sectionEnd && isSeparatorLike(sepLineText.trim());

  let headers = [];
  let rows = [];
  let rowLines = [];
  let rowText = [];
  let headerLine = null;
  let sepLine = null;
  const orphans = [];

  if (!headerFound || !sepValid) {
    for (let k = start + 1; k < sectionEnd; k++) {
      if (isPipeLine(lines[k])) orphans.push({ line: k + 1, text: reportText(lines[k]) });
    }
  } else {
    headers = splitRow(lines[i]);
    headerLine = i + 1;
    sepLine = i + 2;
    let j = i + 2;
    while (j < sectionEnd && isPipeLine(lines[j])) {
      // See rule 2 above: a separator-like line here (not immediately under
      // the header) ends the block instead of being read as a data row.
      if (isSeparatorLike(lines[j].trim())) break;
      rows.push(splitRow(lines[j]));
      rowLines.push(j + 1);
      rowText.push(reportText(lines[j]));
      j++;
    }
    while (j < sectionEnd) {
      if (isPipeLine(lines[j])) orphans.push({ line: j + 1, text: reportText(lines[j]) });
      j++;
    }
  }

  // Round 3, Critical 1 (rule 3 above): is sectionEnd's own heading a genuine
  // boundary? If not, walk past it (and past every further heading that also
  // fails the same test) collecting orphans and naming every heading found,
  // until a heading finally passes, or EOF.
  //
  // ROUND 4, Critical 1 (independent Reviewer, third round): round 3's version
  // of this check ANDed the level test with an adjacency test (the heading
  // must not sit directly on top of a "|" line to count as an intrusion).
  // That adjacency conjunct was calibrated backwards against how malformed
  // edits actually happen: standard markdown convention (every linter,
  // Obsidian, and this ledger's own formatting) puts a blank line before a
  // heading, so a same-level heading accidentally inserted mid-table almost
  // always arrives BLANK-LINE-SEPARATED, not glued -- exactly the shape the
  // adjacency conjunct reads as "genuine" and lets through in total silence
  // (measured: two live claims deleted, every channel clean). It was also
  // noisy in the other direction: moving a genuinely correct "## Session
  // notes" heading up by one blank line (a no-op for meaning) produced 16
  // spurious truncations and 6 spurious orphans while the parse was already
  // correct. Deleted. Level alone decides now: a heading whose level is <=
  // this section's level is ALWAYS a genuine boundary, whether glued or not.
  // This means a same-level heading inserted mid-table (glued OR
  // blank-separated, no longer distinguished) ends the section immediately
  // and its trailing rows fall outside the recognized span, silently, with no
  // orphan or truncation reported for them. Accepted, not a regression:
  // distinguishing "genuine new section" from "malformed intrusion" by
  // adjacency is a heuristic, proven both unsound and noisy above, and by
  // every rule available to this parser a same-or-shallower heading IS a
  // section end -- standard markdown outline semantics, not an invented
  // guess. A DEEPER heading (e.g. a "###" under our "##") is never a genuine
  // boundary regardless of adjacency, since a sub-heading can never end its
  // enclosing section; that half of this function (the walk-past loop below)
  // is unchanged and stays loud.
  const isGenuineBoundary = (headingIdx) => headingLevel(lines[headingIdx]) <= sectionLevel;

  const headingTruncations = [];
  if (sectionEnd < lines.length && !isGenuineBoundary(sectionEnd)) {
    headingTruncations.push({ line: sectionEnd + 1, text: reportText(lines[sectionEnd]) });
    let q = sectionEnd + 1;
    while (q < lines.length) {
      if (!inFence[q] && /^#+\s/.test(lines[q])) {
        if (isGenuineBoundary(q)) break;
        headingTruncations.push({ line: q + 1, text: reportText(lines[q]) });
        q++;
        continue;
      }
      if (isPipeLine(lines[q])) orphans.push({ line: q + 1, text: reportText(lines[q]) });
      q++;
    }
  }

  // Round 4, Important 1: never collapse to null when the heading itself
  // landed inFence. null means "nothing at all was found, including no
  // suspicious circumstance" -- if the heading was found somewhere an
  // unclosed fence made suspicious, that fact must survive even when the
  // table under it is otherwise genuinely empty, so the caller can tell
  // "this section does not exist" apart from "this section exists and an
  // unclosed fence made it hard to see" (Reviewer round 4, named explicitly
  // as a related gap: "those are different facts and the second one must be
  // loud").
  if (!startInFence && headers.length === 0 && orphans.length === 0 && headingTruncations.length === 0) return null;

  return { headers, rows, rowLines, rowText, headerLine, sepLine, orphans, headingTruncations, headingInFence: startInFence };
}

// --- Status field semantics ---

// True when a ledger row's Status cell reads as "active" for coordination purposes. GL-011
// asks sessions to write handoff prose into Status (e.g. "**ACTIVE. I HOLD THE POSTGRES
// LANE.** (1) ..."), so an exact "active" comparison never matches a real row; this does a
// prefix match instead, after stripping leading whitespace and leading markdown emphasis
// characters (the row is often bold- or italic-opened: "**ACTIVE...", "_active..._", even
// "**_ACTIVE_**"). Matched with a negative lookahead that excludes only letters and digits
// (Reviewer F3), NOT a "\b" word boundary: "\b" treats "_" as a word character, so a trailing
// underscore left by the italic form ("active_" after stripping the leading one) would never
// be a boundary and the whole italic family would silently read as inactive. Pure string
// function, no imports (this module has no top-level node:* imports, see header comment; it
// is bundled into the aios-dashboard Obsidian plugin).
//
// Kept post-rewrite for the transition window: the migrated ledger keeps
// a short Status cell that still opens with "active" or "done" specifically so this helper and
// its callers keep working for any project not yet carrying a State column. parseActiveSessions below falls back to this
// when a ledger has no State column at all. A later step retires this once Status itself is
// dropped from the template.
export function isActiveStatus(status) {
  if (status === null || status === undefined) return false;
  const stripped = String(status).replace(/^[\s*_]+/, "");
  return /^active(?![a-z0-9])/.test(stripped.toLowerCase());
}

// State is a closed set: {active, done, blocked}, EXACT match only, never a prefix or substring
// match. Reviewer round 2 Critical 2, measured: GL-011 explicitly sanctions emphasis markup
// around a machine-read cell ("bold or italic markup around the word is fine", GL-011:19; "emphasis
// markup allowed", GL-011:52) and the live ledger already writes it that way, so a bare `v ===
// "active"` silently reads a real "**active**" row as not-active with no signal at all -- the
// exact silent-null failure this whole rewrite exists to close. The fix is NOT a prefix match
// (that is what isActiveStatus does for the free-prose Status column, and it is exactly what
// would let "activated" and "active-ish" through here, both measured as real false-accepts during
// this fix): normalize by (1) lowercasing and trimming, (2) stripping a run of markdown-emphasis
// characters ("*", "_", "`") off EACH end (handles "**active**", "_active_", "`active`",
// "**_active_**", stacked or single), (3) exact-matching the closed set, and if that still fails,
// (4) stripping exactly ONE trailing punctuation character and exact-matching again (handles
// "active." and "**done.**"). Step 4 never strips more than one character and never touches
// anything but the very end, so "activated" (trailing letter, nothing to strip) and "active-ish"
// (same) and "ACTIVE. holds the lane" (trailing letter after the strip point) all still fail the
// exact match and stay null, rather than being silently accepted as a discount on the closed set.
//
// Anything that still fails is represented as null -- deliberately the SAME representation used
// when a row has no State column at all and its legacy Status doesn't read active either (see
// parseActiveSessions). null therefore does not by itself distinguish "explicitly invalid" from
// "column absent, not active"; a caller that needs that distinction reads `invalidStates`
// (populated only on the column-present, value-invalid path -- see parseActiveSessions) or checks
// `headers` for whether "state" is present at all.
const STATE_VALUES = new Set(["active", "done", "blocked"]);
const EMPHASIS_RE = /^[*_`]+|[*_`]+$/g;
const TRAILING_PUNCT_RE = /[.,;:!?]$/;

function normalizeState(raw) {
  const v = String(raw ?? "").trim().toLowerCase();
  if (v === "") return null;
  const stripped = v.replace(EMPHASIS_RE, "");
  if (STATE_VALUES.has(stripped)) return stripped;
  if (TRAILING_PUNCT_RE.test(stripped)) {
    const punctStripped = stripped.slice(0, -1);
    if (STATE_VALUES.has(punctStripped)) return punctStripped;
    // Round 3, Minor (GL-011:19 "put a space or punctuation right after the
    // word"): a trailing punctuation character can sit OUTSIDE a closing
    // emphasis run ("**active**.", the markdown-conventional way to
    // punctuate bolded text) rather than only inside it ("**active.**",
    // already handled above since the whole run -- emphasis then period --
    // sits at the string's true end, so the FIRST `stripped` pass above
    // already strips it). The first pass only strips a trailing emphasis run
    // when it IS the string's last character(s); a trailing "." blocks that
    // for "**active**.". Strip the one trailing punctuation character found
    // just above, THEN retry the same emphasis-strip on what is left,
    // bounded to exactly one more pass -- this can never cascade into
    // stripping more than "one punctuation char + the emphasis run it was
    // hiding", so it cannot turn into the aggressive-stripping regression
    // TRAILING_PUNCT_RE's own one-character bound already guards against
    // (e.g. "ACTIVE. holds the lane" still correctly stays null: its
    // TRAILING_PUNCT_RE test fails outright, so this branch is never
    // reached for it at all).
    const emphasisAfterPunct = punctStripped.replace(EMPHASIS_RE, "");
    if (STATE_VALUES.has(emphasisAfterPunct)) return emphasisAfterPunct;
  }
  return null;
}

// One row per Active sessions table entry: {line, session, sessionId, state, branch, worktree,
// writeSet, started, lastUpdate, status}. `line` is the row's own 1-based source line (Reviewer
// round 2, Minor: makes the row locatable the same way an orphan already is, and is what the
// accounting-invariant property test below keys its bookkeeping on instead of guessing from cell
// content).
//
// Three "reported deviation" channels alongside `sessions`, together with it covering EVERY "|"
// line in the section (the accounting invariant stated in this module's header comment):
// - `orphans` ({line, text}[]): a "|" line outside the recognized table block, or every "|" line
//   in the section when no table could be recognized at all -- see extractTableAfterHeading.
// - `invalidRows` ({line, text, reason}[]): a "|" line INSIDE the recognized block whose cell
//   count does not match the header's (Reviewer round 2, Important 2/I2). Previously filtered out
//   with no trace at all; a live claim with one missing or extra "|" -- the most common markdown
//   table typo there is -- used to vanish silently.
// - `invalidStates` ({line, text, session, raw}[]): a row that parsed fine structurally (right
//   cell count) but whose State cell does not normalize to the closed set (Reviewer round 2,
//   Critical 2). Only populated on the column-present path; the legacy Status-fallback path has no
//   third state to be invalid, so it never appears there.
// Callers MUST surface all three to whoever reads the report; silently ignoring any of them
// re-creates exactly the failure mode this rewrite exists to close.
//
// `state`: read from the State column when the table has one, normalized to one of "active" |
// "done" | "blocked" | null via normalizeState (exact match after stripping emphasis markup and
// at most one trailing punctuation character -- see normalizeState's own doc comment). When the
// table has NO State column at all (an unmigrated project's ledger, still on the pre-tsk-002
// GL-011 template), this falls back to isActiveStatus(status) instead: "active" when the legacy
// Status cell prefix-matches "active", null otherwise. That fallback is what lets this same
// function serve both a migrated and an unmigrated ledger without regressing the 25 project
// folders that have not adopted the State column yet.
//
// `sessionId`: read from the "Session id" column, same treatment as every other field
// (`r[idx] ?? ""`) -- no special-casing. GL-011:52 (the owner, 2026-09-02) requires a ListAgents
// liveness check on the host session id before one session clears another's claim; this is
// what makes that rule executable by tooling instead of only readable by a human parsing
// Status prose. Two "no id" shapes are deliberately kept distinguishable, not collapsed to one
// value: "" means the "Session id" column does not exist in this ledger at all (an unmigrated
// project), same convention every other
// field here already uses for its own absent column. "(unrecorded)" is a literal cell value
// this rewrite does NOT normalize away: it is the migrated ledger's own deliberate statement
// that a claim's id was genuinely never captured, a different fact from "this ledger predates
// the column entirely". A caller running the GL-011:52 check cannot automate it either way, but
// must not treat the two as the same fact -- collapsing them is the exact silent-clearance harm
// GL-011:52 exists to close.
//
// `headers`/`headerLine`/`separatorLine`: the recognized table's own header row, passed through
// unmodified, plus its and the separator's 1-based source lines (null/[] when no table was
// recognized). This is the escape hatch the OLD doc comment here promised ("check whether the
// ledger's header contains 'state' at all") but that was never actually reachable through this
// function's return shape (Reviewer round 2, Minor) -- now it is.
export function parseActiveSessions(content) {
  const table = extractTableAfterHeading(content, /^##\s*Active sessions/i);
  if (!table) {
    return {
      sessions: [],
      orphans: [],
      invalidRows: [],
      invalidStates: [],
      headers: [],
      headerLine: null,
      separatorLine: null,
      headingTruncations: [],
      stateColumnMissing: false,
      headingInFence: false,
    };
  }

  // Round 3, Important 1: header NAMES get the same emphasis-stripping
  // normalization already applied to State VALUES (normalizeState below).
  // Without this, a header cell like "**State**" fails an exact
  // lowercase-only match against "state", iState comes back -1, and every
  // row silently falls through to the isActiveStatus(status) legacy path --
  // harmless today only because Status still exists to catch it. Once Status
  // is dropped that fallback reads "" for every
  // row and every session reads not-active with zero signal (Reviewer round
  // 3, measured: header "**State**" -> 0 active, all channels empty).
  // Applied to every header lookup below, not just State: the identical
  // asymmetry (values tolerate emphasis, header names never did) exists for
  // every other column name too, and this is the one shared helper that
  // fixes all of them at once.
  const normalizeHeaderName = (h) => String(h ?? "").trim().toLowerCase().replace(EMPHASIS_RE, "");
  const idx = (name) => table.headers.findIndex((h) => normalizeHeaderName(h) === name);
  const iSession = idx("session");
  const iSessionId = idx("session id");
  const iState = idx("state");
  const iBranch = idx("branch");
  const iWorktree = idx("worktree");
  const iWriteSet = idx("write-set");
  const iStarted = idx("started");
  const iLastUpdate = idx("last update");
  const iStatus = idx("status");
  const hasStateColumn = iState !== -1;

  const sessions = [];
  const invalidRows = [];
  const invalidStates = [];

  table.rows.forEach((r, k) => {
    const line = table.rowLines[k];
    const text = table.rowText[k];
    if (r.length !== table.headers.length) {
      invalidRows.push({ line, text, reason: `expected ${table.headers.length} cells, found ${r.length}` });
      return;
    }
    const status = (iStatus === -1 ? "" : r[iStatus] ?? "").trim();
    let state;
    if (hasStateColumn) {
      state = normalizeState(r[iState]);
      if (state === null) {
        invalidStates.push({ line, text, session: r[iSession] ?? "", raw: String(r[iState] ?? "") });
      }
    } else {
      state = isActiveStatus(status) ? "active" : null;
    }
    sessions.push({
      line,
      session: r[iSession] ?? "",
      sessionId: r[iSessionId] ?? "",
      state,
      branch: r[iBranch] ?? "",
      worktree: r[iWorktree] ?? "",
      writeSet: (r[iWriteSet] ?? "").split(",").map((s) => s.trim()).filter(Boolean),
      started: r[iStarted] ?? "",
      lastUpdate: r[iLastUpdate] ?? "",
      status,
    });
  });

  // Round 3, Important 1 (second half): when a table WAS recognized but has
  // NEITHER a "state" column NOR a "status" column, there is no
  // machine-readable liveness signal left to read at all -- every session's
  // `state` above silently fell through to `isActiveStatus("")`, always
  // false. This is the precise post-step-4 harm (Status retired, and a State
  // column that was renamed or typo'd rather than added leaves nothing
  // behind): loud, not silent. Deliberately does NOT fire for a genuinely
  // unmigrated ledger (no State column, real Status column present, still
  // legitimately read via the fallback above) -- iStatus !== -1 there keeps
  // this false, matching the 25-project transition window this module's
  // header comment documents.
  const stateColumnMissing = table.headers.length > 0 && !hasStateColumn && iStatus === -1;

  return {
    sessions,
    orphans: table.orphans,
    invalidRows,
    invalidStates,
    headers: table.headers,
    headerLine: table.headerLine,
    separatorLine: table.sepLine,
    headingTruncations: table.headingTruncations,
    stateColumnMissing,
    headingInFence: table.headingInFence,
  };
}

// One entry per numbered Landing order item: {text, landed, branchGuess}. `landed` is
// true when the item's free text contains the word "landed"; `branchGuess` is the first
// whitespace-delimited token (usually a branch name).
export function parseLandingOrder(content) {
  const lines = content.split("\n");
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^#+\s*Landing order/i.test(lines[i])) {
      start = i;
      break;
    }
  }
  if (start === -1) return [];
  const items = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^#+\s/.test(line)) break;
    const m = line.match(/^\s*\d+\.\s+(.+)$/);
    if (!m) continue;
    const text = m[1].trim();
    const branchMatch = text.match(/^([^\s(]+)/);
    items.push({ text, landed: /\blanded\b/i.test(text), branchGuess: branchMatch ? branchMatch[1] : null });
  }
  return items;
}

// Full ledger parse: frontmatter + Active sessions + Landing order + AUTO block state.
// `activeSessions` is the sessions array (unchanged shape from before this rewrite, plus each
// row now also carries `line` and `state`); `activeSessionsOrphans`, `activeSessionsInvalidRows`,
// and `activeSessionsInvalidStates` are additive passthroughs of parseActiveSessions's three
// reported-deviation channels (see its doc comment for what each covers). A caller upgrading to
// print the loud warnings reads these fields; a caller that hasn't
// yet just never looks at them, same as any other additive field. Reviewer round 2, Important 4:
// this is the ONE consumer path (aios-health.mjs, via parseLedger, not parseActiveSessions
// directly) that a test must exercise with an input that actually produces a non-empty orphans
// list -- setting this to `[]` unconditionally passed every test that existed before that finding.
export function parseLedger(content) {
  const fm = frontmatterBlock(content);
  const repoRaw = fmScalar(fm, "repo");
  const auto = findAutoBlock(content);
  const { sessions, orphans, invalidRows, invalidStates, headingTruncations, stateColumnMissing, headingInFence } =
    parseActiveSessions(content);
  return {
    project: fmScalar(fm, "project"),
    repo: repoRaw ? expandHome(repoRaw) : null,
    updated: fmScalar(fm, "updated"),
    activeSessions: sessions,
    activeSessionsOrphans: orphans,
    activeSessionsInvalidRows: invalidRows,
    activeSessionsInvalidStates: invalidStates,
    activeSessionsHeadingTruncations: headingTruncations,
    activeSessionsStateColumnMissing: stateColumnMissing,
    activeSessionsHeadingInFence: headingInFence,
    landingOrder: parseLandingOrder(content),
    autoPresent: !!auto,
    autoGeneratedAt: auto ? parseGeneratedStamp(auto.body) : null,
  };
}

// --- questions.md ---

// Locates the "## Open" ... "## Answered" (or end-of-file) span. Shared by
// parseQuestionsOpen and spliceAnswer so both agree on section bounds.
// {lines, openStart, openEnd}; openStart is -1 when no "## Open" heading
// exists. Deliberately does NOT compute a file-wide fence map (Reviewer
// round 3, Important I-5 -- see computeBlockFence below for why and where
// fence detection now happens instead).
function openSectionBounds(content) {
  const lines = content.split("\n");
  let openStart = -1;
  let openEnd = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (openStart === -1 && /^##\s*Open\s*$/i.test(t)) {
      openStart = i;
      continue;
    }
    if (openStart !== -1 && /^##\s*Answered/i.test(t)) {
      openEnd = i;
      break;
    }
  }
  return { lines, openStart, openEnd };
}

const OPEN_QUESTION_HEADING_RE = /^###\s+(Q-(\d{4}-\d{2}-\d{2})-\d+)\s+(.*)$/;

// Every "### Q-..." heading within [openStart+1, openEnd), each with the line
// range of its body (up to the next such heading, or openEnd). Shared by
// parseQuestionsOpen (reads) and spliceAnswer (writes) so both agree on where
// one question's block ends and the next begins.
function openQuestionBlocks(lines, openStart, openEnd) {
  const headings = [];
  for (let i = openStart + 1; i < openEnd; i++) {
    const m = lines[i].match(OPEN_QUESTION_HEADING_RE);
    if (m) headings.push({ idx: i, id: m[1], date: m[2], title: m[3].trim() });
  }
  return headings.map((h, k) => ({
    ...h,
    bodyStart: h.idx + 1,
    bodyEnd: k + 1 < headings.length ? headings[k + 1].idx : openEnd,
  }));
}

// Reviewer round 3, Important I-5 (introduced by round 2's M-3 fix, which fed
// the WHOLE-FILE computeFencedLines -- used elsewhere by extractTableAfterHeading
// for the Active-sessions table, and deliberately left untouched here, see its
// own callers and tests -- into openSectionBounds). That helper toggles on any
// line starting with ``` or ~~~, with no same-character close requirement and
// no reset per question. One unbalanced or mismatched fence ANYWHERE above a
// question marked every later line, in every later question, as "fenced," so
// extractFieldText and spliceAnswer's scan silently stopped finding real
// Answer/Context lines at all: measured, a pasted unclosed ``` in one
// question's Context made every later question read as unanswered, and every
// save to one of them inserted ANOTHER Answer line next to the one it could
// no longer find (2 -> 5 lines after 3 saves).
//
// computeBlockFence fixes this by construction, not by patching the whole-file
// helper (which stays byte-identical -- see the header comment above and
// R3 Check 0 in the review file for the proof against its own existing
// tests): it operates on ONE question's own [bodyStart, bodyEnd) span only,
// never looks outside it, and applies two rules a real Markdown fence
// requires and the whole-file helper does not:
//   1. A fence only counts if a CLOSING delimiter is found before bodyEnd,
//      using the SAME character (``` vs ~~~) and a run at least as long as
//      the opener (matches CommonMark's own closing-fence rule, e.g. an
//      opening ```` closes on ```` or ````` but never on a bare ```).
//   2. An opener with no valid close inside this block's own span is NOT a
//      fence at all for this block -- nothing after it is marked fenced. A
//      phantom fence silently hiding every later bullet in EVERY LATER
//      QUESTION (the whole-file behavior) is a far worse failure than the
//      rare real fenced-example case M-3 exists to protect; treating an
//      unclosed opener as ordinary text trades that away deliberately.
// Because the scan is re-run fresh per block and never carries state across
// a "### Q-..." or "## " boundary, a fence opened in one question can never
// affect a sibling question either way -- closed or not.
//
// Returns a boolean array the same length as `lines`, true only for indices
// strictly between a valid open/close pair inside [bodyStart, bodyEnd)
// (matching computeFencedLines' own convention: the delimiter lines
// themselves are never marked true). Every index outside [bodyStart, bodyEnd)
// is always false -- callers only ever index this within that same block.
const FENCE_OPEN_RE = /^(`{3,}|~{3,})/;
function computeBlockFence(lines, bodyStart, bodyEnd) {
  const inFence = new Array(lines.length).fill(false);
  let i = bodyStart;
  while (i < bodyEnd) {
    const m = lines[i].trim().match(FENCE_OPEN_RE);
    if (!m) {
      i++;
      continue;
    }
    const openChar = m[1][0];
    const openLen = m[1].length;
    let closeIdx = -1;
    for (let j = i + 1; j < bodyEnd; j++) {
      const cm = lines[j].trim().match(FENCE_OPEN_RE);
      if (cm && cm[1][0] === openChar && cm[1].length >= openLen) {
        closeIdx = j;
        break;
      }
    }
    if (closeIdx === -1) {
      // Unclosed within this block: not a fence. Leave everything from here
      // to bodyEnd unmarked and keep scanning past just this opener line, in
      // case a genuinely closed fence follows later in the same block.
      i++;
      continue;
    }
    for (let k = i + 1; k < closeIdx; k++) inFence[k] = true;
    i = closeIdx + 1;
  }
  return inFence;
}

// Matches the plain form ("- Answer: text") AND the two bold variants sessions
// have been observed writing in the wild: "- **Answer:** text" (bold wraps
// the label AND the colon) and "- **Answer**: text" (bold wraps only the
// label, colon sits outside). `\*{0,2}` on each side of the mandatory literal
// ":" covers both orderings without needing two separate patterns: in the
// first variant the closing "**" lands AFTER the ":", in the second it lands
// BEFORE it, and the pattern's own ":" is anchored between the two `\*{0,2}`
// groups so it matches wherever the colon actually sits. Measured against the
// live example-app questions.md (2026-09-18): 8 of 17 Open questions
// could not be spliced under the old plain-only regex, 6 of those 8 because
// they use "- **Answer:**" or have no Answer line at all, one of which
// carries the exact bold-empty form this regex now
// accepts ("- **Answer:**" with nothing after it).
const ANSWER_LINE_RE = /^-\s*\*{0,2}Answer\*{0,2}:\*{0,2}\s*(.*)$/i;
const CONTEXT_LINE_RE = /^-\s*Context:\s*(.*)$/i;

// Shared field extractor: locates the first line in [bodyStart, bodyEnd)
// matching fieldRegex, then its inline text plus any continuation lines
// that follow it, up to the next line starting with "- ", "##", or the
// block's own end (bodyEnd). A continuation line is everything else, blank
// lines included, so a hand-wrapped multi-paragraph field (Context often
// runs 3-5 wrapped lines, sometimes with [[wiki links]] on their own
// trailing line) is captured whole. Joined with spaces and
// whitespace-collapsed, which keeps `[[wiki links]]` intact (the join never
// touches bracket characters). "" when the field is absent, or its text
// (and every continuation line) is blank. Used for both "- Answer:" and
// "- Context:", which share this exact line-plus-continuations shape and
// the same terminator rules -- only the field regex differs.
// `inFence` (optional, from computeBlockFence for THIS SAME block -- see its
// own header comment, Reviewer round 3 I-5): when given, a line inside a
// genuinely closed fence is never matched as the field's own line (Reviewer
// round 2, M-3) -- it is still eligible as a CONTINUATION line once a real,
// non-fenced field line was already found, same as any other line.
function extractFieldText(lines, bodyStart, bodyEnd, fieldRegex, inFence) {
  let fieldIdx = -1;
  let fieldText = "";
  for (let i = bodyStart; i < bodyEnd; i++) {
    if (inFence && inFence[i]) continue;
    const m = lines[i].match(fieldRegex);
    if (m) {
      fieldIdx = i;
      fieldText = m[1];
      break;
    }
  }
  if (fieldIdx === -1) return "";
  const pieces = [fieldText];
  for (let i = fieldIdx + 1; i < bodyEnd; i++) {
    const l = lines[i];
    if (/^-\s/.test(l) || /^##/.test(l)) break;
    pieces.push(l);
  }
  return pieces.join(" ").replace(/\s+/g, " ").trim();
}

function extractAnswerText(lines, bodyStart, bodyEnd, inFence) {
  return extractFieldText(lines, bodyStart, bodyEnd, ANSWER_LINE_RE, inFence);
}

function extractContextText(lines, bodyStart, bodyEnd, inFence) {
  return extractFieldText(lines, bodyStart, bodyEnd, CONTEXT_LINE_RE, inFence);
}

// One entry per Open Q- heading: {id, date, title, context, answer}.
// `context` is the Context field's text (see extractFieldText), "" when
// blank or absent. `answer` is the Answer field's text, "" when blank or
// absent -- a question can be "answered" (typed inline in Obsidian) but
// still sit in Open until a session files it into Answered/decisions.md, so
// this field is what lets a caller tell the two states apart. Answered-
// section entries are intentionally excluded; callers that need them
// re-scan for "## Answered". Additive: {id, date, title, answer} is
// unchanged, `context` is a new key on the same objects.
export function parseQuestionsOpen(content) {
  const { lines, openStart, openEnd } = openSectionBounds(content);
  if (openStart === -1) return [];
  return openQuestionBlocks(lines, openStart, openEnd).map((h) => {
    // Computed fresh per question (Reviewer round 3, I-5): a fence in one
    // block can never affect another, closed or not.
    const inFence = computeBlockFence(lines, h.bodyStart, h.bodyEnd);
    return {
      id: h.id,
      date: h.date,
      title: h.title,
      context: extractContextText(lines, h.bodyStart, h.bodyEnd, inFence),
      answer: extractAnswerText(lines, h.bodyStart, h.bodyEnd, inFence),
    };
  });
}

// Rewrites question `qid`'s Answer block (in the "## Open" section) to a
// single "- Answer: <text>" line, and bumps the frontmatter `updated:`
// scalar to todayIso (injected, never read from a clock in this module --
// same convention as hoursSince/daysSince). Everything else in the file is
// byte-identical. In particular, the TRAILING run of blank lines at the end
// of the old block (the separator before the next "### Q-..." heading, or
// before "## Answered" for the last Open question) is preserved, not
// consumed -- the owner hand-edits this file, and a panel save must not degrade
// its formatting. An INTERIOR blank line inside a multi-paragraph answer
// (between two non-blank continuation lines) is still consumed, same as any
// other continuation line; only the trailing run survives. Returns null only
// when the "### Q-<qid>" heading itself cannot be located (caller reports;
// no write happens).
//
// The written line is always the PLAIN form ("- Answer: <text>"), even when
// an existing bold-form line ("- **Answer:**" / "- **Answer**:") is what was
// found and replaced. Normalizing rather than preserving style: (1) this is
// the one write path for the field, so every question converges on the same
// shape instead of the file accumulating three co-existing spellings forever;
// (2) "- Answer:" is the literal form the GL-011 template and the
// cleaned-empty case below already documented as canonical, before this fix
// existed; (3) it keeps this function's own output trivially re-parseable by
// ANSWER_LINE_RE without leaning on the bold-tolerant half of that regex.
// ANSWER_LINE_RE itself still accepts all three forms on READ (see its own
// comment) so a question a human bold-typed by hand, or one this function
// already normalized, both parse the same way either way.
//
// Bold detection is READING an existing line, never asserting the label was
// bold to begin with -- ANSWER_LINE_RE is deliberately permissive so a block
// with NO Answer line at all (case (b) from the live example-app
// measurement: an "- **ANSWERED ... by the owner** ..." bullet with no separate
// "- Answer:" field) also falls through to ansStart === -1 below and gets a
// brand-new line INSERTED rather than a null return. The insertion point is
// the end of the bullet list, immediately before the block's own trailing
// blank-line run (mirroring the trim logic used for the replace path just
// below), so every other bullet -- including an existing ANSWERED one -- is
// left completely untouched, both in content and in position.
export function spliceAnswer(content, qid, text, todayIso) {
  const { lines, openStart, openEnd } = openSectionBounds(content);
  if (openStart === -1) return null;
  const block = openQuestionBlocks(lines, openStart, openEnd).find((h) => h.id === qid);
  if (!block) return null;

  // Computed fresh for THIS block only (Reviewer round 3, I-5): a fence
  // elsewhere in the file, open or closed, can never affect this splice.
  const inFence = computeBlockFence(lines, block.bodyStart, block.bodyEnd);

  const cleaned = String(text).replace(/\s+/g, " ").trim();
  // No trailing space when cleaned is empty: "- Answer:" matches the GL-011
  // template exactly, not "- Answer: " with a dangling space.
  const answerLine = cleaned ? "- Answer: " + cleaned : "- Answer:";

  // Reviewer round 2, M-3: a line inside a genuinely closed fence is never
  // eligible as the REAL Answer line (a hand-written template/example inside
  // a fenced block, e.g. "- **Answer:** <fill in>", must not be overwritten
  // in place of the question's actual answer, which may sit further down
  // outside the fence -- or be entirely absent, correctly falling through to
  // the insert branch below).
  let ansStart = -1;
  for (let i = block.bodyStart; i < block.bodyEnd; i++) {
    if (inFence[i]) continue;
    if (ANSWER_LINE_RE.test(lines[i])) {
      ansStart = i;
      break;
    }
  }

  if (ansStart === -1) {
    // No Answer line anywhere in the block (bold or plain): insert one at the
    // end of the bullet list, before the block's own trailing blank-line run.
    // Never touches any existing bullet's content or order, including an
    // "ANSWERED ..." bullet left behind by another session.
    let insertAt = block.bodyEnd;
    while (insertAt > block.bodyStart && lines[insertAt - 1].trim() === "") {
      insertAt--;
    }
    // Defensive (Reviewer round 3, I-5): never return a position inside a
    // fence. Given the block-scoped, must-close-in-block rule above, a
    // closing delimiter is always non-blank and always stops the trailing-
    // blank walkback before it, so this should be structurally unreachable
    // -- but if it is ever wrong, walk forward to just past the fence's own
    // close (the first index whose PRECEDING line is not fenced) rather than
    // silently inserting inside it.
    while (insertAt < block.bodyEnd && inFence[insertAt - 1]) {
      insertAt++;
    }
    const newLines = lines.slice(0, insertAt).concat([answerLine], lines.slice(insertAt));
    return bumpFrontmatterUpdated(newLines.join("\n"), todayIso);
  }

  let ansEnd = ansStart + 1;
  while (ansEnd < block.bodyEnd) {
    const l = lines[ansEnd];
    if (/^-\s/.test(l) || /^##/.test(l)) break;
    ansEnd++;
  }

  // Walk ansEnd back over any TRAILING blank lines so they stay in the file
  // (the separator before the next heading, or "## Answered"). Never walks
  // back past the Answer line itself (ansEnd stays > ansStart + 1), so an
  // answer block that is nothing but blank lines still replaces at least
  // itself. An interior blank line (one with a non-blank continuation line
  // still below it) is left alone here and stays consumed by the splice.
  while (ansEnd > ansStart + 1 && lines[ansEnd - 1].trim() === "") {
    ansEnd--;
  }

  const newLines = lines.slice(0, ansStart).concat([answerLine], lines.slice(ansEnd));
  return bumpFrontmatterUpdated(newLines.join("\n"), todayIso);
}

// Replaces the frontmatter `updated:` scalar only; every other byte
// (including the rest of the frontmatter and the whole body) is untouched.
// A no-op when the file has no frontmatter block or no `updated:` key.
function bumpFrontmatterUpdated(content, todayIso) {
  const m = content.match(/^(---\n)([\s\S]*?)(\n---)/);
  if (!m) return content;
  const fmText = m[2];
  if (!/^updated:\s*.*$/m.test(fmText)) return content;
  // Replacer FUNCTION, not a replacement-pattern string: todayIso is caller
  // input (main.ts's isoDate(), but nothing in this module enforces that),
  // and String.replace interprets "$&", "$1", etc. in a string replacement
  // as substitution patterns. A function's return value is inserted
  // literally, so a todayIso containing "$&" lands as-is instead of being
  // expanded against the match.
  const newFmText = fmText.replace(/^updated:\s*.*$/m, () => "updated: " + todayIso);
  return m[1] + newFmText + m[3] + content.slice(m[0].length);
}

// --- Date math (clock injected for testability) ---

export function hoursSince(dateLike, now = new Date()) {
  const d = dateLike instanceof Date ? dateLike : new Date(dateLike);
  if (Number.isNaN(d.getTime())) return null;
  return (now.getTime() - d.getTime()) / 3600000;
}

export function daysSince(dateLike, now = new Date()) {
  const h = hoursSince(dateLike, now);
  return h === null ? null : h / 24;
}

// --- Write-set overlap ---

// Two path-ish strings "overlap" when one is a prefix of the other once a trailing glob
// star is stripped (covers exact matches and directory/glob write-set entries alike).
export function pathsOverlap(a, b) {
  const norm = (s) => s.trim().replace(/\*+$/, "");
  const na = norm(a);
  const nb = norm(b);
  if (!na || !nb) return false;
  return na === nb || na.startsWith(nb) || nb.startsWith(na);
}

// requestedSet: array of path strings. activeSessions: the `sessions` array from
// parseActiveSessions(content).sessions (NOT the {sessions, orphans} object itself --
// parseActiveSessions's return shape changed in the strict rewrite to carry orphans
// alongside the rows). Returns [{file, claimedBy}] for every requested path that overlaps a
// claimed write-set.
export function findOverlaps(requestedSet, activeSessions) {
  const hits = [];
  for (const session of activeSessions) {
    for (const claimed of session.writeSet) {
      for (const req of requestedSet) {
        if (pathsOverlap(claimed, req)) hits.push({ file: req, claimedBy: session.session });
      }
    }
  }
  return hits;
}
