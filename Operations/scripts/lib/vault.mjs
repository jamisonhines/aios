// Vault library for the AIOS task system. Node, no dependencies. Phase 1: task parsing
// and INDEX.md formatting. Phase 2 extends this with project readers and drift rules.
// Frontmatter parsing is line-based on the simple scalar/array frontmatter our files use,
// not a full YAML parser (intentional: zero deps, predictable).
import { promises as fs } from "node:fs";
import path from "node:path";

// The raw text between the first two `---` fences, or "" when there is no frontmatter.
export function frontmatterBlock(content) {
  const m = content.match(/^---\n([\s\S]*?)\n---/);
  return m ? m[1] : "";
}

// One scalar field from a frontmatter block. Strips surrounding quotes. Returns null when
// the field is absent, empty, or the literal "null".
export function fmScalar(fmText, key) {
  const re = new RegExp("^" + key + ":\\s*(.*)$", "m");
  const m = fmText.match(re);
  if (!m) return null;
  const v = m[1].trim().replace(/^["']|["']$/g, "");
  if (v === "" || v === "null") return null;
  return v;
}

// Status inferred from the folder when frontmatter omits it (mirrors the dashboard plugin).
export function inferStatusFromPath(p) {
  if (p.includes("/done/")) return "done";
  if (p.includes("/cancelled/")) return "cancelled";
  if (p.includes("/in-progress/")) return "in-progress";
  return "open";
}

// Recursively collect file paths under dir that satisfy pred. Missing dir -> [].
export async function walk(dir, pred) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p, pred)));
    else if (pred(p)) out.push(p);
  }
  return out;
}

// Read every tsk-*.md under tasksRoot into structured records.
export async function readTasks(tasksRoot) {
  const files = await walk(tasksRoot, (p) => /(^|\/)tsk-[^/]*\.md$/.test(p));
  const out = [];
  for (const file of files) {
    const content = await fs.readFile(file, "utf8");
    const fm = frontmatterBlock(content);
    const base = path.basename(file, ".md");
    const priRaw = fmScalar(fm, "priority");
    const pri = priRaw == null ? null : Number(priRaw);
    out.push({
      path: file,
      base,
      id: fmScalar(fm, "id") || base,
      title: fmScalar(fm, "title") || base,
      status: fmScalar(fm, "status") || inferStatusFromPath(file),
      priority: Number.isNaN(pri) ? null : pri,
      assignee: fmScalar(fm, "assignee") || "unassigned",
      project: fmScalar(fm, "project"),
      created: fmScalar(fm, "created"),
      updated: fmScalar(fm, "updated"),
      blockedReason: fmScalar(fm, "blocked_reason"),
      source: fmScalar(fm, "source"),
    });
  }
  return out;
}

// Format INDEX.md from task records. Pure: the clock is passed in so it is testable.
export function buildIndex(tasks, now) {
  const iso = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const ym = iso.slice(0, 7);
  const open = tasks.filter((t) => t.status === "open");
  const wip = tasks.filter((t) => t.status === "in-progress");
  const blocked = wip.filter((t) => t.blockedReason);
  const doneMonth = tasks.filter((t) => t.status === "done" && (t.updated || "").slice(0, 7) === ym);
  const cancMonth = tasks.filter((t) => t.status === "cancelled" && (t.updated || "").slice(0, 7) === ym);

  const byCreated = (a, b) =>
    (a.created || "").localeCompare(b.created || "") || a.base.localeCompare(b.base);
  const line = (t, tail) => `- [[${t.base}]] - ${t.title} - assignee: ${t.assignee} - ${tail}`;

  const L = [];
  L.push("# Tasks Index", "");
  L.push("_Auto-generated. Do not edit by hand. Run `node Operations/scripts/rebuild-task-index.mjs` to regenerate._", "");
  L.push(`_Last rebuilt: ${iso}_`, "");
  L.push("## Summary");
  L.push(`- Open: ${open.length}`);
  L.push(`- In progress: ${wip.length} (${blocked.length} blocked)`);
  L.push(`- Done (this month): ${doneMonth.length}`);
  L.push(`- Cancelled (this month): ${cancMonth.length}`, "");

  L.push(`## Open (${open.length})`, "");
  const buckets = [
    [1, "### Priority 1 - urgent"],
    [2, "### Priority 2 - high"],
    [3, "### Priority 3 - normal"],
    [4, "### Priority 4 - low"],
  ];
  for (const [p, label] of buckets) {
    const inB = open.filter((t) => t.priority === p).sort(byCreated);
    if (inB.length === 0) continue;
    L.push(label);
    for (const t of inB) L.push(line(t, `created ${(t.created || "").slice(0, 10)}`));
    L.push("");
  }
  const unp = open.filter((t) => ![1, 2, 3, 4].includes(t.priority)).sort(byCreated);
  if (unp.length) {
    L.push("### Unprioritized");
    for (const t of unp) L.push(line(t, `created ${(t.created || "").slice(0, 10)}`));
    L.push("");
  }

  L.push(`## In progress (${wip.length})`);
  for (const t of wip.slice().sort(byCreated)) {
    const blk = t.blockedReason ? ` - BLOCKED: ${t.blockedReason}` : "";
    L.push(line(t, `updated ${(t.updated || "").slice(0, 10)}`) + blk);
  }
  L.push("");

  L.push("## By assignee");
  const active = tasks.filter((t) => t.status === "open" || t.status === "in-progress");
  const assignees = [...new Set(active.map((t) => t.assignee))].sort();
  for (const a of assignees) {
    const o = open.filter((t) => t.assignee === a).length;
    const w = wip.filter((t) => t.assignee === a).length;
    const bl = blocked.filter((t) => t.assignee === a).length;
    L.push(`- ${a}: ${o} open, ${w} in-progress (${bl} blocked)`);
  }
  L.push("");

  const cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const recent = tasks
    .filter((t) => t.status === "done" && t.updated && new Date(t.updated) >= cutoff)
    .sort((a, b) => (b.updated || "").localeCompare(a.updated || ""));
  L.push("## Recently closed (last 7 days)");
  if (recent.length === 0) L.push("- none");
  else for (const t of recent) L.push(`- [[${t.base}]] - done ${(t.updated || "").slice(0, 10)} (${t.assignee})`);
  L.push("");

  return L.join("\n");
}

// Read project hubs (Projects/<slug>/<slug>.md). hasPlan is true when the project folder
// holds a plan/design/spec doc other than the hub (used by the planned-not-decomposed rule).
export async function readProjects(projectsRoot) {
  let dirs;
  try {
    dirs = await fs.readdir(projectsRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const slug = d.name;
    const hubPath = path.join(projectsRoot, slug, slug + ".md");
    let content;
    try {
      content = await fs.readFile(hubPath, "utf8");
    } catch {
      continue;
    }
    const fm = frontmatterBlock(content);
    const docs = await walk(path.join(projectsRoot, slug), (p) => p.endsWith(".md"));
    const hasPlan = docs.some(
      (p) => /(plan|design|spec)/i.test(path.basename(p)) && path.basename(p) !== slug + ".md"
    );
    out.push({
      slug,
      name: fmScalar(fm, "name") || slug,
      status: fmScalar(fm, "status") || "active",
      path: hubPath,
      hasPlan,
    });
  }
  return out;
}

// Drift rules 1-5 (rule 6, orphaned-from-plan, lands in Phase 3 with the bridge). Pure:
// the clock and threshold are passed in. Returns findings: {project, rule, message, action}.
export function detectDrift(projects, tasks, now, staleDays = 14, planAnchors = new Map()) {
  const byProject = new Map();
  for (const t of tasks) {
    if (!t.project) continue;
    if (!byProject.has(t.project)) byProject.set(t.project, []);
    byProject.get(t.project).push(t);
  }
  const staleMs = staleDays * 24 * 60 * 60 * 1000;
  const findings = [];
  for (const p of projects) {
    const pts = byProject.get(p.slug) || [];
    const openish = pts.filter((t) => t.status === "open" || t.status === "in-progress");

    if (p.status === "done" || p.status === "archived") {
      if (openish.length > 0) {
        findings.push({
          project: p.slug,
          rule: "closed-with-open",
          message: `${p.name}: status ${p.status} but ${openish.length} open task(s) remain`,
          action: "close the tasks or reopen the project",
        });
      }
      continue;
    }

    const done = pts.filter((t) => t.status === "done");
    const nonCancelled = pts.filter((t) => t.status !== "cancelled");

    if (p.status === "active" && openish.length === 0) {
      findings.push({
        project: p.slug,
        rule: "active-empty",
        message: `${p.name}: active but 0 open/in-progress tasks`,
        action: "capture current work as tasks, or change status",
      });
    }
    if (p.status === "planning" && p.hasPlan && pts.length === 0) {
      findings.push({
        project: p.slug,
        rule: "planned-not-decomposed",
        message: `${p.name}: planned (has a plan doc) but 0 tasks`,
        action: "run the plan-to-task bridge",
      });
    }
    const newest = pts.map((t) => t.updated).filter(Boolean).sort().slice(-1)[0];
    if (openish.length > 0 && newest && now.getTime() - new Date(newest).getTime() > staleMs) {
      const days = Math.floor((now.getTime() - new Date(newest).getTime()) / 86400000);
      findings.push({
        project: p.slug,
        rule: "stale",
        message: `${p.name}: no task moved in ${days}d`,
        action: "reconcile: still active?",
      });
    }
    if (nonCancelled.length > 0 && done.length === nonCancelled.length && p.status !== "done") {
      findings.push({
        project: p.slug,
        rule: "looks-finished",
        message: `${p.name}: all ${done.length} task(s) done but status is ${p.status}`,
        action: "mark the project done?",
      });
    }
  }
  // Rule 6: a task whose plan anchor no longer exists in the plan. Only judged when the plan
  // is loaded into planAnchors; only flagged for live (open / in-progress) tasks. Detection
  // only: the agent or user cancels the task or restores the plan step.
  for (const t of tasks) {
    if (t.status === "done" || t.status === "cancelled") continue;
    const ps = parsePlanSource(t.source);
    if (!ps) continue;
    const set = planAnchors.get(ps.planPath);
    if (!set) continue; // plan not loaded (or missing) -> cannot judge, skip
    if (!set.has(ps.anchor)) {
      findings.push({
        project: t.project,
        rule: "orphaned-from-plan",
        message: `${t.base || t.id}: plan anchor ${ps.anchor} no longer in ${ps.planPath}`,
        action: "cancel the task or restore the plan step",
      });
    }
  }
  return findings;
}

// First meaningful line under "## Current state / resume here", skipping the template
// placeholder. Returns null when absent or only placeholder text.
export function resumeSnippet(hubContent) {
  const m = hubContent.match(/##\s*Current state[^\n]*\n([\s\S]*?)(?:\n##\s|\s*$)/i);
  if (!m) return null;
  for (const raw of m[1].split("\n")) {
    const line = raw.trim().replace(/^[-*]\s*/, "");
    if (!line) continue;
    if (/^_.*_$/.test(line)) continue;
    if (/where the project stands today/i.test(line)) continue;
    return line.slice(0, 200);
  }
  return null;
}

// The resume launcher body. items: {name, slug, state, hubPath, open, wip}.
export function buildLauncher(items) {
  const L = [];
  L.push("# Resume launcher (overwritten each close)", "");
  L.push("Threads with open work. Paste one project's block into a fresh session.", "");
  for (const it of items) {
    L.push(`## ${it.name} (${it.slug})`);
    L.push(`state: ${it.state ? it.state : "(no resume snippet, read the hub)"}`);
    L.push(`resume: ${it.hubPath}`);
    L.push(`open: ${it.open} open, ${it.wip} in progress`, "");
  }
  if (items.length === 0) L.push("No threads with open work.", "");
  return L.join("\n");
}

// The folder a task lives in for a given status (mirrors the dashboard plugin's lifecycle).
export function folderForStatus(status, year, month) {
  if (status === "done") return `Operations/tasks/done/${year}/${month}`;
  if (status === "cancelled") return `Operations/tasks/cancelled/${year}/${month}`;
  if (status === "in-progress") return "Operations/tasks/in-progress";
  return "Operations/tasks/open";
}

// Set a task's status: rewrite frontmatter status + updated, then move the file to the folder
// that mirrors the new status. vaultRoot is absolute; taskPath is absolute. Returns new path.
export async function setTaskStatus(vaultRoot, taskPath, newStatus, now) {
  const when = now || new Date();
  const iso = when.toISOString().replace(/\.\d{3}Z$/, "Z");
  const year = iso.slice(0, 4);
  const month = iso.slice(5, 7);
  let content = await fs.readFile(taskPath, "utf8");
  if (/^status:.*$/m.test(content)) content = content.replace(/^status:.*$/m, `status: ${newStatus}`);
  if (/^updated:.*$/m.test(content)) content = content.replace(/^updated:.*$/m, `updated: ${iso}`);
  const destDir = path.join(vaultRoot, folderForStatus(newStatus, year, month));
  await fs.mkdir(destDir, { recursive: true });
  const destPath = path.join(destDir, path.basename(taskPath));
  await fs.writeFile(destPath, content, "utf8");
  if (path.resolve(destPath) !== path.resolve(taskPath)) await fs.rm(taskPath, { force: true });
  return destPath;
}

// Title to a filename-safe slug, mirroring SOP-create-task: lowercase, non-alphanumeric
// runs collapse to one hyphen, trimmed, capped at 50, no trailing hyphen.
export function slugify(title) {
  return String(title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
}

// Candidate tasks from a superpowers- or GSD-style plan: every "## Task N: Title" or
// "### Task N: Title" heading. anchor is the idempotency key (task-N). Sub-steps like
// "### 6a: ..." are intentionally not matched: the bridge works at Task (milestone) granularity.
export function extractPlanTasks(planContent) {
  const out = [];
  const re = /^#{2,3}\s+Task\s+(\d+)\s*:\s*(.+?)\s*$/gm;
  let m;
  while ((m = re.exec(planContent)) !== null) {
    const n = Number(m[1]);
    out.push({ n, anchor: `task-${n}`, title: m[2].trim() });
  }
  return out;
}

// Build the task "source" provenance string from a repo-relative plan path and an anchor.
export function planSourceAnchor(planRelPath, anchor) {
  return `plan:${planRelPath}#${anchor}`;
}

// Inverse of planSourceAnchor. Returns null for any source that is not a plan anchor.
// The path may itself contain no "#"; the anchor is everything after the last "#".
export function parsePlanSource(source) {
  if (typeof source !== "string") return null;
  const m = source.match(/^plan:(.+)#([^#]+)$/);
  if (!m) return null;
  return { planPath: m[1], anchor: m[2] };
}

// Split candidate tasks into those to create vs those already present, keyed by source anchor.
// This is what makes the bridge idempotent: re-running only adds genuinely new steps.
export function dedupeBySource(candidates, existingTasks) {
  const have = new Set(existingTasks.map((t) => t.source).filter(Boolean));
  const toCreate = [];
  const skipped = [];
  for (const c of candidates) {
    if (have.has(c.source)) skipped.push(c);
    else toCreate.push(c);
  }
  return { toCreate, skipped };
}

// Build a complete, validator-clean task file string for a bridge- or backfill-created task.
// All seven linked_* arrays are present (empty by default) so the validator treats it as a
// full task. Pure: the clock is passed in. Status is always "open".
export function buildTaskFile(f, now) {
  const iso = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const day = iso.slice(0, 10);
  const who = f.createdBy || "dispatch";
  const arr = (xs) => (xs && xs.length ? "\n" + xs.map((x) => `  - ${x}`).join("\n") : " []");
  const tags = f.tags && f.tags.length ? "[" + f.tags.join(", ") + "]" : "[]";
  const phase = f.phase ? `"${f.phase}"` : "null";
  const title = String(f.title).replace(/"/g, "'");
  const context = f.planWikilink ? `- Plan: [[${f.planWikilink}]]` : `- Source: ${f.source}`;
  const what = f.whatThisIs || `Reconstructed from the plan step at ${f.source}. See the plan for the full task detail.`;
  const success = f.successCriteria || "The step described in the linked plan is delivered and verified.";
  const lines = [
    "---",
    `id: ${f.id}`,
    `title: "${title}"`,
    `assignee: ${f.assignee || "unassigned"}`,
    `priority: ${f.priority == null ? 3 : f.priority}`,
    "status: open",
    "blocked_reason: null",
    "blocked_by: null",
    `project: ${f.project}`,
    `phase: ${phase}`,
    `created: ${iso}`,
    `updated: ${iso}`,
    "due: null",
    `created_by: ${who}`,
    `source: ${f.source}`,
    "parent: null",
    "linked_sops: []",
    "linked_workflows: []",
    "linked_guidelines: []",
    "linked_my_life: []",
    `linked_session_logs:${arr(f.linkedSessionLogs)}`,
    "linked_journal_entries: []",
    "linked_deliverables: []",
    `tags: ${tags}`,
    "---",
    "",
    `# ${f.title}`,
    "",
    "## What this is",
    what,
    "",
    "## Context one click away",
    context,
    "",
    "## Success criteria",
    `- ${success}`,
    "",
    "## Updates",
    `- ${day} (${who}) - created by the plan-to-task bridge`,
    "",
    "## Outcome",
    "_(filled when status flips to done, see SOP-close-task)_",
    "",
  ];
  return lines.join("\n");
}
