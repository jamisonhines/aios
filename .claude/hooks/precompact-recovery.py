#!/usr/bin/env python3
"""precompact-recovery.py - PreCompact hook. Saves what compaction is about to blur.

WHY THIS EXISTS
the owner lost session logs because auto-compaction fired before close-session could run.
The transcript JSONL survives compaction on disk, but the AGENT does not: after a
compaction it holds a summary, and a summary is exactly where the detail that makes a
good session log (what the owner decided, where friction was, what he redirected) goes to
die. close-session Phase A is the one part that needs the conversation, so a
compaction before it runs is the most expensive possible failure.

This hook runs BEFORE compaction and writes a recovery digest from the raw transcript.
close-session Phase A can then be reconstructed from the digest instead of from a
summary.

It never blocks compaction. Blocking would strand the session with a full window and
no way forward, which is worse than a blurred one. Exit is always 0.

Pairs with a SessionStart hook on the `compact` matcher, which tells the agent the
digest exists. Without that pairing the file is written and never read.

Disable with PRECOMPACT_RECOVERY=0. Output dir overridable with PRECOMPACT_RECOVERY_DIR.

Recovery fidelity upgrade. A fidelity test on a large session showed the old
digest recovered only 1 of 3 session-log Learnings items; the other two lived in
subagent returns and mid-session assistant self-corrections that the old digest never
captured. Four gaps closed, ranked by value per byte:

  1. Per-edit "what changed", not a bare path. Write/Edit/MultiEdit/NotebookEdit now
     carry a one-line characterisation (describe_edit()).
  2. Subagent RETURN content is now captured, not just the dispatch description. A
     subagent's return arrives in the parent transcript as a `type: "user"` record
     whose content is a list containing a `tool_result` block matched by
     `tool_use_id` back to the `Agent`/`Task` tool_use. prompt_text() correctly
     rejects these as "not typed by the owner"; they are harvested on a separate pass.
  3. The assistant text immediately preceding EACH human prompt is now captured
     (not only the final message), so a bare "go"/"yes" reads with the ask it
     answered. The full final-assistant-message section stays, cap raised.
  4. Bash-written files (heredocs, `>`/`>>`, `sed -i`, `tee`, `perl -i`, and a
     `json.dump`/`open(...,'w')` heuristic) now fold into the file list, marked as
     heuristic since auto mode routes most edits through Bash and the old
     Write/Edit-only list was near-blind (2 listed vs 27 actual on the test
     transcript). Failed Bash calls (`is_error` on the tool_result) are recorded
     with the command's first line and the error's first line.

  Also: MAX_PROMPT_CHARS raised and truncation now cuts at a line/word boundary
  with an explicit "[... truncated, N chars omitted]" marker instead of severing
  mid-word silently (prompts 1 and 11 in the test transcript were cut mid-word).

  SIZE BUDGET: the digest is re-ingested into a live context by close-session
  Phase A, so MAX_DIGEST_CHARS caps the whole document. If the harvested content
  would exceed it, DEGRADE_STEPS below shrinks lower-value sections first (bash-
  derived path list, then preceding-assistant excerpts, then bash-failure list,
  then subagent-return length/count, then the final assistant message, then
  prompt length last, since prompts are the primary decision record) and the
  document's own "Digest budget" line states exactly what was shrunk and by how
  much. A single huge subagent return or pasted log cannot consume the budget on
  its own because every section has an independent per-item cap before the
  degrade loop even runs.
"""

import json
import os
import re
import sys
import time

OUT_DIR = os.environ.get("PRECOMPACT_RECOVERY_DIR") \
    or os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "Operations", "session-logs", "_recovery")

# Injected coordinator messages are not human-authored prompts.
NON_HUMAN_PREFIXES = (
    "<task-notification>",
    "Another Claude session sent a message:",
    "The coordinator sent a message while you were working",
)

WRITE_TOOLS = ("Write", "Edit", "MultiEdit", "NotebookEdit")
PATH_EXT = r'(?:json|md|py|ya?ml|toml|js|ts|txt|sh|jsonl|log)'

MAX_PROMPTS = 60
MAX_PATHS = 120

# Per-item / per-section caps. "MAX_*" is the generous default; "MIN_*" is the
# floor the degrade loop will shrink to before dropping a section entirely.
# Order below is also DEGRADE_STEPS order: first key shrinks first.
MAX_PROMPT_CHARS = 6000
MIN_PROMPT_CHARS = 1500
MAX_FINAL_ASSISTANT_CHARS = 8000
MIN_FINAL_ASSISTANT_CHARS = 2000
MAX_PRECEDING_CHARS = 400
MIN_PRECEDING_CHARS = 0        # 0 means: drop preceding-assistant excerpts entirely
MAX_SUBAGENT_LINES = 40
MIN_SUBAGENT_LINES = 8
MAX_SUBAGENTS_KEPT = 30
MIN_SUBAGENTS_KEPT = 3
MAX_BASH_DERIVED_PATHS = 60
MIN_BASH_DERIVED_PATHS = 0
MAX_BASH_FAILURES = 30
MIN_BASH_FAILURES = 3

MAX_DIGEST_CHARS = 50_000
# Reserve a little headroom for the header/budget-note text added after the
# degrade loop settles, so the final document lands comfortably under the cap.
BODY_BUDGET_CHARS = MAX_DIGEST_CHARS - 800


ASYNC_ACK_PREFIX = "Async agent launched successfully"


def is_async_ack(text):
    """An async dispatch's OWN tool_result is a fixed boilerplate ack, not a
    real return; the real content arrives later as a <task-notification> (see
    parse_task_notification). PreCompact fires mid-work, which is exactly when
    that notification has NOT arrived yet, so treating the ack as a captured
    return (IMP-2) both inflates the "N with a captured return" header count
    and, since the ack text says not to quote it (it carries an internal
    agentId), puts that text into a file close-session re-ingests."""
    return (text or "").lstrip().startswith(ASYNC_ACK_PREFIX)


def is_non_human(text):
    stripped = (text or "").lstrip()
    return any(stripped.startswith(p) for p in NON_HUMAN_PREFIXES)


def prompt_text(content):
    """Return the typed text of a prompt-shaped user message, else None.

    Prompt-shaped means: a plain string, or a list whose blocks are ALL text.
    A list containing a tool_result is plumbing, never something the owner typed.
    """
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        if not content or not all(
            isinstance(b, dict) and b.get("type") == "text" for b in content
        ):
            return None
        return "\n".join(b.get("text") or "" for b in content)
    return None


def tool_result_text(content):
    """A tool_result's `content` is either a plain string or a list of content
    blocks (text/image/etc). Return the joined text, ignoring non-text blocks."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for b in content:
            if isinstance(b, dict):
                t = b.get("text")
                if t:
                    parts.append(str(t))
        return "\n".join(parts)
    return ""


def truncate(text, cap):
    """Truncate to cap chars, cutting at the last line/word boundary inside the
    cap rather than severing mid-word, and always say what was omitted."""
    if not text:
        return text or ""
    if len(text) <= cap:
        return text
    cut = text[:cap]
    boundary = max(cut.rfind("\n"), cut.rfind(" "))
    if boundary > cap * 0.6:   # don't sacrifice much of the cap just to land on one
        cut = cut[:boundary]
    omitted = len(text) - len(cut)
    return cut.rstrip() + "\n[... truncated, %d chars omitted]" % omitted


def fence_for(text):
    """Return a backtick fence strictly longer than the longest backtick run
    inside `text`, so the fence this function returns can never be closed
    prematurely by a ``` (or longer) run the content itself contains.
    CommonMark allows a fence of any length >= 3 chars, and only a fence at
    least as long as the opening one can close it, so this makes the opening
    and closing fence unconditionally safe regardless of what the content
    contains (IMP-1: a bare ``` fence around prompts/subagent-returns went
    unbalanced in 41% of 725 real transcripts after this file raised
    MAX_PROMPT_CHARS, because more prompts now reach their own embedded code
    block before being cut)."""
    longest = 0
    for m in re.finditer(r'`+', text or ""):
        longest = max(longest, len(m.group(0)))
    return "`" * max(3, longest + 1)


def fenced_block(text):
    """Wrap `text` in a fence computed by fence_for() against that exact
    (already-truncated) text, so the fence is safe for what actually ends up
    in the digest."""
    fence = fence_for(text)
    return "%s\n%s\n%s" % (fence, text, fence)


# Blockquoted excerpts (first pass, setext follow-up, and a third pass
# closing four Reviewer findings on the first two): the
# preceding-assistant excerpt is emitted as a blockquote (see render_prompts).
# A blockquote does not stop a heading-shaped line inside it from parsing as
# a real heading nested at that blockquote's depth -- CommonMark nests
# headings inside blockquotes, it does not demote them. CommonMark has a
# SECOND heading syntax that leaks the exact same way: a setext heading,
# where a plain paragraph line is turned into a heading by a following line
# of only `=` (h1) or only `-` (h2); the `===` case is worse than the ATX
# case because it injects an h1 -- the digest's own title level.
#
# Both shapes also hide behind container markers besides a bare 0-3-space
# indent: a tab (4 columns in a bare document, but a blockquote's own `> `
# marker already consumes 2 of those columns, so 2 columns of content indent
# inside a quote parses as a heading where it would not outside one), a
# blockquote marker itself (nesting one level deeper again), or a list
# marker (`-`, `*`, `+`, `N.`, `N)`).
#
# The first two passes on this defect each bolted on another regex
# alternative for whichever shape had just been found, and each declared
# itself complete; each was wrong. This pass replaces that approach instead
# of extending it: strip the container-marker stack (leading whitespace, then
# a blockquote marker, then a list marker, looping until nothing more
# strips) off the FRONT of a line first, then run ONE heading test against
# whatever remains. See _strip_container_markers and _looks_like_heading.
# Deliberately dumb: no fence-state tracking, no paragraph-adjacency check
# for setext, no verification that the stripped containers actually nest as
# valid CommonMark. Over-stripping/over-matching just fences an excerpt that
# didn't strictly need it, which is harmless; under-matching is the actual
# failure this closes, and CommonMark-aware nesting/adjacency checking is
# exactly the kind of complexity that creates under-matching if it's wrong.
# Do not "improve" this into a CommonMark-aware check, and do not go back to
# bolting alternatives onto a single regex.
#
# A second, independent bug lived in the blockquote-PREFIXING, not the
# predicate: `"> " + pre.replace("\n", "\n> ")` only re-inserts the prefix
# after a '\n', but markdown-it normalizes a lone '\r' to a line break too
# (it treats \r\n, \r, and \n all as one line break). An excerpt containing a
# lone '\r' therefore escaped the blockquote entirely once markdown-it saw a
# line break the prefixing code never did, forging a heading at blockquote
# DEPTH 0 -- worse than the original defect, since a depth-1 injection at
# least carries a depth signal marking it as nested; depth 0 is
# indistinguishable from a real section heading. Fixed by normalizing line
# endings once, early (normalize_line_endings), before either the predicate
# or the prefixing code sees the text, so both agree on the same lines.
#
# HONEST READER TRADE (a Reviewer finding on this pass, corrected here after
# the wrong framing below was already shipped in an earlier commit message,
# which cannot be amended): fencing a heading-shaped excerpt protects the
# TOKEN-TREE reader -- an agent parsing the digest as real Markdown, which is
# close-session Phase A's actual read path -- by keeping the injected line
# out of the parsed heading tree entirely. It does NOT help, and measurably
# WORSENS, a reader that greps `^## ` at column zero: a nested heading used
# to render with a `> ` prefix, which a column-zero grep never matched
# either; fenced_block() renders the excerpt unindented inside a code fence,
# so the same line can now sit at column 0 and get grep-matched even though
# it's fenced content, not a real heading. Measured on the real production
# digest's 7 excerpts: pre-fix 5 headings at blockquote depth 1 / 6 `^## `
# hits (all legitimate); post-fix 0 headings at depth 1 / 11 `^## ` hits (5
# of them injected). Across a 401-excerpt corpus, 84/401 (20.9%) add a
# spurious column-0 `^## ` line post-fix. That grep reader was already
# unusable before this diff -- the one real digest already carried 9
# spurious `^## ` hits from pre-existing fenced_block() calls on prompt text
# and subagent returns -- so this widens an existing break rather than
# creating one, but it does not help that reader, and it should never be
# described as if it did. The whole-file LLM reader is roughly unchanged
# either way.
_CONTAINER_BLOCKQUOTE_RE = re.compile(r'>[ \t]?')
_CONTAINER_LIST_MARKER_RE = re.compile(r'(?:[-*+]|\d+[.)])[ \t]+')
_HEADING_SHAPE_RE = re.compile(r'^(?:#{1,6}(?:\s|$)|(?:=+|-+)[ \t]*$)')


def _strip_container_markers(line):
    """Repeatedly strip, in any order, a run of leading whitespace (spaces
    AND tabs), a blockquote marker (`>` plus at most one following space/tab),
    or a list marker (`-`, `*`, `+`, or `N.`/`N)` followed by whitespace) off
    the front of `line`, until nothing more strips. See the module comment
    above _HEADING_SHAPE_RE for why this replaces adding more regex
    alternatives, and why over-stripping is an acceptable false positive."""
    while True:
        stripped = line.lstrip(" \t")
        if stripped != line:
            line = stripped
            continue
        m = _CONTAINER_BLOCKQUOTE_RE.match(line)
        if m:
            line = line[m.end():]
            continue
        m = _CONTAINER_LIST_MARKER_RE.match(line)
        if m:
            line = line[m.end():]
            continue
        return line


def _looks_like_heading(text):
    """True if ANY line of `text`, after stripping its container-marker
    stack (_strip_container_markers), is shaped like an ATX heading (1-6 '#'
    chars then a space or end-of-line) or a setext underline (a run of only
    '=' chars, or only '-' chars, optional trailing whitespace, to
    end-of-line)."""
    for line in (text or "").splitlines():
        if _HEADING_SHAPE_RE.match(_strip_container_markers(line)):
            return True
    return False


def normalize_line_endings(text):
    """Normalize CRLF and lone CR to LF, matching markdown-it's own
    treatment of line endings (\\r\\n, \\r, and \\n are all one line break to
    it). Must run before ANYTHING else touches an excerpt bound for
    render_prompts' blockquote path: the prefixing there, `"> " +
    pre.replace("\\n", "\\n> ")`, only re-inserts the prefix after a '\\n', so
    a lone '\\r' in the raw text used to escape the blockquote once
    markdown-it normalized it to a break the prefixing code never saw (see
    the depth-0 forgery described in the module comment above). Making the
    heading regex '\\r'-aware would only fix the predicate; it cannot fix
    this prefixing bug, which reads the raw string directly."""
    if not text:
        return text or ""
    return text.replace("\r\n", "\n").replace("\r", "\n")


def truncate_lines(text, line_cap):
    if not text:
        return text or ""
    lines = text.splitlines()
    if len(lines) <= line_cap:
        return text
    omitted = len(lines) - line_cap
    return "\n".join(lines[:line_cap]) + "\n[... truncated, %d lines omitted]" % omitted


def parse_task_notification(text):
    """An async subagent's REAL completion payload does not arrive as the
    Agent/Task tool_use's own tool_result (that tool_result is only the
    "launched successfully" ack). It arrives later as a plain-string
    `type: "user"` message whose content starts with `<task-notification>`,
    carrying `<tool-use-id>` (matches the original dispatch) and a `<result>`
    block with the actual findings. NON_HUMAN_PREFIXES already keeps these out
    of the prompts list; this is the second, deliberate look at the same
    string to recover the content that lives inside it. Falls back to
    `<summary>` if `<result>` is absent (e.g. the agent errored out).
    Returns (tool_use_id, result_text) or (None, None)."""
    if not text or not text.lstrip().startswith("<task-notification>"):
        return None, None
    tid_m = re.search(r'<tool-use-id>([^<]*)</tool-use-id>', text)
    if not tid_m:
        return None, None
    tid = tid_m.group(1).strip()
    result_m = re.search(r'<result>(.*)</result>', text, re.S)
    if result_m and result_m.group(1).strip():
        return tid, result_m.group(1)
    summary_m = re.search(r'<summary>([^<]*)</summary>', text)
    if summary_m:
        return tid, summary_m.group(1)
    return tid, None


def _first_differing_line(old_lines, new_lines):
    """Return (old_line, new_line) for the first line index where old and new
    differ, so the excerpt shows what actually changed rather than each
    side's first line regardless of whether it moved (IMP-3: measured 5 of 7
    real Edit calls unusable, including two rows with an IDENTICAL old/new
    first line that asserted nothing changed when something did). A line
    present past one side's length is returned as None on that side."""
    for i in range(max(len(old_lines), len(new_lines))):
        o = old_lines[i] if i < len(old_lines) else None
        n = new_lines[i] if i < len(new_lines) else None
        if o != n:
            return o, n
    return None, None  # every line pair matched; no textual difference found


def _edit_excerpt(old_text, new_text):
    old_lines = (old_text or "").splitlines()
    new_lines = (new_text or "").splitlines()
    o, n = _first_differing_line(old_lines, new_lines)
    if o is None and n is None:
        return "(no textual difference)", "(no textual difference)"
    old_first = o[:120] if o is not None else "(no removed line at this position)"
    new_first = n[:120] if n is not None else "(no added line at this position)"
    return old_first, new_first


def describe_edit(name, inp):
    """One-line 'what changed' for a Write/Edit/MultiEdit/NotebookEdit call.
    This is gap 1: a bare file_path cannot tell a reader whether a file was
    already changed this session, only that it was touched."""
    if name == "Write":
        content = inp.get("content") or ""
        lines = content.splitlines()
        first_line = lines[0] if lines else ""
        nbytes = len(content.encode("utf-8", "replace"))
        return "Write (%d bytes): %s" % (nbytes, first_line[:160])
    if name == "Edit":
        old_first, new_first = _edit_excerpt(inp.get("old_string"), inp.get("new_string"))
        return "Edit: %s -> %s" % (old_first, new_first)
    if name == "MultiEdit":
        edits = inp.get("edits") or []
        if not edits:
            return "MultiEdit: (no edits)"
        first = edits[0] if isinstance(edits[0], dict) else {}
        old_first, new_first = _edit_excerpt(first.get("old_string"), first.get("new_string"))
        extra = " (+%d more edit%s)" % (len(edits) - 1, "" if len(edits) == 2 else "s") \
            if len(edits) > 1 else ""
        return "MultiEdit: %s -> %s%s" % (old_first, new_first, extra)
    if name == "NotebookEdit":
        src = inp.get("new_source") or ""
        lines = src.splitlines()
        first_line = lines[0] if lines else ""
        return "NotebookEdit cell %s (%s): %s" % (
            inp.get("cell_id", "?"), inp.get("edit_mode", "replace"), first_line[:140])
    return "%s: (unrecognized shape)" % name


def _looks_like_bash_path(p):
    if not p:
        return False
    if re.search(r'[{}`(),;]', p):
        return False
    if p in ("&1", "&2", "/dev/null"):
        return False
    if p.startswith('/') or p.startswith('~') or p.startswith('$'):
        return True
    return bool(re.search(r'\.' + PATH_EXT + r'$', p))


def extract_bash_write_paths(cmd):
    """Heuristic: pull likely-written file paths out of a Bash command string.
    Gap 4a. Auto mode routes most edits through Bash, so the Write/Edit-only
    file list is near-blind (2 listed vs 27 actual on the test transcript).
    This is explicitly heuristic and rendered as such, never merged silently
    into the exact Write/Edit list."""
    if not cmd:
        return set()
    found = set()
    for m in re.finditer(r'\bcat\s*>>?\s*([^\s<>|;&]+)', cmd):
        found.add(m.group(1))
    # Generic redirect. Exclude `>=`/`->`/`<<`/`>>&` so comparisons, arrows, and
    # heredoc/fd-dup operators are not mistaken for a file redirect target.
    for m in re.finditer(r'(?<![<>&=-])>>?(?!\s*[=&])\s*([^\s<>|;&]+)', cmd):
        found.add(m.group(1))
    for m in re.finditer(r'\btee\s+(?:-a\s+)?([^\s<>|;&]+)', cmd):
        found.add(m.group(1))
    for m in re.finditer(r'\bsed\s+-i[^\n;&|]*', cmd):
        toks = m.group(0).split()
        if toks:
            found.add(toks[-1].strip("'\""))
    for m in re.finditer(r'\bperl\s+-i[^\n;&|]*', cmd):
        toks = m.group(0).split()
        if toks:
            found.add(toks[-1].strip("'\""))
    if re.search(r'json\.dump|\.write_text\(|open\([^)]*,\s*[\'"]a?w', cmd):
        for m in re.finditer(r'[\'"]((?:/|~)[^\'"]+\.' + PATH_EXT + r')[\'"]', cmd):
            found.add(m.group(1))
    cleaned = set()
    for p in found:
        p = p.strip().strip("'\"")
        if _looks_like_bash_path(p):
            cleaned.add(p)
    return cleaned


def harvest(path):
    """Single forward pass over the transcript. Returns everything the digest
    needs to render, before any size-budget truncation is applied."""
    prompts = []              # [{"text": str, "preceding_assistant": str}]
    edits = []                 # [{"path": str, "desc": str}]
    bash_write_paths = set()   # heuristic paths touched via Bash
    bash_failures = []         # [{"cmd": str, "err": str}]
    agents = []                 # [{"desc": str, "return": str|None}]
    agent_pending = {}          # tool_use_id -> index into agents
    bash_pending = {}           # tool_use_id -> command string
    bash_calls = 0
    last_assistant_text = ""
    running_assistant_text = ""   # most recent assistant text seen so far

    with open(path, "r", encoding="utf-8", errors="replace") as f:
        for line in f:
            try:
                o = json.loads(line)
            except Exception:
                continue
            if o.get("isSidechain"):
                continue

            # Mid-turn messages the owner sends WHILE a turn is running are not stored
            # as type "user" at all. They arrive as a `queued_command` attachment
            # carrying `origin.kind == "human"`. Without this branch they are
            # silently dropped, and those are exactly the messages that answer a
            # pending question, so losing them loses decisions.
            #
            # An async subagent's completion notification can ALSO arrive as a
            # `queued_command` attachment (no `origin` key at all, mid-turn),
            # carrying the same `<task-notification>` text a plain type:"user"
            # message would (handled below). Check both shapes for it here.
            if o.get("type") == "attachment":
                a = o.get("attachment") or {}
                if a.get("type") == "queued_command":
                    t = prompt_text(a.get("prompt"))
                    if (a.get("origin") or {}).get("kind") == "human" and t and t.strip():
                        tt = re.sub(r"<system-reminder>.*?</system-reminder>", "",
                                    t, flags=re.S).strip()
                        if tt:
                            prompts.append({"text": tt, "preceding_assistant": running_assistant_text})
                    elif t:
                        tid, result_text = parse_task_notification(t)
                        if tid and tid in agent_pending and result_text:
                            agents[agent_pending[tid]]["return"] = result_text
                continue

            msg = o.get("message") or {}

            if o.get("type") == "user":
                content = msg.get("content")
                if isinstance(content, str):
                    # gap 2 continued: a completed async subagent's REAL result
                    # arrives this way, not as the Agent/Task tool_use's own
                    # tool_result (that one is only the "launched" ack, handled
                    # below). NON_HUMAN_PREFIXES already keeps this string out
                    # of `prompts`; this is a second, deliberate look at it.
                    tid, result_text = parse_task_notification(content)
                    if tid and tid in agent_pending and result_text:
                        agents[agent_pending[tid]]["return"] = result_text
                t = prompt_text(content)
                if t and t.strip() and not is_non_human(t):
                    # A system-reminder block is injected, not typed. Strip it.
                    t = re.sub(r"<system-reminder>.*?</system-reminder>", "",
                               t, flags=re.S).strip()
                    if t:
                        prompts.append({"text": t, "preceding_assistant": running_assistant_text})
                elif isinstance(content, list):
                    # Not prompt-shaped (prompt_text() correctly rejected it as
                    # "not typed"). This is where tool_result plumbing lives:
                    # the dispatch ACK and Bash results. Gap 2 (partial,
                    # overwritten by the richer task-notification above when
                    # one arrives) and gap 4b.
                    for b in content:
                        if not isinstance(b, dict) or b.get("type") != "tool_result":
                            continue
                        tid = b.get("tool_use_id")
                        if tid in agent_pending:
                            # Don't pop: a synchronous dispatch's only return IS
                            # this ack-shaped tool_result, but an async dispatch
                            # gets a richer <task-notification> later that must
                            # still be able to find this same pending entry.
                            idx = agent_pending[tid]
                            if not agents[idx]["return"]:
                                rt = tool_result_text(b.get("content"))
                                # IMP-2: an async dispatch's tool_result is only
                                # the "launched successfully" ack, never the
                                # real return. Leave "return" as None so, if
                                # compaction fires before the real
                                # <task-notification> arrives, the digest
                                # honestly renders "(no return captured before
                                # compaction)" instead of the ack text.
                                if not is_async_ack(rt):
                                    agents[idx]["return"] = rt
                        elif tid in bash_pending:
                            cmd = bash_pending.pop(tid)
                            if b.get("is_error"):
                                err_text = tool_result_text(b.get("content"))
                                err_lines = err_text.splitlines()
                                cmd_lines = cmd.splitlines()
                                bash_failures.append({
                                    "cmd": (cmd_lines[0] if cmd_lines else "")[:200],
                                    "err": (err_lines[0] if err_lines else "")[:300],
                                })

            elif o.get("type") == "assistant":
                for b in (msg.get("content") or []):
                    if not isinstance(b, dict):
                        continue
                    if b.get("type") == "text" and (b.get("text") or "").strip():
                        running_assistant_text = b["text"]
                        last_assistant_text = b["text"]
                    elif b.get("type") == "tool_use":
                        name = b.get("name") or ""
                        inp = b.get("input") or {}
                        if name in WRITE_TOOLS:
                            fp = inp.get("file_path") or inp.get("notebook_path") or "?"
                            edits.append({"path": fp, "desc": describe_edit(name, inp)})
                        elif name in ("Agent", "Task"):
                            d = inp.get("description") or inp.get("subagent_type") or "?"
                            tid = b.get("id")
                            agents.append({"desc": str(d)[:160], "return": None})
                            if tid:
                                agent_pending[tid] = len(agents) - 1
                        elif name == "Bash":
                            bash_calls += 1
                            cmd = inp.get("command") or ""
                            tid = b.get("id")
                            if tid:
                                bash_pending[tid] = cmd
                            bash_write_paths |= extract_bash_write_paths(cmd)

    return {
        "prompts": prompts,
        "edits": edits,
        "bash_write_paths": sorted(bash_write_paths),
        "bash_failures": bash_failures,
        "agents": agents,
        "bash_calls": bash_calls,
        "last_assistant_text": last_assistant_text,
    }


def render_prompts(prompts, prompt_chars, preceding_chars):
    kept = prompts[-MAX_PROMPTS:]
    offset = len(prompts) - len(kept)
    lines = []
    for i, p in enumerate(kept, 1):
        n = offset + i
        lines.append("### %d." % n)
        lines.append("")
        if preceding_chars > 0 and p.get("preceding_assistant"):
            # normalize_line_endings() runs first and unconditionally: see
            # its docstring and the module comment above _HEADING_SHAPE_RE
            # for why a lone '\r' must be gone before either the heading
            # predicate or the blockquote prefixing below sees this text.
            pre = truncate(
                normalize_line_endings(p["preceding_assistant"]).strip(), preceding_chars)
            lines.append("_Assistant, immediately before this prompt:_")
            # A blockquote does not stop an embedded
            # ATX (`## `) or setext (`---`/`===` underline) heading-shaped
            # line from parsing as a real, nested heading, so a
            # heading-shaped excerpt gets fenced instead. Everything else
            # (the common case) stays a readable blockquote.
            if _looks_like_heading(pre):
                lines.append(fenced_block(pre))
            else:
                lines.append("> " + pre.replace("\n", "\n> "))
            lines.append("")
        lines.append(fenced_block(truncate(p["text"], prompt_chars)))
        lines.append("")
    if not kept:
        lines.append("(none captured)")
        lines.append("")
    return "\n".join(lines)


def render_edits(edits):
    lines = []
    paths = set()
    for e in edits[:MAX_PATHS]:
        paths.add(e["path"])
        lines.append("- `%s` -- %s" % (e["path"], e["desc"]))
    if not edits:
        lines.append("- none")
    return "\n".join(lines), paths


def render_bash_paths(paths, cap):
    kept = paths[:cap]
    lines = ["- `%s` (bash-derived, heuristic)" % p for p in kept]
    if len(paths) > cap:
        lines.append("- ... %d more bash-derived paths omitted for budget" % (len(paths) - cap))
    if not lines:
        lines.append("- none detected")
    return "\n".join(lines)


def render_bash_failures(failures, cap):
    kept = failures[:cap]
    lines = []
    for e in kept:
        lines.append("- `%s`" % e["cmd"])
        lines.append("  error: %s" % e["err"])
    if len(failures) > cap:
        lines.append("- ... %d more failed Bash calls omitted for budget" % (len(failures) - cap))
    if not lines:
        lines.append("- none")
    return "\n".join(lines)


def render_agents(agents, line_cap, count_cap):
    kept = agents[:count_cap]
    lines = []
    for a in kept:
        lines.append("### %s" % a["desc"])
        lines.append("")
        if a.get("return"):
            lines.append(fenced_block(truncate_lines(a["return"], line_cap)))
        else:
            lines.append("_(no return captured before compaction)_")
        lines.append("")
    if len(agents) > count_cap:
        lines.append("... %d more subagent dispatches omitted for budget" % (len(agents) - count_cap))
    if not agents:
        lines.append("none")
    return "\n".join(lines)


def build_body(h, caps):
    prompts_md = render_prompts(h["prompts"], caps["prompt_chars"], caps["preceding_chars"])
    edits_md, edit_paths = render_edits(h["edits"])
    bash_paths_md = render_bash_paths(h["bash_write_paths"], caps["bash_paths_cap"])
    all_file_paths = edit_paths | set(h["bash_write_paths"][:caps["bash_paths_cap"]])
    agents_md = render_agents(h["agents"], caps["subagent_lines"], caps["subagents_cap"])
    bash_failures_md = render_bash_failures(h["bash_failures"], caps["bash_failures_cap"])
    # IMP-1 / MIN-6: this section used to be emitted unfenced, which let content
    # containing the digest's own heading text (e.g. "## Human prompts, in
    # order") forge a fake section. Fencing it, with a fence sized against its
    # own content, closes both the fence-injection and heading-injection shape.
    final_md = fenced_block(truncate(h["last_assistant_text"], caps["final_chars"])) \
        if h["last_assistant_text"] else "(none captured)"

    L = []
    L.append("## Use this for close-session Phase A")
    L.append("")
    L.append("Steps 1 to 5 need the conversation. If this session was compacted, read the")
    L.append("prompts below instead: they are what the owner actually asked for, in order, with")
    L.append("the assistant text that immediately preceded each one so bare replies like")
    L.append("\"go\" or \"yes\" are still auditable.")
    L.append("")
    L.append("## Human prompts, in order")
    L.append("")
    L.append(prompts_md)
    L.append("## Files written or edited")
    L.append("")
    L.append("### Explicit edits (Write/Edit/MultiEdit/NotebookEdit)")
    L.append("")
    L.append(edits_md)
    L.append("")
    L.append("### Additional files touched via Bash (heuristic, extracted from command text)")
    L.append("")
    L.append(bash_paths_md)
    L.append("")
    L.append("## Subagent dispatches and returns")
    L.append("")
    L.append(agents_md)
    L.append("## Failed Bash calls")
    L.append("")
    L.append(bash_failures_md)
    L.append("")
    L.append("## Last assistant message before compaction")
    L.append("")
    L.append(final_md)
    L.append("")
    body = "\n".join(L)
    return body, len(all_file_paths)


# Section headings in body-order, used only to name what a hard truncation
# dropped entirely (MIN-2). Must match the literal "## ..." lines in build_body.
SECTION_HEADINGS = [
    "## Human prompts, in order",
    "## Files written or edited",
    "## Subagent dispatches and returns",
    "## Failed Bash calls",
    "## Last assistant message before compaction",
]

# Degrade order: (cap key, floor value, human description). First entry shrinks
# first. This is gap-adjacent but a new requirement: the old digest had no size
# budget at all, so a large enough session could already have blown past a
# sane re-ingestion size; this loop makes that impossible.
DEGRADE_STEPS = [
    ("bash_paths_cap", MIN_BASH_DERIVED_PATHS, "dropped the bash-derived file list"),
    ("preceding_chars", MIN_PRECEDING_CHARS, "dropped preceding-assistant excerpts"),
    ("bash_failures_cap", MIN_BASH_FAILURES, "trimmed the failed-Bash-call list"),
    ("subagent_lines", MIN_SUBAGENT_LINES, "shortened subagent-return excerpts"),
    ("subagents_cap", MIN_SUBAGENTS_KEPT, "trimmed the number of subagent returns kept"),
    ("final_chars", MIN_FINAL_ASSISTANT_CHARS, "shortened the final assistant message"),
    ("prompt_chars", MIN_PROMPT_CHARS, "shortened human-prompt excerpts"),
]


def build_digest_body(h):
    """Build the body, applying DEGRADE_STEPS if it would exceed BODY_BUDGET_CHARS.
    Returns (body_text, file_count, budget_note)."""
    caps = {
        "prompt_chars": MAX_PROMPT_CHARS,
        "final_chars": MAX_FINAL_ASSISTANT_CHARS,
        "preceding_chars": MAX_PRECEDING_CHARS,
        "subagent_lines": MAX_SUBAGENT_LINES,
        "subagents_cap": MAX_SUBAGENTS_KEPT,
        "bash_paths_cap": MAX_BASH_DERIVED_PATHS,
        "bash_failures_cap": MAX_BASH_FAILURES,
    }
    body, file_count = build_body(h, caps)
    if len(body) <= BODY_BUDGET_CHARS:
        note = "Digest budget: %d / %d body chars. No degradation needed." % (
            len(body), BODY_BUDGET_CHARS)
        return body, file_count, note

    applied = []
    for key, floor, desc in DEGRADE_STEPS:
        if caps[key] == floor:
            continue
        caps[key] = floor
        applied.append(desc)
        body, file_count = build_body(h, caps)
        if len(body) <= BODY_BUDGET_CHARS:
            break

    if len(body) > BODY_BUDGET_CHARS:
        # Last resort: hard-truncate. Every section was already at its floor.
        # MIN-1: slice so the MARKER is inside the budget too, not appended on
        # top of a full-budget slice (the old code's own note printed a
        # self-contradicting "49251 / 49200 body chars"). MIN-2: name any
        # section the slice dropped entirely, so the note is actually true
        # when it claims to state "exactly what was shrunk and by how much".
        omitted = len(body) - BODY_BUDGET_CHARS
        marker = "\n\n[... digest hard-truncated, %d chars omitted]" % omitted
        slice_len = max(0, BODY_BUDGET_CHARS - len(marker))
        truncated_body = body[:slice_len]
        dropped = [h for h in SECTION_HEADINGS if h in body and h not in truncated_body]
        body = truncated_body + marker
        if dropped:
            applied.append(
                "hard-truncated the assembled document, dropping entirely: %s"
                % "; ".join(dropped))
        else:
            applied.append("hard-truncated the assembled document")

    note = "Digest budget: %d / %d body chars. Degraded: %s." % (
        len(body), BODY_BUDGET_CHARS, "; ".join(applied) if applied else "(none)")
    return body, file_count, note


def main():
    if os.environ.get("PRECOMPACT_RECOVERY") == "0":
        return
    try:
        data = json.loads(sys.stdin.read())
    except Exception:
        return

    session_id = data.get("session_id") or "unknown"
    if re.search(r"[/\\]|\.\.", session_id):
        session_id = "unknown"
    tp = data.get("transcript_path")
    if not tp or not os.path.exists(tp):
        return
    trigger = data.get("trigger") or data.get("matcher") or "unknown"

    h = harvest(tp)
    if not h["prompts"] and not h["edits"] and not h["bash_write_paths"]:
        # I2 stale-pointer hardening: this session's own per-session pointer must
        # not keep pointing at an older digest from a previous compaction of the
        # SAME session when there is nothing new worth recovering this time.
        # The global LATEST.txt is left alone here: another session may
        # legitimately own it right now.
        try:
            os.remove(os.path.join(OUT_DIR, "LATEST-%s.txt" % session_id))
        except Exception:
            pass
        return  # nothing worth recovering

    body, file_count, budget_note = build_digest_body(h)

    # Nest under YYYY/MM per Hard Rule 5. Second-resolution stamp (not minute)
    # so two compactions of one session inside the same minute do not silently
    # overwrite each other.
    now_lt = time.localtime()
    nested_dir = os.path.join(OUT_DIR, time.strftime("%Y", now_lt), time.strftime("%m", now_lt))
    os.makedirs(nested_dir, exist_ok=True)
    stamp = time.strftime("%Y-%m-%d-%H-%M-%S", now_lt)
    out = os.path.join(nested_dir, "%s_%s.md" % (stamp, session_id[:8]))

    H = []
    H.append("# Pre-compaction recovery digest")
    H.append("")
    H.append("Written by `precompact-recovery.py` immediately before a `%s` compaction." % trigger)
    H.append("The conversation after this point is a summary. This file is the raw detail.")
    H.append("")
    H.append("- Session: `%s`" % session_id)
    H.append("- Transcript: `%s`" % tp)
    H.append("- Compacted at: %s" % time.strftime("%Y-%m-%d %H:%M:%S"))
    H.append("- Human prompts captured: %d" % len(h["prompts"]))
    H.append("- Files touched (explicit + bash-derived): %d" % file_count)
    H.append("- Subagents dispatched: %d (%d with a captured return)" % (
        len(h["agents"]), sum(1 for a in h["agents"] if a.get("return"))))
    H.append("- Bash calls: %d (%d failed)" % (h["bash_calls"], len(h["bash_failures"])))
    H.append("- %s" % budget_note)
    H.append("")

    # MIN-10: H's trailing "" contributes only one newline via join(), so
    # without this extra "\n" the header's last bullet ran directly into the
    # body's first "##" heading with no blank line between them.
    out_text = "\n".join(H) + "\n" + body

    with open(out, "w", encoding="utf-8") as f:
        f.write(out_text)

    # Breadcrumb the agent can find without knowing the timestamp. Pointer files
    # stay flat at the top of OUT_DIR, not nested, and hold the digest's
    # absolute path so nesting is transparent to whatever reads them.
    out_abs = os.path.abspath(out)
    try:
        with open(os.path.join(OUT_DIR, "LATEST.txt"), "w", encoding="utf-8") as f:
            f.write(out_abs + "\n")
    except Exception:
        pass
    # I2 fix: a per-session pointer alongside the global one. A reader that
    # knows its own session_id can use this file instead of LATEST.txt, which
    # an overlapping compaction from another session can overwrite in the
    # meantime. session_id here is already sanitized (see the guard above);
    # do not re-sanitize it.
    try:
        with open(os.path.join(OUT_DIR, "LATEST-%s.txt" % session_id), "w", encoding="utf-8") as f:
            f.write(out_abs + "\n")
    except Exception:
        pass


if __name__ == "__main__":
    try:
        main()
    except Exception:
        pass  # never block a compaction
