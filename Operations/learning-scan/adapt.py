"""Engagement adaptation for the nightly learning nudge (Phase 3). Pure stdlib.

Reads engagement rows and decides, per nudge type (reopened/promote/rnd), whether to
suppress a repeatedly-ignored type and how to order the headline. Cold-start-safe: works
from the first ping and sharpens with volume. reopened is never suppressed (severity floor)."""
from datetime import date

from engagement import parse_rows

NUDGE_TYPES = ("reopened", "promote", "rnd")
_RESOLVED = ("do", "skip", "later", "ignored")
_SEVERITY = {"reopened": 3, "promote": 2, "rnd": 1}


def resolve_response(response, row_date, today):
    """Canonical meaning of a logged row. Single source of truth for 'ignored':
    a past 'pending' (never tapped) becomes 'ignored'; today's 'pending' stays pending."""
    if response == "pending" and row_date < today:
        return "ignored"
    return response


def _days_between(later, earlier):
    """Whole days from earlier to later, both 'YYYY-MM-DD'."""
    return (date.fromisoformat(later) - date.fromisoformat(earlier)).days


def type_stats(rows, today):
    """Per-type {act_rate, ignore_streak, last_ping, total} from resolved rows.
    rows is the output of engagement.parse_rows."""
    stats = {}
    for t in NUDGE_TYPES:
        trows = [r for r in rows if r["type"] == t]
        canon = [
            resolve_response(r["response"], r["date"], today) for r in trows
        ]
        resolved_pairs = [(r, c) for r, c in zip(trows, canon) if c in _RESOLVED]
        total = len(resolved_pairs)
        acts = sum(1 for _, c in resolved_pairs if c == "do")
        act_rate = (acts / total) if total else 0.0
        streak = 0
        for _, c in reversed(resolved_pairs):
            if c == "ignored":
                streak += 1
            else:
                break
        all_dates = [r["date"] for r in trows]
        last_ping = max(all_dates) if all_dates else None
        stats[t] = {"act_rate": act_rate, "ignore_streak": streak,
                    "last_ping": last_ping, "total": total}
    return stats


def suppressed_types(stats, today, threshold, reprobe_days):
    """Non-reopened types to hide from the nudge: ignore_streak >= threshold, unless it
    has been >= reprobe_days since that type last pinged (re-probe escape valve)."""
    out = set()
    for t in NUDGE_TYPES:
        if t == "reopened":
            continue
        s = stats[t]
        if s["ignore_streak"] < threshold:
            continue
        last = s["last_ping"]
        if last is not None and _days_between(today, last) >= reprobe_days:
            continue  # re-probe: allow one through
        out.add(t)
    return out


def rank_types(stats, suppressed):
    """Headline order among non-suppressed types: reopened pinned first (severity floor),
    then act_rate descending, then severity as a stable tiebreak."""
    present = [t for t in NUDGE_TYPES if t not in suppressed]

    def key(t):
        pinned = 1 if t == "reopened" else 0
        return (pinned, stats[t]["act_rate"], _SEVERITY[t])

    return sorted(present, key=key, reverse=True)


def build_adapt_context(engagement_text, today, *, threshold, reprobe_days):
    """Top-level entry. Returns {stats, suppressed, rank}."""
    rows = parse_rows(engagement_text)
    stats = type_stats(rows, today)
    suppressed = suppressed_types(stats, today, threshold, reprobe_days)
    rank = rank_types(stats, suppressed)
    return {"stats": stats, "suppressed": suppressed, "rank": rank}
