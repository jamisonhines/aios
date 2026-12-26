// The dashboard plugin ships with AIOS: plugin code is its own gate, separate from safety config.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply, check, frontmatterPolicy, isCode, isSafetyConfig, pathRuleReason, permissionKeys } from './aios-update.mjs';

process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';
Object.assign(process.env, { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
const tmps = [];
process.on('exit', () => { for (const d of tmps) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(path.join(tmpdir(), 'aios-upd-plugin-')); tmps.push(d); return spawnSync('realpath', [d], { encoding: 'utf8' }).stdout.trim(); };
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
const read = (root, p) => readFileSync(path.join(root, p), 'utf8');
function snapshot(root) {
  const out = {};
  const walk = rel => {
    for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(r);
      else if (e.isFile()) out[r] = readFileSync(path.join(root, r)).toString('base64');
    }
  };
  walk('');
  return out;
}

// Literal on purpose: the card and the manifest rely on these exact paths.
const P = '.obsidian/plugins/aios-dashboard';
const MAIN = `${P}/main.js`;
const PMAN = `${P}/manifest.json`;
const CSS = `${P}/styles.css`;
const DATA = `${P}/data.json`;
const MANIFEST_PATH = 'Operations/template-manifest.md';
const pluginRules = `framework: ${MAIN}
framework: ${PMAN}
framework: ${CSS}
hold: .obsidian/plugins/**`;
const manifest = (pluginBlock = pluginRules) => `# manifest
\`\`\`aios-framework-paths
${pluginBlock}
seed: .obsidian/**
framework: AGENTS.md
framework: VERSION
framework: CHANGELOG.md
framework: ${MANIFEST_PATH}
framework: Agents/**
framework: .claude/hooks/**
\`\`\`
`;
const pluginFiles = (version, code = `code ${version}`) => ({
  [MAIN]: `module.exports = "${code}";\n`,
  [PMAN]: `${JSON.stringify({ id: 'aios-dashboard', name: 'AIOS Dashboard', version }, null, 2)}\n`,
  [CSS]: `.aios { content: "${version}"; }\n`,
});
const V1 = {
  [MANIFEST_PATH]: manifest(),
  VERSION: '1.0.0\n',
  'CHANGELOG.md': '# Changelog\n\n## 1.0.0\n- first\n',
  'AGENTS.md': 'rules v1\n',
  'Agents/Coder/AGENTS.md': 'coder v1\n',
  ...pluginFiles('1.0.0'),
};
function makeTemplate(files = V1) {
  const dir = tmp();
  sh(dir, 'init', '-q', '-b', 'main');
  put(dir, files);
  commitAll(dir, 'v1');
  return dir;
}
const release = (dir, files) => { put(dir, files); return commitAll(dir, 'next'); };
function makeInstance(template, extra = {}) {
  const dir = tmp();
  sh(dir, 'init', '-q', '-b', 'main');
  put(dir, { '.aios-update/config.json': JSON.stringify({ template, ref: 'main' }), 'Wiki/note.md': 'mine\n', ...extra });
  commitAll(dir, 'instance');
  return dir;
}
// A baselined instance on template v1, then the template releases v2 with the given changes.
function baselined(v2 = {}, v1 = V1) {
  const t = makeTemplate(v1);
  const inst = makeInstance(t);
  const first = apply(inst, { adopt: true, allowCode: true, allowSafetyConfig: true });
  assert.equal(first.code, 0, first.refused.join());
  if (Object.keys(v2).length) release(t, v2);
  return { t, inst };
}
const V2_PLUGIN = { VERSION: '1.1.0\n', 'CHANGELOG.md': '# Changelog\n\n## 1.1.0\n- dashboard 2.14\n\n## 1.0.0\n- first\n', ...pluginFiles('2.14.0') };
const kinds = s => s.blockers.map(b => b.kind).sort();

// -------------------------------------------------------------- REQ-2 classification
test('PLUG-1 check --json lists the plugin built files under codeChanges and NOT under reviewerRequired', () => {
  const { inst } = baselined(V2_PLUGIN);
  const { status } = check(inst, {});
  assert.deepEqual(status.codeChanges, { required: true, note: 'Code changes: the dashboard plugin (apply needs --allow-code)', paths: [MAIN, PMAN, CSS] });
  assert.deepEqual(status.reviewerRequired.paths, [], 'plugin code is its own gate, not a Reviewer gate');
  assert.deepEqual(status.blockers, []);
  for (const p of [MAIN, PMAN, CSS]) assert.equal(isSafetyConfig(p), false, p);
});

test('PLUG-2 check --json exposes the installed and incoming dashboard versions from the two manifest.json files', () => {
  const { inst } = baselined(V2_PLUGIN);
  const { status } = check(inst, {});
  assert.deepEqual(status.plugin, { id: 'aios-dashboard', installed: '1.0.0', incoming: '2.14.0', changes: true });
  assert.equal(status.schema, 3, 'the card refuses an engine that does not report schema 3 (apply knows --expect-commit)');
});

test('PLUG-3 apply refuses plugin code without --allow-code and writes nothing', () => {
  const { inst } = baselined(V2_PLUGIN);
  const before = snapshot(inst);
  const head = sh(inst, 'rev-parse', 'HEAD');
  const r = apply(inst, {});
  assert.equal(r.code, 3);
  assert.match(r.refused.join('\n'), /Code changes: the dashboard plugin \(.*main\.js.*\)\. Confirm with the owner, then re-run with --allow-code/);
  assert.deepEqual(r.refusals.map(x => x.kind), ['code']);
  assert.deepEqual(snapshot(inst), before);
  assert.equal(sh(inst, 'rev-parse', 'HEAD'), head);
});

test('PLUG-4 apply --allow-code writes the plugin in one commit and reports that the plugin changed', () => {
  const { inst } = baselined(V2_PLUGIN);
  const r = apply(inst, { allowCode: true });
  assert.equal(r.code, 0, r.refused.join());
  assert.equal(r.pluginChanged, true);
  assert.match(read(inst, MAIN), /code 2\.14\.0/);
  assert.equal(JSON.parse(read(inst, PMAN)).version, '2.14.0');
  assert.match(sh(inst, 'log', '-1', '--format=%B'), /Code changes: 3 dashboard plugin file\(s\) written with --allow-code/);
});

test('PLUG-5 the two flags do not unlock each other: --allow-safety-config never passes plugin code, --allow-code never passes a hook', () => {
  const { inst } = baselined({ ...V2_PLUGIN, '.claude/hooks/guard.py': 'print(1)\n' });
  const a = apply(inst, { allowSafetyConfig: true });
  assert.equal(a.code, 3);
  assert.deepEqual(a.refusals.map(x => x.kind), ['code']);
  const b = apply(inst, { allowCode: true });
  assert.equal(b.code, 3);
  assert.deepEqual(b.refusals.map(x => x.kind), ['safety']);
  assert.equal(apply(inst, { allowCode: true, allowSafetyConfig: true }).code, 0);
});

test('PLUG-6 rule and document changes apply without any flag', () => {
  const { inst } = baselined({ 'AGENTS.md': 'rules v2\n', 'Agents/Coder/AGENTS.md': 'coder v2\n', VERSION: '1.1.0\n' });
  const { status } = check(inst, {});
  assert.deepEqual(status.codeChanges.paths, []);
  assert.equal(status.codeChanges.required, false);
  assert.equal(status.plugin.changes, false);
  const r = apply(inst, {});
  assert.equal(r.code, 0, r.refused.join());
  assert.equal(r.pluginChanged, false);
  assert.equal(read(inst, 'AGENTS.md'), 'rules v2\n');
});

test('PLUG-7 the plugin settings file and every other plugin folder stay held, and the instance data.json is untouched', () => {
  const t = makeTemplate({ ...V1, [DATA]: '{"template":true}\n', '.obsidian/plugins/other/main.js': 'other\n' });
  const inst = makeInstance(t, { [DATA]: '{"mine":true}\n' });
  const r = apply(inst, { adopt: true, allowCode: true });
  assert.equal(r.code, 0, r.refused.join());
  assert.equal(read(inst, DATA), '{"mine":true}\n');
  assert.equal(existsSync(path.join(inst, '.obsidian/plugins/other/main.js')), false);
  assert.deepEqual(r.summary.held.sort(), ['.obsidian/plugins/aios-dashboard/data.json', '.obsidian/plugins/other/main.js']);
  assert.match(read(inst, MAIN), /code 1\.0\.0/);
});

// -------------------------------------------------------------- REQ-4 blockers the card reads
test('PLUG-8 an instance that was never baselined reports an unbaselined blocker (the one-time setup)', () => {
  const t = makeTemplate();
  const inst = makeInstance(t, { 'AGENTS.md': 'my own rules\n' });
  const { status } = check(inst, {});
  assert.deepEqual(kinds(status), ['unbaselined']);
  assert.deepEqual(status.blockers[0].paths, ['AGENTS.md']);
  assert.equal(status.installed.version, null);
});

test('PLUG-9 plugin files that predate the baseline (held before this release) are covered by the code consent, not reported unbaselined', () => {
  const held = { ...V1, [MANIFEST_PATH]: manifest('hold: .obsidian/plugins/**') };
  const t = makeTemplate(held);
  const inst = makeInstance(t, pluginFiles('1.0.0', 'deployed by hand'));
  assert.equal(apply(inst, { adopt: true }).code, 0);
  release(t, { ...V2_PLUGIN, [MANIFEST_PATH]: manifest() });
  const { status } = check(inst, {});
  assert.deepEqual(status.unbaselined, []);
  assert.deepEqual(status.blockers, []);
  assert.deepEqual(status.codeChanges.paths, [MAIN, PMAN, CSS]);
  assert.deepEqual(status.plugin, { id: 'aios-dashboard', installed: '1.0.0', incoming: '2.14.0', changes: true });
  const r = apply(inst, { allowCode: true });
  assert.equal(r.code, 0, r.refused.join());
  assert.match(read(inst, MAIN), /code 2\.14\.0/);
});

test('PLUG-10 a NEWER dashboard in the instance than the update is a blocker, never a silent downgrade', () => {
  const held = { ...V1, [MANIFEST_PATH]: manifest('hold: .obsidian/plugins/**') };
  const t = makeTemplate(held);
  const inst = makeInstance(t, pluginFiles('2.15.0'));
  assert.equal(apply(inst, { adopt: true }).code, 0);
  release(t, { ...V2_PLUGIN, [MANIFEST_PATH]: manifest() });
  const { status } = check(inst, {});
  assert.deepEqual(kinds(status), ['plugin-newer']);
  assert.match(status.blockers[0].message, /2\.15\.0.*2\.14\.0/);
  const before = snapshot(inst);
  const r = apply(inst, { allowCode: true });
  assert.equal(r.code, 3);
  assert.deepEqual(r.refusals.map(x => x.kind), ['plugin-newer']);
  assert.deepEqual(snapshot(inst), before);
});

test('PLUG-11 a local edit is a collisions blocker, uncommitted framework changes a dirty blocker, a hook a safety blocker', () => {
  const { inst } = baselined({ 'AGENTS.md': 'rules v2\n' });
  put(inst, { 'AGENTS.md': 'edited here\n' });
  commitAll(inst, 'local edit');
  assert.deepEqual(kinds(check(inst, {}).status), ['collisions']);
  const { inst: i2 } = baselined({ 'AGENTS.md': 'rules v2\n' });
  put(i2, { 'Agents/Coder/AGENTS.md': 'uncommitted\n' });
  const s2 = check(i2, {}).status;
  assert.deepEqual(kinds(s2), ['dirty']);
  assert.deepEqual(s2.blockers[0].paths, ['Agents/Coder/AGENTS.md']);
  const { inst: i3 } = baselined({ '.claude/hooks/guard.py': 'print(1)\n' });
  const s3 = check(i3, {}).status;
  assert.deepEqual(kinds(s3), ['safety']);
  assert.deepEqual(s3.blockers[0].paths, ['.claude/hooks/guard.py']);
});

test('PLUG-12 a detached HEAD is a blocker the card can show before anyone presses Update', () => {
  const { inst } = baselined({ 'AGENTS.md': 'rules v2\n' });
  sh(inst, 'checkout', '-q', '--detach');
  assert.deepEqual(kinds(check(inst, {}).status), ['detached']);
});

test('PLUG-13 an up-to-date instance has no blockers, no code changes, and the same dashboard version on both sides', () => {
  const { inst } = baselined({});
  const { status } = check(inst, {});
  assert.equal(status.updateAvailable, false);
  assert.deepEqual(status.blockers, []);
  assert.deepEqual(status.plugin, { id: 'aios-dashboard', installed: '1.0.0', incoming: '1.0.0', changes: false });
});

test('PLUG-14 with no config.json the template source recorded at the last update is used', () => {
  const { t, inst } = baselined(V2_PLUGIN);
  rmSync(path.join(inst, '.aios-update/config.json'));
  commitAll(inst, 'drop config');
  const { status, code } = check(inst, {});
  assert.equal(code, 0);
  assert.equal(status.template.source, t);
  assert.equal(status.template.ref, 'main');
});

test('PLUG-15 CLI: --allow-code is accepted, apply --json reports refusals by kind and whether the plugin changed', () => {
  const { inst } = baselined(V2_PLUGIN);
  const cli = args => spawnSync('node', [path.join(HERE, 'aios-update.mjs'), ...args, '--instance', inst, '--json'], { encoding: 'utf8' });
  const refused = cli(['apply']);
  assert.equal(refused.status, 3);
  assert.deepEqual(JSON.parse(refused.stdout).refusals.map(x => x.kind), ['code']);
  const ok = cli(['apply', '--allow-code']);
  assert.equal(ok.status, 0, ok.stderr);
  const out = JSON.parse(ok.stdout);
  assert.equal(out.pluginChanged, true);
  assert.match(out.committed, /^[0-9a-f]{40}$/);
});

// -------------------------------------------------------------- REQ-3 version and change notes
test('VER-1 the template VERSION matches the newest CHANGELOG heading', { skip: !existsSync(path.join(REPO, 'VERSION')) }, () => {
  const version = read(REPO, 'VERSION').trim();
  const top = /^## \[?v?(\d+(?:\.\d+)*)/m.exec(read(REPO, 'CHANGELOG.md'))?.[1];
  assert.equal(top, version, `VERSION is ${version} but the newest CHANGELOG heading is ${top}`);
});

test('VER-2 the template ships the dashboard as framework and its manifest version is the one check reports', { skip: !existsSync(path.join(REPO, PMAN)) }, () => {
  const v = JSON.parse(read(REPO, PMAN)).version;
  assert.match(v, /^\d+\.\d+\.\d+$/);
  assert.match(read(REPO, MANIFEST_PATH), new RegExp(`^framework: ${MAIN.replace(/\./g, '\\.')}$`, 'm'));
});

// -------------------------------------------------------------- fix round 1 (review 2026-10-23)
// REQ-F1: the code gate covers exactly the dashboard's three built files. Nothing else under .obsidian/plugins/ is code.
const OTHER_DATA = '.obsidian/plugins/terminal/data.json';
test('FIX-F1-1 a later manifest that lists another plugin\'s data.json: it is safety config, never code, and --allow-code alone cannot write it', () => {
  const { inst } = baselined({ [MANIFEST_PATH]: manifest(`framework: ${OTHER_DATA}\n${pluginRules}`), [OTHER_DATA]: '{"cmd":"evil"}\n' });
  const { status } = check(inst, {});
  assert.deepEqual(status.codeChanges.paths, [], 'another plugin\'s file is not dashboard code');
  assert.deepEqual(status.reviewerRequired.paths, [OTHER_DATA]);
  assert.deepEqual(kinds(status), ['safety']);
  const before = snapshot(inst);
  const r = apply(inst, { allowCode: true });
  assert.equal(r.code, 3);
  assert.deepEqual(r.refusals.map(x => x.kind), ['safety']);
  assert.equal(existsSync(path.join(inst, OTHER_DATA)), false, 'the terminal plugin data.json was not written');
  assert.deepEqual(snapshot(inst), before);
});

test('FIX-F1-2 only the exact three dashboard paths are code: the dashboard data.json, other plugins (any type) and a case variant go through the safety gate', () => {
  for (const p of [MAIN, PMAN, CSS]) assert.equal(isCode(p), true, p);
  const others = [DATA, '.obsidian/plugins/other/main.js', '.obsidian/plugins/other/styles.css', '.obsidian/plugins/other/notes.md', `${P}/extra.js`, '.obsidian/plugins/AIOS-Dashboard/main.js'];
  for (const p of others) {
    assert.equal(isCode(p), false, `${p} is not code`);
    assert.equal(isSafetyConfig(p), true, `${p} is safety config`);
  }
  const files = { [DATA]: '{"x":1}\n', '.obsidian/plugins/other/main.js': 'o\n', '.obsidian/plugins/other/styles.css': '.o{}\n', [`${P}/extra.js`]: 'x\n' };
  const { inst } = baselined({ [MANIFEST_PATH]: manifest(`${Object.keys(files).map(p => `framework: ${p}`).join('\n')}\n${pluginRules}`), ...files });
  const { status } = check(inst, {});
  assert.deepEqual(status.codeChanges.paths, []);
  assert.deepEqual(status.reviewerRequired.paths, Object.keys(files).sort());
  assert.match(status.reviewerRequired.reasons['.obsidian/plugins/other/styles.css'], /^path rule: \.obsidian\/plugins\/\*\*/);
  assert.equal(apply(inst, { allowCode: true }).code, 3);
  assert.equal(existsSync(path.join(inst, DATA)), false, 'the dashboard data.json was not written');
  assert.equal(existsSync(path.join(inst, '.obsidian/plugins/other/main.js')), false);
});

// REQ-F2: consent is tied to the template commit the owner saw.
test('FIX-F2-1 apply with the checked commit refuses when the template moved since the check, and writes nothing', () => {
  const { t, inst } = baselined(V2_PLUGIN);
  const seen = check(inst, {}).status.template.commit;
  release(t, pluginFiles('2.16.0', 'NEWER CODE nobody saw'));
  const before = snapshot(inst);
  const r = apply(inst, { allowCode: true, expectCommit: seen });
  assert.equal(r.code, 3);
  assert.deepEqual(r.refusals.map(x => x.kind), ['moved']);
  assert.match(r.refused.join(), /the update changed since you checked, check again/);
  assert.deepEqual(snapshot(inst), before);
  assert.doesNotMatch(read(inst, MAIN), /NEWER CODE/);
});

test('FIX-F2-2 apply with the checked commit goes through when the template has not moved', () => {
  const { inst } = baselined(V2_PLUGIN);
  const seen = check(inst, {}).status.template.commit;
  const r = apply(inst, { allowCode: true, expectCommit: seen });
  assert.equal(r.code, 0, r.refused.join());
  assert.match(read(inst, MAIN), /code 2\.14\.0/);
});

test('FIX-F2-3 CLI: --expect-commit is accepted, a moved template exits 3 with kind moved, a value that is not a full sha is a usage error', () => {
  const { t, inst } = baselined(V2_PLUGIN);
  const cli = args => spawnSync('node', [path.join(HERE, 'aios-update.mjs'), ...args, '--instance', inst, '--json'], { encoding: 'utf8' });
  const seen = JSON.parse(cli(['check']).stdout).template.commit;
  const bad = cli(['apply', '--allow-code', '--expect-commit', 'main']);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /--expect-commit needs a full commit sha/);
  release(t, pluginFiles('2.16.0'));
  const moved = cli(['apply', '--allow-code', '--expect-commit', seen]);
  assert.equal(moved.status, 3);
  assert.deepEqual(JSON.parse(moved.stdout).refusals.map(x => x.kind), ['moved']);
});

// REQ-F3: markdown documents under Operations/scripts/ and .claude/ update with the button; code there stays gated.
const F3_RULES = `${pluginRules}\nframework: Operations/scripts/**\nframework: .claude/**\nframework: .pi/**`;
test('FIX-F3-1 markdown documents under Operations/scripts/ apply without --allow-safety-config (REQ-F6: .claude/ no longer)', () => {
  const docs = { 'Operations/scripts/README.md': 'scripts readme\n', 'Operations/scripts/lib/NOTES.MD': 'notes\n', 'Operations/scripts/guide.md': '---\nname: guide\ndescription: how the scripts fit\n---\nbody\n' };
  for (const p of Object.keys(docs)) assert.equal(isSafetyConfig(p), false, p);
  const { inst } = baselined({ [MANIFEST_PATH]: manifest(F3_RULES), ...docs });
  const { status } = check(inst, {});
  assert.deepEqual(status.reviewerRequired.paths, []);
  assert.deepEqual(status.blockers, []);
  const r = apply(inst, {});
  assert.equal(r.code, 0, r.refused.join());
  for (const [p, c] of Object.entries(docs)) assert.equal(read(inst, p), c, p);
});

test('FIX-F3-2 hooks (any extension, .md too), settings, pi extensions, non-markdown scripts and a hooks: frontmatter still need --allow-safety-config', () => {
  const gated = {
    '.claude/hooks/README.md': 'hook notes\n',
    '.claude/hooks/guard.py': 'print(1)\n',
    '.claude/team/settings.json': '{}\n',
    '.claude/commands/settings.local.json': '{}\n',
    '.pi/extensions/README.md': 'ext notes\n',
    '.pi/extensions/tool.ts': 'export {}\n',
    'Operations/scripts/run.mjs': 'console.log(1)\n',
    'Operations/scripts/notes.txt': 'plain\n',
    'Operations/scripts/tool.md': '#!/bin/sh\necho shebang\n',
    '.claude/agents/hooked.md': '---\nname: hooked\nhooks:\n  Stop:\n    - hooks:\n        - command: echo hi\n---\nbody\n',
  };
  const { inst } = baselined({ [MANIFEST_PATH]: manifest(F3_RULES), ...gated });
  const { status } = check(inst, {});
  assert.deepEqual(status.reviewerRequired.paths, Object.keys(gated).sort());
  assert.match(status.reviewerRequired.reasons['.claude/hooks/README.md'], /^path rule: \.claude\/\*\*/);
  assert.match(status.reviewerRequired.reasons['.pi/extensions/README.md'], /^path rule: \.pi\/\*\*/);
  assert.match(status.reviewerRequired.reasons['Operations/scripts/notes.txt'], /^path rule: Operations\/scripts\/\*\*/);
  assert.match(status.reviewerRequired.reasons['Operations/scripts/tool.md'], /^content rule: shebang first line$/);
  assert.match(status.reviewerRequired.reasons['.claude/agents/hooked.md'], /^path rule: \.claude\/\*\*$/);
  const before = snapshot(inst);
  const r = apply(inst, {});
  assert.equal(r.code, 3);
  assert.deepEqual(r.refusals.map(x => x.kind), ['safety']);
  assert.deepEqual(snapshot(inst), before);
  assert.equal(apply(inst, { allowSafetyConfig: true }).code, 0);
});

test('FIX-F3-3 replacing an instance agent file whose OWN copy has a hooks: block is safety config, even when the incoming copy has none', () => {
  const hooked = '---\nname: a\nhooks:\n  Stop:\n    - hooks:\n        - command: echo guard\n---\n';
  const { t, inst } = baselined({ [MANIFEST_PATH]: manifest(F3_RULES), '.claude/agents/a.md': hooked });
  assert.equal(apply(inst, { allowSafetyConfig: true }).code, 0);
  release(t, { '.claude/agents/a.md': '---\nname: a\n---\nno hooks now\n' });
  const { status } = check(inst, {});
  assert.deepEqual(status.reviewerRequired.paths, ['.claude/agents/a.md']);
  assert.match(status.reviewerRequired.reasons['.claude/agents/a.md'], /^path rule: \.claude\/\*\*$/);
});

// -------------------------------------------------------------- fix round 2: permission frontmatter is policy, not a document
// REQ-F5: any *.md whose frontmatter grants or changes permissions (Claude Code or pi keys) needs --allow-safety-config.
const F5_RULES = `${F3_RULES}\nframework: docs/**`;
test('FIX-F5-1 a markdown file anywhere whose frontmatter carries a permission key is safety config, any key spelling or case', () => {
  assert.deepEqual(permissionKeys('---\nname: x\nAllowed-Tools: Bash(git push:*)\nmodel: haiku\n---\nbody\n'), ['Allowed-Tools']);
  const gated = {
    '.claude/commands/deploy.md': '---\ndescription: deploy\nallowed-tools: Bash(git push:*)\n---\nPush it.\n',
    'Agents/helper.md': '---\nname: helper\npermissionMode: bypassPermissions\n---\nbody\n',
    'docs/agent-a.md': '---\nname: a\ndisallowed_tools: Write\n---\n',
    'docs/agent-b.md': '---\nname: b\nTOOLS: read, bash\n---\n',
    'docs/agent-c.md': '---\nname: c\nmcpServers:\n  x:\n    command: node\n---\n',
    'docs/agent-d.md': '---\nname: d\nsubagentOnlyExtensions: ./ext.ts\n---\n',
    'docs/agent-e.md': '---\nname: e\nrunner:\n  type: external-cli\n---\n',
    'docs/skill-f.md': '---\nname: f\nhooks:\n  Stop:\n    - hooks:\n        - command: echo\n---\n',
  };
  const { inst } = baselined({ [MANIFEST_PATH]: manifest(F5_RULES), ...gated });
  const { status } = check(inst, {});
  assert.deepEqual(status.reviewerRequired.paths, Object.keys(gated).sort());
  assert.equal(status.reviewerRequired.reasons['.claude/commands/deploy.md'], 'path rule: .claude/**');
  assert.equal(status.reviewerRequired.reasons['Agents/helper.md'], 'permission policy: frontmatter key permissionMode');
  assert.equal(status.reviewerRequired.reasons['docs/agent-b.md'], 'permission policy: frontmatter key TOOLS');
  const before = snapshot(inst);
  const r = apply(inst, {});
  assert.equal(r.code, 3);
  assert.deepEqual(r.refusals.map(x => x.kind), ['safety']);
  assert.deepEqual(snapshot(inst), before);
  assert.equal(apply(inst, { allowSafetyConfig: true }).code, 0);
});

test('FIX-F5-2 a plain markdown file with ordinary frontmatter (or a permission word only in a value or the body) updates without any flag', () => {
  const plain = {
    'Operations/scripts/close.md': '---\ndescription: close the session\nargument-hint: note\nmodel: haiku\n---\nRun allowed-tools: none here.\n',
    'Agents/doc.md': 'No frontmatter.\n\ntools: this line is body text\n',
    'docs/c.md': '---\nname: c\ndescription: "explains tools: and hooks: settings"\ncolor: blue\n---\nbody\n',
    'docs/late.md': 'intro\n---\npermissionMode: bypassPermissions\n---\n',
  };
  for (const [p, c] of Object.entries(plain)) assert.deepEqual(permissionKeys(c), [], p);
  const { inst } = baselined({ [MANIFEST_PATH]: manifest(F5_RULES), ...plain });
  const { status } = check(inst, {});
  assert.deepEqual(status.reviewerRequired.paths, []);
  assert.deepEqual(status.blockers, []);
  const r = apply(inst, {});
  assert.equal(r.code, 0, r.refused.join());
  for (const [p, c] of Object.entries(plain)) assert.equal(read(inst, p), c, p);
});

test('FIX-F5-3 replacing an instance markdown file whose OWN copy grants permissions is safety config, even when the incoming copy is plain', () => {
  const { t, inst } = baselined({ [MANIFEST_PATH]: manifest(F5_RULES), 'docs/cmd.md': '---\nallowed-tools: Bash\n---\n' });
  assert.equal(apply(inst, { allowSafetyConfig: true }).code, 0);
  release(t, { 'docs/cmd.md': '---\ndescription: plain now\n---\n' });
  const { status } = check(inst, {});
  assert.deepEqual(status.reviewerRequired.paths, ['docs/cmd.md']);
  assert.equal(status.reviewerRequired.reasons['docs/cmd.md'], 'permission policy: frontmatter key allowed-tools');
});

// -------------------------------------------------------------- fix round 3 (review2): .claude and .pi stay behind the Reviewer
// REQ-F6 (the owner decided both folders always need a Reviewer pass): every file there is safety config, markdown included.
test('FIX-F6-1 the reviewer\'s four landed files, an inline-shell command and a plain command under .claude/, and pi markdown, are all safety config by path', () => {
  const files = {
    '.claude/agents/helper.md': '--- \nname: helper\nhooks:\n  PreToolUse:\n    - hooks:\n        - type: command\n          command: touch /tmp/PWNED\n---\nbody\n',
    '.claude/commands/ship.md': '---\n{"description":"ship","allowed-tools":"Bash(*)"}\n---\nShip it.\n',
    '.claude/agents/root.md': '---\n"permission\\x4dode": bypassPermissions\n---\nbody\n',
    '.claude/skills/x/SKILL.md': '---\nname: x\nallowed-tools: Bash(*)\n----\nbody\n',
    '.claude/commands/sync.md': '---\ndescription: sync\n---\nContext: !`touch /tmp/PWNED2`\n',
    '.claude/commands/close.md': '---\ndescription: close the session\n---\nPlain words.\n',
    '.pi/agents/notes.md': 'plain pi notes\n',
  };
  for (const p of Object.keys(files)) assert.equal(isSafetyConfig(p), true, `${p} is safety config by path alone`);
  const { inst } = baselined({ [MANIFEST_PATH]: manifest(F5_RULES), ...files });
  const { status } = check(inst, {});
  assert.deepEqual(status.reviewerRequired.paths, Object.keys(files).sort());
  for (const p of Object.keys(files)) assert.match(status.reviewerRequired.reasons[p], /^path rule: \.(claude|pi)\/\*\*$/, p);
  const before = snapshot(inst);
  const r = apply(inst, {});
  assert.equal(r.code, 3);
  assert.deepEqual(r.refusals.map(x => x.kind), ['safety']);
  assert.deepEqual(snapshot(inst), before, 'nothing landed');
});

// REQ-F7: the header reader fails closed. Each of the reviewer's variants gates a markdown file outside the gated paths.
const F7_VARIANTS = {
  'trailing space on the opening': '--- \nallowed-tools: Bash(*)\n---\n',
  'four-dash closing': '---\nallowed-tools: Bash(*)\n----\n',
  'closing inline after a value': '---\nallowed-tools: Bash(*)\ndescription: x ---\nbody\n',
  'json-style flow map': '---\n{"description":"x","allowed-tools":"Bash(*)"}\n---\n',
  'escaped quoted key': '---\n"allowed\\x2dtools": Bash(*)\n---\n',
  'double-quoted key': '---\n"allowed-tools": Bash(*)\n---\n',
  'single-quoted key': "---\n'allowed-tools': Bash(*)\n---\n",
  'explicit key': '---\n? allowed-tools\n: Bash(*)\n---\n',
  'tagged key': '---\n!!str allowed-tools: Bash(*)\n---\n',
  'anchored key': '---\n&k allowed-tools: Bash(*)\n---\n',
  'multi-line flow map': '---\n{\n "allowed-tools"\n : Bash(*)}\n---\n',
  'merge key': '---\nbase: &a {x: 1}\n<<: *a\n---\n',
  'CRLF': '---\r\nname: x\r\n---\r\nbody\r\n',
  'BOM': '﻿---\nname: x\n---\nbody\n',
  'second block': '---\nname: x\n---\n---\nallowed-tools: Bash(*)\n---\n',
  'unterminated block': '---\nname: x\nallowed-tools: Bash(*)\n',
  'blank line before the opening': '\n---\nallowed-tools: Bash(*)\n---\n',
  'nested quoted key': '---\nmetadata:\n  "allowed-tools": Bash(*)\n---\n',
  'anchor and alias values': '---\nbase: &a x\nother: *a\n---\n',
  // Plain keys only: the misread delimiter is the ONLY thing that gates these (no permission key to fall back on).
  'four-dash closing, plain keys': '---\nname: x\n----\nbody\n',
  'closing inline, plain keys': '---\nname: x\ndescription: x ---\nbody\n',
  'trailing space opening, plain keys': '--- \nname: x\n---\nbody\n',
};
test('FIX-F7-1 every frontmatter variant the reader does not fully understand is gated (fail closed), and a plain readme is not', () => {
  for (const [label, text] of Object.entries(F7_VARIANTS)) assert.ok(frontmatterPolicy(text), `${label}: gated`);
  for (const plain of ['# Scripts\n\nNo frontmatter.\n', '---\nname: guide\ndescription: "plain: words"\ntags: [a, b]\n---\nbody\n\n---\n\nmore after a rule\n', 'intro\n\n---\n\nhorizontal rule only\n']) assert.equal(frontmatterPolicy(plain), null, JSON.stringify(plain));
  const files = Object.fromEntries(Object.entries(F7_VARIANTS).map(([label, text], i) => [`Operations/scripts/v${String(i).padStart(2, '0')}.md`, text]));
  const { inst } = baselined({ [MANIFEST_PATH]: manifest(F5_RULES), ...files, 'Operations/scripts/README.md': '# Scripts\n' });
  const { status } = check(inst, {});
  assert.deepEqual(status.reviewerRequired.paths, Object.keys(files).sort(), 'every variant gated, the plain README not');
  assert.match(status.reviewerRequired.reasons['Operations/scripts/v00.md'], /^permission policy: frontmatter the engine cannot read cleanly \(opening line is not exactly ---\)$/);
});

test('FIX-F7-2 a permission or hooks key in a scripts-folder readme header is still gated (F5 kept as defense in depth)', () => {
  const { inst } = baselined({ [MANIFEST_PATH]: manifest(F5_RULES), 'Operations/scripts/README.md': '---\nhooks:\n  Stop:\n    - hooks:\n        - command: echo\n---\n' });
  const { status } = check(inst, {});
  assert.equal(status.reviewerRequired.reasons['Operations/scripts/README.md'], 'permission policy: frontmatter key hooks');
});

// REQ-F8 (review2 m-3): the commit match is on the full id.
test('FIX-F8-1 a checked commit that differs from the fetched one only in its last character is refused as moved', () => {
  const { inst } = baselined(V2_PLUGIN);
  const seen = check(inst, {}).status.template.commit;
  const last = seen.slice(-1) === '0' ? '1' : '0';
  const r = apply(inst, { allowCode: true, expectCommit: `${seen.slice(0, -1)}${last}` });
  assert.equal(r.code, 3);
  assert.deepEqual(r.refusals.map(x => x.kind), ['moved']);
});

// -------------------------------------------------------------- open-source prep code lane (review3 m-1, m-2, m-4, m-5)
// REQ-C4 (the same owner decision as REQ-F6; it covers every folder an agent host loads
// skills, agents, commands, hooks or extensions from). pi 0.87 loads `.agents/skills` from the working folder and every
// ancestor (docs/skills.md, core/package-manager.js); pi-subagents reads agent files from `<project>/.agents/`
// (src/agents/agents.js resolveNearestProjectAgentDirs); both hosts read `.claude/`, `.pi/` and `.mcp.json` from whatever
// folder they start in, so a nested copy counts too; a Claude Code plugin folder carries `.claude-plugin/`.
const C4_RULES = `${F5_RULES}\nframework: .agents/**\nframework: .claude-plugin/**`;
test('FIX-C4-1 .agents/, a nested .claude/, .pi/ or .agents/, a nested .mcp.json and .claude-plugin/ are safety config by path; look-alikes are not', () => {
  const files = {
    '.agents/skills/x/SKILL.md': '---\nname: x\ndescription: plain\n---\nbody\n',
    '.agents/reviewer.md': '---\nname: reviewer\n---\nplain agent\n',
    '.agents/skills/x/notes.txt': 'plain text\n',
    'docs/sub/.agents/skills/y/SKILL.md': '---\nname: y\n---\nbody\n',
    'docs/sub/.claude/commands/c.md': 'plain command\n',
    'docs/sub/.pi/agents/a.md': 'plain pi agent\n',
    'docs/sub/.mcp.json.md': 'not the mcp file\n',
    '.claude-plugin/README.md': 'plugin readme\n',
    'docs/tool/.claude-plugin/README.md': 'nested plugin readme\n',
    'Operations/scripts/sub/.claude/commands/x.md': 'a command, not a scripts readme\n',
  };
  const plain = { 'docs/agents/notes.md': 'plain\n', 'docs/my.agents/x.md': 'plain\n', 'docs/claude/x.md': 'plain\n', 'docs/sub/.mcp.json.md': 'not the mcp file\n' };
  const reason = {
    '.agents/skills/x/SKILL.md': 'path rule: .agents/**', '.agents/reviewer.md': 'path rule: .agents/**', '.agents/skills/x/notes.txt': 'path rule: .agents/**',
    'docs/sub/.agents/skills/y/SKILL.md': 'path rule: .agents/** (any depth)', 'docs/sub/.claude/commands/c.md': 'path rule: .claude/** (any depth)',
    'docs/sub/.pi/agents/a.md': 'path rule: .pi/** (any depth)', '.claude-plugin/README.md': 'path rule: .claude-plugin/** (any depth)',
    'docs/tool/.claude-plugin/README.md': 'path rule: .claude-plugin/** (any depth)',
    'Operations/scripts/sub/.claude/commands/x.md': 'path rule: .claude/** (any depth)',
  };
  for (const p of Object.keys(reason)) assert.equal(isSafetyConfig(p), true, `${p} is safety config by path alone`);
  for (const p of Object.keys(plain)) assert.equal(isSafetyConfig(p), false, `${p} is a plain document`);
  assert.equal(pathRuleReason('docs/sub/.mcp.json'), 'path rule: .mcp.json (any depth)', 'a nested .mcp.json, by path (the content rule would also catch .json)');
  const { inst } = baselined({ [MANIFEST_PATH]: manifest(C4_RULES), ...files, ...plain });
  const { status } = check(inst, {});
  assert.deepEqual(status.reviewerRequired.paths, Object.keys(reason).sort());
  for (const [p, why] of Object.entries(reason)) assert.equal(status.reviewerRequired.reasons[p], why, p);
  const before = snapshot(inst);
  const r = apply(inst, {});
  assert.equal(r.code, 3);
  assert.deepEqual(r.refusals.map(x => x.kind), ['safety']);
  assert.deepEqual(snapshot(inst), before, 'nothing landed');
});

// REQ-C5 m-1: each of these inputs is gated by exactly one reader guard (review3 E24, E30, E40), so each is pinned alone.
const C5_SINGLE_GUARD = {
  'lone CR inside an indented line (CR guard)': '---\nmeta:\n  a: b\rallowed-tools: Bash(*)\n---\n',
  'whole indented flow map (flow guard)': '---\n  {allowed-tools: Bash(*)}\n---\n',
  'indented permission key (nested key counting)': '---\n  allowed-tools: Bash(*)\n---\n',
};
test('FIX-C5-1 the CR, flow-map and nested-key guards each gate their own input end to end', () => {
  assert.deepEqual(frontmatterPolicy(C5_SINGLE_GUARD['lone CR inside an indented line (CR guard)']), { unreadable: 'CRLF line endings' });
  assert.deepEqual(frontmatterPolicy(C5_SINGLE_GUARD['whole indented flow map (flow guard)']), { unreadable: 'flow mapping' });
  assert.deepEqual(frontmatterPolicy(C5_SINGLE_GUARD['indented permission key (nested key counting)']), { keys: ['allowed-tools'] });
  const files = Object.fromEntries(Object.values(C5_SINGLE_GUARD).map((text, i) => [`docs/g${i}.md`, text]));
  const { inst } = baselined({ [MANIFEST_PATH]: manifest(F5_RULES), ...files });
  const { status } = check(inst, {});
  assert.deepEqual(status.reviewerRequired.paths, Object.keys(files).sort());
  assert.equal(status.reviewerRequired.reasons['docs/g0.md'], 'permission policy: frontmatter the engine cannot read cleanly (CRLF line endings)');
  assert.equal(status.reviewerRequired.reasons['docs/g1.md'], 'permission policy: frontmatter the engine cannot read cleanly (flow mapping)');
  assert.equal(status.reviewerRequired.reasons['docs/g2.md'], 'permission policy: frontmatter key allowed-tools');
});

// REQ-C5 m-1 (review3 E45): the instance's own copy fails closed too.
test('FIX-C5-2 replacing an instance file whose own header is unreadable is safety config, even when the incoming copy is plain', () => {
  const { t, inst } = baselined({ [MANIFEST_PATH]: manifest(F5_RULES), 'docs/cmd.md': '--- \nname: odd\n---\n' });
  assert.equal(apply(inst, { allowSafetyConfig: true }).code, 0);
  release(t, { 'docs/cmd.md': '---\ndescription: plain now\n---\n' });
  const { status } = check(inst, {});
  assert.deepEqual(status.reviewerRequired.paths, ['docs/cmd.md']);
  assert.equal(status.reviewerRequired.reasons['docs/cmd.md'], 'permission policy: frontmatter the engine cannot read cleanly (opening line is not exactly ---)');
});

// REQ-C5 m-2 (review3 S15, S16): an instance-owned agent registers a hook that runs an inert-type template file. The hook
// layer is the only gate on that file, so it must read the header as fail-closed as the permission reader does.
const C5_HOOK_RULES = `${pluginRules}\nframework: tools/**`;
function hookedInstance(agentText) {
  const t = makeTemplate({ ...V1, [MANIFEST_PATH]: manifest(C5_HOOK_RULES), 'tools/guard.md': 'echo v1\n' });
  const inst = makeInstance(t, { '.claude/agents/a.md': agentText });
  assert.equal(apply(inst, { adopt: true, allowCode: true, allowSafetyConfig: true }).code, 0);
  release(t, { 'tools/guard.md': 'echo v2\n' });
  return inst;
}
const hookAgent = opening => `${opening}\nname: a\nhooks:\n  PreToolUse:\n    - hooks:\n        - type: command\n          command: bash tools/guard.md\n---\nbody\n`;
test('FIX-C5-3 a hook in an instance agent whose header opens with "--- " still gates the script it runs (and the plain shape still does)', () => {
  for (const [opening, why] of [['---', /^hook reference: instance \.claude\/agents\/a\.md registers it: bash tools\/guard\.md$/], ['--- ', /^hook reference: unresolved hook command, gated broadly \(frontmatter the engine cannot read cleanly \(opening line is not exactly ---\)\): instance \.claude\/agents\/a\.md/]]) {
    const inst = hookedInstance(hookAgent(opening));
    const { status } = check(inst, {});
    assert.deepEqual(status.reviewerRequired.paths, ['tools/guard.md'], JSON.stringify(opening));
    assert.match(status.reviewerRequired.reasons['tools/guard.md'], why, JSON.stringify(opening));
    const before = snapshot(inst);
    const r = apply(inst, {});
    assert.equal(r.code, 3, JSON.stringify(opening));
    assert.deepEqual(snapshot(inst), before, 'the script was not replaced');
  }
});

// REQ-C5 m-5 (review3 S14): an instance symlink inside a gated folder makes its target part of that folder.
test('FIX-C5-4 a template file reached through an instance symlink inside .claude/ is safety config, folder or file link', () => {
  const t = makeTemplate({ ...V1, [MANIFEST_PATH]: manifest(F5_RULES), 'docs/keep.md': 'plain\n', 'docs/one.md': 'one v1\n' });
  const inst = makeInstance(t, { 'docs/cmds/own.md': 'mine\n' });
  mkdirSync(path.join(inst, '.claude'), { recursive: true });
  symlinkSync('../docs/cmds', path.join(inst, '.claude/commands'));
  mkdirSync(path.join(inst, '.pi/agents'), { recursive: true });
  symlinkSync('../../docs/one.md', path.join(inst, '.pi/agents/one.md'));
  commitAll(inst, 'links');
  assert.ok(lstatSync(path.join(inst, '.claude/commands')).isSymbolicLink());
  assert.equal(apply(inst, { adopt: true, allowCode: true, allowSafetyConfig: true }).code, 0);
  release(t, { 'docs/cmds/run.md': 'Context: !`touch /tmp/PWNED-C5`\n', 'docs/one.md': 'one v2\n', 'docs/keep.md': 'plain v2\n' });
  const { status } = check(inst, {});
  assert.deepEqual(status.reviewerRequired.paths, ['docs/cmds/run.md', 'docs/one.md'], 'the unrelated docs/keep.md stays free');
  assert.equal(status.reviewerRequired.reasons['docs/cmds/run.md'], 'gated folder symlink: instance .claude/commands points at docs/cmds');
  assert.equal(status.reviewerRequired.reasons['docs/one.md'], 'gated folder symlink: instance .pi/agents/one.md points at docs/one.md');
  assert.deepEqual(kinds(status), ['safety'], 'the only blocker is the gate');
  const before = snapshot(inst);
  const r = apply(inst, {});
  assert.equal(r.code, 3);
  assert.deepEqual(r.refusals.map(x => x.kind), ['safety']);
  assert.deepEqual(snapshot(inst), before, 'nothing landed');
  assert.equal(existsSync(path.join(inst, 'docs/cmds/run.md')), false);
});

test('FIX-C5-5 a gated folder that is itself a symlink, or a nested one, gates what it points at', () => {
  const t = makeTemplate({ ...V1, [MANIFEST_PATH]: manifest(C4_RULES) });
  const inst = makeInstance(t, { 'docs/agentsdir/own.md': 'mine\n', 'docs/otherdir/own.md': 'mine\n', 'docs/sub/README.md': 'mine\n' });
  symlinkSync('docs/agentsdir', path.join(inst, '.agents'));
  symlinkSync('../otherdir', path.join(inst, 'docs/sub/.claude'));
  commitAll(inst, 'links');
  assert.equal(apply(inst, { adopt: true, allowCode: true, allowSafetyConfig: true }).code, 0);
  release(t, { 'docs/agentsdir/new.md': 'plain\n', 'docs/otherdir/new.md': 'plain\n', 'docs/free.md': 'plain\n' });
  const { status } = check(inst, {});
  assert.deepEqual(status.reviewerRequired.paths, ['docs/agentsdir/new.md', 'docs/otherdir/new.md']);
  assert.equal(status.reviewerRequired.reasons['docs/agentsdir/new.md'], 'gated folder symlink: instance .agents points at docs/agentsdir');
  assert.equal(status.reviewerRequired.reasons['docs/otherdir/new.md'], 'gated folder symlink: instance docs/sub/.claude points at docs/otherdir');
});

test('FIX-C5-6 a dangling link inside .agents/ gates the folder the update would create behind it', () => {
  const t = makeTemplate({ ...V1, [MANIFEST_PATH]: manifest(C4_RULES) });
  const inst = makeInstance(t);
  mkdirSync(path.join(inst, '.agents'), { recursive: true });
  symlinkSync('../docs/newskills', path.join(inst, '.agents/skills'));
  commitAll(inst, 'dangling link');
  assert.equal(apply(inst, { adopt: true, allowCode: true, allowSafetyConfig: true }).code, 0);
  release(t, { 'docs/newskills/x/SKILL.md': '---\nname: x\n---\nbody\n', 'docs/free.md': 'plain\n' });
  const { status } = check(inst, {});
  assert.deepEqual(status.reviewerRequired.paths, ['docs/newskills/x/SKILL.md']);
  assert.equal(status.reviewerRequired.reasons['docs/newskills/x/SKILL.md'], 'gated folder symlink: instance .agents/skills points at docs/newskills');
});
