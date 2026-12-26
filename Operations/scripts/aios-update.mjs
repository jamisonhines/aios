#!/usr/bin/env node
// AIOS update engine: pure git and file operations, zero model tokens.
//
//   aios-update.mjs check [--instance DIR] [--template SRC] [--ref REF] [--dry-run] [--json]
//   aios-update.mjs apply [--instance DIR] [--template SRC] [--ref REF] [--dry-run]
//                         [--adopt] [--accept-collisions] [--allow-safety-config] [--allow-code] [--expect-commit SHA] [--json]
//
// The wall between framework and instance content is the fenced
// `aios-framework-paths` block in Operations/template-manifest.md, read from the
// FETCHED template, never from the instance. See that file for the rules.
//
// Exit codes: 0 ok, 1 usage or unexpected error, 2 template fetch failed,
// 3 refused (dirty framework paths, collisions, unbaselined files, detached HEAD, a template that moved since --expect-commit).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MANIFEST_PATH = 'Operations/template-manifest.md';
export const STATE_DIR = '.aios-update';
export const OVERRIDES_DIR = 'overrides';
export const STATUS_FILE = 'status.json';
export const STATE_FILE = 'state.json';
export const CONFIG_FILE = 'config.json';
export const CACHE_DIR = 'cache';
export const FENCE = 'aios-framework-paths';
export const VERSION_FILE = 'VERSION';
export const CHANGELOG_FILE = 'CHANGELOG.md';
// The names other tools (the dashboard card, a human, a test) rely on. Pinned by value in the tests.
export const PATHS = { stateDir: STATE_DIR, statusFile: STATUS_FILE, stateFile: STATE_FILE, configFile: CONFIG_FILE, cacheDir: CACHE_DIR, overridesDir: OVERRIDES_DIR, manifest: MANIFEST_PATH, fence: FENCE, versionFile: VERSION_FILE, changelogFile: CHANGELOG_FILE };
// The fetch cache lives under the git common dir (never in the working tree), so only the status file needs ignoring.
const STATE_GITIGNORE = `${STATUS_FILE}\n`;
// Instance-owned agent-host settings: the engine never creates or edits these, whatever a template manifest says.
const NEVER_WRITE = new Set(['.claude/settings.json', '.claude/settings.local.json']);
export const isNeverWrite = p => NEVER_WRITE.has(String(p).toLowerCase());
// ------------------------------------------------- the safety gate (hard rule 9): gated by what can execute
// An update must never change something that runs, or configures what runs, without a Reviewer pass. The gate is
// structural, and the command parser below is an extra line, never the only one:
//  1. by PATH: .claude/**, .pi/**, .agents/**, .mcp.json (and each of them, plus .claude-plugin/, at any depth), Operations/scripts/**, Operations/learning-scan/**,
//     Operations/dispatch-bridge/**, .obsidian/plugins/** (except the dashboard's three built files, which are code),
//     and any settings*.json anywhere. Markdown documents (*.md) under Operations/scripts/ are exempt from the path rule
//     (plain readmes no host executes); the content rules still apply, including the permission-frontmatter rule below;
//  2. by CONTENT TYPE, as an allowlist: a framework file is safety config UNLESS it is a known-inert type (.md, .txt except
//     requirements*/constraints*, .gitkeep, .css, images, the exact names LICENSE and VERSION) and outside the paths above.
//     An executable bit or a shebang first line gates a file even when its type is on the list. Everything else is gated:
//     .gitignore, .env*, .mts, Makefile, any extensionless file;
//  3. by HOOK REFERENCE (the extra): every path named by a `command` (hooks, statusLine, mcp servers), apiKeyHelper
//     (and the other settings helpers) or a hooks: block in subagent/skill frontmatter, in the template's AND the instance's files.
//     A command the parser cannot fully resolve is reported "unresolved hook command, gated broadly" and gates every
//     template path that appears in it (as a substring, as a basename token, or under a directory token).
// Fail closed: a settings or .mcp.json file that exists but cannot be read or parsed gates EVERY path for that run.
// Agent-host folders (REQ-C4): pi loads `.agents/skills` from the working folder and every ancestor, pi-subagents reads
// agent files from `<project>/.agents/`, and both hosts read `.claude/`, `.pi/` and `.mcp.json` from whatever folder they
// start in, so a copy at any depth is gated too. `.claude-plugin/` marks a Claude Code plugin (hooks, MCP servers).
const HOST_FOLDER_RE = /(^|\/)(\.claude|\.pi|\.agents|\.claude-plugin)(\/|$)/i;
const PATH_RULES = [
  [/^\.claude(\/|$)/i, '.claude/**'],
  [/^\.pi(\/|$)/i, '.pi/**'],
  [/^\.agents(\/|$)/i, '.agents/**'],
  [/^\.mcp\.json$/i, '.mcp.json'],
  [/(^|\/)\.claude(\/|$)/i, '.claude/** (any depth)'],
  [/(^|\/)\.pi(\/|$)/i, '.pi/** (any depth)'],
  [/(^|\/)\.agents(\/|$)/i, '.agents/** (any depth)'],
  [/(^|\/)\.claude-plugin(\/|$)/i, '.claude-plugin/** (any depth)'],
  [/(^|\/)\.mcp\.json$/i, '.mcp.json (any depth)'],
  [/^operations\/scripts(\/|$)/i, 'Operations/scripts/**'],
  [/^operations\/learning-scan(\/|$)/i, 'Operations/learning-scan/**'],
  [/^operations\/dispatch-bridge(\/|$)/i, 'Operations/dispatch-bridge/**'],
  [/^\.obsidian\/plugins(\/|$)/i, '.obsidian/plugins/** (every file but the dashboard\'s three built files)', p => isCode(p)],
  [/(^|\/)settings[^/]*\.json$/i, 'settings*.json anywhere'],
];
// Markdown readmes under Operations/scripts/ are documents no host executes (REQ-F3, narrowed by REQ-F7). Every file under
// .claude/ and .pi/ stays safety config by path, markdown included (REQ-F6, the owner decided both folders always need a Reviewer pass).
const DOC_EXEMPT_RE = /^operations\/scripts\/.+\.md$/i;
export const isGatedFolderDoc = p => DOC_EXEMPT_RE.test(String(p)) && !HOST_FOLDER_RE.test(String(p));
export const pathRuleReason = p => {
  if (isGatedFolderDoc(p)) return null;
  const hit = PATH_RULES.find(([re, , except]) => re.test(String(p)) && !(except && except(p)));
  return hit ? `path rule: ${hit[1]}` : null;
};
const INERT_EXT_RE = /\.(md|txt|css|png|jpe?g|gif|svg|webp|ico)$/i;
const INERT_NAMES = new Set(['LICENSE', 'VERSION', '.gitkeep']);
const DEPENDENCY_TXT_RE = /^(requirements|constraints)[^/]*\.txt$/i; // pip reads these and installs what they name
/** A known-inert type: the only content a framework file may have to escape the gate (before the exec bit and shebang checks). */
export const isInertType = p => {
  const base = String(p).split('/').pop();
  if (INERT_NAMES.has(base)) return true;
  return INERT_EXT_RE.test(base) && !DEPENDENCY_TXT_RE.test(base);
};
// ------------------------------------------------- the code gate: Obsidian plugin files
// Obsidian runs whatever sits in a plugin folder as the app's own code. Exactly the dashboard's three built files are
// "code": `check` lists them under codeChanges and `apply` refuses them unless --allow-code is passed. This is the owner's
// consent, not a Reviewer pass, so it is a separate flag: --allow-code never unlocks safety config, and
// --allow-safety-config never unlocks code. The set is exact and case-sensitive, whatever a future manifest lists: every
// other path under .obsidian/plugins/ (another plugin, any data.json) is safety config by path rule. Code files are exempt
// only from the inert-type content rule; a hook reference, an executable bit or a shebang still makes them safety config.
const CODE_PATHS = new Set(['.obsidian/plugins/aios-dashboard/main.js', '.obsidian/plugins/aios-dashboard/manifest.json', '.obsidian/plugins/aios-dashboard/styles.css']);
export const isCode = p => CODE_PATHS.has(String(p));
export const PLUGIN_ID = 'aios-dashboard';
export const PLUGIN_MANIFEST = `.obsidian/plugins/${PLUGIN_ID}/manifest.json`;
export const CODE_NOTE = 'Code changes: the dashboard plugin (apply needs --allow-code)';
// The check --json shape the dashboard card reads. Bump when a field the card relies on changes.
// 3: apply accepts --expect-commit (the card passes the template.commit it showed the owner).
export const STATUS_SCHEMA = 3;
// ------------------------------------------------- permission frontmatter (REQ-F5, Dispatch ruling 2026-10-23)
// A markdown file whose frontmatter grants or changes permissions is permission policy (hard rule 9, "custom tool policy
// or matcher"), not a plain document, wherever it sits. Keys compared case-insensitively with - and _ ignored. Sources:
//  - Claude Code subagents, skills and commands: tools, disallowedTools, allowed-tools, disallowed-tools, permissionMode,
//    mcpServers, hooks (Claude Code docs: sub-agents, skills, slash commands, hooks);
//  - pi-subagents 0.70.1 agent files (src/agents/agents.js, the frontmatter.* reads in the agent loader and the Pi-only
//    field list in validateExternalRunnerProfile): tools, excludeTools, extensions, subagentOnlyExtensions, permission,
//    permissions, mutationTools, allowNestedSubagents, allowedAgents, maxSubagentDepth, toolBudget, runner (an
//    external-cli runner runs a command); pi skills: allowed-tools (pi docs/skills.md).
const PERMISSION_KEYS = new Set(['tools', 'allowedtools', 'disallowedtools', 'permissionmode', 'mcpservers', 'hooks', 'excludetools', 'extensions', 'subagentonlyextensions', 'permission', 'permissions', 'mutationtools', 'allownestedsubagents', 'allowedagents', 'maxsubagentdepth', 'toolbudget', 'runner']);
const normKey = k => k.toLowerCase().replace(/[-_]/g, '');
/**
 * The leading frontmatter of a markdown file, read FAIL CLOSED (REQ-F7). Returns null (no frontmatter, or plain keys only),
 * {keys: [...]} (permission-bearing keys as written), or {unreadable: why} for anything this reader does not fully model:
 * a BOM, CRLF, blank lines before the opening, an opening or closing line that is not exactly ---, a closing --- inside a line
 * (Claude Code closes at the first --- anywhere), no closing, a second block right after the first, a top-level line that is
 * not a plain `key: value`, a flow mapping, an anchor, alias, tag or merge key, or a nested line that starts with YAML syntax.
 */
export function frontmatterPolicy(text) {
  const t = String(text);
  const bad = why => ({ unreadable: why });
  if (t.startsWith('\uFEFF')) return /^\uFEFF\s*---/.test(t) ? bad('byte order mark before the opening ---') : null;
  if (!t.startsWith('---')) return /^\s+---/.test(t) ? bad('blank lines before the opening ---') : null;
  if (t.includes('\r')) return bad('CRLF line endings');
  const firstEnd = t.indexOf('\n');
  if (firstEnd === -1 || t.slice(0, firstEnd) !== '---') return bad('opening line is not exactly ---');
  const close = t.indexOf('---', firstEnd + 1);
  if (close === -1) return bad('no closing ---');
  const closeEnd = t.indexOf('\n', close) === -1 ? t.length : t.indexOf('\n', close);
  if (t[close - 1] !== '\n' || t.slice(close, closeEnd) !== '---') return bad('closing line is not exactly ---');
  if (/^\s*---/.test(t.slice(closeEnd + 1).replace(/^\n+/, ''))) return bad('a second --- block follows the first');
  const keys = [];
  for (const line of t.slice(firstEnd + 1, close - 1).split('\n')) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (line.includes('{')) return bad('flow mapping');
    let key;
    if (!/^\s/.test(line)) {
      const m = /^([A-Za-z][A-Za-z0-9_-]*):(?:[ \t]+(.*))?$/.exec(line);
      if (!m) return bad('a top-level line that is not a plain key: value');
      if (/^[&*!]/.test((m[2] || '').trim())) return bad('anchor, alias or tag');
      key = m[1];
    } else {
      const rest = line.replace(/^\s+(?:-\s+)?/, '');
      if (/^["'?!&*:|>%@`<]/.test(rest)) return bad('a nested line that starts with YAML syntax');
      key = /^([A-Za-z][A-Za-z0-9_-]*)\s*:(?:\s|$)/.exec(rest)?.[1];
    }
    if (key && PERMISSION_KEYS.has(normKey(key)) && !keys.includes(key)) keys.push(key);
  }
  return keys.length ? { keys } : null;
}
/** Permission-bearing keys in a markdown file's leading frontmatter (as written), or [] (also when unreadable). */
export const permissionKeys = text => frontmatterPolicy(text)?.keys ?? [];
/** The permission-policy reason text for a markdown file's contents, or null. */
export const frontmatterPolicyText = text => {
  const f = frontmatterPolicy(text);
  if (!f) return null;
  return f.unreadable ? `frontmatter the engine cannot read cleanly (${f.unreadable})` : `frontmatter key ${f.keys.join(', ')}`;
};
const isMarkdown = p => /\.md$/i.test(String(p));
// ------------------------------------------------- managed blocks
// A framework list file (an index) may carry ONE template-owned block between these exact lines; the instance owns every
// byte outside it (a `## Local` section). The update replaces only the block. Prior art: Ansible blockinfile.
export const BLOCK_START = '<!-- aios:template start -->';
export const BLOCK_END = '<!-- aios:template end -->';
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/;
// The fix an owner can act on when the instance copy's markers are broken (findBlock's `why` says what is wrong).
const MARKERS_FIX = `To fix it, put back the two marker lines exactly as in the template (${BLOCK_START} and ${BLOCK_END}, each on its own line), or delete the file and commit the deletion to take the template's copy (copy your own rows out first). --accept-collisions does not override this.`;
/**
 * Find the managed block in a file's bytes, read FAIL CLOSED. Returns {state: 'none'} (no line mentions aios:template),
 * {state: 'ok', before, inner, after} (strings; before ends with the start line, after begins with the end line, so
 * before + inner + after is the file byte for byte), or {state: 'bad', why} for anything else: bytes that are not valid
 * UTF-8, a line that mentions aios:template but is not exactly a marker (indented, CRLF, inline), a marker inside a fenced
 * code block, a missing, duplicated, nested or out-of-order marker.
 */
export function findBlock(buf) {
  const text = buf.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(buf)) return { state: 'bad', why: 'the file is not valid UTF-8 text' };
  const bad = why => ({ state: 'bad', why });
  const starts = [];
  const ends = [];
  let fence = null;
  let at = 0;
  for (const line of text.split('\n')) {
    const here = at;
    at += line.length + 1;
    if (fence) {
      const m = FENCE_OPEN_RE.exec(line);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.slice(m[0].length).trim()) fence = null;
      else if (/aios:template/i.test(line)) return bad('a marker line sits inside a fenced code block (between ``` or ~~~ lines)');
      continue;
    }
    const open = FENCE_OPEN_RE.exec(line);
    if (open && !(open[1][0] === '`' && line.slice(open[0].length).includes('`'))) { fence = open[1]; continue; }
    if (!/aios:template/i.test(line)) continue;
    if (line === BLOCK_START) starts.push(here);
    else if (line === BLOCK_END) ends.push(here);
    else return bad(`a marker line is not exactly a marker on its own line (extra spaces, Windows line endings or other text on it): ${JSON.stringify(line.slice(0, 60))}`);
  }
  if (!starts.length && !ends.length) return { state: 'none' };
  if (starts.length > 1 || ends.length > 1) return bad('there is more than one start marker or end marker');
  if (!ends.length) return bad('the end marker is missing');
  if (!starts.length) return bad('the start marker is missing');
  if (ends[0] < starts[0]) return bad('the end marker comes before the start marker');
  const innerAt = starts[0] + BLOCK_START.length + 1;
  return { state: 'ok', before: text.slice(0, innerAt), inner: text.slice(innerAt, ends[0]), after: text.slice(ends[0]) };
}

/** info: {exec: bool, shebang: bool | () => bool, policy: string | () => string | null}. Content rule reason, or null. */
export const contentRuleReason = (p, info = {}) => {
  if (info.exec) return 'content rule: executable bit';
  if (!isCode(p) && !isInertType(p)) return 'content rule: not a known-inert type';
  if (typeof info.shebang === 'function' ? info.shebang() : info.shebang) return 'content rule: shebang first line';
  const policy = isMarkdown(p) ? (typeof info.policy === 'function' ? info.policy() : info.policy) : null;
  if (policy) return `permission policy: ${policy}`;
  return null;
};
export const isSafetyConfig = (p, gate, info) => Boolean(safetyReason(p, gate, info));
export const REVIEWER_NOTE = 'Reviewer required (hard rule 9)';
const ACTIONS = new Set(['framework', 'seed', 'hold', 'skip']);

const SETTINGS_FILES = ['.claude/settings.json', '.claude/settings.local.json', '.mcp.json'];
// Settings keys whose string value is a program Claude Code runs.
const HELPER_KEYS = new Set(['apikeyhelper', 'awsauthrefresh', 'awscredentialexport', 'otelheadershelper', 'headershelper']);
export const NO_GATE = Object.freeze({ exact: new Map(), prefixes: [], failClosed: null, unresolved: [], registered: [] });

function collectCommands(node, out = []) {
  if (Array.isArray(node)) { for (const v of node) collectCommands(v, out); return out; }
  if (node && typeof node === 'object') {
    if (typeof node.command === 'string') out.push(Array.isArray(node.args) ? [node.command, ...node.args.filter(a => typeof a === 'string')].join(' ') : node.command);
    for (const [k, v] of Object.entries(node)) {
      if (HELPER_KEYS.has(k.toLowerCase()) && typeof v === 'string') out.push(v);
      else if (k !== 'command' || typeof v !== 'string') collectCommands(v, out);
    }
  }
  return out;
}

/** String values under an `env` key (settings env, MCP server env): BASH_ENV and NODE_OPTIONS make a path run implicitly. */
function collectEnvValues(node, out = []) {
  if (Array.isArray(node)) { for (const v of node) collectEnvValues(v, out); return out; }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k.toLowerCase() === 'env' && v && typeof v === 'object' && !Array.isArray(v)) { for (const x of Object.values(v)) if (typeof x === 'string') out.push(x); }
      else collectEnvValues(v, out);
    }
  }
  return out;
}

/**
 * What a hooks: block in markdown frontmatter registers. commands: every `command:` value found (block style, flow style,
 * value on the next line, block scalars). odd: reasons the block is not plain block-style YAML (flow style, value on the
 * next line, or a `command` the line reader could not capture); the caller then gates the whole frontmatter text broadly.
 */
export function frontmatterHooks(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text));
  if (!m || !/^\s*hooks\s*:/m.test(m[1].replace(/\r/g, ''))) {
    // Fail closed, as the permission reader does (review3 m-2): a header this line reader finds no hooks block in, but
    // which that reader cannot model (`--- ` opening, a BOM, a quoted key), may still register hooks for Claude Code,
    // so every template path named anywhere in the file is gated broadly.
    const policy = frontmatterPolicy(text);
    if (policy?.unreadable) return { commands: [], odd: [`frontmatter the engine cannot read cleanly (${policy.unreadable})`], frontmatter: String(text) };
    return { commands: [], odd: [], frontmatter: '' };
  }
  const fm = m[1].replace(/\r/g, '');
  const lines = fm.split('\n');
  const commands = [];
  const odd = new Set();
  if (/^\s*hooks\s*:\s*[{[]/m.test(fm)) odd.add('flow-style hooks');
  for (let i = 0; i < lines.length; i++) {
    const c = /^(\s*)(?:-\s*)?command\s*:\s*(.*)$/.exec(lines[i]);
    if (!c) continue;
    let v = c[2].trim();
    if (/^[|>][-+]?$/.test(v)) {
      const block = [];
      while (i + 1 < lines.length && (/^\s/.test(lines[i + 1]) && lines[i + 1].search(/\S/) > c[1].length)) block.push(lines[++i].trim());
      v = block.join(' ');
    } else if (v === '') {
      odd.add('command value on the next line');
      const nxt = lines.slice(i + 1).find(l => l.trim());
      v = nxt ? nxt.trim().replace(/^["']|["']$/g, '') : '';
    } else if ((v.startsWith('"') && v.endsWith('"') && v.length > 1) || (v.startsWith("'") && v.endsWith("'") && v.length > 1)) v = v.slice(1, -1);
    if (v) commands.push(v);
  }
  // Any other `command` key (flow style, inline list items) the line reader did not capture.
  for (const mm of fm.matchAll(/[{,\[]\s*["']?command["']?\s*:\s*("([^"]*)"|'([^']*)'|([^,}\]\n]+))/g)) {
    odd.add('flow-style command');
    const v = (mm[2] ?? mm[3] ?? mm[4] ?? '').trim();
    if (v) commands.push(v);
  }
  if ((fm.match(/[\s{,[-]["']?command["']?\s*:/g) || []).length > commands.length) odd.add('a command key the line reader could not capture');
  return { commands, odd: [...odd], frontmatter: fm };
}
/** Back-compat: just the commands. */
export const frontmatterCommands = text => frontmatterHooks(text).commands;

const PLAIN_VAR = /^\$(?:CLAUDE_PROJECT_DIR|\{CLAUDE_PROJECT_DIR\})(?=\/|$)/;

/**
 * Split a shell command into tokens, outside-quote operators separate tokens. Flags a command it cannot fully resolve:
 * $(...), backticks, escapes, an unterminated quote, quotes in the middle of a token (other than the plain
 * "$CLAUDE_PROJECT_DIR" prefix), a cd, a variable other than plain $CLAUDE_PROJECT_DIR, a glob.
 */
export function tokenizeCommand(cmd) {
  const src = String(cmd).replace(/(["'])(\$(?:CLAUDE_PROJECT_DIR|\{CLAUDE_PROJECT_DIR\}))\1(?=\/|\s|$)/g, '$2');
  const tokens = [];
  const why = new Set();
  let cur = '';
  let segs = 0;
  let live = false;
  let q = null;
  const push = () => { if (live) tokens.push({ text: cur }); cur = ''; segs = 0; live = false; };
  let prev = 'none'; // none | plain | quoted
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === q) { q = null; continue; }
      if (c === '\\' && q === '"') { why.add('escape'); }
      if (c === '`' || (c === '$' && src[i + 1] === '(')) why.add('command substitution');
      cur += c; continue;
    }
    if (c === '"' || c === "'") {
      q = c; live = true;
      if (prev === 'plain' || prev === 'quoted') { segs++; if (cur) why.add('quote in the middle of a token'); }
      else segs++;
      prev = 'quoted'; continue;
    }
    if (c === '\\') { why.add('escape'); live = true; cur += src[++i] ?? ''; prev = 'plain'; continue; }
    if (c === '`' || (c === '$' && src[i + 1] === '(')) { why.add('command substitution'); }
    if (/\s/.test(c) || ';&|<>()`'.includes(c)) { push(); prev = 'none'; continue; }
    if (prev === 'quoted') { why.add('quote in the middle of a token'); segs++; }
    else if (prev === 'none') segs++;
    live = true; cur += c; prev = 'plain';
  }
  if (q) why.add('unterminated quote');
  push();
  const nested = [];
  for (const [i, t] of tokens.entries()) {
    if (i > 0 && /\s/.test(t.text) && /^-[A-Za-z]*c$/.test(tokens[i - 1].text)) { why.add('nested command string'); nested.push(t.text); }
    if (t.text === 'eval') why.add('eval');
    if (t.text === 'cd' || t.text === 'pushd') why.add('cd');
    if (!['[', ']', '[[', ']]'].includes(t.text) && /[*?[]/.test(t.text)) why.add('glob'); // a bare [ ... ] is the test builtin, not a glob
    if (/^~/.test(t.text)) why.add('home expansion');
    if (/\$/.test(t.text.replace(PLAIN_VAR, ''))) why.add('variable expansion');
  }
  return { tokens: tokens.map(t => t.text), unresolvedWhy: [...why], nested };
}

/**
 * Paths a shell command names. Returns {paths, prefixes, tokens, unresolvedWhy}; paths are relative to the instance,
 * forward slashes. roots: absolute checkout roots (the instance, its realpath, sibling worktrees); an absolute path under
 * one is mapped to a relative path.
 */
export function commandPaths(cmd, roots = []) {
  const { tokens, unresolvedWhy: why0, nested } = tokenizeCommand(cmd);
  const unresolvedWhy = [...why0];
  const paths = new Set();
  const prefixes = new Set();
  const outside = [];
  const words = new Set();
  // bash -c "..." and sh -c '...': the inner string is a command of its own. Read it too, and keep it announced.
  for (const inner of nested) {
    const r = commandPaths(inner, roots);
    for (const x of r.paths) paths.add(x);
    for (const x of r.prefixes) prefixes.add(x);
    for (const x of r.outside) outside.push(x);
    for (const x of r.tokens) words.add(x);
    for (const w of r.unresolvedWhy) if (!unresolvedWhy.includes(w)) unresolvedWhy.push(w);
  }
  for (let tok of tokens) {
    if (nested.includes(tok)) continue;
    tok = tok.replace(/\/{2,}/g, '/');
    const explicit = tok.includes('/'); // a bare word is only a path when a template file has that name
    const hadVar = PLAIN_VAR.test(tok);
    tok = tok.replace(PLAIN_VAR, '');
    if (hadVar) { if (!tok.startsWith('/')) continue; tok = tok.slice(1); }
    else if (path.isAbsolute(tok)) {
      const root = roots.find(r => tok === r || tok.startsWith(`${r}/`));
      if (!root) { outside.push(tok); words.add(tok.replace(/^\/+/, '').toLowerCase()); continue; }
      tok = tok.slice(root.length + 1);
    }
    const dyn = tok.search(/[$*?[{]/);
    if (dyn >= 0) { tok = tok.slice(0, tok.lastIndexOf('/', dyn) + 1); if (!tok) continue; }
    const norm = path.posix.normalize(tok).replace(/\/$/, '');
    if (!norm || norm === '.' || norm.startsWith('..') || path.isAbsolute(norm)) continue;
    words.add(norm.toLowerCase());
    if (dyn >= 0) { prefixes.add(`${norm}/`); continue; }
    if (!explicit && !/\.[A-Za-z0-9]+$/.test(norm)) continue;
    paths.add(norm);
  }
  return { paths: [...paths], prefixes: [...prefixes], tokens: [...words], outside, unresolvedWhy };
}

/**
 * Build the hook-reference gate. sources: [{label, name, kind: 'json'|'md', text|null, unreadable}].
 * ctx: {instance, roots, treePaths}. treePaths is the template's file list, used for the broad gating of unresolved commands.
 * This is the announcement layer: the path and content rules already gate everything that can run by itself.
 */
export function buildHookGate(sources, ctx = {}) {
  const { instance = null, roots = [], treePaths = [] } = Array.isArray(ctx) ? { roots: ctx } : ctx;
  const gate = { exact: new Map(), prefixes: [], failClosed: null, unresolved: [], registered: [] };
  const add = (p, why) => { gate.registered.push(p); if (!gate.exact.has(p.toLowerCase())) gate.exact.set(p.toLowerCase(), why); };
  const addPrefix = (p, why) => { gate.registered.push(`${p}*`); gate.prefixes.push({ prefix: p.toLowerCase(), why }); };
  // Every template path that appears in `text` (substring), as a basename or whole-path token, or under a folder token.
  const broadMatches = (text, tokens) => {
    const low = String(text).toLowerCase();
    const toks = new Set(tokens);
    const hits = [];
    for (const t of treePaths) {
      const lowT = t.toLowerCase();
      const segs = lowT.split('/');
      const base = segs[segs.length - 1];
      const underDir = segs.slice(0, -1).some((_, i) => toks.has(segs.slice(0, i + 1).join('/')));
      if (low.includes(lowT) || toks.has(base) || underDir) hits.push(t);
    }
    return hits;
  };
  const wordsOf = text => String(text).split(/[\s'"`;&|<>(),={}[\]:]+/).map(w => w.replace(/^\.?\//, '').toLowerCase()).filter(Boolean);
  for (const src of sources) {
    const where = `${src.label} ${src.name}`;
    const items = []; // {cmd, force: [why], quiet}
    if (src.unreadable) { gate.failClosed ??= `${where} exists but could not be read (${src.unreadable})`; continue; }
    if (src.text === null || src.text === undefined) continue;
    if (src.kind === 'md') {
      const h = frontmatterHooks(src.text);
      // The file that defines a hook is safety config itself (replacing it adds, changes or removes that hook).
      if (h.frontmatter && !gate.exact.has(src.name.toLowerCase())) gate.exact.set(src.name.toLowerCase(), `hook definition: ${where} has a hooks: block`);
      for (const cmd of h.commands) items.push({ cmd, force: [] });
      if (h.odd.length) items.push({ cmd: h.frontmatter, force: h.odd, whole: true });
    } else {
      let doc;
      try { doc = JSON.parse(src.text); } catch (e) { gate.failClosed ??= `${where} exists but could not be parsed (${e.message.slice(0, 80)})`; continue; }
      if (!doc || typeof doc !== 'object' || Array.isArray(doc)) { gate.failClosed ??= `${where} exists but is not a JSON object`; continue; }
      for (const cmd of collectCommands(doc)) items.push({ cmd, force: [] });
      // An env value that names a template path (BASH_ENV, NODE_OPTIONS --require ...) runs it implicitly. Announced only when it names one.
      for (const cmd of collectEnvValues(doc)) items.push({ cmd, force: ['env value'], quiet: true });
    }
    for (const { cmd, force, quiet, whole } of items) {
      const shown = whole ? `hooks: block (${force.join(', ')})` : (cmd.length > 70 ? `${cmd.slice(0, 67)}...` : cmd);
      const r = whole ? { paths: [], prefixes: [], tokens: wordsOf(cmd), outside: [], unresolvedWhy: [] } : commandPaths(cmd, roots);
      const { paths, prefixes, tokens, outside } = r;
      const unresolvedWhy = [...r.unresolvedWhy, ...force.filter(f => !r.unresolvedWhy.includes(f))];
      const broad = `hook reference: unresolved hook command, gated broadly (${unresolvedWhy.join(', ')}): ${where}: ${shown}`;
      const hits = unresolvedWhy.length ? broadMatches(cmd, tokens) : [];
      if (quiet && !hits.length) continue; // an env value that names no template path is not a finding
      // An unresolved command is reported as such for every path it names, resolved or not.
      const why = unresolvedWhy.length ? broad : `hook reference: ${where} registers it: ${shown}`;
      for (const p of paths) {
        add(p, why);
        if (instance) {
          const abs = path.join(instance, p);
          try {
            const real = realpathSync(abs);
            const base = realpathSync(instance);
            if (real !== abs && real.startsWith(`${base}/`)) add(real.slice(base.length + 1), `${why} (symlink target of ${p})`);
          } catch { /* absent: nothing to resolve */ }
        }
        if (treePaths.some(t => t.toLowerCase().startsWith(`${p.toLowerCase()}/`))) addPrefix(`${p}/`, why);
      }
      for (const p of prefixes) addPrefix(p, why);
      for (const abs of outside) {
        const low = abs.toLowerCase();
        for (const t of treePaths) if (low.endsWith(`/${t.toLowerCase()}`)) add(t, `${why} (absolute path outside this checkout)`);
      }
      // A bare word that equals a template path (a root-level file, `bash guard`) is a reference too.
      if (!whole) { const toks = new Set(tokens); for (const t of treePaths) if (toks.has(t.toLowerCase())) add(t, why); }
      if (unresolvedWhy.length) {
        gate.unresolved.push({ where, command: whole ? shown : cmd, why: unresolvedWhy });
        for (const t of hits) add(t, broad);
      }
    }
  }
  gate.registered = [...new Set(gate.registered)].sort();
  return gate;
}

/** Why a path is safety config because of a registered hook (null when it is not). */
export function gateReason(gate, p) {
  const low = String(p).toLowerCase();
  const hit = gate.exact.get(low);
  if (hit) return hit;
  const pre = gate.prefixes.find(x => low.startsWith(x.prefix));
  if (pre) return pre.why;
  if (gate.failClosed) return `${gate.failClosed}, so every path is safety config for this run`;
  return null;
}
/** The reason a path is safety config, or null. Order: path rule, hook reference, content rule. */
export function safetyReason(p, gate = NO_GATE, info = {}) {
  return pathRuleReason(p) ?? (gate && typeof gate === 'object' ? gateReason(gate, p) : null) ?? contentRuleReason(p, info);
}

function readFileSource(label, name, abs, kind = 'json') {
  try { lstatSync(abs); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return { label, name, kind, text: null }; return { label, name, kind, unreadable: e.code }; }
  try { return { label, name, kind, text: readFileSync(abs, 'utf8') }; } catch (e) { return { label, name, kind, unreadable: e.code || e.message }; }
}
const WALK_MAX_DEPTH = 6;
const WALK_MAX_FILES = 2000;
function readInstanceSettings(instance) {
  const out = SETTINGS_FILES.map(name => readFileSource('instance', name, path.join(instance, name)));
  // Subagent and skill files under .claude/ may register hooks in frontmatter. Symlinked files and folders are followed
  // (as Claude Code reads them); the walk is bounded, and hitting a bound fails closed instead of stopping silently.
  const seen = new Set();
  let files = 0;
  let capped = null;
  const walk = (rel, depth) => {
    let real;
    try { real = realpathSync(path.join(instance, rel)); } catch (e) { if (depth === 0 && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return; out.push({ label: 'instance', name: rel, kind: 'md', unreadable: e.code || 'unresolvable' }); return; }
    if (seen.has(real)) return;
    seen.add(real);
    if (depth > WALK_MAX_DEPTH) { capped ??= `deeper than ${WALK_MAX_DEPTH} levels at ${rel}`; return; }
    let ents;
    try { ents = readdirSync(path.join(instance, rel), { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') out.push({ label: 'instance', name: rel, kind: 'md', unreadable: e.code }); return; }
    for (const e of ents) {
      const r = `${rel}/${e.name}`;
      let st = null;
      try { st = statSync(path.join(instance, r)); } catch { if (e.isSymbolicLink()) out.push({ label: 'instance', name: r, kind: 'md', unreadable: 'dangling symlink' }); continue; }
      if (st.isDirectory()) walk(r, depth + 1);
      else if (st.isFile() && /\.md$/i.test(e.name)) {
        if (++files > WALK_MAX_FILES) { capped ??= `more than ${WALK_MAX_FILES} markdown files`; continue; }
        out.push(readFileSource('instance', r, path.join(instance, r), 'md'));
      }
    }
  };
  walk('.claude', 0);
  if (capped) out.push({ label: 'instance', name: '.claude (frontmatter walk)', kind: 'md', unreadable: capped });
  return out;
}
/**
 * Symlinks at or inside an agent-host folder of the instance (review3 m-5): `.claude/commands -> ../docs/cmds` makes every
 * file under docs/cmds a command, so the target joins the gate. Found from git (tracked and untracked, any depth) and by
 * walking the root host folders without following links (ignored entries). A dangling link gates its lexical target, which
 * the update might create. A target outside the checkout is not something an update writes. Returns [{link, target}].
 */
export function gatedFolderSymlinks(instance) {
  const links = new Set();
  const listed = run(instance, ['ls-files', '-s', '-z'], { allowFail: true }).stdout || '';
  for (const rec of listed.split('\0')) { const m = /^120000 \S+ \d+\t(.+)$/.exec(rec); if (m) links.add(m[1]); }
  const untracked = run(instance, ['ls-files', '-o', '--exclude-standard', '-z'], { allowFail: true }).stdout || '';
  for (const rel of untracked.split('\0')) if (rel && HOST_FOLDER_RE.test(rel)) { try { if (lstatSync(path.join(instance, rel)).isSymbolicLink()) links.add(rel); } catch { /* gone */ } }
  let seen = 0;
  const walk = (rel, depth) => {
    let st;
    try { st = lstatSync(path.join(instance, rel)); } catch { return; }
    if (st.isSymbolicLink()) { links.add(rel); return; }
    if (!st.isDirectory() || depth > WALK_MAX_DEPTH || ++seen > WALK_MAX_FILES) return;
    let ents = [];
    try { ents = readdirSync(path.join(instance, rel)); } catch { return; }
    for (const e of ents) walk(`${rel}/${e}`, depth + 1);
  };
  for (const root of ['.claude', '.pi', '.agents', '.claude-plugin']) walk(root, 0);
  const base = realpathSync(instance);
  const out = [];
  for (const link of [...links].sort()) {
    if (!HOST_FOLDER_RE.test(link)) continue;
    const abs = path.join(instance, link);
    let target;
    try { target = realpathSync(abs); } catch { try { target = path.resolve(path.dirname(path.join(base, link)), readlinkSync(abs)); } catch { continue; } }
    if (target !== base && !target.startsWith(`${base}/`)) continue;
    out.push({ link, target: target === base ? '' : target.slice(base.length + 1) });
  }
  return out;
}
/** Adds each gated-folder symlink's target (the file, or everything under the folder) to the hook gate. */
function addSymlinkGate(gate, instance) {
  for (const { link, target } of gatedFolderSymlinks(instance)) {
    const why = `gated folder symlink: instance ${link} points at ${target || 'the checkout root'}`;
    gate.registered.push(target ? `${target}*` : '*');
    if (target && !gate.exact.has(target.toLowerCase())) gate.exact.set(target.toLowerCase(), why);
    gate.prefixes.push({ prefix: target ? `${target.toLowerCase()}/` : '', why });
  }
  gate.registered = [...new Set(gate.registered)].sort();
  return gate;
}
function readTemplateSettings(gitdir, tree, skipped) {
  const out = SETTINGS_FILES.map(name => {
    if (skipped.some(s => s.path === name)) return { label: 'template', name, kind: 'json', unreadable: 'symlink or non-file in the template' };
    const e = tree.get(name);
    if (!e) return { label: 'template', name, kind: 'json', text: null };
    try { return { label: 'template', name, kind: 'json', text: readBlob(gitdir, e.sha).toString('utf8') }; } catch (err) { return { label: 'template', name, kind: 'json', unreadable: err.message.slice(0, 60) }; }
  });
  for (const [name, e] of tree) {
    if (!/^\.claude\/.*\.md$/i.test(name)) continue;
    try { out.push({ label: 'template', name, kind: 'md', text: readBlob(gitdir, e.sha).toString('utf8') }); } catch { /* unreadable markdown is not a hook source */ }
  }
  return out;
}

export class Refusal extends Error {
  constructor(message, code = 3, detail = {}) { super(message); this.code = code; this.detail = detail; }
}

// ---------------------------------------------------------------- git helpers
function run(cwd, args, { input, allowFail = false, encoding = 'utf8', literal = true } = {}) {
  // Literal pathspecs: a template filename with * ? [ or a leading : must never sweep other files into git calls.
  // No optional locks: a read-only command must not refresh (write) the instance's index.
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
  if (literal) env.GIT_LITERAL_PATHSPECS = '1'; else delete env.GIT_LITERAL_PATHSPECS; // check-ignore reads names from stdin and rejects the flag
  const r = spawnSync('git', args, { cwd, input, env, encoding: encoding === 'buffer' ? null : encoding, maxBuffer: 1 << 28 });
  if (r.error) throw r.error;
  if (r.status !== 0 && !allowFail) {
    const err = (r.stderr || '').toString().trim();
    throw new Error(`git ${args.join(' ')} failed (${r.status}): ${err}`);
  }
  return r;
}
const git = (cwd, args, opts) => run(cwd, args, opts).stdout;

export const blobSha = buf => createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

// ------------------------------------------------------------------ manifest
export function parseManifest(text) {
  const m = new RegExp('```' + FENCE + '[^\\n]*\\n([\\s\\S]*?)\\n```').exec(text);
  if (!m) throw new Error(`no ${FENCE} block in ${MANIFEST_PATH}`);
  const rules = [];
  for (const [i, raw] of m[1].split('\n').entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const mm = /^(\w+):\s*(\S.*)$/.exec(line);
    if (!mm || !ACTIONS.has(mm[1])) throw new Error(`manifest block line ${i + 1}: bad rule "${line}"`);
    rules.push({ action: mm[1], pattern: mm[2].trim(), re: globToRegex(mm[2].trim()) });
  }
  if (!rules.length) throw new Error('manifest block has no rules');
  return rules;
}

export function globToRegex(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') { out += '.*'; i++; }
    else if (c === '*') out += '[^/]*';
    else out += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
}

/** First matching rule wins. Returns the action, or null when no rule matches. */
export function classify(rules, file) {
  for (const r of rules) if (r.re.test(file)) return r.action;
  return null;
}

// Refuse anything that could write outside the instance or into git's own folder.
export function safeRelPath(p) {
  if (!p || path.isAbsolute(p) || p.includes('\0') || p.includes('\\')) return false;
  // ASCII only: a filesystem may fold a non-ASCII name onto an ASCII one (APFS: U+017F reads as "s"), so such names are never written.
  if (/[^\x00-\x7F]/.test(p)) return false;
  const segs = p.split('/');
  return !segs.some(s => s === '' || s === '.' || s === '..' || s.toLowerCase() === '.git');
}

// ------------------------------------------------------------------ template
function rejectOptionLike(label, value) {
  if (typeof value !== 'string' || !value || value.startsWith('-')) throw new Error(`invalid ${label}: ${JSON.stringify(value)}`);
}

/** Absolute git common dir: shared by worktrees, never part of any working tree. */
export function gitCommonDir(instance) {
  return realpathSync(path.resolve(instance, git(instance, ['rev-parse', '--git-common-dir']).trim()));
}

/** Fetch the template ref into a bare repo. persist=false uses a throwaway dir (dry-run writes nothing). */
export function fetchTemplate(instance, source, ref, { persist }) {
  rejectOptionLike('template source', source);
  rejectOptionLike('ref', ref);
  const src = existsSync(source) ? path.resolve(source) : source;
  const cleanup = [];
  let gitdir;
  if (persist) {
    gitdir = path.join(gitCommonDir(instance), 'aios-update', CACHE_DIR, 'template.git');
    mkdirSync(gitdir, { recursive: true });
  } else {
    gitdir = mkdtempSync(path.join(tmpdir(), 'aios-update-'));
    cleanup.push(gitdir);
  }
  const done = () => { for (const d of cleanup) rmSync(d, { recursive: true, force: true }); };
  try {
    if (!existsSync(path.join(gitdir, 'HEAD'))) git(gitdir, ['init', '--bare', '-q']);
    const r = run(gitdir, ['fetch', '--no-tags', '--force', '-q', '--', src, `+${ref}:refs/aios/target`], { allowFail: true });
    if (r.status !== 0) throw new Refusal(`could not fetch template ${source} ${ref}: ${(r.stderr || '').trim()}`, 2);
    const commit = git(gitdir, ['rev-parse', '--verify', 'refs/aios/target^{commit}']).trim();
    return { gitdir, commit, done };
  } catch (e) { done(); throw e; }
}

export function readTree(gitdir, commit) {
  const out = git(gitdir, ['ls-tree', '-r', '-z', commit], { encoding: 'buffer' });
  const tree = new Map();
  const skipped = [];
  for (const rec of out.toString('utf8').split('\0')) {
    if (!rec) continue;
    const tab = rec.indexOf('\t');
    const [mode, type, sha] = rec.slice(0, tab).split(' ');
    const p = rec.slice(tab + 1);
    if (type !== 'blob' || mode === '120000') { skipped.push({ path: p, reason: 'symlink or non-blob' }); continue; }
    tree.set(p, { sha, exec: mode === '100755' });
  }
  return { tree, skipped };
}

const readBlob = (gitdir, sha) => git(gitdir, ['cat-file', 'blob', sha], { encoding: 'buffer' });

function semverParts(v) { return String(v).replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0); }
export function semverCmp(a, b) {
  const x = semverParts(a), y = semverParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
  return 0;
}

export function changelogSince(text, installed) {
  const parts = text.split(/^(?=## )/m).filter(s => /^## /.test(s));
  const picked = parts.filter(s => {
    const v = /^## \[?v?(\d+(?:\.\d+)*)/.exec(s)?.[1];
    return v && (installed ? semverCmp(v, installed) > 0 : true);
  });
  return picked.slice(0, 8).join('').trim();
}

// ------------------------------------------------------------------ instance
function instanceRoot(dir) {
  const top = git(dir, ['rev-parse', '--show-toplevel']).trim();
  if (realpathSync(top) !== realpathSync(dir)) throw new Error(`--instance ${dir} is not the top of its git checkout (${top})`);
  return realpathSync(dir);
}

function readJson(file) { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } }

function readOverrides(instance) {
  const base = path.join(instance, OVERRIDES_DIR);
  const found = new Map();
  if (!existsSync(base)) return found;
  const listed = git(instance, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', OVERRIDES_DIR], { encoding: 'buffer' });
  for (const f of listed.toString('utf8').split('\0')) {
    if (!f) continue;
    const rel = f.slice(OVERRIDES_DIR.length + 1);
    const abs = path.join(instance, f);
    if (!existsSync(abs) || lstatSync(abs).isSymbolicLink() || !lstatSync(abs).isFile()) continue;
    found.set(rel, abs);
  }
  return found;
}

function localExec(instance, rel) {
  try { const st = lstatSync(path.join(instance, rel)); return st.isFile() && (st.mode & 0o111) !== 0; } catch { return false; }
}
function localShebang(instance, rel) {
  try {
    const abs = path.join(instance, rel);
    if (!lstatSync(abs).isFile()) return false;
    return readFileSync(abs).subarray(0, 2).toString('latin1') === '#!';
  } catch { return false; }
}

function localPolicy(instance, rel) {
  const abs = path.join(instance, rel);
  try { return lstatSync(abs).isFile() ? frontmatterPolicyText(readFileSync(abs, 'utf8')) : null; } catch { return null; }
}
function localSha(instance, rel) {
  const abs = path.join(instance, rel);
  if (!existsSync(abs)) return null;
  const st = lstatSync(abs);
  if (!st.isFile()) return 'not-a-regular-file';
  return blobSha(readFileSync(abs));
}

/** Raw porcelain status (no index refresh) as text, and the list of paths it names. */
function statusSnapshot(instance) {
  const text = git(instance, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'], { encoding: 'buffer' }).toString('utf8');
  const paths = text.split('\0').filter(r => r.length >= 4).map(r => r.slice(3));
  return { text, paths };
}

/** Uncommitted paths that fall inside framework territory (by manifest class), plus overrides and update state. */
export function dirtyFrameworkPaths(instance, rules) {
  const dirty = [];
  for (const p of statusSnapshot(instance).paths) {
    if (classify(rules, p) === 'framework' || p.startsWith(`${OVERRIDES_DIR}/`) || p === `${STATE_DIR}/${STATE_FILE}`) dirty.push(p);
  }
  return dirty.sort();
}

// ---------------------------------------------------------------------- plan
export function computePlan({ instance, tree, rules, state, overrides, gate = NO_GATE, shebangOfSha = () => false, policyOfSha = () => null, blobOfSha = null }) {
  // Safety is decided on what can execute: the path, the template's registered hooks, and the file's own type
  // (template version AND, for an existing file, the instance's current version).
  const safe = (p, info, withLocal) => {
    const why = safetyReason(p, gate, {
      exec: info.exec || (withLocal && localExec(instance, p)),
      shebang: () => shebangOfSha(info.sha) || (withLocal && localShebang(instance, p)),
      // The template copy AND, for an existing file, the instance copy: removing a permission is a change to it too.
      policy: () => policyOfSha(info.sha) || (withLocal ? localPolicy(instance, p) : null),
    });
    return { safety: Boolean(why), why, code: isCode(p) };
  };
  // A block file: inert markdown by every layer (template copy), no override, exactly one well-formed block. Anything else,
  // including a template blob that cannot be read, stays whole-file. Without blobOfSha there are no block files at all.
  const templateBlock = (p, info, ov) => {
    if (!blobOfSha || ov || !isMarkdown(p)) return null;
    if (safetyReason(p, gate, { exec: info.exec, shebang: () => shebangOfSha(info.sha), policy: () => policyOfSha(info.sha) })) return null;
    let b;
    try { b = findBlock(blobOfSha(info.sha)); } catch { return null; }
    return b.state === 'ok' ? b : null;
  };
  // The block as last written, from state (`block`), or for an older state.json from the blob it records as written.
  const baselineBlock = prior => {
    if (typeof prior?.block === 'string') return prior.block;
    if (!prior?.written || !blobOfSha) return null;
    try { const b = findBlock(blobOfSha(prior.written)); return b.state === 'ok' ? blobSha(Buffer.from(b.inner)) : null; } catch { return null; }
  };
  const stateFor = new Map(); // path -> fields that replace or extend {template, written} in the next state.json
  const files = []; // {path, action: add|modify, sha, exec, template, override?}
  const seeds = [];
  const collisions = [];
  const unbaselined = [];
  const localEdits = [];
  const held = [];
  const unclassified = [];
  const protectedSkipped = [];
  const seedKnown = [];
  const frameworkSet = new Set();
  const base = state?.files || {};
  const seededBefore = new Set(state?.seeded || []);

  for (const [p, info] of [...tree.entries()].sort()) {
    if (isNeverWrite(p)) { protectedSkipped.push(p); continue; }
    const action = classify(rules, p);
    if (action === null) { unclassified.push(p); continue; }
    if (action === 'skip') continue;
    if (!safeRelPath(p)) { collisions.push({ path: p, type: 'unsafe-path' }); continue; }
    if (action === 'hold') { held.push(p); continue; }
    if (action === 'seed') {
      // Seeded once: a path the instance already has, or that an earlier update seeded, is never created again.
      if (localSha(instance, p) !== null) seedKnown.push(p);
      else if (!seededBefore.has(p)) seeds.push({ path: p, ...safe(p, info, false), sha: info.sha, exec: info.exec });
      continue;
    }
    frameworkSet.add(p);
    const ov = overrides.get(p);
    const desired = ov ? blobSha(readFileSync(ov)) : info.sha;
    const local = localSha(instance, p);
    const prior = base[p];
    const templateChanged = prior ? prior.template !== info.sha : true;
    // The template moved a file that carries an override: flag it for review even when nothing needs rewriting.
    const overrideCollides = Boolean(ov) && templateChanged && desired !== info.sha;
    if (overrideCollides) collisions.push({ path: p, type: 'override', detail: 'incoming template changes a file that has an override' });
    const tb = templateBlock(p, info, ov);
    if (tb) {
      const blockSha = blobSha(Buffer.from(tb.inner));
      // First arrival (no markers in the instance copy yet) and absent files fall through to the whole-file rules below.
      stateFor.set(p, { block: blockSha });
      const lb = local !== null && local !== 'not-a-regular-file' ? findBlock(readFileSync(path.join(instance, p))) : { state: 'none' };
      if (lb.state === 'bad') {
        collisions.push({ path: p, type: 'block-markers', detail: `${lb.why}. ${MARKERS_FIX}` });
        continue;
      }
      if (lb.state === 'ok') {
        const merged = Buffer.from(lb.before + tb.inner + lb.after, 'utf8');
        const mergedSha = blobSha(merged);
        if (mergedSha === local) { stateFor.set(p, { written: local, block: blockSha }); continue; }
        // Safety is decided on the merged bytes too: the instance's own frontmatter outside the block is in them.
        const why = safetyReason(p, gate, {
          exec: info.exec || localExec(instance, p),
          shebang: () => shebangOfSha(info.sha) || localShebang(instance, p) || merged.subarray(0, 2).toString('latin1') === '#!',
          policy: () => policyOfSha(info.sha) || localPolicy(instance, p) || frontmatterPolicyText(merged.toString('utf8')),
        });
        const entry = { path: p, safety: Boolean(why), why, code: isCode(p), action: 'merge-block', sha: info.sha, exec: info.exec, template: info.sha, override: false, desired: mergedSha, merged };
        if (!prior) unbaselined.push(p);
        else {
          const base = baselineBlock(prior);
          const localBlock = blobSha(Buffer.from(lb.inner));
          if (base === null) collisions.push({ path: p, type: 'block-edit', detail: 'no record of the block as last written, so an edit inside it cannot be ruled out' });
          else if (localBlock !== base) {
            if (base === blockSha) { localEdits.push(p); stateFor.set(p, { written: prior.written, block: base }); continue; }
            collisions.push({ path: p, type: 'block-edit', detail: 'the instance copy was edited inside the template block' });
          }
        }
        stateFor.set(p, { written: mergedSha, block: blockSha });
        files.push(entry);
        continue;
      }
    }
    if (local === desired) {
      if (overrideCollides) files.push({ path: p, ...safe(p, info, true), action: 'keep', sha: info.sha, exec: info.exec, template: info.sha, override: true, desired });
      continue;
    }
    const entry = { path: p, ...safe(p, info, local !== null), action: local === null ? 'add' : 'modify', sha: info.sha, exec: info.exec, template: info.sha, override: Boolean(ov), desired };
    if (local !== null) {
      // Plugin files an instance had before they became framework (held, deployed by hand) need no --adopt: replacing
      // them already needs --allow-code, and a newer local plugin is a blocker of its own (no silent downgrade).
      if (!prior) { if (!entry.code) unbaselined.push(p); }
      else if (local !== prior.written) {
        if (!templateChanged && desired === prior.written) { localEdits.push(p); continue; }
        collisions.push({ path: p, type: 'local-edit', detail: 'instance copy was edited outside the update tool' });
      }
    }
    files.push(entry);
  }

  // Reported on every run until the instance deals with the file (state keeps carrying it forward).
  const removedUpstream = Object.keys(base).filter(p => !frameworkSet.has(p) && classify(rules, p) === 'framework' && !tree.has(p) && localSha(instance, p) !== null).sort();
  const ignoredOverrides = [];
  for (const rel of overrides.keys()) {
    if (!safeRelPath(rel) || classify(rules, rel) !== 'framework') ignoredOverrides.push(rel);
  }
  return { files, seeds, collisions, unbaselined, localEdits, held, unclassified, removedUpstream, ignoredOverrides, frameworkSet, protectedSkipped, seedKnown, stateFor };
}

function config(instance, args) {
  const file = readJson(path.join(instance, STATE_DIR, CONFIG_FILE)) || {};
  // No config.json: fall back to the source the last update came from (its ref is a pinned commit, so the ref is not reused).
  const recorded = readJson(path.join(instance, STATE_DIR, STATE_FILE))?.source;
  let source = args.template || file.template || (typeof recorded === 'string' && recorded ? recorded : undefined);
  // A relative template path in config.json is relative to the instance, not to the caller's cwd.
  if (!args.template && typeof source === 'string' && !path.isAbsolute(source) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(source) && existsSync(path.resolve(instance, source))) source = path.resolve(instance, source);
  const ref = args.ref || file.ref || 'main';
  if (!source) throw new Error(`no template source: pass --template or set "template" in ${STATE_DIR}/${CONFIG_FILE}`);
  return { source, ref };
}

/** Every checkout root of this repo: the instance, its realpath, and each git worktree (settings may name a sibling checkout by absolute path). */
function checkoutRoots(instance) {
  const roots = new Set([instance, realpathSync(instance)]);
  const r = run(instance, ['worktree', 'list', '--porcelain'], { allowFail: true });
  for (const l of String(r.stdout || '').split('\n')) if (l.startsWith('worktree ')) { const w = l.slice(9).trim(); roots.add(w); try { roots.add(realpathSync(w)); } catch { /* gone */ } }
  return [...roots];
}

function gather(instance, args, { persist }) {
  const { source, ref } = config(instance, args);
  const fetched = fetchTemplate(instance, source, ref, { persist });
  try {
    const { tree, skipped } = readTree(fetched.gitdir, fetched.commit);
    const mf = tree.get(MANIFEST_PATH);
    if (!mf) throw new Error(`template has no ${MANIFEST_PATH}`);
    const rules = parseManifest(readBlob(fetched.gitdir, mf.sha).toString('utf8'));
    const state = readJson(path.join(instance, STATE_DIR, STATE_FILE));
    const overrides = readOverrides(instance);
    const gate = addSymlinkGate(buildHookGate([...readTemplateSettings(fetched.gitdir, tree, skipped), ...readInstanceSettings(instance)], { instance, roots: checkoutRoots(instance), treePaths: [...tree.keys()] }), instance);
    const shebangOfSha = sha => { try { return readBlob(fetched.gitdir, sha).subarray(0, 2).toString('latin1') === '#!'; } catch { return false; } };
    // Fail closed: a blob that cannot be read counts as unreadable frontmatter.
    const policyOfSha = sha => { try { return frontmatterPolicyText(readBlob(fetched.gitdir, sha).toString('utf8')); } catch (e) { return `frontmatter the engine cannot read cleanly (${e.message.slice(0, 40)})`; } };
    const blobOfSha = sha => readBlob(fetched.gitdir, sha);
    const plan = computePlan({ instance, tree, rules, state, overrides, gate, shebangOfSha, policyOfSha, blobOfSha });
    const version = tree.has(VERSION_FILE) ? readBlob(fetched.gitdir, tree.get(VERSION_FILE).sha).toString('utf8').trim() : 'unknown';
    const changelog = tree.has(CHANGELOG_FILE) ? changelogSince(readBlob(fetched.gitdir, tree.get(CHANGELOG_FILE).sha).toString('utf8'), state?.version) : '';
    const dirty = dirtyFrameworkPaths(instance, rules);
    const pluginVersion = buf => { try { const v = JSON.parse(buf.toString('utf8'))?.version; return typeof v === 'string' && v ? v : null; } catch { return null; } };
    const localManifest = path.join(instance, PLUGIN_MANIFEST);
    const plugin = {
      id: PLUGIN_ID,
      installed: existsSync(localManifest) && lstatSync(localManifest).isFile() ? pluginVersion(readFileSync(localManifest)) : null,
      incoming: tree.has(PLUGIN_MANIFEST) ? pluginVersion(readBlob(fetched.gitdir, tree.get(PLUGIN_MANIFEST).sha)) : null,
    };
    return { source, ref, fetched, tree, skipped, rules, state, overrides, plan, version, changelog, dirty, gate, plugin };
  } catch (e) { fetched.done(); throw e; }
}

function reviewerRequiredEntries(plan) {
  return [...plan.files.filter(f => f.action !== 'keep' && f.safety), ...plan.seeds.filter(f => f.safety)];
}
function reviewerRequiredPaths(plan) { return reviewerRequiredEntries(plan).map(f => f.path).sort(); }
function codePaths(plan) { return [...plan.files.filter(f => f.action !== 'keep' && f.code), ...plan.seeds.filter(f => f.code)].map(f => f.path).sort(); }

/**
 * Every reason apply would refuse, as {kind, message, paths}. Shared by apply (which refuses on any of them) and check
 * (which reports all but `code` as `blockers`, so the dashboard card hides its Update button before anyone presses it).
 */
export function refusalsFor(instance, g, args = {}) {
  const { plan } = g;
  const out = [];
  const add = (kind, message, paths = []) => out.push({ kind, message, paths });
  // The owner's consent covers the template commit they were shown (the card passes it); a moved template is refused.
  if (args.expectCommit && String(args.expectCommit).toLowerCase() !== g.fetched.commit.toLowerCase()) add('moved', `the update changed since you checked, check again (checked ${String(args.expectCommit).slice(0, 12)}, the template is now at ${g.fetched.commit.slice(0, 12)})`);
  const branch = git(instance, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowFail: true }).trim();
  if (!branch) add('detached', 'HEAD is detached; apply needs a branch so the update commit is not lost');
  if (g.dirty.length) add('dirty', `uncommitted changes in framework paths: ${g.dirty.join(', ')}`, g.dirty);
  if (plan.collisions.length && !args.acceptCollisions) add('collisions', `collisions need review (re-run with --accept-collisions): ${plan.collisions.map(c => `${c.path} [${c.type}]`).join(', ')}`, plan.collisions.map(c => c.path));
  // Broken template markers in the instance copy: the engine cannot tell the owner's text from the template's, so no flag
  // writes the file. Same kind, so the dashboard card explains it as a collision.
  // Listed with or without the flag, one message per file: the owner reads which file, what is wrong and the fix.
  for (const c of plan.collisions.filter(x => x.type === 'block-markers')) add('collisions', `broken template markers need fixing by hand: ${c.path} [${c.type}]: ${c.detail}`, [c.path]);
  if (plan.unbaselined.length && !args.adopt) {
    // A block file is only merged (the owner's lines outside the block are kept), so it is not described as replaced.
    const merged = new Set(plan.files.filter(f => f.action === 'merge-block').map(f => f.path));
    const whole = plan.unbaselined.filter(p => !merged.has(p));
    const blocks = plan.unbaselined.filter(p => merged.has(p));
    const words = [];
    if (whole.length) words.push(`${whole.length} existing framework file(s) differ and have no install baseline (re-run with --adopt to replace them in the one update commit)`);
    if (blocks.length) words.push(`${blocks.length} existing list file(s) with a template block have no install baseline (re-run with --adopt to merge the template block into them in the one update commit; every line outside the block is kept)`);
    add('unbaselined', words.join('; '), plan.unbaselined);
  }
  const safety = reviewerRequiredPaths(plan);
  if (safety.length && !args.allowSafetyConfig) add('safety', `${REVIEWER_NOTE}: safety config in this update (${safety.join(', ')}). Have a Reviewer pass these files, then re-run with --allow-safety-config`, safety);
  const code = codePaths(plan);
  if (code.length && !args.allowCode) add('code', `Code changes: the dashboard plugin (${code.join(', ')}). Confirm with the owner, then re-run with --allow-code`, code);
  const { installed, incoming } = g.plugin;
  if (code.length && installed && incoming && semverCmp(installed, incoming) > 0 && !args.acceptCollisions) add('plugin-newer', `this instance has a newer dashboard (${installed}) than the update brings (${incoming}); applying would downgrade it (re-run with --accept-collisions only to downgrade on purpose)`, code);
  const hidden = hiddenEditFlags(instance, g.rules, [`${STATE_DIR}/${STATE_FILE}`]);
  if (hidden.length) add('hidden-edits', `git is told to ignore local edits to framework path(s) (assume-unchanged or skip-worktree), so the update cannot prove they are clean: ${hidden.join(', ')}. Clear it with git update-index --no-assume-unchanged / --no-skip-worktree, then re-run`, hidden);
  if (plan.files.length + plan.seeds.length) {
    const ignoreAbs = path.join(instance, STATE_DIR, '.gitignore');
    const identical = new Set(existsSync(ignoreAbs) && !lstatSync(ignoreAbs).isSymbolicLink() && lstatSync(ignoreAbs).isFile() && readFileSync(ignoreAbs, 'utf8') === STATE_GITIGNORE ? [`${STATE_DIR}/.gitignore`] : []);
    const problems = preflightTargets(instance, writeTargets(plan), { identical });
    if (problems.length) add('unsafe-targets', `unsafe write target(s), nothing was written: ${problems.map(x => `${x.path} (${x.why})`).join('; ')}`, problems.map(x => x.path));
  }
  return out;
}
const STATE_RELS = [`${STATE_DIR}/${STATE_FILE}`, `${STATE_DIR}/.gitignore`];
function writeTargets(plan) { return [...plan.files.filter(x => x.action !== 'keep').map(f => f.path), ...plan.seeds.map(s => s.path), ...STATE_RELS]; }

function summarize(g) {
  const { plan } = g;
  const safety = reviewerRequiredPaths(plan);
  const code = codePaths(plan);
  return {
    schema: STATUS_SCHEMA,
    template: { source: g.source, ref: g.ref, commit: g.fetched.commit, version: g.version },
    installed: { version: g.state?.version ?? null, commit: g.state?.commit ?? null },
    updateAvailable: plan.files.length + plan.seeds.length > 0,
    changelog: g.changelog,
    files: [...plan.files.map(f => ({ path: f.path, action: f.action })), ...plan.seeds.map(f => ({ path: f.path, action: 'seed' }))],
    collisions: plan.collisions,
    unbaselined: plan.unbaselined,
    localEdits: plan.localEdits,
    removedUpstream: plan.removedUpstream,
    ignoredOverrides: plan.ignoredOverrides,
    held: plan.held,
    unclassified: plan.unclassified,
    protectedSkipped: plan.protectedSkipped,
    dirty: g.dirty,
    reviewerRequired: { required: safety.length > 0, note: REVIEWER_NOTE, paths: safety, reasons: Object.fromEntries(reviewerRequiredEntries(plan).sort((a, b) => a.path.localeCompare(b.path)).map(f => [f.path, f.why])) },
    codeChanges: { required: code.length > 0, note: CODE_NOTE, paths: code },
    plugin: { ...g.plugin, changes: code.length > 0 },
    hookGate: { failClosed: g.gate.failClosed, unresolved: g.gate.unresolved, registered: g.gate.registered },
  };
}

// --------------------------------------------------------------------- check
export function check(instanceArg, args) {
  const instance = instanceRoot(instanceArg);
  const dry = Boolean(args.dryRun);
  let status;
  let g;
  try {
    g = gather(instance, args, { persist: !dry });
    // What apply (with no flags) would refuse, except code, which the card asks the owner about instead.
    const blockers = refusalsFor(instance, g, {}).filter(r => r.kind !== 'code');
    status = { checkedAt: new Date().toISOString(), ...summarize(g), blockers };
  } catch (e) {
    if (e instanceof Refusal && e.code === 2) {
      status = { checkedAt: new Date().toISOString(), error: e.message, updateAvailable: false };
      if (!dry) writeStatus(instance, status);
      return { status, code: 2 };
    }
    throw e;
  } finally { g?.fetched.done(); }
  if (!dry) writeStatus(instance, status);
  return { status, code: 0 };
}

function writeStatus(instance, status) {
  const dir = path.join(instance, STATE_DIR);
  // Never write through a symlink: a link at the folder or at either file would send the write somewhere else in the instance.
  for (const p of [dir, path.join(dir, '.gitignore'), path.join(dir, STATUS_FILE)]) {
    let st = null;
    try { st = lstatSync(p); } catch { /* absent is fine */ }
    if (st?.isSymbolicLink()) throw new Refusal(`refusing to write the update status through a symlink: ${path.relative(instance, p)}`);
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, '.gitignore'), STATE_GITIGNORE);
  writeFileSync(path.join(dir, STATUS_FILE), `${JSON.stringify(status, null, 2)}\n`);
  ensureStatusExcluded(instance);
}

/**
 * status.json must stay invisible to git even after someone reverts the update commit (that revert deletes the committed
 * .aios-update/.gitignore). A local exclude lives in the git common dir, which no commit or revert can touch.
 */
function ensureStatusExcluded(instance) {
  const line = `/${STATE_DIR}/${STATUS_FILE}`;
  try {
    const file = path.join(gitCommonDir(instance), 'info', 'exclude');
    const have = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (have.split('\n').includes(line)) return;
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, `${have && !have.endsWith('\n') ? '\n' : ''}${line}\n`);
  } catch { /* the in-tree .gitignore is still there */ }
}

/** Tracked paths flagged assume-unchanged or skip-worktree: git status cannot see local edits to them. */
export function hiddenEditFlags(instance, rules, extra = []) {
  const out = git(instance, ['ls-files', '-v', '-z'], { encoding: 'buffer' }).toString('utf8');
  const want = new Set(extra);
  const flagged = [];
  for (const rec of out.split('\0')) {
    if (rec.length < 3) continue;
    const p = rec.slice(2);
    if (/[a-zS]/.test(rec[0]) && (want.has(p) || classify(rules, p) === 'framework')) flagged.push(p);
  }
  return flagged.sort();
}

// --------------------------------------------------------------------- apply
const fold = v => v.normalize('NFD').toLowerCase();

/**
 * Prove, BEFORE any write, that every target is safe and recoverable. Returns a list of {path, why};
 * an empty list means every target may be written. Checks, per target:
 *  - safe relative path, no case-insensitive twin inside the same update
 *  - no symlink at any path component inside the instance (file or folder)
 *  - no case-insensitive collision with an existing instance path or any tracked path
 *  - parents are directories, an existing leaf is a regular file
 *  - not gitignored
 *  - tracked and clean (git can restore it), or absent and not tracked
 * `identical` lists targets whose existing bytes already equal what will be written (state files only).
 */
export function preflightTargets(instance, rels, { identical = new Set() } = {}) {
  const problems = [];
  const tracked = new Set(git(instance, ['ls-files', '-z'], { encoding: 'buffer' }).toString('utf8').split('\0').filter(Boolean));
  const prefixes = new Map(); // folded path prefix -> exact spellings git knows
  for (const t of tracked) {
    const segs = t.split('/');
    for (let i = 1; i <= segs.length; i++) {
      const pre = segs.slice(0, i).join('/');
      const k = fold(pre);
      if (!prefixes.has(k)) prefixes.set(k, new Set());
      prefixes.get(k).add(pre);
    }
  }
  const dirty = new Set(statusSnapshot(instance).paths);
  const twins = new Map();
  const live = [];
  for (const rel of rels) {
    const bad = why => problems.push({ path: rel, why });
    if (!safeRelPath(rel)) { bad('unsafe path'); continue; }
    const k = fold(rel);
    if (twins.has(k) && twins.get(k) !== rel) { bad(`case-insensitive twin of ${twins.get(k)} in the same update`); continue; }
    twins.set(k, rel);
    const segs = rel.split('/');
    let cur = instance;
    let exists = false;
    let ok = true;
    for (let i = 0; i < segs.length && ok; i++) {
      const sub = segs.slice(0, i + 1).join('/');
      const variant = [...(prefixes.get(fold(sub)) || [])].find(v => v !== sub);
      if (variant) { bad(`case alias of the existing path ${variant}`); ok = false; break; }
      let entries;
      try { entries = readdirSync(cur); } catch (e) {
        if (e.code === 'ENOENT') break;
        bad(`cannot read ${path.relative(instance, cur) || '.'}: ${e.code}`); ok = false; break;
      }
      const alias = entries.find(n => n !== segs[i] && fold(n) === fold(segs[i]));
      if (alias) { bad(`case alias of the existing path ${[...segs.slice(0, i), alias].join('/')}`); ok = false; break; }
      if (!entries.includes(segs[i])) break;
      const full = path.join(cur, segs[i]);
      const st = lstatSync(full);
      if (st.isSymbolicLink()) { bad(`symlink at ${sub}`); ok = false; break; }
      const last = i === segs.length - 1;
      if (!last && !st.isDirectory()) { bad(`${sub} is not a directory`); ok = false; break; }
      if (last && !st.isFile()) { bad('exists and is not a regular file'); ok = false; break; }
      if (last) exists = true;
      cur = full;
    }
    if (!ok) continue;
    if (exists && !identical.has(rel)) {
      if (!tracked.has(rel)) { bad('exists but git does not track it, so it could not be restored'); continue; }
      if (dirty.has(rel)) { bad('has uncommitted changes'); continue; }
    }
    if (!exists && tracked.has(rel)) { bad('tracked by git but missing from the working tree (uncommitted delete)'); continue; }
    live.push(rel);
  }
  if (live.length) {
    const r = run(instance, ['check-ignore', '-z', '--stdin'], { input: `${live.join('\0')}\0`, allowFail: true, literal: false });
    if (r.status !== 0 && r.status !== 1) throw new Error(`git check-ignore failed (${r.status}): ${(r.stderr || '').trim()}`);
    for (const ig of String(r.stdout || '').split('\0').filter(Boolean)) problems.push({ path: ig, why: 'is gitignored, so git could not restore or commit it' });
  }
  return problems;
}

/** Write-time re-check (a second layer behind preflightTargets): no symlink on the way to the file. */
function ensureWritable(instance, rel) {
  if (!safeRelPath(rel)) throw new Refusal(`unsafe path refused: ${rel}`);
  let cur = instance;
  for (const seg of rel.split('/')) {
    cur = path.join(cur, seg);
    let st = null;
    try { st = lstatSync(cur); } catch { break; }
    if (st.isSymbolicLink()) throw new Refusal(`refusing to write through a symlink: ${rel}`);
  }
  return path.join(instance, rel);
}

function capture(abs) {
  try {
    const st = lstatSync(abs);
    if (!st.isFile()) return { odd: true };
    return { buf: readFileSync(abs), mode: st.mode & 0o7777 };
  } catch { return null; }
}

/** Compare the instance with what it looked like before apply. Returns human-readable differences, empty when identical. */
export function verifyRestored(instance, { pre, statusText, head, madeDirs = [] }) {
  const diffs = [];
  for (const d of madeDirs) if (existsSync(d)) diffs.push(`${path.relative(instance, d)}: directory created by the update is still there`);
  for (const [rel, was] of pre) {
    const now = capture(path.join(instance, rel));
    if (!was && now) diffs.push(`${rel}: exists but did not before`);
    else if (was && !now) diffs.push(`${rel}: missing but existed before`);
    else if (was && now && (was.odd || now.odd || !was.buf.equals(now.buf))) diffs.push(`${rel}: content differs from before`);
  }
  const before = new Set(statusText.split('\0').filter(Boolean));
  const after = new Set(statusSnapshot(instance).text.split('\0').filter(Boolean));
  for (const r of after) if (!before.has(r)) diffs.push(`git status now shows "${r}"`);
  for (const r of before) if (!after.has(r)) diffs.push(`git status no longer shows "${r}"`);
  if (git(instance, ['rev-parse', 'HEAD']).trim() !== head) diffs.push('HEAD moved');
  return diffs;
}

export function apply(instanceArg, args) {
  const instance = instanceRoot(instanceArg);
  const dry = Boolean(args.dryRun);
  const g = gather(instance, args, { persist: !dry });
  try {
    const sum = summarize(g);
    const { plan } = g;
    const refusals = refusalsFor(instance, g, args);
    const reasons = refusals.map(r => r.message);
    const safety = reviewerRequiredPaths(plan);
    const code = codePaths(plan);
    const todo = plan.files.length + plan.seeds.length;
    const writes = plan.files.filter(x => x.action !== 'keep');
    const stateRels = STATE_RELS;
    const targets = writeTargets(plan);
    if (dry || reasons.length || !todo) {
      return { summary: sum, committed: null, refused: reasons, refusals, code: reasons.length ? 3 : 0, upToDate: !todo && !reasons.length, pluginChanged: false };
    }

    // Everything below is proven writable. Keep the prior bytes of every target in memory so rollback never depends on git.
    const pre = new Map(targets.map(rel => [rel, capture(path.join(instance, rel))]));
    const statusText = statusSnapshot(instance).text;
    const head = git(instance, ['rev-parse', 'HEAD']).trim();
    const madeDirs = [];
    const touched = [];
    const put = (rel, buf, exec) => {
      const abs = ensureWritable(instance, rel);
      const missing = [];
      for (let d = path.dirname(abs); d !== instance && !existsSync(d); d = path.dirname(d)) missing.unshift(d);
      mkdirSync(path.dirname(abs), { recursive: true });
      madeDirs.push(...missing);
      touched.push(rel);
      writeFileSync(abs, buf);
      if (exec) chmodSync(abs, 0o755);
    };
    try {
      for (const f of writes) {
        const ov = g.overrides.get(f.path);
        put(f.path, f.merged ?? (ov ? readFileSync(ov) : readBlob(g.fetched.gitdir, f.sha)), f.exec);
      }
      for (const s of plan.seeds) put(s.path, readBlob(g.fetched.gitdir, s.sha), s.exec);
      const carried = Object.fromEntries(plan.removedUpstream.map(p => [p, g.state.files[p]]));
      const nextState = {
        version: g.version,
        commit: g.fetched.commit,
        source: g.source,
        ref: g.ref,
        appliedAt: new Date().toISOString(),
        files: Object.fromEntries([...[...g.tree.entries()].filter(([p]) => plan.frameworkSet.has(p)).map(([p, i]) => {
          const ov = g.overrides.get(p);
          return [p, { template: i.sha, written: ov ? blobSha(readFileSync(ov)) : i.sha, ...plan.stateFor.get(p) }];
        }), ...Object.entries(carried)].sort()),
        seeded: [...new Set([...(g.state?.seeded || []), ...plan.seedKnown, ...plan.seeds.map(x => x.path)])].sort(),
      };
      put(stateRels[1], Buffer.from(STATE_GITIGNORE), false);
      put(stateRels[0], Buffer.from(`${JSON.stringify(nextState, null, 2)}\n`), false);
      const spec = `${touched.join('\0')}\0`;
      git(instance, ['add', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: spec });
      const from = g.state?.version ? `${g.state.version} -> ` : '';
      const flagged = (safety.length ? `\n${REVIEWER_NOTE}: ${safety.length} safety-config file(s) written with --allow-safety-config.` : '')
        + (code.length ? `\nCode changes: ${code.length} dashboard plugin file(s) written with --allow-code.` : '');
      const msg = `aios-update: ${from}${g.version} (${g.fetched.commit.slice(0, 12)})\n\n${writes.length} framework file(s), ${plan.seeds.length} seeded file(s).${flagged}\nRevert with: git revert <this commit>`;
      // Instance git hooks are NOT bypassed: a failing pre-commit hook is a guard rail and rolls the update back cleanly.
      git(instance, ['commit', '-q', '-m', msg, '--pathspec-from-file=-', '--pathspec-file-nul'], { input: spec });
    } catch (e) {
      // Restore every target from the bytes captured before the first write, then PROVE the instance matches its pre-apply state.
      run(instance, ['reset', '-q', '--', ...targets], { allowFail: true });
      for (const rel of touched) {
        const abs = path.join(instance, rel);
        const was = pre.get(rel);
        try {
          if (was?.buf) { writeFileSync(abs, was.buf); chmodSync(abs, was.mode); } else if (!was) unlinkSync(abs);
        } catch { /* verifyRestored reports anything left behind */ }
      }
      for (const d of [...madeDirs].reverse()) { try { rmdirSync(d); } catch { /* not empty or gone: verified below */ } }
      const diffs = verifyRestored(instance, { pre, statusText, head, madeDirs });
      if (diffs.length) throw new Error(`update failed: ${e.message}. ROLLBACK INCOMPLETE, the instance differs from its pre-apply state: ${diffs.join('; ')}. Inspect with git status before doing anything else.`);
      throw new Error(`update failed and was rolled back (verified identical to the pre-apply state): ${e.message}`);
    }
    const sha = git(instance, ['rev-parse', 'HEAD']).trim();
    ensureStatusExcluded(instance);
    return { summary: sum, committed: sha, refused: [], refusals: [], code: 0, pluginChanged: code.length > 0 };
  } finally { g.fetched.done(); }
}

// ----------------------------------------------------------------------- cli
export function parseArgs(argv) {
  const args = { _: [] };
  const valued = { '--instance': 'instance', '--template': 'template', '--ref': 'ref', '--expect-commit': 'expectCommit' };
  const flags = { '--dry-run': 'dryRun', '--adopt': 'adopt', '--accept-collisions': 'acceptCollisions', '--allow-safety-config': 'allowSafetyConfig', '--allow-code': 'allowCode', '--json': 'json' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (valued[a]) { args[valued[a]] = argv[++i]; if (args[valued[a]] === undefined) throw new Error(`${a} needs a value`); }
    else if (flags[a]) args[flags[a]] = true;
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}`);
    else args._.push(a);
  }
  if (args.expectCommit !== undefined && !/^([0-9a-f]{40}|[0-9a-f]{64})$/i.test(args.expectCommit)) throw new Error('--expect-commit needs a full commit sha (the template.commit that check reported)');
  return args;
}

function printSummary(sum, dry) {
  const lines = [];
  lines.push(`template ${sum.template.version} (${sum.template.commit.slice(0, 12)}) from ${sum.template.source} ${sum.template.ref}`);
  lines.push(`installed ${sum.installed.version ?? 'none'}`);
  lines.push(`${dry ? 'would change' : 'changes'}: ${sum.files.length} file(s)`);
  for (const f of sum.files) lines.push(`  ${f.action.padEnd(6)} ${f.path}`);
  for (const c of sum.collisions) {
    lines.push(`COLLISION [${c.type}] ${c.path}`);
    if (c.type === 'block-markers') lines.push(`  ${c.detail}`); // the owner has to fix this by hand: say what and how
  }
  if (sum.unbaselined.length) {
    const merged = new Set(sum.files.filter(f => f.action === 'merge-block').map(f => f.path));
    const whole = sum.unbaselined.filter(p => !merged.has(p));
    const blocks = sum.unbaselined.filter(p => merged.has(p));
    if (whole.length) {
      lines.push(`replaces ${whole.length} existing file(s) that differ and have no install record:`);
      for (const p of whole) lines.push(`  replace ${p}`);
    }
    if (blocks.length) {
      lines.push(`merges the template block into ${blocks.length} existing list file(s) that have no install record (every line outside the block is kept):`);
      for (const p of blocks) lines.push(`  merge-block ${p}`);
    }
  }
  if (sum.reviewerRequired?.paths.length) {
    lines.push(`${sum.reviewerRequired.note}: ${sum.reviewerRequired.paths.length} safety-config file(s), apply refuses them without --allow-safety-config:`);
    let last = null;
    for (const p of sum.reviewerRequired.paths) {
      const why = sum.reviewerRequired.reasons?.[p] ?? 'safety config';
      if (why !== last) lines.push(`  # ${why}`); // one reason line per run of files, so 60 scripts do not print 60 long lines
      last = why;
      lines.push(`  reviewer ${p}`);
    }
  }
  if (sum.codeChanges?.paths.length) {
    lines.push(`${sum.codeChanges.note}: ${sum.codeChanges.paths.length} file(s), dashboard ${sum.plugin?.installed ?? 'none'} -> ${sum.plugin?.incoming ?? 'none'}:`);
    for (const p of sum.codeChanges.paths) lines.push(`  code     ${p}`);
  }
  if (sum.hookGate?.failClosed) lines.push(`FAIL CLOSED: ${sum.hookGate.failClosed}; every path is safety config for this run`);
  for (const u of sum.hookGate?.unresolved ?? []) lines.push(`unresolved hook command, gated broadly (${u.why.join(', ')}): ${u.where}: ${u.command}`);
  if (sum.protectedSkipped?.length) lines.push(`instance-owned settings the engine never writes: ${sum.protectedSkipped.join(', ')}`);
  if (sum.localEdits.length) lines.push(`local edits left in place: ${sum.localEdits.join(', ')}`);
  if (sum.removedUpstream.length) lines.push(`removed upstream, left in place: ${sum.removedUpstream.join(', ')}`);
  if (sum.ignoredOverrides.length) lines.push(`ignored overrides (not framework paths): ${sum.ignoredOverrides.join(', ')}`);
  if (sum.unclassified.length) lines.push(`template files with no manifest rule (ignored): ${sum.unclassified.join(', ')}`);
  console.log(lines.join('\n'));
}

export function main(argv) {
  let args;
  try { args = parseArgs(argv); } catch (e) { console.error(e.message); return 1; }
  const cmd = args._[0];
  if (!['check', 'apply'].includes(cmd)) {
    console.error('usage: aios-update.mjs <check|apply> [--instance DIR] [--template SRC] [--ref REF] [--dry-run] [--adopt] [--accept-collisions] [--allow-safety-config] [--allow-code] [--expect-commit SHA] [--json]');
    return 1;
  }
  const instance = path.resolve(args.instance || process.cwd());
  try {
    if (cmd === 'check') {
      const { status, code } = check(instance, args);
      if (args.json) console.log(JSON.stringify(status, null, 2));
      else if (status.error) console.error(status.error);
      else printSummary(status, args.dryRun);
      return code;
    }
    const r = apply(instance, args);
    if (args.json) console.log(JSON.stringify({ ...r.summary, committed: r.committed, refused: r.refused, refusals: r.refusals, pluginChanged: r.pluginChanged }, null, 2));
    else {
      printSummary(r.summary, args.dryRun);
      for (const why of r.refused) console.error(`REFUSED: ${why}`);
      if (r.upToDate) console.log('up to date');
      if (r.committed) console.log(`COMMIT ${r.committed}`);
    }
    return r.code;
  } catch (e) {
    console.error(e.message);
    return e instanceof Refusal ? e.code : 1;
  }
}

const isCli = () => {
  try { return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
};
if (isCli()) process.exitCode = main(process.argv.slice(2));
