import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from ledger import FrictionEntry  # noqa: E402
from metrics import recurrence_rate, graduated_open_ratio, lessons_cap_breached  # noqa: E402


def make(sig, status="open", occ=1):
    return FrictionEntry(id=f"L-{sig}", sig=sig, status=status, occurrences=occ)


class TestMetrics(unittest.TestCase):
    def test_recurrence_rate_zero_when_all_singletons(self):
        entries = [make("a"), make("b"), make("c")]
        self.assertEqual(recurrence_rate(entries), 0.0)

    def test_recurrence_rate_counts_repeats(self):
        entries = [make("a", occ=2), make("b", occ=1), make("c", occ=3), make("d", occ=1)]
        self.assertAlmostEqual(recurrence_rate(entries), 0.5)

    def test_recurrence_rate_empty_is_zero(self):
        self.assertEqual(recurrence_rate([]), 0.0)

    def test_graduated_open_ratio(self):
        entries = [
            make("a", status="graduated"),
            make("b", status="graduated"),
            make("c", status="open"),
            make("d", status="reopened"),
        ]
        self.assertAlmostEqual(graduated_open_ratio(entries), 1.0)

    def test_lessons_cap_breached(self):
        self.assertFalse(lessons_cap_breached(11, cap=12))
        self.assertTrue(lessons_cap_breached(13, cap=12))


if __name__ == "__main__":
    unittest.main()
