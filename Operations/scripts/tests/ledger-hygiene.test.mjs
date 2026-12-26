// Tests for ledger-hygiene.mjs: the GL-011 "archive closed rows" check and mover.
// Run: node --test Operations/scripts/tests/ledger-hygiene.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseActiveSessions } from "../lib/coordination-parse.mjs";
import { checkActiveSessionsAccounting } from "../lib/coordination-accounting.mjs";
import { planArchive, archiveLedger, checkLedger } from "../ledger-hygiene.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const scriptPath = path.join(here, "..", "ledger-hygiene.mjs");

const HEADER = "| Session | Session id | State | Branch | Worktree | Write-set | Started | Last update |";
const SEP = "|---|---|---|---|---|---|---|---|";
function row(name, id, state, extra = "x") {
  return `| ${name} | ${id} | ${state} | b-${name} | ~/wt | ${extra} | 2026-09-01 | 2026-09-02 |`;
}

// A ledger with distinct, recognisable bytes in every part.
function makeLedger({ rows, notes = "", mergeQueue = "", wipTail = "" }) {
  return [
    "---",
    "project: demo",
    "convention: session-coordination v1",
    "repo: ~/Projects/demo",
    "---",
    "",
    "# Work Ledger",
    "",
    "## Active sessions",
    "",
    HEADER,
    SEP,
    ...rows,
    "",
    "## Session notes",
    "",
    notes,
    "## Merge queue",
    "",
    mergeQueue,
    "## WIP rules",
    "",
    "- Max 3.",
    wipTail,
    "",
  ].join("\n");
}

const BASE_ROWS = [
  row("alpha-done", "aios-1", "done"),
  row("beta-active", "aios-2", "active"),
  row("gamma-blocked", "aios-3", "blocked"),
  row("delta-done", "aios-4", "**done**"),
  row("epsilon-nonotes-done", "aios-5", "done"),
];
const BASE_NOTES = [
  "### alpha-done",
  "",
  "alpha notes line 1",
  "```",
  "### not-a-heading-inside-fence",
  "```",
  "alpha notes line 2",
  "",
  "### beta-active",
  "",
  "beta live notes",
  "",
  "### gamma-blocked",
  "",
  "gamma blocked notes",
  "",
  "### delta-done",
  "",
  "delta notes",
  "#### delta sub-heading kept with delta",
  "more delta",
  "",
  "### alpha-done (round 2)",
  "",
  "alpha second subsection",
  "",
  "### unrelated-heading",
  "",
  "unrelated stays",
  "",
].join("\n");

async function tmpDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "lh-"));
}
async function writeLedger(dir, opts) {
  const p = path.join(dir, "work-ledger.md");
  await fs.writeFile(p, makeLedger(opts));
  return p;
}
const ARCHIVE_HEADER = "---\nproject: demo\n---\n\n# Work ledger archive\n\n## 2026-09\n\nold archived text\n";

// ---------------------------------------------------------------- check

test("checkLedger reports every done row and no active or blocked row", () => {
  const c = makeLedger({ rows: BASE_ROWS, notes: BASE_NOTES });
  const r = checkLedger(c);
  assert.equal(r.trustworthy, true);
  assert.deepEqual(r.doneRows.map((x) => x.name), ["alpha-done", "delta-done", "epsilon-nonotes-done"]);
});

test("checkLedger is clean when the table holds only active and blocked rows", () => {
  const c = makeLedger({ rows: [row("a", "aios-1", "active"), row("b", "aios-2", "blocked")] });
  assert.deepEqual(checkLedger(c).doneRows, []);
});

test("checkLedger reports untrustworthy (not clean) when the parser flags an invalid row", () => {
  const c = makeLedger({ rows: [row("a", "aios-1", "done"), "| broken | row |"] });
  const r = checkLedger(c);
  assert.equal(r.trustworthy, false);
  assert.match(r.reasons.join(" "), /invalid row|orphan/i);
});

test("checkLedger reuses the shared parser: a State cell with emphasis markup still counts as done", () => {
  const c = makeLedger({ rows: [row("bold", "aios-9", "**done**")] });
  assert.equal(checkLedger(c).doneRows.length, 1);
  // and it agrees with parseActiveSessions itself
  assert.equal(parseActiveSessions(c).sessions[0].state, "done");
});

// ---------------------------------------------------------------- plan

test("planArchive selects done rows only by default and pairs notes by heading", () => {
  const c = makeLedger({ rows: BASE_ROWS, notes: BASE_NOTES });
  const p = planArchive(c);
  assert.equal(p.ok, true);
  assert.deepEqual(p.entries.map((e) => e.name), ["alpha-done", "delta-done", "epsilon-nonotes-done"]);
  const alpha = p.entries[0];
  assert.deepEqual(alpha.subsections.map((s) => s.heading), ["alpha-done", "alpha-done (round 2)"]);
  assert.match(alpha.subsections[0].text, /### not-a-heading-inside-fence/);
  assert.equal(p.entries[2].subsections.length, 0);
});

test("planArchive with includeBlocked also takes blocked rows", () => {
  const c = makeLedger({ rows: BASE_ROWS, notes: BASE_NOTES });
  const p = planArchive(c, { includeBlocked: true });
  assert.deepEqual(p.entries.map((e) => e.name), ["alpha-done", "gamma-blocked", "delta-done", "epsilon-nonotes-done"]);
});

test("planArchive never selects the subsection of an active row or an unrelated heading", () => {
  const c = makeLedger({ rows: BASE_ROWS, notes: BASE_NOTES });
  const p = planArchive(c);
  const all = p.entries.flatMap((e) => e.subsections.map((s) => s.heading));
  assert.ok(!all.includes("beta-active"));
  assert.ok(!all.includes("gamma-blocked"));
  assert.ok(!all.includes("unrelated-heading"));
});

test("planArchive: a subsection keeps its #### children and stops at the next ### heading", () => {
  const c = makeLedger({ rows: BASE_ROWS, notes: BASE_NOTES });
  const delta = planArchive(c).entries[1].subsections[0];
  assert.match(delta.text, /#### delta sub-heading kept with delta/);
  assert.match(delta.text, /more delta/);
  assert.ok(!/alpha second subsection/.test(delta.text));
});

test("planArchive also finds a done session's subsection misfiled under WIP rules", () => {
  const c = makeLedger({
    rows: BASE_ROWS,
    notes: BASE_NOTES,
    wipTail: "\n### epsilon-nonotes-done\n\nmisfiled after WIP rules\n",
  });
  const p = planArchive(c);
  assert.equal(p.entries[2].subsections.length, 1);
  assert.match(p.entries[2].subsections[0].text, /misfiled after WIP rules/);
});

test("planArchive refuses a ledger the parser flags (GL-011: never archive on a flagged ledger)", () => {
  const c = makeLedger({ rows: [row("a", "aios-1", "done"), "| broken | row |"] });
  const p = planArchive(c);
  assert.equal(p.ok, false);
  assert.match(p.refusal, /invalid row|orphan/i);
});

test("planArchive refuses a row with an invalid State value instead of guessing", () => {
  const c = makeLedger({ rows: [row("a", "aios-1", "done"), row("b", "aios-2", "finished")] });
  assert.equal(planArchive(c).ok, false);
});

test("planArchive refuses to move a subsection that contains the branch-inventory AUTO block", () => {
  // the block is machine-maintained by branch-inventory.mjs; archiving it would break that script
  const notes = BASE_NOTES.replace("more delta", "more delta\n<!-- AUTO:BEGIN branch-inventory -->\nGenerated x\n<!-- AUTO:END -->");
  const c = makeLedger({ rows: BASE_ROWS, notes });
  const p = planArchive(c);
  assert.equal(p.ok, false);
  assert.match(p.refusal, /AUTO/);
});

// ---------------------------------------------------------------- archive (file level)

async function snapshot(dir, opts) {
  const ledger = await writeLedger(dir, opts);
  const archive = path.join(dir, "work-ledger-archive.md");
  await fs.writeFile(archive, ARCHIVE_HEADER);
  return { ledger, archive };
}

test("archiveLedger moves done rows and their notes, leaves live rows and other sections byte-identical", async () => {
  const dir = await tmpDir();
  const opts = { rows: BASE_ROWS, notes: BASE_NOTES, mergeQueue: "MQ-BYTES\n", wipTail: "WIP-TAIL-BYTES" };
  const { ledger, archive } = await snapshot(dir, opts);
  const before = await fs.readFile(ledger, "utf8");
  const res = await archiveLedger(ledger, { dateIso: "2026-09-29" });
  assert.equal(res.movedRows, 3);
  assert.equal(res.movedSubsections, 3);
  const after = await fs.readFile(ledger, "utf8");
  const parsed = parseActiveSessions(after);
  assert.deepEqual(parsed.sessions.map((s) => s.session), ["beta-active", "gamma-blocked"]);
  assert.match(after, /### beta-active\n\nbeta live notes/);
  assert.match(after, /### gamma-blocked/);
  assert.match(after, /### unrelated-heading/);
  assert.match(after, /MQ-BYTES/);
  assert.match(after, /WIP-TAIL-BYTES/);
  assert.ok(!/alpha notes line 1/.test(after));
  assert.ok(!/alpha second subsection/.test(after));
  assert.ok(!/delta notes/.test(after));
  assert.equal(checkActiveSessionsAccounting(after, parsed).ok, true);
  const arch = await fs.readFile(archive, "utf8");
  assert.ok(arch.startsWith(ARCHIVE_HEADER), "existing archive bytes untouched");
  assert.match(arch, /## 2026-09-29 archive pass/);
  for (const line of BASE_ROWS.filter((r) => /done/.test(r))) assert.ok(arch.includes(line + "\n"), `row in archive: ${line}`);
  assert.ok(before.length > after.length);
});

test("archiveLedger never loses a byte: kept bytes + removed bytes == original, every removed line is in the archive", async () => {
  const dir = await tmpDir();
  const opts = { rows: BASE_ROWS, notes: BASE_NOTES, mergeQueue: "MQ\n", wipTail: "TAIL" };
  const { ledger, archive } = await snapshot(dir, opts);
  const before = await fs.readFile(ledger, "utf8");
  const archBefore = await fs.readFile(archive, "utf8");
  const res = await archiveLedger(ledger, { dateIso: "2026-09-29" });
  const after = await fs.readFile(ledger, "utf8");
  const archAfter = await fs.readFile(archive, "utf8");
  assert.equal(Buffer.byteLength(after) + res.removedBytes, Buffer.byteLength(before));
  assert.equal(before.split("\n").length, after.split("\n").length + res.removedLines);
  // multiset: each original line appears at least as often in (ledger + new archive tail) as before
  const tail = archAfter.slice(archBefore.length);
  const count = (hay, needle) => hay.split("\n").filter((l) => l === needle).length;
  const seen = new Set();
  for (const l of before.split("\n")) {
    if (seen.has(l)) continue;
    seen.add(l);
    assert.ok(count(after, l) + count(tail, l) >= count(before, l), `line preserved: ${JSON.stringify(l)}`);
  }
});

test("archiveLedger is idempotent: a second run changes nothing and reports zero moved", async () => {
  const dir = await tmpDir();
  const { ledger, archive } = await snapshot(dir, { rows: BASE_ROWS, notes: BASE_NOTES });
  await archiveLedger(ledger, { dateIso: "2026-09-29" });
  const l1 = await fs.readFile(ledger, "utf8");
  const a1 = await fs.readFile(archive, "utf8");
  const res = await archiveLedger(ledger, { dateIso: "2026-09-29" });
  assert.equal(res.movedRows, 0);
  assert.equal(await fs.readFile(ledger, "utf8"), l1);
  assert.equal(await fs.readFile(archive, "utf8"), a1);
});

test("archiveLedger recovers from a crash between copy and remove without duplicating archive entries", async () => {
  const dir = await tmpDir();
  const { ledger, archive } = await snapshot(dir, { rows: BASE_ROWS, notes: BASE_NOTES });
  // simulate: archive already holds the copy, ledger still holds the originals
  await archiveLedger(ledger, { dateIso: "2026-09-29" });
  const archDone = await fs.readFile(archive, "utf8");
  await fs.writeFile(ledger, makeLedger({ rows: BASE_ROWS, notes: BASE_NOTES }));
  const res = await archiveLedger(ledger, { dateIso: "2026-09-29" });
  assert.equal(res.movedRows, 3);
  assert.equal(res.appendedEntries, 0, "nothing re-appended");
  assert.equal(await fs.readFile(archive, "utf8"), archDone);
  assert.deepEqual(parseActiveSessions(await fs.readFile(ledger, "utf8")).sessions.map((s) => s.session), ["beta-active", "gamma-blocked"]);
});

test("archiveLedger creates the archive file when it does not exist yet", async () => {
  const dir = await tmpDir();
  const ledger = await writeLedger(dir, { rows: BASE_ROWS, notes: BASE_NOTES });
  await archiveLedger(ledger, { dateIso: "2026-09-29" });
  const arch = await fs.readFile(path.join(dir, "work-ledger-archive.md"), "utf8");
  assert.match(arch, /Work ledger archive/);
  assert.match(arch, /\| alpha-done \|/);
});

test("archiveLedger on a refused ledger changes neither file", async () => {
  const dir = await tmpDir();
  const ledger = path.join(dir, "work-ledger.md");
  await fs.writeFile(ledger, makeLedger({ rows: [row("a", "aios-1", "done"), "| broken | row |"] }));
  const archive = path.join(dir, "work-ledger-archive.md");
  await fs.writeFile(archive, ARCHIVE_HEADER);
  const l0 = await fs.readFile(ledger, "utf8");
  await assert.rejects(() => archiveLedger(ledger, { dateIso: "2026-09-29" }), /refus/i);
  assert.equal(await fs.readFile(ledger, "utf8"), l0);
  assert.equal(await fs.readFile(archive, "utf8"), ARCHIVE_HEADER);
});

test("archiveLedger aborts and leaves the ledger untouched when it changed under it", async () => {
  const dir = await tmpDir();
  const { ledger } = await snapshot(dir, { rows: BASE_ROWS, notes: BASE_NOTES });
  let l1;
  await assert.rejects(
    () =>
      archiveLedger(ledger, {
        dateIso: "2026-09-29",
        beforeLedgerWrite: async () => {
          // another session appends a row between our read and our write
          const c = await fs.readFile(ledger, "utf8");
          l1 = c.replace(SEP + "\n", SEP + "\n" + row("intruder", "aios-99", "active") + "\n");
          await fs.writeFile(ledger, l1);
        },
      }),
    /changed/i,
  );
  assert.equal(await fs.readFile(ledger, "utf8"), l1, "the other session's edit is not overwritten");
});

// ---------------------------------------------------------------- CLI

function runCli(args, opts = {}) {
  return spawnSync("node", [scriptPath, ...args], { encoding: "utf8", ...opts });
}

test("CLI --check exits 1 and names the row when the table holds a done row", async () => {
  const dir = await tmpDir();
  const ledger = await writeLedger(dir, { rows: BASE_ROWS, notes: BASE_NOTES });
  const r = runCli(["--check", ledger]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /alpha-done/);
  assert.match(r.stdout, /delta-done/);
  assert.ok(!/beta-active/.test(r.stdout));
});

test("CLI --check exits 0 on a clean ledger", async () => {
  const dir = await tmpDir();
  const ledger = await writeLedger(dir, { rows: [row("a", "aios-1", "active")] });
  const r = runCli(["--check", ledger]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("CLI --check exits 2 on a ledger the parser flags, never a silent 0", async () => {
  const dir = await tmpDir();
  const ledger = await writeLedger(dir, { rows: [row("a", "aios-1", "done"), "| broken | row |"] });
  const r = runCli(["--check", ledger]);
  assert.equal(r.status, 2, r.stdout + r.stderr);
});

test("CLI --archive then --check is clean; --archive twice is a no-op", async () => {
  const dir = await tmpDir();
  const ledger = await writeLedger(dir, { rows: BASE_ROWS, notes: BASE_NOTES });
  await fs.writeFile(path.join(dir, "work-ledger-archive.md"), ARCHIVE_HEADER);
  const a = runCli(["--archive", ledger]);
  assert.equal(a.status, 0, a.stdout + a.stderr);
  assert.match(a.stdout, /moved 3 row/);
  assert.equal(runCli(["--check", ledger]).status, 0);
  const b = runCli(["--archive", ledger]);
  assert.equal(b.status, 0);
  assert.match(b.stdout, /nothing to archive/i);
});

test("CLI --archive leaves blocked rows unless --include-blocked is passed", async () => {
  const dir = await tmpDir();
  const ledger = await writeLedger(dir, { rows: BASE_ROWS, notes: BASE_NOTES });
  runCli(["--archive", ledger]);
  assert.match(await fs.readFile(ledger, "utf8"), /\| gamma-blocked \|/);
  const dir2 = await tmpDir();
  const ledger2 = await writeLedger(dir2, { rows: BASE_ROWS, notes: BASE_NOTES });
  runCli(["--archive", "--include-blocked", ledger2]);
  assert.ok(!/\| gamma-blocked \|/.test(await fs.readFile(ledger2, "utf8")));
});

test("CLI with no path scans Projects/*/work-ledger.md under the vault root and skips projects without a ledger", async () => {
  // Install the script in an isolated scaffold so default-root discovery never reads live state.
  const root = await fs.realpath(await tmpDir());
  const scripts = path.join(root, "Operations", "scripts");
  await fs.mkdir(path.join(scripts, "lib"), { recursive: true });
  for (const file of ["ledger-hygiene.mjs", "lib/coordination-parse.mjs", "lib/coordination-accounting.mjs"]) {
    await fs.copyFile(path.join(path.dirname(scriptPath), file), path.join(scripts, file));
  }
  const project = path.join(root, "Projects", "example-app");
  await fs.mkdir(project, { recursive: true });
  await writeLedger(project, { rows: BASE_ROWS, notes: BASE_NOTES });
  await fs.mkdir(path.join(root, "Projects", "no-ledger"));
  const r = spawnSync(process.execPath, [path.join(scripts, "ledger-hygiene.mjs"), "--check"], { encoding: "utf8" });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /example-app/);
  assert.doesNotMatch(r.stdout, /no-ledger/);
});

test("CLI rejects a call with neither --check nor --archive", () => {
  const r = runCli([]);
  assert.equal(r.status, 64);
});
