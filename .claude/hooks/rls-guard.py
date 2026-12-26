#!/usr/bin/env python3
"""PostToolUse warn-loud guard: new tables without RLS in Supabase migrations.

Backstops the deny-by-default rule for new migration-created tables and
CVE-2025-48757 (Supabase does not auto-enable RLS for tables created via SQL
migrations or AI tooling).

Runs after Write/Edit on any file under supabase/migrations/. If the new
content contains CREATE TABLE for a name that never gets a matching
ENABLE ROW LEVEL SECURITY in the same file, prints a loud warning to stderr.

This is warn-and-surface, not a hard block (legitimate exceptions exist:
views, extension-owned tables, etc), so it always exits 0. The output is
designed to be impossible to miss in the transcript.
"""
from __future__ import annotations

import json
import re
import sys

_CREATE_TABLE_RE = re.compile(
    r"create\s+table\s+(?:if\s+not\s+exists\s+)?"
    r"(?:public\.)?\"?([a-zA-Z_][a-zA-Z0-9_]*)\"?",
    re.IGNORECASE,
)
_ENABLE_RLS_RE = re.compile(
    r"alter\s+table\s+(?:if\s+exists\s+)?"
    r"(?:public\.)?\"?([a-zA-Z_][a-zA-Z0-9_]*)\"?\s+enable\s+row\s+level\s+security",
    re.IGNORECASE,
)


def find_unprotected_tables(sql: str) -> list[str]:
    created = _CREATE_TABLE_RE.findall(sql)
    protected = {name.lower() for name in _ENABLE_RLS_RE.findall(sql)}
    seen = []
    for name in created:
        if name.lower() not in protected and name not in seen:
            seen.append(name)
    return seen


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError):
        return 0

    if not isinstance(payload, dict):
        return 0

    tool_name = payload.get("tool_name", "")
    if tool_name not in ("Write", "Edit", "MultiEdit"):
        return 0

    tool_input = payload.get("tool_input", {}) or {}
    file_path = tool_input.get("file_path", "") or ""
    if "supabase/migrations/" not in file_path.replace("\\", "/"):
        return 0
    if not file_path.endswith(".sql"):
        return 0

    # Prefer the post-write content Claude Code provides in tool_input when
    # present (Write always has it; Edit/MultiEdit may not), else read the
    # file back from disk -- it has already been written by the time
    # PostToolUse fires.
    content = tool_input.get("content")
    if content is None:
        try:
            with open(file_path, "r") as f:
                content = f.read()
        except OSError:
            return 0

    unprotected = find_unprotected_tables(content)
    if not unprotected:
        return 0

    banner = "!" * 70
    sys.stderr.write(
        "\n%s\n"
        "RLS GUARD WARNING: new table(s) in %s have NO matching\n"
        "ENABLE ROW LEVEL SECURITY statement in this migration file:\n"
        "  %s\n"
        "Supabase does NOT auto-enable RLS for SQL-migration-created tables\n"
        "(CVE-2025-48757). If this is not a deliberate exception (a view, an\n"
        "extension-owned table, etc), add:\n"
        "  ALTER TABLE public.<table> ENABLE ROW LEVEL SECURITY;\n"
        "to this same migration before it ships.\n"
        "%s\n\n" % (banner, file_path, ", ".join(unprotected), banner)
    )
    return 0  # warn-and-surface only, never blocks


if __name__ == "__main__":
    sys.exit(main())
