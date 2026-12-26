import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, lstatSync, statSync, utimesSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  apply as rawApply, check, classify, globToRegex, parseManifest, safeRelPath, semverCmp, changelogSince, main, PATHS, blobSha,
  isSafetyConfig, isNeverWrite, gitCommonDir, preflightTargets, verifyRestored, commandPaths, buildHookGate, hiddenEditFlags, pathRuleReason, tokenizeCommand, frontmatterCommands, frontmatterHooks, isInertType,
  findBlock, BLOCK_START, BLOCK_END,
} from './aios-update.mjs';

// The gate now refuses every script and config file. Most tests are about something else, so `apply` allows safety config
// by default; a test about the gate passes allowSafetyConfig: false explicitly.
const apply = (inst, args = {}) => rawApply(inst, { allowSafetyConfig: true, ...args });

// Keep the machine's git config out of the fixtures.
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';
Object.assign(process.env, {
  GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com',
});

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const tmps = [];
process.on('exit', () => { for (const d of tmps) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(path.join(tmpdir(), 'aios-upd-test-')); tmps.push(d); return realpath(d); };
const realpath = d => spawnSync('realpath', [d], { encoding: 'utf8' }).stdout.trim();
const sh = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const put = (root, files) => {
  for (const [p, c] of Object.entries(files)) {
    if (c === null) { rmSync(path.join(root, p), { force: true }); continue; }
    mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
    writeFileSync(path.join(root, p), c);
  }
};
const commitAll = (root, msg) => { sh(root, 'add', '-A'); sh(root, 'commit', '-q', '-m', msg); return sh(root, 'rev-parse', 'HEAD'); };

// Literal on purpose: importing the constant would let a wrong name pass in both the fixture and the code.
const MANIFEST_PATH = 'Operations/template-manifest.md';
const MANIFEST = `# manifest
\`\`\`aios-framework-paths
skip: SKIPME.md
framework: Agents/*/journal/_template.md
skip: Agents/*/journal/**
hold: held/**
seed: Instance/**
seed: seedfile.md
framework: AGENTS.md
framework: VERSION
framework: CHANGELOG.md
framework: ${MANIFEST_PATH}
framework: Agents/**
framework: scripts/**
\`\`\`
`;
const DOCS_ONLY_OMIT = ['scripts/tool.sh'];
const V1 = {
  [MANIFEST_PATH]: MANIFEST,
  VERSION: '1.0.0\n',
  'CHANGELOG.md': '# Changelog\n\n## 1.0.0\n- first\n',
  'AGENTS.md': 'framework agents v1\n',
  'Agents/Coder/AGENTS.md': 'coder v1\n',
  'scripts/tool.sh': '#!/bin/sh\necho v1\n',
  'Instance/AGENTS.local.md': 'SEED TEMPLATE\n',
  'seedfile.md': 'seed v1\n',
  'held/plugin.js': 'held v1\n',
  'SKIPME.md': 'skip v1\n',
};

const DOCS_ONLY = Object.fromEntries(Object.entries({ ...V1 }).filter(([p]) => !DOCS_ONLY_OMIT.includes(p)));
function makeTemplate(files = V1) {
  const dir = tmp();
  sh(dir, 'init', '-q', '-b', 'main');
  put(dir, files);
  if (existsSync(path.join(dir, 'scripts/tool.sh'))) chmodSync(path.join(dir, 'scripts/tool.sh'), 0o755);
  commitAll(dir, 'v1');
  return dir;
}
function releaseTemplate(dir, files, msg = 'next') { put(dir, files); return commitAll(dir, msg); }

function makeInstance(template, extra = {}) {
  const dir = tmp();
  sh(dir, 'init', '-q', '-b', 'main');
  put(dir, {
    '.aios-update/config.json': JSON.stringify({ template, ref: 'main' }),
    'Wiki/note.md': 'my private note\n',
    'Journal/day.md': 'dear diary\n',
    ...extra,
  });
  commitAll(dir, 'instance');
  return dir;
}
const read = (root, p) => readFileSync(path.join(root, p), 'utf8');
const A = (o = {}) => ({ ...o });

// All regular files outside .git, with content, for byte-for-byte comparisons.
function snapshot(root) {
  const out = {};
  const walk = rel => {
    for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (e.name === '.git' || (rel === '.aios-update' && e.name === 'cache')) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(r);
      else if (e.isFile()) out[r] = readFileSync(path.join(root, r)).toString('base64');
    }
  };
  walk('');
  return out;
}
const adopted = (inst, extra = {}) => apply(inst, { adopt: true, ...extra });

// ------------------------------------------------------------ manifest rules
test('first matching rule wins and globs stay inside their folder unless **', () => {
  const rules = parseManifest(MANIFEST);
  assert.equal(classify(rules, 'Agents/Coder/journal/_template.md'), 'framework');
  assert.equal(classify(rules, 'Agents/Coder/journal/2026-entry.md'), 'skip');
  assert.equal(classify(rules, 'Agents/Coder/AGENTS.md'), 'framework');
  assert.equal(classify(rules, 'Instance/deep/x.md'), 'seed');
  assert.equal(classify(rules, 'Wiki/note.md'), null);
  assert.ok(globToRegex('a/*/b').test('a/x/b'));
  assert.ok(!globToRegex('a/*/b').test('a/x/y/b'));
  assert.ok(globToRegex('a/**').test('a/x/y/b'));
});
test('the names other tools rely on are pinned by value', () => {
  assert.deepEqual(PATHS, {
    stateDir: '.aios-update', statusFile: 'status.json', stateFile: 'state.json', configFile: 'config.json', cacheDir: 'cache',
    overridesDir: 'overrides', manifest: 'Operations/template-manifest.md', fence: 'aios-framework-paths',
    versionFile: 'VERSION', changelogFile: 'CHANGELOG.md',
  });
});
test('a template without the manifest file is refused by name', () => {
  const t = makeTemplate({ ...V1, [MANIFEST_PATH]: null });
  const inst = makeInstance(t);
  assert.throws(() => check(inst, {}), /template has no Operations\/template-manifest\.md/);
});
test('manifest parser rejects a missing block and an unknown action', () => {
  assert.throws(() => parseManifest('no block here'), /no aios-framework-paths block/);
  assert.throws(() => parseManifest('```aios-framework-paths\nsteal: x\n```'), /bad rule/);
});
test('safeRelPath refuses traversal, absolute paths and git internals in any case', () => {
  for (const bad of ['../x', 'a/../x', '/etc/passwd', 'a/.git/hooks/x', '.git/config', 'a/.GIT/x', 'a//b', 'a\\b', '']) assert.equal(safeRelPath(bad), false, bad);
  for (const ok of ['a/b.md', '.claude/hooks/x.py', 'Agents/Web Builder/AGENTS.md']) assert.equal(safeRelPath(ok), true, ok);
});
test('semver compare and changelog selection', () => {
  assert.ok(semverCmp('1.10.0', '1.9.0') > 0);
  assert.equal(semverCmp('v1.0', '1.0.0'), 0);
  const log = '# C\n\n## 1.2.0\n- c\n\n## 1.1.0\n- b\n\n## 1.0.0\n- a\n';
  assert.equal(changelogSince(log, '1.1.0'), '## 1.2.0\n- c');
  assert.match(changelogSince(log, null), /1\.0\.0/);
});

// --------------------------------------------------------------------- check
test('check writes status.json with version, changelog, file list and no collisions', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  adopted(inst);
  releaseTemplate(t, { VERSION: '1.1.0\n', 'CHANGELOG.md': '# Changelog\n\n## 1.1.0\n- better coder\n\n## 1.0.0\n- first\n', 'Agents/Coder/AGENTS.md': 'coder v2\n' });
  const { status, code } = check(inst, {});
  assert.equal(code, 0);
  assert.equal(status.updateAvailable, true);
  assert.equal(status.template.version, '1.1.0');
  assert.equal(status.installed.version, '1.0.0');
  assert.match(status.changelog, /better coder/);
  assert.doesNotMatch(status.changelog, /## 1\.0\.0/);
  assert.deepEqual(status.files.map(f => f.path).sort(), ['Agents/Coder/AGENTS.md', 'CHANGELOG.md', 'VERSION']);
  assert.deepEqual(status.collisions, []);
  assert.deepEqual(JSON.parse(read(inst, '.aios-update/status.json')).template.version, '1.1.0');
  assert.match(read(inst, '.aios-update/.gitignore'), /status\.json/);
});

test('check --dry-run writes nothing, not even the fetch cache', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  const before = snapshot(inst);
  const head = sh(inst, 'rev-parse', 'HEAD');
  const gitFiles = readdirSync(path.join(inst, '.git')).sort();
  const { status } = check(inst, { dryRun: true });
  assert.ok(status.files.length > 0);
  assert.deepEqual(snapshot(inst), before);
  assert.equal(sh(inst, 'rev-parse', 'HEAD'), head);
  assert.deepEqual(readdirSync(path.join(inst, '.git')).sort(), gitFiles);
  assert.equal(sh(inst, 'status', '--porcelain'), '');
  assert.equal(existsSync(path.join(inst, '.aios-update/cache')), false, 'dry-run must not create the fetch cache');
  assert.equal(existsSync(path.join(gitCommonDir(inst), 'aios-update')), false, 'dry-run must not create the fetch cache');
  assert.equal(existsSync(path.join(inst, '.aios-update/status.json')), false);
});

test('check reports an unreachable template as a status error with exit 2, not a crash', () => {
  const inst = makeInstance('/nonexistent/template');
  const { status, code } = check(inst, {});
  assert.equal(code, 2);
  assert.match(status.error, /could not fetch template/);
  assert.match(read(inst, '.aios-update/status.json'), /could not fetch/);
});

test('check flags an override collision when the template changes an overridden file', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  adopted(inst);
  put(inst, { 'overrides/AGENTS.md': 'my override\n' });
  commitAll(inst, 'add override');
  // override is not yet in effect (local copy is still the template one): apply with the override
  apply(inst, { acceptCollisions: true });
  releaseTemplate(t, { 'AGENTS.md': 'framework agents v2\n' });
  const { status } = check(inst, {});
  assert.deepEqual(status.collisions.map(c => [c.path, c.type]), [['AGENTS.md', 'override']]);
});

// --------------------------------------------------------------------- apply
test('apply makes exactly one commit, prints its sha, and touches no instance-owned file', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { 'Agents/Local/AGENTS.md': 'instance-only agent\n', 'seedfile.md': 'MY seed\n', 'held/plugin.js': 'MY held\n' });
  const before = snapshot(inst);
  const head = sh(inst, 'rev-parse', 'HEAD');
  const r = adopted(inst);
  assert.equal(r.code, 0);
  assert.equal(sh(inst, 'rev-parse', 'HEAD'), r.committed);
  assert.equal(sh(inst, 'rev-list', '--count', `${head}..HEAD`), '1');
  assert.equal(sh(inst, 'rev-parse', 'HEAD~1'), head);
  const after = snapshot(inst);
  for (const [p, v] of Object.entries(before)) assert.equal(after[p], v, `instance file changed: ${p}`);
  assert.equal(read(inst, 'Agents/Local/AGENTS.md'), 'instance-only agent\n');
  assert.equal(read(inst, 'seedfile.md'), 'MY seed\n');
  assert.equal(read(inst, 'held/plugin.js'), 'MY held\n');
  assert.equal(read(inst, 'AGENTS.md'), 'framework agents v1\n');
  assert.equal(read(inst, 'Instance/AGENTS.local.md'), 'SEED TEMPLATE\n');
  assert.equal(existsSync(path.join(inst, 'SKIPME.md')), false);
  assert.ok(lstatSync(path.join(inst, 'scripts/tool.sh')).mode & 0o100, 'exec bit kept');
  const changed = sh(inst, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort();
  assert.ok(changed.includes('.aios-update/state.json'));
  assert.ok(!changed.some(p => p.startsWith('Wiki/') || p.startsWith('Journal/')));
});

test('apply never deletes: a file the template stops shipping is reported and kept', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  adopted(inst);
  releaseTemplate(t, { 'Agents/Coder/AGENTS.md': null, 'VERSION': '1.0.1\n' });
  const r = apply(inst, {});
  assert.equal(r.code, 0);
  assert.deepEqual(r.summary.removedUpstream, ['Agents/Coder/AGENTS.md']);
  assert.equal(read(inst, 'Agents/Coder/AGENTS.md'), 'coder v1\n');
});

test('seed files are created when missing and never overwritten later', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  adopted(inst);
  put(inst, { 'Instance/AGENTS.local.md': 'OWNED BY INSTANCE\n' });
  commitAll(inst, 'edit addendum');
  releaseTemplate(t, { 'Instance/AGENTS.local.md': 'SEED v2\n', 'VERSION': '1.0.2\n' });
  const r = apply(inst, {});
  assert.equal(r.code, 0);
  assert.equal(read(inst, 'Instance/AGENTS.local.md'), 'OWNED BY INSTANCE\n');
  assert.ok(!r.summary.files.some(f => f.path.startsWith('Instance/')));
});

test('override is reapplied on top of a framework swap and the file collision is flagged', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { 'overrides/Agents/Coder/AGENTS.md': 'coder OVERRIDE\n' });
  const first = adopted(inst, { acceptCollisions: true });
  assert.equal(first.code, 0);
  assert.equal(read(inst, 'Agents/Coder/AGENTS.md'), 'coder OVERRIDE\n');
  // template changes the overridden file: refused until reviewed, then override still wins
  releaseTemplate(t, { 'Agents/Coder/AGENTS.md': 'coder v2\n', 'AGENTS.md': 'framework agents v2\n' });
  const refused = apply(inst, {});
  assert.equal(refused.code, 3);
  assert.match(refused.refused.join(), /Agents\/Coder\/AGENTS\.md \[override\]/);
  assert.equal(read(inst, 'AGENTS.md'), 'framework agents v1\n', 'refusal wrote nothing');
  const ok = apply(inst, { acceptCollisions: true });
  assert.equal(ok.code, 0);
  assert.equal(read(inst, 'Agents/Coder/AGENTS.md'), 'coder OVERRIDE\n');
  assert.equal(read(inst, 'AGENTS.md'), 'framework agents v2\n');
});

test('override aimed at a non-framework path is ignored and reported, never written', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { 'overrides/Wiki/note.md': 'hijack\n', 'overrides/seedfile.md': 'hijack\n' });
  const r = adopted(inst);
  assert.deepEqual(r.summary.ignoredOverrides.sort(), ['Wiki/note.md', 'seedfile.md']);
  assert.equal(read(inst, 'Wiki/note.md'), 'my private note\n');
});

test('refuses on uncommitted changes in framework paths, tracked or untracked, and writes nothing', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  adopted(inst);
  releaseTemplate(t, { 'VERSION': '1.0.3\n' });
  for (const dirty of [{ 'AGENTS.md': 'hand edit\n' }, { 'Agents/Coder/new-untracked.md': 'x\n' }]) {
    put(inst, dirty);
    const before = snapshot(inst);
    const head = sh(inst, 'rev-parse', 'HEAD');
    const r = apply(inst, {});
    assert.equal(r.code, 3);
    assert.match(r.refused.join(), /uncommitted changes in framework paths/);
    assert.deepEqual(snapshot(inst), before);
    assert.equal(sh(inst, 'rev-parse', 'HEAD'), head);
    sh(inst, 'checkout', '--', '.'); sh(inst, 'clean', '-fdq', '--', 'Agents');
  }
});

test('dirtyFrameworkPaths reports framework, override and state paths and nothing else', async () => {
  const { dirtyFrameworkPaths } = await import('./aios-update.mjs');
  const t = makeTemplate();
  const inst = makeInstance(t);
  adopted(inst);
  put(inst, { 'AGENTS.md': 'hand edit\n', 'Agents/x.md': 'new\n', 'overrides/z.md': 'o\n', 'Wiki/note.md': 'edit\n', 'seedfile.md': 'seed edit\n', '.aios-update/state.json': '{"hand":"edited"}\n' });
  assert.deepEqual(dirtyFrameworkPaths(inst, parseManifest(MANIFEST)), ['.aios-update/state.json', 'AGENTS.md', 'Agents/x.md', 'overrides/z.md']);
});

test('uncommitted changes outside framework paths do not block an update', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  adopted(inst);
  releaseTemplate(t, { 'VERSION': '1.0.4\n' });
  put(inst, { 'Wiki/note.md': 'half-written\n', 'Journal/new.md': 'new\n' });
  const r = apply(inst, {});
  assert.equal(r.code, 0);
  assert.equal(read(inst, 'Wiki/note.md'), 'half-written\n');
  assert.equal(sh(inst, 'status', '--porcelain').split('\n').map(l => l.trim()).sort().join('|'), '?? Journal/new.md|M Wiki/note.md');
});

test('git revert of the update commit restores the previous state exactly', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  const before = snapshot(inst);
  const r = adopted(inst);
  assert.notDeepEqual(snapshot(inst), before);
  sh(inst, 'revert', '--no-edit', r.committed);
  assert.deepEqual(snapshot(inst), before);
});

test('apply --dry-run prints the file list and writes nothing', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  const before = snapshot(inst);
  const head = sh(inst, 'rev-parse', 'HEAD');
  const gitFiles = readdirSync(path.join(inst, '.git')).sort();
  const r = apply(inst, { dryRun: true, adopt: true });
  assert.equal(r.committed, null);
  assert.ok(r.summary.files.some(f => f.path === 'AGENTS.md'));
  assert.deepEqual(snapshot(inst), before);
  assert.equal(sh(inst, 'rev-parse', 'HEAD'), head);
  assert.deepEqual(readdirSync(path.join(inst, '.git')).sort(), gitFiles);
  assert.equal(existsSync(path.join(inst, '.aios-update/cache')), false, 'dry-run must not create the fetch cache');
  assert.equal(existsSync(path.join(gitCommonDir(inst), 'aios-update')), false, 'dry-run must not create the fetch cache');
  assert.equal(existsSync(path.join(inst, '.aios-update/state.json')), false);
});

test('first apply over differing existing framework files needs --adopt', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { 'AGENTS.md': 'old scaffold agents\n' });
  const r = apply(inst, {});
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /no install baseline/);
  assert.equal(read(inst, 'AGENTS.md'), 'old scaffold agents\n');
  assert.equal(apply(inst, { adopt: true }).code, 0);
  assert.equal(read(inst, 'AGENTS.md'), 'framework agents v1\n');
});

test('an instance edit to a framework file is a collision when the template changes it, and left alone when it does not', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  adopted(inst);
  put(inst, { 'AGENTS.md': 'instance tweak\n' });
  commitAll(inst, 'tweak framework file');
  releaseTemplate(t, { 'VERSION': '1.0.5\n' });
  const quiet = apply(inst, {});
  assert.equal(quiet.code, 0);
  assert.deepEqual(quiet.summary.localEdits, ['AGENTS.md']);
  assert.equal(read(inst, 'AGENTS.md'), 'instance tweak\n');
  releaseTemplate(t, { 'AGENTS.md': 'framework agents v3\n' });
  const refused = apply(inst, {});
  assert.equal(refused.code, 3);
  assert.match(refused.refused.join(), /AGENTS\.md \[local-edit\]/);
  assert.equal(read(inst, 'AGENTS.md'), 'instance tweak\n');
  assert.equal(apply(inst, { acceptCollisions: true }).code, 0);
  assert.equal(read(inst, 'AGENTS.md'), 'framework agents v3\n');
});

test('a second apply with nothing new makes no commit', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  adopted(inst);
  const head = sh(inst, 'rev-parse', 'HEAD');
  const r = apply(inst, {});
  assert.equal(r.committed, null);
  assert.equal(r.upToDate, true);
  assert.equal(sh(inst, 'rev-parse', 'HEAD'), head);
});

test('a failing commit rolls the working tree back to exactly where it started', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { 'AGENTS.md': 'old scaffold agents\n' });
  adopted(inst);
  releaseTemplate(t, { 'AGENTS.md': 'framework agents v2\n', 'Agents/New/AGENTS.md': 'brand new\n', 'VERSION': '2.0.0\n' });
  const hook = path.join(inst, '.git/hooks/pre-commit');
  writeFileSync(hook, '#!/bin/sh\nexit 1\n'); chmodSync(hook, 0o755);
  const before = snapshot(inst);
  const head = sh(inst, 'rev-parse', 'HEAD');
  assert.throws(() => apply(inst, {}), /rolled back/);
  assert.deepEqual(snapshot(inst), before);
  assert.equal(sh(inst, 'rev-parse', 'HEAD'), head);
  assert.equal(sh(inst, 'status', '--porcelain'), '');
});

test('refuses on a detached HEAD', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  sh(inst, 'checkout', '-q', '--detach');
  const r = apply(inst, { adopt: true });
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /detached/);
});

test('refuses an option-looking template source or ref', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  assert.throws(() => check(inst, { template: '--upload-pack=evil' }), /invalid template source/);
  assert.throws(() => check(inst, { ref: '--evil' }), /invalid ref/);
});

test('works when the instance is a git worktree on a branch; main checkout is untouched', () => {
  const t = makeTemplate();
  const main_ = makeInstance(t);
  const wt = path.join(tmp(), 'wt');
  sh(main_, 'worktree', 'add', '-q', '-b', 'aios-update', wt);
  const mainHead = sh(main_, 'rev-parse', 'HEAD');
  const mainSnap = snapshot(main_);
  const r = adopted(wt);
  assert.equal(r.code, 0);
  assert.equal(sh(wt, 'rev-parse', '--abbrev-ref', 'HEAD'), 'aios-update');
  assert.equal(sh(wt, 'rev-parse', 'HEAD'), r.committed);
  assert.equal(sh(main_, 'rev-parse', 'HEAD'), mainHead);
  assert.deepEqual(snapshot(main_), mainSnap);
});

test('a template path through an instance symlink cannot escape the instance', () => {
  const t = makeTemplate();
  const outside = tmp();
  const inst = makeInstance(t);
  sh(inst, 'rm', '-q', '-r', '--cached', '.', '--ignore-unmatch');
  symlinkSync(outside, path.join(inst, 'Agents'));
  commitAll(inst, 'Agents is a symlink');
  const r = apply(inst, { adopt: true });
  assert.deepEqual(readdirSync(outside), [], 'nothing may be created outside the instance');
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /symlink at Agents/);
});

test('unsafe template path inside a framework folder is refused as a collision, nothing written', async () => {
  const { computePlan } = await import('./aios-update.mjs');
  const inst = makeInstance(makeTemplate());
  const rules = parseManifest(MANIFEST);
  const tree = new Map([['Agents/.git/x', { sha: 'a'.repeat(40), exec: false }], ['Agents/ok.md', { sha: 'b'.repeat(40), exec: false }]]);
  const plan = computePlan({ instance: inst, tree, rules, state: null, overrides: new Map() });
  assert.deepEqual(plan.collisions.map(c => [c.path, c.type]), [['Agents/.git/x', 'unsafe-path']]);
  assert.deepEqual(plan.files.map(f => f.path), ['Agents/ok.md']);
});

test('CLI: dry-run lists files, exits 0; dirty tree exits 3; bad usage exits 1', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  const cli = (...a) => spawnSync('node', [path.join(HERE, 'aios-update.mjs'), ...a], { encoding: 'utf8' });
  const dry = cli('apply', '--instance', inst, '--dry-run', '--adopt', '--allow-safety-config');
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /would change: \d+ file\(s\)/);
  assert.match(dry.stdout, /add\s+AGENTS\.md/);
  assert.equal(cli('bogus').status, 1);
  const real = cli('apply', '--instance', inst, '--adopt', '--allow-safety-config');
  assert.equal(real.status, 0, real.stderr);
  assert.match(real.stdout, new RegExp(`COMMIT ${sh(inst, 'rev-parse', 'HEAD')}`));
  put(inst, { 'AGENTS.md': 'dirty\n' });
  releaseTemplate(t, { VERSION: '9.9.9\n' });
  const refused = cli('apply', '--instance', inst);
  assert.equal(refused.status, 3);
  assert.match(refused.stderr, /REFUSED/);
  assert.equal(main(['check', '--instance', inst, '--dry-run', '--json']), 0);
});

test('blobSha matches git hash-object', () => {
  const d = tmp();
  writeFileSync(path.join(d, 'f'), 'hello\n');
  assert.equal(blobSha(Buffer.from('hello\n')), sh(d, 'hash-object', path.join(d, 'f')));
});

// ------------------------------------------------ the real template manifest
// Only meaningful inside the template repo itself; an instance has its own files.
const isTemplateRepo = existsSync(path.join(REPO, 'PROVENANCE.md')) && !existsSync(path.join(REPO, '.aios-update/state.json')) && existsSync(path.join(REPO, '.git'));
const realRules = () => parseManifest(readFileSync(path.join(REPO, MANIFEST_PATH), 'utf8'));
const tracked = () => spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: REPO, encoding: 'utf8' }).stdout.split('\0').filter(Boolean);

test('I5 the fenced list is the source of truth: every literal path in it exists in the template', { skip: !isTemplateRepo }, () => {
  const missing = realRules().filter(r => !/[*]/.test(r.pattern) && !existsSync(path.join(REPO, r.pattern))).map(r => `${r.action}: ${r.pattern}`);
  assert.deepEqual(missing, [], 'rules naming a file the template does not ship');
});

test('I5 every hook and settings file the template ships is safety config, and settings files are never framework or seed', { skip: !isTemplateRepo }, () => {
  const rules = realRules();
  const files = tracked();
  const safety = files.filter(isSafetyConfig);
  assert.ok(safety.some(p => p.startsWith('.claude/hooks/')), 'the template ships hooks');
  for (const p of safety.filter(f => /settings[^/]*\.json$/.test(f))) assert.equal(classify(rules, p), 'skip', `${p} must be instance-owned`);
  for (const p of files.filter(f => f.startsWith('.claude/hooks/'))) assert.ok(isSafetyConfig(p), p);
});

test('real manifest: every file the template ships has a rule', { skip: !isTemplateRepo }, () => {
  const rules = realRules();
  const orphans = tracked().filter(p => classify(rules, p) === null);
  assert.deepEqual(orphans, [], 'template files with no rule in Operations/template-manifest.md');
});

test('real manifest: every rule matches at least one shipped file (no dead rules)', { skip: !isTemplateRepo }, () => {
  const files = tracked();
  // The public copy is built without these two folders (.publish/exclude.txt). With .publish/ here, every rule must match.
  const leftOut = files.some(f => f.startsWith('.publish/')) ? [] : ['.publish/**', 'Operations/dispatch-bridge/**'];
  const dead = realRules().filter(r => !leftOut.includes(r.pattern) && !files.some(f => r.re.test(f))).map(r => `${r.action}: ${r.pattern}`);
  assert.deepEqual(dead, []);
});

test('real manifest: the walls hold (addendum is a seed, settings are instance-owned, rule files, hooks and the dashboard build are framework, plugin settings and other plugins are held)', { skip: !isTemplateRepo }, () => {
  const rules = realRules();
  const want = {
    'Instance/AGENTS.local.md': 'seed', '.claude/settings.json': 'skip', '.user.yaml': 'seed', 'README.md': 'seed',
    'AGENTS.md': 'framework', 'CLAUDE.md': 'framework', 'VERSION': 'framework', '.claude/hooks/rls-guard.py': 'framework',
    'Operations/scripts/aios-update.mjs': 'framework', 'Agents/Coder/AGENTS.md': 'framework',
    '.obsidian/plugins/aios-dashboard/main.js': 'framework', '.obsidian/plugins/aios-dashboard/manifest.json': 'framework',
    '.obsidian/plugins/aios-dashboard/styles.css': 'framework', '.obsidian/plugins/aios-dashboard/data.json': 'hold',
    '.obsidian/plugins/obsidian-icon-folder/main.js': 'hold', '.obsidian/app.json': 'seed', 'LICENSE': 'skip', 'PROVENANCE.md': 'skip',
    'Agents/Coder/journal/2026-01-01-entry.md': 'skip', 'Operations/learning/friction-log.md': 'seed',
    // the licence notices reach instances (open-source prep REQ-C1); LICENSE and PROVENANCE.md stay template-only
    'Operations/Licenses/THIRD-PARTY-NOTICES.md': 'framework', 'Operations/Licenses/NOTICE-myPKA.md': 'framework',
    'Operations/Licenses/CC-BY-SA-4.0.txt': 'framework', 'Operations/Licenses/myPKA-v5.5.2-LICENSE.txt': 'framework', 'Operations/Licenses/AIOS-MIT.txt': 'framework',
  };
  for (const [p, a] of Object.entries(want)) assert.equal(classify(rules, p), a, p);
});

test('real template applied to a bare instance: one commit, instance content untouched, second apply is a no-op', { skip: !isTemplateRepo }, () => {
  const inst = makeInstance(REPO, { 'Wiki/people/me.md': 'me\n', 'Operations/learning/friction-log.md': 'MY LEDGER\n', 'Agents/Coder/journal/entry.md': 'MY JOURNAL\n' });
  put(inst, { '.aios-update/config.json': JSON.stringify({ template: REPO, ref: 'HEAD' }) });
  commitAll(inst, 'config');
  const before = snapshot(inst);
  const gated = apply(inst, { adopt: true, allowSafetyConfig: false });
  assert.equal(gated.code, 3, 'the template ships hooks, which are safety config');
  assert.match(gated.refused.join(), /Reviewer required \(hard rule 9\)/);
  assert.deepEqual(snapshot(inst), before, 'a refused apply writes nothing');
  const noCode = apply(inst, { adopt: true, allowSafetyConfig: true, allowCode: false });
  assert.equal(noCode.code, 3, 'the template ships the dashboard plugin, which is code');
  assert.deepEqual(noCode.refusals.map(x => x.kind), ['code']);
  const r = apply(inst, { adopt: true, allowSafetyConfig: true, allowCode: true });
  assert.equal(r.code, 0, r.refused.join());
  assert.equal(existsSync(path.join(inst, '.claude/settings.json')), false, 'the engine never creates settings.json');
  assert.ok(existsSync(path.join(inst, '.claude/hooks/rls-guard.py')));
  const after = snapshot(inst);
  for (const [p, v] of Object.entries(before)) assert.equal(after[p], v, `instance file changed: ${p}`);
  assert.ok(existsSync(path.join(inst, 'Instance/AGENTS.local.md')));
  assert.ok(existsSync(path.join(inst, 'Operations/scripts/aios-update.mjs')));
  for (const p of ['Operations/Licenses/THIRD-PARTY-NOTICES.md', 'Operations/Licenses/NOTICE-myPKA.md', 'Operations/Licenses/CC-BY-SA-4.0.txt', 'Operations/Licenses/myPKA-v5.5.2-LICENSE.txt', 'Operations/Licenses/AIOS-MIT.txt']) {
    assert.equal(readFileSync(path.join(inst, p), 'utf8'), readFileSync(path.join(REPO, p), 'utf8'), `notice not delivered: ${p}`);
  }
  assert.equal(existsSync(path.join(inst, 'LICENSE')), false, 'LICENSE stays template-only');
  assert.ok(existsSync(path.join(inst, '.obsidian/plugins/aios-dashboard/main.js')), 'the dashboard plugin ships with AIOS');
  assert.equal(existsSync(path.join(inst, '.obsidian/plugins/obsidian-icon-folder/main.js')), false, 'other plugins stay held');
  assert.equal(existsSync(path.join(inst, 'LICENSE')), false);
  assert.equal(apply(inst, {}).committed, null);
  assert.equal(sh(inst, 'rev-list', '--count', 'HEAD'), '3');
});

// ------------------------------------------------ fix round: new tests
const withRule = (rule, extra = {}) => ({ ...DOCS_ONLY, [MANIFEST_PATH]: MANIFEST.replace('skip: SKIPME.md', `${rule}\nskip: SKIPME.md`), ...extra });
const gitCache = inst => path.join(gitCommonDir(inst), 'aios-update');

// ---- C1: preflight before the first write
test('C1 a folder symlink into instance content is refused before any write; owner work is untouched', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { 'Wiki/priv/keep.md': 'k\n' });
  symlinkSync('Wiki/priv', path.join(inst, 'scripts'));
  commitAll(inst, 'scripts is a symlink into Wiki');
  put(inst, { 'Wiki/priv/tool.sh': 'OWNER UNCOMMITTED\n' });
  const before = snapshot(inst);
  const head = sh(inst, 'rev-parse', 'HEAD');
  const r = apply(inst, { adopt: true });
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /symlink at scripts/);
  assert.equal(read(inst, 'Wiki/priv/tool.sh'), 'OWNER UNCOMMITTED\n');
  assert.deepEqual(snapshot(inst), before, 'zero writes, including files unrelated to the bad path');
  assert.equal(sh(inst, 'rev-parse', 'HEAD'), head);
});

test('C1 a gitignored framework file is refused before any write; its content survives', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { '.gitignore': 'scripts/tool.sh\n', 'scripts/tool.sh': 'LOCAL IGNORED WORK\n' });
  assert.equal(sh(inst, 'ls-files', 'scripts/tool.sh'), '', 'fixture: the file is not tracked');
  const before = snapshot(inst);
  const r = apply(inst, { adopt: true });
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /scripts\/tool\.sh \(exists but git does not track it/);
  assert.equal(read(inst, 'scripts/tool.sh'), 'LOCAL IGNORED WORK\n');
  assert.deepEqual(snapshot(inst), before);
});

test('C1 a framework path that is gitignored (and absent) is refused: git could not stage it', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { '.gitignore': 'scripts/\n' });
  const before = snapshot(inst);
  const r = adopted(inst);
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /scripts\/tool\.sh \(is gitignored/);
  assert.deepEqual(snapshot(inst), before);
});

test('C1 a case alias of an existing instance path (Journal/ vs journal/) is refused; the private file survives', () => {
  const t = makeTemplate(V1);
  releaseTemplate(t, { 'Agents/Coder/Journal/2026-entry.md': 'TEMPLATE JOURNAL\n' });
  const inst = makeInstance(t, { 'Agents/Coder/journal/2026-entry.md': 'PRIVATE JOURNAL\n' });
  const before = snapshot(inst);
  const r = apply(inst, { adopt: true });
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /Agents\/Coder\/Journal\/2026-entry\.md \(case alias/);
  assert.equal(read(inst, 'Agents/Coder/journal/2026-entry.md'), 'PRIVATE JOURNAL\n');
  assert.deepEqual(snapshot(inst), before);
});

test('C1 a case alias on disk is caught even when git does not track the aliased folder', () => {
  const t = makeTemplate(V1);
  releaseTemplate(t, { 'Agents/Coder/Journal/2026-entry.md': 'TEMPLATE JOURNAL\n' });
  const inst = makeInstance(t, { 'Agents/Coder/journal/2026-entry.md': 'PRIVATE UNTRACKED\n' });
  sh(inst, 'rm', '-q', '--cached', '-r', 'Agents/Coder/journal');
  sh(inst, 'commit', '-q', '-m', 'untrack');
  const r = adopted(inst);
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /case alias of the existing path Agents\/Coder\/journal/);
  assert.equal(read(inst, 'Agents/Coder/journal/2026-entry.md'), 'PRIVATE UNTRACKED\n');
});

test('C1 a case alias of a TRACKED path is caught even when the folder is gone from disk', () => {
  const t = makeTemplate(V1);
  releaseTemplate(t, { 'Agents/Coder/Journal/2026-entry.md': 'TEMPLATE JOURNAL\n' });
  const inst = makeInstance(t, { 'Agents/Coder/journal/2026-entry.md': 'PRIVATE\n' });
  rmSync(path.join(inst, 'Agents/Coder/journal'), { recursive: true });
  const r = adopted(inst);
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /case alias of the existing path Agents\/Coder\/journal/);
});

test('C1 preflight refuses a case-insensitive twin inside one update, and a non-directory parent or non-file leaf', () => {
  const inst = makeInstance(makeTemplate(), { 'Wiki/afile': 'x\n' });
  const why = rels => preflightTargets(inst, rels).map(x => `${x.path}: ${x.why}`).join('|');
  assert.match(why(['Agents/X.md', 'agents/x.md']), /agents\/x\.md: case-insensitive twin of Agents\/X\.md/);
  assert.match(why(['Wiki/afile/child.md']), /Wiki\/afile is not a directory/);
  assert.match(why(['Wiki']), /exists and is not a regular file/);
  assert.match(why(['../escape.md', 'Agents/.git/x']), /\.\.\/escape\.md: unsafe path\|Agents\/\.git\/x: unsafe path/);
  assert.equal(why(['Agents/Fine.md', 'Wiki/new.md']), '');
});

test('C1 preflight refuses an existing target with uncommitted changes, and a tracked target missing from disk', () => {
  const inst = makeInstance(makeTemplate());
  put(inst, { 'Wiki/note.md': 'edited, uncommitted\n' });
  assert.match(preflightTargets(inst, ['Wiki/note.md']).map(x => x.why).join(), /uncommitted changes/);
  rmSync(path.join(inst, 'Journal/day.md'));
  assert.match(preflightTargets(inst, ['Journal/day.md']).map(x => x.why).join(), /tracked by git but missing/);
});

test('C1 a seed path the owner deleted without committing is refused, not re-created', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { 'seedfile.md': 'MINE\n' });
  rmSync(path.join(inst, 'seedfile.md'));
  const r = adopted(inst);
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /seedfile\.md \(tracked by git but missing/);
});

test('C1 a file in the way of a folder, or a folder in the way of a file, is refused with a reason', () => {
  const t = makeTemplate();
  const a = makeInstance(t, { Agents: 'i am a file\n' });
  const ra = adopted(a);
  assert.equal(ra.code, 3);
  assert.match(ra.refused.join(), /Agents is not a directory/);
  const b = makeInstance(t, { 'AGENTS.md/inner.md': 'folder where the file goes\n' });
  const rb = adopted(b);
  assert.equal(rb.code, 3);
  assert.match(rb.refused.join(), /AGENTS\.md \(exists and is not a regular file/);
});

test('C1 check followed by apply works: the untracked .aios-update/.gitignore that check writes is not a refusal', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  check(inst, {});
  assert.ok(existsSync(path.join(inst, '.aios-update/.gitignore')));
  const r = adopted(inst);
  assert.equal(r.code, 0, r.refused.join());
});

test('C1 verifyRestored reports every kind of difference and nothing when identical', () => {
  const inst = makeInstance(makeTemplate());
  const head = sh(inst, 'rev-parse', 'HEAD');
  const buf = readFileSync(path.join(inst, 'Wiki/note.md'));
  const base = { pre: new Map([['Wiki/note.md', { buf, mode: 0o644 }], ['Wiki/new.md', null]]), statusText: '', head, madeDirs: [] };
  assert.deepEqual(verifyRestored(inst, base), []);
  assert.match(verifyRestored(inst, { ...base, head: 'a'.repeat(40) }).join(), /HEAD moved/);
  assert.match(verifyRestored(inst, { ...base, pre: new Map([['Wiki/note.md', { buf: Buffer.from('other'), mode: 0o644 }]]) }).join(), /content differs/);
  assert.match(verifyRestored(inst, { ...base, pre: new Map([['Wiki/gone.md', { buf, mode: 0o644 }]]) }).join(), /missing but existed before/);
  put(inst, { 'Wiki/new.md': 'x\n' });
  assert.match(verifyRestored(inst, base).join(), /Wiki\/new\.md: exists but did not before/);
  assert.match(verifyRestored(inst, base).join(), /git status now shows/);
  assert.match(verifyRestored(inst, { ...base, madeDirs: [path.join(inst, 'Wiki')] }).join(), /directory created by the update is still there/);
});

test('C1 a framework file that exists untracked outside the framework class is refused (git could not restore it)', () => {
  const t = makeTemplate(withRule('framework: Agents/Coder/journal/keepme.md'));
  releaseTemplate(t, { 'Agents/Coder/journal/keepme.md': 'tpl\n' });
  const inst = makeInstance(t, { 'Agents/Coder/journal/keepme.md': 'LOCAL UNTRACKED\n' });
  sh(inst, 'rm', '-q', '--cached', 'Agents/Coder/journal/keepme.md');
  sh(inst, 'commit', '-q', '-m', 'untrack');
  const r = apply(inst, { adopt: true });
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /does not track it/);
  assert.equal(read(inst, 'Agents/Coder/journal/keepme.md'), 'LOCAL UNTRACKED\n');
});

test('C1 rollback never claims success it did not verify', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  adopted(inst);
  releaseTemplate(t, { 'AGENTS.md': 'framework agents v2\n', 'VERSION': '2.0.0\n' });
  const hook = path.join(inst, '.git/hooks/pre-commit');
  writeFileSync(hook, '#!/bin/sh\necho stray > Wiki/leftover.md\nexit 1\n'); chmodSync(hook, 0o755);
  assert.throws(() => apply(inst, {}), e => /ROLLBACK INCOMPLETE/.test(e.message) && /Wiki\/leftover\.md/.test(e.message) && !/rolled back \(verified/.test(e.message));
  assert.equal(read(inst, 'AGENTS.md'), 'framework agents v1\n', 'the files apply wrote were still restored');
});

test('C1 a verified rollback says so, and restores a modified file from memory', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { 'AGENTS.md': 'old scaffold agents\n' });
  const hook = path.join(inst, '.git/hooks/pre-commit');
  writeFileSync(hook, '#!/bin/sh\nexit 1\n'); chmodSync(hook, 0o755);
  assert.throws(() => adopted(inst), /rolled back \(verified identical to the pre-apply state\)/);
  assert.equal(read(inst, 'AGENTS.md'), 'old scaffold agents\n');
  assert.equal(existsSync(path.join(inst, '.aios-update/state.json')), false);
  assert.equal(sh(inst, 'status', '--porcelain'), '');
});

// ---- I1: seeds are seeded once
test('I1 a seed the instance deleted stays deleted, including one it had before the first update', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { 'seedfile.md': 'MINE\n' });
  adopted(inst);
  assert.ok(existsSync(path.join(inst, 'Instance/AGENTS.local.md')));
  sh(inst, 'rm', '-q', 'Instance/AGENTS.local.md', 'seedfile.md');
  sh(inst, 'commit', '-q', '-m', 'owner removes seeds');
  releaseTemplate(t, { VERSION: '1.0.9\n', 'Instance/AGENTS.local.md': 'SEED v2\n' });
  const r = apply(inst, {});
  assert.equal(r.code, 0);
  assert.ok(!r.summary.files.some(f => f.action === 'seed'), JSON.stringify(r.summary.files));
  assert.equal(existsSync(path.join(inst, 'Instance/AGENTS.local.md')), false);
  assert.equal(existsSync(path.join(inst, 'seedfile.md')), false);
  assert.deepEqual(JSON.parse(read(inst, '.aios-update/state.json')).seeded, ['Instance/AGENTS.local.md', 'seedfile.md']);
});

// ---- I2: safety config
test('I2 hooks are listed as Reviewer required by check and dry-run, and apply refuses them without the flag', () => {
  const t = makeTemplate(withRule('framework: .claude/hooks/**', { '.claude/hooks/guard.py': 'print(1)\n' }));
  const inst = makeInstance(t);
  const { status } = check(inst, {});
  assert.deepEqual(status.reviewerRequired, { required: true, note: 'Reviewer required (hard rule 9)', paths: ['.claude/hooks/guard.py'], reasons: { '.claude/hooks/guard.py': 'path rule: .claude/**' } });
  assert.equal(JSON.parse(read(inst, '.aios-update/status.json')).reviewerRequired.required, true);
  const dry = apply(inst, { dryRun: true, adopt: true, allowSafetyConfig: false });
  assert.deepEqual(dry.summary.reviewerRequired.paths, ['.claude/hooks/guard.py']);
  assert.equal(dry.code, 3);
  const before = snapshot(inst);
  const head = sh(inst, 'rev-parse', 'HEAD');
  const refused = adopted(inst, { allowSafetyConfig: false });
  assert.equal(refused.code, 3);
  assert.match(refused.refused.join(), /Reviewer required \(hard rule 9\).*\.claude\/hooks\/guard\.py.*--allow-safety-config/);
  assert.deepEqual(snapshot(inst), before);
  assert.equal(sh(inst, 'rev-parse', 'HEAD'), head);
  const ok = adopted(inst, { allowSafetyConfig: true });
  assert.equal(ok.code, 0);
  assert.equal(read(inst, '.claude/hooks/guard.py'), 'print(1)\n');
  assert.match(sh(inst, 'log', '-1', '--format=%B'), /Reviewer required \(hard rule 9\)/);
});

test('I2 a template with no safety files is not flagged, and the text summary names the flagged ones', () => {
  const t = makeTemplate(DOCS_ONLY);
  const inst = makeInstance(t);
  assert.deepEqual(check(inst, {}).status.reviewerRequired, { required: false, note: 'Reviewer required (hard rule 9)', paths: [], reasons: {} });
  const t2 = makeTemplate(withRule('framework: .claude/hooks/**', { '.claude/hooks/guard.py': 'x\n' }));
  const inst2 = makeInstance(t2);
  const cli = spawnSync('node', [path.join(HERE, 'aios-update.mjs'), 'apply', '--instance', inst2, '--dry-run', '--adopt'], { encoding: 'utf8' });
  assert.match(cli.stdout, /Reviewer required \(hard rule 9\): 1 safety-config file/);
  assert.match(cli.stdout, /# path rule: \.claude\/\*\*\n  reviewer \.claude\/hooks\/guard\.py/);
});

test('I2 the engine never creates or edits settings.json or settings.local.json, whatever the manifest says', () => {
  for (const rule of ['framework: .claude/settings.json', 'seed: .claude/settings.json', 'framework: .claude/settings.local.json']) {
    const t = makeTemplate(withRule(rule, { '.claude/settings.json': '{"hooks":1}\n', '.claude/settings.local.json': '{"x":1}\n' }));
    const inst = makeInstance(t, { '.claude/settings.json': '{"mine":true}\n' });
    const r = adopted(inst, { allowSafetyConfig: true });
    assert.equal(r.code, 0, rule);
    assert.equal(read(inst, '.claude/settings.json'), '{"mine":true}\n', rule);
    assert.equal(existsSync(path.join(inst, '.claude/settings.local.json')), false, rule);
    assert.deepEqual(r.summary.protectedSkipped, ['.claude/settings.json', '.claude/settings.local.json'], rule);
  }
});

test('I2 safety classification: hooks, settings files and pi extensions, not ordinary files', () => {
  for (const p of ['.claude/hooks/x.py', '.claude/hooks/tests/t.py', '.claude/settings.json', '.claude/settings.local.json', '.claude/settings.team.json', '.pi/settings.json', '.pi/extensions/e.ts']) assert.equal(isSafetyConfig(p), true, p);
  for (const p of ['Agents/Coder/AGENTS.md', 'Wiki/note.md', 'README.md', 'Operations/notes.md', 'VERSION', 'Operations/learning/friction-log.md']) assert.equal(isSafetyConfig(p), false, p);
  assert.equal(isNeverWrite('.claude/settings.json'), true);
  assert.equal(isNeverWrite('.Claude/Settings.local.json'), true);
  assert.equal(isNeverWrite('.claude/settings.team.json'), false);
});

// ---- I3: the template cache is never visible to the instance's git
test('I3 the fetch cache is outside the working tree: nothing shows in git after a refused apply or after a revert', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { 'AGENTS.md': 'old scaffold agents\n' });
  const refused = apply(inst, {});
  assert.equal(refused.code, 3);
  assert.ok(existsSync(path.join(gitCache(inst), 'cache/template.git')), 'cache exists under the git common dir');
  const leaks = () => [sh(inst, 'status', '--porcelain', '--untracked-files=all'), sh(inst, 'add', '-A', '--dry-run')].join('\n');
  assert.doesNotMatch(leaks(), /template\.git|aios-update\/cache|\.aios-update\/cache/);
  const r = adopted(inst);
  sh(inst, 'revert', '--no-edit', r.committed);
  assert.doesNotMatch(leaks(), /template\.git|aios-update\/cache|\.aios-update\/cache/);
  assert.equal(existsSync(path.join(inst, '.aios-update/cache')), false);
});

test('I3 in a worktree the cache sits in the shared git common dir, not in either working tree', () => {
  const t = makeTemplate();
  const main_ = makeInstance(t);
  const wt = path.join(tmp(), 'wt');
  sh(main_, 'worktree', 'add', '-q', '-b', 'upd', wt);
  adopted(wt);
  assert.ok(existsSync(path.join(main_, '.git/aios-update/cache/template.git')));
  assert.equal(existsSync(path.join(wt, '.aios-update/cache')), false);
  assert.doesNotMatch(sh(wt, 'status', '--porcelain', '--untracked-files=all'), /cache/);
});

// ---- I4: one killing test per guard
test('I4 a symlinked FILE at a framework path is refused and its target is not written', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { 'Wiki/target.md': 'OWNER FILE\n' });
  mkdirSync(path.join(inst, 'scripts'), { recursive: true });
  symlinkSync('../Wiki/target.md', path.join(inst, 'scripts/tool.sh'));
  commitAll(inst, 'tool.sh is a symlink to an owner file');
  const r = adopted(inst);
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /symlink at scripts\/tool\.sh/);
  assert.equal(read(inst, 'Wiki/target.md'), 'OWNER FILE\n');
});

test('I4 a file the owner pre-staged does not ride in the update commit and stays staged', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  adopted(inst);
  releaseTemplate(t, { VERSION: '1.0.6\n' });
  put(inst, { 'Wiki/staged.md': 'owner staged work\n' });
  sh(inst, 'add', 'Wiki/staged.md');
  const r = apply(inst, {});
  assert.equal(r.code, 0);
  const changed = sh(inst, 'show', '--name-only', '--format=', 'HEAD').split('\n');
  assert.ok(!changed.includes('Wiki/staged.md'), changed.join());
  assert.equal(sh(inst, 'diff', '--cached', '--name-only'), 'Wiki/staged.md');
});

test('I4 --instance must be the top of its checkout: a subfolder is refused and nothing is written', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  assert.throws(() => apply(path.join(inst, 'Wiki'), { adopt: true, template: t }), /not the top of its git checkout/);
  assert.equal(existsSync(path.join(inst, 'Wiki/AGENTS.md')), false);
  assert.equal(existsSync(path.join(inst, 'Wiki/Agents')), false);
});

test('I4 a hand-edited baseline (state.json) blocks apply', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  adopted(inst);
  releaseTemplate(t, { VERSION: '1.0.7\n' });
  const state = JSON.parse(read(inst, '.aios-update/state.json'));
  state.files['AGENTS.md'].written = 'f'.repeat(40);
  writeFileSync(path.join(inst, '.aios-update/state.json'), JSON.stringify(state));
  const r = apply(inst, {});
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /\.aios-update\/state\.json/);
});

test('I4 a symlink in the template is skipped, never written as a regular file', () => {
  const t = makeTemplate();
  symlinkSync('tool.sh', path.join(t, 'scripts/link'));
  commitAll(t, 'template symlink');
  const inst = makeInstance(t);
  const r = adopted(inst);
  assert.equal(r.code, 0);
  assert.equal(existsSync(path.join(inst, 'scripts/tool.sh')), true);
  assert.throws(() => lstatSync(path.join(inst, 'scripts/link')), /ENOENT/);
  assert.ok(!r.summary.files.some(f => f.path === 'scripts/link'));
});

// ---- minors
test('M1 dry-run does not refresh or rewrite the instance git index', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  const old = new Date(2001, 1, 1);
  utimesSync(path.join(inst, 'Wiki/note.md'), old, old); // stat-dirty entry: a plain `git status` would rewrite the index
  const idx = path.join(inst, '.git/index');
  const bytes = readFileSync(idx);
  const mtime = statSync(idx).mtimeMs;
  apply(inst, { dryRun: true, adopt: true });
  check(inst, { dryRun: true });
  assert.ok(bytes.equals(readFileSync(idx)), 'index bytes changed');
  assert.equal(statSync(idx).mtimeMs, mtime, 'index mtime changed');
});

test('M2 the CLI runs when invoked through a symlinked path', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  const link = path.join(tmp(), 'lnk');
  symlinkSync(HERE, link, 'dir');
  const r = spawnSync('node', [path.join(link, 'aios-update.mjs'), 'apply', '--instance', inst, '--dry-run', '--adopt', '--allow-safety-config'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /would change: \d+ file\(s\)/);
});

test('M6 template filenames are literal pathspecs: a file named * sweeps nothing else into the update commit', () => {
  const t = makeTemplate();
  releaseTemplate(t, { 'Agents/*': 'star file\n' });
  const inst = makeInstance(t, { 'Agents/Coder/journal/entry.md': 'PRIVATE, untracked, skip class\n' });
  sh(inst, 'rm', '-q', '--cached', '-r', 'Agents/Coder/journal');
  sh(inst, 'commit', '-q', '-m', 'untrack journal');
  const r = adopted(inst);
  assert.equal(r.code, 0, r.refused.join());
  const changed = sh(inst, 'show', '--name-only', '--format=', 'HEAD').split('\n');
  assert.ok(changed.includes('Agents/*'));
  assert.ok(!changed.includes('Agents/Coder/journal/entry.md'), changed.join());
  assert.equal(sh(inst, 'status', '--porcelain', '--untracked-files=all', '--', 'Agents/Coder/journal'), '?? Agents/Coder/journal/entry.md');
});

test('M9 a relative template path in config.json resolves against the instance, not the caller cwd', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  put(inst, { '.aios-update/config.json': JSON.stringify({ template: path.relative(inst, t), ref: 'main' }) });
  commitAll(inst, 'relative template');
  const { status, code } = check(inst, {});
  assert.equal(code, 0, status.error);
  assert.equal(status.updateAvailable, true);
});

test('M8 the text summary names every file an adopt replaces', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { 'AGENTS.md': 'old scaffold\n', 'scripts/tool.sh': 'old tool\n' });
  const r = spawnSync('node', [path.join(HERE, 'aios-update.mjs'), 'apply', '--instance', inst, '--dry-run', '--adopt', '--allow-safety-config'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /replaces 2 existing file\(s\)/);
  assert.match(r.stdout, /replace AGENTS\.md/);
  assert.match(r.stdout, /replace scripts\/tool\.sh/);
});

test('M4 a file the template stopped shipping is reported on every run until the instance deals with it', () => {
  const t = makeTemplate();
  const inst = makeInstance(t);
  adopted(inst);
  releaseTemplate(t, { 'Agents/Coder/AGENTS.md': null, VERSION: '1.0.8\n' });
  assert.deepEqual(apply(inst, {}).summary.removedUpstream, ['Agents/Coder/AGENTS.md']);
  releaseTemplate(t, { VERSION: '1.0.9\n' });
  assert.deepEqual(apply(inst, {}).summary.removedUpstream, ['Agents/Coder/AGENTS.md']);
  sh(inst, 'rm', '-q', 'Agents/Coder/AGENTS.md');
  sh(inst, 'commit', '-q', '-m', 'owner removes it');
  releaseTemplate(t, { VERSION: '1.0.10\n' });
  assert.deepEqual(apply(inst, {}).summary.removedUpstream, []);
});


// ================================================================ fix round 2 and 3: the safety gate
// Gate tests call the engine with allowSafetyConfig: false (the file-level `apply` default allows it).
const strict = (inst, extra = {}) => apply(inst, { adopt: true, allowSafetyConfig: false, ...extra });
const settingsWith = (...cmds) => JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: cmds.map(command => ({ type: 'command', command })) }] } });
const gated = inst => check(inst, {}).status.reviewerRequired;
const exe = (dir, rel, content = '#!/bin/sh\necho x\n') => { put(dir, { [rel]: content }); chmodSync(path.join(dir, rel), 0o755); };
// A template shipping plain extensionless files under tools/ (not executable, no shebang, no script extension), so only the hook gate can catch them.
const toolsTemplate = (extra = {}, rule = 'framework: tools/**') => makeTemplate(withRule(rule, { 'tools/guard.md': 'g v1\n', 'tools/other.md': 'o v1\n', ...extra }));
// Assert: check lists the target with a reason matching `why`, and apply without the flag refuses and writes nothing.
function assertGated(inst, target, why, { unresolved = false } = {}) {
  const { status } = check(inst, {});
  const rr = status.reviewerRequired;
  assert.ok(rr.paths.includes(target), `check lists ${target}: ${JSON.stringify(rr.paths)}`);
  assert.match(rr.reasons[target], why, target);
  if (unresolved) assert.ok(status.hookGate.unresolved.length > 0, 'reported as an unresolved hook command');
  const before = snapshot(inst);
  const head = sh(inst, 'rev-parse', 'HEAD');
  const r = strict(inst);
  assert.equal(r.code, 3, `apply without the flag refuses ${target}`);
  assert.match(r.refused.join(), /Reviewer required \(hard rule 9\)/);
  assert.deepEqual(snapshot(inst), before, 'nothing written');
  assert.equal(sh(inst, 'rev-parse', 'HEAD'), head);
  return status;
}

// ---- R-I1: the four guards on the two load-bearing gates
test('R-I1 a template path that differs from .claude/hooks only by case is still safety config, and apply refuses it without the flag', () => {
  assert.equal(isSafetyConfig('.Claude/HOOKS/h.sh'), true);
  assert.equal(isSafetyConfig('.PI/Extensions/e.ts'), true);
  assert.equal(isSafetyConfig('OPERATIONS/Scripts/README.txt'), true); // REQ-F3: .md there is a document now; .txt stays gated by path
  const t = makeTemplate(withRule('framework: .Claude/**', { '.Claude/HOOKS/h.sh': 'echo gate\n' }));
  const inst = makeInstance(t);
  const before = snapshot(inst);
  const r = strict(inst);
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /Reviewer required \(hard rule 9\).*\.Claude\/HOOKS\/h\.sh/);
  assert.deepEqual(snapshot(inst), before, 'nothing written');
});

test('R-I1 a SEED that lands in a hook folder is safety config: apply refuses it without the flag', () => {
  const t = makeTemplate(withRule('seed: .claude/**', { '.claude/hooks/seeded.sh': 'echo seeded\n' }));
  const inst = makeInstance(t);
  const before = snapshot(inst);
  const r = strict(inst);
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /Reviewer required \(hard rule 9\).*\.claude\/hooks\/seeded\.sh/);
  assert.deepEqual(r.summary.reviewerRequired.paths, ['.claude/hooks/seeded.sh']);
  assert.deepEqual(snapshot(inst), before);
  assert.equal(adopted(inst, { allowSafetyConfig: true }).code, 0);
  assert.equal(read(inst, '.claude/hooks/seeded.sh'), 'echo seeded\n');
});

test('R-I1 settings files nested under .claude/ or .pi/ are safety config, and apply refuses them without the flag', () => {
  for (const p of ['.pi/agent/settings.json', '.pi/agent/settings.local.json', '.claude/team/settings.json', '.claude/a/b/settings.local.json', '.Pi/Agent/Settings.json', 'Operations/settings.json', 'a/b/settings.team.json']) assert.equal(pathRuleReason(p) !== null, true, p);
  // REQ-C4 reversed the old Wiki/.pi pin: pi reads .pi/ from whatever folder it starts in, so a nested copy is gated too.
  assert.equal(pathRuleReason('Wiki/.pi/agent/notes.md'), 'path rule: .pi/** (any depth)');
  for (const p of ['Wiki/pi/agent/notes.md', 'Operations/notes.md', 'x/mysettings.json.md']) assert.equal(isSafetyConfig(p), false, p);
  const t = makeTemplate(withRule('framework: .pi/**', { '.pi/agent/settings.json': '{"x":1}\n' }));
  const inst = makeInstance(t);
  const r = strict(inst);
  assert.equal(r.code, 3);
  assert.deepEqual(r.summary.reviewerRequired.paths, ['.pi/agent/settings.json']);
  assert.equal(existsSync(path.join(inst, '.pi/agent/settings.json')), false);
});

test('R-I1 a hook that deletes the owner\'s untracked file and fails the commit is reported as ROLLBACK INCOMPLETE, never as verified', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { 'AGENTS.md': 'old scaffold agents\n' });
  put(inst, { 'Wiki/draft.md': 'unsaved owner draft\n' });
  const hook = path.join(inst, '.git/hooks/pre-commit');
  writeFileSync(hook, '#!/bin/sh\nrm -f Wiki/draft.md\nexit 1\n'); chmodSync(hook, 0o755);
  assert.throws(() => adopted(inst), e => /ROLLBACK INCOMPLETE/.test(e.message) && /git status no longer shows "\?\? Wiki\/draft\.md"/.test(e.message) && !/verified identical/.test(e.message));
});

// ---- R3 rule 1: by path (one test per rule; the reason names the rule, so removing the rule turns the test red)
for (const [rule, file, label] of [
  ['framework: .claude/**', '.claude/agents/coder.txt', '.claude/**'], // REQ-F3: .md under .claude is a document; an inert .txt proves the path rule alone
  ['framework: .pi/**', '.pi/agents/a.md', '.pi/**'],
  ['framework: .mcp.json', '.mcp.json', '.mcp.json'],
  ['framework: Operations/scripts/**', 'Operations/scripts/README.txt', 'Operations/scripts/**'],
  ['framework: Operations/learning-scan/**', 'Operations/learning-scan/README.md', 'Operations/learning-scan/**'],
  ['framework: Operations/dispatch-bridge/**', 'Operations/dispatch-bridge/notes.md', 'Operations/dispatch-bridge/**'],
  ['framework: Operations/**', 'Operations/deep/er/settings.local.json', 'settings*.json anywhere'],
]) {
  test(`R3 path rule ${label}: ${file} is safety config by path alone, listed by check and refused by apply without the flag`, () => {
    assert.equal(pathRuleReason(file), `path rule: ${label}`);
    const inst = makeInstance(makeTemplate(withRule(rule, { [file]: file.endsWith('.json') ? '{}\n' : 'plain text\n' })));
    assertGated(inst, file, new RegExp(`^path rule: ${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  });
}

test('R3 path rules match case-insensitively: a differently-cased .Claude/Agents markdown file is still gated by path', () => {
  assert.equal(pathRuleReason('.Claude/Agents/Coder.txt'), 'path rule: .claude/**');
  assert.equal(pathRuleReason('.Claude/HOOKS/Notes.MD'), 'path rule: .claude/**', 'REQ-F3: markdown in a hook folder stays gated, in any case');
  assert.equal(pathRuleReason('OPERATIONS/Learning-Scan/x.md'), 'path rule: Operations/learning-scan/**');
  assert.equal(pathRuleReason('.MCP.JSON'), 'path rule: .mcp.json');
  const inst = makeInstance(makeTemplate(withRule('framework: .Claude/**', { '.Claude/Agents/Coder.txt': 'agent\n' })));
  assertGated(inst, '.Claude/Agents/Coder.txt', /^path rule: \.claude\/\*\*$/);
});

test('R3 a hook-referenced script that also has a script extension is reported by its hook reference, the more specific reason', () => {
  const t = makeTemplate(withRule('framework: tools/**', { 'tools/guard.sh': 'echo g\n' }));
  const inst = makeInstance(t, { '.claude/settings.json': settingsWith('bash tools/guard.sh') });
  assertGated(inst, 'tools/guard.sh', /^hook reference: instance \.claude\/settings\.json registers it: bash tools\/guard\.sh$/);
});

// ---- R4: the content rule is an allowlist of inert types. A framework file is gated UNLESS it is one of these
// AND outside the always-gated paths, and an exec bit or a shebang gates even those.
const INERT = [
  'docs/a.md', 'docs/B.MD', 'docs/a.txt', 'docs/deep/er/b.TXT', 'docs/.gitkeep', 'docs/a.css', 'docs/i.png', 'docs/i.jpg', 'docs/i.jpeg', 'docs/i.gif',
  'docs/i.svg', 'docs/i.webp', 'docs/i.ico', 'docs/LICENSE', 'docs/VERSION', 'docs/deep/er/VERSION',
];
for (const f of INERT) {
  test(`R4 allowlist entry ${f}: a plain file of this type is inert, so it is not gated and applies with no flag`, () => {
    assert.equal(isInertType(f), true);
    assert.equal(isSafetyConfig(f), false);
    const t = makeTemplate(withRule('framework: docs/**', { [f]: 'plain content\n' }));
    const inst = makeInstance(t);
    assert.deepEqual(gated(inst).paths, []);
    const r = strict(inst);
    assert.equal(r.code, 0, r.refused.join());
    assert.equal(read(inst, f), 'plain content\n');
  });
}
const GATED_TYPES = [
  ['requirements.txt', 'plain\n'], ['docs/requirements-dev.txt', 'plain\n'], ['docs/Requirements.TXT', 'plain\n'], ['constraints.txt', 'plain\n'], ['docs/constraints-3.txt', 'plain\n'],
  ['docs/.gitignore', 'node_modules\n'], ['docs/.env', 'A=1\n'], ['docs/.env.template', 'A=1\n'], ['docs/.envrc', 'export A=1\n'],
  ['docs/helper.mts', 'export const v = 1;\n'], ['docs/helper.cts', 'export const v = 1;\n'], ['docs/helper.tsx', 'x\n'], ['docs/x.lua', 'x\n'], ['docs/x.php', 'x\n'], ['docs/x.ps1', 'x\n'], ['docs/x.fish', 'x\n'],
  ['docs/Makefile', 'all:\n'], ['docs/README', 'extensionless\n'], ['guard', 'root-level extensionless\n'], ['docs/license', 'lower-case is not the exact name\n'],
  ['docs/x.sh', 'echo\n'], ['docs/x.json', '{}\n'], ['docs/x.yaml', 'a: 1\n'], ['.husky/pre-commit', 'echo h\n'],
  ['docs/a.md.bak', 'a backup of a document is not a document\n'], ['docs/x.md5', 'x\n'], ['docs/x.svgz', 'x\n'],
];
for (const [f, c] of GATED_TYPES) {
  test(`R4 exclusion ${f}: not on the inert allowlist, so it is gated by its type and apply refuses it without the flag`, () => {
    assert.equal(isInertType(f), false);
    const inst = makeInstance(makeTemplate(withRule('framework: docs/**\nframework: .husky/**\nframework: guard\nframework: requirements.txt\nframework: constraints.txt', { [f]: c })));
    assertGated(inst, f, /^content rule: not a known-inert type$/);
  });
}
test('R4 a shebang gates an otherwise inert type (.txt, .md, .css), and the exec bit gates every type, even an image', () => {
  for (const f of ['docs/run.txt', 'docs/run.md', 'docs/run.css']) {
    const inst = makeInstance(makeTemplate(withRule('framework: docs/**', { [f]: '#!/bin/sh\necho x\n' })));
    assertGated(inst, f, /^content rule: shebang first line$/);
  }
  const t = makeTemplate(withRule('framework: docs/**', { 'docs/a.md': 'plain\n', 'docs/pic.png': 'bin\n', 'docs/LICENSE': 'l\n' }));
  for (const f of ['docs/a.md', 'docs/pic.png', 'docs/LICENSE']) chmodSync(path.join(t, f), 0o755);
  commitAll(t, 'exec bits');
  const inst = makeInstance(t);
  const rr = gated(inst);
  assert.deepEqual(rr.paths, ['docs/LICENSE', 'docs/a.md', 'docs/pic.png']);
  for (const f of rr.paths) assert.equal(rr.reasons[f], 'content rule: executable bit', f);
  assert.equal(strict(inst).code, 3);
});

test('R4 a file of the instance that is executable or has a shebang stays gated even when the template version is inert', () => {
  const t = makeTemplate(withRule('framework: docs/**', { 'docs/a.md': 'plain a\n', 'docs/b.md': 'plain b\n' }));
  const inst = makeInstance(t, { 'docs/a.md': 'old a\n', 'docs/b.md': '#!/bin/sh\nold b\n' });
  chmodSync(path.join(inst, 'docs/a.md'), 0o755);
  sh(inst, 'add', '-A'); sh(inst, 'commit', '-q', '-m', 'exec bit');
  const rr = gated(inst);
  assert.equal(rr.reasons['docs/a.md'], 'content rule: executable bit');
  assert.equal(rr.reasons['docs/b.md'], 'content rule: shebang first line');
  assert.equal(strict(inst).code, 3);
});

test('R4 a group or other exec bit alone (no owner bit) is still an executable bit', () => {
  const t = makeTemplate(withRule('framework: docs/**', { 'docs/a.md': 'plain a\n' }));
  const inst = makeInstance(t, { 'docs/a.md': 'old a\n' });
  chmodSync(path.join(inst, 'docs/a.md'), 0o644 | 0o010);
  assert.equal(gated(inst).reasons['docs/a.md'], 'content rule: executable bit');
});

test('R4 docs-only releases still apply freely: markdown outside the gated paths needs no flag', () => {
  const t = makeTemplate(DOCS_ONLY);
  const inst = makeInstance(t);
  assert.deepEqual(gated(inst).paths, []);
  const first = strict(inst);
  assert.equal(first.code, 0, first.refused.join());
  releaseTemplate(t, { 'AGENTS.md': 'framework agents v2\n', 'Agents/Coder/AGENTS.md': 'coder v2\n', VERSION: '1.1.0\n' });
  const r = strict(inst);
  assert.equal(r.code, 0, r.refused.join());
  assert.equal(read(inst, 'AGENTS.md'), 'framework agents v2\n');
});

test('R4 the inert allowlist does not rescue a path rule: inert files under .claude, Operations/scripts, .pi, the learning-scan folder and a hook folder are still gated', () => {
  // REQ-F3 (owner ruling 2026-10-23): markdown documents under .claude/ and Operations/scripts/ are no longer gated by path.
  for (const f of ['.claude/agents/a.txt', 'Operations/scripts/README.txt', '.pi/a.md', '.pi/extensions/README.md', '.claude/hooks/README.md', 'Operations/learning-scan/a.txt']) assert.equal(isSafetyConfig(f), true, f);
});

// ---- R3 rule 3: the hook parser stays as an extra (every source, every spelling)
test('R-I2 commandPaths resolves $CLAUDE_PROJECT_DIR in every plain spelling, relative, doubled-slash and absolute forms, and ignores what is not a path', () => {
  const roots = ['/inst', '/other-worktree'];
  const got = c => commandPaths(c, roots).paths.sort();
  assert.deepEqual(got('node "$CLAUDE_PROJECT_DIR/Operations/scripts/a.mjs" "$CLAUDE_PROJECT_DIR" --flag'), ['Operations/scripts/a.mjs']);
  assert.deepEqual(got('node $CLAUDE_PROJECT_DIR/tools/b.mjs'), ['tools/b.mjs']);
  assert.deepEqual(got("python3 '${CLAUDE_PROJECT_DIR}/.claude/hooks/c.py' x"), ['.claude/hooks/c.py']);
  assert.deepEqual(got('bash ./tools/d.sh && sh e.sh; node ./x/../tools/f.mjs'), ['e.sh', 'tools/d.sh', 'tools/f.mjs']);
  assert.deepEqual(got('node /inst/tools/g.mjs /elsewhere/h.mjs ../out.mjs'), ['tools/g.mjs']);
  assert.deepEqual(got('node /other-worktree/tools/w.mjs'), ['tools/w.mjs']);
  assert.deepEqual(got('node $CLAUDE_PROJECT_DIR//tools//i.mjs'), ['tools/i.mjs']);
  assert.deepEqual(got('node ls echo'), []);
  assert.deepEqual(commandPaths('node "$CLAUDE_PROJECT_DIR/Operations/scripts/$NAME.mjs"', roots).prefixes, ['Operations/scripts/']);
  assert.deepEqual(commandPaths('node /elsewhere/Operations/scripts/x.mjs', roots).outside, ['/elsewhere/Operations/scripts/x.mjs']);
});

test('R-I2 tokenizeCommand flags every shape it cannot fully resolve, and nothing it can', () => {
  const why = c => tokenizeCommand(c).unresolvedWhy.sort();
  assert.deepEqual(why('node "$CLAUDE_PROJECT_DIR/tools/a.mjs" --x "$CLAUDE_PROJECT_DIR"'), []);
  assert.deepEqual(why('node $CLAUDE_PROJECT_DIR/tools/a.mjs && bash ./b.sh'), []);
  assert.deepEqual(why('"$CLAUDE_PROJECT_DIR"/tools/a'), []);
  assert.deepEqual(why('bash "${CLAUDE_PROJECT_DIR:-.}/tools/a"'), ['variable expansion']);
  assert.deepEqual(why('bash "$PWD/tools/a"'), ['variable expansion']);
  assert.deepEqual(why('bash "$HOME/tools/a"'), ['variable expansion']);
  assert.deepEqual(why('bash "$(git rev-parse --show-toplevel)/tools/a"'), ['command substitution', 'variable expansion']);
  assert.deepEqual(why('bash `pwd`/tools/a'), ['command substitution']);
  assert.deepEqual(why('cd "$CLAUDE_PROJECT_DIR/tools" && bash a'), ['cd']);
  assert.deepEqual(why('bash tools/*.sh'), ['glob']);
  assert.deepEqual(why('bash ~/tools/a'), ['home expansion']);
  assert.deepEqual(why('[ -n "$ACME_AUTOMATION" ] || { node "$CLAUDE_PROJECT_DIR/tools/a" ; }'), ['variable expansion'], 'the test builtin is not a glob');
  assert.deepEqual(why('bash tools/gu\\ard.md'), ['escape']);
  assert.deepEqual(why('bash "tools/gu\\ard.md"'), ['escape'], 'an escape inside double quotes');
  assert.deepEqual(why('bash "tools"/guard'), ['quote in the middle of a token'], 'text after a closing quote');
  assert.deepEqual(why('node "$CLAUDE_PROJECT_DIR"/Operations/"scripts"/foo.mjs'), ['quote in the middle of a token']);
  assert.deepEqual(why('bash "tools/a'), ['unterminated quote']);
});

test('R-I2 frontmatterCommands reads hooks: command lines, quoted, plain and block scalars, and nothing without a hooks key', () => {
  const fm = body => `---\nname: x\n${body}---\ntext command: not-this\n`;
  assert.deepEqual(frontmatterCommands(fm('hooks:\n  PreToolUse:\n    - matcher: Bash\n      hooks:\n        - type: command\n          command: "bash $CLAUDE_PROJECT_DIR/tools/guard.md"\n')), ['bash $CLAUDE_PROJECT_DIR/tools/guard.md']);
  assert.deepEqual(frontmatterCommands(fm("hooks:\n  Stop:\n    - hooks:\n        - command: 'sh tools/stop'\n")), ['sh tools/stop']);
  assert.deepEqual(frontmatterCommands(fm('hooks:\n  Stop:\n    - hooks:\n        - command: bash tools/plain.md\n')), ['bash tools/plain.md']);
  assert.deepEqual(frontmatterCommands(fm('hooks:\n  Stop:\n    - hooks:\n        - command: |\n            bash tools/one\n            bash tools/two\n')), ['bash tools/one bash tools/two']);
  assert.deepEqual(frontmatterCommands(fm('tools: Read\n')), []);
  assert.deepEqual(frontmatterCommands(fm('mcp:\n  command: bash tools/not-a-hook\n')), [], 'a command: line outside a hooks: block registers nothing');
  assert.deepEqual(frontmatterCommands('no frontmatter\nhooks:\n command: x\n'), []);
});

test('R-I2 a script a TEMPLATE-registered hook runs is gated by reference, and an unrelated plain file is not', () => {
  const t = toolsTemplate({ '.claude/settings.json': settingsWith('node "$CLAUDE_PROJECT_DIR/tools/guard.md"') });
  const inst = makeInstance(t);
  const st = assertGated(inst, 'tools/guard.md', /^hook reference: template \.claude\/settings\.json registers it: node/);
  assert.deepEqual(st.reviewerRequired.paths, ['tools/guard.md']);
  assert.deepEqual(st.hookGate.unresolved, []);
  assert.equal(existsSync(path.join(inst, '.claude/settings.json')), false, 'the engine still never writes settings.json');
  assert.equal(adopted(inst, { allowSafetyConfig: true }).code, 0);
  releaseTemplate(t, { 'tools/guard.md': 'g v2 (new hook behaviour)\n', VERSION: '1.1.0\n' });
  assert.equal(strict(inst).code, 3, 'a later release changing only the hooked script is gated again');
  releaseTemplate(t, { 'tools/guard.md': 'g v1\n', 'tools/other.md': 'o v2\n', VERSION: '1.2.0\n' });
  const third = strict(inst);
  assert.equal(third.code, 0, third.refused.join());
});

test('R-I2 a script registered in the INSTANCE settings.json or settings.local.json is gated for exactly that path', () => {
  const t = toolsTemplate({ 'tools/local.md': 'l v1\n', 'tools/third.md': 't v1\n' });
  const inst = makeInstance(t, {
    '.claude/settings.json': settingsWith('bash ./tools/guard.md --check'),
    '.claude/settings.local.json': settingsWith('"$CLAUDE_PROJECT_DIR"/tools/local.md'),
  });
  const st = assertGated(inst, 'tools/guard.md', /^hook reference: instance \.claude\/settings\.json registers it/);
  assert.deepEqual(st.reviewerRequired.paths, ['tools/guard.md', 'tools/local.md']);
  assert.match(st.reviewerRequired.reasons['tools/local.md'], /instance \.claude\/settings\.local\.json/);
  assert.deepEqual(st.hookGate.unresolved, []);
  const cli = spawnSync('node', [path.join(HERE, 'aios-update.mjs'), 'apply', '--instance', inst, '--dry-run', '--adopt'], { encoding: 'utf8' });
  assert.match(cli.stdout, /# hook reference: instance \.claude\/settings\.json registers it[^\n]*\n  reviewer tools\/guard/);
  assert.equal(cli.status, 3);
});

test('R-I2 the registered-path match ignores case, and a SEED at a registered path is gated like any other write', () => {
  const t = makeTemplate(withRule('framework: tools/**\nframework: Libs/**\nseed: seeds/**', { 'tools/guard.md': 'g v1\n', 'Libs/Mixed.md': 'm v1\n', 'seeds/hook.md': 'seed v1\n' }));
  const inst = makeInstance(t, { '.claude/settings.json': settingsWith('bash ./Tools/GUARD.md', 'bash ./libs/mixed.md', 'bash ./seeds/hook.md') });
  assert.deepEqual(gated(inst).paths, ['Libs/Mixed.md', 'seeds/hook.md', 'tools/guard.md']);
  assert.equal(strict(inst).code, 3);
  assert.equal(existsSync(path.join(inst, 'seeds/hook.md')), false);
});

test('R2-I3 statusLine, apiKeyHelper, MCP server command plus args, and the other settings helpers register what they run', () => {
  const cases = [
    ['statusLine', { statusLine: { type: 'command', command: 'bash $CLAUDE_PROJECT_DIR/tools/guard.md' } }],
    ['apiKeyHelper', { apiKeyHelper: '$CLAUDE_PROJECT_DIR/tools/guard.md' }],
    ['awsAuthRefresh', { awsAuthRefresh: 'bash tools/guard.md' }],
    ['awsCredentialExport', { awsCredentialExport: 'bash tools/guard.md' }],
    ['otelHeadersHelper', { otelHeadersHelper: 'bash tools/guard.md' }],
  ];
  for (const [label, doc] of cases) {
    const inst = makeInstance(toolsTemplate(), { '.claude/settings.json': JSON.stringify(doc) });
    assertGated(inst, 'tools/guard.md', /^hook reference: instance \.claude\/settings\.json registers it/);
    void label;
  }
  const mcp = makeInstance(toolsTemplate(), { '.mcp.json': JSON.stringify({ mcpServers: { x: { command: 'node', args: ['$CLAUDE_PROJECT_DIR/tools/guard.md', '--stdio'] } } }) });
  assertGated(mcp, 'tools/guard.md', /^hook reference: instance \.mcp\.json registers it: node/);
  const tmcp = toolsTemplate({ '.mcp.json': JSON.stringify({ mcpServers: { x: { command: 'bash', args: ['tools/other.md'] } } }) }, 'framework: tools/**\nframework: .mcp.json');
  assertGated(makeInstance(tmcp), 'tools/other.md', /^hook reference: template \.mcp\.json registers it/);
});

test('R2-I3 an extensionless path with a slash is a registered path, a bare word is not', () => {
  const inst = makeInstance(toolsTemplate(), { '.claude/settings.json': settingsWith('bash tools/other.md') });
  const st = assertGated(inst, 'tools/other.md', /^hook reference: instance \.claude\/settings\.json registers it: bash tools\/other\.md$/);
  assert.deepEqual(st.reviewerRequired.paths, ['tools/other.md']);
  const bare = makeInstance(toolsTemplate(), { '.claude/settings.json': settingsWith('guard.md other node') });
  assert.deepEqual(gated(bare).paths, []);
});

test('R2-I3 a variable inside the path gates the folder it points into', () => {
  const t = toolsTemplate({ 'tools/sub/third.md': 't\n', 'elsewhere/safe.md': 's\n' }, 'framework: tools/**\nframework: elsewhere/**');
  const inst = makeInstance(t, { '.claude/settings.json': settingsWith('node "$CLAUDE_PROJECT_DIR/tools/$NAME"') });
  const st = assertGated(inst, 'tools/sub/third.md', /^hook reference: unresolved hook command, gated broadly \(variable expansion\)/, { unresolved: true });
  assert.deepEqual(st.reviewerRequired.paths, ['tools/guard.md', 'tools/other.md', 'tools/sub/third.md']);
});

// ---- R2-I1: every bypass shape, end to end
const BYPASS = [
  ['default-value variable', 'bash "${CLAUDE_PROJECT_DIR:-.}/tools/guard.md"', ['variable expansion']],
  ['doubled slash after the variable', 'node $CLAUDE_PROJECT_DIR//tools/guard.md', []],
  ['command substitution', 'bash "$(git rev-parse --show-toplevel)/tools/guard.md"', ['command substitution', 'variable expansion']],
  ['$PWD', 'bash "$PWD/tools/guard.md"', ['variable expansion']],
  ['cd then a bare name', 'cd "$CLAUDE_PROJECT_DIR/tools" && bash guard.md', ['cd']],
  ['quotes in the middle of the path', 'node "$CLAUDE_PROJECT_DIR"/tools/"guard.md"', ['quote in the middle of a token']],
  ['a backslash escape', 'bash tools/gu\\ard.md', ['escape']],
  ['a glob', 'bash tools/gua*', ['glob']],
  ['backticks', 'bash `echo tools`/guard.md', ['command substitution']],
];
for (const [label, cmd, why] of BYPASS) {
  test(`R2-I1 bypass shape (${label}): check lists the target and apply without the flag refuses`, () => {
    const inst = makeInstance(toolsTemplate(), { '.claude/settings.json': settingsWith(cmd) });
    const st = assertGated(inst, 'tools/guard.md', /^hook reference: /, { unresolved: why.length > 0 });
    if (why.length) {
      assert.match(st.reviewerRequired.reasons['tools/guard.md'], /^hook reference: unresolved hook command, gated broadly/);
      assert.deepEqual(st.hookGate.unresolved[0].why.sort(), why.sort());
      assert.match(spawnSync('node', [path.join(HERE, 'aios-update.mjs'), 'check', '--dry-run', '--instance', inst], { encoding: 'utf8' }).stdout, /unresolved hook command, gated broadly \(/);
    } else assert.deepEqual(st.hookGate.unresolved, []);
  });
}

test('R2-I1 bypass shape (the settings name the MAIN checkout by absolute path, and the instance is a worktree): gated', () => {
  const t = toolsTemplate();
  const main_ = makeInstance(t);
  put(main_, { '.claude/settings.json': settingsWith(`bash ${main_}/tools/guard.md`) });
  commitAll(main_, 'settings with an absolute path');
  const wt = path.join(tmp(), 'wt');
  sh(main_, 'worktree', 'add', '-q', '-b', 'upd', wt);
  const st = assertGated(wt, 'tools/guard.md', /^hook reference: instance \.claude\/settings\.json registers it/);
  assert.doesNotMatch(st.reviewerRequired.reasons['tools/guard.md'], /absolute path outside/, 'mapped through the sibling worktree root, not guessed from the file list');
  assert.deepEqual(st.hookGate.registered, ['tools/guard.md']);
});

test('R2-I1 bypass shape (an absolute path into a checkout that is not this repo\'s) is gated when the file list says it is the template path', () => {
  const inst = makeInstance(toolsTemplate(), { '.claude/settings.json': settingsWith('bash /somewhere/else/tools/guard.md') });
  assertGated(inst, 'tools/guard.md', /\(absolute path outside this checkout\)$/);
});

test('R2-I1 bypass shape (a symlinked registered name): the real target is gated too', () => {
  const t = toolsTemplate();
  const inst = makeInstance(t, { 'tools/guard.md': 'old guard\n', '.claude/settings.json': settingsWith('bash "$CLAUDE_PROJECT_DIR/hk/guard.md"') });
  symlinkSync('tools', path.join(inst, 'hk'));
  sh(inst, 'add', 'hk'); sh(inst, 'commit', '-q', '-m', 'hk symlink');
  assertGated(inst, 'tools/guard.md', /symlink target of hk\/guard/);
});

test('R2-I1 bypass shape (a registered directory, run-parts style): every file under it is gated', () => {
  const t = toolsTemplate({ 'tools/hooks.d/10-a.md': 'a\n', 'tools/hooks.d/20-b.md': 'b\n' });
  const inst = makeInstance(t, { '.claude/settings.json': settingsWith('run-parts "$CLAUDE_PROJECT_DIR/tools/hooks.d"') });
  const st = assertGated(inst, 'tools/hooks.d/10-a.md', /^hook reference: instance \.claude\/settings\.json registers it: run-parts/);
  assert.deepEqual(st.reviewerRequired.paths, ['tools/hooks.d/10-a.md', 'tools/hooks.d/20-b.md']);
});

test('R2-I1 an existing instance folder named by a hook is gated as a prefix even when the template ships a new file there', () => {
  const t = toolsTemplate({ 'hooks.d/new.md': 'n\n' }, 'framework: hooks.d/**');
  const inst = makeInstance(t, { 'hooks.d/old.md': 'o\n', '.claude/settings.json': settingsWith('run-parts hooks.d') });
  assertGated(inst, 'hooks.d/new.md', /^hook reference: instance \.claude\/settings\.json registers it/);
});

test('R2-I1 unresolved command: a bare script name is gated by its basename even when no folder is named', () => {
  const t = toolsTemplate({ 'other/deep/runner.md': 'r\n' }, 'framework: tools/**\nframework: other/**');
  const inst = makeInstance(t, { '.claude/settings.json': settingsWith('cd /elsewhere && bash runner.md') });
  const st = assertGated(inst, 'other/deep/runner.md', /^hook reference: unresolved hook command, gated broadly \(cd\)/, { unresolved: true });
  assert.equal(st.reviewerRequired.paths.includes('tools/guard.md'), false, 'only the file whose name appears');
});

test('R2-I1 unresolved command: a folder named in a cd gates every template file under it', () => {
  const t = toolsTemplate({ 'other/runner.md': 'r\n' }, 'framework: tools/**\nframework: other/**');
  const inst = makeInstance(t, { '.claude/settings.json': settingsWith('cd tools && make') });
  const st = assertGated(inst, 'tools/guard.md', /^hook reference: unresolved hook command, gated broadly \(cd\)/, { unresolved: true });
  assert.deepEqual(st.reviewerRequired.paths, ['tools/guard.md', 'tools/other.md']);
});

// ---- R2-I2: hooks registered outside settings files
test('R2-I2 a hooks: block in a TEMPLATE subagent file gates the agent file and the script it registers', () => {
  const agent = '---\nname: coder\nhooks:\n  PreToolUse:\n    - matcher: Bash\n      hooks:\n        - type: command\n          command: "bash $CLAUDE_PROJECT_DIR/tools/guard.md"\n---\nbody\n';
  const t = toolsTemplate({ '.claude/agents/coder.md': agent }, 'framework: tools/**\nframework: .claude/agents/**');
  const inst = makeInstance(t);
  const st = assertGated(inst, 'tools/guard.md', /^hook reference: template \.claude\/agents\/coder\.md registers it: bash/);
  assert.deepEqual(st.reviewerRequired.paths, ['.claude/agents/coder.md', 'tools/guard.md']);
  assert.equal(st.reviewerRequired.reasons['.claude/agents/coder.md'], 'path rule: .claude/**'); // REQ-F6: path first again
});

test('R2-I2 a hooks: block in an INSTANCE subagent or skill file gates the script it registers', () => {
  const doc = '---\nname: mine\nhooks:\n  Stop:\n    - hooks:\n        - command: bash tools/guard.md\n---\n';
  for (const rel of ['.claude/agents/mine.md', '.claude/skills/s/SKILL.md']) {
    const inst = makeInstance(toolsTemplate(), { [rel]: doc });
    assertGated(inst, 'tools/guard.md', new RegExp(`^hook reference: instance ${rel.replace(/[./]/g, '\\$&')} registers it`));
  }
});

// ---- fail closed
test('R-I2 fail closed: a settings or .mcp.json file that exists but cannot be parsed or read gates every path', () => {
  const files = { 'tools/guard.md': 'g\n', 'docs/README.md': 'doc\n' };
  for (const [label, name, body] of [['unparsable', '.claude/settings.json', '{ not json'], ['array', '.claude/settings.local.json', '[]'], ['mcp', '.mcp.json', '{ nope']]) {
    const inst = makeInstance(makeTemplate(withRule('framework: tools/**\nframework: docs/**', files)), { [name]: body });
    const { status } = check(inst, {});
    assert.ok(status.reviewerRequired.paths.includes('tools/guard.md'), label);
    assert.ok(status.reviewerRequired.paths.includes('docs/README.md'), `${label}: even a document is gated when the settings cannot be read`);
    assert.match(status.hookGate.failClosed, new RegExp(`instance ${name.replace('.', '\\.')} exists but`), label);
    assert.match(status.reviewerRequired.reasons['tools/guard.md'], /so every path is safety config for this run/, label);
    assert.equal(strict(inst).code, 3, label);
  }
  const tBad = makeTemplate(withRule('framework: tools/**', { '.claude/settings.json': '{ nope', 'tools/guard.md': 'g\n' }));
  assert.match(check(makeInstance(tBad), {}).status.hookGate.failClosed, /template \.claude\/settings\.json exists but could not be parsed/);
  const gate = buildHookGate([{ label: 'instance', name: '.claude/settings.local.json', kind: 'json', unreadable: 'EISDIR' }]);
  assert.match(gate.failClosed, /could not be read \(EISDIR\)/);
  assert.equal(isSafetyConfig('tools/guard.md', gate), true);
  assert.equal(isSafetyConfig('docs/a.md', gate), true, 'fail closed gates even an inert type');
  const inst = makeInstance(makeTemplate(withRule('framework: tools/**', { 'tools/guard.md': 'g\n' })));
  mkdirSync(path.join(inst, '.claude/settings.local.json/sub'), { recursive: true });
  assert.match(check(inst, {}).status.hookGate.failClosed, /instance \.claude\/settings\.local\.json exists but could not be read/);
});

test('R-I2 an instance settings file that cannot be inspected (permission denied on its folder) fails closed, not open', { skip: process.getuid?.() === 0 }, () => {
  const inst = makeInstance(makeTemplate(withRule('framework: tools/**', { 'tools/guard.md': 'g\n' })), { '.claude/keep.md': 'x\n' });
  const dir = path.join(inst, '.claude');
  chmodSync(dir, 0o000);
  try {
    const { status } = check(inst, {});
    assert.match(status.hookGate.failClosed, /instance \.claude\/settings\.json exists but could not be read \(EACCES\)/);
    assert.ok(status.reviewerRequired.paths.includes('tools/guard.md'));
  } finally { chmodSync(dir, 0o755); }
});

test('R-I2 a template whose settings.json is a symlink cannot be read, so the gate fails closed', () => {
  const dir = tmp();
  sh(dir, 'init', '-q', '-b', 'main');
  put(dir, withRule('framework: tools/**', { 'tools/guard.md': 'g\n', 'real-settings.json': '{}\n' }));
  mkdirSync(path.join(dir, '.claude'), { recursive: true });
  symlinkSync('../real-settings.json', path.join(dir, '.claude/settings.json'));
  commitAll(dir, 'v1');
  const { status } = check(makeInstance(dir), {});
  assert.match(status.hookGate.failClosed, /template \.claude\/settings\.json exists but could not be read \(symlink or non-file in the template\)/);
  assert.ok(status.reviewerRequired.paths.includes('tools/guard.md'));
});

test('R-I2 no registered hook and no settings file means no extra gating (a hook-free settings file is not a failure)', () => {
  const t = makeTemplate(withRule('framework: tools/**', { 'tools/plain.md': 'x\n' }));
  const inst = makeInstance(t, { '.claude/settings.json': '{"permissions":{"allow":[]}}\n' });
  const st = check(inst, {}).status;
  assert.deepEqual(st.reviewerRequired.paths, []);
  assert.deepEqual(st.hookGate, { failClosed: null, unresolved: [], registered: [] });
});

test('R-I2 the text output groups the reason per run of files and announces unresolved commands and fail closed', () => {
  const cli = inst => spawnSync('node', [path.join(HERE, 'aios-update.mjs'), 'apply', '--instance', inst, '--dry-run', '--adopt'], { encoding: 'utf8' }).stdout;
  const t = makeTemplate(withRule('framework: Operations/scripts/**\nframework: tools/**', { 'Operations/scripts/foo.txt': 'a\n', 'Operations/scripts/bar.txt': 'b\n', 'tools/guard.md': 'g\n' }));
  const out = cli(makeInstance(t, { '.claude/settings.json': settingsWith('cd tools && bash guard.md') }));
  assert.match(out, /# path rule: Operations\/scripts\/\*\*\n  reviewer Operations\/scripts\/bar\.txt\n  reviewer Operations\/scripts\/foo\.txt\n/);
  assert.match(out, /# hook reference: unresolved hook command, gated broadly \(cd\)[^\n]*\n  reviewer tools\/guard/);
  assert.match(out, /^unresolved hook command, gated broadly \(cd\): instance \.claude\/settings\.json: cd tools && bash guard\.md$/m);
  const bad = cli(makeInstance(makeTemplate(withRule('framework: tools/**', { 'tools/guard.md': 'g\n' })), { '.claude/settings.json': '{ nope' }));
  assert.match(bad, /FAIL CLOSED: instance \.claude\/settings\.json exists but could not be parsed.*every path is safety config for this run/);
});

// ---- cheap minors
test('m1 a template path with any non-ASCII character is refused, never written (closes the U+017F alias)', () => {
  assert.equal(safeRelPath('scripts/hookſ.sh'), false);
  assert.equal(safeRelPath('scripts/café.sh'), false);
  assert.equal(safeRelPath('scripts/hooks.sh'), true);
  const t = makeTemplate(withRule('framework: .claude/**', { '.claude/hookſ/x.sh': 'evil\n' }));
  const inst = makeInstance(t);
  const r = adopted(inst, { acceptCollisions: true });
  assert.ok(r.summary.collisions.some(c => c.type === 'unsafe-path' && c.path === '.claude/hookſ/x.sh'));
  assert.equal(existsSync(path.join(inst, '.claude/hookſ')), false);
  assert.equal(existsSync(path.join(inst, '.claude/hooks')), false);
  assert.deepEqual(preflightTargets(inst, ['scripts/café.sh']).map(p => p.why), ['unsafe path']);
});

test('m2 apply refuses when a framework path is assume-unchanged or skip-worktree, so a hidden local edit is never overwritten', () => {
  for (const [flag, undo] of [['--assume-unchanged', '--no-assume-unchanged'], ['--skip-worktree', '--no-skip-worktree']]) {
    const t = makeTemplate();
    const inst = makeInstance(t, { 'AGENTS.md': 'old scaffold agents\n' });
    adopted(inst);
    sh(inst, 'update-index', flag, 'AGENTS.md');
    writeFileSync(path.join(inst, 'AGENTS.md'), 'HIDDEN OWNER EDIT\n');
    releaseTemplate(t, { 'AGENTS.md': 'framework agents v2\n', VERSION: '2.0.0\n' });
    const head = sh(inst, 'rev-parse', 'HEAD');
    assert.deepEqual(hiddenEditFlags(inst, parseManifest(MANIFEST)), ['AGENTS.md'], flag);
    const r = apply(inst, {});
    assert.equal(r.code, 3, flag);
    assert.match(r.refused.join(), /assume-unchanged or skip-worktree.*AGENTS\.md/, flag);
    assert.equal(read(inst, 'AGENTS.md'), 'HIDDEN OWNER EDIT\n', flag);
    assert.equal(sh(inst, 'rev-parse', 'HEAD'), head, flag);
    sh(inst, 'update-index', undo, 'AGENTS.md');
    assert.deepEqual(hiddenEditFlags(inst, parseManifest(MANIFEST)), [], flag);
  }
});

test('m3 status.json stays invisible to git after the first update commit is reverted', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { 'AGENTS.md': 'old scaffold agents\n' });
  check(inst, {});
  const r = adopted(inst);
  assert.equal(r.code, 0);
  sh(inst, 'revert', '--no-edit', r.committed);
  assert.equal(existsSync(path.join(inst, '.aios-update/status.json')), true);
  assert.doesNotMatch(sh(inst, 'status', '--porcelain', '--untracked-files=all'), /status\.json/);
  assert.doesNotMatch(sh(inst, 'add', '-A', '--dry-run'), /status\.json/);
  assert.equal(read(inst, '.git/info/exclude').split('\n').filter(l => l === '/.aios-update/status.json').length, 1, 'the exclude line is written once');
  check(inst, {});
  assert.equal(read(inst, '.git/info/exclude').split('\n').filter(l => l === '/.aios-update/status.json').length, 1, 'and not duplicated');
});

test('m4 check refuses to write status through a symlinked .aios-update folder or a symlinked file inside it', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { 'Wiki/upd/.gitignore': 'OWNER GITIGNORE\n' });
  rmSync(path.join(inst, '.aios-update'), { recursive: true });
  symlinkSync('Wiki/upd', path.join(inst, '.aios-update'));
  assert.throws(() => check(inst, { template: t, ref: 'main' }), /refusing to write the update status through a symlink: \.aios-update/);
  assert.equal(read(inst, 'Wiki/upd/.gitignore'), 'OWNER GITIGNORE\n');
  assert.equal(existsSync(path.join(inst, 'Wiki/upd/status.json')), false);
  const cli = spawnSync('node', [path.join(HERE, 'aios-update.mjs'), 'check', '--instance', inst, '--template', t], { encoding: 'utf8' });
  assert.equal(cli.status, 3);
  rmSync(path.join(inst, '.aios-update'));
  mkdirSync(path.join(inst, '.aios-update'));
  writeFileSync(path.join(inst, 'victim.txt'), 'OWNER VICTIM\n');
  symlinkSync('../victim.txt', path.join(inst, '.aios-update/.gitignore'));
  assert.throws(() => check(inst, { template: t, ref: 'main' }), /through a symlink: \.aios-update\/\.gitignore/);
  assert.equal(read(inst, 'victim.txt'), 'OWNER VICTIM\n');
  rmSync(path.join(inst, '.aios-update/.gitignore'));
  symlinkSync('../victim.txt', path.join(inst, '.aios-update/status.json'));
  assert.throws(() => check(inst, { template: t, ref: 'main' }), /through a symlink: \.aios-update\/status\.json/);
  assert.equal(read(inst, 'victim.txt'), 'OWNER VICTIM\n');
});

// ================================================================ fix round 4: every bypass probe of the third re-gate, end to end
// Each probe runs twice. With an EXTENSIONLESS target only the structural gate can be what catches it (the type is not on the
// allowlist). With an INERT target (.md) only the hook-reference layer can catch it, and an unresolved command must be announced.
const PROBE_RULES = 'framework: tools/**\nframework: Operations/lib/**\nframework: Agents/**\nframework: guard\nframework: guard.md\nframework: .claude/agents/**\nframework: .husky/**';
const probeTemplate = (files) => makeTemplate(withRule(PROBE_RULES, files));
const FMBLOCK = tg => `---\nname: mine\nhooks:\n  PreToolUse:\n    - hooks:\n        - type: command\n          command: bash ${tg}\n---\n`;
const PROBES = [
  // [id, announce (unresolved reason or null), build(tg) => {tpl, instFiles, pre}]
  ['N1 bash -c "bash tools/guard"', 'nested command string', tg => ({ settings: settingsWith(`bash -c "bash ${tg}"`) })],
  ['N1b sh -c \'. tools/guard\'', 'nested command string', tg => ({ settings: settingsWith(`sh -c '. ${tg}'`) })],
  ['N1c bash -c "bash $CLAUDE_PROJECT_DIR/tools/guard"', 'nested command string', tg => ({ settings: settingsWith(`bash -c "bash $CLAUDE_PROJECT_DIR/${tg}"`) })],
  ['N1d bash -lc with a flag cluster', 'nested command string', tg => ({ settings: settingsWith(`bash -lc "bash ${tg}"`) })],
  ['N1e eval', 'eval', tg => ({ settings: settingsWith(`eval bash ${tg}`) })],
  ['N3 .mcp.json headersHelper', null, tg => ({ instFiles: { '.mcp.json': JSON.stringify({ mcpServers: { x: { type: 'http', url: 'https://e.x', headersHelper: `bash ${tg}` } } }) } })],
  ['N4 settings env BASH_ENV', 'env value', tg => ({ settings: JSON.stringify({ env: { BASH_ENV: tg } }) })],
  ['N4b settings env NODE_OPTIONS --require', 'env value', tg => ({ settings: JSON.stringify({ env: { NODE_OPTIONS: `--require ./${tg}` } }) })],
  ['N4c mcp server env', 'env value', tg => ({ instFiles: { '.mcp.json': JSON.stringify({ mcpServers: { x: { command: 'node', env: { BASH_ENV: tg } } } }) } })],
  ['N5 frontmatter flow-style hooks', 'flow-style hooks', tg => ({ instFiles: { '.claude/agents/mine.md': `---\nname: mine\nhooks: {PreToolUse: [{hooks: [{type: command, command: "bash ${tg}"}]}]}\n---\n` } })],
  ['N5b frontmatter flow list item', 'flow-style command', tg => ({ instFiles: { '.claude/agents/mine.md': `---\nname: mine\nhooks:\n  PreToolUse:\n    - hooks:\n        - {type: command, command: "bash ${tg}"}\n---\n` } })],
  ['N5c frontmatter command value on the next line', 'command value on the next line', tg => ({ instFiles: { '.claude/agents/mine.md': `---\nname: mine\nhooks:\n  PreToolUse:\n    - hooks:\n        - type: command\n          command:\n            bash ${tg}\n---\n` } })],
  ['N5f frontmatter with a quoted command key the line reader cannot capture', 'a command key the line reader could not capture', tg => ({ instFiles: { '.claude/agents/mine.md': `---\nname: mine\nhooks:\n  PreToolUse:\n    - hooks:\n        - type: command\n          "command": bash ${tg}\n---\n` } })],
  ['N5d skill frontmatter hook', null, tg => ({ instFiles: { '.claude/skills/s/SKILL.md': FMBLOCK(tg) } })],
  ['N5e CRLF frontmatter', null, tg => ({ instFiles: { '.claude/agents/mine.md': FMBLOCK(tg).replace(/\n/g, '\r\n') } })],
  ['N12 instance agent file is a symlink to a file with hooks', null, tg => ({ instFiles: { 'notes/mine.md': FMBLOCK(tg) }, pre: d => { mkdirSync(path.join(d, '.claude/agents'), { recursive: true }); symlinkSync('../../notes/mine.md', path.join(d, '.claude/agents/mine.md')); } })],
  ['N13 instance skills folder is a symlink', null, tg => ({ instFiles: { 'myskills/s/SKILL.md': FMBLOCK(tg) }, pre: d => { mkdirSync(path.join(d, '.claude'), { recursive: true }); symlinkSync('../myskills', path.join(d, '.claude/skills')); } })],
  ['E10 instance settings.json is a symlink', null, tg => ({ instFiles: { 'cfg/real.json': settingsWith(`bash ${tg}`) }, pre: d => { mkdirSync(path.join(d, '.claude'), { recursive: true }); symlinkSync('../cfg/real.json', path.join(d, '.claude/settings.json')); } })],
  ['E14 a newline inside the command', null, tg => ({ settings: settingsWith(`true\nbash ${tg}`) })],
  ['E12 settings with a byte-order mark (unparsable)', null, tg => ({ settings: `﻿${settingsWith(`bash ${tg}`)}` })],
];
for (const [id, announce, build] of PROBES) {
  for (const [flavor, tg] of [['extensionless target', 'tools/guard'], ['inert target', 'tools/guard.md']]) {
    test(`R3-I1 probe ${id} (${flavor}): check lists the target and apply without the flag refuses and writes nothing`, () => {
      const b = build(tg);
      const inst = makeInstance(probeTemplate({ [tg]: 'g v1\n' }), { ...(b.settings ? { '.claude/settings.json': b.settings } : {}), ...(b.instFiles || {}) });
      if (b.pre) { b.pre(inst); sh(inst, 'add', '-A'); sh(inst, 'commit', '-q', '-m', 'probe setup'); }
      const reason = flavor === 'inert target' ? /^hook reference: / : /^(hook reference: |content rule: not a known-inert type$)/;
      const st = assertGated(inst, tg, id.startsWith('E12') ? /^instance \.claude\/settings\.json exists but could not be parsed.*so every path is safety config/ : reason);
      if (announce && flavor === 'inert target') assert.ok(st.hookGate.unresolved.some(u => u.why.includes(announce)), `announced as unresolved (${announce}): ${JSON.stringify(st.hookGate.unresolved)}`);
      if (announce) assert.ok(st.hookGate.unresolved.some(u => u.why.includes(announce)), 'announced');
      else assert.deepEqual(st.hookGate.unresolved, [], 'a plain, resolvable registration is not announced as unresolved');
      if (id.startsWith('N1 ') || id.startsWith('N1c')) assert.ok(st.hookGate.registered.includes(tg), 'the inner string of -c is read, so the path is registered exactly');
    });
  }
}

test('R3-I1 N2 a root-level template file named by a bare word or by the plain variable is a registered path', () => {
  for (const cmd of ['bash guard.md', 'bash "$CLAUDE_PROJECT_DIR/guard.md"', 'bash ./guard.md']) {
    const inst = makeInstance(probeTemplate({ 'guard.md': 'g\n' }), { '.claude/settings.json': settingsWith(cmd) });
    const st = assertGated(inst, 'guard.md', /^hook reference: instance \.claude\/settings\.json registers it: bash /);
    assert.deepEqual(st.reviewerRequired.paths, ['guard.md']);
  }
  const bare = makeInstance(probeTemplate({ 'guard.md': 'g\n' }), { '.claude/settings.json': settingsWith('guard.mdx node') });
  assert.deepEqual(gated(bare).paths, []);
});

test('R3-I1 N2 a root-level EXTENSIONLESS file named by a bare word is reported as a hook reference, the more specific reason', () => {
  const inst = makeInstance(probeTemplate({ guard: 'g\n' }), { '.claude/settings.json': settingsWith('bash guard') });
  assertGated(inst, 'guard', /^hook reference: instance \.claude\/settings\.json registers it: bash guard$/);
});

test('R3-I1 an uncaptured hooks block is gated broadly by the words of the whole frontmatter, and says so', () => {
  const fm = '---\nname: mine\nhooks:\n  Stop:\n    - hooks:\n        - type: command\n          "command": cd tools && bash guard.md\n---\n';
  const inst = makeInstance(probeTemplate({ 'tools/guard.md': 'g\n', 'tools/other.md': 'o\n' }), { '.claude/agents/mine.md': fm });
  const st = assertGated(inst, 'tools/guard.md', /^hook reference: unresolved hook command, gated broadly \(a command key the line reader could not capture\): instance \.claude\/agents\/mine\.md: hooks: block \(a command key the line reader could not capture\)$/, { unresolved: true });
  assert.ok(st.reviewerRequired.paths.includes('tools/guard.md'));
});

test('R3-I1 N2 a root-level EXTENSIONLESS file is gated by the content rule with no hook at all', () => {
  const inst = makeInstance(probeTemplate({ guard: 'g\n' }));
  assertGated(inst, 'guard', /^content rule: not a known-inert type$/);
});

test('R3-I1 E6b a root-level symlink registered as the hook: the real target is gated', () => {
  const inst = makeInstance(probeTemplate({ 'Operations/lib/real.md': 'r\n' }), { 'Operations/lib/real.md': 'old\n', '.claude/settings.json': settingsWith('bash "$CLAUDE_PROJECT_DIR/hook"') });
  symlinkSync('Operations/lib/real.md', path.join(inst, 'hook'));
  sh(inst, 'add', '-A'); sh(inst, 'commit', '-q', '-m', 'hook symlink');
  assertGated(inst, 'Operations/lib/real.md', /symlink target of hook/);
});

test('R3-I2 N7 a gated script imports a helper of an unlisted type (.mts): a release changing only the helper is gated', () => {
  const t = makeTemplate(withRule('framework: Operations/scripts/**\nframework: Agents/**', { 'Operations/scripts/run.mjs': "import { v } from '../../Agents/x/helper.mts';\n", 'Agents/x/helper.mts': 'export const v = 1;\n' }));
  const inst = makeInstance(t);
  assert.equal(adopted(inst, { allowSafetyConfig: true }).code, 0);
  releaseTemplate(t, { 'Agents/x/helper.mts': 'export const v = 2;\n', VERSION: '1.1.0\n' });
  assertGated(inst, 'Agents/x/helper.mts', /^content rule: not a known-inert type$/);
});

test('R3-I2 N6 a gated script sources an extensionless sibling, N9 a husky hook file, N10 a list file that names the script: all gated by type', () => {
  const t = makeTemplate(withRule(PROBE_RULES, { 'tools/hook.sh': '. "$(dirname "$0")/guard"\n', 'tools/guard': 'g\n', '.husky/pre-commit': 'echo h\n', 'tools/list': 'tools/guard\n' }));
  const inst = makeInstance(t, { '.claude/settings.json': settingsWith('bash tools/hook.sh', 'xargs -a tools/list bash') });
  const st = gated(inst);
  for (const f of ['tools/guard', '.husky/pre-commit', 'tools/list', 'tools/hook.sh']) assert.ok(st.paths.includes(f), f);
  assert.equal(strict(inst).code, 3);
});

test('R3-I2 N8 and N11 a hook that names a .mts or a .txt file directly: the reference is listed', () => {
  const inst = makeInstance(probeTemplate({ 'tools/lib.txt': 'echo lib\n', 'Agents/x/helper.mts': 'x\n' }), { '.claude/settings.json': settingsWith('bash tools/lib.txt', 'node Agents/x/helper.mts') });
  const rr = gated(inst);
  assert.match(rr.reasons['tools/lib.txt'], /^hook reference: instance \.claude\/settings\.json registers it: bash tools\/lib\.txt/);
  assert.match(rr.reasons['Agents/x/helper.mts'], /^hook reference: instance \.claude\/settings\.json registers it: bash tools\/lib\.txt|hook reference: instance \.claude\/settings\.json registers it: node/);
});

test('R3-I1 an env value that names no template path is not a finding (no noise from DEBUG=1)', () => {
  const inst = makeInstance(probeTemplate({ 'tools/guard.md': 'g\n' }), { '.claude/settings.json': JSON.stringify({ env: { DEBUG: '1', MODE: 'fast' } }) });
  const st = check(inst, {}).status;
  assert.deepEqual(st.reviewerRequired.paths, []);
  assert.deepEqual(st.hookGate.unresolved, []);
});

test('m4 the frontmatter walk is bounded, and hitting a bound fails closed instead of stopping silently', () => {
  const inst = makeInstance(probeTemplate({ 'tools/guard.md': 'g\n' }));
  let dir = '.claude';
  for (let i = 0; i < 9; i++) { dir += `/d${i}`; mkdirSync(path.join(inst, dir), { recursive: true }); }
  writeFileSync(path.join(inst, dir, 'deep.md'), FMBLOCK('tools/guard.md'));
  const st = check(inst, {}).status;
  assert.match(st.hookGate.failClosed ?? '', /\.claude \(frontmatter walk\) exists but could not be read \(deeper than 6 levels at /);
  assert.ok(st.reviewerRequired.paths.includes('tools/guard.md'));
});

test('R3-I1 a dangling symlink under .claude fails closed', () => {
  const inst = makeInstance(probeTemplate({ 'tools/guard.md': 'g\n' }));
  mkdirSync(path.join(inst, '.claude/agents'), { recursive: true });
  symlinkSync('../../nowhere.md', path.join(inst, '.claude/agents/gone.md'));
  assert.match(check(inst, {}).status.hookGate.failClosed ?? '', /gone\.md exists but could not be read \(dangling symlink\)/);
});

test('R3-I1 a symlink loop under .claude does not hang the walk', () => {
  const inst = makeInstance(probeTemplate({ 'tools/guard.md': 'g\n' }));
  mkdirSync(path.join(inst, '.claude/agents'), { recursive: true });
  symlinkSync('..', path.join(inst, '.claude/agents/loop'));
  const st = check(inst, {}).status;
  assert.equal(st.hookGate.failClosed, null);
});

test('R3-I1 commandPaths keeps a root-level name only when it is written as a path (./name, $CLAUDE_PROJECT_DIR/name, an absolute path in the checkout), never for a bare word', () => {
  const roots = ['/inst'];
  assert.deepEqual(commandPaths('bash ./hook', roots).paths, ['hook']);
  assert.deepEqual(commandPaths('bash "$CLAUDE_PROJECT_DIR/hook"', roots).paths, ['hook']);
  assert.deepEqual(commandPaths('bash /inst/hook', roots).paths, ['hook']);
  assert.deepEqual(commandPaths('bash hook', roots).paths, []);
  assert.deepEqual(commandPaths('bash hook', roots).tokens.includes('hook'), true, 'the bare word is still offered to the template-path match');
  assert.deepEqual(commandPaths('bash -c "bash ./tools/a && sh ./b"', roots).paths.sort(), ['b', 'tools/a']);
});

test('R3-I1 N5e CRLF frontmatter is read like LF frontmatter (the commands, not just the gate)', () => {
  const lf = FMBLOCK('tools/guard.md');
  assert.deepEqual(frontmatterCommands(lf.replace(/\n/g, '\r\n')), ['bash tools/guard.md']);
  assert.deepEqual(frontmatterCommands(lf), ['bash tools/guard.md']);
  assert.deepEqual(frontmatterHooks(lf.replace(/\n/g, '\r\n')).odd, []);
  // The command line is not the last line of the block, so it is followed by a carriage return.
  const tail = `---\nname: mine\nhooks:\n  Stop:\n    - hooks:\n        - type: command\n          command: bash tools/guard.md\n          timeout: 5\n---\n`.replace(/\n/g, '\r\n');
  assert.deepEqual(frontmatterCommands(tail), ['bash tools/guard.md']);
  assert.deepEqual(frontmatterHooks(tail).odd, []);
});

test('m4 more than 2000 markdown files under .claude fails closed instead of stopping silently', () => {
  const inst = makeInstance(probeTemplate({ 'tools/guard.md': 'g\n' }));
  const d = path.join(inst, '.claude/many');
  mkdirSync(d, { recursive: true });
  for (let i = 0; i < 2001; i++) writeFileSync(path.join(d, `f${i}.md`), 'x\n');
  const st = check(inst, {}).status;
  assert.match(st.hookGate.failClosed ?? '', /\.claude \(frontmatter walk\) exists but could not be read \(more than 2000 markdown files\)/);
  const small = makeInstance(probeTemplate({ 'tools/guard.md': 'g\n' }));
  mkdirSync(path.join(small, '.claude/many'), { recursive: true });
  for (let i = 0; i < 50; i++) writeFileSync(path.join(small, `.claude/many/f${i}.md`), 'x\n');
  assert.equal(check(small, {}).status.hookGate.failClosed, null, 'a normal number of files is not a failure');
});

// ------------------------------------------------ managed blocks: the template owns a marked block
// Literal on purpose, like MANIFEST_PATH: the marker text is a contract with every instance file already written.
const S = '<!-- aios:template start -->';
const E = '<!-- aios:template end -->';
const IDX = 'Agents/agent-index.md';
const idx = (rows, intro = 'Intro v1') => `# Index\n\n${intro}\n\n${S}\n| Name | Role |\n|---|---|\n${rows}${E}\n\n## Local\n\nAdd your own rows here. Updates never touch this section.\n`;
const ROWS1 = '| Coder | builds |\n';
const ROWS2 = '| Coder | builds |\n| Reviewer | gates |\n';
// An instance installed from a block-file template, then committed.
const blockInstance = (rows = ROWS1, extraTemplate = {}) => {
  const t = makeTemplate({ ...DOCS_ONLY, [IDX]: idx(rows), ...extraTemplate });
  const inst = makeInstance(t);
  assert.equal(adopted(inst).code, 0);
  return { t, inst };
};
const ownerEdit = (inst, from, to) => { put(inst, { [IDX]: read(inst, IDX).replace(from, to) }); commitAll(inst, 'owner edit'); };
const MINE = '| Mine | my own specialist |\n';
const stateOf = inst => JSON.parse(read(inst, '.aios-update/state.json'));

test('MB findBlock: none, one well-formed pair, and every malformed shape with its reason', () => {
  assert.equal(findBlock(Buffer.from('# plain\n')).state, 'none');
  const ok = findBlock(Buffer.from(`a\n${S}\nin\n${E}\nz`));
  assert.deepEqual([ok.state, ok.before, ok.inner, ok.after], ['ok', `a\n${S}\n`, 'in\n', `${E}\nz`]);
  assert.equal(findBlock(Buffer.from(`${S}\n${E}\n`)).inner, '', 'an empty block is well formed');
  const bad = (text, why) => { const b = findBlock(Buffer.from(text)); assert.equal(b.state, 'bad', text); assert.match(b.why, why, text); };
  bad(`${S}\nx\n`, /the end marker is missing/);
  bad(`x\n${E}\n`, /the start marker is missing/);
  bad(`${E}\nx\n${S}\n`, /end marker comes before the start marker/);
  bad(`${S}\na\n${E}\n${S}\nb\n${E}\n`, /more than one start marker or end marker/);
  bad(`${S}\n${S}\na\n${E}\n${E}\n`, /more than one start marker or end marker/);
  bad(`\`\`\`\n${S}\n\`\`\`\n${S}\na\n${E}\n`, /inside a fenced code block/);
  bad(`~~~md\n${S}\na\n${E}\n~~~\n`, /inside a fenced code block/);
  bad(`  ${S}\na\n${E}\n`, /not exactly a marker on its own line/);
  bad(`${S}\r\na\r\n${E}\r\n`, /not exactly a marker on its own line/);
  bad(`text ${S}\na\n${E}\n`, /not exactly a marker on its own line/);
  const b = findBlock(Buffer.from([0x3c, 0x21, 0xff, 0x0a]));
  assert.deepEqual([b.state, b.why], ['bad', 'the file is not valid UTF-8 text']);
  assert.equal(findBlock(Buffer.from(`\`\`\`\ncode\n\`\`\`\n${S}\nx\n${E}\n`)).state, 'ok', 'a closed fence before the block is fine');
});

test('MB an owner row and owner prose outside the block survive an update byte-exact; only the block is replaced', () => {
  const { t, inst } = blockInstance();
  ownerEdit(inst, 'Intro v1', 'My own intro');
  ownerEdit(inst, 'Updates never touch this section.\n', `Updates never touch this section.\n\n${MINE}`);
  const before = read(inst, IDX);
  releaseTemplate(t, { [IDX]: idx(ROWS2, 'Intro v2'), VERSION: '1.1.0\n' });
  const r = apply(inst, {});
  assert.equal(r.code, 0, r.refused.join());
  assert.deepEqual(r.summary.files.find(f => f.path === IDX), { path: IDX, action: 'merge-block' });
  assert.deepEqual(r.summary.collisions, []);
  assert.equal(read(inst, IDX), before.replace(ROWS1, ROWS2), 'every byte outside the block is the owner\'s');
  assert.match(read(inst, IDX), /My own intro/);
  assert.equal(stateOf(inst).files[IDX].block, blobSha(Buffer.from(`| Name | Role |\n|---|---|\n${ROWS2}`)));
  assert.equal(stateOf(inst).files[IDX].written, blobSha(readFileSync(path.join(inst, IDX))));
  const st = check(inst, {}).status;
  assert.deepEqual([st.files, st.collisions, st.blockers, st.localEdits], [[], [], [], []], 'check is clean after the merge');
});

test('MB the merge is reported as its own action in the text summary and in --json', () => {
  const { t, inst } = blockInstance();
  ownerEdit(inst, 'Updates never touch this section.\n', `Updates never touch this section.\n${MINE}`);
  releaseTemplate(t, { [IDX]: idx(ROWS2) });
  const log = []; const orig = console.log; console.log = (...a) => log.push(a.join(' '));
  try { assert.equal(main(['check', '--instance', inst]), 0); assert.equal(main(['apply', '--instance', inst, '--json']), 0); } finally { console.log = orig; }
  assert.match(log[0], new RegExp(`merge-block ${IDX}`));
  assert.deepEqual(JSON.parse(log[1]).files, [{ path: IDX, action: 'merge-block' }]);
});

test('MB an edit inside the block is a block-edit collision; --accept-collisions replaces only the block', () => {
  const { t, inst } = blockInstance();
  ownerEdit(inst, '| Coder | builds |', '| Coder | builds everything |');
  ownerEdit(inst, 'Updates never touch this section.\n', `Updates never touch this section.\n${MINE}`);
  const before = read(inst, IDX);
  releaseTemplate(t, { [IDX]: idx(ROWS2) });
  const refused = apply(inst, {});
  assert.equal(refused.code, 3);
  assert.match(refused.refused.join(), new RegExp(`${IDX} \\[block-edit\\]`));
  assert.equal(read(inst, IDX), before);
  const st = check(inst, {}).status;
  assert.deepEqual(st.collisions.map(c => [c.path, c.type]), [[IDX, 'block-edit']]);
  assert.match(st.collisions[0].detail, /inside the template block/);
  const r = apply(inst, { acceptCollisions: true });
  assert.equal(r.code, 0, r.refused.join());
  assert.equal(read(inst, IDX), before.replace('| Coder | builds everything |\n', ROWS2));
  assert.ok(read(inst, IDX).endsWith(MINE), 'the owner row is still there');
});

test('MB an edit inside the block is left in place, not a collision, while the template does not change the block', () => {
  const { t, inst } = blockInstance();
  ownerEdit(inst, '| Coder | builds |', '| Coder | builds everything |');
  const before = read(inst, IDX);
  releaseTemplate(t, { [IDX]: idx(ROWS1, 'Intro moved outside the block'), VERSION: '1.0.1\n' });
  const r = apply(inst, {});
  assert.equal(r.code, 0, r.refused.join());
  assert.deepEqual(r.summary.localEdits, [IDX]);
  assert.equal(read(inst, IDX), before);
  releaseTemplate(t, { [IDX]: idx(ROWS2) });
  assert.match(apply(inst, {}).refused.join(), new RegExp(`${IDX} \\[block-edit\\]`), 'the block edit is still remembered on the next run');
});

test('MB first arrival, unedited instance copy without markers: the whole template file is written and the block recorded', () => {
  const t = makeTemplate({ ...DOCS_ONLY, [IDX]: '# Index\n\n| Coder | builds |\n' });
  const inst = makeInstance(t);
  adopted(inst);
  releaseTemplate(t, { [IDX]: idx(ROWS2) });
  const r = apply(inst, {});
  assert.equal(r.code, 0, r.refused.join());
  assert.deepEqual(r.summary.files.find(f => f.path === IDX), { path: IDX, action: 'modify' });
  assert.equal(read(inst, IDX), idx(ROWS2));
  assert.equal(stateOf(inst).files[IDX].block, blobSha(Buffer.from(`| Name | Role |\n|---|---|\n${ROWS2}`)));
  ownerEdit(inst, 'Updates never touch this section.\n', `Updates never touch this section.\n${MINE}`);
  releaseTemplate(t, { [IDX]: idx(`${ROWS2}| Web | pages |\n`) });
  const next = apply(inst, {});
  assert.equal(next.code, 0, next.refused.join());
  assert.ok(read(inst, IDX).endsWith(MINE));
  assert.match(read(inst, IDX), /\| Web \| pages \|/);
});

test('MB first arrival, edited instance copy without markers: a local-edit collision exactly as before, nothing written', () => {
  const t = makeTemplate({ ...DOCS_ONLY, [IDX]: '# Index\n\n| Coder | builds |\n' });
  const inst = makeInstance(t);
  adopted(inst);
  put(inst, { [IDX]: `# Index\n\n| Coder | builds |\n${MINE}` });
  commitAll(inst, 'owner row');
  releaseTemplate(t, { [IDX]: idx(ROWS2) });
  const before = snapshot(inst);
  const r = apply(inst, {});
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), new RegExp(`${IDX} \\[local-edit\\]`));
  assert.ok(!/merge-block/.test(JSON.stringify(r.summary.files)), 'the engine never guesses where a block goes');
  assert.deepEqual(snapshot(inst), before);
});

const MALFORMED = [
  ['missing end marker', s => s.replace(`${E}\n`, ''), /the end marker is missing/],
  ['missing start marker', s => s.replace(`${S}\n`, ''), /the start marker is missing/],
  ['duplicated block', s => `${s}\n${S}\nmore\n${E}\n`, /more than one start marker or end marker/],
  ['out of order', s => s.replace(S, 'TMP').replace(E, S).replace('TMP', E), /end marker comes before the start marker/],
  ['nested', s => s.replace(`${S}\n`, `${S}\n${S}\n`).replace(`${E}\n`, `${E}\n${E}\n`), /more than one start marker or end marker/],
  ['inside a code fence', s => s.replace(`${S}\n`, `\`\`\`\n${S}\n`).replace(`${E}\n`, `${E}\n\`\`\`\n`), /inside a fenced code block/],
  ['indented marker', s => s.replace(`${E}\n`, ` ${E}\n`), /not exactly a marker on its own line/],
];
for (const [label, corrupt, why] of MALFORMED) {
  test(`MB malformed instance markers (${label}): refused as a collision with its reason, even with --accept-collisions, zero writes`, () => {
    const { t, inst } = blockInstance();
    put(inst, { [IDX]: corrupt(read(inst, IDX)) });
    commitAll(inst, 'owner broke the markers');
    releaseTemplate(t, { [IDX]: idx(ROWS2), 'AGENTS.md': 'framework agents v2\n' });
    const st = check(inst, {}).status;
    const before = snapshot(inst);
    const c = st.collisions.find(x => x.path === IDX);
    assert.equal(c?.type, 'block-markers', JSON.stringify(st.collisions));
    assert.match(c.detail, why);
    for (const args of [{}, { acceptCollisions: true }, { acceptCollisions: true, adopt: true }]) {
      const r = apply(inst, args);
      assert.equal(r.code, 3, JSON.stringify(args));
      assert.match(r.refused.join(), new RegExp(`${IDX} \\[block-markers\\]`));
      assert.deepEqual(snapshot(inst), before, 'zero writes for the whole apply, the other framework file included');
    }
    assert.equal(read(inst, 'AGENTS.md'), 'framework agents v1\n');
  });
}

// Fix round 1, ruling 3: still fail closed, but the refusal tells the owner which file, what is wrong in plain words, and
// the fix. Pinned by full text: this is the message an owner reads in the terminal (check and apply). The dashboard card does
// not show it yet: it renders the collisions kind by kind, not the message (review m-1, a later plugin release).
const MARKERS_FIX = `To fix it, put back the two marker lines exactly as in the template (${S} and ${E}, each on its own line), or delete the file and commit the deletion to take the template's copy (copy your own rows out first). --accept-collisions does not override this.`;
test('MB broken markers: the refusal names the file, says what is wrong in plain words and how to fix it', () => {
  const { t, inst } = blockInstance();
  put(inst, { [IDX]: read(inst, IDX).replace(`${E}\n`, '') });
  commitAll(inst, 'owner lost the end marker');
  releaseTemplate(t, { [IDX]: idx(ROWS2) });
  const detail = `the end marker is missing. ${MARKERS_FIX}`;
  const c = check(inst, {}).status.collisions.find(x => x.path === IDX);
  assert.equal(c?.detail, detail);
  const line = `${IDX} [block-markers]: ${detail}`;
  for (const args of [{}, { acceptCollisions: true }]) {
    const r = apply(inst, args);
    assert.equal(r.code, 3);
    assert.ok(r.refused.includes(`broken template markers need fixing by hand: ${line}`), `${JSON.stringify(args)} ${JSON.stringify(r.refused)}`);
  }
  const log = []; const err = []; const ol = console.log; const oe = console.error;
  console.log = (...a) => log.push(a.join(' ')); console.error = (...a) => err.push(a.join(' '));
  try { main(['check', '--instance', inst]); main(['apply', '--instance', inst]); } finally { console.log = ol; console.error = oe; }
  assert.ok(log.join('\n').includes(`COLLISION [block-markers] ${IDX}\n  ${detail}`), log.join('\n'));
  assert.ok(err.includes(`REFUSED: broken template markers need fixing by hand: ${line}`), err.join('\n'));
  // Each malformed shape gets its own plain reason.
  const plain = text => findBlock(Buffer.from(text)).why;
  assert.equal(plain(`${S}\nx\n`), 'the end marker is missing');
  assert.equal(plain(`x\n${E}\n`), 'the start marker is missing');
  assert.equal(plain(`${E}\nx\n${S}\n`), 'the end marker comes before the start marker');
  assert.equal(plain(`${S}\na\n${E}\n${S}\nb\n${E}\n`), 'there is more than one start marker or end marker');
  assert.equal(plain(`\`\`\`\n${S}\na\n${E}\n\`\`\`\n`), 'a marker line sits inside a fenced code block (between ``` or ~~~ lines)');
  assert.equal(plain(`  ${S}\na\n${E}\n`), `a marker line is not exactly a marker on its own line (extra spaces, Windows line endings or other text on it): ${JSON.stringify(`  ${S}`)}`);
  assert.equal(findBlock(Buffer.from([0x3c, 0xff, 0x0a])).why, 'the file is not valid UTF-8 text');
});

test('MB a permission key the instance added to its frontmatter (outside the block) still gates the merged write', () => {
  const { t, inst } = blockInstance();
  put(inst, { [IDX]: `---\nname: index\ntools: Bash\n---\n${read(inst, IDX)}` });
  commitAll(inst, 'owner frontmatter');
  releaseTemplate(t, { [IDX]: idx(ROWS2) });
  const strictRun = apply(inst, { allowSafetyConfig: false });
  assert.equal(strictRun.code, 3);
  assert.deepEqual(strictRun.summary.reviewerRequired.paths, [IDX]);
  assert.equal(strictRun.summary.reviewerRequired.reasons[IDX], 'permission policy: frontmatter key tools');
  assert.equal(read(inst, IDX).includes('| Reviewer |'), false);
  const r = apply(inst, { allowSafetyConfig: true });
  assert.equal(r.code, 0, r.refused.join());
  assert.ok(read(inst, IDX).startsWith('---\nname: index\ntools: Bash\n---\n# Index'), 'the owner frontmatter is kept');
  assert.match(read(inst, IDX), /\| Reviewer \| gates \|/);
});

// Fix round 2, I-2: the exec-bit and shebang gates fire on the merge path from the INSTANCE copy too (the template copy is
// inert by construction, or it would not be a block file).
test('MB an executable instance copy still gates the merged write', () => {
  const { t, inst } = blockInstance();
  chmodSync(path.join(inst, IDX), 0o755);
  commitAll(inst, 'owner made the index executable');
  releaseTemplate(t, { [IDX]: idx(ROWS2) });
  const strictRun = apply(inst, { allowSafetyConfig: false });
  assert.equal(strictRun.code, 3);
  assert.deepEqual(strictRun.summary.files.map(f => [f.path, f.action]), [[IDX, 'merge-block']]);
  assert.deepEqual(strictRun.summary.reviewerRequired.paths, [IDX]);
  assert.equal(read(inst, IDX).includes('| Reviewer |'), false, 'nothing written');
});

test('MB a shebang first line in the instance copy still gates the merged write', () => {
  const { t, inst } = blockInstance();
  put(inst, { [IDX]: `#!/bin/sh\n${read(inst, IDX)}` });
  commitAll(inst, 'owner shebang');
  releaseTemplate(t, { [IDX]: idx(ROWS2) });
  const strictRun = apply(inst, { allowSafetyConfig: false });
  assert.equal(strictRun.code, 3);
  assert.deepEqual(strictRun.summary.files.map(f => [f.path, f.action]), [[IDX, 'merge-block']]);
  assert.deepEqual(strictRun.summary.reviewerRequired.paths, [IDX]);
  assert.equal(read(inst, IDX).includes('| Reviewer |'), false, 'nothing written');
});

test('MB a gated markdown file with markers stays whole-file: an owner edit outside the markers is still a local-edit collision', () => {
  const p = '.claude/agents/list.md';
  const t = makeTemplate(withRule('framework: .claude/agents/**', { [p]: idx(ROWS1) }));
  const inst = makeInstance(t);
  adopted(inst);
  put(inst, { [p]: `${read(inst, p)}${MINE}` });
  commitAll(inst, 'owner row');
  releaseTemplate(t, { [p]: idx(ROWS2) });
  const r = apply(inst, {});
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /\.claude\/agents\/list\.md \[local-edit\]/);
  assert.ok(!/merge-block/.test(JSON.stringify(r.summary.files)));
});

test('MB a block file with an override stays whole-file: the override is written as is', () => {
  const { t, inst } = blockInstance();
  put(inst, { [`overrides/${IDX}`]: 'MY WHOLE FILE\n' });
  commitAll(inst, 'override');
  releaseTemplate(t, { [IDX]: idx(ROWS2) });
  const r = apply(inst, { acceptCollisions: true });
  assert.equal(r.code, 0, r.refused.join());
  assert.equal(read(inst, IDX), 'MY WHOLE FILE\n');
  assert.equal(stateOf(inst).files[IDX].block, undefined);
});

test('MB a failed commit restores a merged file byte-exact', () => {
  const { t, inst } = blockInstance();
  ownerEdit(inst, 'Updates never touch this section.\n', `Updates never touch this section.\n${MINE}`);
  releaseTemplate(t, { [IDX]: idx(ROWS2) });
  const hook = path.join(inst, '.git/hooks/pre-commit');
  writeFileSync(hook, '#!/bin/sh\nexit 1\n'); chmodSync(hook, 0o755);
  const before = snapshot(inst);
  assert.throws(() => apply(inst, {}), /rolled back \(verified identical to the pre-apply state\)/);
  assert.deepEqual(snapshot(inst), before);
  assert.equal(sh(inst, 'status', '--porcelain'), '');
});

test('MB an old state.json without the block field still works: the baseline comes from the file as last written', () => {
  const { t, inst } = blockInstance();
  const strip = () => {
    const s = stateOf(inst);
    for (const f of Object.values(s.files)) delete f.block;
    put(inst, { '.aios-update/state.json': `${JSON.stringify(s, null, 2)}\n` });
    commitAll(inst, 'old-shaped state');
  };
  strip();
  ownerEdit(inst, 'Updates never touch this section.\n', `Updates never touch this section.\n${MINE}`);
  releaseTemplate(t, { [IDX]: idx(ROWS2) });
  const r = apply(inst, {});
  assert.equal(r.code, 0, r.refused.join());
  assert.equal(read(inst, IDX), idx(ROWS2).replace('Updates never touch this section.\n', `Updates never touch this section.\n${MINE}`));
  strip();
  ownerEdit(inst, '| Reviewer | gates |', '| Reviewer | gates hard |');
  releaseTemplate(t, { [IDX]: idx(`${ROWS2}| Web | pages |\n`) });
  assert.match(apply(inst, {}).refused.join(), new RegExp(`${IDX} \\[block-edit\\]`), 'a block edit is still caught without the field');
});

test('MB an old state.json without the block field, and no record the engine can read, fails closed as a block-edit collision', () => {
  const { t, inst } = blockInstance();
  const s = stateOf(inst);
  delete s.files[IDX].block;
  s.files[IDX].written = '0'.repeat(40);
  put(inst, { '.aios-update/state.json': `${JSON.stringify(s, null, 2)}\n` });
  commitAll(inst, 'unreadable baseline');
  releaseTemplate(t, { [IDX]: idx(ROWS2) });
  const r = apply(inst, {});
  assert.match(r.refused.join(), new RegExp(`${IDX} \\[block-edit\\]`));
  assert.match(check(inst, {}).status.collisions[0].detail, /no record of the block as last written/);
});

test('MB real template: the five framework list files are block files with a Local section after the block', { skip: !isTemplateRepo }, () => {
  for (const p of ['Operations/SOPs/INDEX.md', 'Operations/Workflows/INDEX.md', 'Agents/agent-index.md', 'Operations/Guidelines/INDEX.md', 'Operations/Templates/INDEX.md']) {
    const b = findBlock(readFileSync(path.join(REPO, p)));
    assert.equal(b.state, 'ok', `${p}: ${b.why}`);
    assert.match(b.after, /\n## Local\n/, p);
    assert.equal(classify(realRules(), p), 'framework', p);
    assert.equal(isSafetyConfig(p, undefined, { policy: null }), false, `${p} must be inert markdown`);
  }
});

// Fix round 1, ruling 1: every byte of template text is inside the block (so template improvements keep reaching every
// instance); the start marker is the first line (after frontmatter, if any) and only the `## Local` section follows the end.
test('MB real template: in the five list files only the ## Local section is outside the block', { skip: !isTemplateRepo }, () => {
  for (const p of ['Operations/SOPs/INDEX.md', 'Operations/Workflows/INDEX.md', 'Agents/agent-index.md', 'Operations/Guidelines/INDEX.md', 'Operations/Templates/INDEX.md']) {
    const b = findBlock(readFileSync(path.join(REPO, p)));
    assert.equal(b.state, 'ok', `${p}: ${b.why}`);
    assert.match(b.before, /^(---\n[\s\S]*?\n---\n)?<!-- aios:template start -->\n$/, `${p}: nothing but frontmatter before the start marker`);
    assert.match(b.after, /^<!-- aios:template end -->\n\n## Local\n\n[^\n#][^\n]*\n$/, `${p}: only the ## Local heading and its one line after the end marker`);
    assert.match(b.inner, /^# /, `${p}: the title is inside the block`);
  }
});

// Fix round 1, ruling 2: one home for instance-only specialists, the agent index's `## Local` section.
test('MB real template: instance-only specialists have one home, the agent index ## Local section', { skip: !isTemplateRepo }, () => {
  const agents = readFileSync(path.join(REPO, 'AGENTS.md'), 'utf8');
  assert.match(agents, /Instance-only specialists are listed in the `## Local` section of \[\[Agents\/agent-index\]\]/);
  const idx = findBlock(readFileSync(path.join(REPO, 'Agents/agent-index.md')));
  assert.match(idx.after, /instance-only hires included/, 'the ## Local line says instance-only specialists go there');
  for (const p of ['AGENTS.md', 'Agents/agent-index.md', 'Instance/AGENTS.local.md', 'Instance/README.md', 'Operations/template-manifest.md', 'Operations/SOPs/SOP-001-how-to-add-a-new-specialist.md', 'Agents/Recruit/AGENTS.md', 'README.md']) {
    assert.doesNotMatch(readFileSync(path.join(REPO, p), 'utf8'), /Instance roster|roster additions/i, `${p} still names a second home`);
  }
  // Fix round 2, I-1: instances keep their own Instance/AGENTS.local.md (a seed), so the CHANGELOG tells the owner to move
  // an old "Instance roster" section by hand.
  const unreleased = readFileSync(path.join(REPO, 'CHANGELOG.md'), 'utf8').split(/^## /m).find(x => /^(Unreleased|0\.3\.0)\n/.test(x));
  assert.ok(unreleased.includes('If your `Instance/AGENTS.local.md` has an "Instance roster" section, move its rows to the `## Local` section at the end of `Agents/agent-index.md`, then delete that section. Updates never edit your `Instance/` files, so this is a one-time hand step.'), 'the Unreleased or 0.3.0 entry carries the one-time move');
});

// Fix round 2, m-2: the first-arrival recipe must be true on the jump itself, which the previous whole-file engine runs
// (verified on a scratch instance, see the fix-round-2 report).
test('MB real template: the README first-arrival recipe matches the whole-file jump', { skip: !isTemplateRepo }, () => {
  const readme = readFileSync(path.join(REPO, 'Operations/scripts/README.md'), 'utf8');
  const bullet = readme.split('\n').find(l => l.startsWith('  - First arrival:'));
  assert.ok(bullet.includes('`--accept-collisions` replaces the WHOLE file, your rows included'), bullet);
  assert.ok(bullet.includes('(1) copy your own rows out of the file'), bullet);
  assert.ok(bullet.includes('(3) paste your rows under `## Local` at the end of the file and commit'), bullet);
  assert.ok(!bullet.includes('replaces only the block and keeps your rows'), 'the old recipe does not hold on the jump');
});

test('MB the marker lines are pinned by value', () => {
  assert.equal(BLOCK_START, S);
  assert.equal(BLOCK_END, E);
});

test('MB only markdown can be a block file: an inert .txt with markers stays whole-file', () => {
  const p = 'Agents/list.txt';
  const { t, inst } = blockInstance(ROWS1, { [p]: idx(ROWS1) });
  put(inst, { [p]: `${read(inst, p)}${MINE}` });
  commitAll(inst, 'owner row in a txt');
  releaseTemplate(t, { [p]: idx(ROWS2) });
  const r = apply(inst, {});
  assert.equal(r.code, 3);
  assert.match(r.refused.join(), /Agents\/list\.txt \[local-edit\]/);
});

test('MB a block file the instance already has with no install record needs --adopt, and adopting keeps the owner rows', () => {
  const t = makeTemplate({ ...DOCS_ONLY, [IDX]: idx(ROWS2) });
  const mine = `${idx(ROWS1)}${MINE}`;
  const inst = makeInstance(t, { [IDX]: mine });
  const r = apply(inst, {});
  assert.equal(r.code, 3);
  assert.deepEqual(r.summary.unbaselined, [IDX]);
  assert.equal(read(inst, IDX), mine);
  // Fix round 2, m-3: --adopt only merges the template block into a block file, so the wording says merge, not replace.
  assert.ok(r.refused.includes('1 existing list file(s) with a template block have no install baseline (re-run with --adopt to merge the template block into them in the one update commit; every line outside the block is kept)'), JSON.stringify(r.refused));
  assert.ok(!r.refused.join().includes('replace them'), JSON.stringify(r.refused));
  const log = []; const orig = console.log; console.log = (...a) => log.push(a.join(' '));
  try { main(['check', '--instance', inst]); } finally { console.log = orig; }
  const text = log.join('\n');
  assert.ok(text.includes(`merges the template block into 1 existing list file(s) that have no install record (every line outside the block is kept):\n  merge-block ${IDX}`), text);
  assert.ok(!/replaces \d+ existing file/.test(text), text);
  const ok = adopted(inst);
  assert.equal(ok.code, 0, ok.refused.join());
  assert.equal(read(inst, IDX), `${idx(ROWS2)}${MINE}`);
});
