import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const dir = path.dirname(fileURLToPath(import.meta.url));
function put(root, name, data) {
  const file = path.join(root, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
}
function fixture(fn) {
  const root = mkdtempSync(path.join(tmpdir(), 'model-drift-'));
  const home = path.join(root, 'home');
  const bin = path.join(root, 'bin');
  mkdirSync(bin);
  const expected = {
    piDefault: { provider: 'openai-codex', model: 'expected-sol' },
    piShims: { coder: 'openai-codex/expected-sol' },
    claudeShims: { coder: 'sonnet' },
    claudeAliases: ['haiku', 'sonnet', 'opus'],
    contextWindowMinimum: 500000,
    contextModels: ['openai-codex/expected-sol', 'openai-codex/unused-sol'],
    discoveryIgnoreModels: [],
    bbEnvironment: 'env_fixture'
  };
  const settings = { defaultProvider: 'openai-codex', defaultModel: 'expected-sol' };
  const overrides = { 'expected-sol': { contextWindow: 500000 }, 'unused-sol': { contextWindow: 600000 } };
  const save = () => {
    put(root, 'Operations/config/model-expectations.json', expected);
    put(home, '.pi/agent/settings.json', settings);
    put(home, '.pi/agent/models.json', { providers: { 'openai-codex': { modelOverrides: overrides } } });
  };
  save();
  put(root, '.pi/agents/coder.md', '---\nmodel: openai-codex/expected-sol\n---\n# Coder\n');
  put(root, '.claude/agents/coder.md', '---\nmodel: sonnet\n---\n# Coder\n');
  const run = (script = 'model-drift-check.mjs') => spawnSync(process.execPath,
    [path.join(dir, script), root, home, '2026-01-20'], { encoding: 'utf8', env: { ...process.env, PATH: bin } });
  // Shell builtins avoid a second Node startup inside the production discovery timeout.
  // Capture real argv; the fixture still exercises the production child-process call.
  const quote = value => "'" + String(value).replaceAll("'", "'\\''") + "'";
  const bb = (response, { status = 0, captured, raw = false } = {}) => {
    const output = raw ? response : JSON.stringify(response);
    const capture = captured ? `printf '%s\\n' "$@" > ${quote(captured)}\n` : '';
    put(bin, 'bb', `#!/bin/sh\n${capture}printf '%s\\n' ${quote(output)}\nexit ${status}\n`);
    chmodSync(path.join(bin, 'bb'), 0o755);
  };
  try { fn({ root, home, bin, expected, settings, overrides, save, run, bb }); }
  finally { rmSync(root, { recursive: true, force: true }); }
}
function lines(result) {
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim().split('\n');
}
function warning(result, text) {
  assert.ok(lines(result).includes(text), `FAIL expected diagnostic: ${text}; received: ${result.stdout.trim()}`);
  assert.ok(!result.stdout.includes('Model config: no drift'));
}
test('clean config at minimum prints no drift', () => fixture(({ run }) => {
  assert.ok(lines(run()).includes('Model config: no drift'));
}));
test('expectations file controls policy and context minimum', () => fixture(({ root, expected, settings, overrides, save, run }) => {
  expected.piDefault.model = 'policy-sol';
  expected.piShims.coder = 'openai-codex/policy-sol';
  expected.claudeShims.coder = 'opus';
  expected.contextWindowMinimum = 750000;
  settings.defaultModel = 'policy-sol';
  for (const id of ['expected-sol', 'unused-sol', 'policy-sol']) overrides[id] = { contextWindow: 800000 };
  save();
  put(root, '.pi/agents/coder.md', '---\nmodel: openai-codex/policy-sol\n---\n');
  put(root, '.claude/agents/coder.md', '---\nmodel: opus\n---\n');
  assert.ok(lines(run()).includes('Model config: no drift'));
  overrides['policy-sol'].contextWindow = 700000; save();
  warning(run(), 'Model drift: context openai-codex/policy-sol expected at least 750000, found 700000');
}));
test('bb absent skips with one line', () => fixture(({ run }) => {
  assert.ok(lines(run()).includes('Model discovery: skipped (bb unavailable or errored)'));
}));
for (const [key, wrong] of [['defaultModel', 'wrong-sol'], ['defaultProvider', 'wrong-provider']]) {
  test(`pi default ${key} mismatch`, () => fixture(({ settings, save, run }) => {
    settings[key] = wrong; save();
    warning(run(), `Model drift: pi default expected openai-codex/expected-sol, found ${settings.defaultProvider}/${settings.defaultModel}`);
  }));
}
for (const host of ['pi', 'claude']) {
  test(`${host} shim wrong model`, () => fixture(({ root, run }) => {
    const want = host === 'pi' ? 'openai-codex/expected-sol' : 'sonnet';
    const wrong = host === 'pi' ? 'openai-codex/wrong-sol' : 'opus';
    put(root, `.${host}/agents/coder.md`, `---\nmodel: ${wrong}\n---\n`);
    warning(run(), `Model drift: ${host} shim coder expected ${want}, found ${wrong}`);
  }));
  test(`${host} shim missing model line ignores body model`, () => fixture(({ root, run }) => {
    put(root, `.${host}/agents/coder.md`, '---\nname: coder\n---\nmodel: sonnet\n');
    warning(run(), `Model drift: ${host} shim coder missing model line`);
  }));
  test(`${host} expected shim missing`, () => fixture(({ root, run }) => {
    rmSync(path.join(root, `.${host}/agents/coder.md`));
    warning(run(), `Model drift: ${host} expected shim coder missing`);
  }));
  test(`${host} unexpected shim`, () => fixture(({ root, run }) => {
    put(root, `.${host}/agents/new-role.md`, '---\nmodel: opus\n---\n');
    warning(run(), `Model drift: ${host} unexpected shim new-role`);
  }));
}
test('Claude pinned model rejected even when expectation matches', () => fixture(({ root, expected, save, run }) => {
  expected.claudeShims.coder = 'claude-sonnet-4-6'; save();
  put(root, '.claude/agents/coder.md', '---\nmodel: claude-sonnet-4-6\n---\n');
  warning(run(), 'Model drift: claude shim coder pinned or invalid model claude-sonnet-4-6; use an alias');
}));
for (const id of ['expected-sol', 'unused-sol']) {
  test(`context override missing ${id}`, () => fixture(({ overrides, save, run }) => {
    delete overrides[id]; save();
    warning(run(), `Model drift: context openai-codex/${id} missing contextWindow override (minimum 500000)`);
  }));
  test(`context override too small ${id}`, () => fixture(({ overrides, save, run }) => {
    overrides[id].contextWindow = 499999; save();
    warning(run(), `Model drift: context openai-codex/${id} expected at least 500000, found 499999`);
  }));
}
test('context covers drifted default', () => fixture(({ settings, save, run }) => {
  settings.defaultModel = 'new-default'; save();
  warning(run(), 'Model drift: context openai-codex/new-default missing contextWindow override (minimum 500000)');
}));
test('context covers unexpected shim model', () => fixture(({ root, run }) => {
  put(root, '.pi/agents/new-role.md', '---\nmodel: openai-codex/new-shim\n---\n');
  warning(run(), 'Model drift: context openai-codex/new-shim missing contextWindow override (minimum 500000)');
}));
test('context rejects nonnumeric override', () => fixture(({ overrides, save, run }) => {
  overrides['expected-sol'].contextWindow = '500000'; save();
  warning(run(), 'Model drift: context openai-codex/expected-sol expected at least 500000, found 500000');
}));
test('missing real config files remain informational', () => fixture(({ home, run }) => {
  rmSync(path.join(home, '.pi/agent/settings.json'));
  rmSync(path.join(home, '.pi/agent/models.json'));
  warning(run(), 'Model drift: pi default expected openai-codex/expected-sol, found missing/missing');
}));
test('malformed config is script failure', () => fixture(({ home, run }) => {
  put(home, '.pi/agent/settings.json', '{invalid');
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Model drift check failed:/);
}));
test('bb errors are informational', () => fixture(({ bb, run }) => {
  bb([], { status: 1 });
  assert.ok(lines(run()).includes('Model discovery: skipped (bb unavailable or errored)'));
}));
test('bb lists unmentioned pi models and captures command identifiers', () => fixture(({ root, bb, run }) => {
  const captured = path.join(root, 'bb-args.txt');
  bb([{ id: 'openai-codex/expected-sol' }, { id: 'openai-codex/unused-sol' }, { id: 'openai-codex/new-sol' }], { captured });
  assert.deepEqual(lines(run()), ['Model config: no drift', 'New model available (not adopted): openai-codex/new-sol']);
  const args = readFileSync(captured, 'utf8').trim().split('\n');
  assert.equal(args[4], 'env_fixture', `FAIL expected env_fixture; received ${args[4]}`);
  assert.deepEqual(args, ['provider', 'models', 'pi', '--environment', 'env_fixture', '--json']);
}));
test('bb discovery excludes non-openai-codex models but keeps a genuine new model', () => fixture(({ bb, run }) => {
  bb([{ id: 'ollama-local/new-sol' }, { id: 'other-openai-codex/new-sol' }, { id: 'openai-codex/new-sol' }]);
  assert.deepEqual(lines(run()), ['Model config: no drift', 'New model available (not adopted): openai-codex/new-sol'], 'FAIL non-openai-codex models must not print');
}));
test('bb discovery excludes configured ignore IDs but keeps a genuine new model', () => fixture(({ expected, save, bb, run }) => {
  expected.discoveryIgnoreModels = ['openai-codex/gpt-5.5', 'openai-codex/gpt-5.3-codex-spark', 'openai-codex/fixture-ignored']; save();
  bb([{ id: 'openai-codex/gpt-5.5' }, { id: 'openai-codex/gpt-5.3-codex-spark' }, { id: 'openai-codex/fixture-ignored' }, { id: 'openai-codex/new-sol' }]);
  assert.deepEqual(lines(run()), ['Model config: no drift', 'New model available (not adopted): openai-codex/new-sol'], 'FAIL configured ignored models must not print');
}));
// These inspect the shipped policy artifacts, not copies of live home configuration.
const vault = path.resolve(dir, '../..');
for (const role of ['coder', 'reviewer']) {
  test(`adopted ${role} shim and expectation use gpt-6.1-sol`, () => {
    const policy = JSON.parse(readFileSync(path.join(vault, 'Operations/config/model-expectations.json'), 'utf8'));
    assert.equal(policy.piShims[role], 'openai-codex/gpt-6.1-sol', `FAIL ${role} expectation expected openai-codex/gpt-6.1-sol; received ${policy.piShims[role]}`);
    const shim = readFileSync(path.join(vault, `.pi/agents/${role}.md`), 'utf8');
    const actual = shim.match(/^model: (.+)$/m)?.[1];
    assert.equal(actual, 'openai-codex/gpt-6.1-sol', `FAIL ${role} shim expected openai-codex/gpt-6.1-sol; received ${actual}`);
  });
}
test('adoption preserves pi default and web-builder and explicitly ignores old discovery models', () => {
  const policy = JSON.parse(readFileSync(path.join(vault, 'Operations/config/model-expectations.json'), 'utf8'));
  assert.deepEqual(policy.piDefault, { provider: 'openai-codex', model: 'gpt-6-sol' });
  assert.equal(policy.piShims['web-builder'], 'openai-codex/gpt-6-sol');
  assert.deepEqual(policy.discoveryIgnoreModels, ['openai-codex/gpt-5.5', 'openai-codex/gpt-5.3-codex-spark'], 'FAIL shipped policy must explicitly ignore both old models');
});
test('bb malformed JSON skips', () => fixture(({ bb, run }) => {
  bb('not JSON', { raw: true });
  assert.ok(lines(run()).includes('Model discovery: skipped (bb unavailable or errored)'));
}));
test('frontmatter quoted models accepted', () => fixture(({ root, run }) => {
  put(root, '.pi/agents/coder.md', '---\nmodel: "openai-codex/expected-sol"\n---\n');
  put(root, '.claude/agents/coder.md', "---\nmodel: 'sonnet'\n---\n");
  assert.ok(lines(run()).includes('Model config: no drift'));
}));
test('close hygiene includes drift output without changing other checks', () => fixture(({ root, home, bin, run }) => {
  const git = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim();
  put(bin, 'git', `#!/bin/sh\nexec '${git}' "$@"\n`); chmodSync(path.join(bin, 'git'), 0o755);
  spawnSync(git, ['init', '-q', root]);
  put(root, 'Wiki/Meetings/_to-file.md', '## 2026-01-01\n- [ ] old item\n');
  put(root, 'Operations/learning/scans/2026-01-20-review-queue.md', '## REOPENED\n');
  put(home, `.claude/projects/${path.resolve(root).replaceAll('/', '-')}/memory/MEMORY.md`, 'ok');
  const result = run('close-hygiene-check.mjs');
  assert.ok(lines(result).includes('Model config: no drift'), 'FAIL close hygiene missing model drift output');
  assert.match(result.stdout, /Meeting item older than 14 days/);
  assert.match(result.stdout, /MEMORY.md: 2 bytes/);
  assert.match(result.stdout, /Reopened lessons/);
}));
