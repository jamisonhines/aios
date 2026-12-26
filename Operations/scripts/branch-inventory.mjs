#!/usr/bin/env node
// Regenerate the <!-- AUTO:BEGIN branch-inventory --> / <!-- AUTO:END --> block in a
// project's work-ledger.md from live git state (GL-011). Rewrites ONLY the text between
// the markers; hand-written sections outside the markers are left byte-identical.
// Usage: node branch-inventory.mjs <project-slug> [vaultRoot]
// Exit codes: 0 success, 1 usage/read error, 2 AUTO markers missing, 3 repo path invalid.
import { promises as fs } from "node:fs";
import fssync from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { findAutoBlock, spliceAutoBlock, expandHome } from "./lib/coordination-parse.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const slug = args[0];
const vaultRoot = args[1] || path.resolve(here, "..", "..");

if (!slug) {
  console.error("usage: node branch-inventory.mjs <project-slug> [vaultRoot]");
  process.exit(1);
}

const ledgerPath = path.join(vaultRoot, "Projects", slug, "work-ledger.md");
let content;
try {
  content = await fs.readFile(ledgerPath, "utf8");
} catch (err) {
  console.error(`cannot read ledger: ${ledgerPath} (${err.message})`);
  process.exit(1);
}

const autoBlock = findAutoBlock(content);
if (!autoBlock) {
  console.error(`AUTO markers not found in ${ledgerPath}`);
  process.exit(2);
}

const fmMatch = content.match(/^repo:\s*(.+)$/m);
if (!fmMatch) {
  console.error(`repo: key not found in ${ledgerPath} frontmatter`);
  process.exit(3);
}

const repoPath = expandHome(fmMatch[1]);

function git(gitArgs, cwd) {
  return execFileSync("git", gitArgs, { cwd, encoding: "utf8" });
}

let isRepo = false;
try {
  isRepo = fssync.existsSync(repoPath) && git(["rev-parse", "--is-inside-work-tree"], repoPath).trim() === "true";
} catch {
  isRepo = false;
}
if (!isRepo) {
  console.error(`repo path invalid or not a git repo: ${repoPath}`);
  process.exit(3);
}

// --- Gather branch state ---

const localBranches = git(["for-each-ref", "--format=%(refname:short)", "refs/heads/"], repoPath)
  .split("\n")
  .map((s) => s.trim())
  .filter((s) => s && s !== "main");

function parseWorktreeList(raw) {
  const map = new Map();
  for (const block of raw.split("\n\n")) {
    const wtMatch = block.match(/^worktree (.+)$/m);
    const brMatch = block.match(/^branch refs\/heads\/(.+)$/m);
    if (wtMatch && brMatch) map.set(brMatch[1], wtMatch[1]);
  }
  return map;
}

let worktreeMap = new Map();
try {
  worktreeMap = parseWorktreeList(git(["worktree", "list", "--porcelain"], repoPath));
} catch {
  worktreeMap = new Map();
}

let unmergedSet;
try {
  unmergedSet = new Set(
    git(["branch", "--no-merged", "origin/main", "--format=%(refname:short)"], repoPath)
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)
  );
} catch {
  // origin/main missing or unreachable: treat every branch as unmerged rather than hide it.
  unmergedSet = new Set(localBranches);
}

const rows = [];
const mermaidBranches = [];
for (const branch of localBranches) {
  let aheadBehind = "-";
  try {
    const counts = git(["rev-list", "--left-right", "--count", `origin/main...${branch}`], repoPath)
      .trim()
      .split(/\s+/)
      .map((n) => parseInt(n, 10) || 0);
    const [behind, ahead] = counts;
    aheadBehind = `${ahead} ahead / ${behind} behind`;
  } catch {
    // origin/main unreachable for this branch; leave as "-"
  }

  let migrations = 0;
  try {
    const changed = git(["diff", "--name-only", `origin/main...${branch}`], repoPath)
      .split("\n")
      .filter(Boolean);
    migrations = changed.filter((f) => f.includes("supabase/migrations/")).length;
  } catch {
    // no diff possible; migrations stays 0
  }

  let lastCommit = "-";
  try {
    lastCommit = git(["log", "-1", "--format=%h %s", branch], repoPath).trim();
  } catch {
    // unreachable branch tip; leave as "-"
  }

  const worktree = worktreeMap.get(branch) || "-";
  rows.push({ branch, worktree, aheadBehind, migrations, lastCommit });
  if (unmergedSet.has(branch)) mermaidBranches.push({ branch, migrations });
}

// --- Build the replacement block ---

function sanitizeId(name) {
  return name.replace(/[^a-zA-Z0-9]/g, "_");
}

const stamp = `Generated ${new Date().toISOString()} by branch-inventory.mjs. Do not hand-edit inside AUTO markers.`;
const header = "| Branch | Worktree | Ahead/Behind main | Migrations | Last commit |";
const sep = "|---|---|---|---|---|";
const tableRows = rows.map(
  (r) => `| ${r.branch} | ${r.worktree} | ${r.aheadBehind} | ${r.migrations} | ${r.lastCommit} |`
);

const mermaidLines = ["```mermaid", "flowchart LR"];
for (const m of mermaidBranches) {
  const id = sanitizeId(m.branch);
  const label = m.migrations > 0 ? `${m.branch} [mig ${m.migrations}]` : m.branch;
  mermaidLines.push(`    ${id}["${label}"] --> main((main))`);
}
mermaidLines.push("    style main fill:#000,color:#fff,stroke:#fff,stroke-width:2px");
for (const m of mermaidBranches) {
  const id = sanitizeId(m.branch);
  mermaidLines.push(`    style ${id} fill:#000,color:#fff,stroke:#fff,stroke-width:2px`);
}
mermaidLines.push("```");

const bodyLines = [stamp, "", header, sep, ...tableRows, "", ...mermaidLines];
const body = bodyLines.join("\n");

const newContent = spliceAutoBlock(content, body);

await fs.writeFile(ledgerPath, newContent, "utf8");
console.error(`branch-inventory: wrote ${rows.length} branch row(s) to ${ledgerPath}`);
