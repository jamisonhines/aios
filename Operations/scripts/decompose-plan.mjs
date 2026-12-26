#!/usr/bin/env node
// Plan-to-task bridge. Turns a plan's "## Task N:" / "### Task N:" headings into lightweight,
// validator-clean task files, idempotently (dedup by the source anchor plan:<relpath>#task-N).
// Usage: node decompose-plan.mjs <plan-path> <project-slug> [--phase "<name>"] [--dry-run] [--root <vaultRoot>]
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  readTasks,
  extractPlanTasks,
  planSourceAnchor,
  dedupeBySource,
  slugify,
  buildTaskFile,
  buildIndex,
} from "./lib/vault.mjs";
import { claimTaskIds, previewTaskIds } from "./mint-task-id.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const positionals = [];
let phase = null;
let dryRun = false;
let rootArg = null;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--dry-run") dryRun = true;
  else if (a === "--phase") {
    phase = argv[++i];
    if (phase === undefined || phase.startsWith("--")) { console.error("--phase requires a value"); process.exit(2); }
  } else if (a === "--root") {
    rootArg = argv[++i];
    if (rootArg === undefined || rootArg.startsWith("--")) { console.error("--root requires a value"); process.exit(2); }
  } else positionals.push(a);
}
const [planArg, projectSlug] = positionals;
if (!planArg || !projectSlug) {
  console.error('usage: decompose-plan.mjs <plan-path> <project-slug> [--phase "<name>"] [--dry-run] [--root <vaultRoot>]');
  process.exit(2);
}

const vaultRoot = rootArg || path.resolve(here, "..", "..");
const planAbs = path.isAbsolute(planArg) ? planArg : path.resolve(vaultRoot, planArg);
const planRel = path.relative(vaultRoot, planAbs);
const tasksRoot = path.join(vaultRoot, "Operations", "tasks");
const now = new Date();
const today = now.toISOString().slice(0, 10);

const planContent = await fs.readFile(planAbs, "utf8");
const planWikilink = path.basename(planAbs, ".md");
const steps = extractPlanTasks(planContent);
if (steps.length === 0) {
  console.error(`no "## Task N:" or "### Task N:" headings found in ${planRel}`);
  process.exit(1);
}

const candidates = steps.map((s) => ({
  title: s.title,
  source: planSourceAnchor(planRel, s.anchor),
}));

const existing = await readTasks(tasksRoot);
const { toCreate, skipped } = dedupeBySource(candidates, existing);

// Ids come from the atomic claim minter, not a local max-then-increment
// loop: the old in-process loop was itself race-safe against ITS OWN writes, but raced against
// any OTHER session (an agent following SOP-create-task, another decompose-plan run) computing
// the same MAX at the same time. mint-task-id.mjs's fs.mkdir claim is the cross-process guard.
if (dryRun) {
  // Dry run must never burn claimed numbers: preview only, no claim directories created.
  const previewIds = await previewTaskIds({ tasksRoot, day: today, count: toCreate.length });
  const planned = toCreate.map((c, i) => ({
    id: previewIds[i],
    filename: `${previewIds[i]}-${slugify(c.title)}.md`,
    ...c,
  }));
  console.log(`DRY RUN: ${planRel} -> project ${projectSlug}${phase ? ` (phase "${phase}")` : ""}`);
  console.log(`would create ${planned.length}, skip ${skipped.length} (already present); ids previewed, not claimed:`);
  for (const p of planned) console.log(`  + ${p.filename}  [${p.source}]`);
  for (const s of skipped) console.log(`  = ${s.source}`);
  process.exit(0);
}

const claimedIds = await claimTaskIds({ tasksRoot, day: today, count: toCreate.length });
const planned = toCreate.map((c, i) => ({
  id: claimedIds[i],
  filename: `${claimedIds[i]}-${slugify(c.title)}.md`,
  ...c,
}));

const openDir = path.join(tasksRoot, "open");
await fs.mkdir(openDir, { recursive: true });
for (const p of planned) {
  const body = buildTaskFile({
    id: p.id,
    title: p.title,
    project: projectSlug,
    phase,
    source: p.source,
    planWikilink,
  }, now);
  await fs.writeFile(path.join(openDir, p.filename), body, "utf8");
}

// Rebuild the index from the new on-disk state.
const after = await readTasks(tasksRoot);
const indexText = buildIndex(after, now);
await fs.writeFile(path.join(tasksRoot, "INDEX.md"), indexText.endsWith("\n") ? indexText : indexText + "\n", "utf8");

console.log(`created ${planned.length}, skipped ${skipped.length} (already present); index rebuilt`);
for (const p of planned) console.log(`  + ${p.filename}`);
