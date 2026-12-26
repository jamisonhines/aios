import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from ledger import FrictionEntry  # noqa: E402
from nudge import (  # noqa: E402
    item_importance,
    build_nudge,
    write_pending,
    read_pending,
)


def make(sig, occ=3, flag="none"):
    return FrictionEntry(id=f"L-{sig}", sig=sig, occurrences=occ, flag=flag,
                         lesson=f"lesson for {sig}")


class TestNudge(unittest.TestCase):
    def test_importance_ranking(self):
        self.assertEqual(item_importance([make("r")], [], []), 3)
        self.assertEqual(item_importance([], [make("b", occ=1, flag="big-obvious")], []), 3)
        self.assertEqual(item_importance([], [make("p")], []), 2)
        self.assertEqual(item_importance([], [], [{"label": "x"}]), 1)
        self.assertEqual(item_importance([], [], []), 0)

    def test_build_nudge_structure_and_callback_data(self):
        nud = build_nudge("P-1", reopened=[], promote=[make("alpha")], rnd=[])
        self.assertIn("alpha", nud["text"])
        self.assertEqual(nud["importance"], 2)
        labels = [b[0] for b in nud["buttons"]]
        datas = [b[1] for b in nud["buttons"]]
        self.assertEqual(labels, ["Do it", "Skip", "Later", "Show all"])
        self.assertEqual(datas[0], "ln:P-1:do")
        self.assertEqual(datas[3], "ln:P-1:all")
        for d in datas:
            self.assertLessEqual(len(d.encode("utf-8")), 64)

    def test_build_nudge_top_prefers_reopened(self):
        nud = build_nudge("P-2", reopened=[make("beta")], promote=[make("alpha")], rnd=[])
        self.assertEqual(nud["payload"]["top_kind"], "reopened")
        self.assertEqual(nud["payload"]["top_sig"], "beta")
        self.assertEqual(nud["importance"], 3)

    def test_pending_store_roundtrip(self):
        with tempfile.TemporaryDirectory() as d:
            store = os.path.join(d, "nudges.json")
            nud = build_nudge("P-9", reopened=[], promote=[make("gamma")], rnd=[])
            write_pending(store, "P-9", nud["payload"], ts=1000.0)
            got = read_pending(store, "P-9")
            self.assertEqual(got["payload"]["top_sig"], "gamma")
            self.assertEqual(got["ts"], 1000.0)
            self.assertIsNone(read_pending(store, "P-404"))

    def test_pending_store_caps_growth(self):
        with tempfile.TemporaryDirectory() as d:
            store = os.path.join(d, "nudges.json")
            for i in range(25):
                write_pending(store, f"P-{i}", {"top_sig": str(i)}, ts=float(i))
            data = json.loads(open(store).read())
            self.assertLessEqual(len(data), 20)
            self.assertIn("P-24", data)  # newest kept
            self.assertNotIn("P-0", data)  # oldest pruned


    def test_adapt_suppresses_promote_to_silence(self):
        adapt = {"suppressed": {"promote"}, "rank": ["reopened", "rnd"], "stats": {}}
        nud = build_nudge("P-1", reopened=[], promote=[make("alpha")], rnd=[], adapt=adapt)
        self.assertEqual(nud["importance"], 0)
        self.assertEqual(nud["payload"]["top_kind"], "none")

    def test_adapt_never_drops_reopened(self):
        adapt = {"suppressed": {"promote", "rnd"}, "rank": ["reopened"], "stats": {}}
        nud = build_nudge("P-2", reopened=[make("beta")], promote=[make("alpha")],
                          rnd=[{"label": "x"}], adapt=adapt)
        self.assertEqual(nud["payload"]["top_kind"], "reopened")
        self.assertEqual(nud["importance"], 3)
        self.assertEqual(nud["payload"]["count"], 1)

    def test_adapt_rerank_changes_headline(self):
        adapt = {"suppressed": set(), "rank": ["rnd", "promote"], "stats": {}}
        nud = build_nudge("P-3", reopened=[], promote=[make("alpha")],
                          rnd=[{"label": "rnd-item"}], adapt=adapt)
        self.assertEqual(nud["payload"]["top_kind"], "rnd")
        self.assertEqual(nud["importance"], 2)  # still max present (promote)

    def test_adapt_none_is_phase2_behavior(self):
        nud = build_nudge("P-4", reopened=[make("beta")], promote=[make("alpha")], rnd=[])
        self.assertEqual(nud["payload"]["top_kind"], "reopened")


if __name__ == "__main__":
    unittest.main()
