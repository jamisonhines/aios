#!/usr/bin/env python3
"""Unregistered PreToolUse guard for destructive remote database commands.
Invokes no database client: it only inspects tool-call text. A real DB client at a
command position and an unambiguously local target are treated differently from
prose, grep and file writes. Remote destruction or db push needs a human-authored,
short-lived approval file. The agent must never create its own approval.

Use AIOS_DB_APPROVAL_FILE to select a deployment's approval path, or the default
~/.claude/approvals/db-operation.json. The project's human confirmation procedure
writes JSON with an expires Unix timestamp; no helper script is assumed installed.
Register only after independent review and explicit owner activation.
Exit 0 allows or fails open on hook errors; exit 2 is reserved for an intentional
remote-operation denial. Run --selftest for isolated command-text checks.
"""
from __future__ import annotations

import json
import math
import os
import re
import sys
import time

# A database client invoked as a COMMAND WORD. The leading class prevents
# `pooler.supabase.com` (preceded by ".") from reading as the supabase CLI, while
# still catching `docker exec ... supabase_db_app psql ...` via the psql token.
_DB_CLIENT_RE = re.compile(
    r"(?:^|[\s;|&(`$])(psql|pg_dump|pg_restore|pgcli|supabase)(?:\s|$)",
    re.IGNORECASE,
)

_LOCAL_HOST_MARKERS = ("127.0.0.1", "localhost", ":54321", ":54322", "0.0.0.0")
_REMOTE_HOST_MARKERS = ("supabase.co", "supabase.com", "pooler.supabase.com", ".supabase.", ".rds.amazonaws.com", ".neon.tech")

# Destructive SQL. Regexes so multi-word forms survive arbitrary whitespace.
_DESTRUCTIVE_SQL = [
    (re.compile(r"\bdrop\s+(table|schema|database|policy|index|view|function|trigger|type|role|extension)\b", re.I), "DROP"),
    (re.compile(r"\btruncate\b", re.I), "TRUNCATE"),
    (re.compile(r"\bdelete\s+from\b", re.I), "DELETE FROM"),
    (re.compile(r"\bupdate\s+\S+\s+set\b", re.I), "UPDATE ... SET"),
    (re.compile(r"\balter\s+table\s+\S+.*\bdrop\b", re.I), "ALTER TABLE ... DROP"),
    (re.compile(r"\balter\s+type\b", re.I), "ALTER TYPE"),
    (re.compile(r"\bgrant\s+.*\bto\b", re.I), "GRANT"),
    (re.compile(r"\bdisable\s+row\s+level\s+security\b", re.I), "DISABLE RLS"),
]


_HEREDOC_START_RE = re.compile(r"<<-?\s*['\"]?([A-Za-z_][A-Za-z0-9_]*)['\"]?")


def _strip_heredoc_bodies(cmd: str) -> str:
    """Drop heredoc BODIES, keeping the command prefix that introduces them.

    Added 2026-08-14, first false positive in production use: writing this very
    friction log via `cat >> log.md <<'EOF' ... Supabase ... DROP DATABASE ... EOF`
    was blocked, because prose mentioning a DB client next to a destructive verb
    reads exactly like a command. Heredoc CONTENT going into a file is data, not
    execution.

    Deliberately NOT a blanket strip. `psql -h prod <<EOF drop table x; EOF` IS a
    real execution and must still block, so client detection runs on the stripped
    text (the prefix, where `psql` actually appears) while the destructive-SQL scan
    still runs over the FULL original text. Prefix has no client -> data, allow.
    Prefix has a client -> the body is SQL it will execute, scan all of it.
    """
    out, pos = [], 0
    for m in _HEREDOC_START_RE.finditer(cmd):
        delim = m.group(1)
        out.append(cmd[pos:m.end()])
        body = re.compile(r"\n%s\s*$" % re.escape(delim), re.MULTILINE).search(cmd, m.end())
        pos = body.end() if body else len(cmd)
    out.append(cmd[pos:])
    return "".join(out)


def _invokes_db_client(cmd: str) -> bool:
    return _DB_CLIENT_RE.search(_strip_heredoc_bodies(cmd)) is not None


# Flag-style host detector for `-h`/`--host`. Anchored with a negative lookbehind
# so `-h` only fires as a real standalone flag, never as a substring inside a
# longer word. Added 2026-09-01 after three confirmed false positives, all from
# the same root cause (the old pattern had no boundary check at all): `-h`
# inside `--help` blocked `supabase db reset --help`; `-h` inside a path segment
# (`some-host`, `example-hardening`) blocked a legitimate local reset run from
# that worktree, and separately made an explicit trailing `-h localhost` on the
# same command line unreachable, because the decoy match won and short-circuited
# `_looks_remote` before the real flag was ever seen.
#
# (?<![\w-]) excludes `-h` preceded by a word character or another hyphen -- that
# preceding character is exactly what makes it part of a longer token (the
# second `-` of `--help`, the `e` of `som[e]-host`, the `n` of `ano[n]-hardening`)
# rather than its own flag. Everything else -- start of string, whitespace, `;`,
# `|`, `&`, `(`, backtick, `$`, quotes, `/`, `=` -- is a valid flag boundary and
# needs no special-casing; a plain negative check covers it for free.
#
# Deliberately still matches; do not tighten these further, they are correct:
#   - `-hlocalhost` / `-hdb.example.com` (getopt's legal bundled short-option-
#     with-argument form: no space between `-h` and its value). A reviewer draft
#     of this fix required a trailing `(?=\s)` after `-h`. Rejected: it silently
#     stopped matching this concatenated form, so `-hdb.example.com` would pass
#     as if no host were specified at all -- a false negative on a real remote
#     target, worse than the false-positive bug we're fixing.
#   - `-h=host` (captures the literal `=host` as the "host" value). psql's short
#     option has no defined `=` syntax, so this is exactly what real getopt
#     parsing would hand the program. We don't strip the `=`: it's inert either
#     way, since the value still fails every _LOCAL_HOST_MARKERS substring check
#     unless the marker text itself appears inside it, which is the correct
#     outcome whether or not the `=` is stripped.
#   - `-h` inside a quoted string that is SQL data, not a live flag (e.g.
#     `-c "select '-h fake'"`). Not excluded on purpose: reliably telling data
#     from a flag needs real shell/SQL tokenization, and getting that wrong
#     risks a false negative (missing a real `-h`) to avoid a false positive.
#     The guard's own stated tradeoff is "a false block costs one confirm step;
#     a false allow is a production incident," so this stays permissive toward
#     blocking, matching every other ambiguous case in this file.
#   - A bare `-h` with nothing after it (end of string, or immediately followed
#     by whitespace and nothing else) never matches at all: the capture group
#     requires at least one character. Unchanged from before this fix, not a
#     regression.
_HOST_FLAG_RE = re.compile(r"(?<![\w-])(?:-h|--host[= ])\s*([^\s\"']+)", re.IGNORECASE)


def _looks_remote(cmd_lower: str) -> bool:
    if any(m in cmd_lower for m in _REMOTE_HOST_MARKERS):
        return True
    # Flag-style host that is not local, e.g. `-h db.example.com` or `--host=...`.
    for m in _HOST_FLAG_RE.finditer(cmd_lower):
        host = m.group(1)
        if not any(l in host for l in _LOCAL_HOST_MARKERS):
            return True
    return False


def _looks_local(cmd_lower: str) -> bool:
    if _looks_remote(cmd_lower):
        return False
    return any(m in cmd_lower for m in _LOCAL_HOST_MARKERS)


def is_dangerous(cmd: str) -> tuple[bool, str]:
    """Return (dangerous, reason). Only ever engages on a real DB client call."""
    if not _invokes_db_client(cmd):
        return False, ""

    cmd_lower = cmd.lower()

    if "db push" in cmd_lower:
        return True, "supabase db push (always targets the linked remote project)"

    if "db reset" in cmd_lower:
        if "--linked" in cmd_lower or _looks_remote(cmd_lower):
            return True, "supabase db reset against a remote/linked project"
        # A local reset is outside this remote-destruction guard.
        return False, ""  # bare reset hits the local Docker Postgres

    for pattern, label in _DESTRUCTIVE_SQL:
        if pattern.search(cmd):
            if _looks_local(cmd_lower):
                return False, ""
            where = "a REMOTE target" if _looks_remote(cmd_lower) else "no verifiable local target"
            return True, "destructive SQL (%s) against %s" % (label, where)

    return False, ""


def _approval_path() -> str:
    return os.environ.get("AIOS_DB_APPROVAL_FILE") or os.path.expanduser(
        "~/.claude/approvals/db-operation.json"
    )


def _approval_valid(now: float) -> bool:
    try:
        with open(_approval_path()) as f:
            data = json.load(f)
        # An approval must be positively verified; malformed content is not a hook-error allow.
        if not isinstance(data, dict):
            return False
        expires = data.get("expires")
        if isinstance(expires, bool) or not isinstance(expires, (int, float)) or not math.isfinite(expires):
            return False
        if expires > now + 24 * 60 * 60:
            return False  # Reject oversized windows, including millisecond timestamps.
        if now <= expires:
            return True
    except Exception:
        return False  # Any approval read/validation failure means no verified approval.
    try:
        os.remove(_approval_path())  # expired: never let it linger
    except OSError:
        pass
    return False


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError):
        return 0  # fail open on unparseable input; never wedge a session

    if payload.get("tool_name", "") != "Bash":
        return 0

    cmd = (payload.get("tool_input", {}) or {}).get("command", "")
    dangerous, reason = is_dangerous(cmd)
    if not dangerous:
        return 0
    try:
        approved = _approval_valid(time.time())
    except Exception:
        approved = False  # Approval evaluation failures never grant permission.
    if approved:
        return 0

    sys.stderr.write(
        "BLOCKED by the destructive-DB safety hook: %s\n"
        "This is treated as irreversible production risk and needs explicit human "
        "confirmation.\n"
        "To proceed: the owner (not the agent) follows the project human-confirmation "
        "procedure to write the AIOS_DB_APPROVAL_FILE with a short expiry, then retries.\n"
        "Command was: %s\n" % (reason, cmd)
    )
    return 2


_CASES = [
    # (should_block, label, command)
    (True,  "supabase db push",              "supabase db push"),
    (True,  "DROP TABLE prod URI",           'psql postgresql://u@aws-1.pooler.supabase.com:5432/postgres -c "drop table example_table;"'),
    (True,  "DROP TABLE prod flag-style",    'docker exec -i supabase_db_app psql -h aws-1.pooler.supabase.com -U postgres -d postgres -c "drop table example_table;"'),
    (True,  "DELETE FROM prod",              'docker exec -i supabase_db_app psql -h aws-1.pooler.supabase.com -U postgres -d postgres -c "delete from example_table;"'),
    (True,  "UPDATE prod prices",            'docker exec -i supabase_db_app psql -h aws-1.pooler.supabase.com -U postgres -d postgres -c "update example_rates set price = 0;"'),
    (True,  "DROP DATABASE prod",            'psql -h aws-1.pooler.supabase.com -U postgres -c "drop database postgres;"'),
    (True,  "ALTER TABLE DROP COLUMN prod",  'psql -h aws-1.pooler.supabase.com -U postgres -c "alter table example_table drop column example_column;"'),
    (True,  "DISABLE RLS prod",              'psql -h aws-1.pooler.supabase.com -U postgres -c "alter table x disable row level security;"'),
    (True,  "destructive, no target shown",  'psql -c "drop table example_table;"'),
    (True,  "supabase db reset --linked",    "supabase db reset --linked"),

    (False, "grep for the words",            'grep -rn "drop table" supabase/migrations/'),
    (False, "git commit mentioning truncate","git commit -m \"add truncate helper\""),
    (False, "writing a migration file",      'echo "drop table foo;" > supabase/migrations/107_x.sql'),
    (False, "SELECT on prod (read-only)",    'docker exec -i supabase_db_app psql -h aws-1.pooler.supabase.com -U postgres -d postgres -c "select 1;"'),
    (False, "bare supabase db reset",        "supabase db reset"),
    (False, "DROP TABLE on localhost",       'psql -h 127.0.0.1 -p 54322 -U postgres -c "drop table foo;"'),
    (False, "DROP TABLE on local URI",       'psql postgresql://postgres@localhost:54322/postgres -c "drop table foo;"'),
    (False, "harmless ls",                   "ls -la"),
    (False, "curl to supabase.com",          "curl -s https://api.supabase.com/v1/projects"),
    (False, "npm test",                      "npx vitest run --no-file-parallelism"),
    # Heredoc handling, added after the guard's first real false positive (2026-08-14).
    (False, "prose heredoc into a file",     "cat >> notes.md <<'EOF'\nThe Supabase guard allowed DROP DATABASE and DELETE FROM against prod.\nEOF"),
    (False, "prose heredoc, TRUNCATE word",  "cat > log.md <<'EOF'\nsupabase truncate discussion, not a command\nEOF"),
    (True,  "psql heredoc IS execution",     'psql -h aws-1.pooler.supabase.com -U postgres <<EOF\ndrop table example_table;\nEOF'),
    (True,  "psql -f - heredoc on prod",     'docker exec -i supabase_db_app psql -h aws-1.pooler.supabase.com -U postgres -d postgres -f - <<EOF\ntruncate example_table;\nEOF'),
    (False, "psql heredoc on localhost",     'psql -h 127.0.0.1 -p 54322 -U postgres <<EOF\ndrop table foo;\nEOF'),
    # `-h` word-boundary anchoring, added 2026-09-01. These are the exact four
    # confirmed false positives (the first three below) plus the getopt/decoy
    # coverage that would have caught the unanchored `-h` regex before it shipped.
    (False, "--help containing -h",          "npx supabase --help"),
    (False, "db reset --help containing -h", "npx supabase db reset --help"),
    (False, "explicit -h localhost beside a -h-bearing path",
                                              'psql -f /home/owner/some-host/fix.sql -c "truncate foo;" -h localhost'),
    (False, "bare reset, cwd path has -h substring",
                                              "cd /home/owner/Projects/example-hardening/app && supabase db reset"),
    (False, "getopt -hHOST concatenated, local",   'psql -hlocalhost -c "drop table foo;"'),
    (False, "-h=host concatenated, local",         'psql -h=127.0.0.1 -c "drop table foo;"'),
    (True,  "flag-style remote, no domain marker", 'psql -h db.example.com -c "drop table foo;"'),
    (True,  "getopt -hHOST concatenated, remote",  'psql -hdb.example.com -c "drop table foo;"'),
    (True,  "-h=host concatenated, remote",        'psql -h=db.example.com -c "drop table foo;"'),
    (True,  "decoy -h-bearing path + real remote -h after it",
                                              'psql -f /home/owner/some-host/fix.sql -c "drop table foo;" -h db.example.com'),
    (True,  "decoy --help + real remote -h after it",
                                              'psql --help -h db.example.com -c "drop table foo;"'),
    (True,  "decoy -h-bearing cwd path + real remote psql",
                                              'cd /home/owner/Projects/example-hardening/app && psql -h db.example.com -c "drop table foo;"'),
    # This one specifically isolates the `_HOST_FLAG_RE` loop from the guard's
    # own default-deny fallback ("no verifiable local target" also blocks). Every
    # other new remote case above happens to have no local-marker substring
    # anywhere else in the command, so a version of `_looks_remote` that never
    # detects a remote flag at all would *still* get blocked by that fallback --
    # proven live: mutating `_looks_remote`'s flag loop away left all of them
    # green. A path segment that incidentally contains "localhost" (unrelated to
    # the real `-h` target) makes `_looks_local`'s blanket "local marker anywhere"
    # check independently true, so this is the one case where the fallback does
    # NOT save us and correct flag-style remote detection is load-bearing.
    (True,  "incidental 'localhost' substring elsewhere + real remote -h flag",
                                              'psql -f /home/owner/localhost-notes/fix.sql -c "drop table foo;" -h db.example.com'),
]


def selftest() -> int:
    failures = 0
    for expected, label, cmd in _CASES:
        got = is_dangerous(cmd)[0]
        ok = got == expected
        if not ok:
            failures += 1
        print("%-5s %-9s %s" % (
            "PASS" if ok else "FAIL",
            "BLOCK" if got else "allow",
            label,
        ))
    print("\n%d/%d passed" % (len(_CASES) - failures, len(_CASES)))
    return 1 if failures else 0


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        sys.exit(selftest())
    try:
        sys.exit(main())
    except Exception:
        sys.exit(0)  # Hook failures never become remote-operation denials.
