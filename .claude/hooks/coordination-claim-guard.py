#!/usr/bin/env python3
"""Portable GL-011 PreToolUse claim gate, shipped UNREGISTERED.
The gate is coarse: any active claim for the target project suffices, not per-path locking.
Uses the framework parser, host-session names and valid inherited BB thread identities.
Unknown identity, missing dependencies or malformed inputs fail open. This is not a
security sandbox; briefs still need explicit write-sets. Register only after independent
Reviewer approval and explicit owner activation. Run --selftest for isolated checks.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))

VAULT_PROJECTS_DIR = os.path.join(os.path.dirname(os.path.dirname(HERE)), "Projects")
SESSIONS_DIR = os.path.expanduser("~/.claude/sessions")
HELPER_PATH = os.path.join(HERE, "coordination-claim-guard-helper.mjs")
NODE_FALLBACK = ""  # PATH resolution only; never pin a machine runtime.

GATED_TOOLS = ("Write", "Edit", "MultiEdit", "Bash")


# --- node bin resolution ---


def _find_node_bin() -> str | None:
    which = shutil.which("node")
    if which:
        return which
    if os.path.isfile(NODE_FALLBACK) and os.access(NODE_FALLBACK, os.X_OK):
        return NODE_FALLBACK
    return None


# --- ledger discovery (delegates all parsing to the real GL-011 parser via node) ---


def _list_ledgers(vault_projects_dir: str, node_bin: str | None, helper_path: str) -> list[dict]:
    """Returns the helper script's JSON array, or [] on ANY failure (missing node,
    missing helper, bad JSON, non-zero exit, timeout). [] reads identically to "no
    ledgers exist", which is the correct fail-open shape for this function: a caller
    that gets [] always allows, exactly as it should when this step's output cannot
    be trusted."""
    if not node_bin or not os.path.isfile(helper_path):
        return []
    try:
        result = subprocess.run(
            [node_bin, helper_path, vault_projects_dir],
            capture_output=True,
            text=True,
            timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired):
        return []
    if result.returncode != 0:
        return []
    try:
        data = json.loads(result.stdout)
    except (json.JSONDecodeError, ValueError):
        return []
    if not isinstance(data, list):
        return []
    return data


# --- path / git matching ---


def _norm(p: str) -> str:
    if not p:
        return ""
    return os.path.realpath(os.path.expanduser(p))


def _nearest_existing_dir(p: str) -> str | None:
    """Walks up from p to the nearest ancestor that exists on disk, e.g. a Write
    into a not-yet-created nested directory. None if nothing along the chain exists
    (should not happen on a POSIX filesystem with a real root, but stay defensive)."""
    cur = _norm(p)
    if not cur:
        return None
    while cur and not os.path.isdir(cur):
        parent = os.path.dirname(cur)
        if parent == cur:
            return None
        cur = parent
    return cur or None


def _git_common_dir(dir_path: str, timeout: float = 2.0) -> str | None:
    existing = _nearest_existing_dir(dir_path)
    if not existing:
        return None
    try:
        result = subprocess.run(
            ["git", "-C", existing, "rev-parse", "--path-format=absolute", "--git-common-dir"],
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if result.returncode != 0:
        return None
    out = result.stdout.strip()
    if not out:
        return None
    return os.path.realpath(out)


# --- Bash write-target scanning (the cwd-only gap fix, 2026-09-04) ---
#
# Deliberately NOT full shell parsing (see the module docstring's "coarse, on
# purpose" section). Two independent, narrow heuristics, each in the same
# command-position-regex style as db-destructive-guard.py's _DB_CLIENT_RE:
#
#   1. _looks_like_write(cmd): does this command plausibly write a file at all?
#      Chosen as option (a) from the task brief over (b) -- see the docstring
#      addition above for the full reasoning. A command that fails this check
#      never has its text scanned for paths; `cwd` is always checked.
#   2. _ABS_PATH_RE: absolute paths appearing anywhere in the command text.
#      Only ever consulted when (1) is true. Relative paths (`src/x.ts`),
#      paths built from a shell variable, and paths inside an unredirected
#      heredoc BODY that isn't itself piped to a file are all invisible here
#      by design -- under-extraction fails open (allow), which is the safe
#      direction per this hook's fail-open posture.

# A `>`/`>>` not immediately followed by `&` (excludes fd-duplication forms
# like `2>&1`, which touch no file path).
_REDIRECT_RE = re.compile(r">{1,2}(?!&)")

# File-mutating command words, matched only at a real command position (start
# of string or after a shell operator/separator), same boundary set as
# _DB_CLIENT_RE in db-destructive-guard.py.
_WRITE_CMD_RE = re.compile(
    r"(?:^|[\s;|&(`$])(tee|cp|mv|rm|touch|mkdir|install)(?:\s|$)",
    re.IGNORECASE,
)

# `sed -i` / `sed -e ... -i` (in-place edit; BSD and GNU both use `-i`).
_SED_I_RE = re.compile(r"(?:^|[\s;|&(`$])sed\s+(?:-\S+\s+)*-i\b", re.IGNORECASE)

# `perl -i` / `perl -CSD -i -pe ...` (in-place edit; used by the em-dash strip
# recipe elsewhere in this toolkit).
_PERL_I_RE = re.compile(r"(?:^|[\s;|&(`$])perl\s+(?:-\S+\s+)*-i\b", re.IGNORECASE)

# An absolute path token: a "/" not immediately preceded by a word character
# (so it isn't pulled from the middle of a longer token like a domain name or
# a glued short flag, e.g. `example.com/path` or `-f/Users/...`). Quotes,
# whitespace, and the common shell metacharacters end the token.
_ABS_PATH_RE = re.compile(r"(?<!\w)(/[^\s'\"`;|&()<>]+)")


def _looks_like_write(cmd: str) -> bool:
    """Coarse, deliberately non-exhaustive signal that this Bash command
    plausibly writes a file. False for plain reads (grep, cat, ls, git log,
    curl without -o, etc). See the module docstring for the (a)-over-(b)
    reasoning: a false negative here just falls back to the pre-existing
    cwd-only check; a false positive here risks denying a harmless read, which
    is the worse of the two failure directions for this specific hook."""
    return bool(
        _REDIRECT_RE.search(cmd)
        or _WRITE_CMD_RE.search(cmd)
        or _SED_I_RE.search(cmd)
        or _PERL_I_RE.search(cmd)
    )


def _bash_command_text(tool_input: dict) -> str:
    cmd = tool_input.get("command", "")
    return cmd if isinstance(cmd, str) else ""


def _bash_write_target_dirs(cmd: str) -> list[str]:
    """Absolute paths in `cmd`, but only when `cmd` plausibly writes a file.
    [] otherwise -- including when the command is read-only, which is exactly
    what leaves a read-only command mentioning a ledgered path unaffected by
    this scan (it still gets `cwd` checked, unchanged from before this fix)."""
    if not cmd or not _looks_like_write(cmd):
        return []
    return [m.group(1) for m in _ABS_PATH_RE.finditer(cmd)]


def _candidate_target_dirs(payload: dict) -> list[str]:
    """All plausible write-target directories for this tool call, in the order
    they should be checked. Write/Edit/MultiEdit always yield exactly one (the
    edited file's own directory, unchanged from before this fix). Bash yields
    `cwd` first (including reads, as in the original claim gate) plus, only
    when the command looks write-shaped, any absolute paths found in the
    command text."""
    tool_name = payload.get("tool_name", "")
    tool_input = payload.get("tool_input", {})
    if not isinstance(tool_input, dict):
        tool_input = {}

    if tool_name == "Bash":
        dirs = []
        cwd = payload.get("cwd", "")
        cmd = _bash_command_text(tool_input)
        if isinstance(cwd, str) and cwd:
            dirs.append(cwd)
        dirs.extend(_bash_write_target_dirs(cmd))
        return dirs

    if tool_name in ("Write", "Edit", "MultiEdit"):
        file_path = tool_input.get("file_path", "")
        if not isinstance(file_path, str) or not file_path:
            return []
        d = os.path.dirname(file_path)
        return [d] if d else []

    return []


def _find_matching_ledger(target_dir: str, ledgers: list[dict]) -> dict | None:
    """Coarse project selection: which ledger (if any) owns this write target.
    Fast path: plain path-prefix match against each ledger's declared `repo:` dir.
    Slow path (only when the fast path finds nothing, and only when git and the
    target directory are both usable): git-common-dir match, which is what lets a
    worktree living anywhere under ~/Projects/ resolve back to its main repo's
    ledger without hardcoding a single worktree path."""
    target_norm = _norm(target_dir)
    if not target_norm:
        return None

    for entry in ledgers:
        repo_norm = _norm(entry.get("repo") or "")
        if not repo_norm:
            continue
        if target_norm == repo_norm or target_norm.startswith(repo_norm + os.sep):
            return entry

    target_common = _git_common_dir(target_dir)
    if not target_common:
        return None
    for entry in ledgers:
        repo_raw = entry.get("repo") or ""
        if not repo_raw:
            continue
        repo_common = _git_common_dir(repo_raw)
        if repo_common and repo_common == target_common:
            # A ledger may declare a subdirectory of a git repo (for example
            # example/app). Matching the entire git tree would also gate its
            # sibling knowledge/wiki. Preserve the subdirectory in worktrees.
            try:
                repo_top = subprocess.check_output(
                    ["git", "-C", repo_raw, "rev-parse", "--show-toplevel"], text=True, timeout=2
                ).strip()
                target_existing = _nearest_existing_dir(target_dir)
                target_top = subprocess.check_output(
                    ["git", "-C", target_existing, "rev-parse", "--show-toplevel"], text=True, timeout=2
                ).strip()
                relative = os.path.relpath(_norm(repo_raw), _norm(repo_top))
                expected = _norm(os.path.join(target_top, relative))
                if target_norm == expected or target_norm.startswith(expected + os.sep):
                    return entry
            except (OSError, subprocess.CalledProcessError, subprocess.TimeoutExpired, TypeError):
                continue
    return None


# --- session identity ---


def _session_uuid(payload: dict, env: dict) -> str:
    sid = payload.get("session_id")
    if isinstance(sid, str) and sid:
        return sid
    envsid = env.get("CLAUDE_CODE_SESSION_ID")
    return envsid if isinstance(envsid, str) and envsid else ""


def _resolve_session_name(session_uuid: str, sessions_dir: str) -> str | None:
    """Scans ~/.claude/sessions/*.json for the entry whose `sessionId` matches the
    hook payload's UUID, returns its host session `name`. None on any failure
    (missing dir, unreadable file, malformed JSON, no match) -- all fail-open."""
    if not session_uuid:
        return None
    try:
        fnames = os.listdir(sessions_dir)
    except OSError:
        return None
    for fname in fnames:
        if not fname.endswith(".json"):
            continue
        fpath = os.path.join(sessions_dir, fname)
        try:
            with open(fpath, "r") as f:
                data = json.load(f)
        except (OSError, json.JSONDecodeError, ValueError):
            continue
        if not isinstance(data, dict):
            continue
        if data.get("sessionId") == session_uuid:
            name = data.get("name")
            return name if isinstance(name, str) and name else None
    return None


# --- claim check ---


def _has_active_claim(aios_name: str, entry: dict, thread_id: str = "") -> tuple[bool, bool]:
    """Returns (verifiable, has_claim). verifiable is False when the matched ledger
    has no "Session id" column at all (an unmigrated project, per GL-011's own
    documented transition window) -- ownership can never be confirmed OR denied
    there, so the caller must fail open rather than deny every session that ever
    touches it."""
    if not entry.get("hasSessionIdColumn"):
        return False, False
    for row in entry.get("sessions") or []:
        if not isinstance(row, dict):
            continue
        session_id = str(row.get("sessionId", "")).strip()
        if row.get("state") == "active" and (
            session_id == aios_name or (thread_id and session_id == thread_id)
        ):
            return True, True
    return True, False


# --- the decision ---

FIX_IT_TEMPLATE = (
    "BLOCKED by the GL-011 coordination-claim guard: this session ({name}) has no "
    "ACTIVE claim row in {ledger} for this project. To proceed: check host session metadata to get "
    "this session's id (it should read \"{name}\"), then add or update a row in that "
    "ledger's Active sessions table with Session id = {name} and State = active, "
    "BEFORE writing. See Operations/Guidelines/GL-011-session-coordination.md for the "
    "row format. {thread_hint}"
)


def decide(
    payload: dict,
    *,
    vault_projects_dir: str = VAULT_PROJECTS_DIR,
    sessions_dir: str = SESSIONS_DIR,
    node_bin: str | None = None,
    helper_path: str = HELPER_PATH,
    env: dict | None = None,
) -> tuple[bool, str]:
    """Returns (deny, reason). reason is "" when deny is False. Never raises: every
    internal step already degrades to a fail-open value, and this function's own
    body has no operation that can throw given those degraded values (dict/list
    lookups only, all via .get()). main() still wraps the call in try/except as a
    second, belt-and-suspenders layer -- see its own comment."""
    if env is None:
        env = os.environ

    tool_name = payload.get("tool_name", "")
    if tool_name not in GATED_TOOLS:
        return False, ""

    target_dirs = _candidate_target_dirs(payload)
    if not target_dirs:
        return False, ""

    resolved_node = node_bin if node_bin is not None else _find_node_bin()
    ledgers = _list_ledgers(vault_projects_dir, resolved_node, helper_path)
    if not ledgers:
        return False, ""

    session_uuid = _session_uuid(payload, env)
    if not session_uuid:
        return False, ""  # cannot identify this session at all -> fail open

    aios_name = _resolve_session_name(session_uuid, sessions_dir)
    if not aios_name:
        return False, ""  # cannot resolve UUID -> aios-xx name -> fail open

    raw_thread_id = env.get("BB_THREAD_ID", "")
    thread_id = raw_thread_id if isinstance(raw_thread_id, str) and re.fullmatch(r"thr_[a-z0-9]+", raw_thread_id) else ""
    thread_hint = (
        f"Alternatively, claim with your bb thread id: Session id = {thread_id}; this id survives resume."
        if thread_id else
        "A bb-hosted session may instead claim with its valid BB_THREAD_ID; this id survives resume."
    )

    # Check every candidate (cwd, then any write-shaped command paths for
    # Bash). A deny fires the moment ANY candidate resolves to a ledgered
    # project where this session holds no active claim -- "either" resolves
    # to an unclaimed project denies, per the task brief. A candidate that
    # resolves to a project this session HAS claimed does not short-circuit
    # the loop: a later candidate can still name a different, unclaimed
    # project (e.g. `cwd` is claimed but a command redirects into a second,
    # unclaimed ledgered repo), and that must still deny.
    for target_dir in target_dirs:
        entry = _find_matching_ledger(target_dir, ledgers)
        if not entry:
            continue  # this candidate is outside every ledgered project

        verifiable, has_claim = _has_active_claim(aios_name, entry, thread_id)
        if not verifiable:
            continue  # ledger has no Session id column yet -> fail open for this candidate
        if has_claim:
            continue  # this candidate is covered; keep checking the rest

        return True, FIX_IT_TEMPLATE.format(
            name=aios_name, ledger=entry.get("ledgerPath", "(unknown ledger)"), thread_hint=thread_hint
        )

    return False, ""


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError):
        return 0

    try:
        deny, reason = decide(
            payload,
            vault_projects_dir=os.environ.get("COORDINATION_GUARD_PROJECTS_DIR", VAULT_PROJECTS_DIR),
            sessions_dir=os.environ.get("COORDINATION_GUARD_SESSIONS_DIR", SESSIONS_DIR),
        )
    except Exception:
        return 0  # fail open on literally anything unexpected

    if not deny:
        return 0

    print(json.dumps({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": reason,
        }
    }))
    return 0


# --- selftest ---


def _write_ledger(path: str, *, repo: str, rows: list[tuple[str, str, str]]) -> None:
    """rows: list of (session_name, session_id, state)."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    row_lines = "\n".join(
        f"| {name} | {sid} | {state} | b | w | ws | 2026-09-04 | 2026-09-04 |"
        for name, sid, state in rows
    )
    content = f"""---
project: selftest
convention: session-coordination v1
repo: {repo}
updated: 2026-09-04
---

# Work Ledger

## Active sessions

| Session | Session id | State | Branch | Worktree | Write-set | Started | Last update |
|---|---|---|---|---|---|---|---|
{row_lines}

## Session notes
"""
    with open(path, "w") as f:
        f.write(content)


def _write_session_map(sessions_dir: str, *, uuid: str, name: str) -> None:
    os.makedirs(sessions_dir, exist_ok=True)
    with open(os.path.join(sessions_dir, "99999.json"), "w") as f:
        json.dump({"sessionId": uuid, "name": name, "kind": "interactive"}, f)


def selftest() -> int:
    import tempfile

    node_bin = _find_node_bin()
    if not node_bin:
        print("FAIL   node binary not found -- cannot run any selftest case")
        return 1

    failures = 0

    def check(label: str, expect_deny: bool, payload: dict, **kw) -> None:
        nonlocal failures
        deny, reason = decide(payload, node_bin=node_bin, **kw)
        ok = deny == expect_deny
        if not ok:
            failures += 1
        print("%-5s %-6s %s" % ("PASS" if ok else "FAIL", "DENY" if deny else "allow", label))
        if not ok:
            print("      reason: %r" % (reason,))
        return deny, reason

    with tempfile.TemporaryDirectory() as tmp:
        projects_dir = os.path.join(tmp, "Projects")
        sessions_dir = os.path.join(tmp, "sessions")
        repo_dir = os.path.join(tmp, "repo")
        os.makedirs(repo_dir, exist_ok=True)

        uuid = "11111111-1111-1111-1111-111111111111"
        _write_session_map(sessions_dir, uuid=uuid, name="aios-test1")

        base_payload = {
            "session_id": uuid,
            "tool_name": "Write",
            "tool_input": {"file_path": os.path.join(repo_dir, "src", "x.ts"), "content": "x"},
        }

        # 1. no ledger present at all -> passes
        empty_projects = os.path.join(tmp, "empty-projects")
        os.makedirs(empty_projects, exist_ok=True)
        check(
            "no ledger present passes",
            False,
            dict(base_payload),
            vault_projects_dir=empty_projects,
            sessions_dir=sessions_dir,
        )

        # 2. ledger present, session has an active row -> passes
        ledger1 = os.path.join(projects_dir, "proj1", "work-ledger.md")
        _write_ledger(ledger1, repo=repo_dir, rows=[("s1", "aios-test1", "active")])
        check(
            "ledger present, session has active row: passes",
            False,
            dict(base_payload),
            vault_projects_dir=projects_dir,
            sessions_dir=sessions_dir,
        )

        # 3. ledger present, session has no active row -> denies
        _write_ledger(ledger1, repo=repo_dir, rows=[("s1", "aios-other", "active")])
        deny3, reason3 = check(
            "ledger present, session has NO active row: denies",
            True,
            dict(base_payload),
            vault_projects_dir=projects_dir,
            sessions_dir=sessions_dir,
        )
        if "aios-test1" not in reason3 or "host session metadata" not in reason3:
            failures += 1
            print("FAIL   reason string missing session name or host identity instruction: %r" % (reason3,))

        # 4. a done/blocked row for THIS session does not count as a claim -> denies
        _write_ledger(
            ledger1,
            repo=repo_dir,
            rows=[("s1", "aios-test1", "done"), ("s2", "aios-test1", "blocked")],
        )
        check(
            "done/blocked rows for this session do not count as a claim: denies",
            True,
            dict(base_payload),
            vault_projects_dir=projects_dir,
            sessions_dir=sessions_dir,
        )

        # 5. write outside any ledgered project -> passes
        _write_ledger(ledger1, repo=repo_dir, rows=[("s1", "aios-test1", "active")])
        outside_dir = os.path.join(tmp, "unrelated-dir")
        os.makedirs(outside_dir, exist_ok=True)
        outside_payload = dict(base_payload)
        outside_payload["tool_input"] = {"file_path": os.path.join(outside_dir, "y.txt"), "content": "y"}
        check(
            "write outside any ledgered project: passes",
            False,
            outside_payload,
            vault_projects_dir=projects_dir,
            sessions_dir=sessions_dir,
        )

        # 6. malformed ledger (unreadable: a directory where the file should be) -> fails open
        ledger2 = os.path.join(projects_dir, "proj2", "work-ledger.md")
        repo2_dir = os.path.join(tmp, "repo2")
        os.makedirs(repo2_dir, exist_ok=True)
        os.makedirs(ledger2, exist_ok=True)  # work-ledger.md is a DIRECTORY: forces a read error
        malformed_payload = dict(base_payload)
        malformed_payload["tool_input"] = {"file_path": os.path.join(repo2_dir, "z.ts"), "content": "z"}
        check(
            "malformed/unreadable ledger fails open: passes",
            False,
            malformed_payload,
            vault_projects_dir=projects_dir,
            sessions_dir=sessions_dir,
        )

        # 7. missing session id fails open (target still resolves to a real, matched
        #    ledger where this session has NO claim, isolating this from case 1/5)
        no_id_payload = {
            "tool_name": "Write",
            "tool_input": {"file_path": os.path.join(repo_dir, "src", "x.ts"), "content": "x"},
        }
        check(
            "missing session id fails open: passes",
            False,
            no_id_payload,
            vault_projects_dir=projects_dir,
            sessions_dir=sessions_dir,
            env={},
        )

        # 8. (bonus, exercises the git-worktree matching path) a real git worktree of
        #    the ledgered repo, written to via a path that shares NO string prefix
        #    with the declared repo dir, still resolves to the same ledger.
        #
        #    Deliberately fixtured to DENY, not to allow: the ledger's only row
        #    belongs to a DIFFERENT session ("aios-other"), so the only way this
        #    case can come out correctly is if git-common-dir matching actually
        #    finds proj3's ledger for the worktree path AND then correctly reports
        #    "no active claim for aios-test1" there. A version of the matcher that
        #    fails to resolve the worktree at all falls through to "outside any
        #    ledgered project" -> allow -- a DIFFERENT, wrong, and therefore
        #    observable result. An earlier draft of this case fixtured an ACTIVE
        #    row for aios-test1 and asserted "passes": that fixture is blind to
        #    breakage in exactly this matching path, because "git-match found the
        #    ledger and the claim is active" and "git-match found nothing at all"
        #    both land on the identical observable outcome (allow) -- the GL-009
        #    occurrence-seven trap, caught here by mutating _find_matching_ledger's
        #    git fallback to `return None` and confirming the old fixture stayed
        #    green throughout (0/10 failed) while this one goes red (see the task
        #    report for the literal FAIL line from both fixtures).
        git_repo = os.path.join(tmp, "git-repo")
        os.makedirs(git_repo, exist_ok=True)
        git_ok = subprocess.run(["git", "init", "-q"], cwd=git_repo).returncode == 0
        if git_ok:
            subprocess.run(["git", "-C", git_repo, "commit", "--allow-empty", "-q", "-m", "init"], check=False)
            worktree_dir = os.path.join(tmp, "git-worktree-sibling")
            wt_ok = subprocess.run(
                ["git", "-C", git_repo, "worktree", "add", "-q", "-b", "wt-branch", worktree_dir],
            ).returncode == 0
            if wt_ok:
                ledger3 = os.path.join(projects_dir, "proj3", "work-ledger.md")
                _write_ledger(ledger3, repo=git_repo, rows=[("s1", "aios-other", "active")])
                wt_payload = dict(base_payload)
                wt_payload["tool_input"] = {
                    "file_path": os.path.join(worktree_dir, "src", "w.ts"),
                    "content": "w",
                }
                deny8, reason8 = check(
                    "git worktree of a ledgered repo resolves via git-common-dir "
                    "to the right ledger, no active claim there: denies",
                    True,
                    wt_payload,
                    vault_projects_dir=projects_dir,
                    sessions_dir=sessions_dir,
                )
                if "proj3" not in reason8 or "aios-test1" not in reason8:
                    failures += 1
                    print(
                        "FAIL   worktree-case reason did not name proj3's ledger and this "
                        "session: %r" % (reason8,)
                    )
            else:
                print("SKIP  git worktree bonus case (worktree add failed in this sandbox)")
        else:
            print("SKIP  git worktree bonus case (git init failed in this sandbox)")

        # 9. ledger with no Session id column at all (pre-migration project) -> fails open
        ledger4 = os.path.join(projects_dir, "proj4", "work-ledger.md")
        repo4_dir = os.path.join(tmp, "repo4")
        os.makedirs(repo4_dir, exist_ok=True)
        os.makedirs(os.path.dirname(ledger4), exist_ok=True)
        with open(ledger4, "w") as f:
            f.write(f"""---
project: selftest4
convention: session-coordination v1
repo: {repo4_dir}
updated: 2026-09-04
---

# Work Ledger

## Active sessions

| Session | Status | Branch | Worktree | Write-set | Started | Last update |
|---|---|---|---|---|---|---|---|
| s1 | active | b | w | ws | 2026-09-04 | 2026-09-04 |

## Session notes
""")
        no_col_payload = dict(base_payload)
        no_col_payload["tool_input"] = {"file_path": os.path.join(repo4_dir, "q.ts"), "content": "q"}
        check(
            "ledger with no Session id column at all fails open: passes",
            False,
            no_col_payload,
            vault_projects_dir=projects_dir,
            sessions_dir=sessions_dir,
        )

        # 10. Bash tool matched on cwd, not on parsing the command
        bash_payload = {
            "session_id": uuid,
            "tool_name": "Bash",
            "cwd": repo_dir,
            "tool_input": {"command": "sed -i '' 's/a/b/' src/x.ts"},
        }
        _write_ledger(ledger1, repo=repo_dir, rows=[("s1", "aios-other", "active")])
        check(
            "Bash tool gated on cwd (session has no claim): denies",
            True,
            bash_payload,
            vault_projects_dir=projects_dir,
            sessions_dir=sessions_dir,
        )

        # --- the 2026-09-04 fix: Bash resolved from EITHER cwd OR a write-shaped
        # command's own absolute paths, not cwd alone ---

        # 11. The measured gap, reproduced directly: cwd is OUTSIDE the ledgered
        #     repo (every live interactive session runs with cwd=<vault-root>, never a
        #     ledgered repo) and the command redirects (`>`) into an absolute path
        #     inside it. ledger1 still holds no active row for aios-test1 (set by
        #     case 10 immediately above). Before this fix this case allowed.
        redirect_target = os.path.join(repo_dir, "src", "probe.ts")
        redirect_payload = {
            "session_id": uuid,
            "tool_name": "Bash",
            "cwd": outside_dir,
            "tool_input": {"command": "echo x > %s" % redirect_target},
        }
        check(
            "Bash redirect into ledgered repo from outside cwd (no claim): denies",
            True,
            redirect_payload,
            vault_projects_dir=projects_dir,
            sessions_dir=sessions_dir,
        )

        # 12. A read-only command mentioning the repo from outside is not
        #     denied by the absolute-path scanner; cwd is outside too.
        grep_payload = {
            "session_id": uuid,
            "tool_name": "Bash",
            "cwd": outside_dir,
            "tool_input": {"command": "grep -rn foo %s" % repo_dir},
        }
        check(
            "Bash read-only command mentioning a ledgered path, outside cwd: allows",
            False,
            grep_payload,
            vault_projects_dir=projects_dir,
            sessions_dir=sessions_dir,
        )

        # 13. Write-shaped command (redirect), but the absolute path it targets is
        #     NOT under any ledgered repo at all. cwd is also outside. Allows.
        scratch_target = os.path.join(tmp, "scratch-not-ledgered", "file.txt")
        os.makedirs(os.path.dirname(scratch_target), exist_ok=True)
        noledger_payload = {
            "session_id": uuid,
            "tool_name": "Bash",
            "cwd": outside_dir,
            "tool_input": {"command": "echo hi > %s" % scratch_target},
        }
        check(
            "Bash write-shaped command, no ledgered path anywhere: allows",
            False,
            noledger_payload,
            vault_projects_dir=projects_dir,
            sessions_dir=sessions_dir,
        )

        # 14. Existing cwd-inside-repo behaviour unchanged: cwd matches the ledger
        #     and this session HAS an active claim there; the command additionally
        #     mentions that same ledgered path (read-only). Still allows -- proves
        #     the Bash-path-scan addition did not disturb the pre-existing
        #     cwd-claimed-allow path.
        _write_ledger(ledger1, repo=repo_dir, rows=[("s1", "aios-test1", "active")])
        cwd_claimed_payload = {
            "session_id": uuid,
            "tool_name": "Bash",
            "cwd": repo_dir,
            "tool_input": {"command": "cat %s" % os.path.join(repo_dir, "README.md")},
        }
        check(
            "Bash cwd inside repo, session HAS active claim: still allows (unchanged)",
            False,
            cwd_claimed_payload,
            vault_projects_dir=projects_dir,
            sessions_dir=sessions_dir,
        )

        # 15. The "either" semantics, proven across TWO distinct projects: cwd
        #     resolves to proj1 (ledger1), where this session DOES hold an active
        #     claim (set by case 14 immediately above) -- but the command's own
        #     redirect targets an absolute path inside a SECOND ledgered repo
        #     (proj5) where this session holds no claim at all. A version of the
        #     loop that stops checking candidates the moment ONE of them is
        #     claimed would wrongly allow this; the correct behaviour keeps
        #     checking every candidate and denies on proj5.
        repo5_dir = os.path.join(tmp, "repo5")
        os.makedirs(repo5_dir, exist_ok=True)
        ledger5 = os.path.join(projects_dir, "proj5", "work-ledger.md")
        _write_ledger(ledger5, repo=repo5_dir, rows=[("s1", "aios-other", "active")])
        cross_project_target = os.path.join(repo5_dir, "src", "y.ts")
        cross_project_payload = {
            "session_id": uuid,
            "tool_name": "Bash",
            "cwd": repo_dir,
            "tool_input": {"command": "echo x > %s" % cross_project_target},
        }
        deny15, reason15 = check(
            "Bash cwd claimed in proj1 but redirect targets unclaimed proj5: denies",
            True,
            cross_project_payload,
            vault_projects_dir=projects_dir,
            sessions_dir=sessions_dir,
        )
        if "proj5" not in reason15:
            failures += 1
            print("FAIL   cross-project reason did not name proj5's ledger: %r" % (reason15,))

        # 16. Write-shaped command whose only path is RELATIVE (`src/x.ts`), from a
        #     cwd outside every ledgered project. Resolving a relative path would
        #     require actually running the shell (cwd tracking, `cd`, env vars);
        #     this hook does not attempt that, so it is invisible here and the
        #     call allows, per "a relative path that cannot be resolved without
        #     executing the shell should allow, not guess."
        relative_payload = {
            "session_id": uuid,
            "tool_name": "Bash",
            "cwd": outside_dir,
            "tool_input": {"command": "sed -i '' 's/a/b/' src/x.ts"},
        }
        check(
            "Bash write-shaped command with only a relative path, outside cwd: allows",
            False,
            relative_payload,
            vault_projects_dir=projects_dir,
            sessions_dir=sessions_dir,
        )

    print("\n%d checks, %d failed" % (16, failures))
    return 1 if failures else 0


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        sys.exit(selftest())
    sys.exit(main())
