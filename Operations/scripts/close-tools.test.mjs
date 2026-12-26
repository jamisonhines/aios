import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, statSync, utimesSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const dir = path.dirname(fileURLToPath(import.meta.url));
function fixture(fn) {
  const root = mkdtempSync(path.join(tmpdir(), 'close-tools-'));
  try { return fn(root); } finally { rmSync(root, { recursive: true, force: true }); }
}
function run(bin, args, cwd, env) { return spawnSync(bin, args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8' }); }
function put(root, name, data) { const file = path.join(root, name); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, data); }
test('secret scan only staged paths, reports offending path and exits nonzero', () => fixture(root => {
  run('git', ['init', '-q'], root);
  put(root, 'unstaged.txt', 'safe'); run('git', ['add', 'unstaged.txt'], root);
  run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'base'], root);
  put(root, 'staged.txt', 'sk-' + 'a'.repeat(20)); put(root, 'unstaged.txt', 'ghp_' + 'b'.repeat(20));
  run('git', ['add', 'staged.txt'], root);
  let result = run('node', [path.join(dir, 'close-secret-scan.mjs')], root);
  assert.equal(result.status, 1); assert.equal(result.stdout.trim(), 'staged.txt');
  put(root, 'staged.txt', 'safe');
  result = run('node', [path.join(dir, 'close-secret-scan.mjs')], root);
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout.trim(), 'staged.txt');
}));
test('secret scan ignores secret in unstaged worktree copy of safe index', () => fixture(root => {
  run('git', ['init', '-q'], root);
  put(root, 'safe.txt', 'safe'); run('git', ['add', 'safe.txt'], root);
  put(root, 'safe.txt', 'sk-' + 'a'.repeat(20));
  const result = run('node', [path.join(dir, 'close-secret-scan.mjs')], root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
}));
test('secret scan reports a staged symlink replaced by a regular file holding a key', () => fixture(root => {
  run('git', ['init', '-q'], root);
  put(root, 'target.txt', 'safe');
  symlinkSync('target.txt', path.join(root, 'link.txt'));
  run('git', ['add', '.'], root);
  run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'base'], root);
  rmSync(path.join(root, 'link.txt'));
  put(root, 'link.txt', 'sk-' + 'a'.repeat(20));
  run('git', ['add', 'link.txt'], root);
  // Guard the fixture: git must call this a type change, not an add or a modify.
  assert.equal(run('git', ['diff', '--cached', '--name-status'], root).stdout, 'T\tlink.txt\n');
  const result = run('node', [path.join(dir, 'close-secret-scan.mjs')], root);
  assert.equal(result.status, 1, 'type-changed file with a key must exit non-zero');
  assert.equal(result.stdout.trim(), 'link.txt');
}));
test('secret scan reports a key added to an already committed file', () => fixture(root => {
  run('git', ['init', '-q'], root);
  put(root, 'notes.md', 'safe\n'); run('git', ['add', '.'], root);
  run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'base'], root);
  put(root, 'notes.md', 'safe\nkey: sk-' + 'a'.repeat(20) + '\n'); run('git', ['add', '.'], root);
  // Guard the fixture: git must call this a modify.
  assert.equal(run('git', ['diff', '--cached', '--name-status'], root).stdout, 'M\tnotes.md\n');
  const result = run('node', [path.join(dir, 'close-secret-scan.mjs')], root);
  assert.equal(result.status, 1, 'edited file with a key must exit non-zero');
  assert.equal(result.stdout.trim(), 'notes.md');
}));
// Every key is assembled at run time, so this file never holds one. Bodies follow the issuers' real shapes: hyphens and
// underscores early, and no unbroken run of 20 after the prefix where the real format has none.
const body = (...sizes) => sizes.map((n, i) => 'aB3dE5gH7jK9mN1pQ2rS4tU6vW8xY0zA'.repeat(4).slice(i, i + n));
const KEYS = {
  'plain-sk': 'sk-' + body(24)[0],
  'anthropic-api': ['sk', 'ant', 'api03', ...body(12, 15, 9)].join('-'),
  'anthropic-short': ['sk', 'ant', body(20)[0]].join('-'),
  'openai-project': ['sk', 'proj', body(9, 14, 11).join('_')].join('-'),
  'openai-service': ['sk', 'svcacct', body(9, 14, 11).join('-')].join('-'),
  'openai-admin': ['sk', 'admin', body(9, 14, 11).join('-')].join('-'),
  'github-fine-grained': ['github', 'pat', ...body(22, 59)].join('_'),
  'github-ghp': 'ghp_' + body(36)[0],
  'github-gho': 'gho_' + body(36)[0],
  'github-ghu': 'ghu_' + body(36)[0],
  'github-ghs': 'ghs_' + body(36)[0],
  'github-ghs-stateless': 'ghs_1234567_eyJ' + body(33, 40, 43).join('.'),
  'github-ghr': 'ghr_' + body(36)[0],
  'slack': 'xox' + 'b-',
  'aws': 'AKIA' + 'A1B2C3D4'.repeat(2),
  'private-key': '-----BEGIN RSA ' + 'PRIVATE KEY-----',
};
for (const [name, key] of Object.entries(KEYS)) {
  test(`secret scan reports a staged key: ${name}`, () => fixture(root => {
    run('git', ['init', '-q'], root);
    // The three usual places: a .env line, a JSON value, and right after an escaped newline.
    put(root, 'key.env', `KEY=${key}\n`); put(root, 'key.json', `{"k":"${key}"}`); put(root, 'key.log', `"a\\n${key}\\n"`);
    put(root, 'safe.txt', 'safe'); run('git', ['add', '.'], root);
    const result = run('node', [path.join(dir, 'close-secret-scan.mjs')], root);
    assert.equal(result.stdout, 'key.env\nkey.json\nkey.log\n', `${name} must be named`);
    assert.equal(result.status, 1, result.stderr);
  }));
}
test('secret scan does not report task ids and ordinary hyphenated or underscored words', () => fixture(root => {
  run('git', ['init', '-q'], root);
  const harmless = ['tsk-2026-05-10-002-rotate-vercel-secret', '[[tsk-2026-05-10-002-rotate-vercel-secret-and-every-other-key]]',
    'task-proj-dashboard-redesign-second-round', 'risk-admin-access-review-for-every-quarter', 'desk-ant-colony-optimisation-notes-2026',
    'highs_and_lows_by_region_and_by_month', 'sk-ant-...', 'sk-proj-<your key>', 'gho_...', 'github_pat_...'];
  harmless.forEach((text, i) => put(root, `safe-${i}.md`, `see ${text} here\n`));
  put(root, `Operations/tasks/open/${harmless[0]}.md`, `id: ${harmless[0]}\n`);
  run('git', ['add', '.'], root);
  const result = run('node', [path.join(dir, 'close-secret-scan.mjs')], root);
  assert.equal(result.stdout, ''); assert.equal(result.status, 0, result.stderr);
}));
test('secret scan fails closed when git cannot read the index', () => fixture(root => {
  const result = run('node', [path.join(dir, 'close-secret-scan.mjs')], root);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Secret scan failed:/);
}));
test('roster reports unmatched future role but not matched role', () => fixture(root => {
  put(root, 'Agents/a.md', 'the future Coder and future Navigator');
  put(root, 'Operations/learning/roster-gaps.md', '### R-2026-01-01-01\n- gap: future Coder\n');
  const result = run('node', [path.join(dir, 'roster-future-grep.mjs'), root], root);
  assert.equal(result.status, 0); assert.match(result.stdout, /Agents\/a.md:1: future Navigator/);
  assert.doesNotMatch(result.stdout, /future Coder/);
}));
test('hygiene lists stray root, old unchecked item, high memory and newest reopened only', () => fixture(root => {
  run('git', ['init', '-q'], root);
  put(root, 'tracked.txt', 'ok'); run('git', ['add', 'tracked.txt'], root);
  put(root, 'cache/file', 'stray');
  put(root, 'Wiki/Meetings/_to-file.md', '## Meeting - 2026-01-01\n- [ ] old\n## Meeting - 2026-01-19\n- [ ] recent\n- [x] done\n');
  put(root, 'Operations/learning/scans/2026-01-20-review-queue.md', '## REOPENED\n- `latest` (L-2026-01-20-01, occurrences 2): lesson\n## Promote\n- no\n');
  put(root, 'Operations/learning/scans/2026-01-19-review-queue.md', '## REOPENED\n- `stale` (L-2026-01-19-01, occurrences 2): lesson\n');
  const home = path.join(root, 'home'); put(home, `.claude/projects/${path.resolve(root).replaceAll('/', '-')}/memory/MEMORY.md`, 'x'.repeat(18001));
  const result = run('node', [path.join(dir, 'close-hygiene-check.mjs'), root, home, '2026-01-20'], root);
  assert.equal(result.status, 0, result.stderr);
  for (const text of ['Vault-root drift: cache', 'old', '18001 bytes (WARN', '- latest (L-2026-01-20-01)']) assert.ok(result.stdout.includes(text), text);
  assert.doesNotMatch(result.stdout, /recent|stale|done/);
}));
test('hygiene compares newest queue with queue in force at prior close', () => fixture(root => {
  run('git', ['init', '-q'], root);
  put(root, 'Wiki/Meetings/_to-file.md', '');
  put(root, 'Operations/learning/scans/2026-01-18-review-queue.md', 'generated: 2026-01-18T11:00:00Z\n## REOPENED\n- `old` (L-2026-01-18-01, occurrences 2): lesson\n');
  put(root, 'Operations/learning/scans/2026-01-20-review-queue.md', 'generated: 2026-01-20T03:30:00Z\n## REOPENED\n- `old` (L-2026-01-20-01, occurrences 3): lesson\n- `new` (L-2026-01-20-02, occurrences 2): lesson\n');
  run('git', ['add', '.'], root);
  run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'close-session 2026-01-18: prior'], root, { GIT_AUTHOR_DATE: '2026-01-18T12:00:00Z', GIT_COMMITTER_DATE: '2026-01-18T12:00:00Z' });
  const home = path.join(root, 'home'); put(home, `.claude/projects/${path.resolve(root).replaceAll('/', '-')}/memory/MEMORY.md`, 'ok');
  const result = run('node', [path.join(dir, 'close-hygiene-check.mjs'), root, home, '2026-01-20'], root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /- new \(L-2026-01-20-02\)/);
  assert.doesNotMatch(result.stdout, /- old \(L-2026-01-20-01\)/);
  assert.match(result.stdout, /1 more reopened lessons unchanged since last close/);
}));
test('hygiene selects latest close and latest queue by timestamp, not date or snapshot', () => fixture(root => {
  run('git', ['init', '-q'], root);
  put(root, 'Wiki/Meetings/_to-file.md', '');
  const scans = 'Operations/learning/scans/';
  put(root, scans + '2026-01-17-review-queue.md', 'generated: 2026-01-17T03:30:00Z\n## REOPENED\n- `older` (L-2026-01-17-01, occurrences 2): lesson\n');
  put(root, scans + '2026-01-18-review-queue.md', 'generated: 2026-01-18T03:30:00Z\n## REOPENED\n- `old` (L-2026-01-18-01, occurrences 2): lesson\n');
  put(root, scans + '2026-01-19-review-queue.md', 'generated: 2026-01-19T03:30:00Z\n## REOPENED\n- `future` (L-2026-01-19-01, occurrences 2): lesson\n');
  put(root, scans + '2026-01-20-review-queue.md', 'generated: 2026-01-20T03:30:00Z\n## REOPENED\n- `old` (L-2026-01-20-01, occurrences 3): lesson\n- `new` (L-2026-01-20-02, occurrences 2): lesson\n');
  function commit(subject, date) {
    put(root, 'tracked.txt', subject); run('git', ['add', '.'], root);
    const result = run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', subject], root,
      { GIT_AUTHOR_DATE: `${date}T04:00:00Z`, GIT_COMMITTER_DATE: `${date}T04:00:00Z` });
    assert.equal(result.status, 0, result.stderr);
  }
  commit('close-session 2026-01-17: first', '2026-01-17');
  commit('close-session 2026-01-18: second', '2026-01-18');
  commit('snapshot 2026-01-19: background', '2026-01-19');
  const home = path.join(root, 'home'); put(home, `.claude/projects/${path.resolve(root).replaceAll('/', '-')}/memory/MEMORY.md`, 'ok');
  const result = run('node', [path.join(dir, 'close-hygiene-check.mjs'), root, home, '2026-01-20'], root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /- new \(L-2026-01-20-02\)/);
  assert.doesNotMatch(result.stdout, /- old \(L-2026-01-20-01\)/);
  assert.match(result.stdout, /1 more reopened lessons unchanged since last close/);
}));
test('hygiene rejects a queue generated later the same day as close', () => fixture(root => {
  run('git', ['init', '-q'], root); put(root, 'Wiki/Meetings/_to-file.md', '');
  put(root, 'Operations/learning/scans/2026-01-18-review-queue.md', 'generated: 2026-01-18T03:30:00Z\n## REOPENED\n- `future` (L-2026-01-18-01, occurrences 2): lesson\n');
  put(root, 'tracked.txt', 'base'); run('git', ['add', '.'], root);
  run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'close-session 2026-01-18: early'], root,
    { GIT_AUTHOR_DATE: '2026-01-18T01:42:00Z', GIT_COMMITTER_DATE: '2026-01-18T01:42:00Z' });
  const home = path.join(root, 'home'); put(home, `.claude/projects/${path.resolve(root).replaceAll('/', '-')}/memory/MEMORY.md`, 'ok');
  const result = run('node', [path.join(dir, 'close-hygiene-check.mjs'), root, home, '2026-01-18'], root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No prior close-session queue found/);
  assert.match(result.stdout, /- future \(L-2026-01-18-01\)/);
}));
test('hygiene falls back to queue mtime when generated timestamp is absent', () => fixture(root => {
  run('git', ['init', '-q'], root); put(root, 'Wiki/Meetings/_to-file.md', '');
  const old = 'Operations/learning/scans/2026-01-18-review-queue.md';
  put(root, old, '## REOPENED\n- `old` (L-2026-01-18-01, occurrences 2): lesson\n');
  utimesSync(path.join(root, old), new Date('2026-01-18T01:00:00Z'), new Date('2026-01-18T01:00:00Z'));
  put(root, 'Operations/learning/scans/2026-01-19-review-queue.md', 'generated: 2026-01-19T03:30:00Z\n## REOPENED\n- `old` (L-2026-01-19-01, occurrences 3): lesson\n- `new` (L-2026-01-19-02, occurrences 2): lesson\n');
  run('git', ['add', '.'], root);
  const commit = run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'close-session 2026-01-18: prior'], root,
    { GIT_AUTHOR_DATE: '2026-01-18T02:00:00Z', GIT_COMMITTER_DATE: '2026-01-18T02:00:00Z' });
  assert.equal(commit.status, 0, commit.stderr);
  const home = path.join(root, 'home'); put(home, `.claude/projects/${path.resolve(root).replaceAll('/', '-')}/memory/MEMORY.md`, 'ok');
  const result = run('node', [path.join(dir, 'close-hygiene-check.mjs'), root, home, '2026-01-19'], root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /1 more reopened lessons unchanged since last close/);
  assert.match(result.stdout, /- new \(L-2026-01-19-02\)/);
}));
test('hygiene mtime fallback is the real file mtime, not a constant', () => fixture(root => {
  run('git', ['init', '-q'], root); put(root, 'Wiki/Meetings/_to-file.md', '');
  const scans = 'Operations/learning/scans/';
  const before = scans + '2026-01-18-review-queue.md';
  put(root, before, '## REOPENED\n- `correct-prior` (L-2026-01-18-01, occurrences 2): lesson\n');
  utimesSync(path.join(root, before), new Date('2026-01-18T01:00:00Z'), new Date('2026-01-18T01:00:00Z'));
  const after = scans + '2026-01-19-review-queue.md';
  put(root, after, '## REOPENED\n- `poison-should-be-excluded` (L-2026-01-19-01, occurrences 2): lesson\n');
  utimesSync(path.join(root, after), new Date('2026-01-19T09:00:00Z'), new Date('2026-01-19T09:00:00Z'));
  put(root, scans + '2026-01-20-review-queue.md', 'generated: 2026-01-20T03:30:00Z\n## REOPENED\n- `correct-prior` (L-2026-01-20-01, occurrences 3): lesson\n- `poison-should-be-excluded` (L-2026-01-20-02, occurrences 3): lesson\n- `brand-new` (L-2026-01-20-03, occurrences 2): lesson\n');
  run('git', ['add', '.'], root);
  const commit = run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'close-session 2026-01-18: prior'], root,
    { GIT_AUTHOR_DATE: '2026-01-18T02:00:00Z', GIT_COMMITTER_DATE: '2026-01-18T02:00:00Z' });
  assert.equal(commit.status, 0, commit.stderr);
  const home = path.join(root, 'home'); put(home, `.claude/projects/${path.resolve(root).replaceAll('/', '-')}/memory/MEMORY.md`, 'ok');
  const result = run('node', [path.join(dir, 'close-hygiene-check.mjs'), root, home, '2026-01-20'], root);
  assert.equal(result.status, 0, result.stderr);
  // The 2026-01-19 queue's real mtime is AFTER the close, so it must be excluded from
  // "previous" (only 2026-01-18 qualifies). A mutant that replaces the mtime fallback
  // with a constant (e.g. 0) makes both no-generated queues tie and lets the later
  // filename win instead, flipping which sigs count as "already known".
  assert.match(result.stdout, /- poison-should-be-excluded \(/);
  assert.doesNotMatch(result.stdout, /- correct-prior \(/);
  assert.match(result.stdout, /- brand-new \(/);
}));
test('close protocol retains all 16 numbered safety steps and stays under budget', () => {
  const text = readFileSync(path.join(dir, '../../.claude/commands/close-session.md'), 'utf8');
  assert.ok(Buffer.byteLength(text) < 14000);
  for (let n = 1; n <= 16; n++) assert.match(text, new RegExp(`^${n}\\. \\*\\*`, 'm'));
  for (const anchor of ['coordination-report.mjs', 'close-secret-scan.mjs', 'close-hygiene-check.mjs',
    'roster-future-grep.mjs', 'explicit owner authorization', 'Never force-push', 'starter prompt', 'Do not assume either repo has a remote']) {
    assert.ok(text.includes(anchor), anchor);
  }
  assert.match(text, /node Operations\/scripts\/close-secret-scan\.mjs/);
  assert.match(text, /`python3 Operations\/scripts\/friction-log-append\.py /);
  assert.ok(statSync(path.join(dir, 'friction-log-append.py')).isFile(), 'script exists');
  assert.doesNotMatch(text, /\/Users\/owner\/AIOS\/Operations\/scripts\//);
});
test('hook entry allows snapshot read and write, denies unclaimed app write', () => fixture(root => {
  const repo = path.join(root, 'example'); mkdirSync(path.join(repo, 'app'), { recursive: true });
  mkdirSync(path.join(repo, 'knowledge/wiki'), { recursive: true }); run('git', ['init', '-q'], repo);
  const projects = path.join(root, 'projects');
  put(projects, 'ops/work-ledger.md', `---\nrepo: ${repo}/app\n---\n## Active sessions\n| Session | Session id | State | Branch | Worktree | Write-set | Started | Last update |\n|---|---|---|---|---|---|---|---|\n| other | other-id | active | b | w | ws | 2026-01-01 | 2026-01-01 |\n`);
  const sessions = path.join(root, 'sessions'); put(sessions, '1.json', JSON.stringify({ sessionId: 'uuid', name: 'mine', kind: 'interactive' }));
  const hook = path.resolve(dir, '../../.claude/hooks/coordination-claim-guard.py');
  const env = { COORDINATION_GUARD_PROJECTS_DIR: projects, COORDINATION_GUARD_SESSIONS_DIR: sessions };
  function call(payload) { return spawnSync('python3', [hook], { input: JSON.stringify({ session_id: 'uuid', cwd: repo, ...payload }), encoding: 'utf8', env: { ...process.env, ...env } }); }
  const read = call({ tool_name: 'Bash', cwd: path.join(repo, 'knowledge/wiki'), tool_input: { command: 'find . -type f' } });
  assert.equal(read.stdout, '');
  const appRead = call({ tool_name: 'Bash', cwd: path.join(repo, 'app'), tool_input: { command: 'find . -type f' } });
  assert.match(appRead.stdout, /BLOCKED by the GL-011 coordination-claim guard/);
  for (const command of ['find . -delete', 'git checkout -- src/a.ts', `python3 -c "open('f','w').write('x')"`]) {
    const mutation = call({ tool_name: 'Bash', cwd: path.join(repo, 'app'), tool_input: { command } });
    assert.equal(mutation.status, 0, mutation.stderr);
    assert.match(mutation.stdout, /BLOCKED by the GL-011 coordination-claim guard/, command);
  }
  const snapshot = call({ tool_name: 'Write', tool_input: { file_path: path.join(repo, 'knowledge/wiki/note.md') } });
  assert.equal(snapshot.stdout, '');
  const app = call({ tool_name: 'Write', tool_input: { file_path: path.join(repo, 'app/src/a.ts') } });
  assert.match(app.stdout, /BLOCKED by the GL-011 coordination-claim guard/);
  const bash = call({ tool_name: 'Bash', cwd: root, tool_input: { command: `echo x > ${repo}/app/src/a.ts` } });
  assert.match(bash.stdout, /BLOCKED by the GL-011 coordination-claim guard/);
}));
