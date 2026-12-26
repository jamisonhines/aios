import assert from 'node:assert/strict';
import { mkdirSync, copyFileSync, statSync, chmodSync, utimesSync, existsSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function git(args, cwd) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

// Read current filesystem bytes, not a ref, including uncommitted edits and new dependencies.
// Ignored runtime files and .git are not copied. Source timestamps preserve freshness semantics.
export function snapshotCheckout(source, destination) {
  const names = git(['ls-files', '--cached', '--others', '--exclude-standard', '-z'], source).split('\0').filter(Boolean);
  mkdirSync(destination, { recursive: true });
  const copied = [];
  for (const name of new Set(names)) {
    const from = path.join(source, name);
    if (!existsSync(from)) continue; // Honor uncommitted deletions without resurrecting HEAD bytes.
    const stat = statSync(from);
    if (!stat.isFile()) continue;
    const to = path.join(destination, name);
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(from, to);
    chmodSync(to, stat.mode & 0o777);
    utimesSync(to, stat.atime, stat.mtime);
    copied.push(name);
  }
  git(['-c', 'init.defaultBranch=main', 'init', '-q'], destination);
  git(['add', '--', ...copied], destination);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '--allow-empty', '-qm', 'working checkout fixture', '--', ...copied], destination);
}
