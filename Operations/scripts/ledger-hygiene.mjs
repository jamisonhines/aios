#!/usr/bin/env node
// ledger-hygiene.mjs: GL-011 "Archive closed rows" as a check and a mover.
//
//   node Operations/scripts/ledger-hygiene.mjs --check   [ledger.md ...]
//   node Operations/scripts/ledger-hygiene.mjs --archive [--include-blocked] [--dry-run] [ledger.md ...]
//
// With no path, scans Projects/*/work-ledger.md under the vault root (two levels above this file).
//
// --check    exit 0: no `done` row in the Active sessions table.
//            exit 1: at least one `done` row (each is listed by name, line and Last update).
//            exit 2: the parser flags the ledger (orphans, invalid rows, invalid State, heading
//                    truncation, missing State column, accounting mismatch), so a clean result cannot
//                    be trusted. Never a silent 0.
// --archive  moves every `done` row, plus each matching `### <session-name>` Session-notes subsection,
//            to the sibling work-ledger-archive.md under a new `## YYYY-MM-DD archive pass` section.
//            Order is COPY into the archive, VERIFY it, REMOVE from the ledger, VERIFY again.
//            Idempotent: a second run finds nothing. A crash between copy and remove is recovered by
//            re-running: entries already present verbatim in the archive are not appended twice.
//            `blocked` rows stay unless --include-blocked is given (GL-011 says never archive a
//            blocked row; the flag exists for a deliberate owner-approved sweep).
//
// This file adds NO parser: rows come from parseActiveSessions (coordination-parse.mjs) and the
// span sanity check from checkActiveSessionsAccounting (coordination-accounting.mjs).
//
// Subsection matching: a `###` heading (outside code fences, anywhere after the table, so notes
// misfiled under `## WIP rules` are found too) belongs to a row when the heading text equals the
// row's Session cell, or starts with it followed by a space (`coder-x (round 2)`). The longest
// matching row name wins. A subsection runs to the next heading of level 1-3 (a `####` child stays
// with its parent), so a level-2 heading is never moved. The archive is a separate FILE and is never
// read by any parser.
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseActiveSessions } from "./lib/coordination-parse.mjs";
import { checkActiveSessionsAccounting } from "./lib/coordination-accounting.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VAULT_ROOT = path.resolve(HERE, "..", "..");

function fencedLines(lines) {
  const inFence = new Array(lines.length).fill(false);
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^(`{3,}|~{3,})/.test(lines[i].trim())) {
      fenced = !fenced;
      continue;
    }
    inFence[i] = fenced;
  }
  return inFence;
}

// Why the parser's output cannot be trusted, or [] when it can.
function untrustworthyReasons(content, parsed) {
  const reasons = [];
  if (parsed.headers.length === 0) reasons.push("no Active sessions table recognized");
  if (parsed.stateColumnMissing) reasons.push("Active sessions table has no State column");
  if (parsed.orphans.length) reasons.push(`${parsed.orphans.length} orphan pipe line(s) under Active sessions (first at line ${parsed.orphans[0].line})`);
  if (parsed.invalidRows.length) reasons.push(`${parsed.invalidRows.length} invalid row(s) (first at line ${parsed.invalidRows[0].line}: ${parsed.invalidRows[0].reason})`);
  if (parsed.invalidStates.length) reasons.push(`${parsed.invalidStates.length} row(s) with an invalid State value (first: ${parsed.invalidStates[0].session})`);
  if (parsed.headingTruncations.length) reasons.push(`${parsed.headingTruncations.length} heading truncation(s) inside Active sessions`);
  if (parsed.headingInFence) reasons.push("Active sessions heading sits inside a code fence");
  if (reasons.length === 0) {
    const control = checkActiveSessionsAccounting(content, parsed);
    if (!control.ran) reasons.push(`accounting control could not run: ${control.reason}`);
    else if (!control.ok) reasons.push(`accounting control mismatch (${control.pipeCount} pipe lines vs ${control.accountedTotal} accounted)`);
  }
  return reasons;
}

export function checkLedger(content) {
  const parsed = parseActiveSessions(content);
  const reasons = untrustworthyReasons(content, parsed);
  const doneRows = parsed.sessions
    .filter((s) => s.state === "done")
    .map((s) => ({ name: s.session, line: s.line, lastUpdate: s.lastUpdate }));
  return { trustworthy: reasons.length === 0, reasons, doneRows };
}

function matchRowName(heading, namesLongestFirst) {
  for (const n of namesLongestFirst) {
    if (heading === n || heading.startsWith(n + " ")) return n;
  }
  return null;
}

export function planArchive(content, { includeBlocked = false } = {}) {
  const parsed = parseActiveSessions(content);
  const reasons = untrustworthyReasons(content, parsed);
  if (reasons.length) return { ok: false, refusal: reasons.join("; ") };

  const lines = content.split("\n");
  const inFence = fencedLines(lines);
  const moveStates = new Set(includeBlocked ? ["done", "blocked"] : ["done"]);
  const moveRows = parsed.sessions.filter((s) => moveStates.has(s.state));
  const moveNames = new Set(moveRows.map((s) => s.session));
  const allNames = [...new Set(parsed.sessions.map((s) => s.session).filter(Boolean))].sort((a, b) => b.length - a.length);

  // Every heading of level 1-3 outside fences, after the table's header line.
  const heads = [];
  for (let i = parsed.headerLine; i < lines.length; i++) {
    if (inFence[i]) continue;
    const m = lines[i].match(/^(#{1,3})\s+(.*?)\s*$/);
    if (m) heads.push({ idx: i, level: m[1].length, text: m[2] });
  }
  const subsByName = new Map();
  for (let h = 0; h < heads.length; h++) {
    const hd = heads[h];
    if (hd.level !== 3) continue;
    const owner = matchRowName(hd.text, allNames);
    if (!owner || !moveNames.has(owner)) continue;
    const endIdx = h + 1 < heads.length ? heads[h + 1].idx : lines.length;
    const text = lines.slice(hd.idx, endIdx).join("\n") + (endIdx < lines.length ? "\n" : "");
    if (!subsByName.has(owner)) subsByName.set(owner, []);
    subsByName.get(owner).push({ heading: hd.text, start: hd.idx, end: endIdx, text });
  }

  const entries = moveRows.map((s) => ({
    name: s.session,
    state: s.state,
    line: s.line,
    rowText: lines[s.line - 1],
    subsections: subsByName.get(s.session) ?? [],
  }));

  // The branch-inventory AUTO block is machine-maintained (branch-inventory.mjs splices it in place and
  // aios-health reads its stamp), so a subsection that swallows it must not be archived.
  for (const e of entries) {
    for (const sub of e.subsections) {
      if (/<!-- AUTO:(BEGIN|END)\b/.test(lines.slice(sub.start, sub.end).join("\n"))) {
        return { ok: false, refusal: `subsection "${sub.heading}" contains the branch-inventory AUTO block; move the block out of it first` };
      }
    }
  }

  // Lines to remove: the row lines plus every subsection range.
  const remove = new Set();
  for (const e of entries) {
    remove.add(e.line - 1);
    for (const sub of e.subsections) for (let i = sub.start; i < sub.end; i++) remove.add(i);
  }
  // A subsection that ends at EOF (no trailing newline after its last line) is the one case where
  // the joined text and the removed lines differ by the final "\n"; handled by byte accounting below.
  const keptLines = lines.filter((_, i) => !remove.has(i));
  const removedLines = lines.filter((_, i) => remove.has(i));
  return {
    ok: true,
    entries,
    headerLine: lines[parsed.headerLine - 1],
    separatorLine: lines[parsed.separatorLine - 1],
    keptContent: keptLines.join("\n"),
    removedLines,
    removedBytes: Buffer.byteLength(content) - Buffer.byteLength(keptLines.join("\n")),
  };
}

function entryBlock(plan, e) {
  const parts = [`### ${e.name}`, "", plan.headerLine, plan.separatorLine, e.rowText, ""];
  let out = parts.join("\n") + "\n";
  for (const sub of e.subsections) out += sub.text.endsWith("\n") ? sub.text : sub.text + "\n";
  return out.endsWith("\n\n") ? out : out + "\n";
}

const NEW_ARCHIVE_HEADER = (project) =>
  `---\nproject: ${project}\nconvention: session-coordination v1 (archive)\n---\n\n# Work ledger archive\n\n` +
  "Closed rows moved out of `work-ledger.md` per GL-011 \"Archive closed rows\". **No tooling reads this file.**\n" +
  "It is a separate FILE and must never become a section of the ledger.\n\n";

async function atomicWrite(file, data) {
  const tmp = `${file}.tmp-${process.pid}`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, file);
}

export async function archiveLedger(ledgerPath, { archivePath, includeBlocked = false, dryRun = false, dateIso, beforeLedgerWrite } = {}) {
  const archFile = archivePath ?? path.join(path.dirname(ledgerPath), "work-ledger-archive.md");
  const date = dateIso ?? new Date().toISOString().slice(0, 10);
  const original = await fs.readFile(ledgerPath, "utf8");
  const plan = planArchive(original, { includeBlocked });
  if (!plan.ok) throw new Error(`refusing to archive ${ledgerPath}: ${plan.refusal}`);
  if (plan.entries.length === 0) {
    return { movedRows: 0, movedSubsections: 0, appendedEntries: 0, removedBytes: 0, removedLines: 0, ledgerBytesBefore: Buffer.byteLength(original), ledgerBytesAfter: Buffer.byteLength(original), names: [] };
  }

  let archiveBefore;
  try {
    archiveBefore = await fs.readFile(archFile, "utf8");
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
    const fmProject = (original.match(/^project:\s*(.+)$/m) ?? [null, path.basename(path.dirname(ledgerPath))])[1].trim();
    archiveBefore = NEW_ARCHIVE_HEADER(fmProject);
  }

  // Entries already present verbatim (a crash after the copy) are not appended twice.
  const fresh = plan.entries.filter((e) => !(archiveBefore.includes(e.rowText + "\n") && e.subsections.every((s) => archiveBefore.includes(s.text))));
  const names = plan.entries.map((e) => e.name);
  const stats = {
    movedRows: plan.entries.length,
    movedSubsections: plan.entries.reduce((n, e) => n + e.subsections.length, 0),
    appendedEntries: fresh.length,
    removedBytes: plan.removedBytes,
    removedLines: plan.removedLines.length,
    ledgerBytesBefore: Buffer.byteLength(original),
    ledgerBytesAfter: Buffer.byteLength(plan.keptContent),
    names,
  };
  if (dryRun) return { ...stats, dryRun: true };

  // 1. COPY into the archive.
  let archiveAfter = archiveBefore;
  if (fresh.length) {
    const head = `## ${date} archive pass\n\nledger-hygiene.mjs moved ${fresh.length} row(s) and ${fresh.reduce((n, e) => n + e.subsections.length, 0)} Session-notes subsection(s) out of \`work-ledger.md\`.\n\n`;
    archiveAfter = (archiveBefore.endsWith("\n") ? archiveBefore : archiveBefore + "\n") + "\n" + head + fresh.map((e) => entryBlock(plan, e)).join("");
    await atomicWrite(archFile, archiveAfter);
  }

  // 2. VERIFY the copy from disk: old bytes untouched, every moved row and subsection present verbatim.
  const onDisk = await fs.readFile(archFile, "utf8");
  if (!onDisk.startsWith(archiveBefore)) throw new Error("archive verification failed: pre-existing archive bytes changed");
  for (const e of plan.entries) {
    if (!onDisk.includes(e.rowText + "\n")) throw new Error(`archive verification failed: row missing for ${e.name}`);
    for (const s of e.subsections) if (!onDisk.includes(s.text)) throw new Error(`archive verification failed: subsection "${s.heading}" missing`);
  }

  // 3. Refuse to overwrite an edit another session made since we read the ledger.
  if (beforeLedgerWrite) await beforeLedgerWrite();
  const current = await fs.readFile(ledgerPath, "utf8");
  if (current !== original) throw new Error("ledger changed while archiving; nothing removed (re-run to retry, the archive copy is already safe)");

  // 4. Verify the result in memory, then REMOVE from the ledger.
  const parsedAfter = parseActiveSessions(plan.keptContent);
  const parsedBefore = parseActiveSessions(original);
  const moved = new Set(names);
  const expectRows = parsedBefore.sessions.filter((s) => !moved.has(s.session)).map((s) => original.split("\n")[s.line - 1]);
  const gotRows = parsedAfter.sessions.map((s) => plan.keptContent.split("\n")[s.line - 1]);
  if (JSON.stringify(expectRows) !== JSON.stringify(gotRows)) throw new Error("ledger verification failed: surviving rows differ");
  if (untrustworthyReasons(plan.keptContent, parsedAfter).length) throw new Error("ledger verification failed: result no longer parses cleanly");
  if (Buffer.byteLength(plan.keptContent) + plan.removedBytes !== Buffer.byteLength(original)) throw new Error("ledger verification failed: byte accounting");
  await atomicWrite(ledgerPath, plan.keptContent);
  if ((await fs.readFile(ledgerPath, "utf8")) !== plan.keptContent) throw new Error("ledger verification failed: read-back differs");
  return stats;
}

async function scanLedgers() {
  const projects = path.join(VAULT_ROOT, "Projects");
  const out = [];
  for (const d of await fs.readdir(projects, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const p = path.join(projects, d.name, "work-ledger.md");
    try {
      await fs.access(p);
      out.push(p);
    } catch {}
  }
  return out;
}

function label(p) {
  return path.basename(path.dirname(p));
}

async function main(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith("--")));
  const paths = argv.filter((a) => !a.startsWith("--"));
  const check = flags.has("--check");
  const archive = flags.has("--archive");
  if (check === archive) {
    console.error("usage: ledger-hygiene.mjs (--check | --archive [--include-blocked] [--dry-run]) [ledger.md ...]");
    return 64;
  }
  const ledgers = paths.length ? paths : await scanLedgers();
  let code = 0;
  for (const p of ledgers) {
    const content = await fs.readFile(p, "utf8");
    if (check) {
      const r = checkLedger(content);
      if (!r.trustworthy) {
        console.log(`[ledger-hygiene ${label(p)}] NOT CHECKED, parser flags this ledger: ${r.reasons.join("; ")}`);
        code = Math.max(code, 2);
      } else if (r.doneRows.length) {
        console.log(`[ledger-hygiene ${label(p)}] ${r.doneRows.length} done row(s) still in the Active sessions table (run --archive):`);
        for (const d of r.doneRows) console.log(`  line ${d.line}: ${d.name} (last update ${d.lastUpdate.length > 40 ? d.lastUpdate.slice(0, 40) + "..." : d.lastUpdate})`);
        if (code === 0) code = 1;
      } else {
        console.log(`[ledger-hygiene ${label(p)}] clean: no done row in the Active sessions table`);
      }
    } else {
      try {
        const r = await archiveLedger(p, { includeBlocked: flags.has("--include-blocked"), dryRun: flags.has("--dry-run") });
        if (r.movedRows === 0) console.log(`[ledger-hygiene ${label(p)}] nothing to archive`);
        else console.log(`[ledger-hygiene ${label(p)}] ${r.dryRun ? "would move" : "moved"} ${r.movedRows} row(s) and ${r.movedSubsections} subsection(s); ledger ${r.ledgerBytesBefore} -> ${r.ledgerBytesAfter} bytes`);
      } catch (err) {
        console.log(`[ledger-hygiene ${label(p)}] ${err.message}`);
        code = Math.max(code, 2);
      }
    }
  }
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((c) => process.exit(c));
}
