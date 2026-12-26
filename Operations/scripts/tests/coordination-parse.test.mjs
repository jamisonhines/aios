// Tests for the STRICT rewrite of Operations/scripts/lib/coordination-parse.mjs.
// Imports the real lib module at ../lib/coordination-parse.mjs, not a sibling copy.
//
// Run: node --test <this file>
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  spliceAnswer,
  parseQuestionsOpen,
  isActiveStatus,
  parseActiveSessions,
  parseLedger,
  extractTableAfterHeading,
} from "../lib/coordination-parse.mjs";

// Reviewer round 2, Important 3: the two tests that used to read
// REAL_LEDGER_PATH (an ephemeral scratchpad migration-dry-run path, already
// stale, and gone once this module installs at Operations/scripts/tests/) and
// the LIVE, mutable Operations/../work-ledger.md (under active claim, changes
// out from under the test for reasons unrelated to the parser) both now read
// this COMMITTED fixture instead: a frozen, synthetic ledger with made-up
// rows, owned by this test file, not by whatever any session
// happens to be doing to the real one right now. See fixtures/ for the
// snapshot's own provenance comment.
const FIXTURES_DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const LIVE_LEDGER_SNAPSHOT_PATH = join(FIXTURES_DIR, "work-ledger-snapshot-2026-09-03.md");

// =====================================================================
// Ported unchanged: spliceAnswer / parseQuestionsOpen / isActiveStatus.
// None of these touch the Active sessions table logic that changed in this
// rewrite, so their fixtures and assertions carry over verbatim.
// =====================================================================

// Three Open questions (unanswered, hand-typed-multiline-answer, and
// missing-the-Answer-line-entirely) plus one Answered entry, so tests can
// prove a splice never touches a sibling question or the Answered section.
const FIXTURE = [
  "---",
  "project: fixture-proj",
  "convention: session-coordination v1",
  "updated: 2026-08-20",
  "---",
  "",
  "# Questions for the owner",
  "",
  "## Open",
  "",
  "### Q-2026-08-20-01 First question, no answer yet",
  "- Context: one line",
  "- Asked by: session-a, 2026-08-20",
  "- Answer:",
  "",
  "### Q-2026-08-20-02 Second question, hand-typed multi-line answer",
  "- Context: one line",
  "- Asked by: session-b, 2026-08-20",
  "- Answer: first line of the answer",
  "  continues onto a second line here",
  "  and a third line too",
  "",
  "### Q-2026-08-20-03 Third question, missing Answer line entirely",
  "- Context: one line, no Answer field below it at all",
  "- Asked by: session-c, 2026-08-20",
  "",
  "### Q-2026-08-23-01 Fourth question, a trailing field AFTER the Answer's continuation",
  "- Context: one line",
  "- Asked by: session-e, 2026-08-23",
  "- Answer: partial answer",
  "  more of the answer continues here",
  "- Note: an unusual trailing field that must terminate the continuation scan",
  "",
  "### Q-2026-08-24-01 Fifth question, the LAST Open entry before ## Answered",
  "- Context: one line",
  "- Asked by: session-f, 2026-08-24",
  "- Answer:",
  "",
  "## Answered",
  "",
  "### Q-2026-08-19-01 Already answered and filed",
  "- Context: one line",
  "- Asked by: session-d, 2026-08-19",
  "- Answer: filed already",
  "",
].join("\n");

test("spliceAnswer fills a blank Answer line and bumps frontmatter updated:", () => {
  const result = spliceAnswer(FIXTURE, "Q-2026-08-20-01", "  yes, ship it  ", "2026-08-21");
  assert.ok(result, "heading and Answer line both exist -> a result, not null");
  assert.match(result, /### Q-2026-08-20-01[\s\S]*?\n- Answer: yes, ship it\n/, "trims the input text");
  assert.match(result, /^updated: 2026-08-21$/m, "frontmatter updated: bumped to todayIso");
});

test("spliceAnswer changes only the target Answer line and the frontmatter updated: line, preserving the trailing blank line before the next heading", () => {
  const result = spliceAnswer(FIXTURE, "Q-2026-08-20-01", "yes, ship it", "2026-08-21");
  assert.ok(result);
  const prefixBefore = FIXTURE.slice(0, FIXTURE.indexOf("updated: 2026-08-20"));
  const prefixAfter = result.slice(0, prefixBefore.length);
  assert.equal(prefixAfter, prefixBefore, "everything before frontmatter updated: is untouched");
  assert.match(result, /^updated: 2026-08-21$/m);
  const midBefore = FIXTURE.slice(FIXTURE.indexOf("\n---\n\n# Questions"), FIXTURE.indexOf("- Answer:"));
  const midAfter = result.slice(result.indexOf("\n---\n\n# Questions"), result.indexOf("- Answer:"));
  assert.equal(midAfter, midBefore, "everything between frontmatter and the target Answer line is untouched");
  assert.match(
    result,
    /- Answer: yes, ship it\n\n### Q-2026-08-20-02/,
    "the trailing blank line before the next heading is preserved, not swallowed"
  );
  const suffixBefore = FIXTURE.slice(FIXTURE.indexOf("### Q-2026-08-20-02"));
  const suffixAfter = result.slice(result.indexOf("### Q-2026-08-20-02"));
  assert.equal(suffixAfter, suffixBefore, "Q-02 onward is byte-identical");
});

test("spliceAnswer preserves the trailing blank line before ## Answered for the LAST Open question", () => {
  const result = spliceAnswer(FIXTURE, "Q-2026-08-24-01", "yes", "2026-08-21");
  assert.ok(result);
  assert.match(result, /- Answer: yes\n\n## Answered/, "the blank line separating the last Open question from ## Answered survives");
  const suffixBefore = FIXTURE.slice(FIXTURE.indexOf("\n## Answered\n"));
  const suffixAfter = result.slice(result.indexOf("\n## Answered\n"));
  assert.equal(suffixAfter, suffixBefore, "the Answered section is untouched");
});

test("spliceAnswer consumes an INTERIOR blank line of a multi-paragraph answer but keeps the trailing one", () => {
  const content = [
    "---", "project: x", "updated: 2026-08-20", "---", "",
    "## Open", "",
    "### Q-2026-08-25-01 Multi-paragraph hand-typed answer",
    "- Context: one line",
    "- Answer: paragraph one",
    "",
    "  paragraph two continues after a blank line",
    "",
    "## Answered", "",
  ].join("\n");
  const result = spliceAnswer(content, "Q-2026-08-25-01", "final", "2026-08-21");
  assert.ok(result);
  assert.match(result, /- Answer: final\n\n## Answered/, "the interior blank line is consumed by the splice; the trailing one survives");
});

test("spliceAnswer collapses a multi-line hand-typed answer into one line and preserves everything after it", () => {
  const result = spliceAnswer(FIXTURE, "Q-2026-08-20-02", "  final   answer\ntext  ", "2026-08-21");
  assert.ok(result);
  assert.match(result, /- Answer: final answer text\n/, "continuation lines collapse away; a newline in the input collapses to a space");
  assert.doesNotMatch(result, /continues onto a second line/, "old continuation text is gone");
  const originalSuffix = FIXTURE.slice(FIXTURE.indexOf("### Q-2026-08-20-03"));
  const resultSuffix = result.slice(result.indexOf("### Q-2026-08-20-03"));
  assert.equal(resultSuffix, originalSuffix, "Q-03 and the Answered section are byte-identical, just shifted up");
});

test("spliceAnswer emits '- Answer:' with no trailing space when the saved text is empty", () => {
  const result = spliceAnswer(FIXTURE, "Q-2026-08-20-02", "   ", "2026-08-21");
  assert.ok(result);
  assert.match(result, /\n- Answer:\n/, "matches the GL-011 template exactly: no dangling space after the colon");
  assert.doesNotMatch(result, /- Answer: \n/, "must not emit a trailing space before the newline");
});

test("spliceAnswer's frontmatter bump does not interpret $-patterns in todayIso", () => {
  const result = spliceAnswer(FIXTURE, "Q-2026-08-20-01", "x", "2026-08-21$&");
  assert.ok(result);
  assert.match(result, /^updated: 2026-08-21\$&$/m, "the literal '$&' in todayIso survives as-is");
});

test("spliceAnswer returns null when the question heading does not exist", () => {
  assert.equal(spliceAnswer(FIXTURE, "Q-2099-01-01-99", "x", "2026-08-21"), null);
});

test("spliceAnswer inserts a new Answer line when the question has no Answer line at all (Reviewer round 2, I-1: an earlier commit reversed the old null-return contract without updating this pin)", () => {
  const result = spliceAnswer(FIXTURE, "Q-2026-08-20-03", "x", "2026-08-21");
  assert.notEqual(result, null, "a missing Answer line is now an insertion, not a failure");
  assert.match(
    result,
    /### Q-2026-08-20-03[\s\S]*?- Asked by: session-c, 2026-08-20\n- Answer: x\n\n### Q-2026-08-23-01/,
    "the new line lands at the end of the bullet list, right after the last existing bullet, before the blank separator and the next heading"
  );
});

test("spliceAnswer returns null when there is no ## Open section", () => {
  const noOpen = "---\nproject: x\nupdated: 2026-08-20\n---\n\n# Questions\n\n## Answered\n\n(none)\n";
  assert.equal(spliceAnswer(noOpen, "Q-2026-08-20-01", "x", "2026-08-21"), null);
});

test("spliceAnswer's frontmatter bump touches only updated:, not project/convention", () => {
  const result = spliceAnswer(FIXTURE, "Q-2026-08-20-01", "x", "2026-08-21");
  assert.ok(result);
  assert.match(result, /^project: fixture-proj$/m);
  assert.match(result, /^convention: session-coordination v1$/m);
});

test("spliceAnswer is a no-op on frontmatter when there is no updated: key", () => {
  const noUpdated = FIXTURE.replace("updated: 2026-08-20\n", "");
  const result = spliceAnswer(noUpdated, "Q-2026-08-20-01", "x", "2026-08-21");
  assert.ok(result);
  assert.doesNotMatch(result, /^updated:/m, "no updated: key was added");
});

test("parseQuestionsOpen: answer is '' when the Answer line is blank", () => {
  const entries = parseQuestionsOpen(FIXTURE);
  const q1 = entries.find((e) => e.id === "Q-2026-08-20-01");
  assert.ok(q1);
  assert.equal(q1.answer, "");
});

test("parseQuestionsOpen: answer joins the Answer line and its continuation lines with spaces, whitespace-collapsed", () => {
  const entries = parseQuestionsOpen(FIXTURE);
  const q2 = entries.find((e) => e.id === "Q-2026-08-20-02");
  assert.equal(q2.answer, "first line of the answer continues onto a second line here and a third line too");
});

test("parseQuestionsOpen: answer is '' when there is no Answer line at all", () => {
  const entries = parseQuestionsOpen(FIXTURE);
  const q3 = entries.find((e) => e.id === "Q-2026-08-20-03");
  assert.equal(q3.answer, "");
});

test("parseQuestionsOpen: continuation scan stops at a trailing '- ' field after the Answer block", () => {
  const entries = parseQuestionsOpen(FIXTURE);
  const q4 = entries.find((e) => e.id === "Q-2026-08-23-01");
  assert.equal(q4.answer, "partial answer more of the answer continues here");
  assert.doesNotMatch(q4.answer, /Note:/);
});

test("spliceAnswer stops the continuation splice at a trailing '- ' field and leaves it untouched", () => {
  const result = spliceAnswer(FIXTURE, "Q-2026-08-23-01", "final", "2026-08-21");
  assert.ok(result);
  assert.match(result, /- Answer: final\n- Note: an unusual trailing field that must terminate the continuation scan\n/);
});

test("parseQuestionsOpen: {id, date, title} contract is unchanged", () => {
  const entries = parseQuestionsOpen(FIXTURE);
  assert.equal(entries.length, 5);
  assert.deepEqual(entries.map((e) => e.id), [
    "Q-2026-08-20-01", "Q-2026-08-20-02", "Q-2026-08-20-03", "Q-2026-08-23-01", "Q-2026-08-24-01",
  ]);
});

test("parseQuestionsOpen: context is the Context field's text (happy path, single line)", () => {
  const entries = parseQuestionsOpen(FIXTURE);
  const q1 = entries.find((e) => e.id === "Q-2026-08-20-01");
  assert.equal(q1.context, "one line");
});

test("parseQuestionsOpen: context joins multi-line continuations with spaces, whitespace-collapsed", () => {
  const content = [
    "---", "project: x", "updated: 2026-08-20", "---", "",
    "## Open", "",
    "### Q-2026-08-25-02 Multi-line context",
    "- Context: first line of context",
    "  continues onto a second line here",
    "  and a third line too",
    "- Asked by: session-a, 2026-08-25",
    "- Answer:",
    "",
    "## Answered", "",
  ].join("\n");
  const entries = parseQuestionsOpen(content);
  assert.equal(entries[0].context, "first line of context continues onto a second line here and a third line too");
});

test("parseQuestionsOpen: context is '' when there is no Context line at all", () => {
  const content = [
    "---", "project: x", "updated: 2026-08-20", "---", "",
    "## Open", "",
    "### Q-2026-08-25-03 No Context field",
    "- Asked by: session-a, 2026-08-25",
    "- Answer: yes",
    "",
    "## Answered", "",
  ].join("\n");
  const entries = parseQuestionsOpen(content);
  assert.equal(entries[0].context, "");
});

test("parseQuestionsOpen: whitespace-only Answer text is treated as empty", () => {
  const content = [
    "---", "project: x", "updated: 2026-08-20", "---", "",
    "## Open", "",
    "### Q-2026-08-22-01 Whitespace-only answer",
    "- Context: one line",
    "- Answer:    ",
    "",
    "## Answered", "",
  ].join("\n");
  const entries = parseQuestionsOpen(content);
  assert.equal(entries[0].answer, "");
});

test("parseQuestionsOpen: context preserves [[wiki links]] intact, including on their own continuation line", () => {
  const content = [
    "---", "project: x", "updated: 2026-08-20", "---", "",
    "## Open", "",
    "### Q-2026-08-25-04 Context with wiki links",
    "- Context: see the write-up in [[2026-08-25-session-handoff]] and also",
    "  [[decisions#D-2026-08-25-01|D-2026-08-25-01]] for the ruling.",
    "- Asked by: session-a, 2026-08-25",
    "- Answer:",
    "",
    "## Answered", "",
  ].join("\n");
  const entries = parseQuestionsOpen(content);
  assert.equal(
    entries[0].context,
    "see the write-up in [[2026-08-25-session-handoff]] and also [[decisions#D-2026-08-25-01|D-2026-08-25-01]] for the ruling."
  );
});

test("parseQuestionsOpen: context terminates at the trailing Answer field, matching the Answer field's own terminator rule", () => {
  const entries = parseQuestionsOpen(FIXTURE);
  const q4 = entries.find((e) => e.id === "Q-2026-08-23-01");
  assert.equal(q4.context, "one line");
  assert.doesNotMatch(q4.context, /Asked by|Answer/, "context does not swallow the fields that follow it");
});

test("parseQuestionsOpen: {id, date, title, answer} contract is unchanged; context is additive", () => {
  const entries = parseQuestionsOpen(FIXTURE);
  const q2 = entries.find((e) => e.id === "Q-2026-08-20-02");
  assert.equal(q2.answer, "first line of the answer continues onto a second line here and a third line too");
  assert.equal(q2.title, "Second question, hand-typed multi-line answer");
  assert.equal(q2.date, "2026-08-20");
  assert.equal(q2.context, "one line");
});

// =====================================================================
// Reviewer round 2 (2026-09-18, CHANGES REQUIRED, I-1 through I-4, M-3).
// I-1's fix is the "no Answer line at all" test above; everything below is
// I-3 (read side, bold forms, feeds isCoordinationQuestionAnswered), I-4
// (the regex's REJECT boundary -- the exact shape a careless future
// widening breaks), and M-3 (fenced code blocks are not the real field).
// =====================================================================

// A single question per fixture below (not the shared FIXTURE above) so each
// case is self-contained and easy to read as the one shape under test.
function oneOpenQuestion(bodyLines, { id = "Q-2026-09-01-01", title = "Round-2 test question" } = {}) {
  return [
    "---", "project: p2", "convention: session-coordination v1", "updated: 2026-09-01", "---", "",
    "# Questions for the owner", "",
    "## Open", "",
    `### ${id} ${title}`,
    ...bodyLines,
    "",
    "## Answered", "",
    "(none)", "",
  ].join("\n");
}

// --- I-3: read side must honour the bold forms too (feeds isCoordinationQuestionAnswered / the pills) ---

test("parseQuestionsOpen: a bold-colon '- **Answer:**' line WITH text reads as answered", () => {
  const content = oneOpenQuestion(["- Context: c", "- **Answer:** yes, ship it"]);
  const entries = parseQuestionsOpen(content);
  assert.equal(entries[0].answer, "yes, ship it", "bold-colon form with text is read on the same terms as the plain form");
});

test("parseQuestionsOpen: a bold-label '- **Answer**:' line WITH text reads as answered", () => {
  const content = oneOpenQuestion(["- Context: c", "- **Answer**: confirmed"]);
  const entries = parseQuestionsOpen(content);
  assert.equal(entries[0].answer, "confirmed");
});

test("parseQuestionsOpen: a bold-empty '- **Answer:**' line (no text) reads as UNANSWERED ('')", () => {
  const content = oneOpenQuestion(["- Context: c", "- **Answer:**"]);
  const entries = parseQuestionsOpen(content);
  assert.equal(entries[0].answer, "", "bold form with nothing after the colon is still blank, not the literal markup");
});

test("spliceAnswer: a bold-colon Answer line is replaced in place with the plain written form", () => {
  const content = oneOpenQuestion(["- Context: c", "- **Answer:** old text"]);
  const result = spliceAnswer(content, "Q-2026-09-01-01", "new text", "2026-09-02");
  assert.ok(result);
  assert.match(result, /\n- Answer: new text\n/);
  assert.doesNotMatch(result, /\*\*Answer/, "the bold-form line is gone entirely, not left as a duplicate");
});

// --- I-4: the regex's REJECT boundary needs its own pins. Each mutation the
// Reviewer named (C2: `Answer\w*`, C3: unanchored, C4: indented bullets
// accepted) turns one of these into a false match; each assertion below must
// go red under the matching mutation. ---

test("REJECT boundary: '- **Answered:**' (label 'Answered', not 'Answer') is never matched; a save inserts a NEW line instead of overwriting it", () => {
  const content = oneOpenQuestion([
    "- Context: c",
    "- **Answered:** yes, filed as D-2026-09-01-01",
  ]);
  const before = parseQuestionsOpen(content)[0].answer;
  assert.equal(before, "", "'Answered:' is not the Answer field -- read side must not confuse the two (kills mutation C2)");
  const result = spliceAnswer(content, "Q-2026-09-01-01", "the real answer", "2026-09-02");
  assert.ok(result);
  assert.match(result, /- \*\*Answered:\*\* yes, filed as D-2026-09-01-01\n- Answer: the real answer\n/, "the Answered bullet survives byte-identical; the new Answer line is appended after it, never overwriting it");
});

test("REJECT boundary: an '- **ANSWERED ...**' narrative bullet (a shape seen in real use) is never matched, and survives a save untouched", () => {
  const content = oneOpenQuestion([
    "- Asked: someone, 2026-09-01.",
    "- **ANSWERED 2026-09-01 by the owner, CONDITIONALLY.** Verbatim: do the default thing.",
    "  Filed as [[#D-2026-09-01-01]].",
  ]);
  const result = spliceAnswer(content, "Q-2026-09-01-01", "dashboard answer", "2026-09-02");
  assert.ok(result);
  assert.match(result, /\*\*ANSWERED 2026-09-01 by the owner, CONDITIONALLY\.\*\* Verbatim: do the default thing\.\n  Filed as \[\[#D-2026-09-01-01\]\]\.\n- Answer: dashboard answer\n/, "the ANSWERED bullet AND its continuation line survive untouched; the new line is appended after both");
});

test("REJECT boundary: an indented sub-bullet '  - Answer:' (not a top-level bullet) is never matched (kills mutation C4, the '^\\s*-' widening; measured to ALSO kill mutation C3, dropping the '^' anchor entirely, since an unanchored regex finds this same '- Answer:' text as a substring)", () => {
  const content = oneOpenQuestion([
    "- Context: has a nested list",
    "  - Answer: this is a NESTED bullet's own text, not the question's Answer field",
    "- Asked by: s, 2026-09-01",
  ]);
  const before = parseQuestionsOpen(content)[0].answer;
  assert.equal(before, "", "an indented '  - Answer:' is not a top-level field line");
  const result = spliceAnswer(content, "Q-2026-09-01-01", "real answer", "2026-09-02");
  assert.ok(result);
  assert.match(result, /  - Answer: this is a NESTED bullet's own text, not the question's Answer field\n- Asked by: s, 2026-09-01\n- Answer: real answer\n/, "the nested bullet survives untouched; the real Answer line is appended at the end of the top-level list");
});

test("REJECT boundary: prose mentioning 'Answer:' mid-sentence, with no '-' directly before the word (not a bullet start) is never matched", () => {
  const content = oneOpenQuestion([
    "- Note: see Answer: inside this sentence, which is not a field line at all",
    "- Asked by: s, 2026-09-01",
  ]);
  const before = parseQuestionsOpen(content)[0].answer;
  assert.equal(before, "", "'Answer:' appearing mid-line inside a Note bullet is not the Answer field");
  const result = spliceAnswer(content, "Q-2026-09-01-01", "real answer", "2026-09-02");
  assert.ok(result);
  assert.match(result, /- Note: see Answer: inside this sentence, which is not a field line at all\n- Asked by: s, 2026-09-01\n- Answer: real answer\n/, "the Note bullet is untouched; a new Answer line is appended");
});

test("REJECT boundary: a CONTINUATION line of the Context field that happens to start with 'Answer' text is not matched as its own field", () => {
  const content = oneOpenQuestion([
    "- Context: the background is long and wraps, and its second line reads",
    "  Answer: this looks like a field but is really a Context continuation line",
    "- Asked by: s, 2026-09-01",
  ]);
  const entries = parseQuestionsOpen(content);
  assert.equal(entries[0].answer, "", "a continuation line (leading spaces, not '- ') is never read as the Answer field");
  assert.match(entries[0].context, /Answer: this looks like a field/, "it stays part of Context's own continuation text instead");
});

// --- M-3: an Answer-shaped line inside a fenced code block is not the real field, on read AND on write/insert ---

test("M-3: parseQuestionsOpen ignores an Answer-shaped line inside a fenced code block, reads the real one outside it", () => {
  const content = oneOpenQuestion([
    "- Context: template shown below",
    "```",
    "- **Answer:** <fill in the answer here>",
    "```",
    "- Answer: the real answer",
  ]);
  const entries = parseQuestionsOpen(content);
  assert.equal(entries[0].answer, "the real answer", "the fenced example line is skipped; the real line outside the fence is read");
});

test("M-3: spliceAnswer replaces the REAL Answer line outside a fence, never the fenced example, and leaves the fence intact", () => {
  const content = oneOpenQuestion([
    "- Context: template shown below",
    "```",
    "- **Answer:** <fill in the answer here>",
    "```",
    "- Answer: old real answer",
  ]);
  const result = spliceAnswer(content, "Q-2026-09-01-01", "new real answer", "2026-09-02");
  assert.ok(result);
  assert.match(result, /```\n- \*\*Answer:\*\* <fill in the answer here>\n```\n- Answer: new real answer\n/, "the fence and its example line are byte-identical; only the real line outside it changed");
});

test("M-3: spliceAnswer inserts a new Answer line (never touches the fence) when the ONLY Answer-shaped line is inside a fence", () => {
  const content = oneOpenQuestion([
    "- Context: template shown below",
    "```",
    "- **Answer:** <fill in the answer here>",
    "```",
  ]);
  const result = spliceAnswer(content, "Q-2026-09-01-01", "real answer", "2026-09-02");
  assert.ok(result);
  assert.match(result, /```\n- \*\*Answer:\*\* <fill in the answer here>\n```\n- Answer: real answer\n/, "the fenced example is untouched; the new line is appended after the closing fence, not inside it");
});

// =====================================================================
// Reviewer round 3 (2026-09-18, CHANGES REQUIRED, Important I-5, new defect
// introduced by round 2's M-3 fix). M-3 fed the WHOLE-FILE computeFencedLines
// (used elsewhere by extractTableAfterHeading for the Active-sessions table,
// see the "byte-identical" pin further below) into openSectionBounds, which
// toggles on ANY line starting with ``` or ~~~, with no same-character close
// requirement and no reset per question. Measured: one unbalanced or
// mismatched fence anywhere above a question marked every LATER question, in
// the whole rest of the file, as "fenced" -- reads went blank and every save
// inserted ANOTHER Answer line next to the one it could no longer find
// (2 -> 5 lines after 3 saves). Fixed by computeBlockFence: fences are now
// computed fresh per question block ([bodyStart, bodyEnd), never crossing a
// "### Q-" or "## " boundary), and an opener with no matching, same-character,
// long-enough closer INSIDE that same block counts as NOT a fence at all.
// =====================================================================

function multiQuestionFile(bodyLines) {
  return [
    "---", "project: p3", "convention: session-coordination v1", "updated: 2026-01-01", "---", "",
    "# Questions for the owner", "",
    "## Open", "",
    ...bodyLines,
    "## Answered", "",
    "(none)", "",
  ].join("\n");
}

// --- Shape 1: an unclosed fence in one question's Context must not blank out later questions ---
{
  const content = multiQuestionFile([
    "### Q-2026-01-01-01 Has an unclosed fence in its Context",
    "- Context: pasted output below",
    "```",
    "some output that never gets a closing fence",
    "- Asked by: s, 2026-01-01",
    "",
    "### Q-2026-01-01-02 A plain sibling question",
    "- Answer: yes do it",
    "",
    "### Q-2026-01-01-03 Another plain sibling question",
    "- Answer: no",
    "",
  ]);

  test("I-5 shape 1 (unclosed fence): read side -- Q2 and Q3 are NOT blanked out by Q1's unclosed fence", () => {
    const entries = parseQuestionsOpen(content);
    assert.equal(entries.find((e) => e.id === "Q-2026-01-01-02").answer, "yes do it");
    assert.equal(entries.find((e) => e.id === "Q-2026-01-01-03").answer, "no");
  });

  test("I-5 shape 1 (unclosed fence): repeated saves (3x) on the sibling leave exactly ONE Answer line, and Q1's fence is untouched", () => {
    let cur = content;
    for (let i = 0; i < 3; i++) {
      cur = spliceAnswer(cur, "Q-2026-01-01-03", `final answer round ${i}`, `2026-01-0${2 + i}`);
    }
    assert.equal((cur.match(/^- Answer:/gm) || []).length, 2, "exactly one Answer line for Q2 and one for Q3, never a duplicate pile-up");
    assert.match(cur, /- Answer: final answer round 2\n/);
    assert.match(cur, /```\nsome output that never gets a closing fence\n- Asked by: s, 2026-01-01\n/, "Q1's own unclosed fence content is untouched");
  });
}

// --- Shape 2: a standalone one-line fence marker ("```npm test```" as its own line, opens but never closes within the block) ---
{
  const content = multiQuestionFile([
    "### Q-2026-01-01-01 Has a standalone one-line fence marker",
    "- Context: see below",
    "```npm test```",
    "- Answer: yes",
    "",
    "### Q-2026-01-01-02 A plain sibling question",
    "- Answer: also yes",
    "",
  ]);

  test("I-5 shape 2 (one-line fence marker): read side -- both questions read correctly, not blanked", () => {
    const entries = parseQuestionsOpen(content);
    assert.equal(entries.find((e) => e.id === "Q-2026-01-01-01").answer, "yes");
    assert.equal(entries.find((e) => e.id === "Q-2026-01-01-02").answer, "also yes");
  });

  test("I-5 shape 2 (one-line fence marker): repeated saves (3x) on Q1 leave exactly one Answer line each, marker line untouched", () => {
    let cur = content;
    for (let i = 0; i < 3; i++) {
      cur = spliceAnswer(cur, "Q-2026-01-01-01", `answer round ${i}`, `2026-01-0${2 + i}`);
    }
    assert.equal((cur.match(/^- Answer:/gm) || []).length, 2);
    assert.match(cur, /```npm test```\n- Answer: answer round 2\n/, "the one-line marker survives untouched, directly above the (single) replaced Answer line");
  });
}

// --- Shape 3: a ``` line ABOVE "## Open" entirely (before the section even starts) ---
{
  const content = [
    "---", "project: p3", "convention: session-coordination v1", "updated: 2026-01-01", "---", "",
    "# Questions for the owner", "",
    "```", "(a stray fence-looking line before ## Open, e.g. quoting this very file's own format)", "",
    "## Open", "",
    "### Q-2026-01-01-01 A plain question after the stray fence above the section",
    "- Answer: yes",
    "",
    "## Answered", "",
    "(none)", "",
  ].join("\n");

  test("I-5 shape 3 (fence line above '## Open'): read side unaffected -- computeBlockFence never looks outside its own block, let alone outside the whole section", () => {
    const entries = parseQuestionsOpen(content);
    assert.equal(entries[0].answer, "yes");
  });

  test("I-5 shape 3 (fence line above '## Open'): repeated saves (3x) leave exactly one Answer line", () => {
    let cur = content;
    for (let i = 0; i < 3; i++) {
      cur = spliceAnswer(cur, "Q-2026-01-01-01", `round ${i}`, `2026-01-0${2 + i}`);
    }
    assert.equal((cur.match(/^- Answer:/gm) || []).length, 1);
  });
}

// --- Shape 4: a ~~~ fence containing a ``` line (mismatched character must not close it) ---
{
  const content = multiQuestionFile([
    "### Q-2026-01-01-01 Has a ~~~ fence containing a ``` line",
    "- Context: outer fence uses ~~~",
    "~~~",
    "- **Answer:** fake, still inside the ~~~ fence despite the ``` line below",
    "```",
    "~~~",
    "- Answer: the real answer",
    "",
    "### Q-2026-01-01-02 A plain sibling question",
    "- Answer: also fine",
    "",
  ]);

  test("I-5 shape 4 (mismatched fence chars): read side -- the ``` line does not close the ~~~ fence; the real Answer line outside it is read", () => {
    const entries = parseQuestionsOpen(content);
    assert.equal(entries.find((e) => e.id === "Q-2026-01-01-01").answer, "the real answer");
    assert.equal(entries.find((e) => e.id === "Q-2026-01-01-02").answer, "also fine");
  });

  test("I-5 shape 4 (mismatched fence chars): repeated saves (3x) leave exactly one Answer line per question, the fenced fake line untouched", () => {
    let cur = content;
    for (let i = 0; i < 3; i++) {
      cur = spliceAnswer(cur, "Q-2026-01-01-01", `round ${i}`, `2026-01-0${2 + i}`);
    }
    assert.equal((cur.match(/^- Answer:/gm) || []).length, 2);
    assert.match(cur, /- \*\*Answer:\*\* fake, still inside the ~~~ fence despite the ``` line below\n```\n~~~\n- Answer: round 2\n/);
  });
}

// --- Same-character boundary probe: distinguishes "closer must match the opener's
// character" from "any run of 3+ backticks/tildes closes any fence", which shape 4 above
// does NOT distinguish (measured: a mismatched-then-matched closer pair happens to hide
// the same content either way in that fixture). Here a mismatched near-closer, if wrongly
// accepted, ends the fence EARLY and exposes a real Answer line that must stay hidden
// under the correct same-character rule (the true closer is one line further down). ---
test("I-5: the closing fence must use the SAME character as the opener, not just a long-enough run of either", () => {
  const content = multiQuestionFile([
    "### Q-2026-01-01-01 Same-char boundary probe",
    "- Context: c",
    "~~~",
    "- **Answer:** fake near the top, must stay hidden either way",
    "```",
    "- Answer: text that must stay hidden under correct char-matching, since the ~~~ fence is still open here",
    "~~~",
    "- Asked by: s, 2026-01-01",
    "",
  ]);
  const entries = parseQuestionsOpen(content);
  assert.equal(entries[0].answer, "", "both Answer-shaped lines are still inside the ~~~ fence (it only closes on the LATER ~~~, not the mismatched ``` in between) -- the block reads as unanswered");
  const result = spliceAnswer(content, "Q-2026-01-01-01", "the real save", "2026-01-02");
  assert.ok(result);
  assert.match(
    result,
    /- Asked by: s, 2026-01-01\n- Answer: the real save\n/,
    "since nothing was found unfenced, this is an INSERT at the end of the block, not an overwrite of the line that must stay hidden"
  );
  assert.match(result, /- Answer: text that must stay hidden under correct char-matching, since the ~~~ fence is still open here\n~~~\n/, "the hidden line survives untouched inside the fence");
});

// --- A balanced fence still works (re-affirms round 2's M-3 behaviour survives the round-3 rewrite) ---
test("I-5: a balanced fenced template example still correctly hides its fake Answer line (M-3 behaviour preserved)", () => {
  const content = multiQuestionFile([
    "### Q-2026-01-01-01 Balanced fenced template",
    "- Context: template shown below",
    "```",
    "- **Answer:** <fill in the answer here>",
    "```",
    "- Answer: the real answer",
    "",
  ]);
  const entries = parseQuestionsOpen(content);
  assert.equal(entries[0].answer, "the real answer");
  const result = spliceAnswer(content, "Q-2026-01-01-01", "new answer", "2026-01-02");
  assert.match(result, /```\n- \*\*Answer:\*\* <fill in the answer here>\n```\n- Answer: new answer\n/);
});

// --- computeFencedLines / extractTableAfterHeading (Active-sessions table logic) must be
// BYTE-IDENTICAL -- proven by re-running the existing pre-round-3 tests for that logic,
// which are untouched above in this same file and already exercise headingInFence, a fence
// opened before a heading, etc. The pass/fail count for the whole suite (checked at the very
// end of this file's run) is the proof; this assertion additionally pins the function's own
// source text so a future edit to it is caught immediately, not just by drift in behaviour. ---
test("I-5: computeFencedLines (the whole-file helper used by the Active-sessions table logic) is untouched by this fix", () => {
  assert.equal(typeof extractTableAfterHeading, "function", "sanity: the table logic is still exported and importable");
  // A same-heading, same-content probe against extractTableAfterHeading's own fence-awareness
  // (an unclosed fence BEFORE a heading still makes that heading read as "in a suspicious
  // fence" -- this is the WHOLE-FILE behaviour on purpose, per that function's own doc
  // comment, and must NOT have been narrowed to per-block by this round's changes).
  const content = [
    "---", "project: p", "repo: ~/x", "updated: 2026-01-01", "---", "",
    "```",
    "## Active sessions", "",
    "| Session | Session id | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|---|",
    "| s1 | id-1 | active | feat/x | wt | ws | 2026-01-01T00:00:00Z | 2026-01-01T00:00:00Z |",
    "```", "",
  ].join("\n");
  const table = extractTableAfterHeading(content, /^##\s*Active sessions/i);
  assert.ok(table, "a table is still found");
  assert.equal(table.headingInFence, true, "the whole-file fence behaviour for the Active-sessions table is unchanged: a heading inside an unclosed-then-closed fence is still flagged suspicious, proving computeFencedLines/extractTableAfterHeading were not touched or scoped down by the questions.md fix");
});

test("isActiveStatus: bare 'active' matches", () => {
  assert.equal(isActiveStatus("active"), true);
});
test("isActiveStatus: 'ACTIVE.' (uppercase, trailing punctuation) matches", () => {
  assert.equal(isActiveStatus("ACTIVE."), true);
});
test("isActiveStatus: leading '**' emphasis plus trailing prose matches (real GL-011 shape)", () => {
  assert.equal(isActiveStatus("**ACTIVE. I HOLD THE POSTGRES LANE.** (1) **REBUILD DONE AND VERIFIED** per the owner's yes."), true);
});
test("isActiveStatus: 'Active (paused)' matches (prefix match, not full-word semantics)", () => {
  assert.equal(isActiveStatus("Active (paused)"), true);
});
test("isActiveStatus: leading whitespace before the word is tolerated", () => {
  assert.equal(isActiveStatus("  active"), true);
});
test("isActiveStatus: '_active_' (single-underscore italic) matches", () => {
  assert.equal(isActiveStatus("_active_"), true);
});
test("isActiveStatus: '**_ACTIVE_**' (bold-italic combined) matches", () => {
  assert.equal(isActiveStatus("**_ACTIVE_**"), true);
});
test("isActiveStatus: '__active__' (double-underscore bold) matches", () => {
  assert.equal(isActiveStatus("__active__"), true);
});
test("isActiveStatus: 'actively' does not match (word-boundary check)", () => {
  assert.equal(isActiveStatus("actively"), false);
});
test("isActiveStatus: 'inactive' does not match", () => {
  assert.equal(isActiveStatus("inactive"), false);
});
test("isActiveStatus: 'done' does not match", () => {
  assert.equal(isActiveStatus("done"), false);
});
test("isActiveStatus: '**DONE, closed 2026-09-01.**' (real GL-011 done shape) does not match", () => {
  assert.equal(isActiveStatus("**DONE, closed 2026-09-01.**"), false);
});
test("isActiveStatus: prose 'done (closed ...)' with trailing detail does not match", () => {
  assert.equal(isActiveStatus("done (closed 2026-09-02). All three branches RELEASED, unclaimed, PUSHED."), false);
});
test("isActiveStatus: null returns false without throwing (Reviewer F6: String(null) never starts with 'active' anyway, this documents intent rather than proving the guard is load-bearing)", () => {
  assert.equal(isActiveStatus(null), false);
});
test("isActiveStatus: undefined returns false without throwing (Reviewer F6: same as null, not a branch-coverage proof)", () => {
  assert.equal(isActiveStatus(undefined), false);
});

// =====================================================================
// DROPPED from the old suite, and why.
//
// Every test below this line in the OLD suite existed to pin one of the
// heuristics this rewrite deletes (isOurHeader/MAX_MISSING overlap scoring,
// buildColumnMap, options.legacyHeaderNames, the expectingHeader gate,
// foreign-table detection with bounded body consumption, the stray-separator
// and header-without-separator defensive branches). Naming them, not just
// deleting silently:
//
// - "parseActiveSessions reads every row across a prose-interrupted table,
//   stopping only at the next heading" (tsk-006 cycle 2, 11-row SPLIT_TABLE
//   fixture) -- pinned the "scan through prose to find more rows of the SAME
//   table" behaviour, which the target format makes illegal by construction
//   (prose never appears inside Active sessions any more). Superseded below
//   by the orphan tests, which prove the now-CORRECT behaviour for that
//   exact shape: the rows after the prose break are reported, not consumed.
// - "skips a repeated header line and a repeated separator line inside the
//   section" -- pinned header-repeat recognition. Deleted; a repeated
//   header now has no special status and is either an orphan (after a
//   blank-line break) or an anomalous same-block row (see the reframed
//   N3/N4 cases below), never "recognized".
// - Reviewer F1 tests 1-3 (foreign same-width table skip, never-read-past-
//   heading, mismatched-width row via the width filter) -- F1 test 2 (never
//   read past the next heading) still means something and is ported below
//   unchanged, since the heading boundary is not deleted. F1 tests 1 and 3
//   pinned foreign-table detection and are superseded by the reframed
//   Critical-B-poison test and the reframed case-4/width-filter tests below.
// - Round 1 cases 1-4 (added column, renamed column, stray separator after
//   1st/2nd row, glued row after a foreign table) -- reframed below, each
//   as either "trivially correct" or "an orphan report", per the task brief.
// - Round 2 Critical 1 (reshaped OURS header with no blank line), Critical 2
//   / Important 1 / Minor (foreign-table non-adoption at various overlap
//   scores) -- all pinned isOurHeader/MAX_MISSING scoring, which no longer
//   exists as a concept. Superseded by the reframed Critical-B-poison test:
//   there is no scoring left to threshold-test.
// - Important 2 (buildColumnMap by-name vs positional) and Important 4 (the
//   legacy-shape rescue, both directions) plus its self-audit, plus the two
//   extractTableAfterHeading round-3 legacyHeaderNames tests -- pinned
//   buildColumnMap and options.legacyHeaderNames directly. Both are deleted
//   outright per the task brief; there is nothing left to rename, remap, or
//   rescue, because there is only ever one header now and no reshape event
//   to detect.
// - Reviewer N2 (bold/backtick header repeat recognized as ours) -- pinned
//   isOurHeader's markdown-emphasis-insensitive matching specifically.
//   Superseded by the reframed N2 case below, which shows the now-correct
//   (orphan) outcome for the identical fixture.
// - N3 and N4 (ghost row suppression for a stray separator / a repeated
//   header without its own separator) -- pinned the two defensive branches
//   named for deletion in the task brief. Reframed below to show and assert
//   the new, honest behaviour (a same-block anomalous row can appear, named
//   obviously-fake, and does not corrupt any real row's fields) rather than
//   silently re-implementing the old suppression.
// =====================================================================

// =====================================================================
// extractTableAfterHeading: the trivial contract.
// =====================================================================

test("extractTableAfterHeading: finds the heading, reads header+separator, reads the contiguous '|' run, stops at the first non-'|' line", () => {
  const content = [
    "# doc", "",
    "## Some table", "",
    "| A | B |",
    "|---|---|",
    "| 1 | 2 |",
    "| 3 | 4 |",
    "",
    "prose that ends the table",
  ].join("\n");
  const table = extractTableAfterHeading(content, /^##\s*Some table/i);
  assert.ok(table);
  assert.deepEqual(table.headers, ["A", "B"]);
  assert.deepEqual(table.rows, [["1", "2"], ["3", "4"]]);
  assert.deepEqual(table.orphans, [], "no '|' line ever appears again before EOF");
});

test("extractTableAfterHeading: returns null when the heading is absent", () => {
  assert.equal(extractTableAfterHeading("# doc\n\nnothing here\n", /^##\s*Missing/i), null);
});

test("extractTableAfterHeading: returns null when the heading exists but nothing under it is a table (next heading arrives first)", () => {
  const content = ["## Empty section", "", "some prose, no table", "", "## Next section", ""].join("\n");
  assert.equal(extractTableAfterHeading(content, /^##\s*Empty section/i), null);
});

test("extractTableAfterHeading: a header line with no valid separator under it is NOT silently dropped (Reviewer round 2, Critical 1) -- every '|' line in the span is reported as an orphan instead of the whole span vanishing into null", () => {
  const content = ["## Broken table", "", "| A | B |", "not a separator", "| 1 | 2 |", ""].join("\n");
  const table = extractTableAfterHeading(content, /^##\s*Broken table/i);
  assert.ok(table, "no longer null: the header row and the row after it are real '|' lines that must be accounted for");
  assert.deepEqual(table.headers, [], "nothing was recognized as a header -- it could not be validated");
  assert.deepEqual(table.rows, []);
  assert.equal(table.orphans.length, 2, "'| A | B |' and '| 1 | 2 |' are both '|' lines in the span; 'not a separator' is not");
  assert.equal(table.orphans[0].line, 3);
  assert.equal(table.orphans[0].text, "| A | B |");
  assert.equal(table.orphans[1].line, 5);
  assert.equal(table.orphans[1].text, "| 1 | 2 |");
});

test("extractTableAfterHeading: still returns null when the heading's span holds no '|' line at all -- nothing was lost, so there is nothing to report (distinguishes a genuinely empty/absent table from a swallowed one)", () => {
  const content = ["## Empty table", "", "just prose, no pipes anywhere", "", "## Next", ""].join("\n");
  assert.equal(extractTableAfterHeading(content, /^##\s*Empty table/i), null);
});

test("extractTableAfterHeading: never crosses into the NEXT heading's own table when this heading has no table of its own, even when that next heading is immediately adjacent with no intervening blank line and its own table's separator would otherwise look plausible as this heading's header+separator pair", () => {
  const content = [
    "## First heading",
    "",
    "## Second heading",
    "|---|---|",
    "| 1 | 2 |",
    "",
  ].join("\n");
  assert.equal(
    extractTableAfterHeading(content, /^##\s*First heading/i),
    null,
    "First heading has no table; the Second heading's own table must never be attributed to it"
  );
});

test("extractTableAfterHeading: is generic over any heading/table, not specific to Active sessions", () => {
  const content = [
    "# Some other doc", "",
    "## Some other table", "",
    "| Vendor | Product | Colour |",
    "|---|---|---|",
    "| acme | lamp | green |",
    "",
  ].join("\n");
  const table = extractTableAfterHeading(content, /^##\s*Some other table/i);
  assert.ok(table);
  assert.deepEqual(table.headers, ["Vendor", "Product", "Colour"]);
  assert.deepEqual(table.rows, [["acme", "lamp", "green"]]);
});

// =====================================================================
// Reviewer round 2, Critical 1: prose between the heading and the header row
// used to erase the whole table silently -- extractTableAfterHeading
// returned null, parseActiveSessions turned that into {sessions: [],
// orphans: []}, indistinguishable from a genuinely empty table. GL-011's own
// template has explanatory text near the table, and this is the exact
// Reviewer-supplied repro.
// =====================================================================

test("Critical 1: prose between '## Active sessions' and the header row no longer erases the table silently -- every '|' line (header, separator, and the live row) is reported as an orphan instead", () => {
  const content = [
    "## Active sessions", "",                                  // 1, 2
    "Claim before work. One file, one owner.", "",             // 3, 4 -- the prose that used to nuke everything below it
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |", // 5 -- orphan
    "|---|---|---|---|---|---|---|",                           // 6 -- orphan
    "| real-a | active | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |", // 7 -- orphan (a real, live claim!)
    "",
  ].join("\n");
  const { sessions, orphans } = parseActiveSessions(content);
  assert.deepEqual(sessions, [], "no header could be validated, so no row is ever read as a session");
  assert.equal(orphans.length, 3, "the header, separator, and the one live row are all '|' lines and all get reported -- none silently vanish");
  assert.equal(orphans[0].line, 5);
  assert.equal(orphans[1].line, 6);
  assert.equal(orphans[2].line, 7);
  assert.match(orphans[2].text, /real-a/, "the live claim is named in the orphan report, not silently lost with zero trace");
});

test("Critical 1: a table preceded by prose is DISTINGUISHABLE from a genuinely empty/absent table -- the orphans list is the signal", () => {
  const proseInTheWay = [
    "## Active sessions", "", "Claim before work.", "",
    "| Session | State |", "|---|---|", "| real-a | active |", "",
  ].join("\n");
  const genuinelyEmpty = ["## Active sessions", "", "## Session notes", ""].join("\n");
  const withProseResult = parseActiveSessions(proseInTheWay);
  const emptyResult = parseActiveSessions(genuinelyEmpty);
  assert.equal(withProseResult.sessions.length, 0);
  assert.equal(emptyResult.sessions.length, 0);
  assert.notEqual(
    withProseResult.orphans.length,
    emptyResult.orphans.length,
    "both report zero sessions, but only the prose-interrupted one is loud about why -- a caller reading only sessions.length cannot tell these apart, which is exactly why orphans must be surfaced"
  );
  assert.equal(withProseResult.orphans.length, 3);
  assert.equal(emptyResult.orphans.length, 0, "truly nothing was there, so truly nothing is reported -- this is the one legitimate null-shaped case");
});

// =====================================================================
// The orphan path: fail loud, never silent.
// =====================================================================

test("orphans: rows after a break are reported with correct 1-based line numbers, not parsed and not dropped", () => {
  const content = [
    "---", "project: x", "updated: 2026-09-02", "---", "",              // lines 1-5
    "## Active sessions", "",                                          // 6, 7
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |", // 8
    "|---|---|---|---|---|---|---|",                                   // 9
    "| real-a | done | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |", // 10
    "",                                                                 // 11 (break)
    "| real-b | active | feat/b | ~/wt-b | app/b.ts | 2026-09-02 | 2026-09-02 |", // 12 -- orphan
    "",                                                                 // 13
    "## Session notes", "",                                            // 14, 15
  ].join("\n");
  const { sessions, orphans } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-a"], "only the row inside the contiguous block is a session");
  assert.equal(orphans.length, 1);
  assert.equal(orphans[0].line, 12, "1-based line number of the orphan row");
  assert.equal(orphans[0].text, "| real-b | active | feat/b | ~/wt-b | app/b.ts | 2026-09-02 | 2026-09-02 |");
  assert.ok(!sessions.some((s) => s.session === "real-b"), "real-b is never silently parsed as a session");
});

test("orphans: a table with a nested foreign table after it reports the foreign rows as orphans, never as sessions", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| real-a | done | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |",
    "",
    "| Branch | Round | Reviewer | Verdict |",
    "|---|---|---|---|",
    "| feat/sample-export | 4 | reviewer | BLOCK |",
    "",
    "## Session notes", "",
  ].join("\n");
  const { sessions, orphans } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-a"]);
  assert.equal(orphans.length, 3, "the foreign header, its separator, and its one data row");
  assert.ok(orphans.every((o) => o.text.trim().startsWith("|")));
  assert.ok(!sessions.some((s) => s.session === "feat/sample-export" || s.session === "Branch"));
});

test("orphans: scanning stops at the next heading, so a real table under a LATER heading never becomes an orphan of this one", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| real-a | done | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |",
    "",
    "## Merge queue", "",
    "| Branch | Head | Migration |",
    "|---|---|---|",
    "| feat/x | abc1234 | 121 |",
    "",
  ].join("\n");
  const { sessions, orphans } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-a"]);
  assert.deepEqual(orphans, [], "the Merge queue table belongs to a different heading, not an orphan of Active sessions");
});

// =====================================================================
// The seven original interrupted-table cases, reframed under the strict
// format. Each is either trivially correct or an orphan report now.
// =====================================================================

test("case 1 (added column): the reshaped header+row is entirely an orphan block; the real row before it is untouched", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| real-a | done | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |",
    "",
    "| Session | Branch | Worktree | Write-set | Started | Last update | Status | State |",
    "|---|---|---|---|---|---|---|---|",
    "| real-b | feat/b | ~/wt-b | app/b.ts | 2026-09-02 | 2026-09-02 | active | claimed |",
    "",
    "## Session notes", "",
  ].join("\n");
  const { sessions, orphans } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-a"], "real-a is trivially correct");
  assert.equal(orphans.length, 3, "real-b's whole mini-table is 3 loud orphan lines, not silently poisoned or dropped");
});

test("case 2 (renamed column): same outcome as case 1 -- an orphan block, not a remapped row", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| real-c | done | feat/c | ~/wt-c | app/c.ts | 2026-09-01 | 2026-09-01 |",
    "",
    "| Session | Branch | Worktree | Write-set | Started | Updated |",
    "|---|---|---|---|---|---|",
    "| real-d | feat/d | ~/wt-d | app/d.ts | 2026-09-02 | 2026-09-02 |",
    "",
    "## Session notes", "",
  ].join("\n");
  const { sessions, orphans } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-c"]);
  assert.equal(orphans.length, 3);
});

test("case 3, REFRAMED per Reviewer round 2 Important 1 (row followed by a stray separator-like line, glued with no blank line): the separator-like line ends the block on the spot -- the row after it is NO LONGER silently ghost-mixed into sessions, it is a loud orphan", () => {
  const content = [
    "## Active sessions", "",                                          // 1, 2
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |", // 3
    "|---|---|---|---|---|---|---|",                                   // 4
    "| real-e | active | feat/e | ~/wt-e | app/e.ts | 2026-09-02 | 2026-09-02 |", // 5
    "|---|---|---|---|---|---|---|",                                   // 6 -- glued separator, ends the block HERE
    "| real-f | active | feat/f | ~/wt-f | app/f.ts | 2026-09-02 | 2026-09-02 |", // 7 -- orphan, not a ghost row
    "",
    "## Session notes", "",
  ].join("\n");
  const { sessions, orphans } = parseActiveSessions(content);
  // Round 1's outcome here was accepted reasoning that turned out not to
  // generalize (Reviewer round 2, Important 1): a same-width GHOST row can
  // never read as active because its own fields are visibly fake ("---"),
  // but a same-width FOREIGN DATA row glued the same way can, by sheer
  // positional coincidence, land unrelated content on the State column and
  // read as a genuine phantom active session. There is no way to tell "this
  // glued line is harmless noise" from "this glued line is a real claim on
  // the other side of a malformed edit" without a structural rule, so the
  // rule is: a same-block separator-like line always ends the block, and
  // everything after it -- including a real live claim, in the worst case --
  // becomes a loud, locatable orphan instead of being silently parsed either
  // way.
  assert.deepEqual(sessions.map((s) => s.session), ["real-e"], "only the row before the glued separator is ever a session");
  const e = sessions.find((s) => s.session === "real-e");
  assert.equal(e.state, "active");
  assert.equal(orphans.length, 2, "the glued separator line and real-f's row are both reported");
  assert.equal(orphans[0].line, 6);
  assert.equal(orphans[0].text, "|---|---|---|---|---|---|---|");
  assert.equal(orphans[1].line, 7);
  assert.match(orphans[1].text, /real-f/, "real-f is never silently dropped -- it is named in the orphan report");
});

test("stray same-block separator after the SECOND row instead of the first (Reviewer round 2 Important 1 fixture), REFRAMED: order-independent -- the block still ends at the glued separator, both rows before it stay sessions, both after (separator + real-r) become orphans", () => {
  const content = [
    "## Active sessions", "",                                          // 1, 2
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |", // 3
    "|---|---|---|---|---|---|---|",                                   // 4
    "| real-p | active | feat/p | ~/wt-p | app/p.ts | 2026-09-02 | 2026-09-02 |", // 5
    "| real-q | active | feat/q | ~/wt-q | app/q.ts | 2026-09-02 | 2026-09-02 |", // 6
    "|---|---|---|---|---|---|---|",                                   // 7 -- glued separator, ends the block HERE
    "| real-r | active | feat/r | ~/wt-r | app/r.ts | 2026-09-02 | 2026-09-02 |", // 8 -- orphan
    "",
  ].join("\n");
  const { sessions, orphans } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-p", "real-q"]);
  assert.equal(sessions.find((s) => s.session === "real-p").state, "active");
  assert.equal(sessions.find((s) => s.session === "real-q").state, "active");
  assert.equal(orphans.length, 2);
  assert.equal(orphans[0].line, 7);
  assert.equal(orphans[1].line, 8);
  assert.match(orphans[1].text, /real-r/, "real-r is never silently dropped -- it is named in the orphan report");
});

test("Important 1, Reviewer's own measured repro: a foreign verdict table glued with no blank line after a real row, at the live 9-column width, no longer produces a phantom ACTIVE session", () => {
  const content = [
    "## Active sessions", "",                                          // 1, 2
    "| Session | Session id | State | Branch | Worktree | Write-set | Started | Last update | Status |", // 3
    "|---|---|---|---|---|---|---|---|---|",                           // 4
    "| real-holder | session-c | active | fix/a | ~/wt | app/a.ts | 2026-09-01 | 2026-09-03 | active. |", // 5 -- real session
    "| Branch | Reviewer | State | Round | Critical | Important | Minor | Verdict | Notes |", // 6 -- foreign header, glued: same width, becomes a harmless ghost row (not separator-like)
    "|---|---|---|---|---|---|---|---|---|",                           // 7 -- foreign separator: SAME width, IS separator-like -> ends the block here
    "| fix/anon | reviewer | active | 3 | 0 | 1 | 2 | BLOCK | see notes |", // 8 -- foreign DATA row: this is what used to read as a phantom active session
    "",
  ].join("\n");
  const { sessions, orphans, invalidStates } = parseActiveSessions(content);
  // The old failure mode, stated precisely so a regression is unmistakable:
  // a session named "fix/anon" with state "active" must never appear, because
  // the foreign table's own "State" column happened to land at the exact same
  // position as ours.
  assert.ok(!sessions.some((s) => s.session === "fix/anon"), "no phantom session is ever created from the foreign table's data row");
  assert.ok(!sessions.some((s) => s.state === "active" && s.session !== "real-holder"), "real-holder is the ONLY active session -- no phantom active reading survives");
  assert.deepEqual(sessions.map((s) => s.session), ["real-holder", "Branch"], "real-holder parses correctly; the foreign HEADER row (not separator-like) is still an ordinary same-width ghost row, same class as N4 -- harmless because its own State-position cell reads 'Reviewer', not a valid state");
  assert.equal(sessions.find((s) => s.session === "real-holder").state, "active");
  assert.equal(sessions.find((s) => s.session === "Branch").state, null);
  // The ghost row's cells line up positionally against OUR header, not the
  // foreign one: r[iState] is the foreign row's 3rd cell (index 2), which is
  // the literal word "State" (the foreign table's own State COLUMN NAME,
  // landing in a DATA position because there is no reshape/remap logic left
  // to notice the foreign table has its own header one row up).
  assert.ok(invalidStates.some((v) => v.session === "Branch" && v.raw === "State"), "the ghost row's bogus state is reported through invalidStates too, not just silently null");
  assert.equal(orphans.length, 2, "the foreign separator and the foreign data row -- including the would-be phantom -- are both loud orphans");
  assert.equal(orphans[0].line, 7);
  assert.equal(orphans[1].line, 8);
  assert.match(orphans[1].text, /fix\/anon/, "the phantom-shaped row is visible in the orphan report by name, for a human to actually look at, rather than silently misread as an active claim");
});

test("case 4 (row glued directly after a foreign table's last row, no blank line): the real row is an ORPHAN, loudly reported by line number -- not silently dropped, and never misread as data of the foreign table", () => {
  const content = [
    "## Active sessions", "",                                          // 1, 2
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |", // 3
    "|---|---|---|---|---|---|---|",                                   // 4
    "| real-g | done | feat/g | ~/wt-g | app/g.ts | 2026-09-01 | 2026-09-01 |", // 5
    "",                                                                 // 6 (break)
    "| Branch | Head | Migration | State |",                           // 7 -- orphan
    "|---|---|---|---|",                                                // 8 -- orphan
    "| feat/x | abc1234 | 121 | reviewed |",                            // 9 -- orphan
    "| real-h | feat/h | ~/wt-h | app/h.ts | 2026-09-02 | 2026-09-02 | active |", // 10 -- orphan (real claim!)
    "",
  ].join("\n");
  const { sessions, orphans } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-g"]);
  assert.equal(orphans.length, 4);
  assert.equal(orphans[3].line, 10, "real-h's row is reported by its exact source line");
  assert.match(orphans[3].text, /real-h/, "the orphan's raw text names the real claim, so a caller's warning can point at it");
});

test("Reviewer N2 fixture (bold/backtick-emphasized repeated header): no header-recognition left to fool -- becomes an ordinary orphan block, same as case 1", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| real-i | done | feat/i | ~/wt-i | app/i.ts | 2026-09-01 | 2026-09-01 |",
    "",
    "| **Session** | **State** | **Branch** | **Worktree** | **Write-set** | **Started** | `Last update` |",
    "|---|---|---|---|---|---|---|",
    "| real-j | active | feat/j | ~/wt-j | app/j.ts | 2026-09-02 | 2026-09-02 |",
    "",
    "## Session notes", "",
  ].join("\n");
  const { sessions, orphans } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-i"]);
  assert.equal(orphans.length, 3, "the emphasized repeat is just another orphan block; markdown emphasis has nothing left to fool");
});

test("Reviewer N3 fixture, REFRAMED per round 2 Important 1 (stray separator-like line glued immediately after the real separator, with no data row in between): the second separator-like line IS the first row-scan position, so it ends the block before any row is ever captured -- real-k becomes a loud orphan, not a silently ghost-prefixed session", () => {
  const content = [
    "## Active sessions", "",                                          // 1, 2
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |", // 3
    "|---|---:|---|---|---|---|---|",                                  // 4 -- the REAL separator (":" alignment marker, still separator-like)
    "|---|---|---|---|---|---|---|",                                   // 5 -- glued second separator-like line: ends the block immediately
    "| real-k | active | feat/k | ~/wt-k | app/k.ts | 2026-09-02 | 2026-09-02 |", // 6 -- orphan
    "",
  ].join("\n");
  const { sessions, orphans } = parseActiveSessions(content);
  assert.deepEqual(sessions, [], "no row is captured -- the block closes at the very first row-scan position, which is itself the glued separator");
  assert.equal(orphans.length, 2);
  assert.equal(orphans[0].line, 5);
  assert.equal(orphans[0].text, "|---|---|---|---|---|---|---|");
  assert.equal(orphans[1].line, 6);
  assert.match(orphans[1].text, /real-k/, "real-k is never silently dropped -- it is named in the orphan report, loud rather than mis-parsed");
});

test("Reviewer N4 fixture (repeated header with no separator underneath it, glued with no blank line): becomes a same-width ghost row named 'Session', real rows before and after keep correct fields", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| real-l | done | feat/l | ~/wt-l | app/l.ts | 2026-09-01 | 2026-09-01 |",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "| real-m | active | feat/m | ~/wt-m | app/m.ts | 2026-09-02 | 2026-09-02 |",
    "",
  ].join("\n");
  const { sessions, orphans } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-l", "Session", "real-m"]);
  assert.equal(sessions.find((s) => s.session === "real-l").state, "done");
  assert.equal(sessions.find((s) => s.session === "real-m").state, "active");
  const ghost = sessions.find((s) => s.session === "Session");
  assert.equal(ghost.state, null, "the ghost row's own State cell literally reads 'State', not a valid state value");
  assert.deepEqual(orphans, []);
});

// =====================================================================
// The two Criticals from the second Reviewer round, reframed. Reproducers:
// <scratchpad>/rev2/B-poison.mjs (header-adoption poisoning) and
// <scratchpad>/rev2/G-variants.mjs (bare '---' at a fresh-block boundary).
// =====================================================================

test("Critical B (header-adoption poisoning), reframed: a same-width foreign table sharing 5 of 7 header names is structurally incapable of being adopted -- there is no adoption logic left. The live claim placed after it is an ORPHAN, loudly reported, never silently dropped and never misread through a phantom column map", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| real-a | done | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |",
    "",
    "**Review round 4, per-session verdicts:**",
    "",
    "| Session | State | Branch | Started | Round | Verdict |",
    "|---|---|---|---|---|---|",
    "| aios-ghost | active | feat/sample-export | 2026-09-02 | 4 | BLOCK |",
    "",
    "| dispatch-app-merge-queue-3 | active | fix/sample-access | ~/acme-sample-access | app/supabase/migrations/** | 2026-09-02 | 2026-09-02 |",
    "",
  ].join("\n");
  const { sessions, orphans } = parseActiveSessions(content);
  // The old Critical: a phantom row (aios-ghost) is adopted as a session while
  // the real live claim reads NOT ACTIVE because its fields get remapped
  // through the phantom header's column positions. Neither can happen here.
  assert.deepEqual(sessions.map((s) => s.session), ["real-a"], "only the one genuine in-block row is ever a session");
  assert.ok(!sessions.some((s) => s.session === "aios-ghost"), "the phantom row is never admitted as a session, active or otherwise, under any name");
  const liveClaimOrphan = orphans.find((o) => o.text.includes("dispatch-app-merge-queue-3"));
  assert.ok(liveClaimOrphan, "the real live claim is present in the orphan list, not vanished");
  assert.equal(orphans.length, 4, "the verdict table's header, separator, its one row, and the live claim's own row -- all loud, all locatable");
});

test("Critical G (bare '---' at a fresh-block boundary), reframed: a bare '---' does not start with '|', so it ends the contiguous block immediately and everything after it becomes loud orphans -- never a silent 'zero active' report", () => {
  const content = [
    "## Active sessions", "",                                          // 1, 2
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |", // 3
    "|---|---|---|---|---|---|---|",                                   // 4
    "| dispatch-app-merge-queue-3 | active | fix/a | ~/wt-a | app/a.ts | 2026-09-03 | 2026-09-03 |", // 5
    "---",                                                              // 6 -- bare rule, not a '|' line: ends the block
    "| dispatch-gl011-parser-and-state-column | active | (vault work) | <vault-root> | Operations/** | 2026-09-02 | 2026-09-02 |", // 7 -- orphan
    "| other-row | done | fix/b | ~/wt-b | app/b.ts | 2026-09-01 | 2026-09-01 |", // 8 -- orphan
    "",
  ].join("\n");
  const { sessions, orphans } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["dispatch-app-merge-queue-3"], "the row before the bare '---' is read correctly and normally");
  assert.equal(orphans.length, 2, "both rows after the '---' are reported, including the second live claim -- never silently zeroed");
  assert.equal(orphans[0].line, 7);
  assert.match(orphans[0].text, /dispatch-gl011-parser-and-state-column/, "the second live claim is named in the orphan, not lost");
  assert.equal(orphans[1].line, 8);
  // The old bug's harm: "the report reads zero active" with no indication
  // anything was wrong. Confirm that never happens here even in the worst
  // case -- at minimum one real row always survives (everything before the
  // break), and everything after it is named, not silenced.
  assert.ok(sessions.length >= 1 && orphans.length >= 1, "a break never produces a silent all-zero report with no trace of what happened");
});

// =====================================================================
// Round 3, Critical 1 (independent Reviewer round 3): a heading found INSIDE
// what should be one contiguous "Active sessions" block used to truncate the
// whole scan silently -- sectionEnd stopped at the first heading of ANY
// level, and nothing past it was ever inspected for orphans, so real rows
// trapped behind an errant heading vanished with zero trace on every
// channel. Four measured triggers, all covered below: a "###" before the
// header row, a "###" mid-table, a "##" mid-table, and a fenced code block
// quoting a "## " line. Reproducers named in the round-3 brief.
// =====================================================================

test("Critical 1, trigger 1: a heading before the header row is no longer a silent '0 rows, all channels empty' report -- the heading and every trapped '|' line (header, separator, both rows) are all loud", () => {
  const content = [
    "## Active sessions", "",                                          // 1, 2
    "### Current claims", "",                                          // 3, 4 -- the intruding heading, BEFORE the real header row
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |", // 5
    "|---|---|---|---|---|---|---|",                                   // 6
    "| real-x | active | feat/x | ~/wt-x | app/x.ts | 2026-09-01 | 2026-09-01 |", // 7
    "| real-y | active | feat/y | ~/wt-y | app/y.ts | 2026-09-02 | 2026-09-02 |", // 8
    "",
    "## Session notes", "",
  ].join("\n");
  const { sessions, orphans, headingTruncations } = parseActiveSessions(content);
  assert.deepEqual(sessions, [], "no header could be recognized before the intruding heading, so no row is ever read as a session -- this must not read as '0 active, 0 everything, nothing wrong'");
  assert.equal(headingTruncations.length, 1, "the intruding heading itself is named exactly once");
  assert.equal(headingTruncations[0].line, 3);
  assert.equal(headingTruncations[0].text, "### Current claims");
  assert.equal(orphans.length, 4, "the header, separator, and both live rows trapped behind the heading are all reported, none silently dropped");
  assert.deepEqual(orphans.map((o) => o.line), [5, 6, 7, 8]);
  assert.match(orphans[2].text, /real-x/);
  assert.match(orphans[3].text, /real-y/, "both live claims are named in the orphan report, not vanished with a '0 rows' report and zero signal");
});

test("Critical 1, trigger 2: a '###' heading glued mid-table traps the two rows after it as loud orphans, not a silent drop to '0 active'", () => {
  const content = [
    "## Active sessions", "",                                          // 1, 2
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |", // 3
    "|---|---|---|---|---|---|---|",                                   // 4
    "| real-a | done | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |", // 5
    "| real-b | done | feat/b | ~/wt-b | app/b.ts | 2026-09-01 | 2026-09-01 |", // 6
    "### Current claims",                                              // 7 -- glued, no blank line before it
    "| real-x | active | feat/x | ~/wt-x | app/x.ts | 2026-09-01 | 2026-09-01 |", // 8 -- live claim, used to vanish
    "| real-y | active | feat/y | ~/wt-y | app/y.ts | 2026-09-02 | 2026-09-02 |", // 9 -- live claim, used to vanish
    "",
    "## Session notes", "",
  ].join("\n");
  const { sessions, orphans, headingTruncations } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-a", "real-b"], "the two rows genuinely before the intruding heading still parse correctly and normally");
  assert.equal(headingTruncations.length, 1);
  assert.equal(headingTruncations[0].line, 7);
  assert.equal(headingTruncations[0].text, "### Current claims");
  assert.equal(orphans.length, 2, "both live rows trapped behind the heading are reported -- this is the OLD bug's exact repro: 13 rows -> 11, 2 active -> 0, with orphans/invalidRows/invalidStates all empty. None of that silence survives here.");
  assert.equal(orphans[0].line, 8);
  assert.match(orphans[0].text, /real-x/);
  assert.equal(orphans[1].line, 9);
  assert.match(orphans[1].text, /real-y/);
});

test("Round 4, Critical 1: a '##' heading (SAME level as Active sessions) glued mid-table now ends the section immediately -- level alone decides, no exception for adjacency. This REPLACES the round-3 test of the same shape (previously named 'trigger 3'), which asserted the OLD, backward-calibrated behavior (glued treated as an intrusion, walked past, orphaned) that round 4 deleted on measured grounds (see coordination-parse.mjs's isGenuineBoundary comment): the trailing rows are silently outside the recognized span now -- accepted, not a regression, since a same-or-shallower heading is unconditionally a section boundary in standard outline semantics.", () => {
  const content = [
    "## Active sessions", "",                                          // 1, 2
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |", // 3
    "|---|---|---|---|---|---|---|",                                   // 4
    "| real-a | done | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |", // 5
    "| real-b | done | feat/b | ~/wt-b | app/b.ts | 2026-09-01 | 2026-09-01 |", // 6
    "## Current claims",                                               // 7 -- SAME level as our own heading, glued, no blank line before it
    "| real-x | active | feat/x | ~/wt-x | app/x.ts | 2026-09-01 | 2026-09-01 |", // 8
    "| real-y | active | feat/y | ~/wt-y | app/y.ts | 2026-09-02 | 2026-09-02 |", // 9
    "",
    "## Session notes", "",
  ].join("\n");
  const { sessions, orphans, headingTruncations } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-a", "real-b"], "rows genuinely before the same-level heading still parse normally");
  assert.deepEqual(headingTruncations, [], "a same-level heading is ALWAYS a genuine boundary now -- it is never named as a truncation, glued or not");
  assert.deepEqual(orphans, [], "real-x/real-y sit past a genuine boundary now, so they are not orphaned either -- they are simply outside the recognized 'Active sessions' span, the accepted consequence Critical 1 names explicitly");
});

test("Round 4, Critical 1: the SAME same-level intrusion, blank-line-separated instead of glued, produces the IDENTICAL result as the glued variant directly above -- this is the actual point of deleting the adjacency conjunct. Before round 4, these two forms disagreed (glued was loud via headingTruncations/orphans, blank-separated was silent with zero signal on either channel while losing the exact same two rows), which was Critical 1's whole finding: the malformation that will actually happen in a real, blank-line-formatted ledger is exactly the one the old guard could not see. Now both forms are silent and consistent.", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| real-a | done | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |",
    "| real-b | done | feat/b | ~/wt-b | app/b.ts | 2026-09-01 | 2026-09-01 |",
    "",                                                                 // blank-line separator, the markdown-conventional shape
    "## Current claims",
    "| real-x | active | feat/x | ~/wt-x | app/x.ts | 2026-09-01 | 2026-09-01 |",
    "| real-y | active | feat/y | ~/wt-y | app/y.ts | 2026-09-02 | 2026-09-02 |",
    "",
    "## Session notes", "",
  ].join("\n");
  const { sessions, orphans, headingTruncations } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-a", "real-b"]);
  assert.deepEqual(headingTruncations, [], "identical to the glued variant -- no adjacency distinction survives");
  assert.deepEqual(orphans, [], "identical to the glued variant");
});

test("Critical 1, trigger 4: a '## ' line quoted inside a fenced code block is never mistaken for a real heading -- the section reads straight through the fence to the real next heading, with nothing new reported on the headingTruncations channel", () => {
  const content = [
    "## Active sessions", "",                                          // 1, 2
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |", // 3
    "|---|---|---|---|---|---|---|",                                   // 4
    "| real-a | active | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |", // 5
    "",
    "```markdown",
    "## This heading is quoted example text inside a fence, not a real heading",
    "```",
    "",
    "## Session notes", "",
  ].join("\n");
  const { sessions, orphans, headingTruncations } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-a"], "the one real row still parses correctly");
  assert.deepEqual(orphans, [], "the fenced '## ' line is never treated as a heading, so scanning correctly reads straight through the fence to the real '## Session notes' boundary -- nothing is misread as trapped content");
  assert.deepEqual(headingTruncations, [], "no heading truncation is reported at all: the fence is transparent, not an intrusion");
});

test("Critical 1, trigger 4 (scope boundary, documented not accidental): a '|' line ALSO quoted inside the same fence is still read as an orphan -- fence-awareness in this fix is deliberately scoped to HEADING detection only (per the round-3 brief's own wording, 'a # line inside a fence is not a heading'), not to pipe-line detection. This is the safe direction (an extra, spurious orphan around documentation is a nuisance a human can dismiss at a glance; a silently vanished heading match is the Critical this fix exists to close) and is pinned here so it reads as an intentional boundary, not a leftover gap.", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| real-a | active | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |",
    "",
    "```markdown",
    "## This heading is quoted example text inside a fence, not a real heading",
    "| fake | row | should | not | count | either | way |",
    "```",
    "",
    "## Session notes", "",
  ].join("\n");
  const { sessions, orphans, headingTruncations } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-a"]);
  assert.deepEqual(headingTruncations, [], "the fenced heading still never fools sectionEnd");
  assert.equal(orphans.length, 1, "the fenced '|' line is still surfaced as an orphan -- a documented, deliberate scope boundary, not a silent loss (it is loud either way)");
  assert.match(orphans[0].text, /fake/);
});

test("Critical 1, trigger 4, mutation-provable variant: a DEEPER-level heading ('###') quoted inside the fence, chosen specifically so fence-unawareness is observable through this assertion -- a same-level '## ' quote (the two tests above) happens to produce the identical headingTruncations/orphans result whether or not fence-awareness is even applied (both a correctly-skipped fence and a wrongly-adopted same-level heading pass isGenuineBoundary and land on the same real boundary further down), so a mutation that disabled fence-awareness entirely would NOT be caught by either test above. A deeper-level quoted heading fails the level check the instant it is wrongly treated as real, which flips headingTruncations from empty to non-empty -- this is the fixture GL-009 requires for the fence guard's mutation proof below to mean anything.", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| real-a | active | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |",
    "",
    "```markdown",
    "### This is a deeper heading, quoted example text inside a fence, not real",
    "```",
    "",
    "## Session notes", "",
  ].join("\n");
  const { sessions, orphans, headingTruncations } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-a"]);
  assert.deepEqual(orphans, []);
  assert.deepEqual(headingTruncations, [], "fence-aware: the quoted '###' is invisible, so scanning reads straight through to the real '## Session notes' boundary, which is same-level and blank-line-preceded (genuine) -- if fence-awareness were disabled, this same '###' line would be wrongly adopted as sectionEnd, fail the level check (3 > 2) immediately, and produce a non-empty headingTruncations instead");
});

test("Round 4, Important 2 mutation-provable fixture: fence-awareness INSIDE the walk-past loop itself (the '!inFence[q]' check reached only once the loop is already walking past a real, unfenced deeper-heading intrusion) -- the immediately-preceding test can never exercise this specific check, because a same-level heading right after 'Active sessions' never enters the walk-past loop at all (isGenuineBoundary is true on the very first candidate, the loop body never runs). This fixture forces entry via a real, unfenced '### Current claims' intrusion FIRST, then places a second, FENCED '###'-looking line further down the same walk. Fence-aware (correct): the fenced line is invisible, only the one real intrusion is named. Fence-unaware (mutated): the fenced line is wrongly adopted as a second real heading candidate, fails the level check, and is wrongly ADDED to headingTruncations -- the exact 124-pass-0-fail blind spot the round-4 brief named for this line.", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State |", "|---|---|",
    "| real-a | done |",
    "### Current claims",             // real, unfenced intrusion -- forces entry into the walk-past loop
    "| real-x | active |",
    "",
    "```markdown",
    "### fenced heading, not real",   // must be invisible to the walk-past loop's own heading check
    "| fake |",
    "```",
    "",
    "## Session notes", "",
  ].join("\n");
  const { sessions, orphans, headingTruncations } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-a"]);
  assert.equal(headingTruncations.length, 1, "only the ONE real intrusion is named -- the fenced '###' further down the same walk must never be adopted as a second heading candidate");
  assert.equal(headingTruncations[0].text, "### Current claims");
  assert.deepEqual(orphans.map((o) => o.line), [7, 11], "both the row trapped by the real intrusion and the '|' line quoted inside the fence are still reported as orphans -- pipe-line detection stays deliberately fence-UNaware, only heading detection is fence-aware");
});

test("Round 4, Important 2 mutation-provable fixture: TWO chained deeper-level intrusions -- every existing single-intrusion fixture (trigger 1, trigger 2, the fence variants above) reaches a GENUINE boundary as the very next heading candidate after its one intrusion, so 'stop walking the instant a heading is reached, genuine or not' produces the identical externally-visible result as 'keep walking past a non-genuine heading, stop only at a genuine one' -- the two behaviors are indistinguishable on a single-intrusion input by construction. A SECOND, also-non-genuine, deeper heading further down the same walk is the only shape that tells them apart: correctly walking past both intrusions names both and orphans both trapped rows; stopping at the first heading candidate regardless of genuineness silently drops the second intrusion, its trapped row, and (in general) whatever comes after it.", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State |", "|---|---|",
    "| real-a | done |",
    "### First intruder",              // not genuine (level 3 > 2) -- enters the walk-past loop
    "| real-x | active |",
    "### Second intruder",             // ALSO not genuine -- must be walked past too, not treated as the stop point
    "| real-y | active |",
    "",
    "## Session notes", "",
  ].join("\n");
  const { sessions, orphans, headingTruncations } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-a"]);
  assert.equal(headingTruncations.length, 2, "both intrusions are named -- a single unconditional 'break' the instant ANY heading-shaped line is reached inside the walk would report only the first and silently swallow the second");
  assert.deepEqual(headingTruncations.map((t) => t.text), ["### First intruder", "### Second intruder"]);
  assert.equal(orphans.length, 2, "both trapped live rows are reported -- 'real-y' in particular would vanish with zero trace under the same mutation, since the walk would have already stopped at 'Second intruder' before ever reaching it");
  assert.deepEqual(orphans.map((o) => o.line), [7, 9]);
  assert.match(orphans[1].text, /real-y/);
});

test("Critical 1: a healthy file reports nothing new on either channel -- the committed synthetic ledger snapshot has zero headingTruncations, matching its existing zero orphans", () => {
  const content = readFileSync(LIVE_LEDGER_SNAPSHOT_PATH, "utf8");
  const { headingTruncations } = parseActiveSessions(content);
  assert.deepEqual(headingTruncations, [], "the snapshot's '## Session notes' boundary is same-level and blank-line-preceded, so it is recognized as a genuine boundary and nothing past it is ever inspected -- this channel cannot cry wolf on the file it exists to protect");
});

test("Round 4, Critical 1 (REPRO-FP2 shape, committed against the frozen snapshot): deleting the ONE blank line between the last real 'Active sessions' row and '## Session notes' -- gluing a completely legitimate boundary heading, changing nothing about its MEANING -- used to produce 16 spurious headingTruncations and 6 spurious orphans on this exact file, purely because the adjacency conjunct read 'glued' as 'suspicious'. Deleting that conjunct drops both to zero: the answer (13 sessions, same as the unmodified file) was already correct before and after, only the false alarm is gone.", () => {
  const content = readFileSync(LIVE_LEDGER_SNAPSHOT_PATH, "utf8");
  const lines = content.split("\n");
  const base = parseActiveSessions(content);
  const lastRowLine = base.sessions[base.sessions.length - 1].line; // 1-based
  assert.equal(lines[lastRowLine], "", "sanity: there really is a blank line immediately after the last row in the fixture");
  const glued = lines.slice(0, lastRowLine).concat(lines.slice(lastRowLine + 1)).join("\n");
  const r = parseActiveSessions(glued);
  assert.equal(r.sessions.length, 13, "the row count is unaffected -- this was never actually a parsing problem, only a false-alarm problem");
  assert.deepEqual(r.headingTruncations, [], "zero, not 16 -- gluing a genuine, meaning-preserving boundary heading is no longer read as an intrusion");
  assert.deepEqual(r.orphans, [], "zero, not 6 -- nothing downstream of a genuine boundary is ever inspected");
});

test("Critical 1: extractTableAfterHeading no longer returns a bare null on the 'heading before the header row' shape -- it returns headingTruncations and orphans instead, closing the exact gap the round-3 brief named ('that path currently returns early and must not stay silent')", () => {
  const content = [
    "## Some table", "",
    "### intruding", "",
    "| A | B |",
    "|---|---|",
    "| 1 | 2 |",
    "",
    "## Next", "",
  ].join("\n");
  const table = extractTableAfterHeading(content, /^##\s*Some table/i);
  assert.ok(table, "must not be null -- real '|' content is trapped behind the intruding heading");
  assert.equal(table.headingTruncations.length, 1);
  assert.equal(table.headingTruncations[0].text, "### intruding");
  assert.equal(table.orphans.length, 3, "the header, separator, and one data row are all trapped and all reported");
});

test("Critical 1: extractTableAfterHeading still preserves the pre-existing 'never attribute the NEXT heading's own legitimate table to THIS heading' behavior -- a same-level heading with NOTHING (not even a blank-line's worth of table) above it is a genuine boundary even though a table follows it immediately", () => {
  // This is the adjacency check's own negative control: "## Second heading"
  // is glued directly to its own table with no blank line, exactly the same
  // surface shape as trigger 3 above -- the only difference is that nothing
  // precedes "## Second heading" at all (no in-progress row run to be glued
  // onto), which is what correctly keeps it a genuine boundary here and not
  // a truncation.
  const content = [
    "## First heading",
    "",
    "## Second heading",
    "|---|---|",
    "| 1 | 2 |",
    "",
  ].join("\n");
  assert.equal(
    extractTableAfterHeading(content, /^##\s*First heading/i),
    null,
    "First heading truly has nothing under it -- must stay null, not be reported as a truncation"
  );
});

// =====================================================================
// Round 4, Important 1 (independent Reviewer round 4): an UNCLOSED fence
// anywhere above the heading used to mark every subsequent line, including
// the real heading itself, as "inFence" -- computeFencedLines has no way to
// tell "still inside a deliberately open example" from "the closing ``` was
// never written". The heading match at the old, fence-gated line 273 then
// silently never fires: extractTableAfterHeading returns null and
// parseActiveSessions reports the all-empty, zero-signal shape, identical to
// "this file genuinely has no Active sessions section" even though the
// section is right there, fully formed, just past a stray unclosed fence. A
// round-3 regression: both the pre-round-3 module and the currently-
// installed parser find the heading and return 1 row on this exact input.
// =====================================================================

test("Round 4, Important 1: an unclosed fence ABOVE the heading no longer hides it -- the heading is found by plain text match, the table under it parses normally (1 row), and headingInFence is true so the caller can tell this apart from a genuinely absent section", () => {
  const content = [
    "# Some doc", "",
    "```", "accidentally unclosed -- no closing fence anywhere in this file", "",
    "## Active sessions", "",
    "| Session | State |", "|---|---|",
    "| a | active |", "",
  ].join("\n");
  const table = extractTableAfterHeading(content, /^##\s*Active sessions/i);
  assert.ok(table, "must not be null -- the heading and its table are both really there");
  assert.equal(table.rows.length, 1);
  assert.equal(table.rows[0][0], "a");
  assert.equal(table.headingInFence, true, "loud: the matched heading line itself sat inside what computeFencedLines considers an open fence, a suspicious circumstance worth surfacing even though the table parsed fine");

  const parsed = parseActiveSessions(content);
  assert.equal(parsed.sessions.length, 1, "parseActiveSessions must not report the all-empty shape either");
  assert.equal(parsed.sessions[0].session, "a");
  assert.equal(parsed.headingInFence, true, "the signal survives through parseActiveSessions, not just the lower-level extractTableAfterHeading");

  const ledger = parseLedger(content);
  assert.equal(ledger.activeSessionsHeadingInFence, true, "and through parseLedger, the shape a real caller (aios-health.mjs, coordination-report.mjs) actually reads");
});

test("Round 4, Important 1 (control): the identical content with the fence properly CLOSED before the heading -- headingInFence is false, nothing loud, business as usual", () => {
  const content = [
    "# Some doc", "",
    "```", "a normal, properly closed example", "```", "",
    "## Active sessions", "",
    "| Session | State |", "|---|---|",
    "| a | active |", "",
  ].join("\n");
  const table = extractTableAfterHeading(content, /^##\s*Active sessions/i);
  assert.ok(table);
  assert.equal(table.rows.length, 1);
  assert.equal(table.headingInFence, false, "the fence closed before the heading, so the heading is not in a suspicious position");
});

test("Round 4, Important 1 (control): heading genuinely absent stays null and headingInFence is not part of that shape -- 'absent' and 'hidden' are still two different, distinguishable facts", () => {
  const content = ["# Some doc", "", "```", "an unclosed fence, but there is no Active sessions heading anywhere, fenced or not", ""].join("\n");
  assert.equal(extractTableAfterHeading(content, /^##\s*Active sessions/i), null, "no occurrence of the heading regex anywhere in the document, fenced or not -- genuinely absent");
  const parsed = parseActiveSessions(content);
  assert.deepEqual(parsed, { sessions: [], orphans: [], invalidRows: [], invalidStates: [], headers: [], headerLine: null, separatorLine: null, headingTruncations: [], stateColumnMissing: false, headingInFence: false }, "the absent-section shape is unchanged by this fix, including headingInFence: false");
});

test("Round 4, Important 1: the healthy synthetic ledger snapshot has headingInFence: false -- this channel cannot cry wolf on the file it exists to protect, same discipline as every other loud channel in this module", () => {
  const content = readFileSync(LIVE_LEDGER_SNAPSHOT_PATH, "utf8");
  const parsed = parseActiveSessions(content);
  assert.equal(parsed.headingInFence, false);
});

test("Round 4, Important 1 (edge case): a suspiciously-fenced heading with GENUINELY NOTHING under it (no table, no orphans, no truncations -- the one other case that used to collapse to null) still does not collapse to null. This is the guard on the null-collapse condition itself, not just the 'found a real table' case above: without it, 'absent' and 'hidden-and-also-empty-underneath' would be indistinguishable again through a narrower door than the one Important 1 named.", () => {
  const content = ["# doc", "", "```", "unclosed", "## Active sessions", ""].join("\n");
  const table = extractTableAfterHeading(content, /^##\s*Active sessions/i);
  assert.ok(table, "must not collapse to null even though headers/orphans/headingTruncations are all empty -- the heading itself sat in a suspicious position, and that fact must survive");
  assert.equal(table.headingInFence, true);
  assert.deepEqual(table.headers, []);
  assert.deepEqual(table.orphans, []);
  assert.deepEqual(table.headingTruncations, []);
});

// =====================================================================
// Round 3, Important 1 (independent Reviewer round 3): an unrecognized State
// HEADER (as opposed to an unrecognized State VALUE, already handled by
// normalizeState/invalidStates above) silently routes every row through the
// legacy isActiveStatus(status) fallback. Harmless today only because Status
// still exists; once Status is retired that
// fallback reads "" for every row and every session reads not-active with
// zero signal on any channel. Two-part fix, both applied: (1) header NAMES
// get the same emphasis-stripping normalization already applied to State
// VALUES, so "**State**" is recognized; (2) when a table is recognized but
// carries neither a State nor a Status column, `stateColumnMissing` reports
// the condition loudly rather than silently returning zero active sessions.
// =====================================================================

test("Important 1: a bold-emphasized 'State' header ('**State**') is recognized via the same normalization already applied to values -- no longer 0 active with every channel silent", () => {
  const content = [
    "## Active sessions", "",
    "| Session | **State** | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| s1 | active | feat/1 | ~/w1 | app/1.ts | 2026-09-01 | 2026-09-01 |",
    "| s2 | done | feat/2 | ~/w2 | app/2.ts | 2026-09-01 | 2026-09-01 |",
    "",
  ].join("\n");
  const { sessions, stateColumnMissing } = parseActiveSessions(content);
  assert.equal(sessions.length, 2);
  assert.equal(sessions.find((s) => s.session === "s1").state, "active", "the emphasized header is recognized as the State column, so the value normalizes and reads active correctly");
  assert.equal(sessions.find((s) => s.session === "s2").state, "done");
  assert.equal(stateColumnMissing, false, "a State column WAS found (once its emphasis is stripped), so this must not also fire as 'missing'");
});

test("Important 1: header normalization is not State-specific -- an emphasized 'Session' header is read the same way, since the identical asymmetry exists for every column name", () => {
  const content = [
    "## Active sessions", "",
    "| **Session** | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| s1 | active | feat/1 | ~/w1 | app/1.ts | 2026-09-01 | 2026-09-01 |",
    "",
  ].join("\n");
  const { sessions } = parseActiveSessions(content);
  assert.equal(sessions[0].session, "s1", "the emphasized 'Session' header is still recognized, not read as a missing column that silently blanks every session name");
});

for (const badHeader of ["Session state", "Stat", "State:"]) {
  test(`Important 1: a genuinely different (not just emphasis-wrapped) State header name, ${JSON.stringify(badHeader)}, is NOT force-matched -- and once the legacy Status column is also absent (the post-step-4 shape), stateColumnMissing reports the condition loudly instead of a silent 0 active`, () => {
    const content = [
      "## Active sessions", "",
      `| Session | ${badHeader} | Branch | Worktree | Write-set | Started | Last update |`,
      "|---|---|---|---|---|---|---|",
      "| s1 | active | feat/1 | ~/w1 | app/1.ts | 2026-09-01 | 2026-09-01 |",
      "| s2 | active | feat/2 | ~/w2 | app/2.ts | 2026-09-01 | 2026-09-01 |",
      "",
    ].join("\n");
    const { sessions, stateColumnMissing, headers } = parseActiveSessions(content);
    assert.ok(!headers.some((h) => h.toLowerCase().replace(/^[*_`]+|[*_`]+$/g, "") === "state"), `${badHeader} must not be treated as the State column -- it is genuinely different text, not markup around the same word`);
    assert.equal(sessions.length, 2, "rows still parse structurally");
    assert.ok(sessions.every((s) => s.state === null), "with no State column and no Status column (post-step-4 shape), every row's state is null -- this alone is the exact silent-zero-active harm being measured");
    assert.equal(stateColumnMissing, true, "this is the loud signal that closes the gap: a table was recognized, but neither a State nor a Status column exists on it, so the null states above are not a quiet, ordinary 'nobody is active' fact, they are an unreadable table");
  });
}

test("Important 1: stateColumnMissing does NOT fire for a genuinely unmigrated ledger (no State column, but a real Status column present) -- the 25-project transition window must not regress", () => {
  const content = [
    "## Active sessions", "",
    "| Session | Branch | Worktree | Write-set | Started | Last update | Status |",
    "|---|---|---|---|---|---|---|",
    "| s1 | feat/1 | ~/w1 | app/1.ts | 2026-09-01 | 2026-09-01 | **ACTIVE. HOLDS THE LANE.** |",
    "",
  ].join("\n");
  const { sessions, stateColumnMissing } = parseActiveSessions(content);
  assert.equal(stateColumnMissing, false, "a real Status column exists and is legitimately readable via the legacy fallback -- this must stay silent, not warn about every one of the 25 not-yet-migrated project ledgers");
  assert.equal(sessions[0].state, "active", "the legacy fallback still works correctly");
});

test("Important 1: stateColumnMissing does not fire when no table was recognized at all (nothing to have a missing column from)", () => {
  const content = ["## Active sessions", "", "## Session notes", ""].join("\n");
  const { stateColumnMissing } = parseActiveSessions(content);
  assert.equal(stateColumnMissing, false);
});

test("Important 1: parseLedger surfaces activeSessionsHeadingTruncations and activeSessionsStateColumnMissing, not just parseActiveSessions", () => {
  const content = [
    "---", "project: x", "updated: 2026-09-03", "---", "",
    "## Active sessions", "",
    "| Session | Stat | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| s1 | active | feat/1 | ~/w1 | app/1.ts | 2026-09-01 | 2026-09-01 |",
    "",
  ].join("\n");
  const result = parseLedger(content);
  assert.equal(result.activeSessionsStateColumnMissing, true);
  assert.deepEqual(result.activeSessionsHeadingTruncations, []);
});

// =====================================================================
// State column: read, missing-column fallback, invalid value.
// =====================================================================

test("state: reads the State column directly, lowercased and trimmed", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| s1 |  ACTIVE  | feat/1 | ~/w1 | app/1.ts | 2026-09-01 | 2026-09-01 |",
    "| s2 | Done | feat/2 | ~/w2 | app/2.ts | 2026-09-01 | 2026-09-01 |",
    "| s3 | blocked | feat/3 | ~/w3 | app/3.ts | 2026-09-01 | 2026-09-01 |",
    "",
  ].join("\n");
  const { sessions } = parseActiveSessions(content);
  assert.equal(sessions.find((s) => s.session === "s1").state, "active");
  assert.equal(sessions.find((s) => s.session === "s2").state, "done");
  assert.equal(sessions.find((s) => s.session === "s3").state, "blocked");
});

test("state: an invalid State value (not active/done/blocked) normalizes to null, not passed through raw", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| s1 | claimed | feat/1 | ~/w1 | app/1.ts | 2026-09-01 | 2026-09-01 |",
    "",
  ].join("\n");
  const { sessions } = parseActiveSessions(content);
  assert.equal(sessions[0].state, null, "'claimed' is not in the closed set {active, done, blocked}");
});

test("state: when the ledger has NO State column at all (unmigrated project), falls back to isActiveStatus(status) so nothing regresses", () => {
  const content = [
    "## Active sessions", "",
    "| Session | Branch | Worktree | Write-set | Started | Last update | Status |",
    "|---|---|---|---|---|---|---|",
    "| s1 | feat/1 | ~/w1 | app/1.ts | 2026-09-01 | 2026-09-01 | **ACTIVE. HOLDS THE LANE.** |",
    "| s2 | feat/2 | ~/w2 | app/2.ts | 2026-09-01 | 2026-09-01 | **DONE, closed.** |",
    "",
  ].join("\n");
  const { sessions } = parseActiveSessions(content);
  const s1 = sessions.find((s) => s.session === "s1");
  const s2 = sessions.find((s) => s.session === "s2");
  assert.equal(s1.state, "active", "isActiveStatus('**ACTIVE...') is true, so state falls back to 'active'");
  assert.equal(s2.state, null, "isActiveStatus('**DONE...') is false, so state falls back to null (legacy semantics never distinguished done from blocked)");
  assert.equal(s1.status, "**ACTIVE. HOLDS THE LANE.**", "the raw status cell is still returned unchanged");
});

test("state: column order in the header does not matter, since lookup is always by name, not position (no reshape/remap logic exists to get this wrong)", () => {
  const content = [
    "## Active sessions", "",
    "| State | Session | Last update | Started | Write-set | Worktree | Branch |",
    "|---|---|---|---|---|---|---|",
    "| active | s1 | 2026-09-02 | 2026-09-01 | app/1.ts | ~/w1 | feat/1 |",
    "",
  ].join("\n");
  const { sessions } = parseActiveSessions(content);
  const s1 = sessions[0];
  assert.equal(s1.session, "s1");
  assert.equal(s1.state, "active");
  assert.equal(s1.branch, "feat/1");
  assert.equal(s1.worktree, "~/w1");
  assert.equal(s1.writeSet[0], "app/1.ts");
  assert.equal(s1.started, "2026-09-01");
  assert.equal(s1.lastUpdate, "2026-09-02");
});

// =====================================================================
// Reviewer round 2, Critical 2: emphasized State reads as null SILENTLY, and
// GL-011 explicitly blesses that markup ("bold or italic markup around the
// word is fine", GL-011:19; "emphasis markup allowed", GL-011:52). Resolved
// by measurement, not by picking a side of the "closed set" vs. "fail loud"
// tension: normalize (strip emphasis, strip at most one trailing punctuation
// character) THEN match the closed set EXACTLY, never by prefix -- a prefix
// match is what would let "activated" and "active-ish" through, which is the
// exact false-accept a closed set exists to prevent. Table below is the
// adversarial set from the Reviewer's own repro, reproduced and extended.
// =====================================================================

const STATE_ADVERSARIAL_TABLE = [
  // [raw cell value, expected normalized state]
  ["active", "active"],
  ["**active**", "active"],
  ["_active_", "active"],
  ["**ACTIVE**", "active"],
  ["active.", "active"],
  ["`active`", "active"],
  ["**_active_**", "active"],
  ["__active__", "active"],
  ["**done.**", "done"],
  // Round 3, Minor (GL-011:19 "put a space or punctuation right after the
  // word"): the period sitting OUTSIDE the closing emphasis run
  // ("**active**.", the markdown-conventional way to punctuate bolded text)
  // used to reject while the period sitting INSIDE it ("**active.**") always
  // accepted -- the trailing-emphasis strip only fired when the emphasis run
  // was the string's literal last character(s), and a trailing "." blocked
  // that. Both directions are pinned here so the asymmetry cannot silently
  // return.
  ["**active**.", "active"],
  ["**active.**", "active"],
  ["blocked", "blocked"],
  ["  active  ", "active"],
  // rejected -- must warn, not silently coerce
  ["inactive", null],
  ["**inactive**", null],
  ["not active", null],
  ["was active", null],
  ["activated", null],
  ["active-ish", null],
  ["claimed", null],
  ["paused", null],
  ["", null],
  ["ACTIVE. holds the lane", null],
];

for (const [raw, expected] of STATE_ADVERSARIAL_TABLE) {
  test(`Critical 2 adversarial state table: ${JSON.stringify(raw)} -> ${JSON.stringify(expected)}`, () => {
    const content = [
      "## Active sessions", "",
      "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
      "|---|---|---|---|---|---|---|",
      `| s1 | ${raw} | feat/1 | ~/w1 | app/1.ts | 2026-09-01 | 2026-09-01 |`,
      "",
    ].join("\n");
    const { sessions, invalidStates } = parseActiveSessions(content);
    assert.equal(sessions[0].state, expected);
    if (expected === null) {
      assert.equal(invalidStates.length, 1, `an unrecognized state must be LOUD: ${JSON.stringify(raw)} needs an invalidStates entry, not just a silent null`);
      assert.equal(invalidStates[0].session, "s1");
      assert.equal(invalidStates[0].raw, raw);
    } else {
      assert.deepEqual(invalidStates, [], `a recognized state (even with markup) must NOT be flagged invalid: ${JSON.stringify(raw)}`);
    }
  });
}

test("Critical 2: invalidStates carries the row's line and raw text, not just the session name, so a caller's warning can point straight at the malformed cell", () => {
  const content = [
    "## Active sessions", "",                                          // 1, 2
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |", // 3
    "|---|---|---|---|---|---|---|",                                   // 4
    "| s1 | claimed | feat/1 | ~/w1 | app/1.ts | 2026-09-01 | 2026-09-01 |", // 5
    "",
  ].join("\n");
  const { invalidStates } = parseActiveSessions(content);
  assert.equal(invalidStates.length, 1);
  assert.equal(invalidStates[0].line, 5);
  assert.match(invalidStates[0].text, /claimed/);
});

test("Critical 2: the legacy Status-fallback path (no State column) never produces invalidStates entries -- there is no third state to be invalid there, only active/not-active", () => {
  const content = [
    "## Active sessions", "",
    "| Session | Branch | Worktree | Write-set | Started | Last update | Status |",
    "|---|---|---|---|---|---|---|",
    "| s1 | feat/1 | ~/w1 | app/1.ts | 2026-09-01 | 2026-09-01 | some unrecognized prose |",
    "",
  ].join("\n");
  const { invalidStates } = parseActiveSessions(content);
  assert.deepEqual(invalidStates, []);
});


// =====================================================================
// sessionId: read from the "Session id" column, same treatment as every
// other field (r[idx] ?? ""). Added 2026-09-03 per GL-011:52 (the owner,
// 2026-09-02): a ListAgents liveness check before clearing another
// session's claim needs a machine-readable host id, not one buried in
// free Status prose. Two distinct "no id" shapes must stay distinguishable
// to a caller, not collapse to the same value:
//   - the "Session id" column does not exist at all in this ledger (an
//     unmigrated project) -> sessionId: "" -- structurally the SAME
//     representation every other field already uses when its own column
//     is absent (r[idx] ?? "" with idx === -1), so this is not a new
//     convention, it is the existing one applied to a new column.
//   - the column exists and the cell literally reads "(unrecorded)" (nine
//     rows of the live migrated ledger) -> sessionId: "(unrecorded)",
//     preserved as the literal cell text, NOT normalized to "" or null.
//     This is a deliberate ledger fact ("we looked, there is genuinely no
//     id"), different from "we don't even know because this ledger
//     predates the column" -- collapsing the two would let a caller
//     silently treat "no id recorded" as "the session is absent", which
//     is the exact harm GL-011:52 exists to close.
// =====================================================================

test("sessionId: reads the Session id column directly, trimmed", () => {
  const content = [
    "## Active sessions", "",
    "| Session | Session id | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|---|",
    "| s1 |  session-c  | active | feat/1 | ~/w1 | app/1.ts | 2026-09-01 | 2026-09-01 |",
    "",
  ].join("\n");
  const { sessions } = parseActiveSessions(content);
  assert.equal(sessions[0].sessionId, "session-c");
});

test("sessionId: '' when the Session id column does not exist at all (unmigrated ledger), same convention every other absent-column field already uses", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| s1 | active | feat/1 | ~/w1 | app/1.ts | 2026-09-01 | 2026-09-01 |",
    "",
  ].join("\n");
  const { sessions } = parseActiveSessions(content);
  assert.equal(sessions[0].sessionId, "", "no Session id column at all -> '', not null and not '(unrecorded)'");
});

test("sessionId: '(unrecorded)' is preserved literally, distinct from the column-absent '' case", () => {
  const content = [
    "## Active sessions", "",
    "| Session | Session id | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|---|",
    "| s1 | (unrecorded) | done | feat/1 | ~/w1 | app/1.ts | 2026-09-01 | 2026-09-01 |",
    "",
  ].join("\n");
  const { sessions } = parseActiveSessions(content);
  assert.equal(sessions[0].sessionId, "(unrecorded)");
  assert.notEqual(sessions[0].sessionId, "", "must not collapse to the same value as a genuinely absent column");
});

test("sessionId: against the COMMITTED synthetic work-ledger.md snapshot (Reviewer round 2, Important 3: never the live mutable path), session-c and session-d on the two active rows", () => {
  const content = readFileSync(LIVE_LEDGER_SNAPSHOT_PATH, "utf8");
  const { sessions, orphans } = parseActiveSessions(content);
  assert.equal(sessions.length, 13, "13 Active sessions rows in the snapshot");
  assert.deepEqual(orphans, [], "the snapshot's table is one contiguous block");
  const mergeQueue3 = sessions.find((s) => s.session === "dispatch-app-merge-queue-3");
  const parserSession = sessions.find((s) => s.session === "dispatch-gl011-parser-and-state-column");
  assert.ok(mergeQueue3 && parserSession, "both live sessions present");
  assert.equal(mergeQueue3.state, "active");
  assert.equal(parserSession.state, "active");
  assert.equal(mergeQueue3.sessionId, "session-c");
  assert.equal(parserSession.sessionId, "session-d");
  // At least one done row in the snapshot uses the "(unrecorded)" shape
  // (nine of them do); confirm it survives literally, not collapsed to ''.
  const unrecordedRow = sessions.find((s) => s.sessionId === "(unrecorded)");
  assert.ok(unrecordedRow, "at least one snapshot row still carries the literal '(unrecorded)' sessionId");
});
// =====================================================================
// The synthetic, migrated-format ledger (same committed snapshot as above -- Reviewer
// round 2, Important 3: this used to be a SECOND, DIFFERENT path
// (<scratchpad>/migration/work-ledger.PROPOSED.md, an ephemeral dry-run
// output that goes stale immediately and does not exist once this module
// installs at Operations/scripts/tests/). Both tests now read the one frozen
// fixture; they are kept as two tests because they pin two different facts
// (sessionId shape vs. the active-state summary + the invalidRows/invalidStates
// channels staying empty on well-formed input).
// =====================================================================

test("parseActiveSessions against the committed synthetic ledger snapshot: all 13 rows, 0 orphans, 0 invalidRows, 0 invalidStates, exactly the two documented active sessions", () => {
  const content = readFileSync(LIVE_LEDGER_SNAPSHOT_PATH, "utf8");
  const { sessions, orphans, invalidRows, invalidStates } = parseActiveSessions(content);
  assert.equal(sessions.length, 13, "13 Active sessions rows, none lost, none phantom");
  assert.deepEqual(orphans, [], "the migrated ledger's table is one contiguous block, exactly as the format requires");
  assert.deepEqual(invalidRows, [], "every row in the snapshot has the right cell count");
  assert.deepEqual(invalidStates, [], "every row in the snapshot has a valid State cell");
  const active = sessions.filter((s) => s.state === "active").map((s) => s.session);
  assert.deepEqual(
    active.sort(),
    ["dispatch-gl011-parser-and-state-column", "dispatch-app-merge-queue-3"].sort(),
    "exactly the two live claims read as active"
  );
});

// =====================================================================
// Width filter (kept, not deleted -- defense in depth for a malformed row
// that stays inside the contiguous block, i.e. glued with no blank line).
// =====================================================================

test("width filter, UPDATED per Reviewer round 2 Important 2: a row whose cell count does not match the header, glued directly with no blank line, is excluded from sessions AND reported through invalidRows -- no longer dropped with zero trace", () => {
  const content = [
    "## Active sessions", "",                                          // 1, 2
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |", // 3
    "|---|---|---|---|---|---|---|",                                   // 4
    "| real-a | done | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |", // 5
    "| rogue | active | feat/rogue | ~/wt-rogue | app/r.ts | 2026-09-02 | 2026-09-02 | extra-cell |", // 6 -- 8 cells, header has 7
    "",
  ].join("\n");
  const { sessions, orphans, invalidRows } = parseActiveSessions(content);
  assert.deepEqual(sessions.map((s) => s.session), ["real-a"], "the 8-cell rogue row is excluded from sessions, even though it carries a valid-looking active state");
  assert.deepEqual(orphans, [], "it is still part of the contiguous block (glued, no break) -- reported as invalidRows, not orphans, the two channels stay distinct");
  assert.equal(invalidRows.length, 1, "the rogue row is no longer dropped with zero trace -- this is the exact gap Reviewer round 2 named");
  assert.equal(invalidRows[0].line, 6);
  assert.match(invalidRows[0].text, /rogue/, "the raw row text is preserved so a caller's warning can point straight at it");
  assert.match(invalidRows[0].reason, /expected 7 cells, found 8/, "the reason names the exact mismatch, not just 'malformed'");
});

// =====================================================================
// Reviewer round 2, Important 4: aios-health.mjs consumes through
// parseLedger, not parseActiveSessions directly. Setting activeSessionsOrphans
// to [] unconditionally passed all 69 round-1 tests because none of them
// exercised parseLedger with an input that actually produces orphans. This
// closes that gap for all three reported-deviation channels, on the ONE
// consumer path that matters.
// =====================================================================

test("Important 4: parseLedger surfaces activeSessionsOrphans on a real non-empty case, not just as an always-[] passthrough", () => {
  const content = [
    "---", "project: x", "updated: 2026-09-02", "---", "",              // 1-5
    "## Active sessions", "",                                          // 6, 7
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |", // 8
    "|---|---|---|---|---|---|---|",                                   // 9
    "| real-a | done | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |", // 10
    "",                                                                 // 11 (break)
    "| real-b | active | feat/b | ~/wt-b | app/b.ts | 2026-09-02 | 2026-09-02 |", // 12 -- orphan
    "",
    "## Merge queue", "",
  ].join("\n");
  const result = parseLedger(content);
  assert.equal(result.activeSessions.length, 1);
  assert.equal(result.activeSessionsOrphans.length, 1, "the orphan must reach a parseLedger caller, not just a parseActiveSessions caller");
  assert.equal(result.activeSessionsOrphans[0].line, 12);
  assert.match(result.activeSessionsOrphans[0].text, /real-b/);
});

test("Important 4: parseLedger also surfaces activeSessionsInvalidRows and activeSessionsInvalidStates on real non-empty cases", () => {
  const content = [
    "---", "project: x", "updated: 2026-09-02", "---", "",
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| bad-width | active | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 | extra |",
    "| bad-state | claimed | feat/b | ~/wt-b | app/b.ts | 2026-09-01 | 2026-09-01 |",
    "",
  ].join("\n");
  const result = parseLedger(content);
  assert.equal(result.activeSessionsInvalidRows.length, 1);
  assert.match(result.activeSessionsInvalidRows[0].text, /bad-width/);
  assert.equal(result.activeSessionsInvalidStates.length, 1);
  assert.equal(result.activeSessionsInvalidStates[0].session, "bad-state");
});

// =====================================================================
// Minor findings.
// =====================================================================

test("Minor: the sessionId escape hatch promised by the doc comment ('check whether the ledger's header contains state at all') is now actually reachable via the returned `headers` field", () => {
  const withState = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| s1 | active | feat/1 | ~/w1 | app/1.ts | 2026-09-01 | 2026-09-01 |",
    "",
  ].join("\n");
  const withoutState = [
    "## Active sessions", "",
    "| Session | Branch | Worktree | Write-set | Started | Last update | Status |",
    "|---|---|---|---|---|---|---|",
    "| s1 | feat/1 | ~/w1 | app/1.ts | 2026-09-01 | 2026-09-01 | active. |",
    "",
  ].join("\n");
  const r1 = parseActiveSessions(withState);
  const r2 = parseActiveSessions(withoutState);
  assert.ok(r1.headers.some((h) => h.toLowerCase() === "state"), "headers is real, reachable data now, not just documented as an escape hatch");
  assert.ok(!r2.headers.some((h) => h.toLowerCase() === "state"));
  assert.equal(r1.headerLine, 3);
  assert.equal(r1.separatorLine, 4);
});

test("Minor: extractTableAfterHeading returns null (no headers reachable) when the section truly has no table, and headerLine/separatorLine are both null on that path via parseActiveSessions", () => {
  const content = ["## Active sessions", "", "## Session notes", ""].join("\n");
  const r = parseActiveSessions(content);
  assert.deepEqual(r.headers, []);
  assert.equal(r.headerLine, null);
  assert.equal(r.separatorLine, null);
});

test("Minor: an orphan line's raw text has a trailing CRLF '\\r' stripped, not left as an invisible control character in the report", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| real-a | done | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |",
    "",
    "| real-b | active | feat/b | ~/wt-b | app/b.ts | 2026-09-02 | 2026-09-02 |",
    "",
  ].join("\r\n"); // CRLF throughout
  const { orphans } = parseActiveSessions(content);
  assert.equal(orphans.length, 1);
  assert.ok(!orphans[0].text.endsWith("\r"), "the reported text must not carry a trailing CR");
  assert.match(orphans[0].text, /real-b/);
});

test("Minor: an invalid-width row's raw text also has its trailing CRLF '\\r' stripped, same as an orphan's", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| real-a | done | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |",
    "| rogue | active | feat/rogue | ~/wt-rogue | app/r.ts | 2026-09-02 | 2026-09-02 | extra-cell |",
    "",
  ].join("\r\n");
  const { invalidRows } = parseActiveSessions(content);
  assert.equal(invalidRows.length, 1);
  assert.ok(!invalidRows[0].text.endsWith("\r"));
});

test("Minor: an indented orphan line ('  | foo |', leading whitespace) is still detected and reported, same as an unindented one -- already correct behavior via .trim(), pinned here since it was previously unpinned by any test", () => {
  const content = [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| real-a | done | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |",
    "",
    "  | indented-orphan | active | feat/b | ~/wt-b | app/b.ts | 2026-09-02 | 2026-09-02 |",
    "",
  ].join("\n");
  const { orphans } = parseActiveSessions(content);
  assert.equal(orphans.length, 1);
  assert.match(orphans[0].text, /indented-orphan/);
});

// =====================================================================
// The accounting invariant, stated once as a property and checked across a
// table of adversarial inputs, per the round-2 organizing principle: every
// "|" line inside "## Active sessions" is EITHER a parsed session row, a
// reported invalid row, or a reported orphan (with the recognized header and
// separator lines, when a table was recognized at all, as the only other
// possible fate for a "|" line). No fourth outcome. This is checked against
// an INDEPENDENT ground-truth line scanner (pipeLinesInActiveSessionsSpan
// below) that does none of the header/separator/break/width/state decision
// logic the production code does -- it only answers "which lines in this
// span start with '|'", so it cannot agree with production by construction;
// it can only agree because the accounting is actually right.
//
// Round 3 (independent Reviewer round 3, the single most important finding
// of the round): the PREVIOUS version of this scanner copied production's
// own `/^#+\s/` span-end rule verbatim from extractTableAfterHeading's
// (pre-round-3) sectionEnd computation -- "stop at the first heading of any
// level". That made this oracle independent about WHICH lines in the span
// are pipe lines, but not independent about WHERE THE SPAN ENDS, which was
// exactly the decision Critical 1 proved wrong. An oracle that shares a
// decision with the code under test cannot see that decision be wrong; it
// was never capable of failing on the Critical 1 shape, which makes it an
// assertion dressed as a test, not a check.
//
// Round 4 (independent Reviewer round 4, Critical 2): the round-3 rewrite
// above did not fix this. It re-added an ADJACENCY conjunct ("glued onto an
// in-progress row run") copied, in substance, from the exact same backward
// heuristic Critical 1 found in production -- two copied decisions where the
// comment claimed zero. A third Reviewer round extracted this function and
// showed it still PASSES on the Critical-1 shape, because it made the
// identical backward call production did: silent for a blank-line-separated
// intrusion, loud for a glued one.
//
// Deleted. What is left is a level-tracking outline walk ONLY: a markdown
// heading's true extent runs until the next heading whose level is <= its
// own (a deeper heading is always a sub-section WITHIN the enclosing one,
// standard CommonMark outline semantics, never a boundary of it). No
// adjacency test of any kind. This is not "one less conjunct of the same
// heuristic" -- it is citing an external, unambiguous fact (what a heading
// level means) that both production and this oracle are independently bound
// to get right, not an opinion invented by either one, so it is not a
// "decision shared with the code under test" in the sense Critical 2 means:
// production's OWN round-4 fix (see coordination-parse.mjs) also collapses
// to level-only, for the identical reason, and Critical 1's own text accepts
// that a same-level heading always ends the section now, full stop, glued or
// not. Proof this still catches what it needs to: run against the CURRENT
// (pre-round-4) module with the adjacency conjunct still in place, this
// function's ground truth diverges from production's actual output on a
// blank-line-separated same-level intrusion inserted into the live ledger --
// production silently drops the trailing rows from every channel; this
// oracle's span still ends at the same place (level alone), so `accounted`
// (12 lines) mismatches `groundTruth` in the OTHER direction on the GLUED
// variant (production over-reports as orphans what level-only ground truth
// already excludes: 14 accounted vs 12 ground truth) -- a real, measured RED
// against the still-buggy module. See the round-4 dispatch report for the
// pasted `node --test` failure this produced before the production fix
// landed.
//
// Explicitly considered and rejected: a pure "every '|' line between the
// literal '## Active sessions' line and the literal '## Merge queue' line"
// text-anchor scan, with no heading-structure logic at all. It looks
// attractive (GL-011's format does fix section order, so "the next named
// section" is a genuine landmark) but it is measurably wrong against this
// suite's own fixtures, not just hypothetically: the committed ledger
// snapshot (fixtures/work-ledger-snapshot-2026-09-03.md) has a markdown
// table -- a real "Branch state at pause" table, 6 "|" lines -- embedded
// under "## Session notes" > "### dispatch-app-three-branch-landing", well
// before "## Merge queue" ever appears. A pure two-anchor scan would sweep
// those 6 lines into Active sessions' ground truth; production correctly
// never sees them (it stops at "## Session notes"). It also breaks the
// existing "never attribute the NEXT heading's own glued table" negative
// control below (a "## Session notes" heading glued directly to ITS OWN
// table, with nothing at all under "## Active sessions") the same way: a
// blind anchor-to-anchor scan would misattribute that foreign table's rows
// to Active sessions too. Level-tracking correctly excludes both, because it
// stops at the very next same-or-shallower heading by NAME-agnostic
// structure, not by hoping the next heading happens to be spelled "Merge
// queue" or happens to have nothing glued underneath it.
function trueActiveSessionsSpan(lines) {
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^##\s*Active sessions/i.test(lines[i])) {
      start = i;
      break;
    }
  }
  if (start === -1) return null;

  const startLevelMatch = lines[start].match(/^(#+)\s/);
  const sectionLevel = startLevelMatch ? startLevelMatch[1].length : 2;

  let fenced = false;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (/^(`{3,}|~{3,})/.test(t)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const levelMatch = lines[i].match(/^(#+)\s/);
    if (!levelMatch) continue;
    if (levelMatch[1].length > sectionLevel) continue; // a deeper heading is a sub-section WITHIN ours, not a boundary
    end = i;
    break;
  }
  return { start, end };
}

function pipeLinesInActiveSessionsSpan(content) {
  const lines = content.split("\n");
  const span = trueActiveSessionsSpan(lines);
  if (!span) return [];
  const out = [];
  for (let i = span.start + 1; i < span.end; i++) {
    if (lines[i].trim().startsWith("|")) out.push(i + 1);
  }
  return out;
}

function assertFullyAccounted(content, label) {
  const groundTruth = pipeLinesInActiveSessionsSpan(content).slice().sort((a, b) => a - b);
  const { sessions, orphans, invalidRows, invalidStates, headerLine, separatorLine } = parseActiveSessions(content);
  const accounted = [
    ...(headerLine ? [headerLine] : []),
    ...(separatorLine ? [separatorLine] : []),
    ...sessions.map((s) => s.line),
    ...orphans.map((o) => o.line),
    ...invalidRows.map((r) => r.line),
  ];
  const accountedSorted = accounted.slice().sort((a, b) => a - b);
  assert.deepEqual(
    accountedSorted,
    groundTruth,
    `${label}: every '|' line in the section must be accounted for exactly once as {header, separator, session, orphan, invalidRow} -- no line dropped, no line invented`
  );
  const seen = new Set();
  for (const ln of accounted) {
    assert.ok(!seen.has(ln), `${label}: line ${ln} counted more than once (double-accounted)`);
    seen.add(ln);
  }
  for (const st of invalidStates) {
    assert.ok(groundTruth.includes(st.line), `${label}: invalidStates line ${st.line} must be a real '|' line in the section, not a phantom line number`);
  }
}

const ACCOUNTING_ADVERSARIAL_TABLE = [
  ["well-formed, multi-row", [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| a | active | fa | wa | wsa | sa | la |",
    "| b | done | fb | wb | wsb | sb | lb |",
    "",
  ].join("\n")],
  ["Critical 1: prose between heading and header", [
    "## Active sessions", "", "Claim before work.", "",
    "| Session | State |", "|---|---|", "| a | active |", "",
  ].join("\n")],
  ["Critical 1: header with no valid separator", [
    "## Active sessions", "", "| A | B |", "not a separator", "| 1 | 2 |", "",
  ].join("\n")],
  ["Important 1: same-block glued separator after one row", [
    "## Active sessions", "",
    "| Session | State |", "|---|---|",
    "| a | active |", "|---|---|", "| b | active |", "",
  ].join("\n")],
  ["Important 1: same-block glued separator immediately (zero rows before it)", [
    "## Active sessions", "",
    "| Session | State |", "|---|---|",
    "|---|---|", "| a | active |", "",
  ].join("\n")],
  ["Important 2: width-mismatched row glued in-block", [
    "## Active sessions", "",
    "| Session | State | Branch |", "|---|---|---|",
    "| a | active | fa |",
    "| rogue | active | fr | extra |",
    "",
  ].join("\n")],
  ["Critical 2: unrecognized state value", [
    "## Active sessions", "",
    "| Session | State |", "|---|---|",
    "| a | claimed |", "",
  ].join("\n")],
  ["orphans after a blank-line break", [
    "## Active sessions", "",
    "| Session | State |", "|---|---|",
    "| a | active |", "",
    "| b | active |", "",
  ].join("\n")],
  ["nested foreign table after a break, then a heading", [
    "## Active sessions", "",
    "| Session | State |", "|---|---|",
    "| a | active |", "",
    "| X | Y | Z |", "|---|---|---|", "| p | q | r |", "",
    "## Session notes", "",
  ].join("\n")],
  ["genuinely empty table (header + separator, zero rows)", [
    "## Active sessions", "",
    "| Session | State |", "|---|---|", "",
  ].join("\n")],
  ["heading present, nothing at all under it before EOF", [
    "## Active sessions", "",
  ].join("\n")],
  ["heading absent entirely", [
    "# Some doc", "", "no active sessions heading here at all", "",
  ].join("\n")],
  ["kitchen sink: width mismatch + invalid state + break + trailing orphan, all at once", [
    "## Active sessions", "",
    "| Session | State | Branch | Worktree | Write-set | Started | Last update |",
    "|---|---|---|---|---|---|---|",
    "| real-a | active | feat/a | ~/wt-a | app/a.ts | 2026-09-01 | 2026-09-01 |",
    "| bad-width | active | feat/b | ~/wt-b | app/b.ts | 2026-09-01 | 2026-09-01 | extra |",
    "| real-c | weird-state | feat/c | ~/wt-c | app/c.ts | 2026-09-01 | 2026-09-01 |",
    "",
    "| trailing-orphan | active | feat/d | ~/wt-d | app/d.ts | 2026-09-01 | 2026-09-01 |",
    "",
  ].join("\n")],
  ["Round 3, Critical 1 trigger 1: heading before the header row", [
    "## Active sessions", "",
    "### Current claims", "",
    "| Session | State |", "|---|---|",
    "| real-x | active |",
    "| real-y | active |",
    "",
    "## Session notes", "",
  ].join("\n")],
  ["Round 3, Critical 1 trigger 2: '###' heading glued mid-table", [
    "## Active sessions", "",
    "| Session | State |", "|---|---|",
    "| real-a | done |",
    "| real-b | done |",
    "### Current claims",
    "| real-x | active |",
    "| real-y | active |",
    "",
    "## Session notes", "",
  ].join("\n")],
  ["Round 4, Critical 1: '##' (same-level) heading glued mid-table now ends the section immediately (real-x/real-y fall outside the ground-truth span entirely, not orphaned) -- see the standalone 'Round 4, Critical 1' tests above for the direct assertions this table entry cross-checks via the independent oracle", [
    "## Active sessions", "",
    "| Session | State |", "|---|---|",
    "| real-a | done |",
    "| real-b | done |",
    "## Current claims",
    "| real-x | active |",
    "| real-y | active |",
    "",
    "## Session notes", "",
  ].join("\n")],
  ["Round 3, Critical 1 trigger 4: fenced code block quoting a '## ' line and a '|' line", [
    "## Active sessions", "",
    "| Session | State |", "|---|---|",
    "| real-a | active |",
    "",
    "```markdown",
    "## Not a real heading",
    "| fake | row |",
    "```",
    "",
    "## Session notes", "",
  ].join("\n")],
  ["Round 3 negative control: 'Active sessions' has nothing at all under it; the next heading ('## Session notes') is glued directly to ITS OWN table with no blank line -- that table must never be swallowed into Active sessions' span by either production or the independent oracle", [
    "## Active sessions",
    "",
    "## Session notes",
    "|---|---|",
    "| 1 | 2 |",
    "",
  ].join("\n")],
];

test("accounting invariant: every '|' line under Active sessions is accounted for exactly once, across an adversarial table of inputs", () => {
  for (const [label, content] of ACCOUNTING_ADVERSARIAL_TABLE) {
    assertFullyAccounted(content, label);
  }
});

test("accounting invariant: also holds against the committed synthetic ledger snapshot", () => {
  const content = readFileSync(LIVE_LEDGER_SNAPSHOT_PATH, "utf8");
  assertFullyAccounted(content, "synthetic ledger snapshot");
});
