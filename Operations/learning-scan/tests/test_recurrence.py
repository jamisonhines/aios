import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from ledger import FrictionEntry  # noqa: E402
from recurrence import record_friction, promote_ready  # noqa: E402


def make(sig, status="open", occ=1, flag="none"):
    return FrictionEntry(id=f"L-x-{sig}", sig=sig, status=status, occurrences=occ, flag=flag)


class TestRecurrence(unittest.TestCase):
    def test_new_sig_is_created(self):
        entries = [make("alpha")]
        out, action = record_friction(entries, make("beta"))
        self.assertEqual(action, "created")
        self.assertEqual(len(out), 2)

    def test_repeat_sig_increments(self):
        entries = [make("alpha", occ=1)]
        out, action = record_friction(entries, make("alpha"))
        self.assertEqual(action, "incremented")
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0].occurrences, 2)

    def test_recur_after_applied_reopens(self):
        entries = [make("alpha", status="applied", occ=1)]
        out, action = record_friction(entries, make("alpha"))
        self.assertEqual(action, "reopened")
        self.assertEqual(out[0].status, "reopened")
        self.assertEqual(out[0].occurrences, 2)

    def test_recur_after_graduated_reopens(self):
        entries = [make("alpha", status="graduated", occ=3)]
        out, action = record_friction(entries, make("alpha"))
        self.assertEqual(action, "reopened")
        self.assertEqual(out[0].status, "reopened")

    def test_promote_ready_on_third_occurrence(self):
        self.assertFalse(promote_ready(make("a", occ=2)))
        self.assertTrue(promote_ready(make("a", occ=3)))

    def test_promote_ready_on_big_obvious(self):
        self.assertTrue(promote_ready(make("a", occ=1, flag="big-obvious")))

    def test_graduated_is_not_promote_ready(self):
        self.assertFalse(promote_ready(make("a", status="graduated", occ=5)))


if __name__ == "__main__":
    unittest.main()
