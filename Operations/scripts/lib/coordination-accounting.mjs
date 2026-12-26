// The GL-011 accounting control for the Active sessions table.
//
// TWO complementary channels live here, not one: `checkActiveSessionsAccounting` (the span
// control) and `findStrayClaimRows` (added in the Reviewer's fix round, Critical 1). The span
// control is blind BY CONSTRUCTION exactly when an intruding heading's title is itself a landmark
// (its own END search and the parser's sectionEnd then land on the same line and agree, wrongly,
// with each other); the stray-row scan does not depend on locating a span at all and catches that
// exact shape, plus the general case of a landmark heading intruding mid-table. Neither replaces
// the other: the span control still covers a headerless/unmigrated ledger and a broken separator,
// where the stray scan is inert (see its own doc comment). Both feed `describeActiveSessionsWarnings`
// and both set `untrustworthy`.
//
// NOT part of coordination-parse.mjs on purpose, and not importing anything from it. This is an
// ORACLE over parseActiveSessions, not an extension of it: it independently re-locates the
// Active sessions span and independently counts every "|" line inside it, then compares that
// count against the parser's own accounted total. Its whole purpose is to catch the ONE accepted
// parser gap (see coordination-parse.mjs's header comment):
// a same-or-shallower
// heading inserted mid-table ends the section SILENTLY at the parser level, with every one of
// the parser's own six loud channels clean. No rule inside a parser can tell an intruding "##"
// apart from a genuine one; a round-3 attempt at exactly that was measured both silent on the
// likely real-world shape and noisy elsewhere, and was deleted. This control does not try to
// solve that inside the parser either -- it anchors on a SET of headings that GL-011's own
// template and every migrated ledger are expected to contain somewhere after "## Active
// sessions" (Session notes, Merge queue, WIP rules) and treats the FIRST one found, of ANY
// level, as the true end of the table -- deliberately NOT the parser's own "first heading of
// level <= the section's level" rule, since that rule is exactly what the accepted gap exploits.
//
// INDEPENDENCE IS A CORRECTNESS REQUIREMENT HERE, NOT A STYLE PREFERENCE. This module imports
// nothing from coordination-parse.mjs and duplicates none of its span-walking or fence-scanning
// logic with its own separate implementation below, rather than importing the parser's. Sharing
// that logic would make this control inherit the exact truncation bug it exists to catch -- an
// oracle that copies the decision it is supposed to be checking cannot see that decision be
// wrong. The ONE deliberate exception is the START anchor: `/^##\s*Active sessions/i`, the
// parser's own rule, copied verbatim on purpose (see checkActiveSessionsAccounting below) so
// both sides agree on where the table begins; disagreeing there would produce "mismatches" that
// have nothing to do with the gap this control exists to close. A strict `trim() === "##
// Active sessions"` was tried and measured to silently go inert (return null with every channel
// clean) on four real shapes the parser itself accepts: a parenthetical suffix ("## Active
// sessions (2 live)"), a double space, "## Session Notes" capitalised as the end landmark
// instead of the start, and a landmark heading sitting before the real "## Active sessions"
// heading. Matching the parser's own regex, and making the landmark-title match on the END side
// case-insensitive and whitespace-tolerant, closes all four by construction rather than by
// enumerating them.
//
// STEP 3 / STEP 7 COUPLING, load-bearing, written down here AND in the task file so it survives
// a future edit to either: the control only works while the ledger contains at least one heading
// from LANDMARK_HEADING_TITLES somewhere after "## Active sessions". GL-011's current template
// (Operations/guidelines/GL-011-session-coordination.md) has "## Merge queue" and "## WIP rules";
// the live migrated ledger additionally has "## Session notes" ahead of both, which is also what
// keeps this control from wrongly treating the nested "### dispatch-app-three-branch-landing"
// notes table (a real, legitimate sub-table many lines into "## Session notes") as inside the
// Active sessions span -- measured: a "## Merge queue"-only set gets that live ledger wrong.
// ANY step-7 edit that renames or removes these template sections MUST update this set in the
// SAME edit, or the control goes silently inert again and the accepted gap loses its only cover.
export const LANDMARK_HEADING_TITLES = new Set(["session notes", "merge queue", "wip rules"]);

// The normalized title of a heading line ("## Merge queue" -> "merge queue"), or null when the
// line is not a heading at all. Whitespace-tolerant (collapses runs of internal whitespace, not
// just leading/trailing) and case-insensitive by construction (callers compare against a
// lowercase set), matching the step-3 contract's "case-insensitively and whitespace-tolerantly".
function normalizeHeadingTitle(rawLine) {
  // CRLF fix (Reviewer Important 1, 2026-09-03): a raw line ending in "\r" (content.split("\n")
  // on CRLF input leaves it attached to the line it terminates, same as everywhere else in this
  // codebase -- see coordination-parse.mjs's reportText) defeated `/^#+\s*(.*)$/` SILENTLY: JS
  // "." excludes every line-terminator character by default, "\r" among them, and "$" without
  // the "m" flag anchors at the absolute end of the string -- so a trailing "\r" left the whole
  // regex unable to match at all. Verified in isolation: "## Session notes\r".match(/^#+\s*(.*)$/)
  // === null. Measured consequence: the parser handles CRLF correctly (fence-gating and
  // isPipeLine both go through .trim(), which strips "\r" as whitespace), but this control's
  // landmark search returned ran:false on every CRLF ledger, reason "no landmark heading found
  // anywhere" about a file whose landmarks are plainly visible -- a permanent false alarm that
  // suspends the 24h rule and exits non-zero on every single run, exactly the "fires on cosmetic
  // whitespace, trains people to bypass it" failure the step-3 contract names. Fixed by stripping
  // the trailing "\r" before the regex ever sees the line, the same convention reportText uses.
  const line = rawLine.replace(/\r$/, "");
  const m = line.match(/^#+\s*(.*)$/);
  if (!m) return null;
  return m[1].trim().toLowerCase().replace(/\s+/g, " ");
}

// This control's OWN fence scanner. Same three-backtick/tilde CommonMark convention the parser's
// computeFencedLines uses, arrived at independently rather than imported (see module header
// comment on why independence matters here). A raw "|" count that did not exclude fenced lines
// would false-alarm against any fenced example table sitting inside the span; measured (see this
// task's report) that neither the live ledger nor a GL-011-template-shaped ledger actually
// contains one today, but a test still pins the exclusion since nothing prevents one appearing.
function computeFencedLinesForControl(lines) {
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

// content: the raw ledger file text. parsed: the return value of coordination-parse.mjs's
// parseActiveSessions(content) for the SAME content -- the caller passes it in rather than this
// module importing parseActiveSessions itself, since this control's whole job is to check that
// function's output, not to re-run it.
//
// Returns one of three shapes:
//   { ran: false, reason }                                  -- could not run at all (clause d:
//                                                                this is a LOUD finding, not a
//                                                                silent null; callers must
//                                                                surface `reason`, never treat
//                                                                the absence of a result as "ok")
//   { ran: true, ok: true,  pipeCount, accountedTotal, ... } -- balanced
//   { ran: true, ok: false, pipeCount, accountedTotal, ... } -- MISMATCH, both numbers included
export function checkActiveSessionsAccounting(content, parsed) {
  const lines = content.split("\n");
  const inFence = computeFencedLinesForControl(lines);

  // START: the parser's own rule, deliberately shared (see module header comment). Plain text
  // match, first line in the whole file that matches, exactly how extractTableAfterHeading finds
  // it -- NOT gated on fence state, matching the parser's own (round-4, deliberate) choice not to
  // gate this particular search on fence state.
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^##\s*Active sessions/i.test(lines[i])) {
      start = i;
      break;
    }
  }
  if (start === -1) {
    return { ran: false, reason: "no '## Active sessions' heading found in this file at all" };
  }

  // END: the FIRST subsequent heading (any level, any line -- fenced lines excluded, since a
  // heading quoted inside a closed code fence is not a real section boundary) whose normalized
  // title is in the landmark set. Deliberately NOT "first heading of level <= 2", which is the
  // parser's own end rule and exactly what the accepted gap exploits.
  let end = -1;
  let landmarkTitle = null;
  for (let i = start + 1; i < lines.length; i++) {
    if (inFence[i]) continue;
    const title = normalizeHeadingTitle(lines[i]);
    if (title !== null && LANDMARK_HEADING_TITLES.has(title)) {
      end = i;
      landmarkTitle = lines[i].trim();
      break;
    }
  }
  if (end === -1) {
    return {
      ran: false,
      reason:
        "no landmark heading ('## Session notes', '## Merge queue', or '## WIP rules') found " +
        `anywhere after '## Active sessions' (line ${start + 1}); the accounting control cannot ` +
        "run for this ledger, so the accepted parser gap (a same-or-shallower heading silently " +
        "truncating the table) has NO cover here -- treat this ledger's Active sessions parse as " +
        "unverified, not as clean",
      spanStartLine: start + 1,
    };
  }

  // Independent count: every "|" line strictly between the heading and the landmark. Deliberately
  // NOT fence-excluded here, corrected from an earlier draft of this control that DID exclude
  // fenced "|" lines on the assumption that the parser does too. Measured (fence-clause-h probe,
  // see this task's report): parseActiveSessions/extractTableAfterHeading fence-gates ONLY its
  // heading-regex tests (computeFencedLines feeds `!inFence[i] &&` checks before every "#+\s"
  // test), and NEVER gates an `isPipeLine` test on fence state anywhere in the module -- its own
  // header comment documents this as deliberate ("leaving a fenced example table's own pipe lines
  // eligible to be read as orphans is the SAFE direction ... so that half is left alone"). A
  // fenced pipe-table sitting in the span's leftover prose is therefore read by the parser as
  // ordinary orphan material, counted in `orphans`, not skipped. Excluding those same lines here
  // produced two measured wrong verdicts before this fix: a FALSE MISMATCH on a harmless fenced
  // example after a correctly-parsed table (parser accounts for it via `orphans`, an exclude-
  // fenced count could not, "3 vs 6"), and worse, a FALSE "BALANCED" on a fenced quote of the
  // section's own heading sitting ABOVE the real one (parser's un-gated heading search locks onto
  // the fenced instance, as it is documented to do, and then the REAL table below is never even
  // scanned -- genuinely lost, not orphaned; an exclude-fenced count numerically coincided with
  // the parser's total by chance, 3 == 3, over the WRONG three lines, and missed the loss
  // entirely). computeFencedLinesForControl above is still used, deliberately, to gate the
  // LANDMARK-heading search a few lines up: that search's independence requirement is about not
  // stopping early on a heading-shaped line quoted inside a genuinely closed fence, a different
  // question from whether a "|" line counts.
  let pipeCount = 0;
  for (let i = start + 1; i < end; i++) {
    if (lines[i].trim().startsWith("|")) pipeCount++;
  }

  // The parser's own accounted total (step-3 contract clause e): every "|" line the parser says
  // it recognized as SOMETHING (a real row, an orphan, or a malformed-width row), plus its header
  // and separator lines when a table was recognized at all. NEVER a hardcoded "2 +": that false-
  // alarms on any shape where no table was recognized (headerLine/separatorLine both null, e.g.
  // prose glued under the heading with no real header row -- every "|" line there still lands in
  // `orphans`, so the total is still exactly right without the +2). `invalidStates` is
  // deliberately excluded: a row with a bad State value is ALSO pushed to `sessions` by
  // parseActiveSessions, so counting both would double-count the same physical line.
  const accountedTotal =
    (parsed.headerLine ? 1 : 0) +
    (parsed.separatorLine ? 1 : 0) +
    parsed.sessions.length +
    parsed.orphans.length +
    parsed.invalidRows.length;

  return {
    ran: true,
    ok: pipeCount === accountedTotal,
    pipeCount,
    accountedTotal,
    spanStartLine: start + 1,
    spanEndLine: end + 1,
    landmarkTitle,
  };
}

// --- CRITICAL 1 fix (Reviewer round, 2026-09-03): the stray claim-row scan ---
//
// The span-accounting control above is blind BY CONSTRUCTION when an intruding heading's title
// IS ITSELF a landmark: the parser's own sectionEnd and this control's landmark search then land
// on the exact same line, both stop scanning there, and their two counts agree -- both wrong, for
// the same reason, at the same place. Clause A(b) (matching the FIRST landmark heading) cannot
// cover this by construction; it is the same signal the parser stops on. Reviewer-fuzzed 8000
// malformed ledgers: 1120 silent losses, ALL from this one mechanism, zero from any other. On the
// live migrated ledger "## Session notes" sits immediately after the table, making an off-by-one
// append into it the single most likely malformed edit of this exact format: the session that
// wrote the row believes it holds a claim; every peer, and every tool, sees no claim and no
// warning.
//
// This is a SEPARATE, COMPLEMENTARY channel, not a replacement for the span control above (that
// control still covers an unmigrated ledger or a broken/missing header, where this scan is
// inert -- see below). It does not re-locate the table or trust either side's idea of where the
// section ends. Instead it scans the WHOLE FILE for "|" lines carrying the SIGNATURE of a genuine
// claim row -- exact header-width cell count, AND the State-position cell normalizes to the
// closed set -- that are not accounted for by ANY of the parser's own bookkeeping (header line,
// separator line, every recognized session row, every orphan, every invalid-width row). A row can
// only pass this scan by coincidence if it independently matches BOTH the exact column count AND
// a real State word. Measured quiet (see this task's report) against the live ledger's own nested
// 4-column "### dispatch-app-three-branch-landing" notes table -- but CORRECTION (Reviewer,
// 2026-09-03): on that specific real file, only the WIDTH guard ever fires. The table is 4
// columns against the 9-column migrated header, so `cells.length !== parsed.headers.length` is
// already true and the loop `continue`s before `normalizeStateForStrayScan` ever runs on those
// rows; the State-position values (e.g. "**HANDED OFF**", which indeed would not normalize) are
// belt-only on the live file, not belt-and-braces -- an earlier version of this comment claimed
// both guards fire there, which measured false and is corrected here so a later session does not
// read that as license to loosen the width guard on the assumption the value guard still covers
// it. The value guard's OWN necessity is proven separately, by a same-width, non-State-value
// fixture (see coordination-report.test.mjs), not by this real-ledger shape. Also measured quiet
// against a legitimate narrower example table quoted inside "## Session notes" prose.
//
// Deliberately fence-UNAWARE (whole-file scan, no fence gate): unlike the landmark-heading search
// above, where stopping early on a fenced example is the correctness requirement, a fenced
// example row that happens to match both the exact column count and a real State word is the
// SAME "extra nuisance, never a silent loss" tradeoff this whole module's philosophy already
// accepts elsewhere (see the pipeCount comment above) -- not tested in this round; no measured
// case in the live ledger or the GL-011 template contains one.
const STRAY_STATE_VALUES = new Set(["active", "done", "blocked"]);
const STRAY_EMPHASIS_RE = /^[*_`]+|[*_`]+$/g;
const STRAY_TRAILING_PUNCT_RE = /[.,;:!?]$/;

// Same normalization SHAPE as coordination-parse.mjs's (non-exported) normalizeState --
// lowercase, trim, strip emphasis runs off each end, at most ONE trailing punctuation character,
// then re-strip emphasis -- reimplemented independently here because that function is not
// exported and this module does not import from coordination-parse.mjs on purpose (see the
// module header comment on why independence matters). Kept in exact lockstep with the parser's
// own algorithm on purpose: this scan's whole job is to recognize the SAME shape of State cell
// the parser would accept, just outside the span the parser scanned. If normalizeState in
// coordination-parse.mjs ever changes, this must change with it in the same edit -- the sibling
// of the step-3/step-7 landmark-set coupling comment above.
function normalizeStateForStrayScan(raw) {
  const v = String(raw ?? "").trim().toLowerCase();
  if (v === "") return null;
  const stripped = v.replace(STRAY_EMPHASIS_RE, "");
  if (STRAY_STATE_VALUES.has(stripped)) return stripped;
  if (STRAY_TRAILING_PUNCT_RE.test(stripped)) {
    const punctStripped = stripped.slice(0, -1);
    if (STRAY_STATE_VALUES.has(punctStripped)) return punctStripped;
    const emphasisAfterPunct = punctStripped.replace(STRAY_EMPHASIS_RE, "");
    if (STRAY_STATE_VALUES.has(emphasisAfterPunct)) return emphasisAfterPunct;
  }
  return null;
}

// Same cell-split shape as coordination-parse.mjs's (non-exported) splitRow -- trim, strip a
// leading/trailing "|", split on "|", trim each cell. ".trim()" already strips a trailing "\r"
// (whitespace), so this needs no separate CRLF handling, unlike normalizeHeadingTitle above.
function splitRowForStrayScan(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
}

function normalizeHeaderNameForStrayScan(h) {
  return String(h ?? "").trim().toLowerCase().replace(STRAY_EMPHASIS_RE, "");
}

// content: the raw ledger file text. parsed: parseActiveSessions(content)'s return value for the
// SAME content. Returns {line, text}[] -- empty when parseActiveSessions found no table at all
// (parsed.headers.length === 0) or no State column: the span control above already covers a
// headerless or unmigrated (Status-only) ledger, and this scan only makes sense once there is a
// specific State column position to check a candidate row's cell against.
export function findStrayClaimRows(content, parsed) {
  if (parsed.headers.length === 0) return [];
  const iState = parsed.headers.findIndex((h) => normalizeHeaderNameForStrayScan(h) === "state");
  if (iState === -1) return [];

  const accountedLines = new Set();
  if (parsed.headerLine) accountedLines.add(parsed.headerLine);
  if (parsed.separatorLine) accountedLines.add(parsed.separatorLine);
  for (const s of parsed.sessions) accountedLines.add(s.line);
  for (const o of parsed.orphans) accountedLines.add(o.line);
  for (const r of parsed.invalidRows) accountedLines.add(r.line);

  const lines = content.split("\n");
  const strays = [];
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    if (accountedLines.has(lineNo)) continue;
    const raw = lines[i];
    if (!raw.trim().startsWith("|")) continue;
    const cells = splitRowForStrayScan(raw);
    if (cells.length !== parsed.headers.length) continue;
    if (normalizeStateForStrayScan(cells[iState]) === null) continue;
    strays.push({ line: lineNo, text: raw.replace(/\r$/, "") });
  }
  return strays;
}

// Formats every loud-channel warning plus the accounting-control result into printable lines,
// shared verbatim by coordination-report.mjs and aios-health.mjs so the two consumers can never
// silently disagree about what counts as untrustworthy or how it is worded -- exactly the
// failure class this whole task exists to close (parseActiveSessions's six channels existed for
// two Reviewer rounds before this task with NEITHER consumer reading any of them).
//
// fileLabel: a short human-readable name for the ledger (e.g. "Projects/<slug>/work-ledger.md"),
// included in every line so a multi-project run's output is still locatable per-ledger.
// parsed: parseActiveSessions(content)'s return value. control: checkActiveSessionsAccounting's
// return value for the same content/parsed pair. strayRows: findStrayClaimRows(content, parsed)'s
// return value for the same pair (Critical 1 fix, the seventh loud channel -- complementary to
// `control`, catches the one shape `control` is blind to by construction: an intruding heading
// whose title is itself a landmark).
//
// Returns {untrustworthy, lines}. `lines` is empty and `untrustworthy` is false only when every
// channel is empty/false AND the control ran and balanced AND strayRows is empty. Callers MUST
// NOT treat an empty `lines` array as proof the ledger's Active sessions table is fully correct --
// only as "nothing wrong was DETECTED this run" (step-3 contract: refuse the ACTION, not the
// ANSWER; empty channels do not prove the answer is trustworthy).
export function describeActiveSessionsWarnings(fileLabel, parsed, control, strayRows) {
  const lines = [];

  if (parsed.orphans.length > 0) {
    const at = parsed.orphans.map((o) => o.line).join(", ");
    lines.push(
      `${parsed.orphans.length} unparsed table row(s) in Active sessions (${fileLabel}, lines ${at}), fix the ledger`
    );
  }
  if (parsed.invalidRows.length > 0) {
    const at = parsed.invalidRows.map((r) => `line ${r.line} (${r.reason})`).join(", ");
    lines.push(`${parsed.invalidRows.length} malformed table row(s) in Active sessions (${fileLabel}): ${at}`);
  }
  if (parsed.invalidStates.length > 0) {
    const at = parsed.invalidStates
      .map((r) => `line ${r.line} (session "${r.session}", State="${r.raw}")`)
      .join(", ");
    lines.push(
      `${parsed.invalidStates.length} row(s) with an invalid State value in Active sessions (${fileLabel}): ${at}`
    );
  }
  if (parsed.headingTruncations.length > 0) {
    const at = parsed.headingTruncations.map((h) => `line ${h.line} ("${h.text}")`).join(", ");
    lines.push(
      `${parsed.headingTruncations.length} heading(s) found inside what should be one contiguous Active sessions table (${fileLabel}): ${at} -- the block was truncated, fix the ledger`
    );
  }
  if (parsed.stateColumnMissing) {
    lines.push(
      `Active sessions table (${fileLabel}) has neither a State nor a Status column -- no machine-readable liveness signal exists for any row`
    );
  }
  if (parsed.headingInFence) {
    lines.push(
      `the '## Active sessions' heading (${fileLabel}) was matched somewhere an unclosed code fence makes ambiguous -- verify by hand`
    );
  }

  if (!control.ran) {
    lines.push(`ACCOUNTING CONTROL COULD NOT RUN (${fileLabel}): ${control.reason}`);
  } else if (!control.ok) {
    lines.push(
      `ACCOUNTING MISMATCH (${fileLabel}): parser accounted for ${control.accountedTotal} '|' line(s), the control independently counted ${control.pipeCount} between line ${control.spanStartLine} and line ${control.spanEndLine} ('${control.landmarkTitle}') -- rows may be missing or duplicated, fix the ledger`
    );
  }

  if (strayRows && strayRows.length > 0) {
    const at = strayRows.map((r) => r.line).join(", ");
    lines.push(
      `${strayRows.length} stray claim-shaped row(s) found OUTSIDE the recognized Active sessions table (${fileLabel}, lines ${at}) -- a landmark-titled heading may be masking real claim rows, fix the ledger`
    );
  }

  return { untrustworthy: lines.length > 0, lines };
}

// The 24h stale-clear rule reads a ROW ("has this session's Last update cell gone quiet"), never
// a COUNT. When a ledger's Active sessions parse is untrustworthy, the row that would prove or
// disprove staleness for the affected claim(s) may not even be in the parsed set -- silence from
// the stale-claims line proves nothing. Suspending it (rather than printing it caveated) is
// deliberate: the step-3 contract's whole rationale is that leaving stale advice printed next to
// an untrustworthy-parse warning is itself the harm, because a session under time pressure reads
// the actionable line and skips the prose above it.
export function staleClearSuspensionNotice(fileLabel) {
  return (
    `STALE-CLEAR SUSPENDED (${fileLabel}): the Active sessions parse for this ledger is not fully ` +
    "trustworthy this run (see warnings above). Do NOT clear any claim in this ledger on the 24h " +
    "stale rule until a human re-reads the raw table -- a row can be missing from this parse " +
    "entirely, and the absence of a stale-claims line here is not evidence every claim is fresh."
  );
}

// findOverlaps only sees rows that made it into `sessions`; a missing row's write-set is
// invisible to it. When the parse is untrustworthy, an overlap check against this ledger can
// under-report but never over-report, so its silence is not proof of safety.
export function overlapLowerBoundNotice(fileLabel) {
  return (
    `OVERLAP CHECK IS A LOWER BOUND ONLY (${fileLabel}): rows may be missing from this parse, so ` +
    "the absence of an OVERLAP WARNING here is NOT evidence that no overlap exists."
  );
}
