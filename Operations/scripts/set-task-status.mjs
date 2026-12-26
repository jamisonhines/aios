#!/usr/bin/env node
// Flip a task's status and move its file to the matching folder.
// Usage: node set-task-status.mjs <task-file-path> <open|in-progress|done|cancelled> [vaultRoot]
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTaskStatus } from "./lib/vault.mjs";

const [, , taskArg, status, rootArg] = process.argv;
const VALID = ["open", "in-progress", "done", "cancelled"];
if (!taskArg || !VALID.includes(status)) {
  console.error("usage: set-task-status.mjs <task-file> <open|in-progress|done|cancelled> [vaultRoot]");
  process.exit(2);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const vaultRoot = rootArg || path.resolve(here, "..", "..");
const taskPath = path.isAbsolute(taskArg) ? taskArg : path.join(vaultRoot, taskArg);
const dest = await setTaskStatus(vaultRoot, taskPath, status, new Date());
console.error(`${path.basename(taskPath)} -> ${status}  (${dest})`);
