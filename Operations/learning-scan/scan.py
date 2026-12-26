"""learning-scan orchestrator.

Phase 1 core: parse the ledger, flag promote-ready and reopened lessons plus ready R&D
items, compute metrics, write a dated Review Queue.

Phase 2 additions (flagged, off by default so manual/test runs never ping):
  --consolidate : run a guarded Dream-style LLM pass over the friction-log first.
  --notify      : if the queue is actionable and the throttle clears, push one Telegram
                  nudge with inline buttons and log the ping.

Run: python scan.py [--date YYYY-MM-DD] [--consolidate] [--notify]
"""
import argparse
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import lsconfig  # noqa: E402
from ledger import (parse_entries, merge_entries, latest_by_sig, coverage, anomalies,  # noqa: E402
                    swallowed_headings, malformed_sig_lines)
from recurrence import promote_ready  # noqa: E402
from metrics import recurrence_rate, recurrence_count, graduated_open_ratio  # noqa: E402
from rnd_queue import ready_items  # noqa: E402
from review_queue import build_report, write_report, is_actionable  # noqa: E402
from nudge import build_nudge, write_pending  # noqa: E402
from throttle import allow_ping  # noqa: E402
from engagement import append_ping_to_file, count_pings_today_in_file, sweep_responses_in_file  # noqa: E402
from adapt import build_adapt_context, resolve_response  # noqa: E402
from notify import send_message  # noqa: E402
from consolidate import run_consolidation  # noqa: E402


def count_active_lessons(lessons_path):
    if not lessons_path.exists():
        return 0
    in_section = False
    n = 0
    for line in lessons_path.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if stripped.startswith("## Lessons"):
            in_section = True
            continue
        if stripped.startswith("## "):
            in_section = False
            continue
        if in_section and stripped.startswith("- ") and "(none yet)" not in stripped:
            n += 1
    return n


def run(date_str):
    """Run the deterministic scan and write the Review Queue. Returns (actionable, results)."""
    live_text = lsconfig.FRICTION_LOG.read_text(encoding="utf-8") if lsconfig.FRICTION_LOG.exists() else ""
    archive_texts = [p.read_text(encoding="utf-8") for p in sorted(
        lsconfig.ARCHIVE_DIR.glob("friction-log-archive-*.md"))]
    live = parse_entries(live_text)
    archives = [parse_entries(text) for text in archive_texts]
    entries = merge_entries(live, archives)
    unparsed = [line for text in [live_text, *archive_texts] for line in coverage(text)]
    issues = anomalies(entries)
    swallowed = sum(swallowed_headings(text) for text in [live_text, *archive_texts])
    malformed_sig = sum(malformed_sig_lines(text) for text in [live_text, *archive_texts])
    print(f"parsed {len(entries)} entries (live {len(live)}, archive {sum(map(len, archives))}, "
          f"deduped {sum(map(len, archives)) + len(live) - len(entries)}, "
          f"nosig {sum(e.sig.startswith('nosig-') for e in entries)}, unparsed-headers {len(unparsed)}, "
          f"status-anomalies {len(issues['status'])}, non-kebab-sigs {len(issues['sig'])}, "
          f"id-collisions {issues['id_collisions']}, swallowed-headings {swallowed}, "
          f"malformed-sig-lines {malformed_sig})")
    for line in unparsed:
        print(f"unparsed header: {line}")
    for kind in ('status', 'sig'):
        for entry in issues[kind]:
            print(f"{kind} anomaly: {entry.id} sig={entry.sig} status={entry.status}")
    latest = latest_by_sig(entries)
    promote = [e for e in latest if e.status != "reopened" and promote_ready(e)]
    reopened = [e for e in latest if e.status == "reopened"]
    rnd = ready_items(lsconfig.RND_DIR)
    metrics = {
        "recurrence_rate": recurrence_rate(entries),
        "recurrence_numerator": recurrence_count(entries),
        "recurrence_denominator": len({e.sig for e in entries}),
        "graduated_open_ratio": graduated_open_ratio(entries),
        "lessons_active": count_active_lessons(lsconfig.LESSONS),
    }
    eng_text = (
        lsconfig.ENGAGEMENT_LOG.read_text(encoding="utf-8")
        if lsconfig.ENGAGEMENT_LOG.exists() else ""
    )
    adapt = build_adapt_context(
        eng_text, date_str,
        threshold=lsconfig.IGNORE_STREAK_THRESHOLD,
        reprobe_days=lsconfig.REPROBE_DAYS,
    )
    report = build_report(promote, reopened, rnd, metrics, date_str, adapt=adapt,
                          generated=datetime.now().astimezone().isoformat(timespec="seconds"))
    path = write_report(report, lsconfig.SCANS_DIR, date_str)
    actionable = is_actionable(promote, reopened, rnd)
    print(f"learning-scan wrote {path}")
    print(f"actionable={actionable} promote={len(promote)} reopened={len(reopened)} rnd={len(rnd)}")
    return actionable, {"promote": promote, "reopened": reopened, "rnd": rnd,
                        "metrics": metrics, "adapt": adapt}


def maybe_notify(results, *, ping_id, timestamp, ts, now_hour, today_str, env,
                 engagement_path, nudge_store, send=None):
    """Throttle and push one nudge if warranted. Returns (sent, reason). The clock, counts,
    paths, env, and sender are all injected so this is fully testable offline."""
    nud = build_nudge(ping_id, results["reopened"], results["promote"], results["rnd"], adapt=results.get("adapt"))
    pings_today = count_pings_today_in_file(engagement_path, today_str)
    allowed, reason = allow_ping(
        now_hour, pings_today, nud["importance"],
        max_per_day=lsconfig.MAX_PINGS_PER_DAY,
        quiet_start=lsconfig.QUIET_START_HOUR,
        quiet_end=lsconfig.QUIET_END_HOUR,
        importance_threshold=lsconfig.IMPORTANCE_THRESHOLD,
    )
    if not allowed:
        return False, reason
    token = env.get("BOT_TOKEN", "")
    chat_id = env.get("USER_ID", "")
    if not token or not chat_id:
        return False, "BOT_TOKEN or USER_ID missing"
    sender = send or send_message
    sender(token, chat_id, nud["text"], nud["buttons"])
    write_pending(nudge_store, ping_id, nud["payload"], ts=ts)
    append_ping_to_file(engagement_path, ping_id, timestamp,
                        nud["payload"]["top_kind"], nud["importance"])
    return True, "sent"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--date", default=datetime.now().date().isoformat())
    ap.add_argument("--consolidate", action="store_true",
                    help="run the guarded Dream-style LLM pass over the friction-log first")
    ap.add_argument("--notify", action="store_true",
                    help="push one Telegram nudge if actionable and the throttle clears")
    args = ap.parse_args()

    if args.consolidate:
        prompt = Path(__file__).resolve().parent / "consolidate-prompt.md"
        applied, msg = run_consolidation(
            lsconfig.FRICTION_LOG, prompt, lsconfig.CLAUDE_BIN,
            model=lsconfig.CONSOLIDATE_MODEL)
        print(f"consolidate: applied={applied} {msg}")

    # Persist derived 'ignored' before run() reads the log, so stats and disk agree.
    if lsconfig.ENGAGEMENT_LOG.exists():
        sweep_responses_in_file(
            lsconfig.ENGAGEMENT_LOG,
            lambda resp, d: resolve_response(resp, d, args.date),
        )

    actionable, results = run(args.date)

    if args.notify and actionable:
        env = lsconfig.load_env()
        now = datetime.now()
        ping_id = "P-" + now.strftime("%Y%m%d-%H%M%S")
        sent, reason = maybe_notify(
            results,
            ping_id=ping_id,
            timestamp=now.isoformat(timespec="seconds"),
            ts=now.timestamp(),
            now_hour=now.hour,
            today_str=args.date,
            env=env,
            engagement_path=lsconfig.ENGAGEMENT_LOG,
            nudge_store=lsconfig.NUDGE_STORE,
        )
        print(f"notify: sent={sent} {reason}")
    elif args.notify:
        print("notify: skipped (nothing actionable)")


if __name__ == "__main__":
    main()
