// Instance-owned exporter settings (open-source prep REQ-C3): launchd label prefixes and
// command-named usage workflows come from Instance/local-config.json, never from owner values
// hard-coded in the template. Both exporters are run end to end with a fake HOME.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LOCAL_CONFIG_PATH, readLocalConfig, launchdPrefixesFrom, usageWorkflowsFrom } from "../local-config.mjs";
import { DEFAULT_LABEL_PREFIXES, resolvePrefixes } from "../export-automation-health.mjs";
import { buildWorkflowRules, classifyWorkflow } from "../export-usage-stats.mjs";

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = (p) => mkdtempSync(path.join(os.tmpdir(), `local-config-${p}-`));
const writeConfig = (vault, obj) => {
  mkdirSync(path.join(vault, "Instance"), { recursive: true });
  writeFileSync(path.join(vault, LOCAL_CONFIG_PATH), typeof obj === "string" ? obj : JSON.stringify(obj));
};
const run = (script, vault, home, extra = []) =>
  spawnSync(process.execPath, [path.join(SCRIPTS, script), vault, ...extra], { env: { ...process.env, HOME: home }, encoding: "utf8" });

test("LC-1 the config lives in the instance-owned Instance folder", () => {
  assert.equal(LOCAL_CONFIG_PATH, "Instance/local-config.json");
});

test("LC-2 neutral defaults: no owner prefix, no owner command bucket", () => {
  assert.deepEqual(DEFAULT_LABEL_PREFIXES, ["com.aios."]);
  const rules = buildWorkflowRules(new Set());
  assert.deepEqual(rules.map((r) => r.key), ["telegram-bridge", "telegram-ingest", "learning-scan", "interactive"]);
  const ctx = { project: "p", sessionId: "s", firstCommand: "/acme-email-router", firstUserContent: "" };
  assert.equal(classifyWorkflow(rules, ctx).key, "interactive", "an owner-specific command is plain interactive by default");
});

test("LC-3 readLocalConfig: missing file is empty, broken JSON is empty with a warning, a value is read", () => {
  const v = tmp("read");
  assert.deepEqual(readLocalConfig(v), {});
  writeConfig(v, "{ not json");
  const warnings = [];
  assert.deepEqual(readLocalConfig(v, (m) => warnings.push(m)), {});
  assert.match(warnings.join(), /Instance\/local-config\.json: not valid JSON/);
  writeConfig(v, { launchdLabelPrefixes: ["org.example."] });
  assert.deepEqual(readLocalConfig(v), { launchdLabelPrefixes: ["org.example."] });
});

test("LC-4 launchd prefixes: CLI beats config beats default; bad config values fall back", () => {
  assert.deepEqual(launchdPrefixesFrom({ launchdLabelPrefixes: ["org.example.", " net.demo. "] }), ["org.example.", "net.demo."]);
  for (const bad of [undefined, "org.example.", [], [""], [1], ["ok.", 2]]) assert.equal(launchdPrefixesFrom({ launchdLabelPrefixes: bad }), null, JSON.stringify(bad));
  const cfg = { launchdLabelPrefixes: ["org.example."] };
  assert.deepEqual(resolvePrefixes(undefined, cfg), ["org.example."]);
  assert.deepEqual(resolvePrefixes("net.cli.", cfg), ["net.cli."]);
  assert.deepEqual(resolvePrefixes(undefined, {}), ["com.aios."]);
});

test("LC-5 usage workflows from config: exact command and prefix, inserted before the catch-alls, bad entries dropped", () => {
  const cfg = {
    usageWorkflows: [
      { key: "report", label: "Weekly report", command: "/acme-report" },
      { key: "acme-other", label: "Acme (other)", commandPrefix: "/acme-" },
      { key: "no-slash", label: "x", command: "acme" },
      { key: "both", label: "x", command: "/a", commandPrefix: "/a" },
      { label: "no key", command: "/b" },
      { key: "interactive", label: "shadow", command: "/c" },
    ],
  };
  const extra = usageWorkflowsFrom(cfg);
  assert.deepEqual(extra.map((r) => r.key), ["report", "acme-other"]);
  const rules = buildWorkflowRules(new Set(), extra);
  assert.deepEqual(rules.map((r) => r.key), ["telegram-bridge", "telegram-ingest", "report", "acme-other", "learning-scan", "interactive"]);
  const at = (cmd) => classifyWorkflow(rules, { project: "p", sessionId: "s", firstCommand: cmd, firstUserContent: "" });
  assert.equal(at("/acme-report").label, "Weekly report");
  assert.equal(at("/acme-other-thing").key, "acme-other");
  assert.equal(at("/acme-reportx").key, "acme-other", "command is an exact match");
  assert.equal(at("/elsewhere").key, "interactive");
  assert.equal(at(undefined).key, "interactive");
});

function fakeLaunchAgent(home, label) {
  const dir = path.join(home, "Library", "LaunchAgents");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, `${label}.plist`),
    `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n` +
      `<plist version="1.0"><dict><key>Label</key><string>${label}</string><key>StartInterval</key><integer>3600</integer></dict></plist>\n`
  );
}

test("LC-6 automation-health end to end: the vault config picks the jobs and the output names the prefixes it used", { skip: process.platform !== "darwin" }, () => {
  const home = tmp("home");
  fakeLaunchAgent(home, "org.example.nightly");
  fakeLaunchAgent(home, "com.aios.morning");
  const out = (vault) => JSON.parse(readFileSync(path.join(vault, "Operations/usage/automation-health.json"), "utf8"));

  const plain = tmp("vault-plain");
  assert.equal(run("export-automation-health.mjs", plain, home).status, 0);
  assert.deepEqual(out(plain).jobs.map((j) => j.label), ["com.aios.morning"]);
  assert.deepEqual(out(plain).labelPrefixes, ["com.aios."]);

  const configured = tmp("vault-cfg");
  writeConfig(configured, { launchdLabelPrefixes: ["org.example."] });
  const r = run("export-automation-health.mjs", configured, home);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(out(configured).jobs.map((j) => j.label), ["org.example.nightly"]);
  assert.deepEqual(out(configured).labelPrefixes, ["org.example."]);

  assert.equal(run("export-automation-health.mjs", configured, home, ["com.aios."]).status, 0);
  assert.deepEqual(out(configured).jobs.map((j) => j.label), ["com.aios.morning"], "the CLI argument still overrides the config");
});

test("LC-7 usage-stats end to end: a configured command names its own workflow bucket", () => {
  const home = tmp("home-usage");
  const proj = path.join(home, ".claude", "projects", "-tmp-demo");
  mkdirSync(proj, { recursive: true });
  const ts = new Date().toISOString();
  writeFileSync(
    path.join(proj, "11111111-1111-1111-1111-111111111111.jsonl"),
    [
      { type: "user", timestamp: ts, message: { content: "<command-name>/acme-report</command-name>" } },
      { type: "assistant", timestamp: ts, message: { model: "claude-sonnet-4-5", usage: { input_tokens: 10, output_tokens: 5 } } },
    ].map((o) => JSON.stringify(o)).join("\n") + "\n"
  );
  const keys = (vault) => JSON.parse(readFileSync(path.join(vault, "Operations/usage/usage-stats.json"), "utf8")).workflows.map((w) => `${w.key}:${w.label}`);

  const plain = tmp("usage-plain");
  assert.equal(run("export-usage-stats.mjs", plain, home).status, 0);
  assert.deepEqual(keys(plain), ["interactive:Interactive"]);

  const configured = tmp("usage-cfg");
  writeConfig(configured, { usageWorkflows: [{ key: "report", label: "Weekly report", command: "/acme-report" }] });
  const r = run("export-usage-stats.mjs", configured, home);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(keys(configured), ["report:Weekly report"]);
});
