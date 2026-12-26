import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const dir = path.dirname(fileURLToPath(import.meta.url));
function fixture(fn) {
  const root = mkdtempSync(path.join(tmpdir(), 'budget-'));
  try { fn(root); } finally { rmSync(root, { recursive: true, force: true }); }
}
function put(root, name, data) { const file = path.join(root, name); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, data); }
function run(root, config) {
  put(root, 'Operations/config/instruction-budgets.json', JSON.stringify(config));
  return spawnSync(process.execPath, [path.join(dir, 'instruction-budget.mjs'), root, root], { encoding: 'utf8' });
}
test('budget measures UTF8 bytes, equality within cap and current role totals', () => fixture(root => {
  put(root, 'rule.md', 'é');
  const r = run(root, { files: { 'rule.md': { maxBytes: 2, measuredBytes: 999 } }, roleTotals: { coder: { pi: { reads: ['rule.md'], maxBytes: 2, measuredBytes: 999 } } } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'Instruction budgets: 2 checks OK\n');
}));
test('budget reports independent file and role breaches with actual bytes', () => fixture(root => {
  put(root, 'a.md', 'abc'); put(root, 'b.md', '12345');
  const r = run(root, { files: { 'a.md': { maxBytes: 2 }, 'b.md': { maxBytes: 10 } }, roleTotals: { coder: { pi: { reads: ['a.md', 'b.md'], maxBytes: 7 } } } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'Instruction budget breach: a.md: 3 bytes > 2 cap\nInstruction budget breach: coder/pi: 8 bytes > 7 cap\n');
}));
test('missing budgeted files and role-only files are breaches not crashes', () => fixture(root => {
  const r = run(root, { files: { 'missing.md': { maxBytes: 2 } }, roleTotals: { coder: { pi: { reads: ['role-missing.md'], maxBytes: 100 } } } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'Instruction budget breach: missing.md: missing file\nInstruction budget breach: coder/pi: missing role-missing.md (missing file)\n');
}));
test('sections exclude following sections and include child headings; external context measured live', () => fixture(root => {
  put(root, 'contract.md', '# Contract\n## Done\na\n### Child\nb\n## Next\n' + 'x'.repeat(100));
  put(root, '.claude/CLAUDE.md', 'é');
  const sectionBytes = Buffer.byteLength('## Done\na\n### Child\nb\n');
  const r = run(root, { files: {}, sections: { 'contract.md#Done': { maxBytes: sectionBytes - 1 } }, conditionalRead: { 'absent.md': { maxBytes: 10 } }, roleTotals: { coder: { claude: { reads: ['contract.md#Done', '~/.claude/CLAUDE.md'], maxBytes: sectionBytes + 1 } } } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`contract.md#Done: ${sectionBytes} bytes > ${sectionBytes - 1} cap`));
  assert.match(r.stdout, new RegExp(`coder/claude: ${sectionBytes + 2} bytes > ${sectionBytes + 1} cap`));
  assert.match(r.stdout, /absent.md: missing file/);
}));
test('missing requested section is a breach', () => fixture(root => {
  put(root, 'contract.md', '## Other\ntext\n');
  const r = run(root, { sections: { 'contract.md#Done': { maxBytes: 100 } } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /contract.md#Done: missing section/);
}));
test('hygiene invokes both new checks even if earlier checks fail, with injected root', () => fixture(root => {
  put(root, 'Operations/learning/friction-log.md', '## Sig index\n| sig | total occurrences | latest status | latest entry id | latest date |\n|---|---|---|---|---|\n| late | 3 | open | L-2026-09-01-01 | 2026-09-01 |\n');
  put(root, 'Operations/config/instruction-budgets.json', JSON.stringify({ files: { 'missing.md': { maxBytes: 2 } } }));
  const r = spawnSync(process.execPath, [path.join(dir, 'close-hygiene-check.mjs'), root, root], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Graduation: 1 sig\(s\) at 3\+/);
  assert.deepEqual(r.stdout.split('\n').filter(line => line.startsWith('Instruction')), ['Instruction budget breach: missing.md: missing file']);
}));
test('hygiene supports clean scaffolds and derives owner memory location', () => fixture(root => {
  const init = spawnSync('git', ['init', '-q', root], { encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr);
  put(root, 'Operations/learning/friction-log.md', '## Sig index\n| sig | total occurrences | latest status | latest entry id | latest date |\n|---|---|---|---|---|\n');
  put(root, 'Operations/config/instruction-budgets.json', JSON.stringify({ files: {} }));
  const encoded = path.resolve(root).replaceAll('/', '-');
  put(root, `.claude/projects/${encoded}/memory/MEMORY.md`, 'x'.repeat(18001));
  const r = spawnSync(process.execPath, [path.join(dir, 'close-hygiene-check.mjs'), root, root], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Meeting backlog: not configured\./);
  assert.match(r.stdout, /MEMORY\.md: 18001 bytes \(WARN: prune first\)/);
  assert.match(r.stdout, /Reopened lessons: no review queue found\./);
  assert.match(r.stdout, /Graduation: every sig at 3\+/);
  assert.match(r.stdout, /Instruction budgets: 0 checks OK/);
}));
test('hygiene forwards the single clean budget summary', () => fixture(root => {
  put(root, 'rule.md', 'abc');
  put(root, 'Operations/config/instruction-budgets.json', JSON.stringify({ files: { 'rule.md': { maxBytes: 3 } } }));
  const r = spawnSync(process.execPath, [path.join(dir, 'close-hygiene-check.mjs'), root, root], { encoding: 'utf8' });
  // The legacy check fails in this synthetic non-repo; the budget check still runs.
  assert.equal(r.status, 1);
  assert.deepEqual(r.stdout.split('\n').filter(line => line.startsWith('Instruction')), ['Instruction budgets: 1 checks OK']);
}));
