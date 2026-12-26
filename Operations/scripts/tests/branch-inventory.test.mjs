// Tests for branch-inventory.mjs: regenerates the AUTO:BEGIN/AUTO:END branch-inventory
// block in a project's work-ledger.md from live git state.
// Run: node --test Operations/scripts/tests/branch-inventory.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const scriptPath = path.join(here, "..", "branch-inventory.mjs");

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

// Fixture git repo: main with one commit, feat/x branched off main adding a migration file,
// origin/main faked via update-ref (no real remote needed).
async function makeFixtureRepo() {
  const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "bi-repo-"));
  git(["init", "-q"], repoDir);
  git(["checkout", "-q", "-b", "main"], repoDir);
  git(["config", "user.email", "test@example.com"], repoDir);
  git(["config", "user.name", "Test"], repoDir);
  await fs.writeFile(path.join(repoDir, "README.md"), "hello\n");
  git(["add", "."], repoDir);
  git(["commit", "-q", "-m", "init"], repoDir);
  const mainSha = git(["rev-parse", "HEAD"], repoDir).trim();

  git(["checkout", "-q", "-b", "feat/x"], repoDir);
  await fs.mkdir(path.join(repoDir, "supabase", "migrations"), { recursive: true });
  await fs.writeFile(path.join(repoDir, "supabase", "migrations", "900_test.sql"), "select 1;\n");
  git(["add", "."], repoDir);
  git(["commit", "-q", "-m", "add migration"], repoDir);
  git(["checkout", "-q", "main"], repoDir);

  git(["update-ref", "refs/remotes/origin/main", mainSha], repoDir);

  return repoDir;
}

async function makeFixtureVault(repoDir, { withMarkers = true } = {}) {
  const vaultRoot = await fs.mkdtemp(path.join(os.tmpdir(), "bi-vault-"));
  const projectDir = path.join(vaultRoot, "Projects", "fixture-proj");
  await fs.mkdir(projectDir, { recursive: true });
  const auto = withMarkers
    ? "<!-- AUTO:BEGIN branch-inventory -->\nold\n<!-- AUTO:END -->"
    : "(no auto block here)";
  const ledger = [
    "---",
    "project: fixture-proj",
    "convention: session-coordination v1",
    `repo: ${repoDir}`,
    "updated: 2026-08-28",
    "---",
    "",
    "# Work Ledger",
    "",
    "## Active sessions",
    "",
    "| Session | Branch | Worktree | Write-set | Started | Last update | Status |",
    "|---|---|---|---|---|---|---|",
    "",
    "## Merge queue",
    "",
    auto,
    "",
    "### Landing order",
    "",
    "1. none",
    "",
  ].join("\n");
  const ledgerPath = path.join(projectDir, "work-ledger.md");
  await fs.writeFile(ledgerPath, ledger, "utf8");
  return { vaultRoot, ledgerPath };
}

test("branch-inventory regenerates the AUTO block from git state", async () => {
  const repoDir = await makeFixtureRepo();
  const { vaultRoot, ledgerPath } = await makeFixtureVault(repoDir);

  execFileSync("node", [scriptPath, "fixture-proj", vaultRoot], { encoding: "utf8" });
  const after = await fs.readFile(ledgerPath, "utf8");

  assert.match(
    after,
    /Generated .+ by branch-inventory\.mjs\. Do not hand-edit inside AUTO markers\./,
    "generated stamp present"
  );
  assert.match(
    after,
    /\|\s*feat\/x\s*\|[^|]*\|[^|]*\|\s*1\s*\|/,
    "feat/x row shows Migrations column = 1"
  );
  assert.match(
    after,
    /fill:#000,color:#fff,stroke:#fff,stroke-width:2px/,
    "mermaid style string present"
  );
});

test("branch-inventory exits 2 when AUTO markers are missing", async () => {
  const repoDir = await makeFixtureRepo();
  const { vaultRoot } = await makeFixtureVault(repoDir, { withMarkers: false });

  assert.throws(
    () => execFileSync("node", [scriptPath, "fixture-proj", vaultRoot], { encoding: "utf8" }),
    (err) => {
      assert.equal(err.status, 2, `expected exit 2, got ${err.status}`);
      return true;
    }
  );
});
