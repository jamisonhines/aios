import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync, readFileSync, unlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { snapshotCheckout } from './tests/working-tree-fixture.mjs';
const vault = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
function run(bin, args, cwd) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // Nested node --test must run as a real standalone runner.
  return spawnSync(bin, args, { cwd, env, encoding: 'utf8', timeout: 60000 });
}

test('SessionStart suite passes in a main-only working checkout without a hooks branch', () => {
  const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'session-main-only-')));
  try {
    const checkout = path.join(temp, 'main checkout');
    snapshotCheckout(vault, checkout);
    const branches = run('git', ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'], checkout);
    assert.equal(branches.status, 0, branches.stderr);
    assert.equal(branches.stdout.trim(), 'refs/heads/main');
    const result = run(process.execPath, ['--test', '--test-reporter=tap', 'Operations/scripts/session-start-root.test.mjs'], checkout);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const settings = JSON.parse(readFileSync(path.join(checkout, '.claude/settings.json'), 'utf8'));
    const segments = settings.hooks.SessionStart.flatMap(group => group.hooks.flatMap(hook => hook.command.split(/&&|;/)));
    assert.match(result.stdout, new RegExp(`pass ${segments.length + 5}\\b`));
    assert.match(result.stdout, /fail 0/);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

test('SessionStart root suite explicitly uses the working-tree snapshot, not git clone', () => {
  const source = readFileSync(path.join(vault, 'Operations/scripts/session-start-root.test.mjs'), 'utf8');
  assert.match(source, /import\s*\{\s*snapshotCheckout\s*\}\s*from\s*['"]\.\/tests\/working-tree-fixture\.mjs['"]/);
  assert.match(source, /snapshotCheckout\(vault, clone\)/, 'Root suite must snapshot working-tree bytes');
  assert.doesNotMatch(source, /['"]clone['"]/, 'Root suite must not replace snapshot with git clone');
});

test('checkout snapshot skips an uncommitted tracked deletion', () => {
  const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'snapshot-deletion-')));
  try {
    const source = path.join(temp, 'source');
    mkdirSync(source);
    assert.equal(run('git', ['init', '-q'], source).status, 0);
    writeFileSync(path.join(source, 'deleted.mjs'), 'baseline');
    assert.equal(run('git', ['add', 'deleted.mjs'], source).status, 0);
    assert.equal(run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'baseline'], source).status, 0);
    unlinkSync(path.join(source, 'deleted.mjs'));
    const destination = path.join(temp, 'destination');
    snapshotCheckout(source, destination);
    assert.deepEqual(run('git', ['ls-files'], destination).stdout, '', 'Deleted tracked file must not reappear');
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

test('checkout snapshot uses uncommitted tracked bytes and untracked dependency bytes', () => {
  const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'snapshot-bytes-')));
  try {
    const source = path.join(temp, 'source');
    const destination = path.join(temp, 'destination');
    mkdirSync(source);
    assert.equal(run('git', ['init', '-q'], source).status, 0);
    writeFileSync(path.join(source, 'exporter.mjs'), 'committed bytes\n');
    assert.equal(run('git', ['add', '--', 'exporter.mjs'], source).status, 0);
    assert.equal(run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'baseline', '--', 'exporter.mjs'], source).status, 0);
    writeFileSync(path.join(source, 'exporter.mjs'), 'uncommitted exporter bytes\n');
    writeFileSync(path.join(source, 'dependency.mjs'), 'untracked dependency bytes\n');
    snapshotCheckout(source, destination);
    assert.equal(readFileSync(path.join(destination, 'exporter.mjs'), 'utf8'), 'uncommitted exporter bytes\n');
    assert.equal(readFileSync(path.join(destination, 'dependency.mjs'), 'utf8'), 'untracked dependency bytes\n');
    assert.equal(run('git', ['status', '--porcelain'], destination).stdout, '');
  } finally { rmSync(temp, { recursive: true, force: true }); }
});
