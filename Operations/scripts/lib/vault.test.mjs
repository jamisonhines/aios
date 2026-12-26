// Tests for the vault library (Phase 1: task parsing + index formatting).
// Run: node Operations/scripts/lib/vault.test.mjs
import assert from "node:assert";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  frontmatterBlock,
  fmScalar,
  inferStatusFromPath,
  readTasks,
  buildIndex,
  readProjects,
  detectDrift,
  resumeSnippet,
  buildLauncher,
  folderForStatus,
  setTaskStatus,
  slugify,
  extractPlanTasks,
  planSourceAnchor,
  parsePlanSource,
  dedupeBySource,
  buildTaskFile,
} from "./vault.mjs";

// --- frontmatterBlock ---
const doc = "---\nid: tsk-1\nstatus: open\n---\n\n# body\n";
assert.equal(frontmatterBlock(doc).includes("status: open"), true, "extracts fm block");
assert.equal(frontmatterBlock("no frontmatter here"), "", "no fm -> empty");

// --- fmScalar ---
const fm = 'id: tsk-1\ntitle: "Fix the thing"\nstatus: open\nproject: acme\npriority: 2\nblocked_reason: null\nupdated: 2026-06-16T10:00:00Z\n';
assert.equal(fmScalar(fm, "title"), "Fix the thing", "strips quotes");
assert.equal(fmScalar(fm, "project"), "acme", "plain scalar");
assert.equal(fmScalar(fm, "priority"), "2", "numeric as string");
assert.equal(fmScalar(fm, "blocked_reason"), null, "literal null -> null");
assert.equal(fmScalar(fm, "missing"), null, "absent -> null");

// --- inferStatusFromPath ---
assert.equal(inferStatusFromPath("Operations/tasks/done/2026/06/tsk-x.md"), "done", "done path");
assert.equal(inferStatusFromPath("Operations/tasks/in-progress/tsk-x.md"), "in-progress", "wip path");
assert.equal(inferStatusFromPath("Operations/tasks/cancelled/2026/06/tsk-x.md"), "cancelled", "cancelled path");
assert.equal(inferStatusFromPath("Operations/tasks/open/tsk-x.md"), "open", "default open");

// --- buildIndex (pure formatter, fixed clock) ---
const now = new Date("2026-06-16T12:00:00Z");
const T = (over) => Object.assign({
  path: "", base: "tsk-x", id: "tsk-x", title: "t", status: "open", priority: 3,
  assignee: "unassigned", project: null, created: "2026-06-01T00:00:00Z",
  updated: "2026-06-01T00:00:00Z", blockedReason: null,
}, over);
const tasks = [
  T({ base: "tsk-a", priority: 1, status: "open" }),
  T({ base: "tsk-b", priority: 3, status: "open" }),
  T({ base: "tsk-c", status: "in-progress", blockedReason: "waiting on keys", updated: "2026-06-15T00:00:00Z" }),
  T({ base: "tsk-d", status: "done", updated: "2026-06-14T00:00:00Z" }),         // recent + this month
  T({ base: "tsk-e", status: "done", updated: "2026-05-20T00:00:00Z" }),         // not this month, not recent
  T({ base: "tsk-f", status: "cancelled", updated: "2026-06-10T00:00:00Z" }),
  T({ base: "tsk-g", priority: null, status: "open" }),                          // unprioritized
];
const idx = buildIndex(tasks, now);
assert.match(idx, /- Open: 3/, "open count");
assert.match(idx, /- In progress: 1 \(1 blocked\)/, "wip + blocked count");
assert.match(idx, /- Done \(this month\): 1/, "done this month");
assert.match(idx, /- Cancelled \(this month\): 1/, "cancelled this month");
assert.match(idx, /### Priority 1 - urgent/, "p1 bucket");
assert.match(idx, /### Unprioritized/, "unprioritized bucket");
assert.match(idx, /\[\[tsk-c\]\].*BLOCKED: waiting on keys/, "blocked callout in wip");
assert.match(idx, /## Recently closed \(last 7 days\)/, "recent section");
assert.match(idx, /\[\[tsk-d\]\] - done 2026-06-14/, "recent closed lists tsk-d");
assert.equal(idx.includes("tsk-e"), false, "old done not in recently-closed");

// --- readTasks (temp dir) ---
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "vault-test-"));
await fs.mkdir(path.join(tmp, "open"), { recursive: true });
await fs.mkdir(path.join(tmp, "done", "2026", "06"), { recursive: true });
await fs.writeFile(path.join(tmp, "open", "tsk-2026-06-16-001-alpha.md"),
  "---\nid: tsk-2026-06-16-001\ntitle: Alpha\nstatus: open\nproject: acme\npriority: 2\nassignee: web-builder\ncreated: 2026-06-16T00:00:00Z\nupdated: 2026-06-16T00:00:00Z\n---\n# Alpha\n");
await fs.writeFile(path.join(tmp, "done", "2026", "06", "tsk-2026-06-15-001-beta.md"),
  "---\nid: tsk-2026-06-15-001\ntitle: Beta\nstatus: done\nproject: acme\nassignee: web-builder\ncreated: 2026-06-15T00:00:00Z\nupdated: 2026-06-15T00:00:00Z\n---\n# Beta\n");
await fs.writeFile(path.join(tmp, "open", "notes.md"), "not a task\n"); // ignored: no tsk- prefix
const read = await readTasks(tmp);
assert.equal(read.length, 2, "reads 2 tsk- files, ignores notes.md");
const alpha = read.find((t) => t.base === "tsk-2026-06-16-001-alpha");
assert.equal(alpha.title, "Alpha", "parsed title");
assert.equal(alpha.project, "acme", "parsed project");
assert.equal(alpha.priority, 2, "parsed numeric priority");
assert.equal(alpha.assignee, "web-builder", "parsed assignee");
const beta = read.find((t) => t.base === "tsk-2026-06-15-001-beta");
assert.equal(beta.status, "done", "done status parsed");
await fs.rm(tmp, { recursive: true, force: true });

// --- detectDrift (rules 1-5) ---
const dnow = new Date("2026-06-17T00:00:00Z");
const P = (slug, status, hasPlan = false) => ({ slug, name: slug, status, path: "", hasPlan });
const tk = (project, status, updated) => ({
  project, status, updated, base: project + "-" + status, title: "t",
});
const projects = [
  P("alpha", "active"),                 // rule 1: active, no tasks
  P("bravo", "planning", true),         // rule 2: planning + plan + no tasks
  P("charlie", "active"),               // rule 3: stale (old task)
  P("delta", "active"),                 // rule 4: all done but active
  P("echo", "done"),                    // rule 5: done but open task remains
  P("foxtrot", "active"),               // healthy: a recent open task, no flag
  P("golf", "planning", false),         // planning, no plan doc, no tasks: NOT flagged
];
const dtasks = [
  tk("charlie", "open", "2026-05-01T00:00:00Z"),     // 47 days old -> stale
  tk("delta", "done", "2026-06-16T00:00:00Z"),
  tk("echo", "open", "2026-06-16T00:00:00Z"),
  tk("foxtrot", "open", "2026-06-16T00:00:00Z"),     // fresh -> no stale flag
];
const findings = detectDrift(projects, dtasks, dnow, 14);
const ruleFor = (slug) => findings.filter((f) => f.project === slug).map((f) => f.rule);
assert.deepEqual(ruleFor("alpha"), ["active-empty"], "rule 1 active-empty");
assert.deepEqual(ruleFor("bravo"), ["planned-not-decomposed"], "rule 2 planned-not-decomposed");
assert.ok(ruleFor("charlie").includes("stale"), "rule 3 stale");
assert.ok(ruleFor("delta").includes("looks-finished"), "rule 4 looks-finished");
assert.deepEqual(ruleFor("echo"), ["closed-with-open"], "rule 5 closed-with-open");
assert.deepEqual(ruleFor("foxtrot"), [], "healthy project: no findings");
assert.deepEqual(ruleFor("golf"), [], "planning without plan doc: not flagged");

// --- detectDrift rule 6: orphaned-from-plan ---
const planMap = new Map([["docs/p.md", new Set(["task-1", "task-2"])]]);
const o_projects = [P("oscar", "active")];
const o_tasks = [
  { project: "oscar", status: "open", updated: "2026-06-16T00:00:00Z", base: "tsk-live", source: "plan:docs/p.md#task-2" },     // anchor still exists
  { project: "oscar", status: "open", updated: "2026-06-16T00:00:00Z", base: "tsk-orphan", source: "plan:docs/p.md#task-9" },   // anchor gone -> flag
  { project: "oscar", status: "done", updated: "2026-06-16T00:00:00Z", base: "tsk-donegone", source: "plan:docs/p.md#task-8" }, // gone but done -> skip
  { project: "oscar", status: "open", updated: "2026-06-16T00:00:00Z", base: "tsk-unloaded", source: "plan:docs/other.md#task-3" }, // plan not in map -> skip
  { project: "oscar", status: "open", updated: "2026-06-16T00:00:00Z", base: "tsk-manual", source: "manual" },                  // not a plan source -> skip
];
const o_find = detectDrift(o_projects, o_tasks, dnow, 14, planMap).filter((f) => f.rule === "orphaned-from-plan");
assert.equal(o_find.length, 1, "exactly one live orphan with a loaded plan is flagged");
assert.equal(o_find[0].message.includes("tsk-orphan"), true, "finding names the orphan task");
assert.equal(o_find[0].message.includes("task-9"), true, "message names the missing anchor");
assert.equal(o_find[0].message.includes("docs/p.md"), true, "message names the plan path");
assert.equal(o_find[0].project, "oscar", "finding carries the project");
assert.equal(o_find[0].action, "cancel the task or restore the plan step", "finding action matches spec");

// backward compatible: omitting planAnchors yields no rule-6 findings
const o_none = detectDrift(o_projects, o_tasks, dnow, 14).filter((f) => f.rule === "orphaned-from-plan");
assert.equal(o_none.length, 0, "no planAnchors map -> no rule 6 findings");

// --- resumeSnippet ---
const hub = "---\nname: Acme\nstatus: active\n---\n\n# Acme\n\n## Why this matters\nbecause.\n\n## Current state / resume here\n\n- 4 lesson pages on new template, uncommitted\n- next: wire headshots\n\n## Key files\n- stuff\n";
assert.equal(resumeSnippet(hub), "4 lesson pages on new template, uncommitted", "first real resume line");
const hubPlaceholder = "## Current state / resume here\n\nWhere the project stands today and the one thing to do next.\n\n## Key files\n";
assert.equal(resumeSnippet(hubPlaceholder), null, "template placeholder ignored");
assert.equal(resumeSnippet("no section here"), null, "no section -> null");

// --- buildLauncher ---
const launcher = buildLauncher([
  { name: "Acme", slug: "acme", state: "4 pages uncommitted", hubPath: "Projects/acme/acme.md", open: 32, wip: 1 },
  { name: "Ops App", slug: "ops", state: null, hubPath: "Projects/ops/ops.md", open: 3, wip: 0 },
]);
assert.match(launcher, /## Acme \(acme\)/, "launcher lists Acme");
assert.match(launcher, /state: 4 pages uncommitted/, "launcher state line");
assert.match(launcher, /resume: Projects\/acme\/acme\.md/, "launcher resume path");
assert.match(launcher, /## Ops App \(ops\)/, "launcher lists ops");
assert.match(launcher, /read the hub/, "null state falls back to read-the-hub");

// --- folderForStatus ---
assert.equal(folderForStatus("in-progress", "2026", "06"), "Operations/tasks/in-progress", "wip folder");
assert.equal(folderForStatus("open", "2026", "06"), "Operations/tasks/open", "open folder");
assert.equal(folderForStatus("done", "2026", "06"), "Operations/tasks/done/2026/06", "done folder dated");
assert.equal(folderForStatus("cancelled", "2026", "06"), "Operations/tasks/cancelled/2026/06", "cancelled folder dated");

// --- setTaskStatus (temp dir) ---
const tmp2 = await fs.mkdtemp(path.join(os.tmpdir(), "vault-set-"));
const tasksRoot2 = path.join(tmp2, "Operations", "tasks");
await fs.mkdir(path.join(tasksRoot2, "open"), { recursive: true });
const src = path.join(tasksRoot2, "open", "tsk-2026-06-17-001-demo.md");
await fs.writeFile(src, "---\nid: tsk-2026-06-17-001\ntitle: Demo\nstatus: open\nproject: acme\ncreated: 2026-06-17T00:00:00Z\nupdated: 2026-06-17T00:00:00Z\n---\n# Demo\n");
const moved = await setTaskStatus(tmp2, src, "done", new Date("2026-06-17T08:00:00Z"));
assert.ok(moved.includes("/done/2026/06/"), "moved into done/2026/06");
const movedContent = await fs.readFile(moved, "utf8");
assert.match(movedContent, /status: done/, "frontmatter status updated");
assert.match(movedContent, /updated: 2026-06-17T08:00:00Z/, "updated stamp bumped");
assert.equal((await fs.readdir(path.join(tasksRoot2, "open"))).length, 0, "source removed from open");
await fs.rm(tmp2, { recursive: true, force: true });

// --- slugify ---
assert.equal(slugify("Build the Widget!"), "build-the-widget", "lowercase + hyphenate");
assert.equal(slugify("  Trailing --- and  spaces  "), "trailing-and-spaces", "trim and collapse");
assert.equal(slugify("a".repeat(80)).length <= 50, true, "capped at 50 chars");
assert.equal(slugify("ends-with-hyphen-"), "ends-with-hyphen", "no trailing hyphen");

// --- extractPlanTasks (h2 and h3 "Task N:" headings) ---
const planText = [
  "# Some Plan",
  "## File Structure",          // not a task heading
  "## Task 1: Config dials",
  "### Task 2: The parser (test-first)",
  "#### 2a: a sub-step",        // not matched: no "Task <n>:"
  "## Self-Review",             // not a task heading
].join("\n");
const extracted = extractPlanTasks(planText);
assert.equal(extracted.length, 2, "matches exactly the two Task headings");
assert.deepEqual(extracted[0], { n: 1, anchor: "task-1", title: "Config dials" }, "h2 task parsed");
assert.deepEqual(extracted[1], { n: 2, anchor: "task-2", title: "The parser (test-first)" }, "h3 task parsed, title kept");

// --- planSourceAnchor / parsePlanSource round-trip ---
const srcAnchor = planSourceAnchor("docs/superpowers/plans/p.md", "task-3");
assert.equal(srcAnchor, "plan:docs/superpowers/plans/p.md#task-3", "source string format");
assert.deepEqual(parsePlanSource(srcAnchor), { planPath: "docs/superpowers/plans/p.md", anchor: "task-3" }, "parses back");
assert.equal(parsePlanSource("manual"), null, "non-plan source -> null");
assert.equal(parsePlanSource(null), null, "null source -> null");

// --- dedupeBySource ---
const cands = [
  { source: "plan:p.md#task-1", title: "one" },
  { source: "plan:p.md#task-2", title: "two" },
];
const existing = [{ source: "plan:p.md#task-1" }, { source: "manual" }, { source: null }];
const split = dedupeBySource(cands, existing);
assert.equal(split.toCreate.length, 1, "only the new anchor is created");
assert.equal(split.toCreate[0].source, "plan:p.md#task-2", "task-2 is new");
assert.equal(split.skipped.length, 1, "task-1 already exists -> skipped");

// --- readTasks now parses source ---
const tmpS = await fs.mkdtemp(path.join(os.tmpdir(), "vault-src-"));
await fs.mkdir(path.join(tmpS, "open"), { recursive: true });
await fs.writeFile(path.join(tmpS, "open", "tsk-2026-06-17-099-srctest.md"),
  "---\nid: tsk-2026-06-17-099\ntitle: Src\nstatus: open\nproject: demo\nsource: plan:docs/p.md#task-4\ncreated: 2026-06-17T00:00:00Z\nupdated: 2026-06-17T00:00:00Z\n---\n# Src\n");
const readS = await readTasks(tmpS);
assert.equal(readS[0].source, "plan:docs/p.md#task-4", "readTasks parses source");
await fs.rm(tmpS, { recursive: true, force: true });

// --- buildTaskFile ---
const tf = buildTaskFile({
  id: "tsk-2026-06-17-010",
  title: "Build the widget",
  project: "demo",
  phase: "Phase 1",
  source: "plan:docs/p.md#task-3",
  priority: 2,
  planWikilink: "2026-06-17-demo-plan",
  linkedSessionLogs: ["2026-06-17-12-00_dispatch_demo"],
}, new Date("2026-06-17T09:00:00Z"));
assert.match(tf, /^---\n/, "starts with frontmatter fence");
assert.match(tf, /^id: tsk-2026-06-17-010$/m, "id line");
assert.match(tf, /^title: "Build the widget"$/m, "quoted title");
assert.match(tf, /^status: open$/m, "status open");
assert.match(tf, /^project: demo$/m, "project set");
assert.match(tf, /^phase: "Phase 1"$/m, "phase quoted");
assert.match(tf, /^priority: 2$/m, "priority passed through");
assert.match(tf, /^source: plan:docs\/p\.md#task-3$/m, "source anchor");
assert.match(tf, /^created: 2026-06-17T09:00:00Z$/m, "created stamp from now");
assert.match(tf, /^updated: 2026-06-17T09:00:00Z$/m, "updated stamp from now");
for (const k of ["linked_sops","linked_workflows","linked_guidelines","linked_my_life","linked_session_logs","linked_journal_entries","linked_deliverables"]) {
  assert.match(tf, new RegExp("^" + k + ":", "m"), k + " present (validator needs all seven)");
}
assert.match(tf, /^linked_session_logs:\n {2}- 2026-06-17-12-00_dispatch_demo$/m, "session log populated as a list");
assert.match(tf, /## What this is/, "body has What this is");
assert.match(tf, /\[\[2026-06-17-demo-plan\]\]/, "plan wikilink in Context section");
assert.match(tf, /## Updates/, "body has Updates");
assert.match(tf, /## Success criteria/, "body has Success criteria");
assert.match(tf, /## Outcome/, "body has Outcome");

// defaults: null phase, default priority, empty session logs render as []
const tf2 = buildTaskFile({ id: "tsk-x", title: "T", project: "demo", source: "plan:p.md#task-1" }, new Date("2026-06-17T09:00:00Z"));
assert.match(tf2, /^phase: null$/m, "absent phase renders null");
assert.match(tf2, /^priority: 3$/m, "default priority 3");
assert.match(tf2, /^linked_session_logs: \[\]$/m, "no logs -> empty array");
assert.match(tf2, /^assignee: unassigned$/m, "default assignee");

console.log("vault: all assertions passed");
