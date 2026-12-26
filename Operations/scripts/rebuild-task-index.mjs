#!/usr/bin/env node
// Rebuild Operations/tasks/INDEX.md from the task files. Deterministic replacement for the
// manual steps in SOP-rebuild-task-index. Usage: node rebuild-task-index.mjs [vaultRoot]
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readTasks, buildIndex } from "./lib/vault.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const vaultRoot = process.argv[2] || path.resolve(here, "..", "..");
const tasksRoot = path.join(vaultRoot, "Operations", "tasks");

const tasks = await readTasks(tasksRoot);
const sourceTimes = await Promise.all(tasks.map(async task => (await fs.stat(task.path)).mtimeMs));
const newestSource = Math.max(0, ...sourceTimes);
const now = new Date();
const text = buildIndex(tasks, now).replace(/^_Last rebuilt: [^\n]*_$/m, `_Last rebuilt: ${now.toISOString()}_`);
const indexPath = path.join(tasksRoot, "INDEX.md");
const next = text.endsWith("\n") ? text : text + "\n";
let previous = "";
try { previous = await fs.readFile(indexPath, "utf8"); }
catch (error) { if (error.code !== "ENOENT") throw error; }
// Keep a fresh derived index stable, but acknowledge body-only source edits for the SOP.
const withoutStamp = value => value.replace(/^_Last rebuilt: [^\n]*_$/m, "_Last rebuilt:_");
const indexedAt = Date.parse(previous.match(/^_Last rebuilt: (.+)_$/m)?.[1] || "");
let indexMtime = 0;
try { indexMtime = (await fs.stat(indexPath)).mtimeMs; }
catch (error) { if (error.code !== "ENOENT") throw error; }
const sourceIsNewer = tasks.length > 0 && (!Number.isFinite(indexedAt) || newestSource > indexedAt || newestSource > indexMtime);
if (withoutStamp(previous) !== withoutStamp(next) || sourceIsNewer) await fs.writeFile(indexPath, next, "utf8");

const n = (s) => tasks.filter((t) => t.status === s).length;
console.error(`rebuilt INDEX.md: ${n("open")} open, ${n("in-progress")} in-progress, ${tasks.length} total`);
