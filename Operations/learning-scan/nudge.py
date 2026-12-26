"""Build the proactive Telegram nudge (text, buttons, importance, payload) from scan
results, and persist a per-ping payload the bridge reads when a button is tapped."""
import json
from pathlib import Path

MAX_STORE = 20  # keep only the most recent N pending nudges


def item_importance(reopened, promote, rnd):
    """Loudest present signal sets importance: reopened or big-obvious = 3,
    rule-of-three promote = 2, R&D-only = 1, nothing = 0."""
    if reopened:
        return 3
    if any(getattr(e, "flag", "none") == "big-obvious" for e in promote):
        return 3
    if promote:
        return 2
    if rnd:
        return 1
    return 0


def _apply_adapt(reopened, promote, rnd, adapt):
    """Drop suppressed non-reopened types and choose headline order.
    adapt=None preserves Phase 2 behavior. Returns (reopened, promote, rnd, order)."""
    if not adapt:
        return reopened, promote, rnd, ["reopened", "promote", "rnd"]
    suppressed = adapt.get("suppressed") or set()
    promote = [] if "promote" in suppressed else promote
    rnd = [] if "rnd" in suppressed else rnd
    # reopened is never suppressed, regardless of the adapt payload.
    order = adapt.get("rank") or ["reopened", "promote", "rnd"]
    return reopened, promote, rnd, order


def _top(reopened, promote, rnd, order):
    """Pick the headline item and its one-line description, following `order`."""
    pools = {"reopened": reopened, "promote": promote, "rnd": rnd}
    for kind in order:
        items = pools.get(kind) or []
        if not items:
            continue
        if kind == "reopened":
            e = items[0]
            return e, "reopened", (f"`{e.sig}` recurred after a fix (occ {e.occurrences}). "
                                   "Reopen and re-route?")
        if kind == "promote":
            e = items[0]
            return e, "promote", (f"`{e.sig}` is promote-ready (occ {e.occurrences}). "
                                  "Graduate to a permanent rule?")
        if kind == "rnd":
            item = items[0]
            return None, "rnd", f"R&D item ready: {item.get('label', '')}"
    return None, "none", ""


def build_nudge(ping_id, reopened, promote, rnd, adapt=None):
    """Return {text, buttons, importance, payload}. buttons is a list of
    (label, callback_data); callback_data is 'ln:<ping_id>:<verb>'.
    When `adapt` is provided, suppressed types are dropped before importance, headline,
    and count are computed, and the headline follows the adapted rank order."""
    reopened, promote, rnd, order = _apply_adapt(reopened, promote, rnd, adapt)
    total = len(reopened) + len(promote) + len(rnd)
    top_entry, top_kind, top_desc = _top(reopened, promote, rnd, order)
    importance = item_importance(reopened, promote, rnd)
    text = f"Learning scan: {total} item(s) ready.\nTop: {top_desc}"
    buttons = [
        ("Do it", f"ln:{ping_id}:do"),
        ("Skip", f"ln:{ping_id}:skip"),
        ("Later", f"ln:{ping_id}:later"),
        ("Show all", f"ln:{ping_id}:all"),
    ]
    payload = {
        "ping_id": ping_id,
        "importance": importance,
        "count": total,
        "top_kind": top_kind,
        "top_sig": getattr(top_entry, "sig", "") if top_entry else "",
        "top_desc": top_desc,
    }
    return {"text": text, "buttons": buttons, "importance": importance, "payload": payload}


def write_pending(store_path, ping_id, payload, ts):
    """Write the per-ping payload so the bridge can act on the tap. Keeps the newest
    MAX_STORE entries to bound the file."""
    p = Path(store_path)
    p.parent.mkdir(parents=True, exist_ok=True)
    data = {}
    if p.exists():
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            data = {}
    data[ping_id] = {"payload": payload, "ts": ts}
    if len(data) > MAX_STORE:
        keep = sorted(data, key=lambda k: data[k].get("ts", 0))[-MAX_STORE:]
        data = {k: data[k] for k in keep}
    p.write_text(json.dumps(data), encoding="utf-8")


def read_pending(store_path, ping_id):
    """Return the stored {payload, ts} for ping_id, or None."""
    p = Path(store_path)
    if not p.exists():
        return None
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return None
    return data.get(ping_id)
