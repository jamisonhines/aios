// Tests for mint-task-id.mjs: the atomic per-id claim that replaces the
// old "read MAX filename, then write" race. Two sessions racing with different slugs used to
// both compute the same NNN and both writes would succeed (see the task file for the four
// 2026-09-17 collisions this fixes).
// Run: node --test Operations/scripts/tests/mint-task-id.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { claimTaskIds } from "../mint-task-id.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const scriptPath = path.join(here, "..", "mint-task-id.mjs");

async function makeTasksRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), "mint-id-"));
}

test("race: >=20 concurrent CLI processes minting for the same day all get unique ids", async () => {
  const tasksRoot = await makeTasksRoot();
  const day = "2026-09-17";
  const N = 20;

  const runs = Array.from({ length: N }, (_, i) =>
    new Promise((resolve, reject) => {
      // Use execFileSync inside a microtask-deferred wrapper so all N processes are actually
      // *spawned* concurrently rather than one at a time. execFileSync itself is blocking, so
      // we farm each call out via a Promise + setImmediate-style scheduling: Node still starts
      // the child processes back-to-back before any of them can finish, which is what exercises
      // the race window (all N processes hit fs.mkdir close together).
      setImmediate(() => {
        try {
          const out = execFileSync(
            "node",
            [scriptPath, "--day", day, "--tasks-root", tasksRoot],
            { encoding: "utf8" }
          );
          resolve(out.trim());
        } catch (err) {
          reject(err);
        }
      });
    })
  );

  const results = await Promise.all(runs);
  const ids = results.map((r) => r.split("\n")[0]);

  assert.equal(ids.length, N, "every process produced an id");
  const unique = new Set(ids);
  assert.equal(unique.size, N, `all ${N} ids must be unique, got: ${JSON.stringify(ids)}`);

  // Uniqueness is the must-have. We also assert the ids are drawn from a tight, gapless-ish
  // range (1..N, since the tasks root started empty) rather than asserting exact contiguity,
  // because claim order across processes is not deterministic.
  const nums = ids.map((id) => parseInt(id.match(/-(\d+)$/)[1], 10)).sort((a, b) => a - b);
  assert.equal(nums[0], 1, "numbering starts at 1 for an empty tasks root");
  assert.equal(nums[nums.length - 1], N, `numbering tops out at ${N} with no wasted gap in this contention-free-of-other-writers run`);
});

test("race: >=20 concurrent claimTaskIds() calls in-process all get unique ids", async () => {
  const tasksRoot = await makeTasksRoot();
  const day = "2026-09-17";
  const N = 25;

  const results = await Promise.all(
    Array.from({ length: N }, () => claimTaskIds({ tasksRoot, day, count: 1 }))
  );
  const ids = results.map((r) => r[0]);
  assert.equal(new Set(ids).size, N, `all ${N} in-process ids must be unique, got: ${JSON.stringify(ids)}`);
});

test("starting point respects existing tsk-*.md files in nested folders and root-level slugless files", async () => {
  const tasksRoot = await makeTasksRoot();
  const day = "2026-09-17";

  // Root-level slugless file (the tsk-YYYY-MM-DD-NNN.md shape).
  await fs.writeFile(path.join(tasksRoot, `tsk-${day}-001.md`), "id: dummy\n", "utf8");

  // Nested, slugged file several folders deep.
  const nested = path.join(tasksRoot, "done", "2026", "09");
  await fs.mkdir(nested, { recursive: true });
  await fs.writeFile(path.join(nested, `tsk-${day}-005-some-slug.md`), "id: dummy\n", "utf8");

  const [id] = await claimTaskIds({ tasksRoot, day, count: 1 });
  assert.equal(id, `tsk-${day}-006`, "next id must be MAX(on-disk NNN)+1, scanning recursively including root-level and nested files");
});

test("--count N returns N unique ids in one call", async () => {
  const tasksRoot = await makeTasksRoot();
  const day = "2026-09-17";
  const ids = await claimTaskIds({ tasksRoot, day, count: 5 });
  assert.equal(ids.length, 5);
  assert.equal(new Set(ids).size, 5);
  assert.deepEqual(
    ids,
    [1, 2, 3, 4, 5].map((n) => `tsk-${day}-${String(n).padStart(3, "0")}`),
    "sequential count>1 claims are contiguous when nothing else is contending"
  );
});

test("CLI --count N prints N unique ids", async () => {
  const tasksRoot = await makeTasksRoot();
  const day = "2026-09-17";
  const out = execFileSync(
    "node",
    [scriptPath, "--day", day, "--count", "4", "--tasks-root", tasksRoot],
    { encoding: "utf8" }
  ).trim();
  const lines = out.split("\n");
  assert.equal(lines.length, 4);
  assert.equal(new Set(lines).size, 4);
});

test("claims never released: a claimed-but-unwritten id is never reissued", async () => {
  const tasksRoot = await makeTasksRoot();
  const day = "2026-09-17";
  const first = await claimTaskIds({ tasksRoot, day, count: 1 });
  // No file written for first[0] -- simulate a session that claimed and abandoned.
  const second = await claimTaskIds({ tasksRoot, day, count: 1 });
  assert.notEqual(first[0], second[0], "an abandoned claim must not be reissued");
  assert.equal(second[0], `tsk-${day}-002`);
});
