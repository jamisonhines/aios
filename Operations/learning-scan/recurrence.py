"""Recurrence detection and status transitions over friction entries."""

RULE_OF_THREE = 3
ACTIVE_STATUSES = ("applied", "graduated")


def find_by_sig(entries, sig):
    for e in entries:
        if e.sig == sig:
            return e
    return None


def record_friction(entries, new_entry):
    """Add or fold a new friction observation. Returns (entries, action).

    action: 'created' (new sig), 'incremented' (repeat of an open sig),
    or 'reopened' (repeat of a sig already marked applied/graduated).
    """
    existing = find_by_sig(entries, new_entry.sig)
    if existing is None:
        entries.append(new_entry)
        return entries, "created"
    existing.occurrences += 1
    if existing.status in ACTIVE_STATUSES:
        prior = existing.status
        existing.status = "reopened"
        existing.proven = "pending"
        existing.notes.append(
            f"recurred after {prior}; reopened (occurrence {existing.occurrences})"
        )
        return entries, "reopened"
    existing.notes.append(f"recurred (occurrence {existing.occurrences})")
    return entries, "incremented"


def promote_ready(entry):
    """A lesson is ready to graduate when it has recurred enough or is flagged big-obvious,
    and has not already been graduated/rejected."""
    if entry.status in ("graduated", "rejected"):
        return False
    if entry.flag == "big-obvious":
        return True
    return entry.occurrences >= RULE_OF_THREE
