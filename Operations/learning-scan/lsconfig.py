"""Config, paths, and throttle dials for learning-scan Phase 2. Pure stdlib (no dotenv)."""
import os
from pathlib import Path

RUNTIME_ROOT = Path(os.environ.get("AIOS_RUNTIME_ROOT") or (Path.home() / ".aios"))
VAULT = Path(os.environ.get("AIOS_ROOT") or Path(__file__).resolve().parents[2])

LEARNING_DIR = VAULT / "Operations" / "learning"
FRICTION_LOG = LEARNING_DIR / "friction-log.md"
ARCHIVE_DIR = LEARNING_DIR / "archive"
LESSONS = LEARNING_DIR / "LESSONS.md"
ENGAGEMENT_LOG = LEARNING_DIR / "engagement-log.md"
SCANS_DIR = LEARNING_DIR / "scans"
RND_DIR = VAULT / "Wiki" / "RnD"

# Shared with the bridge: the scanner writes the per-ping payload here, the bridge
# reads it when a button is tapped. Same path both sides (bridge config mirrors it).
NUDGE_STORE = RUNTIME_ROOT / "bridge" / "data" / "nudges.json"

# Headless Claude for the consolidation pass.
CLAUDE_BIN = os.environ.get(
    "CLAUDE_BIN", "claude"
)
CONSOLIDATE_MODEL = os.environ.get("LS_CONSOLIDATE_MODEL", "sonnet")

# Throttle dials (env-overridable). Quiet window wraps midnight when start > end.
MAX_PINGS_PER_DAY = int(os.environ.get("LS_MAX_PINGS_PER_DAY", "2"))
QUIET_START_HOUR = int(os.environ.get("LS_QUIET_START", "22"))
QUIET_END_HOUR = int(os.environ.get("LS_QUIET_END", "8"))
IMPORTANCE_THRESHOLD = int(os.environ.get("LS_IMPORTANCE_THRESHOLD", "2"))

# Phase 3 engagement-adaptation dials (env-overridable).
IGNORE_STREAK_THRESHOLD = int(os.environ.get("LS_IGNORE_STREAK_THRESHOLD", "3"))
REPROBE_DAYS = int(os.environ.get("LS_REPROBE_DAYS", "7"))


def load_env(path=None):
    """Minimal .env reader: KEY=VALUE lines, ignoring comments, blanks, and lines
    without '='. Strips surrounding single/double quotes from the value."""
    path = Path(path) if path else (RUNTIME_ROOT / ".env")
    out = {}
    if not path.exists():
        return out
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, _, v = line.partition("=")
        out[k.strip()] = v.strip().strip('"').strip("'")
    return out
