import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engagement import append_ping, record_response, pings_on_date, parse_rows, sweep_responses  # noqa: E402

HEADER = """# Engagement Log

| ping-id | timestamp | type | importance | response | latency-sec |
|---|---|---|---|---|---|
"""


class TestEngagement(unittest.TestCase):
    def test_append_ping_adds_pending_row(self):
        out = append_ping(HEADER, "P-1", "2026-06-11T03:30:00", "promote", 2)
        self.assertIn("| P-1 | 2026-06-11T03:30:00 | promote | 2 | pending | |", out)

    def test_record_response_updates_matching_row(self):
        text = append_ping(HEADER, "P-1", "2026-06-11T03:30:00", "promote", 2)
        out = record_response(text, "P-1", "do", 47)
        self.assertIn("| P-1 | 2026-06-11T03:30:00 | promote | 2 | do | 47 |", out)
        self.assertNotIn("pending", out)

    def test_record_response_leaves_other_rows(self):
        text = append_ping(HEADER, "P-1", "2026-06-11T03:30:00", "promote", 2)
        text = append_ping(text, "P-2", "2026-06-11T04:00:00", "reopened", 3)
        out = record_response(text, "P-2", "skip", 12)
        self.assertIn("| P-1 | 2026-06-11T03:30:00 | promote | 2 | pending | |", out)
        self.assertIn("| P-2 | 2026-06-11T04:00:00 | reopened | 3 | skip | 12 |", out)

    def test_pings_on_date_counts_only_that_day(self):
        text = append_ping(HEADER, "P-1", "2026-06-11T03:30:00", "promote", 2)
        text = append_ping(text, "P-2", "2026-06-11T23:00:00", "rnd", 1)
        text = append_ping(text, "P-3", "2026-06-12T03:30:00", "promote", 2)
        self.assertEqual(pings_on_date(text, "2026-06-11"), 2)
        self.assertEqual(pings_on_date(text, "2026-06-12"), 1)

    def test_pings_on_date_ignores_header_and_separator(self):
        self.assertEqual(pings_on_date(HEADER, "2026-06-11"), 0)

    def test_parse_rows_returns_structured_dicts(self):
        text = append_ping(HEADER, "P-1", "2026-06-11T03:30:00", "promote", 2)
        text = append_ping(text, "P-2", "2026-06-12T04:00:00", "reopened", 3)
        rows = parse_rows(text)
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["ping_id"], "P-1")
        self.assertEqual(rows[0]["date"], "2026-06-11")
        self.assertEqual(rows[0]["type"], "promote")
        self.assertEqual(rows[0]["importance"], 2)
        self.assertEqual(rows[0]["response"], "pending")
        self.assertEqual(rows[1]["type"], "reopened")

    def test_parse_rows_skips_header_and_separator(self):
        self.assertEqual(parse_rows(HEADER), [])

    def test_sweep_marks_past_pending_ignored_keeps_today(self):
        def resolver(resp, d):
            return "ignored" if (resp == "pending" and d < "2026-06-13") else resp
        text = append_ping(HEADER, "P-1", "2026-06-10T03:30:00", "promote", 2)  # past pending
        text = append_ping(text, "P-2", "2026-06-13T03:30:00", "reopened", 3)   # today pending
        out = sweep_responses(text, resolver)
        self.assertIn("| P-1 | 2026-06-10T03:30:00 | promote | 2 | ignored | |", out)
        self.assertIn("| P-2 | 2026-06-13T03:30:00 | reopened | 3 | pending | |", out)

    def test_sweep_is_idempotent(self):
        def resolver(resp, d):
            return "ignored" if (resp == "pending" and d < "2026-06-13") else resp
        text = append_ping(HEADER, "P-1", "2026-06-10T03:30:00", "promote", 2)
        once = sweep_responses(text, resolver)
        twice = sweep_responses(once, resolver)
        self.assertEqual(once, twice)


if __name__ == "__main__":
    unittest.main()
