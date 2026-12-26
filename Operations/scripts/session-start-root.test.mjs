import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync, chmodSync, readFileSync, readdirSync, existsSync, statSync, utimesSync, unlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const vault = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
import { snapshotCheckout } from './tests/working-tree-fixture.mjs';
const segments = JSON.parse(readFileSync(path.join(vault, '.claude/settings.json'), 'utf8')).hooks.SessionStart.flatMap(group => group.hooks.flatMap(hook => hook.command.split(/&&|;/).map(s => s.trim())));
function files(root, dir = '') {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
    if (entry.name === '.git') return [];
    const relative = path.join(dir, entry.name);
    return entry.isDirectory() ? files(root, relative) : [relative];
  });
}
function run(bin, args, cwd, env) {
  return spawnSync(bin, args, { cwd, env: env || process.env, encoding: 'utf8', timeout: 30000 });
}
for (const command of segments) {
  const name = command.match(/scripts\/([^"\s]+\.mjs)/)?.[1];
  test(`SessionStart ${name} uses the root from Projects and leaves a clean scratch clone`, () => {
    const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'session-root-')));
    try {
      const clone = path.join(temp, 'clone with spaces');
      snapshotCheckout(vault, clone);
      let result;
      const home = path.join(temp, 'home');
      const bin = path.join(temp, 'bin');
      mkdirSync(bin);
      writeFileSync(path.join(bin, 'launchctl'), '#!/bin/sh\nexit 0\n');
      chmodSync(path.join(bin, 'launchctl'), 0o755);
      mkdirSync(path.join(home, 'Library/LaunchAgents'), { recursive: true });
      mkdirSync(path.join(home, '.claude/projects/fixture-project'), { recursive: true });
      writeFileSync(path.join(home, '.claude/projects/fixture-project/fixture.jsonl'), JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { model: 'claude-sonnet-4-5', usage: { input_tokens: 1234, output_tokens: 321 } } }) + '\n');
      mkdirSync(path.join(home, '.claude/skills/fixture-skill'), { recursive: true });
      writeFileSync(path.join(home, '.claude/skills/fixture-skill/SKILL.md'), '---\nname: fixture-skill\ndescription: Synthetic fixture.\n---\n# Synthetic skill\n');
      const before = new Set(files(clone));
      const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CLAUDE_PROJECT_DIR: clone, CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '', PATH: bin + path.delimiter + process.env.PATH };
      result = run('/bin/sh', ['-c', command], path.join(clone, 'Projects'), env);
      assert.equal(result.status, 0, result.stderr);
      const outputs = {
        'export-usage-stats.mjs': 'Operations/usage/usage-stats.json',
        'export-ops-map.mjs': 'Operations/ops-map.json',
        'export-automation-health.mjs': 'Operations/usage/automation-health.json',
      };
      if (outputs[name]) {
        assert.ok(existsSync(path.join(clone, outputs[name])), `Expected root output ${outputs[name]}, not a cwd-relative stray`);
        const data = JSON.parse(readFileSync(path.join(clone, outputs[name]), 'utf8'));
        if (name === 'export-usage-stats.mjs') assert.ok(data.projects.length > 0, 'The synthetic usage must be observed, not a no-op');
        if (name === 'export-ops-map.mjs') assert.ok(JSON.stringify(data).includes('fixture-skill'), 'The synthetic skill must be observed, not a no-op');
      }
      if (name === 'export-roster-gaps.mjs') {
        assert.doesNotMatch(result.stdout, /ledger not found/);
        assert.ok(result.stdout.includes(path.join(clone, 'Operations/learning/roster-gaps.md')), result.stdout);
      }
      const allowed = new Set([...Object.values(outputs), 'Operations/tasks/INDEX.md']);
      for (const file of files(clone)) if (!before.has(file)) assert.ok(allowed.has(file), `Stray write outside intended Operations outputs: ${file}`);
      result = run('git', ['status', '--porcelain', '--untracked-files=all'], clone);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, '', `Registered ${name} must leave only ignored runtime outputs`);
    } finally { rmSync(temp, { recursive: true, force: true }); }
  });
}

test('task index still rebuilds when derived task content changes', () => {
  const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'index-content-')));
  try {
    const tasks = path.join(temp, 'Operations/tasks');
    mkdirSync(path.join(tasks, 'open'), { recursive: true });
    writeFileSync(path.join(tasks, 'INDEX.md'), '# Stale fixture\n');
    writeFileSync(path.join(tasks, 'open/tsk-2099-01-01-001-fixture.md'), '---\nid: tsk-2099-01-01-001\ntitle: Visible fixture task\nstatus: open\npriority: 1\nassignee: fixture\ncreated: 2099-01-01\n---\n');
    const result = run(process.execPath, [path.join(vault, 'Operations/scripts/rebuild-task-index.mjs'), temp], temp);
    assert.equal(result.status, 0, result.stderr);
    const index = readFileSync(path.join(tasks, 'INDEX.md'), 'utf8');
    assert.match(index, /Open: 1/);
    assert.match(index, /Visible fixture task/);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

test('deleted task is dropped even when remaining sources are older than the index', () => {
  const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'index-deletion-')));
  try {
    const tasks = path.join(temp, 'Operations/tasks');
    mkdirSync(path.join(tasks, 'open'), { recursive: true });
    const task = path.join(tasks, 'open/tsk-2099-01-01-001-deleted.md');
    writeFileSync(task, '---\nid: tsk-2099-01-01-001\ntitle: Deleted fixture task\nstatus: open\n---\n');
    const rebuild = () => run(process.execPath, [path.join(vault, 'Operations/scripts/rebuild-task-index.mjs'), temp], temp);
    assert.equal(rebuild().status, 0);
    const indexPath = path.join(tasks, 'INDEX.md');
    assert.match(readFileSync(indexPath, 'utf8'), /Deleted fixture task/);
    unlinkSync(task);
    assert.equal(rebuild().status, 0);
    const index = readFileSync(indexPath, 'utf8');
    assert.match(index, /Open: 0/);
    assert.doesNotMatch(index, /Deleted fixture task/, 'Deleted task must disappear without a newer source mtime');
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

for (const stale of ['both', 'stamp only', 'mtime only']) test(`body-only two-task edit refreshes freshness: ${stale}`, () => {
  const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'index-body-')));
  try {
    const tasks = path.join(temp, 'Operations/tasks');
    mkdirSync(path.join(tasks, 'open'), { recursive: true });
    const task = path.join(tasks, 'open/tsk-2099-01-01-001-body.md');
    const indexPath = path.join(tasks, 'INDEX.md');
    writeFileSync(task, '---\nid: tsk-2099-01-01-001\ntitle: Stable task title\nstatus: open\nassignee: fixture\ncreated: 2099-01-01\n---\nOriginal body.\n');
    const rebuild = () => run(process.execPath, [path.join(vault, 'Operations/scripts/rebuild-task-index.mjs'), temp], temp);
    let result = rebuild();
    assert.equal(result.status, 0, result.stderr);
    const olderTask = path.join(tasks, 'open/tsk-2099-01-01-002-older.md');
    writeFileSync(olderTask, '---\nid: tsk-2099-01-01-002\ntitle: Older stable task\nstatus: open\n---\n');
    assert.equal(rebuild().status, 0);
    const old = new Date(Date.now() - 10000);
    utimesSync(olderTask, old, old);
    const before = readFileSync(indexPath, 'utf8').replace(/^_Last rebuilt: [^\n]*_$/m, `_Last rebuilt: ${old.toISOString()}_`);
    writeFileSync(indexPath, before);
    utimesSync(indexPath, old, old);
    utimesSync(task, old, old);
    writeFileSync(task, readFileSync(task, 'utf8') + 'Body-only edit, no indexed fields change.\n');
    const sourceMtime = statSync(task).mtimeMs;
    assert.ok(statSync(olderTask).mtimeMs < sourceMtime, 'Two source mtimes must distinguish min from max');
    if (stale === 'stamp only') {
      const fresh = new Date(sourceMtime + 1000);
      utimesSync(indexPath, fresh, fresh);
    }
    if (stale === 'mtime only') {
      writeFileSync(indexPath, before.replace(/^_Last rebuilt: [^\n]*_$/m, `_Last rebuilt: ${new Date(sourceMtime + 1000).toISOString()}_`));
      utimesSync(indexPath, old, old);
    }
    result = rebuild();
    assert.equal(result.status, 0, result.stderr);
    const after = readFileSync(indexPath, 'utf8');
    const stamp = after.match(/^_Last rebuilt: (.+)_$/m)[1];
    assert.ok(Date.parse(stamp) >= sourceMtime, 'The SOP stamp must no longer be older than the task source');
    assert.ok(statSync(indexPath).mtimeMs >= sourceMtime, 'The SOP filesystem check must also be fresh');
    const strip = text => text.replace(/^_Last rebuilt: [^\n]*_$/m, '_Last rebuilt:_');
    assert.equal(strip(after), strip(before), 'Only freshness changes, not the derived task body');
    result = rebuild();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(indexPath, 'utf8'), after, 'An already fresh index must not churn its stamp');
  } finally { rmSync(temp, { recursive: true, force: true }); }
});
