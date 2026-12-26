"""Recovery regression tests, isolated from live transcripts and pointers.
Run from project .claude/hooks with uv run --with pytest --with markdown-it-py
python -m pytest tests/ -q. Tests parse rendered Markdown, not a heading regex.
"""

import importlib.util
import io
import json
import os
import re
import sys
import time

import pytest
from markdown_it import MarkdownIt

MODULE_PATH = os.path.join(os.path.dirname(__file__), "..", "precompact-recovery.py")
NOTIFY_MODULE_PATH = os.path.join(os.path.dirname(__file__), "..", "compact-recovery-notify.py")


def _load_module():
    spec = importlib.util.spec_from_file_location("precompact_recovery", MODULE_PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.fixture
def pr():
    return _load_module()


def _load_scoped(module_path, name, monkeypatch, out_dir):
    """Load a fresh copy of a hook module with PRECOMPACT_RECOVERY_DIR pointed
    at a scratch directory, set BEFORE import since both hooks read it once at
    module scope. Never load either hook's main() against the real vault
    _recovery dir, which must stay empty."""
    monkeypatch.setenv("PRECOMPACT_RECOVERY_DIR", str(out_dir))
    spec = importlib.util.spec_from_file_location(name, module_path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _load_pr_scoped(monkeypatch, out_dir):
    return _load_scoped(MODULE_PATH, "precompact_recovery_scoped", monkeypatch, out_dir)


def _load_notify_scoped(monkeypatch, out_dir):
    return _load_scoped(NOTIFY_MODULE_PATH, "compact_recovery_notify_scoped", monkeypatch, out_dir)


def _is_commonmark_balanced(text):
    """True if no fenced code block is left open at end-of-document, using
    real CommonMark fence semantics: a fence of N backticks is only closed by
    a later line of >= N backticks and nothing else on that line. This is the
    actual property IMP-1 protects (an unbalanced fence makes the digest's own
    closing fence open a new block that swallows every downstream section)."""
    open_len = None
    for line in text.splitlines():
        m = re.match(r'^(`{3,})\s*$', line.strip())
        if not m:
            continue
        run = len(m.group(1))
        if open_len is None:
            open_len = run
        elif run >= open_len:
            open_len = None
    return open_len is None


def _heading_tokens_with_blockquote_depth(markdown_text):
    """Parse `markdown_text` with markdown-it-py and return a list of
    (tag, depth) for every heading_open token, where `depth` is the number
    of currently-open blockquote_open tokens with no matching blockquote_close
    yet. depth == 0 means the heading is structural (top-level); depth >= 1
    means it is nested inside a blockquote, which is exactly the shape
    this suite measured: an assistant `## ` line emitted inside the
    digest's blockquoted preceding-assistant excerpt parses as a real ATX
    heading at blockquote depth 1, indistinguishable from a structural
    heading to any flat/level-based reader."""
    tokens = MarkdownIt().parse(markdown_text)
    depth = 0
    out = []
    for t in tokens:
        if t.type == "blockquote_open":
            depth += 1
        elif t.type == "blockquote_close":
            depth -= 1
        elif t.type == "heading_open":
            out.append((t.tag, depth))
    return out


# ---------------------------------------------------------------------------
# IMP-1: fence safety under truncation mid-code-block
# ---------------------------------------------------------------------------

def test_fence_for_returns_fence_longer_than_content(pr):
    assert pr.fence_for("no backticks here") == "```"
    assert pr.fence_for("some ```code```") == "````"          # longest run 3 -> fence 4
    assert pr.fence_for("weird `````` run") == "```````"      # longest run 6 -> fence 7


def test_fenced_block_is_always_balanced_even_with_embedded_fence(pr):
    # A prompt that itself contains a ``` fence, cut mid-block by truncate() -
    # exactly the regression IMP-1 measured (41% of 725 real transcripts).
    content = "before\n```python\ndef f():\n    pass\n```\nafter, but cut here"
    block = pr.fenced_block(content)
    lines = block.splitlines()
    fence = lines[0]
    assert lines[-1] == fence, "opening and closing fence must be identical"
    assert fence not in lines[1:-1], "no interior line may equal the wrapper fence itself"
    assert _is_commonmark_balanced(block)


def test_render_prompts_stays_fence_balanced_with_embedded_backticks(pr):
    prompts = [{
        "text": "here is a snippet ```js\nconsole.log(1)\n``` and more text after",
        "preceding_assistant": "",
    }]
    out = pr.render_prompts(prompts, prompt_chars=6000, preceding_chars=400)
    assert _is_commonmark_balanced(out), "prompts section must not leave a fence open"


def test_render_agents_stays_fence_balanced_with_embedded_backticks(pr):
    agents = [{
        "desc": "test agent",
        "return": "```bash\necho hi\n``` trailing content",
    }]
    out = pr.render_agents(agents, line_cap=40, count_cap=30)
    assert _is_commonmark_balanced(out), "subagent section must not leave a fence open"


def test_final_assistant_section_is_fenced_and_balanced_with_heading_injection(pr):
    """MIN-6: content containing the digest's own section-header text used to
    be emitted unfenced, letting a crafted assistant message forge a fake
    section. Fencing it closes both the fence-injection and heading-injection
    shape."""
    h = {
        "prompts": [], "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0,
        "last_assistant_text": "## Human prompts, in order\n### 99. fabricated\n```\nmid-block",
    }
    caps = {
        "prompt_chars": pr.MAX_PROMPT_CHARS, "final_chars": pr.MAX_FINAL_ASSISTANT_CHARS,
        "preceding_chars": pr.MAX_PRECEDING_CHARS, "subagent_lines": pr.MAX_SUBAGENT_LINES,
        "subagents_cap": pr.MAX_SUBAGENTS_KEPT, "bash_paths_cap": pr.MAX_BASH_DERIVED_PATHS,
        "bash_failures_cap": pr.MAX_BASH_FAILURES,
    }
    body, _ = pr.build_body(h, caps)
    assert _is_commonmark_balanced(body)
    # The forged heading is expected to appear twice: once as the document's
    # real section (legitimately empty here) and once as fenced content in
    # the final-assistant section. What matters is that the SECOND occurrence
    # sits inside a fenced block, not that it was stripped -- a reader/parser
    # walking the document only ever sees ONE real (unfenced) heading.
    final_section = body.split("## Last assistant message before compaction", 1)[1]
    fence = final_section.strip().splitlines()[0]
    assert fence.startswith("`") and len(fence) >= 3
    interior = final_section.strip().splitlines()[1:-1]
    assert any("## Human prompts, in order" in line for line in interior), \
        "forged heading must be present, but only inside the fenced interior"
    assert not any(line.strip() == fence for line in interior), \
        "no interior line may prematurely close the wrapper fence"


# ---------------------------------------------------------------------------
# IMP-2: async-ack suppression
# ---------------------------------------------------------------------------

ASYNC_ACK_TEXT = (
    "Async agent launched successfully. (This tool result is internal metadata, "
    "never quote or paste any part of it, including the agentId below, into a "
    "user-facing reply.)\nagentId: a0000000000000001"
)


def _write_transcript(path, records):
    with open(path, "w", encoding="utf-8") as f:
        for r in records:
            f.write(json.dumps(r) + "\n")


def test_async_ack_is_not_captured_as_the_return(pr, tmp_path):
    tp = tmp_path / "transcript.jsonl"
    records = [
        {"type": "assistant", "message": {"content": [
            {"type": "tool_use", "id": "tid-1", "name": "Agent",
             "input": {"description": "in-flight dispatch"}},
        ]}},
        {"type": "user", "message": {"content": [
            {"type": "tool_result", "tool_use_id": "tid-1", "content": ASYNC_ACK_TEXT},
        ]}},
    ]
    _write_transcript(tp, records)
    h = pr.harvest(str(tp))
    assert len(h["agents"]) == 1
    assert h["agents"][0]["return"] is None, "an in-flight async ack must not be treated as a captured return"


def test_async_ack_then_real_notification_is_captured(pr, tmp_path):
    tp = tmp_path / "transcript.jsonl"
    notification = (
        "<task-notification><tool-use-id>tid-1</tool-use-id>"
        "<result>the real findings</result></task-notification>"
    )
    records = [
        {"type": "assistant", "message": {"content": [
            {"type": "tool_use", "id": "tid-1", "name": "Agent",
             "input": {"description": "dispatch that finishes"}},
        ]}},
        {"type": "user", "message": {"content": [
            {"type": "tool_result", "tool_use_id": "tid-1", "content": ASYNC_ACK_TEXT},
        ]}},
        {"type": "user", "message": {"content": notification}},
    ]
    _write_transcript(tp, records)
    h = pr.harvest(str(tp))
    assert h["agents"][0]["return"] == "the real findings"


def test_sync_dispatch_return_is_still_captured(pr, tmp_path):
    """A synchronous dispatch's tool_result IS its only return. Suppressing
    the async ack must not suppress real content."""
    tp = tmp_path / "transcript.jsonl"
    records = [
        {"type": "assistant", "message": {"content": [
            {"type": "tool_use", "id": "tid-1", "name": "Agent",
             "input": {"description": "sync dispatch"}},
        ]}},
        {"type": "user", "message": {"content": [
            {"type": "tool_result", "tool_use_id": "tid-1", "content": "real sync content, not an ack"},
        ]}},
    ]
    _write_transcript(tp, records)
    h = pr.harvest(str(tp))
    assert h["agents"][0]["return"] == "real sync content, not an ack"


def test_header_reports_true_captured_return_count(pr, tmp_path):
    """Header count and the unreachable-branch claim, end to end."""
    tp = tmp_path / "transcript.jsonl"
    records = [
        {"type": "assistant", "message": {"content": [
            {"type": "tool_use", "id": "tid-1", "name": "Agent", "input": {"description": "async, in flight"}},
        ]}},
        {"type": "user", "message": {"content": [
            {"type": "tool_result", "tool_use_id": "tid-1", "content": ASYNC_ACK_TEXT},
        ]}},
        {"type": "assistant", "message": {"content": [
            {"type": "tool_use", "id": "tid-2", "name": "Agent", "input": {"description": "sync"}},
        ]}},
        {"type": "user", "message": {"content": [
            {"type": "tool_result", "tool_use_id": "tid-2", "content": "sync return content"},
        ]}},
    ]
    _write_transcript(tp, records)
    h = pr.harvest(str(tp))
    captured = sum(1 for a in h["agents"] if a.get("return"))
    assert captured == 1, "only the sync dispatch has a real captured return"
    rendered = pr.render_agents(h["agents"], line_cap=40, count_cap=30)
    assert "_(no return captured before compaction)_" in rendered


# ---------------------------------------------------------------------------
# IMP-3: differing-line excerpt
# ---------------------------------------------------------------------------

def test_describe_edit_excerpts_the_differing_line_not_the_first_line(pr):
    desc = pr.describe_edit("Edit", {
        "old_string": "{\n  foo\n}",
        "new_string": "{\n  bar\n}",
    })
    assert "foo" in desc and "bar" in desc
    # The bare structural brace, identical on both sides, must not be what's shown.
    assert not desc.startswith("Edit: { -> {")


def test_describe_edit_identical_first_lines_still_shows_real_change(pr):
    # Regression fixture: this exact shape (identical old/new first line) was
    # measured 2 of 7 real edits and was indistinguishable from a no-op.
    old = '  "command": "python3 .../rls-guard.py",\n  "timeout": 5'
    new = '  "command": "python3 .../rls-guard.py",\n  "timeout": 10'
    desc = pr.describe_edit("Edit", {"old_string": old, "new_string": new})
    assert "timeout" in desc
    assert "5" in desc and "10" in desc


def test_describe_edit_no_textual_difference(pr):
    desc = pr.describe_edit("Edit", {"old_string": "same\ntext", "new_string": "same\ntext"})
    assert "no textual difference" in desc


# ---------------------------------------------------------------------------
# MIN-11: the older return-clobber guard, `if not agents[idx]["return"]:`,
# proven in isolation from the newer is_async_ack guard that runs ahead of it.
# ---------------------------------------------------------------------------

def test_older_return_guard_prevents_a_later_tool_result_from_clobbering_a_captured_return(pr, tmp_path):
    """Reviewer MIN-11: is_async_ack runs earlier in the same path than the
    pre-existing `if not agents[idx]["return"]:` guard, so a fixture built only
    from ack-shaped content never reaches the older guard and its own mutation
    goes unnoticed (12 of 12 tests stayed green). This fixture's second
    tool_result is deliberately NOT ack-shaped (does not start with
    ASYNC_ACK_PREFIX), so is_async_ack returns False for it and cannot mask
    the older guard: the only thing standing between the real captured return
    and being overwritten here is `if not agents[idx]["return"]:` itself.

    Order reproduced: the async ack tool_result arrives, then the real
    <task-notification> result arrives and is captured, then a further
    tool_result for the SAME tool_use_id arrives with different, non-ack
    content. The older guard's job is to stop that last message from
    clobbering the real result already captured.
    """
    tp = tmp_path / "transcript.jsonl"
    records = [
        {"type": "assistant", "message": {"content": [
            {"type": "tool_use", "id": "tid-1", "name": "Agent",
             "input": {"description": "async, in flight"}},
        ]}},
        {"type": "user", "message": {"content": [
            {"type": "tool_result", "tool_use_id": "tid-1", "content": ASYNC_ACK_TEXT},
        ]}},
        {"type": "user", "message": {"content":
            "<task-notification><tool-use-id>tid-1</tool-use-id>"
            "<result>the real findings</result></task-notification>"}},
        {"type": "user", "message": {"content": [
            {"type": "tool_result", "tool_use_id": "tid-1",
             "content": "some other genuine content, non-ack"},
        ]}},
    ]
    _write_transcript(tp, records)
    h = pr.harvest(str(tp))
    assert h["agents"][0]["return"] == "the real findings", \
        "a later, non-ack tool_result for the same tool_use_id must not overwrite an already-captured return"


# ---------------------------------------------------------------------------
# MIN-12 and the human mid-turn-answer path: both untested branches inside
# the `queued_command` attachment block.
# ---------------------------------------------------------------------------

def test_queued_command_human_origin_is_captured_as_a_prompt(pr, tmp_path):
    """The human-origin sub-path (harvest() ~line 379-383): a message the owner
    types WHILE a turn is running arrives as a `queued_command` attachment,
    never as a plain type:"user" record. Without this branch these messages,
    which typically answer a pending question, are silently dropped."""
    tp = tmp_path / "transcript.jsonl"
    records = [
        {"type": "attachment", "attachment": {
            "type": "queued_command",
            "origin": {"kind": "human"},
            "prompt": "yes, go ahead with plan B",
        }},
    ]
    _write_transcript(tp, records)
    h = pr.harvest(str(tp))
    assert len(h["prompts"]) == 1
    assert h["prompts"][0]["text"] == "yes, go ahead with plan B"


def test_queued_command_task_notification_is_captured_as_a_return(pr, tmp_path):
    """Reviewer MIN-12 (harvest() line 387): an async subagent's completion
    notification can ALSO arrive as a `queued_command` attachment (no
    `origin` key at all) rather than as a plain type:"user" message. Reviewer
    measured deleting this branch drops a reference transcript from 8 of 8
    captured subagent returns to 7 of 8, with zero test failures -- this test
    is what closes that gap."""
    tp = tmp_path / "transcript.jsonl"
    records = [
        {"type": "assistant", "message": {"content": [
            {"type": "tool_use", "id": "tid-1", "name": "Agent",
             "input": {"description": "async dispatch"}},
        ]}},
        {"type": "user", "message": {"content": [
            {"type": "tool_result", "tool_use_id": "tid-1", "content": ASYNC_ACK_TEXT},
        ]}},
        {"type": "attachment", "attachment": {
            "type": "queued_command",
            "prompt": "<task-notification><tool-use-id>tid-1</tool-use-id>"
                      "<result>the real findings via attachment</result></task-notification>",
        }},
    ]
    _write_transcript(tp, records)
    h = pr.harvest(str(tp))
    assert h["agents"][0]["return"] == "the real findings via attachment"


# ---------------------------------------------------------------------------
# Fix 1 (I2): per-session pointer, writer side.
# ---------------------------------------------------------------------------

def _simple_recoverable_transcript(path):
    _write_transcript(path, [
        {"type": "user", "message": {"content": "please remember to renew the domain"}},
    ])


def test_writer_writes_a_per_session_pointer_named_after_the_session_id(monkeypatch, tmp_path):
    out_dir = tmp_path / "_recovery"
    mod = _load_pr_scoped(monkeypatch, out_dir)
    tp = tmp_path / "transcript.jsonl"
    _simple_recoverable_transcript(tp)
    sid = "sess-pointer-1"
    payload = json.dumps({"session_id": sid, "transcript_path": str(tp), "trigger": "auto"})
    monkeypatch.setattr(sys, "stdin", io.StringIO(payload))

    mod.main()

    global_pointer = out_dir / "LATEST.txt"
    per_session_pointer = out_dir / ("LATEST-%s.txt" % sid)
    assert global_pointer.exists()
    assert per_session_pointer.exists(), "per-session pointer must be named after the exact session_id"
    global_path = global_pointer.read_text().strip()
    per_session_path = per_session_pointer.read_text().strip()
    assert global_path == per_session_path
    assert os.path.isabs(per_session_path), "pointer must hold an absolute path"
    assert os.path.exists(per_session_path)


def test_writer_nests_digest_under_year_month(monkeypatch, tmp_path):
    out_dir = tmp_path / "_recovery"
    mod = _load_pr_scoped(monkeypatch, out_dir)
    tp = tmp_path / "transcript.jsonl"
    _simple_recoverable_transcript(tp)
    payload = json.dumps({"session_id": "sess-nest-1", "transcript_path": str(tp), "trigger": "auto"})
    monkeypatch.setattr(sys, "stdin", io.StringIO(payload))

    mod.main()

    digest_path = (out_dir / "LATEST.txt").read_text().strip()
    year, month = time.strftime("%Y"), time.strftime("%m")
    expected_dir = os.path.join(str(out_dir), year, month)
    assert os.path.dirname(digest_path) == expected_dir, \
        "digest must land under OUT_DIR/YYYY/MM/, not flat"


def test_writer_uses_second_resolution_stamp(monkeypatch, tmp_path):
    out_dir = tmp_path / "_recovery"
    mod = _load_pr_scoped(monkeypatch, out_dir)
    tp = tmp_path / "transcript.jsonl"
    _simple_recoverable_transcript(tp)
    payload = json.dumps({"session_id": "sess-stamp-1", "transcript_path": str(tp), "trigger": "auto"})
    monkeypatch.setattr(sys, "stdin", io.StringIO(payload))

    mod.main()

    digest_path = (out_dir / "LATEST.txt").read_text().strip()
    basename = os.path.basename(digest_path)
    assert re.match(r'^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}_', basename), \
        "filename stamp must carry second resolution: %s" % basename


def test_writer_early_exit_removes_stale_per_session_pointer_but_leaves_global(monkeypatch, tmp_path):
    out_dir = tmp_path / "_recovery"
    os.makedirs(out_dir)
    sid = "sess-stale-1"
    stale_pointer = out_dir / ("LATEST-%s.txt" % sid)
    stale_pointer.write_text("/some/old/digest/from/a/previous/compaction.md\n")
    global_pointer = out_dir / "LATEST.txt"
    global_pointer.write_text("/some/other/sessions/digest.md\n")

    mod = _load_pr_scoped(monkeypatch, out_dir)
    tp = tmp_path / "empty_transcript.jsonl"
    tp.write_text("")  # no prompts, edits, or bash-write paths at all
    payload = json.dumps({"session_id": sid, "transcript_path": str(tp), "trigger": "auto"})
    monkeypatch.setattr(sys, "stdin", io.StringIO(payload))

    mod.main()

    assert not stale_pointer.exists(), \
        "a no-op compaction must delete this session's own stale pointer"
    assert global_pointer.exists(), "the global pointer must be left alone on a no-op compaction"
    assert global_pointer.read_text() == "/some/other/sessions/digest.md\n"


# ---------------------------------------------------------------------------
# Fix 1 (I2): per-session pointer, reader side.
# ---------------------------------------------------------------------------

def test_reader_prefers_per_session_pointer_and_omits_the_warning(monkeypatch, tmp_path, capsys):
    out_dir = tmp_path / "_recovery"
    os.makedirs(out_dir)
    sid = "sess-reader-1"
    own_digest = tmp_path / "own_digest.md"
    own_digest.write_text("own digest content")
    (out_dir / ("LATEST-%s.txt" % sid)).write_text(str(own_digest) + "\n")
    other_digest = tmp_path / "other_digest.md"
    other_digest.write_text("some other session's content")
    (out_dir / "LATEST.txt").write_text(str(other_digest) + "\n")

    mod = _load_notify_scoped(monkeypatch, out_dir)
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps({"session_id": sid})))

    mod.main()

    out = capsys.readouterr().out
    data = json.loads(out)
    msg = data["hookSpecificOutput"]["additionalContext"]
    assert str(own_digest) in msg
    assert str(other_digest) not in msg
    assert "Confirm the Session line" not in msg


def test_reader_falls_back_to_global_pointer_with_warning_when_no_per_session_pointer(monkeypatch, tmp_path, capsys):
    out_dir = tmp_path / "_recovery"
    os.makedirs(out_dir)
    digest_path = tmp_path / "digest.md"
    digest_path.write_text("fallback digest content")
    (out_dir / "LATEST.txt").write_text(str(digest_path) + "\n")

    mod = _load_notify_scoped(monkeypatch, out_dir)
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps({"session_id": "sess-with-no-pointer"})))

    mod.main()

    out = capsys.readouterr().out
    data = json.loads(out)
    msg = data["hookSpecificOutput"]["additionalContext"]
    assert str(digest_path) in msg
    assert "Confirm the Session line" in msg


def test_reader_falls_back_when_stdin_is_unparseable(monkeypatch, tmp_path, capsys):
    out_dir = tmp_path / "_recovery"
    os.makedirs(out_dir)
    digest_path = tmp_path / "digest.md"
    digest_path.write_text("fallback digest content")
    (out_dir / "LATEST.txt").write_text(str(digest_path) + "\n")

    mod = _load_notify_scoped(monkeypatch, out_dir)
    monkeypatch.setattr(sys, "stdin", io.StringIO("not json at all"))

    mod.main()  # must not raise

    out = capsys.readouterr().out
    data = json.loads(out)
    msg = data["hookSpecificOutput"]["additionalContext"]
    assert str(digest_path) in msg
    assert "Confirm the Session line" in msg


def test_reader_prints_nothing_when_no_pointer_exists_at_all(monkeypatch, tmp_path, capsys):
    out_dir = tmp_path / "_recovery"
    os.makedirs(out_dir)
    mod = _load_notify_scoped(monkeypatch, out_dir)
    monkeypatch.setattr(sys, "stdin", io.StringIO(json.dumps({"session_id": "sess-nothing"})))

    mod.main()

    out = capsys.readouterr().out
    assert out == ""


# ---------------------------------------------------------------------------
# Assistant-prose `## ` lines nesting as real headings
# inside the blockquoted preceding-assistant excerpt.
#
# All tests here parse the RENDERED markdown with markdown-it-py and assert
# on the parsed heading tree (or a slice derived from parsed heading
# tokens). None of them assert on a regex over `^## ` at column zero.
#
# Correction (Reviewer finding on the third remediation pass, 2026-09-18):
# an earlier version of this comment claimed a `^## ` regex "reads
# identically for the fixed and unfixed code ... so it would prove nothing
# about this defect." That is wrong, and it is the stated reason no test
# ever covered that reader. Measured on the real production digest's seven
# excerpts, re-rendered both ways: pre-fix, 5 headings at blockquote depth 1
# and 6 `^## ` hits, all legitimate; post-fix, 0 headings at depth 1 but 11
# `^## ` hits, 5 of them injected (fenced_block() renders the excerpt
# unindented, so a line that used to carry a `> ` prefix -- which a
# column-zero grep never matched -- can now sit at column 0 inside the
# fence). Across a 401-excerpt corpus, 84/401 (20.9%) gained a spurious
# column-0 `^## ` line post-fix. The honest statement is: this fix protects
# the token-tree reader (an agent parsing the digest as real Markdown, the
# actual close-session Phase A read path), it measurably WORSENS the `^## `
# grep reader (which was already unusable pre-fix: the one real digest
# already carried 9 spurious `^## ` hits from pre-existing fenced_block()
# calls on prompt text and subagent returns, so this widens an existing
# break rather than creating one), and it leaves the whole-file LLM reader
# roughly unchanged. None of that changes what these tests assert -- they
# still parse rendered Markdown, not grep it -- it only corrects why a
# grep-based test was never written: it would prove nothing about the
# token-tree reader this fix actually protects, not that grep is unaffected.
# ---------------------------------------------------------------------------

def _default_render_caps(pr):
    return {
        "prompt_chars": pr.MAX_PROMPT_CHARS, "final_chars": pr.MAX_FINAL_ASSISTANT_CHARS,
        "preceding_chars": pr.MAX_PRECEDING_CHARS, "subagent_lines": pr.MAX_SUBAGENT_LINES,
        "subagents_cap": pr.MAX_SUBAGENTS_KEPT, "bash_paths_cap": pr.MAX_BASH_DERIVED_PATHS,
        "bash_failures_cap": pr.MAX_BASH_FAILURES,
    }


# The full structural heading ladder build_body() emits for the h/caps shape
# used throughout this file (no edits, no bash paths, no agents, no bash
# failures, exactly one prompt/excerpt injected under "### 1."). Reused so
# every heading-related test below asserts full ladder equality (Finding 3):
# a blind `[tag for ... if depth >= 1] == []` oracle is blind BY CONSTRUCTION
# to a depth-0 injection (the CR-escape bug), since a depth-0 forgery never
# has depth >= 1.
_EXPECTED_LADDER_ONE_PROMPT = [
    "h2",  # Use this for close-session Phase A
    "h2",  # Human prompts, in order
    "h3",  # 1.
    "h2",  # Files written or edited
    "h3",  # Explicit edits
    "h3",  # Additional files touched via Bash
    "h2",  # Subagent dispatches and returns
    "h2",  # Failed Bash calls
    "h2",  # Last assistant message before compaction (heading always emitted)
]


def _assert_no_nested_heading_and_ladder_intact(body):
    """Shared full-structural-ladder assertion (Finding 3): asserts BOTH that
    nothing nests at blockquote depth >= 1 AND that the depth-0 heading
    sequence is exactly what build_body() intends -- not shifted, duplicated,
    or, critically, ADDED TO by a depth-0 forgery a depth>=1-only check would
    never see."""
    tags_by_depth = _heading_tokens_with_blockquote_depth(body)
    nested = [tag for tag, depth in tags_by_depth if depth >= 1]
    assert nested == [], "no heading may parse at blockquote depth >= 1; found: %r" % nested
    structural_tags = [tag for tag, depth in tags_by_depth if depth == 0]
    assert structural_tags == _EXPECTED_LADDER_ONE_PROMPT, (
        "the digest's real structural heading ladder must be untouched; got: %r"
        % structural_tags
    )


def test_preceding_assistant_heading_line_is_fenced_not_nested_as_a_real_heading(pr):
    """An assistant excerpt containing a `## ` line must not produce a heading
    token at blockquote depth >= 1 anywhere in the rendered digest, and the
    digest's own structural heading sequence must be exactly what
    build_body() intends -- not shifted, duplicated, or swallowed by the
    injected line."""
    h = {
        "prompts": [{
            "text": "first prompt",
            "preceding_assistant": (
                "All four tasks are resolved.\n\n"
                "## What landed\n\n"
                "**1. some finding.**\n"
            ),
        }],
        "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0, "last_assistant_text": "",
    }
    body, _ = pr.build_body(h, _default_render_caps(pr))
    _assert_no_nested_heading_and_ladder_intact(body)


def test_human_prompts_span_includes_all_prompts_when_early_excerpt_has_heading_shaped_line(pr):
    """Acceptance test: the actual user-visible property. Build a digest with
    5 prompts where an EARLY excerpt (prompt 2 of 5) carries a `## ` line,
    then slice the 'Human prompts, in order' section the way a flat,
    depth-blind reader does -- walk heading tokens in document order and cut
    at the next one, exactly the failure mode measured in production, where
    an h2-tagged token from inside a blockquote closed the span early and
    silently dropped prompts 4 through 8 of 8. Every prompt's unique marker
    must survive inside the sliced span."""
    prompts = []
    for i in range(1, 6):
        pre = "ordinary prior assistant reply, nothing heading-shaped here"
        if i == 2:
            pre = (
                "All four tasks are resolved.\n\n"
                "## What landed\n\n"
                "**1. some finding that reads like a section.**\n"
            )
        prompts.append({
            "text": "prompt body unique-marker-%d" % i,
            "preceding_assistant": pre,
        })
    h = {
        "prompts": prompts, "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0, "last_assistant_text": "",
    }
    body, _ = pr.build_body(h, _default_render_caps(pr))

    tokens = MarkdownIt().parse(body)
    # Finding 3: close the span on ANY heading at or above the section's own
    # level (h1 or h2), not just h2. An h1 injection (the `===` setext case,
    # or a nested ATX `# `) is a HIGHER-priority section boundary than the
    # section's own h2 to a flat reader and closes the span at least as
    # early; restricting this to "h2 only" would blind the test to exactly
    # that worse injection.
    heading_lines = [
        t.map[0] for t in tokens
        if t.type == "heading_open" and t.tag in ("h1", "h2")
    ]
    lines = body.splitlines()
    start_line = next(
        i for i, l in enumerate(lines) if l == "## Human prompts, in order"
    )
    # The next h1-or-h2 token strictly after the section's own heading,
    # regardless of the blockquote depth it actually parses at -- this is
    # the flat, depth-blind slice a level-based reader performs.
    end_line = next(hl for hl in heading_lines if hl > start_line)
    span = "\n".join(lines[start_line:end_line])

    for i in range(1, 6):
        assert ("unique-marker-%d" % i) in span, (
            "prompt %d fell outside the flat-reader span; span was:\n%s" % (i, span)
        )


def test_preceding_assistant_excerpt_without_heading_stays_a_blockquote(pr):
    """Regression guard on the conditional half of the fix: an excerpt with
    no heading-shaped line must still render as a plain blockquote (`> `),
    not get fenced unconditionally."""
    h = {
        "prompts": [{
            "text": "first prompt",
            "preceding_assistant": "just an ordinary reply with no headings at all, plain prose.",
        }],
        "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0, "last_assistant_text": "",
    }
    body, _ = pr.build_body(h, _default_render_caps(pr))

    assert "> just an ordinary reply with no headings at all, plain prose." in body
    # Confirm it did NOT get fenced: no fence line should wrap this excerpt.
    lines = body.splitlines()
    idx = next(i for i, l in enumerate(lines) if l.startswith("> just an ordinary reply"))
    assert not lines[idx - 1].startswith("`"), "a no-heading excerpt must not be fenced"


# ---------------------------------------------------------------------------
# setext follow-up (same day, a residual of the first pass): a setext heading
# (a paragraph line followed by a line of only `=` or only `-`) leaks into
# the digest's heading tree exactly like an ATX `## ` line did, and the
# `===` case is worse: it injects an h1, the digest's own title level. All
# assertions here parse the RENDERED markdown with markdown-it-py, for the
# same reason given above: these tests exist to prove the token-tree reader
# is protected, and a column-zero grep is a different reader with a
# different, and worse, outcome documented above -- not something a test
# here needs to certify as unaffected.
# ---------------------------------------------------------------------------

def test_preceding_assistant_setext_h2_underline_is_fenced_not_nested_as_a_real_heading(pr):
    """A `---` setext underline in an assistant excerpt must not produce any
    heading token at blockquote depth >= 1, and (Finding 3) must not add to
    the depth-0 structural ladder either -- a blind depth>=1-only check is
    blind by construction to a depth-0 forgery."""
    h = {
        "prompts": [{
            "text": "first prompt",
            "preceding_assistant": "What landed\n---\n\nsome prose\n",
        }],
        "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0, "last_assistant_text": "",
    }
    body, _ = pr.build_body(h, _default_render_caps(pr))
    _assert_no_nested_heading_and_ladder_intact(body)


def test_preceding_assistant_setext_h1_underline_is_fenced_and_never_emits_h1(pr):
    """A `===` setext underline is the worse case: unfixed, it injects an h1
    -- the digest's own title level -- nested inside a blockquote. Assert
    that nothing nests at blockquote depth >= 1, that the depth-0 ladder is
    untouched (Finding 3), and that no h1 token appears anywhere below the
    digest's own title heading."""
    h = {
        "prompts": [{
            "text": "first prompt",
            "preceding_assistant": "What landed\n===\n\nsome prose\n",
        }],
        "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0, "last_assistant_text": "",
    }
    body, _ = pr.build_body(h, _default_render_caps(pr))
    _assert_no_nested_heading_and_ladder_intact(body)

    # Full document as it is actually written: a real h1 title, then the
    # body. No h1 other than that title may appear anywhere in the document.
    full_doc = "# Pre-compaction recovery digest\n\n" + body
    all_headings = [
        (t.tag, t.map[0]) for t in MarkdownIt().parse(full_doc) if t.type == "heading_open"
    ]
    h1s = [line for tag, line in all_headings if tag == "h1"]
    assert h1s == [0], (
        "exactly one h1 (the digest's own title, at line 0) may exist; found h1s at lines: %r"
        % h1s
    )


def test_human_prompts_span_includes_all_prompts_when_early_excerpt_has_setext_line(pr):
    """Acceptance test, setext variant of the span test above: a `---`
    setext underline in an EARLY excerpt (prompt 2 of 5) must not truncate
    the 'Human prompts, in order' span for a flat, depth-blind reader."""
    prompts = []
    for i in range(1, 6):
        pre = "ordinary prior assistant reply, nothing heading-shaped here"
        if i == 2:
            pre = "What landed\n---\n\nsome prose that reads like a section.\n"
        prompts.append({
            "text": "prompt body unique-marker-%d" % i,
            "preceding_assistant": pre,
        })
    h = {
        "prompts": prompts, "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0, "last_assistant_text": "",
    }
    body, _ = pr.build_body(h, _default_render_caps(pr))

    tokens = MarkdownIt().parse(body)
    # Finding 3: h1-or-h2, same reasoning as the ATX span test above.
    heading_lines = [
        t.map[0] for t in tokens
        if t.type == "heading_open" and t.tag in ("h1", "h2")
    ]
    lines = body.splitlines()
    start_line = next(
        i for i, l in enumerate(lines) if l == "## Human prompts, in order"
    )
    end_line = next(hl for hl in heading_lines if hl > start_line)
    span = "\n".join(lines[start_line:end_line])

    for i in range(1, 6):
        assert ("unique-marker-%d" % i) in span, (
            "prompt %d fell outside the flat-reader span; span was:\n%s" % (i, span)
        )


def test_preceding_assistant_excerpt_with_dash_but_no_heading_stays_a_blockquote(pr):
    """The setext extension must not have made fencing the default: ordinary
    prose that merely CONTAINS a dash -- a hyphenated word, or a `- ` bullet
    list item -- is not heading-shaped (no line of ONLY `-`/`=` chars) and
    must still render as a plain blockquote. Third-pass remediation
    (Finding 1) extends this to `* ` and `1. ` bullet markers too, since the
    container-stripping fix now strips those markers before testing the
    remainder, and an ordinary `* bullet` or `1. bullet` line must not become
    a false positive just because its marker gets stripped."""
    h = {
        "prompts": [{
            "text": "first prompt",
            "preceding_assistant": (
                "This is a well-known trade-off worth noting.\n"
                "- first bullet point\n"
                "- second bullet point\n"
                "* a star bullet, not heading-shaped after its marker strips\n"
                "1. a numbered bullet, same thing\n"
            ),
        }],
        "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0, "last_assistant_text": "",
    }
    body, _ = pr.build_body(h, _default_render_caps(pr))

    assert "> This is a well-known trade-off worth noting." in body
    assert "> * a star bullet, not heading-shaped after its marker strips" in body
    assert "> 1. a numbered bullet, same thing" in body
    lines = body.splitlines()
    idx = next(i for i, l in enumerate(lines) if l.startswith("> This is a well-known"))
    assert not lines[idx - 1].startswith("`"), "a no-heading excerpt must not be fenced"


# ---------------------------------------------------------------------------
# Third remediation pass (2026-09-18), Finding 1: the heading predicate used
# to test only "0-3 leading SPACES then heading shape", which misses a
# heading hidden behind a tab, a blockquote marker, or a list marker.
# _strip_container_markers replaces that with "strip the container-marker
# stack, then test what remains" -- these tests are the family matrix
# Reviewer measured against the first two passes, all parsed the same way as the
# tests above: real Markdown, through build_body(), tracked for blockquote
# depth with markdown-it-py.
# ---------------------------------------------------------------------------

def test_preceding_assistant_tab_indented_heading_is_fenced_not_nested(pr):
    """Family A1: a tab-indented `## ` line. A tab is 4 columns in a bare
    document (so the old `[ ]{0,3}` spaces-only test correctly ignored it
    there), but inside this excerpt's own blockquote the `> ` marker already
    consumes 2 of those columns, leaving only 2 columns of content indent --
    which parses as a heading."""
    h = {
        "prompts": [{
            "text": "first prompt",
            "preceding_assistant": "intro\n\t## What landed\n",
        }],
        "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0, "last_assistant_text": "",
    }
    body, _ = pr.build_body(h, _default_render_caps(pr))
    _assert_no_nested_heading_and_ladder_intact(body)


def test_preceding_assistant_tab_indented_setext_underline_is_fenced(pr):
    """Family A2: a tab-indented `---` setext underline."""
    h = {
        "prompts": [{
            "text": "first prompt",
            "preceding_assistant": "What landed\n\t---\n",
        }],
        "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0, "last_assistant_text": "",
    }
    body, _ = pr.build_body(h, _default_render_caps(pr))
    _assert_no_nested_heading_and_ladder_intact(body)


def test_preceding_assistant_space_then_tab_indented_heading_is_fenced(pr):
    """Family A3: a space followed by a tab before `## `."""
    h = {
        "prompts": [{
            "text": "first prompt",
            "preceding_assistant": "intro\n \t## What landed\n",
        }],
        "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0, "last_assistant_text": "",
    }
    body, _ = pr.build_body(h, _default_render_caps(pr))
    _assert_no_nested_heading_and_ladder_intact(body)


def test_preceding_assistant_blockquoted_atx_h2_is_fenced_not_double_nested(pr):
    """Family B1: the assistant excerpt itself quotes something with `> `,
    e.g. `As you said: > ## What landed`. Once this excerpt is itself
    embedded in the digest's own blockquote, that inner `>` nests the
    heading at blockquote depth 2, not 1 -- still must not be a real,
    nested heading anywhere."""
    h = {
        "prompts": [{
            "text": "first prompt",
            "preceding_assistant": "As you said:\n> ## What landed\n",
        }],
        "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0, "last_assistant_text": "",
    }
    body, _ = pr.build_body(h, _default_render_caps(pr))
    _assert_no_nested_heading_and_ladder_intact(body)


def test_preceding_assistant_blockquoted_atx_h1_is_fenced_and_never_emits_h1(pr):
    """Family B2, the highest-weighted family per the brief: agents in this
    system quote markdown with `> ` constantly, and an h1 inside that quote
    injects the digest's own title level. Assert the full ladder AND that no
    stray h1 appears anywhere below the digest's real title."""
    h = {
        "prompts": [{
            "text": "first prompt",
            "preceding_assistant": "As you said:\n> # Title\n",
        }],
        "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0, "last_assistant_text": "",
    }
    body, _ = pr.build_body(h, _default_render_caps(pr))
    _assert_no_nested_heading_and_ladder_intact(body)

    full_doc = "# Pre-compaction recovery digest\n\n" + body
    all_headings = [
        (t.tag, t.map[0]) for t in MarkdownIt().parse(full_doc) if t.type == "heading_open"
    ]
    h1s = [line for tag, line in all_headings if tag == "h1"]
    assert h1s == [0], (
        "exactly one h1 (the digest's own title, at line 0) may exist; found h1s at lines: %r"
        % h1s
    )


def test_preceding_assistant_blockquoted_setext_is_fenced_not_double_nested(pr):
    """Family B3: a quoted `---` setext underline, `> What landed` / `> ---`."""
    h = {
        "prompts": [{
            "text": "first prompt",
            "preceding_assistant": "As you said:\n> What landed\n> ---\n",
        }],
        "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0, "last_assistant_text": "",
    }
    body, _ = pr.build_body(h, _default_render_caps(pr))
    _assert_no_nested_heading_and_ladder_intact(body)


@pytest.mark.parametrize("marker", ["-", "*", "1."])
def test_preceding_assistant_list_marker_heading_is_fenced_not_nested(pr, marker):
    """Families C1/C2/C3: a heading-shaped line directly after a list
    marker (`- `, `* `, or `1. `)."""
    h = {
        "prompts": [{
            "text": "first prompt",
            "preceding_assistant": "intro\n%s ## What landed\n" % marker,
        }],
        "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0, "last_assistant_text": "",
    }
    body, _ = pr.build_body(h, _default_render_caps(pr))
    _assert_no_nested_heading_and_ladder_intact(body)


# ---------------------------------------------------------------------------
# Third remediation pass (2026-09-18), Finding 2: a lone '\r' (not part of
# '\r\n') is normalized by markdown-it to a line break the same as '\n', but
# the old blockquote-prefixing code (`"> " + pre.replace("\n", "\n> ")`) only
# re-inserts the prefix after '\n', so a line following a lone '\r' escaped
# the blockquote entirely -- forging a heading at blockquote DEPTH 0. This is
# exactly why every heading test in this file now asserts the FULL
# structural ladder rather than only "nothing at depth >= 1": a depth>=1-only
# oracle is blind to this by construction.
# ---------------------------------------------------------------------------

def test_lone_cr_in_excerpt_does_not_escape_the_blockquote_and_forge_a_depth_zero_heading(pr):
    """A lone '\\r' (NOT '\\r\\n') precedes a heading-shaped line. This is a
    regression/documentation test, not the mutation-discriminating one for
    normalize_line_endings() specifically: Python's str.splitlines() (used by
    the rewritten _looks_like_heading, Finding 1) already treats a lone '\\r'
    as a line break, unlike the OLD re.MULTILINE-based predicate this defect
    was originally measured against (its '^' only matches after '\\n', never
    after '\\r' -- see the module comment). So _looks_like_heading already
    detects '## What landed' here and routes it to fenced_block() even with
    normalize_line_endings() reverted; confirmed by mutation (reverting
    normalization alone leaves this test green). What this test asserts is
    still real and worth guarding: the combination of a lone CR and a
    heading-shaped line must never produce a nested OR depth-0 forged
    heading, by whichever code path prevents it. The test that actually
    reds under a normalize_line_endings() mutation is the one below,
    without a heading."""
    h = {
        "prompts": [{
            "text": "first prompt",
            "preceding_assistant": "line one\r## What landed\r\nmore text",
        }],
        "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0, "last_assistant_text": "",
    }
    body, _ = pr.build_body(h, _default_render_caps(pr))
    _assert_no_nested_heading_and_ladder_intact(body)


def test_lone_cr_alone_with_no_heading_content_still_renders_as_a_blockquote(pr):
    """This IS the mutation-discriminating test for normalize_line_endings():
    since there is no heading-shaped line anywhere, _looks_like_heading
    returns False regardless of '\\r' handling, so the blockquote-prefixing
    path (`"> " + pre.replace("\\n", "\\n> ")`) is the only thing standing
    between this excerpt and escaping containment. Without
    normalize_line_endings(), that replace() only re-inserts the prefix
    after '\\n', never after a lone '\\r', so 'line two' renders outside the
    blockquote entirely -- proven by mutation (reverting normalization reds
    this test; the heading-adjacent test above does not red, because its
    heading gets fenced away by a different code path first)."""
    h = {
        "prompts": [{
            "text": "first prompt",
            "preceding_assistant": "line one\rline two, ordinary prose, no headings here",
        }],
        "edits": [], "bash_write_paths": [], "bash_failures": [],
        "agents": [], "bash_calls": 0, "last_assistant_text": "",
    }
    body, _ = pr.build_body(h, _default_render_caps(pr))
    assert "> line one" in body
    assert "> line two, ordinary prose, no headings here" in body
    lines = body.splitlines()
    idx = next(i for i, l in enumerate(lines) if l.startswith("> line one"))
    assert not lines[idx - 1].startswith("`"), "a no-heading excerpt must not be fenced"
