import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from consolidate import validate_consolidation, run_consolidation  # noqa: E402

ORIGINAL = """# Friction Log

## Entries

### L-2026-06-10-01 · sig:alpha
- status: open · occurrences: 2 · source: [[a]] · type: bug · signal: session-friction · flag: none
- what:   thing a
- lesson: do a
- routed:
- proven: pending

### L-2026-06-10-02 · sig:beta
- status: open · occurrences: 1 · source: [[b]] · type: bug · signal: session-friction · flag: none
- what:   thing b
- lesson: do b
- routed:
- proven: pending
"""

# A clean rewrite: same ids, occurrences preserved.
GOOD = ORIGINAL

# Drops L-2026-06-10-02 and its signature entirely.
DROPS_ENTRY = """# Friction Log

## Entries

### L-2026-06-10-01 · sig:alpha
- status: open · occurrences: 2 · source: [[a]] · type: bug · signal: session-friction · flag: none
- what:   thing a
- lesson: do a
- routed:
- proven: pending
"""

# Contains a U+2014 character, built with chr() so this source file stays hook-clean.
HAS_EM_DASH = ORIGINAL + "\nnote " + chr(0x2014) + " bad\n"

# Loses occurrence count (alpha drops from 2 to 1).
LOSES_COUNT = ORIGINAL.replace("occurrences: 2", "occurrences: 1")


class TestConsolidate(unittest.TestCase):
    def test_good_passes(self):
        ok, reason = validate_consolidation(ORIGINAL, GOOD)
        self.assertTrue(ok, reason)

    def test_rejects_dropped_entry(self):
        ok, reason = validate_consolidation(ORIGINAL, DROPS_ENTRY)
        self.assertFalse(ok)
        self.assertIn("beta", reason)

    def test_rejects_em_dash(self):
        ok, reason = validate_consolidation(ORIGINAL, HAS_EM_DASH)
        self.assertFalse(ok)
        self.assertIn("em dash", reason)

    def test_rejects_lost_occurrences(self):
        ok, reason = validate_consolidation(ORIGINAL, LOSES_COUNT)
        self.assertFalse(ok)
        self.assertIn("occurrence", reason)

    def test_rejects_empty(self):
        ok, reason = validate_consolidation(ORIGINAL, "# Friction Log\n\n## Entries\n")
        self.assertFalse(ok)

    def test_run_applies_good_and_backs_up(self):
        with tempfile.TemporaryDirectory() as d:
            log = os.path.join(d, "friction-log.md")
            prompt = os.path.join(d, "consolidate-prompt.md")
            open(log, "w").write(ORIGINAL)
            open(prompt, "w").write("consolidate this")
            applied, msg = run_consolidation(
                log, prompt, "claude", runner=lambda *a, **k: GOOD)
            self.assertTrue(applied, msg)
            self.assertTrue(os.path.exists(log + ".bak"))
            self.assertEqual(open(log + ".bak").read(), ORIGINAL)

    def test_run_rejects_bad_and_keeps_original(self):
        with tempfile.TemporaryDirectory() as d:
            log = os.path.join(d, "friction-log.md")
            prompt = os.path.join(d, "consolidate-prompt.md")
            open(log, "w").write(ORIGINAL)
            open(prompt, "w").write("consolidate this")
            applied, msg = run_consolidation(
                log, prompt, "claude", runner=lambda *a, **k: DROPS_ENTRY)
            self.assertFalse(applied)
            self.assertEqual(open(log).read(), ORIGINAL)  # untouched


if __name__ == "__main__":
    unittest.main()
