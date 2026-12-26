#!/usr/bin/env node
// Informational close checks. Optional arguments: vault root, home, current date (YYYY-MM-DD).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
const root = process.argv[2] || fileURLToPath(new URL('../..', import.meta.url));
const home = process.argv[3] || os.homedir();
const today = new Date(`${process.argv[4] || new Date().toISOString().slice(0, 10)}T00:00:00Z`);
try {
  const tracked = execFileSync('git', ['-C', root, 'ls-files', '-z']).toString().split('\0').filter(Boolean);
  const allowed = new Set([...tracked.map(name => name.split('/')[0]), '.git', '.DS_Store']);
  for (const name of readdirSync(root)) if (!allowed.has(name)) console.log(`Vault-root drift: ${name}`);

  const meetings = path.join(root, 'Wiki/Meetings/_to-file.md');
  const text = existsSync(meetings) ? readFileSync(meetings, 'utf8') : '';
  if (!existsSync(meetings)) console.log('Meeting backlog: not configured.');
  let sectionDate = null;
  for (const line of text.split('\n')) {
    if (/^## /.test(line)) sectionDate = line.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] || null;
    if (/^- \[ \]/.test(line)) {
      const dated = line.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] || sectionDate;
      if (dated && (today - new Date(`${dated}T00:00:00Z`)) / 86400000 > 14) console.log(`Meeting item older than 14 days (${dated}): ${line}`);
    }
  }

  const memory = path.join(home, '.claude/projects', path.resolve(root).replaceAll('/', '-'), 'memory/MEMORY.md');
  if (existsSync(memory)) {
    const bytes = statSync(memory).size;
    console.log(`MEMORY.md: ${bytes} bytes${bytes > 18000 ? ' (WARN: prune first)' : ''}`);
  } else console.log('MEMORY.md: not configured.');

  const scans = path.join(root, 'Operations/learning/scans');
  const queues = (existsSync(scans) ? readdirSync(scans) : []).filter(name => /^\d{4}-\d{2}-\d{2}-review-queue\.md$/.test(name)).sort();
  const newest = queues.at(-1);
  if (!newest) { console.log('Reopened lessons: no review queue found.'); }
  else {
    const section = name => {
      const text = readFileSync(path.join(scans, name), 'utf8');
      const body = text.match(/^## REOPENED[^\n]*\n([\s\S]*?)(?=^## |$(?![\s\S]))/m)?.[1] || '';
      return [...body.matchAll(/^- `([^`]+)` \(([^,)]+)[^\n]*$/gm)].map(([, sig, id]) => ({ sig, id }));
    };
    let previousTime = '';
    try { previousTime = execFileSync('git', ['-C', root, 'log', '-1', '--format=%cI', '--grep=^close-session '], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); }
    catch { /* No commits yet: every reopened sig is new. */ }
    const queueTime = name => {
      const file = path.join(scans, name);
      const generated = readFileSync(file, 'utf8').match(/^generated: (\S+)$/m)?.[1];
      return generated ? Date.parse(generated) : statSync(file).mtimeMs;
    };
    const previous = previousTime && queues.filter(name => queueTime(name) <= Date.parse(previousTime))
      .sort((a, b) => queueTime(a) - queueTime(b)).at(-1);
    const old = new Set(previous ? section(previous).map(row => row.sig) : []);
    const current = section(newest);
    console.log(`Reopened lessons (${newest}):`);
    if (!previous) console.log('No prior close-session queue found; showing all as new.');
    for (const { sig, id } of current.filter(row => !old.has(row.sig))) console.log(`- ${sig} (${id})`);
    console.log(`${current.filter(row => old.has(row.sig)).length} more reopened lessons unchanged since last close (see Operations/learning/scans/${newest})`);
  }
} catch (error) {
  console.error(`Close hygiene check failed: ${error.message}`);
  process.exitCode = 1;
}

try {
  const script = fileURLToPath(new URL('./model-drift-check.mjs', import.meta.url));
  if (existsSync(script)) {
    const output = execFileSync(process.execPath, [script, root, home], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    process.stdout.write(output);
  } else console.log('Model drift: optional checker not installed.');
} catch (error) {
  console.error(`Model drift check unavailable: ${error.stderr?.toString().trim() || error.message}`);
}

// Run independently: a failed legacy check must not hide either new signal.
for (const [name, bin, args] of [
  ['Graduation', 'python3',
    [fileURLToPath(new URL('../learning-scan/graduation_check.py', import.meta.url)), '--root', root]],
  ['Instruction budget', process.execPath,
    [fileURLToPath(new URL('./instruction-budget.mjs', import.meta.url)), root, home]],
]) {
  try {
    const output = execFileSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    process.stdout.write(output);
  } catch (error) {
    console.error(`${name} check unavailable: ${error.stderr?.toString().trim() || error.message}`);
  }
}
