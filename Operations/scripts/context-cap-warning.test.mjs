import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, readdirSync, statSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const script = path.resolve('Operations/scripts/context-cap-warning.mjs');
function fixture(fn) {
  const root = mkdtempSync(path.join(tmpdir(), 'context-cap-'));
  const transcript = path.join(root, 'transcript.jsonl');
  const assistant = (input = 10, cacheRead = 270000, cacheCreation = 29990) => ({ type: 'assistant', message: { usage: { input_tokens: input, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheCreation, output_tokens: 999999 } } });
  const put = (...rows) => writeFileSync(transcript, rows.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join('\n') + '\n');
  const payload = { session_id: 'session-fixture', transcript_path: transcript, hook_event_name: 'UserPromptSubmit', prompt: 'next' };
  const run = (env = {}, value = payload) => spawnSync(process.execPath, [script], { encoding: 'utf8', input: typeof value === 'string' ? value : JSON.stringify(value), env: { ...process.env, AIOS_CONTEXT_WARN_TOKENS: '', TMPDIR: root, TMP: root, TEMP: root, ...env } });
  try { fn({ root, transcript, assistant, put, payload, run }); }
  finally { rmSync(root, { recursive: true, force: true }); }
}
function silent(r) { assert.equal(r.status, 0); assert.equal(r.stdout, ''); assert.equal(r.stderr, ''); }
function warning(r, tokens, message = 'Expected a context warning') {
  assert.equal(r.status, 0); assert.equal(r.stderr, '');
  assert.notEqual(r.stdout, '', message);
  assert.deepEqual(JSON.parse(r.stdout), { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: `Context is ${tokens} tokens; the rule is to finish the current item, tell the owner, and hand off rather than start new work.` } });
}
test('below threshold is silent, excludes output tokens', () => fixture(({ put, assistant, run }) => {
  put(assistant(10, 269999, 29990)); silent(run());
}));
test('at threshold sums all three input fields and emits documented JSON', () => fixture(({ put, assistant, run }) => {
  put(assistant()); warning(run(), 300000);
}));
test('warn once per 50k band, including return to already warned band', () => fixture(({ put, assistant, run, root, payload }) => {
  put(assistant()); warning(run(), 300000); silent(run());
  put(assistant(10, 290000, 29990)); silent(run());
  put(assistant(10, 320000, 29990)); warning(run(), 350000);
  put(assistant()); silent(run());
  const key = createHash('sha256').update(payload.session_id).digest('hex');
  assert.deepEqual(readdirSync(root).sort(), [`aios-context-cap-${key}.json`, 'transcript.jsonl'].sort());
  assert.deepEqual(JSON.parse(readFileSync(path.join(root, `aios-context-cap-${key}.json`))), [6, 7]);
  assert.equal(statSync(path.join(root, `aios-context-cap-${key}.json`)).mode & 0o777, 0o600);
}));
test('below-threshold compaction resets only this session and re-arms the same band', () => fixture(({ put, assistant, run, root, payload }) => {
  put(assistant(10, 280000, 29990)); warning(run(), 310000);
  warning(run({}, { ...payload, session_id: 'other-session' }), 310000);
  put(assistant(10, 100000, 19990)); silent(run());
  const key = createHash('sha256').update(payload.session_id).digest('hex');
  assert.deepEqual(JSON.parse(readFileSync(path.join(root, `aios-context-cap-${key}.json`))), [], 'Below-threshold observation must reset this session bands');
  put(assistant(10, 280000, 29990)); warning(run(), 310000);
  silent(run({}, { ...payload, session_id: 'other-session' }));
  silent(run());
}));
for (const synthetic of [{ message: { model: '<synthetic>' } }, { isApiErrorMessage: true }]) {
  test(`skip synthetic assistant: ${JSON.stringify(synthetic)}`, () => fixture(({ put, assistant, run }) => {
    const row = { ...assistant(0, 0, 0), ...synthetic };
    if (synthetic.message) row.message = { ...assistant(0, 0, 0).message, ...synthetic.message };
    put(assistant(10, 390000, 29990), row); warning(run(), 420000);
  }));
}
test('AIOS_CONTEXT_WARN_TOKENS override and session isolation', () => fixture(({ put, assistant, run, payload }) => {
  put(assistant(5, 75000, 24995)); warning(run({ AIOS_CONTEXT_WARN_TOKENS: '100000' }), 100000, 'AIOS_CONTEXT_WARN_TOKENS override must work even when WRONG_CONTEXT_WARN_TOKENS is unset');
  warning(run({ AIOS_CONTEXT_WARN_TOKENS: '100000' }, { ...payload, session_id: 'another' }), 100000);
}));
for (const failure of ['missing transcript', 'corrupt last line', 'no assistant', 'bad stdin', 'missing session', 'bad threshold', 'missing usage', 'bad usage']) {
  test(`${failure} fails open, silent exit 0`, () => fixture(({ put, assistant, run, payload }) => {
    put(assistant());
    if (failure === 'missing transcript') return silent(run({}, { ...payload, transcript_path: '/nonexistent/transcript' }));
    if (failure === 'corrupt last line') put(assistant(), '{broken');
    if (failure === 'no assistant') put({ type: 'user', message: {} });
    if (failure === 'bad stdin') return silent(run({}, '{broken'));
    if (failure === 'missing session') return silent(run({}, { ...payload, session_id: '' }));
    if (failure === 'bad threshold') return silent(run({ AIOS_CONTEXT_WARN_TOKENS: 'NaN' }));
    if (failure === 'missing usage') put(assistant(), { type: 'assistant', message: {} });
    if (failure === 'bad usage') put(assistant(-1, 330000, 29990));
    silent(run());
  }));
}
test('most recent assistant, trailing user and multi-chunk UTF-8 lines', () => fixture(({ put, assistant, run }) => {
  put(assistant(999999), { type: 'user', message: '字'.repeat(50000) }, assistant(), { type: 'user', message: 'next' });
  warning(run(), 300000);
}));
test('scans backwards over multi-chunk lines to reach assistant', () => fixture(({ put, assistant, run }) => {
  put(assistant(), { type: 'user', message: '字'.repeat(50000) }); warning(run(), 300000);
}));
test('registration preserves SessionStart and uses portable node and script', () => {
  const settings = JSON.parse(readFileSync('.claude/settings.json', 'utf8'));
  assert.match(settings.hooks.SessionStart[0].hooks[0].command, /rebuild-task-index\.mjs/);
  assert.match(settings.hooks.SessionStart[0].hooks[0].command, /coordination-report\.mjs" "\$CLAUDE_PROJECT_DIR" --session-start-hook/);
  assert.equal(settings.permissions, undefined, 'No permissions allow-list may ship');
  assert.deepEqual(settings.hooks.UserPromptSubmit, [{ hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/Operations/scripts/context-cap-warning.mjs"', timeout: 5 }] }]);
  for (const event of Object.values(settings.hooks)) {
    for (const group of event) for (const hook of group.hooks) {
      const segments = hook.command.split(/&&|;/).map(x => x.trim());
      for (const command of segments) {
        assert.match(command, /^node "\$CLAUDE_PROJECT_DIR\/Operations\/scripts\/[^"\s]+\.mjs"(?: "\$CLAUDE_PROJECT_DIR")?(?: --session-start-hook)?$/);
        const relative = command.match(/\$CLAUDE_PROJECT_DIR\/([^"\s]+)/)[1];
        assert.ok(statSync(relative).isFile(), relative);
      }
    }
  }
  for (const group of settings.hooks.SessionStart) for (const hook of group.hooks) {
    for (const command of hook.command.split(/&&|;/).map(x => x.trim())) {
      assert.match(command, /^node "\$CLAUDE_PROJECT_DIR\/Operations\/scripts\/[^"\s]+\.mjs" "\$CLAUDE_PROJECT_DIR"(?: --session-start-hook)?$/, 'SessionStart scripts must receive the explicit root argument');
    }
  }
});
test('registered context warning follows CLAUDE_PROJECT_DIR from subfolder cwd and a spaced root', () => fixture(({ root, put, assistant, payload }) => {
  const project = path.join(root, 'project with spaces');
  const subfolder = path.join(project, 'Projects');
  mkdirSync(path.join(project, 'Operations/scripts'), { recursive: true });
  mkdirSync(subfolder);
  copyFileSync(script, path.join(project, 'Operations/scripts/context-cap-warning.mjs'));
  put(assistant(10, 280000, 29990));
  const command = JSON.parse(readFileSync('.claude/settings.json', 'utf8')).hooks.UserPromptSubmit[0].hooks[0].command;
  for (const cwd of [project, subfolder]) {
    const result = spawnSync('/bin/sh', ['-c', command], { cwd, encoding: 'utf8', input: JSON.stringify({ ...payload, session_id: cwd }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: project, CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '', AIOS_CONTEXT_WARN_TOKENS: '', TMPDIR: root, TMP: root, TEMP: root } });
    warning(result, 310000, `Warning must survive cwd=${cwd}`);
  }
}));
test('Dispatch contract requires return check', () => {
  assert.match(readFileSync('Agents/Dispatch/code-dispatch.md', 'utf8'), /node Operations\/scripts\/agent-return-check\.mjs --repo <repo>.*every code agent.*return or death/);
});
