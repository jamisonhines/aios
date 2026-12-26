// Tripwire test for GL-011's own work-ledger.md template:
// reads Operations/Guidelines/GL-011-session-coordination.md, extracts the work-ledger.md
// TEMPLATE's "## Active sessions" header row, and asserts a State column exists in it.
//
// Why this exists. The residual gap, measured by Dispatch and confirmed by the Reviewer: a Status-only
// (template-shaped) ledger with a LANDMARK-titled heading intruding mid-table is caught by
// NOTHING. The stray-row scan (lib/coordination-accounting.mjs's findStrayClaimRows) is inert
// there -- it returns [] whenever iState === -1, i.e. whenever the header has no State column
// to check a candidate row's cell against -- and the accounting span control is blind by the
// same mechanism as the Critical the Reviewer found in round 1: an intruding heading whose
// title is itself one of the landmark headings makes the parser's own section end and the
// control's landmark search land on, and agree with, the exact same line.
//
// The ONLY thing keeping the gap closed is that this template carries a State column, so every ledger created from this template from now on is born
// with a State column rather than the old Status-only shape the gap depends on. This test makes
// that sequencing constraint executable rather than leaving it as a third written coupling --
// per the Reviewer's own reasoning for demanding it: "the enforcement mechanism is a written
// coupling between steps, and this exact mechanism has already failed twice inside this one
// task." If this test goes red, the template has regressed to a State-less shape and the
// uncovered silent-loss gap above is live again for every ledger stamped from it after that.
//
// Run: node --test Operations/scripts/tests/gl011-template.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const gl011Path = path.join(here, "..", "..", "Guidelines", "GL-011-session-coordination.md");

// The work-ledger.md template is the first ````markdown fenced block under "## Templates"
// (decisions.md and questions.md are later ```` blocks in the same file, not this one).
function extractWorkLedgerTemplate(gl011Text) {
  const lines = gl011Text.split("\n");
  const startIdx = lines.findIndex((l) => l.trim() === "````markdown");
  assert.notEqual(startIdx, -1, "GL-011 has no ````markdown fenced template block");
  let endIdx = -1;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (lines[i].trim() === "````") {
      endIdx = i;
      break;
    }
  }
  assert.notEqual(endIdx, -1, "GL-011's ````markdown template block was never closed");
  return lines.slice(startIdx + 1, endIdx).join("\n");
}

// The header row is the first "|" line found after the "## Active sessions" heading inside the
// template body (the separator row directly below it is not this row).
function extractActiveSessionsHeaderRow(templateBody) {
  const lines = templateBody.split("\n");
  const headingIdx = lines.findIndex((l) => /^##\s*Active sessions/i.test(l));
  assert.notEqual(headingIdx, -1, "template has no '## Active sessions' heading");
  for (let i = headingIdx + 1; i < lines.length; i++) {
    if (lines[i].trim().startsWith("|")) return lines[i];
  }
  assert.fail("no header row ('|' line) found under '## Active sessions' in the template");
}

test("GL-011 work-ledger.md template's Active sessions header row carries a State column", () => {
  const gl011Text = readFileSync(gl011Path, "utf8");
  const templateBody = extractWorkLedgerTemplate(gl011Text);
  const headerRow = extractActiveSessionsHeaderRow(templateBody);
  const cells = headerRow
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim().toLowerCase());
  assert.ok(
    cells.includes("state"),
    `expected a "State" column in the template's Active sessions header row, got: ${headerRow}`
  );
});
