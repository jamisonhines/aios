#!/usr/bin/env node
// UserPromptSubmit is advisory only: all failures leave the prompt untouched.
import { readFileSync, openSync, fstatSync, readSync, closeSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Walk backwards in bounded chunks, preserving UTF-8 across chunk boundaries.
function latestUsage(transcript) {
  const fd = openSync(transcript, 'r');
  try {
    let offset = fstatSync(fd).size;
    let tail = Buffer.alloc(0);
    while (offset > 0) {
      const size = Math.min(65536, offset); offset -= size;
      const chunk = Buffer.alloc(size);
      if (readSync(fd, chunk, 0, size, offset) !== size) throw new Error('Short transcript read');
      tail = Buffer.concat([chunk, tail]);
      let end = tail.length;
      for (let i = tail.length - 1; i >= 0; i--) {
        if (tail[i] !== 10) continue;
        const line = tail.subarray(i + 1, end).toString('utf8').trim(); end = i;
        if (!line) continue;
        const row = JSON.parse(line);
        if (row.type === 'assistant' && row.message?.model !== '<synthetic>' && !row.isApiErrorMessage) return row.message?.usage;
      }
      tail = tail.subarray(0, end);
    }
    const line = tail.toString('utf8').trim();
    if (line) {
      const row = JSON.parse(line);
      if (row.type === 'assistant' && row.message?.model !== '<synthetic>' && !row.isApiErrorMessage) return row.message?.usage;
    }
    return undefined;
  } finally { closeSync(fd); }
}

try {
  const payload = JSON.parse(readFileSync(0, 'utf8'));
  if (typeof payload.session_id !== 'string' || !payload.session_id || typeof payload.transcript_path !== 'string') throw new Error('Missing hook fields');
  const threshold = Number(process.env.AIOS_CONTEXT_WARN_TOKENS || 300000);
  if (!Number.isSafeInteger(threshold) || threshold <= 0) throw new Error('Invalid threshold');
  const usage = latestUsage(payload.transcript_path);
  if (!usage) throw new Error('Missing assistant usage');
  const fields = ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'];
  const values = fields.map(field => usage[field] ?? 0);
  if (values.some(value => !Number.isSafeInteger(value) || value < 0)) throw new Error('Invalid usage');
  const tokens = values.reduce((sum, value) => sum + value, 0);
  if (!Number.isSafeInteger(tokens)) throw new Error('Invalid total');
  const key = createHash('sha256').update(payload.session_id).digest('hex');
  const statePath = path.join(tmpdir(), `aios-context-cap-${key}.json`);
  if (tokens < threshold && existsSync(statePath)) writeFileSync(statePath, '[]', { mode: 0o600 });
  if (tokens >= threshold) {
    const band = Math.floor(tokens / 50000);
    let bands = [];
    try { bands = JSON.parse(readFileSync(statePath, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!Array.isArray(bands) || bands.some(value => !Number.isSafeInteger(value))) throw new Error('Invalid state');
    if (!bands.includes(band)) {
      writeFileSync(statePath, JSON.stringify([...bands, band]), { mode: 0o600 });
      console.log(JSON.stringify({ hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: `Context is ${tokens} tokens; the rule is to finish the current item, tell the owner, and hand off rather than start new work.`,
      } }));
    }
  }
} catch {
  // Fail open: no stdout, stderr or blocking exit code on any error.
}
