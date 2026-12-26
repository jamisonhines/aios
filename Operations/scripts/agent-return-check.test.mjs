import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, statSync, existsSync, readdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const script = path.resolve('Operations/scripts/agent-return-check.mjs');
function fixture(fn) {
  const root = mkdtempSync(path.join(tmpdir(), 'agent-return-'));
  const git = (...args) => {
    const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr); return r.stdout.trim();
  };
  try {
    git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.test');
    writeFileSync(path.join(root, 'tracked'), 'base'); git('add', 'tracked'); git('commit', '-qm', 'base');
    git('branch', 'baseline'); git('branch', '--set-upstream-to=baseline');
    const run = (...args) => spawnSync(process.execPath, [script, '--repo', root, ...args], { encoding: 'utf8' });
    fn({ root, git, run });
  } finally { rmSync(root, { recursive: true, force: true }); }
}
// Filesystem-only snapshots plus an explicitly non-refreshing status command.
function snapshot(root, git) {
  function file(name) {
    const p = path.join(root, '.git', name);
    return existsSync(p) ? { bytes: readFileSync(p).toString('hex'), mtimeNs: String(statSync(p, { bigint: true }).mtimeNs) } : null;
  }
  const refs = {};
  function walk(name) {
    for (const entry of readdirSync(path.join(root, '.git', name), { withFileTypes: true })) {
      const child = `${name}/${entry.name}`;
      if (entry.isDirectory()) walk(child); else refs[child] = file(child);
    }
  }
  walk('refs');
  return { status: git('--no-optional-locks', 'status', '--porcelain'), head: file('HEAD'), index: file('index'), fetchHead: file('FETCH_HEAD'), packedRefs: file('packed-refs'), refs };
}
test('clean repo, unchanged HEAD and text final line', () => fixture(({ git, run }) => {
  const r = run('--base', git('rev-parse', 'HEAD'));
  assert.equal(r.status, 0); assert.match(r.stdout, /HEAD moved: no/); assert.match(r.stdout, /Agent return: clean\n$/);
}));
test('HEAD moved reports exact commits and ahead count', () => fixture(({ root, git, run }) => {
  const base = git('rev-parse', 'HEAD'); writeFileSync(path.join(root, 'tracked'), 'next'); git('commit', '-qam', 'agent change');
  const sha = git('rev-parse', 'HEAD'); const r = run('--base', base, '--json'); const x = JSON.parse(r.stdout);
  assert.equal(r.status, 1); assert.equal(x.headMoved, true); assert.deepEqual(x.commits, [{ sha, subject: 'agent change' }]);
  assert.equal(x.ahead, 1); assert.deepEqual(x.aheadCommits, [`${sha} agent change`]);
  assert.ok(x.reasons.includes('1 commit(s) ahead of upstream'));
}));
for (const kind of ['unstaged', 'staged', 'untracked']) test(`${kind} alone is NOT clean and lists path`, () => fixture(({ root, git, run }) => {
  const name = kind === 'untracked' ? 'new file' : 'tracked'; writeFileSync(path.join(root, name), 'changed');
  if (kind === 'staged') git('add', name);
  const r = run('--json'); const x = JSON.parse(r.stdout);
  assert.deepEqual(x.reasons, [`${kind} changes`]);
  assert.deepEqual(x.changes[kind], [name]); assert.equal(r.status, 1);
}));
test('no upstream explicitly prevents clean verdict', () => fixture(({ git, run }) => {
  git('branch', '--unset-upstream'); const r = run();
  assert.match(r.stdout, /Upstream: no upstream/); assert.match(r.stdout, /NOT clean \(no upstream\)/);
  assert.equal(r.status, 1);
}));
for (const [marker, operation] of [['rebase-merge', 'rebase'], ['rebase-apply', 'rebase'], ['MERGE_HEAD', 'merge'], ['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert']]) {
  test(`${marker} in progress is reported`, () => fixture(({ root, git, run }) => {
    const p = path.resolve(root, git('rev-parse', '--git-path', marker));
    if (marker.startsWith('rebase')) mkdirSync(p); else writeFileSync(p, git('rev-parse', 'HEAD'));
    const r = run('--json'); const x = JSON.parse(r.stdout); assert.equal(r.status, 1);
    assert.deepEqual(x.operations, [operation]); assert.ok(x.reasons.includes(`${operation} in progress`));
  }));
}
for (const [command, operation] of [['pick', 'cherry-pick'], ['revert', 'revert']]) {
  test(`sequencer ${command} without HEAD marker is in progress`, () => fixture(({ root, git, run }) => {
    const dir = path.resolve(root, git('rev-parse', '--git-path', 'sequencer'));
    mkdirSync(dir); writeFileSync(path.join(dir, 'todo'), `${command} ${git('rev-parse', 'HEAD')} base\n`);
    const r = run('--json'); const x = JSON.parse(r.stdout);
    assert.deepEqual(x.operations, [operation]); assert.deepEqual(x.reasons, [`${operation} in progress`]); assert.equal(r.status, 1);
  }));
}
test('sequencer directory without task list is still in progress', () => fixture(({ root, git, run }) => {
  mkdirSync(path.resolve(root, git('rev-parse', '--git-path', 'sequencer')));
  const r = run('--json'); assert.equal(r.stderr, '', 'Missing sequencer task-list must not be an own error');
  const x = JSON.parse(r.stdout);
  assert.deepEqual(x.operations, ['sequencer']); assert.deepEqual(x.reasons, ['sequencer in progress']); assert.equal(r.status, 1);
}));
test('named branch checks that branch upstream instead of HEAD upstream', () => fixture(({ git, run }) => {
  git('branch', 'other'); const r = run('--branch', 'other', '--json'); const x = JSON.parse(r.stdout);
  assert.equal(r.status, 1); assert.equal(x.branch, 'other'); assert.equal(x.upstream, null);
}));
test('detached worktree is inspected, not an own error', () => fixture(({ root, git }) => {
  const worktree = path.join(root, 'detached'); git('worktree', 'add', '--detach', worktree, 'HEAD');
  const r = spawnSync(process.execPath, [script, '--repo', worktree, '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 1); const x = JSON.parse(r.stdout); assert.equal(x.branch, null); assert.deepEqual(x.reasons, ['no upstream']);
}));
test('read-only: status, HEAD and index byte-identical', () => fixture(({ root, git, run }) => {
  writeFileSync(path.join(root, 'tracked'), 'staged'); git('add', 'tracked'); writeFileSync(path.join(root, 'tracked'), 'unstaged');
  writeFileSync(path.join(root, 'new'), 'untracked');
  const before = snapshot(root, git);
  assert.equal(run().status, 1);
  assert.deepEqual(snapshot(root, git), before);
}));
test('read-only: stale index bytes and mtime cannot refresh', () => fixture(({ root, git, run }) => {
  // Same content, stale worktree stat cache; no refreshing status before the snapshot.
  utimesSync(path.join(root, 'tracked'), new Date('2001-01-01'), new Date('2001-01-01'));
  utimesSync(path.join(root, '.git/index'), new Date('2000-01-01'), new Date('2000-01-01'));
  const before = snapshot(root, git); const r = run();
  assert.deepEqual(snapshot(root, git), before, 'Read-only check must preserve stale index bytes and mtime');
  assert.equal(r.status, 0);
}));
test('read-only: FETCH_HEAD and refs cannot fetch a newer upstream commit', () => fixture(({ root, git, run }) => {
  const remote = path.join(root, 'remote.git'); const writer = path.join(root, 'writer');
  const exclude = path.join(root, '.git/info/exclude');
  writeFileSync(exclude, readFileSync(exclude, 'utf8') + '\nremote.git/\nwriter/\n');
  const branch = git('symbolic-ref', '--short', 'HEAD');
  git('init', '--bare', '-q', remote); git('--git-dir', remote, 'symbolic-ref', 'HEAD', `refs/heads/${branch}`);
  git('remote', 'add', 'origin', remote); git('push', '-qu', 'origin', branch); git('fetch', '-q', 'origin');
  git('clone', '-q', remote, writer); git('-C', writer, 'config', 'user.name', 'Fixture'); git('-C', writer, 'config', 'user.email', 'fixture@example.test');
  writeFileSync(path.join(writer, 'new'), 'remote advance'); git('-C', writer, 'add', 'new'); git('-C', writer, 'commit', '-qm', 'remote advance'); git('-C', writer, 'push', '-q');
  const remoteRef = path.join(root, '.git', 'refs/remotes/origin', branch);
  assert.notEqual(readFileSync(remoteRef, 'utf8').trim(), git('-C', writer, 'rev-parse', 'HEAD'), 'Fixture must have an unfetched upstream commit');
  const before = snapshot(root, git); const r = run();
  assert.deepEqual(snapshot(root, git), before, 'Read-only check must preserve FETCH_HEAD and ref bytes and mtime');
  assert.equal(r.status, 0);
}));
test('non-repo and missing path return own error exit 2', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'not-git-'));
  try { for (const p of [root, path.join(root, 'missing')]) {
    const r = spawnSync(process.execPath, [script, '--repo', p], { encoding: 'utf8' });
    assert.equal(r.status, 2); assert.match(r.stderr, /Agent return check error:/);
  } } finally { rmSync(root, { recursive: true, force: true }); }
});
