#!/usr/bin/env node
// Read-only snapshot after an agent returns or dies. No fetch, index refresh or writes.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

try {
  const options = {};
  for (let i = 2; i < process.argv.length; i++) {
    const arg = process.argv[i];
    if (arg === '--json') options.json = true;
    else if (['--repo', '--base', '--branch'].includes(arg) && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) options[arg.slice(2)] = process.argv[++i];
    else throw new Error(`Invalid argument: ${arg}`);
  }
  if (!options.repo) throw new Error('Usage: agent-return-check.mjs --repo <path> [--base <sha>] [--branch <name>] [--json]');
  const repo = path.resolve(options.repo);
  function git(...args) {
    return execFileSync('git', ['--no-optional-locks', '-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 }).trimEnd();
  }
  if (git('rev-parse', '--is-inside-work-tree') !== 'true') throw new Error('Not a git worktree');
  const head = git('rev-parse', '--verify', 'HEAD^{commit}');
  const branch = options.branch ?? (git('rev-parse', '--abbrev-ref', 'HEAD') === 'HEAD' ? null : git('symbolic-ref', '--quiet', '--short', 'HEAD'));
  if (branch !== null) git('rev-parse', '--verify', `refs/heads/${branch}^{commit}`);
  const base = options.base ? git('rev-parse', '--verify', `${options.base}^{commit}`) : null;
  const commits = base ? git('log', '--format=%H%x09%s', `${base}..${head}`).split('\n').filter(Boolean).map(line => {
    const tab = line.indexOf('\t'); return { sha: line.slice(0, tab), subject: line.slice(tab + 1) };
  }) : [];
  const changes = { staged: [], unstaged: [], untracked: [] };
  const entries = git('status', '--porcelain=v1', '-z', '--untracked-files=all').split('\0');
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]; if (!entry) continue;
    const status = entry.slice(0, 2); const file = entry.slice(3);
    if (status === '??') changes.untracked.push(file);
    else {
      if (status[0] !== ' ') changes.staged.push(file);
      if (status[1] !== ' ') changes.unstaged.push(file);
      if (/[RC]/.test(status)) i++; // porcelain -z has an extra source pathname
    }
  }
  const upstream = branch === null ? null : git('for-each-ref', '--format=%(upstream:short)', `refs/heads/${branch}`) || null;
  const ahead = upstream ? Number(git('rev-list', '--count', `${branch}@{upstream}..refs/heads/${branch}`)) : null;
  const aheadCommits = upstream ? git('log', '--format=%H %s', `${branch}@{upstream}..refs/heads/${branch}`).split('\n').filter(Boolean) : [];
  const operations = [];
  for (const [name, markers] of [['merge', ['MERGE_HEAD']], ['rebase', ['rebase-merge', 'rebase-apply']], ['cherry-pick', ['CHERRY_PICK_HEAD']], ['revert', ['REVERT_HEAD']]]) {
    if (markers.some(marker => existsSync(path.resolve(repo, git('rev-parse', '--git-path', marker))))) operations.push(name);
  }
  const sequencer = path.resolve(repo, git('rev-parse', '--git-path', 'sequencer'));
  if (existsSync(sequencer)) {
    const todo = existsSync(path.join(sequencer, 'todo')) ? readFileSync(path.join(sequencer, 'todo'), 'utf8') : '';
    const operation = /^revert /m.test(todo) ? 'revert' : /^pick /m.test(todo) ? 'cherry-pick' : 'sequencer';
    if (!operations.includes(operation)) operations.push(operation);
  }
  const reasons = [];
  for (const kind of ['staged', 'unstaged', 'untracked']) if (changes[kind].length) reasons.push(`${kind} changes`);
  if (!upstream) reasons.push('no upstream');
  else if (ahead > 0) reasons.push(`${ahead} commit(s) ahead of upstream`);
  for (const operation of operations) reasons.push(`${operation} in progress`);
  const result = { repo, branch, head, base, headMoved: base === null ? null : head !== base, commits, changes, upstream, ahead, aheadCommits, operations, reasons, clean: reasons.length === 0 };
  if (options.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(`Repo: ${repo}\nBranch: ${branch}\nHEAD: ${head}\nHEAD moved: ${base === null ? 'base not supplied' : result.headMoved ? 'yes' : 'no'}`);
    for (const commit of commits) console.log(`  ${commit.sha} ${commit.subject}`);
    for (const [kind, files] of Object.entries(changes)) console.log(`${kind}: ${files.length ? '\n  ' + files.join('\n  ') : 'none'}`);
    console.log(`Upstream: ${upstream ?? 'no upstream'}${upstream ? ` (${ahead} ahead)` : ''}`);
    for (const commit of aheadCommits) console.log(`  ${commit}`);
    console.log(`In progress: ${operations.join(', ') || 'none'}`);
    console.log(result.clean ? 'Agent return: clean' : `Agent return: NOT clean (${reasons.join('; ')})`);
  }
  process.exitCode = result.clean ? 0 : 1;
} catch (error) {
  console.error(`Agent return check error: ${error.message}`);
  process.exitCode = 2;
}
