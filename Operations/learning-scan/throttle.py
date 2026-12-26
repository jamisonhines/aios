"""Decide whether one learning nudge may fire. Pure: the caller supplies the clock and
counts. The fix for the 3x/day check-in that trained ignore-behavior."""


def in_quiet_hours(hour, quiet_start, quiet_end):
    """True if hour is inside the quiet window. The window wraps midnight when
    quiet_start > quiet_end (e.g. 22..8 means 22:00 through 07:59)."""
    if quiet_start == quiet_end:
        return False
    if quiet_start < quiet_end:
        return quiet_start <= hour < quiet_end
    return hour >= quiet_start or hour < quiet_end


def allow_ping(now_hour, pings_today, importance, *, max_per_day, quiet_start,
               quiet_end, importance_threshold):
    """Return (allowed, reason). Gates, in order: importance threshold, quiet hours,
    daily cap. The first gate that fails wins and names itself in the reason."""
    if importance < importance_threshold:
        return False, f"importance {importance} below threshold {importance_threshold}"
    if in_quiet_hours(now_hour, quiet_start, quiet_end):
        return False, f"quiet hours ({quiet_start}:00 to {quiet_end}:00)"
    if pings_today >= max_per_day:
        return False, f"daily cap reached ({pings_today} of {max_per_day})"
    return True, "ok"
