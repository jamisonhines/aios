"""Guarded Dream-style consolidation of the friction-log via headless Claude.

The friction-log is the SSOT, so a deterministic guard runs before any overwrite and the
original is backed up. The LLM runner is injectable for tests."""
import json
import subprocess
from pathlib import Path

from ledger import parse_entries

EM_DASH = chr(0x2014)  # U+2014; chr() keeps this source file glyph-free


def _strip_code_fence(text):
    """If the model wrapped its whole reply in a ``` fence, return the inner content.
    Otherwise return the text unchanged."""
    stripped = text.strip()
    if not stripped.startswith("```"):
        return text
    lines = stripped.splitlines()
    if lines and lines[0].startswith("```"):
        lines = lines[1:]
    if lines and lines[-1].strip() == "```":
        lines = lines[:-1]
    return "\n".join(lines)


def validate_consolidation(original_text, candidate_text):
    """Return (ok, reason). Reject the candidate if it: contains an em dash; parses to
    zero entries; makes an entry vanish along with its signature (merges that preserve the
    sig are allowed); or loses total occurrence count (merges must sum, never drop)."""
    if EM_DASH in candidate_text:
        return False, "candidate contains an em dash (U+2014)"
    orig = parse_entries(original_text)
    cand = parse_entries(candidate_text)
    if not cand:
        return False, "candidate parsed to zero entries"
    cand_ids = {e.id for e in cand}
    cand_sigs = {e.sig for e in cand}
    for e in orig:
        if e.id not in cand_ids and e.sig not in cand_sigs:
            return False, f"entry {e.id} (sig {e.sig}) vanished with its signature"
    if sum(e.occurrences for e in cand) < sum(e.occurrences for e in orig):
        return False, "candidate lost occurrence count (merges must sum, not drop)"
    return True, "ok"


def _default_runner(prompt, claude_bin, model, timeout):
    """Invoke headless Claude and return its text result, or None on any failure."""
    try:
        proc = subprocess.run(
            # Tools disabled ("--allowedTools" with an empty value): this is a pure
            # text-in/text-out transformation. Without it, the prompt induces multi-turn
            # tool use that blows past the timeout and returns nothing.
            [claude_bin, "-p", prompt, "--model", model,
             "--output-format", "json", "--allowedTools", ""],
            capture_output=True, text=True, timeout=timeout,
        )
    except (subprocess.TimeoutExpired, OSError):
        return None
    if proc.returncode != 0:
        return None
    try:
        obj = json.loads(proc.stdout)
    except json.JSONDecodeError:
        return proc.stdout
    if obj.get("is_error"):
        return None
    return obj.get("result", "")


def run_consolidation(friction_log_path, prompt_path, claude_bin, *, model="sonnet",
                      timeout=600, runner=None):
    """Rewrite the friction-log via the runner, applying only if the guard passes.
    Returns (applied, message). On apply, writes a .bak alongside the log first."""
    log_path = Path(friction_log_path)
    original = log_path.read_text(encoding="utf-8")
    prompt = Path(prompt_path).read_text(encoding="utf-8")
    full = (
        prompt
        + "\n\n---\nCURRENT friction-log.md:\n\n"
        + original
        + "\n\n---\nReturn ONLY the complete rewritten friction-log.md, nothing else."
    )
    runner = runner or (lambda p, b, m=model, t=timeout: _default_runner(p, b, m, t))
    candidate = runner(full, claude_bin)
    if not candidate:
        return False, "consolidation runner returned nothing"
    candidate = _strip_code_fence(candidate).strip() + "\n"
    ok, reason = validate_consolidation(original, candidate)
    if not ok:
        return False, f"guard rejected consolidation: {reason}"
    log_path.with_name(log_path.name + ".bak").write_text(original, encoding="utf-8")
    log_path.write_text(candidate, encoding="utf-8")
    return True, "consolidation applied (backup written alongside)"
