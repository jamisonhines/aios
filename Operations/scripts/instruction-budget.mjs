#!/usr/bin/env node
// Informational instruction byte caps. Arguments: vault root, home, config path.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export function checkBudget(config, root, home = os.homedir()) {
  const lines = [];
  const cache = new Map();
  let breaches = 0;
  let checks = 0;
  function measure(name) {
    if (cache.has(name)) return cache.get(name);
    const [file, ...fragment] = name.split('#');
    const resolved = file.startsWith('~/') ? path.join(home, file.slice(2)) : path.resolve(root, file);
    let result;
    try {
      const data = readFileSync(resolved);
      if (!fragment.length) result = { bytes: data.length };
      else {
        const title = fragment.join('#');
        const text = data.toString('utf8');
        const headings = [...text.matchAll(/^(#{1,6})\s+(.+?)\s*\r?$/gm)];
        const current = headings.findIndex(h => h[2] === title);
        if (current < 0) result = { error: 'missing section' };
        else {
          const start = headings[current];
          const end = headings.slice(current + 1).find(h => h[1].length <= start[1].length)?.index ?? text.length;
          result = { bytes: Buffer.byteLength(text.slice(start.index, end)) };
        }
      }
    } catch (error) {
      result = { error: error.code === 'ENOENT' ? 'missing file' : `unreadable file (${error.code || error.message})` };
    }
    cache.set(name, result);
    return result;
  }
  function breach(text) { breaches++; lines.push(`Instruction budget breach: ${text}`); }
  function cap(value, name) {
    if (!Number.isFinite(value) || value < 0) throw new Error(`invalid maxBytes for ${name}`);
    return value;
  }
  for (const [name, rule] of Object.entries({ ...config.files, ...config.conditionalRead, ...config.sections })) {
    checks++;
    const max = cap(rule.maxBytes, name);
    const result = measure(name);
    if (result.error) breach(`${name}: ${result.error}`);
    else if (result.bytes > max) breach(`${name}: ${result.bytes} bytes > ${max} cap`);
  }
  for (const [role, hosts] of Object.entries(config.roleTotals || {})) {
    for (const [host, rule] of Object.entries(hosts)) {
      checks++;
      const name = `${role}/${host}`;
      const max = cap(rule.maxBytes, name);
      if (!Array.isArray(rule.reads)) throw new Error(`missing reads for ${name}`);
      let total = 0;

      for (const file of rule.reads) {
        const result = measure(file);
        if (result.error) breach(`${name}: missing ${file} (${result.error})`);
        else total += result.bytes;
      }
      if (total > max) breach(`${name}: ${total} bytes > ${max} cap`);
    }
  }
  if (!breaches) lines.push(`Instruction budgets: ${checks} checks OK`);
  return lines;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const home = process.argv[3] || os.homedir();
  const config = process.argv[4] || path.join(root, 'Operations/config/instruction-budgets.json');
  try { console.log(checkBudget(JSON.parse(readFileSync(config, 'utf8')), root, home).join('\n')); }
  catch (error) { console.error(`Instruction budget check failed: ${error.message}`); process.exitCode = 1; }
}
