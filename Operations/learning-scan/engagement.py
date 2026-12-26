"""Read, append, and update the engagement-log markdown table. Pure string ops plus
thin file wrappers. One row per Telegram nudge: response starts 'pending', a tap fills it."""
from pathlib import Path

PENDING = "pending"


def _cells(line):
    """Return the table cells of a markdown row, or None if the line is not a row."""
    s = line.strip()
    if not s.startswith("|"):
        return None
    return [c.strip() for c in s.strip("|").split("|")]


def _is_data_row(cells):
    return (
        cells is not None
        and len(cells) >= 6
        and cells[0] not in ("ping-id", "")
        and not cells[0].startswith("---")
    )


def append_ping(text, ping_id, timestamp, type_, importance):
    """Append a new ping row with response=pending and blank latency."""
    row = f"| {ping_id} | {timestamp} | {type_} | {importance} | {PENDING} | |"
    body = text.rstrip("\n")
    return body + "\n" + row + "\n"


def record_response(text, ping_id, response, latency_sec):
    """Set response and latency on the row whose first cell equals ping_id."""
    out = []
    for line in text.splitlines():
        cells = _cells(line)
        if _is_data_row(cells) and cells[0] == ping_id:
            cells[4] = response
            cells[5] = str(latency_sec)
            out.append("| " + " | ".join(cells) + " |")
        else:
            out.append(line)
    tail = "\n" if text.endswith("\n") else ""
    return "\n".join(out) + tail


def pings_on_date(text, date_str):
    """Count data rows whose timestamp cell starts with date_str (YYYY-MM-DD)."""
    n = 0
    for line in text.splitlines():
        cells = _cells(line)
        if _is_data_row(cells) and cells[1].startswith(date_str):
            n += 1
    return n


def parse_rows(text):
    """Return engagement data rows as dicts:
    {ping_id, timestamp, date, type, importance, response}. Skips header,
    separator, and non-data rows. importance is int when numeric, else the raw string."""
    rows = []
    for line in text.splitlines():
        cells = _cells(line)
        if not _is_data_row(cells):
            continue
        ping_id, timestamp, type_, importance, response = cells[:5]
        try:
            imp = int(importance)
        except ValueError:
            imp = importance
        rows.append({
            "ping_id": ping_id,
            "timestamp": timestamp,
            "date": timestamp[:10],
            "type": type_,
            "importance": imp,
            "response": response,
        })
    return rows


def sweep_responses(text, resolver):
    """Apply resolver(response, date) -> new_response to every data row's response cell.
    Pure: returns rewritten text. Used for log hygiene (persisting derived 'ignored')."""
    out = []
    for line in text.splitlines():
        cells = _cells(line)
        if _is_data_row(cells):
            row_date = cells[1][:10]
            cells[4] = resolver(cells[4], row_date)
            out.append("|" + "".join((f" {c} |" if c else " |") for c in cells))
        else:
            out.append(line)
    tail = "\n" if text.endswith("\n") else ""
    return "\n".join(out) + tail


# --- thin file wrappers ---

def append_ping_to_file(path, ping_id, timestamp, type_, importance):
    p = Path(path)
    p.write_text(
        append_ping(p.read_text(encoding="utf-8"), ping_id, timestamp, type_, importance),
        encoding="utf-8",
    )


def record_response_in_file(path, ping_id, response, latency_sec):
    p = Path(path)
    if not p.exists():
        return
    p.write_text(
        record_response(p.read_text(encoding="utf-8"), ping_id, response, latency_sec),
        encoding="utf-8",
    )


def count_pings_today_in_file(path, date_str):
    p = Path(path)
    if not p.exists():
        return 0
    return pings_on_date(p.read_text(encoding="utf-8"), date_str)


def sweep_responses_in_file(path, resolver):
    p = Path(path)
    if not p.exists():
        return
    p.write_text(sweep_responses(p.read_text(encoding="utf-8"), resolver), encoding="utf-8")
