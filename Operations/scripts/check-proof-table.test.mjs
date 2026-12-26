import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check, parseTable, HEADER } from './check-proof-table.mjs';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const H = '| Kind | Requirement | Mutation | Co-guards | Disabled together | FAIL line |\n|---|---|---|---|---|---|\n';
const t = (...rows) => H + rows.join('\n') + '\n';
const good = '| identifier | uses bucket invoices | `invoices -> receipts` | none | n/a | Expected: "invoices" Received: "receipts" FAIL |';
test('accepts a well-formed table', () => assert.deepEqual(check(t(good)), []));
test('rejects missing table', () => assert.match(check('nothing')[0], /no proof table/));
test('identifier row whose FAIL line does not quote the wrong literal is rejected (mock discarded arg)', () =>
  assert.match(check(t('| identifier | uses bucket | `invoices -> receipts` | none | n/a | FAIL: status 500 |')).join(), /quote both/));
test('identifier mutation must have two different literals', () =>
  assert.match(check(t('| identifier | b | `x -> x` | none | n/a | FAIL x |')).join(), /two different/));
test('co-guard not disabled together is rejected (masked mutation)', () =>
  assert.match(check(t('| guard | rejects over 10MB | cap=Infinity | magic-byte | n/a-ish | FAIL expected 400 |')).join(), /not disabled together with the mutation: magic-byte/));
test('co-guard disabled together passes', () =>
  assert.deepEqual(check(t('| guard | rejects over 10MB | cap=Infinity | magic-byte | magic-byte guard removed | FAIL expected 400 |')), []));
test('none must pair with n/a', () =>
  assert.match(check(t('| guard | r | m | none | magic-byte | FAIL x |')).join(), /must be n\/a/));
for (const phrase of ['unverified FAIL', 'not run FAIL', 'TODO FAIL', 'would fail FAIL', 'Reviewer should check FAIL'])
  test(`hypothetical row rejected on its own: ${phrase}`, () =>
    assert.match(check(t(`| value | r | m | none | n/a | ${phrase} |`)).join(), /unmutated code/));
test('non-failure line rejected', () =>
  assert.match(check(t('| value | r | m | none | n/a | test passes |')).join(), /not a literal/));
test('duplicate FAIL lines rejected', () =>
  assert.match(check(t('| value | r1 | m1 | none | n/a | FAIL same |', '| value | r2 | m2 | none | n/a | FAIL same |')).join(), /duplicates/));
test('brief REQ line without a row is rejected', () =>
  assert.match(check(t(good), 'REQ: uses bucket invoices\nREQ: rejects over 10MB').join(), /no proof row: rejects over 10mb/));
test('requirement not quoted from brief is rejected', () =>
  assert.match(check(t(good), 'REQ: something else entirely').join(), /not quoted from the brief/));
test('brief fully covered passes', () => assert.deepEqual(check(t(good), 'REQ: uses bucket invoices'), []));

test('second proof table bad row is rejected and names its start line', () => {
  const report = t(good) + '\n' + t('| value | r | m | none | n/a | success |');
  assert.match(check(report).join(), /table at line 5, row at line 7: FAIL line is not a literal/);
});
test('FAIL repeated across different tables is allowed', () => assert.deepEqual(check(t(good) + '\n' + t(good)), []));
test('brief coverage combines checked tables and excludes unselected tables', () => {
  const report = '# One\n' + t(good) + '# Two\n' + t('| value | second requirement | m | none | n/a | FAIL second |');
  const brief = 'REQ: uses bucket invoices\nREQ: second requirement';
  assert.deepEqual(check(report, brief), []);
  assert.match(check(report, brief, { section: 'One' }).join(), /no proof row: second requirement/);
});
test('legacy exports retain first-table rows and HEADER', () => {
  assert.equal(HEADER.length, 6);
  assert.deepEqual(parseTable(t(good) + '\n' + t(good)), [{ n: 3, c: good.slice(1, -1).split('|').map(x => x.trim()) }]);
});
function cli(report, ...args) {
  const root = mkdtempSync(path.join(tmpdir(), 'proof-cli-'));
  try {
    const file = path.join(root, 'report.md'); writeFileSync(file, report);
    return spawnSync(process.execPath, [fileURLToPath(new URL('./check-proof-table.mjs', import.meta.url)), file, ...args], { encoding: 'utf8' });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
test('--section checks only tables below that heading including children, stopping at peer or parent', () => {
  const bad = t('| value | r | m | none | n/a | success |');
  const report = '# Report\n## Outside\n' + bad + '## Chosen\n' + t(good) + '### Child\n' + t(good) + '## Peer\n' + bad + '# Parent\n' + bad;
  const r = cli(report, '--section', 'Chosen');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'proof table OK (2 tables)\n');
  const invalidChild = cli(report.replace('### Child\n' + t(good), '### Child\n' + bad), '--section', 'Chosen');
  assert.equal(invalidChild.status, 1, 'Child tables must also be checked');
  assert.match(invalidChild.stderr, /table at line/);
});
test('--section heading without proof table is rejected', () => {
  const r = cli('## Empty\ntext\n## Other\n' + t(good), '--section', 'Empty');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no proof table.*Empty/);
  assert.equal(cli('## Other\n' + t(good), '--section', 'Absent').status, 1);
});
test('CLI success names every checked table', () => {
  const r = cli(t(good) + '\n' + t(good) + '\n' + t(good));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'proof table OK (3 tables)\n');
});
test('CLI rejects incomplete option arguments', () => {
  for (const args of [['--section'], ['--brief'], ['--section', '--brief', 'x']]) assert.equal(cli(t(good), ...args).status, 2);
});
