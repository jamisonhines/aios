import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from ledger import FrictionEntry  # noqa: E402
from review_queue import build_report, is_actionable  # noqa: E402


def make(sig, status="open", occ=3):
    return FrictionEntry(id=f"L-{sig}", sig=sig, status=status, occurrences=occ,
                         lesson=f"lesson for {sig}")


class TestReviewQueue(unittest.TestCase):
    def test_report_lists_promote_ready(self):
        report = build_report(
            promote=[make("alpha")],
            reopened=[],
            rnd=[],
            metrics={"recurrence_rate": 0.1, "graduated_open_ratio": 1.0, "lessons_active": 3},
            date_str="2026-06-11",
        )
        self.assertIn("alpha", report)
        self.assertIn("2026-06-11", report)
        self.assertIn("Promote", report)

    def test_report_flags_reopened_loudly(self):
        report = build_report(
            promote=[], reopened=[make("beta", status="reopened")], rnd=[],
            metrics={"recurrence_rate": 0.0, "graduated_open_ratio": 0.0, "lessons_active": 0},
            date_str="2026-06-11",
        )
        self.assertIn("REOPENED", report.upper())
        self.assertIn("beta", report)

    def test_empty_queue_says_nothing_ready(self):
        report = build_report(
            promote=[], reopened=[], rnd=[],
            metrics={"recurrence_rate": 0.0, "graduated_open_ratio": 0.0, "lessons_active": 0},
            date_str="2026-06-11",
        )
        self.assertIn("Nothing ready", report)

    def test_is_actionable(self):
        self.assertTrue(is_actionable(promote=[make("a")], reopened=[], rnd=[]))
        self.assertFalse(is_actionable(promote=[], reopened=[], rnd=[]))


    def test_report_includes_engagement_section_when_adapt_given(self):
        adapt = {
            "stats": {
                "reopened": {"act_rate": 0.0, "ignore_streak": 0, "last_ping": None, "total": 0},
                "promote": {"act_rate": 0.5, "ignore_streak": 3, "last_ping": "2026-06-13", "total": 4},
                "rnd": {"act_rate": 0.0, "ignore_streak": 0, "last_ping": None, "total": 0},
            },
            "suppressed": {"promote"},
            "rank": ["reopened", "rnd"],
        }
        report = build_report(
            promote=[make("alpha")], reopened=[], rnd=[],
            metrics={"recurrence_rate": 0.1, "graduated_open_ratio": 1.0, "lessons_active": 3},
            date_str="2026-06-14", adapt=adapt,
        )
        self.assertIn("## Engagement", report)
        self.assertIn("promote", report)
        self.assertIn("suppressed this run: promote", report)

    def test_report_without_adapt_has_no_engagement_section(self):
        report = build_report(
            promote=[make("alpha")], reopened=[], rnd=[],
            metrics={"recurrence_rate": 0.1, "graduated_open_ratio": 1.0, "lessons_active": 3},
            date_str="2026-06-14",
        )
        self.assertNotIn("## Engagement", report)


if __name__ == "__main__":
    unittest.main()
