import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from ledger import (FrictionEntry, parse_entries, serialize_entry, normalize_status,  # noqa: E402
                    clean_sig, _parse_occurrences)

SAMPLE = """# Friction Log

## Entries

### L-2026-06-10-01 · sig:em-dash-hook-blocks-write
- status: open · occurrences: 2 · source: [[log-a]] · type: bug · signal: session-friction · flag: none
- what:   Hook blocked a write.
- lesson: Never emit em dashes.
- routed:
- proven: pending

### L-2026-06-10-02 · sig:env-var-empty-string
- status: graduated · occurrences: 1 · source: [[log-b]] · type: bug · signal: session-friction · flag: big-obvious
- what:   Empty env var returned "".
- lesson: Use `get(K) or default`.
- routed: bridge code
- proven: pending
"""


class TestLedger(unittest.TestCase):
    def test_parses_all_entries(self):
        entries = parse_entries(SAMPLE)
        self.assertEqual(len(entries), 2)

    def test_fields_populated(self):
        e = parse_entries(SAMPLE)[0]
        self.assertEqual(e.id, "L-2026-06-10-01")
        self.assertEqual(e.sig, "em-dash-hook-blocks-write")
        self.assertEqual(e.status, "open")
        self.assertEqual(e.occurrences, 2)
        self.assertEqual(e.type, "bug")
        self.assertEqual(e.signal, "session-friction")
        self.assertEqual(e.flag, "none")
        self.assertEqual(e.what, "Hook blocked a write.")
        self.assertEqual(e.lesson, "Never emit em dashes.")
        self.assertEqual(e.routed, "")
        self.assertEqual(e.proven, "pending")

    def test_second_entry_flag_and_routed(self):
        e = parse_entries(SAMPLE)[1]
        self.assertEqual(e.flag, "big-obvious")
        self.assertEqual(e.routed, "bridge code")
        self.assertEqual(e.status, "graduated")

    def test_occurrences_with_prose_annotation(self):
        annotated = SAMPLE.replace(
            "occurrences: 2", "occurrences: 3 (all within one session)"
        )
        e = parse_entries(annotated)[0]
        self.assertEqual(e.occurrences, 3)

    def test_occurrences_non_numeric_keeps_fallback(self):
        broken = SAMPLE.replace("occurrences: 2", "occurrences: unknown")
        e = parse_entries(broken)[0]
        self.assertEqual(e.occurrences, 1)

    def test_status_normalization_table_rows(self):
        # Every legacy label the real friction-log carries, pinned to its documented
        # target so deleting or mis-mapping a row is caught even though the value it
        # produces ("open", "applied", "reopened") is itself a valid status and so
        # would not surface as a status anomaly on its own.
        self.assertEqual(normalize_status("recurrence"), "reopened")
        self.assertEqual(normalize_status("RECURRENCE (3rd of this family)"), "reopened")
        self.assertEqual(normalize_status("logged"), "open")
        self.assertEqual(normalize_status("routed"), "open")
        self.assertEqual(normalize_status("one-off"), "open")
        self.assertEqual(normalize_status("backlog"), "open")
        self.assertEqual(normalize_status("fixed"), "applied")
        self.assertEqual(normalize_status("open"), "open")
        self.assertEqual(normalize_status("applied"), "applied")
        self.assertEqual(normalize_status("graduated"), "graduated")
        self.assertEqual(normalize_status("reopened"), "reopened")
        self.assertEqual(normalize_status("rejected"), "rejected")
        # anything unrecognised is returned raw (an anomaly), never silently mapped
        self.assertEqual(normalize_status("mystery-status"), "mystery-status")

    def test_clean_sig_strips_bold_and_backtick_markers(self):
        self.assertEqual(clean_sig("** margin-denominator-unstated"), "margin-denominator-unstated")
        self.assertEqual(clean_sig("`wrong`"), "wrong")
        self.assertEqual(clean_sig("UPPER-Sig"), "upper-sig")

    def test_parse_occurrences_strips_leading_non_digit_markers(self):
        self.assertEqual(_parse_occurrences("** 3 (session)", 1), 3)
        self.assertEqual(_parse_occurrences(None, 5), 5)
        self.assertEqual(_parse_occurrences("unknown", 2), 2)

    def test_roundtrip_serialize_then_parse(self):
        e = parse_entries(SAMPLE)[0]
        text = serialize_entry(e)
        reparsed = parse_entries("## Entries\n\n" + text)[0]
        self.assertEqual(reparsed.id, e.id)
        self.assertEqual(reparsed.occurrences, e.occurrences)
        self.assertEqual(reparsed.lesson, e.lesson)


if __name__ == "__main__":
    unittest.main()
