import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from throttle import in_quiet_hours, allow_ping  # noqa: E402

DIALS = dict(max_per_day=2, quiet_start=22, quiet_end=8, importance_threshold=2)


class TestThrottle(unittest.TestCase):
    def test_quiet_hours_wrap_midnight(self):
        self.assertTrue(in_quiet_hours(23, 22, 8))
        self.assertTrue(in_quiet_hours(2, 22, 8))
        self.assertTrue(in_quiet_hours(7, 22, 8))
        self.assertFalse(in_quiet_hours(8, 22, 8))
        self.assertFalse(in_quiet_hours(12, 22, 8))
        self.assertFalse(in_quiet_hours(21, 22, 8))

    def test_quiet_hours_non_wrapping(self):
        self.assertTrue(in_quiet_hours(13, 12, 14))
        self.assertFalse(in_quiet_hours(14, 12, 14))

    def test_allow_when_all_gates_clear(self):
        ok, reason = allow_ping(12, 0, 3, **DIALS)
        self.assertTrue(ok)
        self.assertEqual(reason, "ok")

    def test_block_below_importance(self):
        ok, reason = allow_ping(12, 0, 1, **DIALS)
        self.assertFalse(ok)
        self.assertIn("importance", reason)

    def test_block_in_quiet_hours(self):
        ok, reason = allow_ping(23, 0, 3, **DIALS)
        self.assertFalse(ok)
        self.assertIn("quiet", reason)

    def test_block_at_daily_cap(self):
        ok, reason = allow_ping(12, 2, 3, **DIALS)
        self.assertFalse(ok)
        self.assertIn("cap", reason)


if __name__ == "__main__":
    unittest.main()
