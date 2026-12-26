import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from adapt import (  # noqa: E402
    resolve_response,
    type_stats,
    suppressed_types,
    rank_types,
    build_adapt_context,
)

HEADER = """# Engagement Log

| ping-id | timestamp | type | importance | response | latency-sec |
|---|---|---|---|---|---|
"""


def row(text, ping_id, ts, type_, imp, response):
    return text + f"| {ping_id} | {ts} | {type_} | {imp} | {response} | |\n"


class TestResolve(unittest.TestCase):
    def test_past_pending_resolves_to_ignored(self):
        self.assertEqual(resolve_response("pending", "2026-06-10", "2026-06-13"), "ignored")

    def test_today_pending_stays_pending(self):
        self.assertEqual(resolve_response("pending", "2026-06-13", "2026-06-13"), "pending")

    def test_explicit_responses_pass_through(self):
        for r in ("do", "skip", "later", "ignored", "superseded"):
            self.assertEqual(resolve_response(r, "2026-06-10", "2026-06-13"), r)


class TestStats(unittest.TestCase):
    def test_act_rate_and_total_exclude_pending_today_and_superseded(self):
        t = HEADER
        t = row(t, "P-1", "2026-06-10T03:30:00", "promote", 2, "do")
        t = row(t, "P-2", "2026-06-11T03:30:00", "promote", 2, "skip")
        t = row(t, "P-3", "2026-06-12T03:30:00", "promote", 2, "superseded")
        t = row(t, "P-4", "2026-06-13T03:30:00", "promote", 2, "pending")  # today
        stats = type_stats(_rows(t), "2026-06-13")
        self.assertEqual(stats["promote"]["total"], 2)
        self.assertAlmostEqual(stats["promote"]["act_rate"], 0.5)

    def test_ignore_streak_counts_trailing_ignored_only(self):
        t = HEADER
        t = row(t, "P-1", "2026-06-08T03:30:00", "promote", 2, "ignored")
        t = row(t, "P-2", "2026-06-09T03:30:00", "promote", 2, "skip")   # breaks
        t = row(t, "P-3", "2026-06-10T03:30:00", "promote", 2, "ignored")
        t = row(t, "P-4", "2026-06-11T03:30:00", "promote", 2, "pending")  # past pending -> ignored
        stats = type_stats(_rows(t), "2026-06-13")
        self.assertEqual(stats["promote"]["ignore_streak"], 2)

    def test_last_ping_uses_latest_date_including_pending(self):
        t = HEADER
        t = row(t, "P-1", "2026-06-05T03:30:00", "rnd", 1, "ignored")
        t = row(t, "P-2", "2026-06-12T03:30:00", "rnd", 1, "pending")
        stats = type_stats(_rows(t), "2026-06-13")
        self.assertEqual(stats["rnd"]["last_ping"], "2026-06-12")


class TestSuppression(unittest.TestCase):
    def test_promote_suppressed_after_streak_reaches_threshold(self):
        t = HEADER
        for i, d in enumerate(("2026-06-11", "2026-06-12", "2026-06-13")):
            t = row(t, f"P-{i}", d + "T03:30:00", "promote", 2, "ignored")
        stats = type_stats(_rows(t), "2026-06-14")
        sup = suppressed_types(stats, "2026-06-14", threshold=3, reprobe_days=7)
        self.assertIn("promote", sup)

    def test_reopened_never_suppressed(self):
        t = HEADER
        for i, d in enumerate(("2026-06-11", "2026-06-12", "2026-06-13")):
            t = row(t, f"P-{i}", d + "T03:30:00", "reopened", 3, "ignored")
        stats = type_stats(_rows(t), "2026-06-14")
        sup = suppressed_types(stats, "2026-06-14", threshold=3, reprobe_days=7)
        self.assertNotIn("reopened", sup)

    def test_reprobe_lets_one_through_after_window(self):
        t = HEADER
        for i, d in enumerate(("2026-06-01", "2026-06-02", "2026-06-03")):
            t = row(t, f"P-{i}", d + "T03:30:00", "promote", 2, "ignored")
        stats = type_stats(_rows(t), "2026-06-11")
        sup = suppressed_types(stats, "2026-06-11", threshold=3, reprobe_days=7)
        self.assertNotIn("promote", sup)  # re-probe window open

    def test_below_threshold_not_suppressed(self):
        t = HEADER
        t = row(t, "P-1", "2026-06-12T03:30:00", "promote", 2, "ignored")
        t = row(t, "P-2", "2026-06-13T03:30:00", "promote", 2, "ignored")
        stats = type_stats(_rows(t), "2026-06-14")
        sup = suppressed_types(stats, "2026-06-14", threshold=3, reprobe_days=7)
        self.assertNotIn("promote", sup)


class TestRank(unittest.TestCase):
    def test_reopened_pinned_first(self):
        stats = {
            "reopened": {"act_rate": 0.0, "ignore_streak": 0, "last_ping": None, "total": 1},
            "promote": {"act_rate": 1.0, "ignore_streak": 0, "last_ping": None, "total": 1},
            "rnd": {"act_rate": 0.0, "ignore_streak": 0, "last_ping": None, "total": 0},
        }
        order = rank_types(stats, suppressed=set())
        self.assertEqual(order[0], "reopened")

    def test_higher_act_rate_leads_among_non_reopened(self):
        stats = {
            "reopened": {"act_rate": 0.0, "ignore_streak": 0, "last_ping": None, "total": 0},
            "promote": {"act_rate": 0.1, "ignore_streak": 0, "last_ping": None, "total": 10},
            "rnd": {"act_rate": 0.9, "ignore_streak": 0, "last_ping": None, "total": 10},
        }
        order = rank_types(stats, suppressed=set())
        self.assertLess(order.index("rnd"), order.index("promote"))

    def test_suppressed_type_absent_from_rank(self):
        stats = {
            "reopened": {"act_rate": 0.0, "ignore_streak": 0, "last_ping": None, "total": 0},
            "promote": {"act_rate": 0.5, "ignore_streak": 3, "last_ping": "2026-06-13", "total": 3},
            "rnd": {"act_rate": 0.0, "ignore_streak": 0, "last_ping": None, "total": 0},
        }
        order = rank_types(stats, suppressed={"promote"})
        self.assertNotIn("promote", order)


class TestContext(unittest.TestCase):
    def test_build_context_end_to_end(self):
        t = HEADER
        for i, d in enumerate(("2026-06-11", "2026-06-12", "2026-06-13")):
            t = row(t, f"P-{i}", d + "T03:30:00", "promote", 2, "ignored")
        ctx = build_adapt_context(t, "2026-06-14", threshold=3, reprobe_days=7)
        self.assertIn("promote", ctx["suppressed"])
        self.assertNotIn("promote", ctx["rank"])
        self.assertIn("promote", ctx["stats"])

    def test_empty_log_is_cold_start_safe(self):
        ctx = build_adapt_context(HEADER, "2026-06-14", threshold=3, reprobe_days=7)
        self.assertEqual(ctx["suppressed"], set())
        self.assertEqual(set(ctx["rank"]), {"reopened", "promote", "rnd"})


# helper that reuses the real parser so tests exercise the same path
def _rows(text):
    from engagement import parse_rows
    return parse_rows(text)


if __name__ == "__main__":
    unittest.main()
