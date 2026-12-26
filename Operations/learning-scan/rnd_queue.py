"""Read ready (unreviewed) items from the Wiki/RnD markdown-table queues."""
from pathlib import Path

READY_MARKER = "\U0001F7E1"  # yellow circle
QUEUE_FILES = (
    "tool-candidates.md",
    "recommendations.md",
    "initiative-candidates.md",
)


def ready_rows_from_text(text, source):
    rows = []
    for line in text.splitlines():
        line = line.strip()
        if not line.startswith("|"):
            continue
        cells = [c.strip() for c in line.strip("|").split("|")]
        if not cells or READY_MARKER not in cells[0]:
            continue
        label = next((c for c in cells[1:] if c and "20" not in c[:4]), cells[-1])
        rows.append({"source": source, "label": label, "cells": cells})
    return rows


def ready_items(rnd_dir):
    """Scan every known queue file under rnd_dir and return all ready rows."""
    rnd_dir = Path(rnd_dir)
    out = []
    for fname in QUEUE_FILES:
        path = rnd_dir / fname
        if path.exists():
            out.extend(ready_rows_from_text(path.read_text(encoding="utf-8"), source=path.stem))
    return out
