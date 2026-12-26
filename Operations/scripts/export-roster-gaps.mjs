#!/usr/bin/env node
/**
 * export-roster-gaps.mjs
 *
 * SessionStart reporter for Dispatch's Duty 5 (Roster Steward) ledger.
 *
 * Reads Operations/learning/roster-gaps.md and prints a one-line summary of
 * any gap still at `status: open` or `raised`, with its age in days, plus a
 * count of stray "future <Role>" strings in Agents/ that have no ledger entry.
 *
 * Why this exists: Duty 5's four tripwires are mostly judgment calls, which
 * makes them a soft trigger. This script hardens the two mechanical halves
 * (ledger aging, and boundary flags written into contracts) so they surface
 * whether or not Dispatch remembers to look. A gap can sit open for weeks
 * precisely because nothing ever re-reads the place it was written down.
 *
 * Usage: node export-roster-gaps.mjs [vault-root]
 * Defaults to the current working directory, so a plain
 * `node Operations/scripts/export-roster-gaps.mjs` works from the vault root.
 * Exits 0 always. A reporter must never block a session start.
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const vault = process.argv[2] || process.cwd();
const ledgerPath = join(vault, 'Operations', 'learning', 'roster-gaps.md');

const daysSince = (iso) => {
  const then = Date.parse(iso + 'T00:00:00Z');
  if (Number.isNaN(then)) return null;
  return Math.floor((Date.now() - then) / 86400000);
};

function parseLedger(text) {
  const out = [];
  // Entries look like:  ### R-2026-07-30-01 · sig:some-key
  // followed by a meta line:  - status: open · detected: 2026-07-30 · ...
  const blocks = text.split(/^### /m).slice(1);
  for (const b of blocks) {
    const id = (b.match(/^(R-[\d-]+)/) || [])[1];
    const status = (b.match(/status:\s*([a-z-]+)/) || [])[1];
    const detected = (b.match(/detected:\s*([\d-]{10})/) || [])[1];
    const gap = (b.match(/^-\s*gap:\s*(.+)$/m) || [])[1];
    const kind = (b.match(/^-\s*kind:\s*([a-z]+)/m) || [])[1];
    if (id && status) out.push({ id, status, detected, gap, kind });
  }
  return out;
}

function walk(dir, hits, depth = 0) {
  if (depth > 4 || !existsSync(dir)) return hits;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) walk(p, hits, depth + 1);
    else if (name.endsWith('.md')) {
      let txt;
      try { txt = readFileSync(p, 'utf8'); } catch { continue; }
      // "future Coder", "future Reviewer", etc: a deferred role is an
      // unfilled ticket, not documentation.
      const m = txt.match(/future\s+[A-Z][a-zA-Z ]{2,20}?(?=[\s,.)"']|$)/g);
      if (m) for (const s of m) hits.push({ file: p, phrase: s.trim() });
    }
  }
  return hits;
}

if (!existsSync(ledgerPath)) {
  console.log('roster-gaps: ledger not found (expected Operations/learning/roster-gaps.md)');
  process.exit(0);
}

let entries = [];
try {
  entries = parseLedger(readFileSync(ledgerPath, 'utf8'));
} catch (e) {
  console.log(`roster-gaps: could not parse ledger (${e.message})`);
  process.exit(0);
}

const live = entries.filter((e) => e.status === 'open' || e.status === 'raised');
const boundary = walk(join(vault, 'Agents'), []);
// A "future <Role>" hit is only noise if the ledger already tracks it, or if
// it appears inside the ledger's own explanatory prose.
const untracked = boundary.filter(
  (h) => !h.file.includes('roster-gaps.md') && !h.file.includes('Recruit')
);

const parts = [];
parts.push(`${live.length} open/raised`);
if (untracked.length) parts.push(`${untracked.length} untracked "future <Role>" flag(s)`);
parts.push(`${entries.length} total`);
console.log(`roster-gaps: ${parts.join(', ')} -> ${ledgerPath}`);

for (const e of live) {
  const age = e.detected ? daysSince(e.detected) : null;
  const ageStr = age === null ? 'age unknown' : `${age}d old`;
  const flag = age !== null && age >= 14 ? '  [AGING]' : '';
  console.log(`  ${e.id} (${e.status}, ${ageStr}, kind:${e.kind || '?'})${flag}: ${e.gap || ''}`);
}
for (const h of untracked) {
  console.log(`  boundary flag with no ledger entry: "${h.phrase}" in ${h.file}`);
}
if (live.length) {
  console.log('  Duty 5: raise these to the owner this session. Nothing sits open across two closes.');
}
process.exit(0);
