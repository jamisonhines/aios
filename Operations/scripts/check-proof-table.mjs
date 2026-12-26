#!/usr/bin/env node
// check-proof-table.mjs - structural gate on a Coder completion report's mutation-proof table.
// Usage: node check-proof-table.mjs <report.md> [--brief <brief.md>] [--section "<heading text>"]
// Checks every proof table independently, or only tables under the named heading and its children.
// Exit 0 = all selected tables well-formed. Exit 1 = rows rejected (listed on stderr). Exit 2 = bad invocation.
// It cannot prove a proof is good. It makes the two named shapes unable to PASS AS PROOF:
//  - identifier discarded by a mock: an identifier row needs `correct -> wrong` and a FAIL line quoting both.
//  - one guard masking another: every co-guard named must appear in "Disabled together".
import { readFileSync } from 'node:fs';

export const HEADER = ['kind', 'requirement', 'mutation', 'co-guards', 'disabled together', 'fail line'];
const KINDS = new Set(['identifier', 'guard', 'value', 'other']);
const norm = s => s.toLowerCase().replace(/[`*_"']/g, '').replace(/\s+/g, ' ').trim();
const cells = line => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim());

// Legacy callers get the first table's rows; all:true supplies tables with start lines.
export function parseTable(text, { all = false, section } = {}) {
  const lines = text.split('\n');
  const headings = lines.flatMap((line, i) => {
    const m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    return m ? [{ line: i, level: m[1].length, title: m[2] }] : [];
  });
  const ranges = section === undefined ? [[0, lines.length]] : headings.filter(h => h.title === section).map(h => [
    h.line + 1, headings.find(next => next.line > h.line && next.level <= h.level)?.line ?? lines.length,
  ]);
  const tables = [];
  for (let start = 0; start < lines.length; start++) {
    if (!ranges.some(([lo, hi]) => start >= lo && start < hi)) continue;
    if (!lines[start].includes('|') || norm(cells(lines[start]).join('|')) !== HEADER.join('|')) continue;
    const rows = [];
    for (let i = start + 2; i < lines.length && lines[i].trim().startsWith('|'); i++) rows.push({ n: i + 1, c: cells(lines[i]) });
    tables.push({ start: start + 1, rows });
  }
  return all ? tables : tables[0]?.rows ?? null;
}

export function check(reportText, briefText, options = {}) {
  const errs = [];
  const tables = parseTable(reportText, { ...options, all: true });
  if (!tables.length) return [`no proof table${options.section === undefined ? '' : ` under section "${options.section}"`}: header must be exactly | Kind | Requirement | Mutation | Co-guards | Disabled together | FAIL line |`];
  for (const { start, rows } of tables) {
    if (rows.length === 0) errs.push(`proof table at line ${start} has no rows`);
    const seen = new Map();
    for (const { n, c } of rows) {
      const bad = m => errs.push(`table at line ${start}, row at line ${n}: ${m}`);
      if (c.length !== 6) { bad(`expected 6 cells, found ${c.length}`); continue; }
      const [kind, req, mut, co, dis, fail] = c;
      if (c.some(x => !x)) bad('empty cell');
      if (!KINDS.has(norm(kind))) bad(`kind must be one of ${[...KINDS].join('/')}`);
      if (/unverified|not run|todo|tbd|would (fail|red)|should (fail|red)|reviewer should/i.test(c.join(' '))) bad('unverified or hypothetical row is unmutated code, not a proof');
      if (!/FAIL|AssertionError|expected|received|✗|×/i.test(fail)) bad('FAIL line is not a literal observed failure');
      if (seen.has(norm(fail))) bad(`FAIL line duplicates line ${seen.get(norm(fail))}, paste each mutation's own output`);
      else seen.set(norm(fail), n);
      if (norm(co) === 'none') { if (norm(dis) !== 'n/a') bad('co-guards is none, so disabled-together must be n/a'); }
      else {
        const missing = co.split(/[;,]/).map(norm).filter(Boolean).filter(g => !norm(dis).includes(g));
        if (missing.length) bad(`co-guard(s) not disabled together with the mutation: ${missing.join(', ')}`);
      }
      if (norm(kind) === 'identifier') {
        const m = mut.replace(/`/g, '').split('->').map(s => s.trim());
        if (m.length !== 2 || !m[0] || !m[1] || m[0] === m[1]) bad('identifier mutation must read `correct -> wrong` with two different literals');
        else if (!fail.includes(m[0]) || !fail.includes(m[1])) bad('identifier FAIL line must quote both the correct and the wrong literal (a mock that discards the argument cannot)');
      }
    }
  }
  if (briefText) {
    const rows = tables.flatMap(table => table.rows);
    const reqs = [...briefText.matchAll(/^\s*(?:[-*]\s*)?REQ[-\w]*:\s*(.+)$/gm)].map(m => norm(m[1]));
    const have = rows.map(r => norm(r.c[1] || ''));
    for (const q of reqs) if (!have.some(h => h && (h.includes(q) || q.includes(h)))) errs.push(`brief requirement has no proof row: ${q.slice(0, 80)}`);
    for (const h of have) if (h && !norm(briefText).includes(h) && !reqs.some(q => q.includes(h))) errs.push(`requirement is not quoted from the brief: ${h.slice(0, 80)}`);
  }
  return errs;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const a = process.argv.slice(2);
  const options = {};
  const files = [];
  for (let i = 0; i < a.length; i++) {
    if (['--brief', '--section'].includes(a[i]) && a[i + 1] && !a[i + 1].startsWith('--')) options[a[i].slice(2)] = a[++i];
    else if (a[i].startsWith('--')) { files.push(null); break; }
    else files.push(a[i]);
  }
  if (files.length !== 1 || !files[0]) { console.error('usage: check-proof-table.mjs <report.md> [--brief <brief.md>] [--section "<heading text>"]'); process.exit(2); }
  const report = readFileSync(files[0], 'utf8');
  const errs = check(report, options.brief ? readFileSync(options.brief, 'utf8') : null, options);
  if (errs.length) { for (const e of errs) console.error('REJECT: ' + e); process.exit(1); }
  console.log(`proof table OK (${parseTable(report, { ...options, all: true }).length} tables)`);
}
