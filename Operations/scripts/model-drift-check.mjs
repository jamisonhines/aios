#!/usr/bin/env node
// Informational model checks. Optional arguments: vault root, home.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
const root = process.argv[2] || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const home = process.argv[3] || os.homedir();
function json(file, optional = false) {
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch (error) { if (optional && error.code === 'ENOENT') return {}; throw error; }
}
function shimModel(file) {
  const text = readFileSync(file, 'utf8');
  const frontmatter = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  const matches = [...(frontmatter || '').matchAll(/^model:\s*([^\r\n]*)$/gm)];
  if (matches.length !== 1) return null;
  const value = matches[0][1].trim();
  return value.replace(/^(["'])(.*)\1$/, '$2') || null;
}
try {
  const expected = json(path.join(root, 'Operations/config/model-expectations.json'));
  const settings = json(path.join(home, '.pi/agent/settings.json'), true);
  const models = json(path.join(home, '.pi/agent/models.json'), true);
  const mismatches = [];
  const drift = message => mismatches.push(`Model drift: ${message}`);
  const mentioned = new Set([`${expected.piDefault.provider}/${expected.piDefault.model}`,
    ...Object.values(expected.piShims), ...Object.values(expected.claudeShims), ...expected.contextModels]);
  const contextModels = new Set(mentioned);
  const actualDefault = `${settings.defaultProvider || 'missing'}/${settings.defaultModel || 'missing'}`;
  contextModels.add(actualDefault);
  const expectedDefault = `${expected.piDefault.provider}/${expected.piDefault.model}`;
  if (actualDefault !== expectedDefault) drift(`pi default expected ${expectedDefault}, found ${actualDefault}`);

  for (const host of ['pi', 'claude']) {
    const folder = path.join(root, `.${host}/agents`);
    let files;
    try { files = readdirSync(folder).filter(name => name.endsWith('.md')).sort(); }
    catch (error) { if (error.code !== 'ENOENT') throw error; files = []; }
    const wanted = expected[`${host}Shims`];
    const present = new Set(files.map(name => name.slice(0, -3)));
    for (const name of Object.keys(wanted).sort()) {
      if (!present.has(name)) drift(`${host} expected shim ${name} missing`);
    }
    for (const file of files) {
      const name = file.slice(0, -3);
      const model = shimModel(path.join(folder, file));
      if (model) contextModels.add(model);
      if (!Object.hasOwn(wanted, name)) drift(`${host} unexpected shim ${name}`);
      if (!model) drift(`${host} shim ${name} missing model line`);
      else {
        if (Object.hasOwn(wanted, name) && model !== wanted[name]) drift(`${host} shim ${name} expected ${wanted[name]}, found ${model}`);
        if (host === 'claude' && !expected.claudeAliases.includes(model)) drift(`claude shim ${name} pinned or invalid model ${model}; use an alias`);
      }
    }
  }

  const overrides = models.providers?.['openai-codex']?.modelOverrides || {};
  for (const model of [...contextModels].sort()) {
    if (!model.startsWith('openai-codex/')) continue;
    const window = overrides[model.slice('openai-codex/'.length)]?.contextWindow;
    if (window == null) drift(`context ${model} missing contextWindow override (minimum ${expected.contextWindowMinimum})`);
    else if (typeof window !== 'number' || window < expected.contextWindowMinimum) drift(`context ${model} expected at least ${expected.contextWindowMinimum}, found ${window}`);
  }
  for (const message of mismatches) console.log(message);
  if (!mismatches.length) console.log('Model config: no drift');

  try {
    const environment = expected.bbEnvironment || process.env.BB_ENVIRONMENT_ID;
    if (!environment) throw new Error('No BB environment configured');
    const available = JSON.parse(execFileSync('bb', ['provider', 'models', 'pi', '--environment', environment, '--json'],
      { encoding: 'utf8', timeout: 5000, maxBuffer: 2 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }));
    if (!Array.isArray(available) || available.some(row => typeof row?.id !== 'string')) throw new Error('Invalid model list');
    for (const id of [...new Set(available.map(row => row.id))].sort()) {
      if (id.startsWith('openai-codex/') && !expected.discoveryIgnoreModels.includes(id) && !mentioned.has(id)) console.log(`New model available (not adopted): ${id}`);
    }
  } catch { console.log('Model discovery: skipped (bb unavailable or errored)'); }
} catch (error) {
  console.error(`Model drift check failed: ${error.message}`);
  process.exitCode = 1;
}
