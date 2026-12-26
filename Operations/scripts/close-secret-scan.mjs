#!/usr/bin/env node
// Scan staged paths in the current repository before each close-session commit.
import { execFileSync } from 'node:child_process';
// Prefixes are named on purpose: a loose `sk-` plus hyphens would match our own `tsk-...` task ids. The vowel check keeps
// words such as `task-admin-...` out while still catching a key glued to an escaped newline (`\nsk-ant-...`).
const pattern = new RegExp([
  'sk-[a-zA-Z0-9]{20,}',
  '(?<![aeiou])sk-(?:ant|proj|svcacct|admin)-[a-zA-Z0-9_-]{20,}',
  'github_pat_[a-zA-Z0-9_]{20,}',
  'gh[pousr]_(?:[a-zA-Z0-9]+_)?[a-zA-Z0-9]{20,}', // the middle part is the app id in newer `ghs_<app id>_<token>` keys
  'xox[baprs]-',
  'AKIA[0-9A-Z]{16}',
  '-----BEGIN [A-Z ]*PRIVATE KEY',
].join('|'));
try {
  const paths = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMRT', '-z']).toString().split('\0').filter(Boolean);
  const hits = [];
  for (const path of paths) {
    const data = execFileSync('git', ['show', `:${path}`], { maxBuffer: 50 * 1024 * 1024 });
    if (data.includes(0) || !data.toString('utf8').split('\n').some(line => pattern.test(line))) continue;
    hits.push(path);
  }
  if (hits.length) {
    process.stdout.write(hits.join('\n') + '\n');
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Secret scan failed: ${error.message}`);
  process.exitCode = 2;
}
