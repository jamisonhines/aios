#!/usr/bin/env node
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
const root = process.argv[2] || process.cwd();
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(file) : entry.isFile() && file.endsWith('.md') ? [file] : [];
  });
}
try {
  const ledger = readFileSync(path.join(root, 'Operations/learning/roster-gaps.md'), 'utf8');
  let unmatched = 0;
  for (const file of walk(path.join(root, 'Agents'))) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, index) => {
      for (const match of line.matchAll(/\bfuture\s+([A-Z][A-Za-z-]*)\b/g)) {
        // Match the role against a gap entry, not the ledger's general explanation.
        const entries = ledger.split(/^### R-/m).slice(1);
        if (!entries.some(entry => new RegExp(`\\b${match[1]}\\b`, 'i').test(entry))) {
          console.log(`${path.relative(root, file)}:${index + 1}: future ${match[1]}`);
          unmatched++;
        }
      }
    });
  }
  if (!unmatched) console.log('No unmatched future roles.');
} catch (error) {
  console.error(`Roster grep failed: ${error.message}`);
  process.exitCode = 1;
}
