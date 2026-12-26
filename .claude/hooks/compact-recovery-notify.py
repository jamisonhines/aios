#!/usr/bin/env python3
"""compact-recovery-notify.py - SessionStart hook, `compact` matcher.

Pairs with precompact-recovery.py. That hook writes a recovery digest immediately
before compaction; this one tells the agent the digest exists once the compacted
session resumes. Without this pairing the digest is written and never read, which is
the failure mode the owner's own memory calls out: informing is not gating, and a file
nobody is told about is not information.

Fires only on the `compact` matcher, so a normal startup never sees it.
Fails open: any problem exits 0 with no output.

I2 fix (2026-09-17): the SessionStart payload carries the same session_id the
PreCompact payload carried for the session that was just compacted (verified in the
Claude Code binary: both events extend the same base hook payload, and session_id is
built from the same session object id on both). Previously this hook threw the stdin
payload away entirely and always read the global LATEST.txt, which a second session
compacting in the same window can silently overwrite. Now it reads its own
LATEST-<session_id>.txt first, and only falls back to the global pointer (with the
original "confirm the Session line" warning) when no per-session pointer exists for
this session. A per-session hit is provably this session's own digest, so the warning
sentence is dropped in that branch: a warning that no longer applies trains the reader
to ignore warnings.
"""

import json
import os
import re
import sys

OUT_DIR = os.environ.get("PRECOMPACT_RECOVERY_DIR") \
    or os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "Operations", "session-logs", "_recovery")


def _sanitize_session_id(session_id):
    """Same guard precompact-recovery.py applies before using session_id in a
    filename. Kept as a literal duplicate rather than a cross-file import: these
    are two independently-invoked hook scripts, not a shared package."""
    if not session_id or re.search(r"[/\\]|\.\.", session_id):
        return "unknown"
    return session_id


WARNING_SENTENCE = (
    " Confirm the Session line at the top of that file matches "
    "this session before relying on it: the pointer is global, so an overlapping "
    "compaction can leave it aimed at another session's digest."
)


def _read_pointer(pointer_path):
    """Read a pointer file and return the digest path it names, or None if the
    pointer is missing, unreadable, empty, or names a file that no longer exists."""
    try:
        with open(pointer_path, encoding="utf-8") as f:
            path = f.read().strip()
    except Exception:
        return None
    if not path or not os.path.exists(path):
        return None
    return path


def _build_message(path, per_session):
    msg = (
        "THIS SESSION WAS COMPACTED. What you are holding now is a summary, not the "
        "conversation. A raw recovery digest was written immediately before the "
        "compaction and is at:\n\n    %s\n\n"
        "It contains every message the owner typed this session verbatim (each with the "
        "assistant text right before it, so a bare \"go\" still shows its ask), a "
        "one-line what-changed for every file edit plus bash-written files marked "
        "heuristic, every subagent dispatch WITH its return, and failed Bash calls "
        "with their errors."
    ) % path
    if not per_session:
        msg += WARNING_SENTENCE
    msg += (
        " Read it before running "
        "close-session Phase A (steps 1 to 5), because the session log, the learning "
        "pass, and the decisions list all depend on detail the summary has already "
        "dropped. Do not reconstruct the session from the summary alone."
    )
    return msg


def main():
    raw = ""
    try:
        raw = sys.stdin.read()
    except Exception:
        pass

    session_id = None
    try:
        data = json.loads(raw)
        sid = data.get("session_id")
        if sid:
            session_id = _sanitize_session_id(sid)
    except Exception:
        session_id = None

    path = None
    per_session = False
    if session_id:
        path = _read_pointer(os.path.join(OUT_DIR, "LATEST-%s.txt" % session_id))
        if path:
            per_session = True

    if not path:
        path = _read_pointer(os.path.join(OUT_DIR, "LATEST.txt"))

    if not path:
        return

    msg = _build_message(path, per_session)

    print(json.dumps({
        "hookSpecificOutput": {
            "hookEventName": "SessionStart",
            "additionalContext": msg,
        }
    }))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        pass
