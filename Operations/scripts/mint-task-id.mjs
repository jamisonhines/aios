#!/usr/bin/env node
// Atomic task-id minter. Fixes the cross-slug collision: the old recipe (SOP-create-task
// step 2, decompose-plan.mjs's own loop) computed MAX(existing NNN for today)+1 from
// filenames, then wrote a file whose name includes a slug. Two sessions racing with
// different slugs both read the same MAX and both writes succeeded, because the retry only
// guarded against the exact same filename (same slug), never against two different slugs
// landing on the same NNN. Four collisions on 2026-09-17 alone (001, 002, 003, 012/013).
//
// Fix: claim the NNN itself, atomically, before anyone commits to a slug. `fs.mkdir`
// (non-recursive, on the leaf) is atomic at the filesystem level: two processes racing to
// mkdir the same path, one wins, the other gets EEXIST. So the claim directory
// `Operations/tasks/.id-claims/<day>/<NNN>` becomes the single source of truth for "is this
// NNN taken," independent of what slug anyone picks afterward.
//
// Claims are never released. There is no stale-lock problem to design around: an unused
// claim (a session that claimed an id and then didn't write the file) just burns a number,
// which is cheap and matches the existing "gaps are fine, MAX is what matters" convention
// already baked into decompose-plan.mjs's comment.
//
// Usage (CLI):
//   node Operations/scripts/mint-task-id.mjs [--day YYYY-MM-DD] [--count N] [--tasks-root PATH]
// Prints one ID per line, e.g.:
//   tsk-2026-01-31-014
//
// Usage (module):
//   import { claimTaskIds } from "./mint-task-id.mjs";
//   const ids = await claimTaskIds({ tasksRoot, day, count });
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { walk } from "./lib/vault.mjs";

const MAX_RETRIES_PER_ID = 50;
const PRUNE_AFTER_DAYS = 7;

export function todayUTC() {
  return new Date().toISOString().slice(0, 10);
}

// Highest NNN already committed to disk for `day`, anywhere under tasksRoot (recursively,
// including root-level slugless files like Operations/tasks/tsk-2026-01-31-001.md). This is
// only a STARTING HINT, never the source of truth -- the claim directory is authoritative.
async function maxOnDisk(tasksRoot, day) {
  const re = new RegExp(`^tsk-${day}-(\\d+)`);
  const files = await walk(tasksRoot, (p) => /(^|\/)tsk-[^/]*\.md$/.test(p));
  let max = 0;
  for (const f of files) {
    const base = path.basename(f, ".md");
    const m = base.match(re);
    if (!m) continue;
    const n = parseInt(m[1], 10);
    if (!Number.isNaN(n) && n > max) max = n;
  }
  return max;
}

// Highest NNN already claimed (whether or not a file was ever written for it).
async function maxClaimed(claimsDayDir) {
  let entries;
  try {
    entries = await fs.readdir(claimsDayDir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let max = 0;
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const n = parseInt(e.name, 10);
    if (!Number.isNaN(n) && String(n).padStart(3, "0") === e.name && n > max) max = n;
  }
  return max;
}

// Best-effort prune of claim day-folders older than PRUNE_AFTER_DAYS. Never throws; a
// pruning failure must never fail a mint.
async function pruneOldClaims(claimsRoot, requestedDay) {
  try {
    const days = await fs.readdir(claimsRoot, { withFileTypes: true });
    const cutoff = Date.now() - PRUNE_AFTER_DAYS * 24 * 60 * 60 * 1000;
    for (const d of days) {
      if (d.name === requestedDay || !d.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(d.name)) continue;
      const dayMs = Date.parse(`${d.name}T00:00:00Z`);
      if (Number.isNaN(dayMs) || dayMs >= cutoff) continue;
      await fs.rm(path.join(claimsRoot, d.name), { recursive: true, force: true });
    }
  } catch {
    // best-effort only
  }
}

function pad(n) {
  return String(n).padStart(3, "0");
}

// Claim `count` ids for `day` under `tasksRoot`. Never releases a claim. Returns the ids in
// ascending order. Throws if MAX_RETRIES_PER_ID is exhausted trying to land any single id
// (should only happen under pathological contention or a broken filesystem).
export async function claimTaskIds({ tasksRoot, day, count = 1 } = {}) {
  if (!tasksRoot) throw new Error("claimTaskIds requires tasksRoot");
  const d = day || todayUTC();
  const claimsRoot = path.join(tasksRoot, ".id-claims");
  const claimsDayDir = path.join(claimsRoot, d);
  await fs.mkdir(claimsDayDir, { recursive: true });

  // best-effort, non-blocking on the mint itself
  await pruneOldClaims(claimsRoot, d);

  const [diskMax, claimMax] = await Promise.all([
    maxOnDisk(tasksRoot, d),
    maxClaimed(claimsDayDir),
  ]);
  let cursor = Math.max(diskMax, claimMax);

  const ids = [];
  for (let i = 0; i < count; i++) {
    let claimed = false;
    for (let attempt = 0; attempt < MAX_RETRIES_PER_ID; attempt++) {
      cursor += 1;
      const candidate = pad(cursor);
      try {
        await fs.mkdir(path.join(claimsDayDir, candidate));
        ids.push(`tsk-${d}-${candidate}`);
        claimed = true;
        break;
      } catch (err) {
        if (err && err.code === "EEXIST") continue; // someone else holds this NNN, try next
        throw err;
      }
    }
    if (!claimed) {
      throw new Error(
        `mint-task-id: exhausted ${MAX_RETRIES_PER_ID} retries claiming an id for ${d} (started at cursor ${cursor - MAX_RETRIES_PER_ID})`
      );
    }
  }
  return ids;
}

// Preview-only variant for --dry-run callers: computes what WOULD be minted without
// claiming anything, so a dry run never burns numbers.
export async function previewTaskIds({ tasksRoot, day, count = 1 } = {}) {
  if (!tasksRoot) throw new Error("previewTaskIds requires tasksRoot");
  const d = day || todayUTC();
  const claimsDayDir = path.join(tasksRoot, ".id-claims", d);
  const [diskMax, claimMax] = await Promise.all([
    maxOnDisk(tasksRoot, d),
    maxClaimed(claimsDayDir),
  ]);
  let cursor = Math.max(diskMax, claimMax);
  const ids = [];
  for (let i = 0; i < count; i++) {
    cursor += 1;
    ids.push(`tsk-${d}-${pad(cursor)}`);
  }
  return ids;
}

// CLI entry point. Only runs when this file is executed directly, not when imported.
async function main() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const argv = process.argv.slice(2);
  let day = null;
  let count = 1;
  let tasksRootArg = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--day") {
      day = argv[++i];
    } else if (a === "--count") {
      count = parseInt(argv[++i], 10);
      if (!Number.isInteger(count) || count < 1) {
        console.error("--count requires a positive integer");
        process.exit(2);
      }
    } else if (a === "--tasks-root") {
      tasksRootArg = argv[++i];
    } else {
      console.error(`unrecognized argument: ${a}`);
      process.exit(2);
    }
  }
  const tasksRoot = tasksRootArg
    ? path.resolve(tasksRootArg)
    : path.resolve(here, "..", "tasks");

  try {
    const ids = await claimTaskIds({ tasksRoot, day, count });
    for (const id of ids) console.log(id);
  } catch (err) {
    console.error(String(err && err.message ? err.message : err));
    process.exit(1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await main();
}
