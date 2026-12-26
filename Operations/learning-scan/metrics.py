"""Two non-vanity metrics over the ledger. Volume of lessons is deliberately NOT a metric."""
from collections import defaultdict
from ledger import latest_by_sig

OPEN_STATUSES = ("open", "applied", "reopened")


def recurrence_count(entries):
    """Count recurring signatures, excluding lifecycle decision records."""
    groups = defaultdict(list)
    for e in entries:
        groups[e.sig].append(e)
    return sum(sum(e.signal != 'graduation-decision' for e in group) > 1
               or max(e.occurrences for e in group) > 1 for group in groups.values())


def recurrence_rate(entries):
    """Fraction of signatures that have recurred (occurrences > 1). The truth-teller:
    high means we are documenting, not learning."""
    if not entries:
        return 0.0
    return recurrence_count(entries) / len({e.sig for e in entries})


def graduated_open_ratio(entries):
    """graduated count / still-open count. High means lessons are closing the loop.
    Returns float('inf') if nothing is open but something graduated."""
    latest = latest_by_sig(entries)
    graduated = sum(1 for e in latest if e.status == "graduated")
    open_ = sum(1 for e in latest if e.status in OPEN_STATUSES)
    if open_ == 0:
        return float("inf") if graduated else 0.0
    return graduated / open_


def lessons_cap_breached(active_count, cap=12):
    """LESSONS.md cap breach is itself a signal: we are not graduating fast enough."""
    return active_count > cap
