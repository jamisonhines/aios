import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import scan  # noqa: E402
import lsconfig  # noqa: E402
from ledger import FrictionEntry  # noqa: E402

HEADER = """# Engagement Log

| ping-id | timestamp | type | importance | response | latency-sec |
|---|---|---|---|---|---|
"""


def promote_entry(sig="alpha", occ=3):
    return FrictionEntry(id=f"L-{sig}", sig=sig, occurrences=occ, lesson="x")


class TestNotifyFlow(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.eng = os.path.join(self.tmp.name, "engagement-log.md")
        self.store = os.path.join(self.tmp.name, "nudges.json")
        open(self.eng, "w").write(HEADER)
        self.sent = []

    def tearDown(self):
        self.tmp.cleanup()

    def _results(self, promote=None, reopened=None, rnd=None):
        return {"promote": promote or [], "reopened": reopened or [], "rnd": rnd or [],
                "metrics": {}}

    def test_sends_when_allowed_and_logs(self):
        sent, reason = scan.maybe_notify(
            self._results(promote=[promote_entry()]),
            ping_id="P-1", timestamp="2026-06-11T12:00:00", ts=1000.0,
            now_hour=12, today_str="2026-06-11",
            env={"BOT_TOKEN": "TOK", "USER_ID": "42"},
            engagement_path=self.eng, nudge_store=self.store,
            send=lambda tok, cid, text, buttons: self.sent.append((tok, cid, text, buttons)),
        )
        self.assertTrue(sent, reason)
        self.assertEqual(len(self.sent), 1)
        self.assertIn("P-1", open(self.eng).read())
        self.assertIn("pending", open(self.eng).read())
        self.assertTrue(os.path.exists(self.store))

    def test_silent_in_quiet_hours(self):
        sent, reason = scan.maybe_notify(
            self._results(promote=[promote_entry()]),
            ping_id="P-2", timestamp="2026-06-11T23:00:00", ts=1.0,
            now_hour=23, today_str="2026-06-11",
            env={"BOT_TOKEN": "TOK", "USER_ID": "42"},
            engagement_path=self.eng, nudge_store=self.store,
            send=lambda *a: self.sent.append(a),
        )
        self.assertFalse(sent)
        self.assertIn("quiet", reason)
        self.assertEqual(self.sent, [])

    def test_silent_when_below_importance(self):
        sent, reason = scan.maybe_notify(
            self._results(rnd=[{"label": "low"}]),
            ping_id="P-3", timestamp="2026-06-11T12:00:00", ts=1.0,
            now_hour=12, today_str="2026-06-11",
            env={"BOT_TOKEN": "TOK", "USER_ID": "42"},
            engagement_path=self.eng, nudge_store=self.store,
            send=lambda *a: self.sent.append(a),
        )
        self.assertFalse(sent)
        self.assertIn("importance", reason)

    def test_silent_without_credentials(self):
        sent, reason = scan.maybe_notify(
            self._results(promote=[promote_entry()]),
            ping_id="P-4", timestamp="2026-06-11T12:00:00", ts=1.0,
            now_hour=12, today_str="2026-06-11",
            env={"BOT_TOKEN": "", "USER_ID": ""},
            engagement_path=self.eng, nudge_store=self.store,
            send=lambda *a: self.sent.append(a),
        )
        self.assertFalse(sent)
        self.assertIn("missing", reason)

    def test_run_attaches_adapt_context_and_engagement_section(self):
        friction = os.path.join(self.tmp.name, "friction-log.md")
        open(friction, "w").write("")  # no entries -> not actionable, but adapt still computed
        scans_dir = os.path.join(self.tmp.name, "scans")
        eng = HEADER
        for i, d in enumerate(("2026-06-11", "2026-06-12", "2026-06-13")):
            eng += f"| P-{i} | {d}T03:30:00 | promote | 2 | pending | |\n"
        open(self.eng, "w").write(eng)

        orig = (lsconfig.FRICTION_LOG, lsconfig.SCANS_DIR, lsconfig.ENGAGEMENT_LOG,
                lsconfig.LESSONS, lsconfig.RND_DIR, lsconfig.ARCHIVE_DIR)
        try:
            from pathlib import Path as _P
            lsconfig.FRICTION_LOG = _P(friction)
            lsconfig.SCANS_DIR = _P(scans_dir)
            lsconfig.ENGAGEMENT_LOG = _P(self.eng)
            lsconfig.LESSONS = _P(os.path.join(self.tmp.name, "LESSONS.md"))
            lsconfig.RND_DIR = _P(os.path.join(self.tmp.name, "RnD"))
            lsconfig.ARCHIVE_DIR = _P(os.path.join(self.tmp.name, "archive"))
            actionable, results = scan.run("2026-06-14")
            self.assertIn("adapt", results)
            self.assertIn("promote", results["adapt"]["suppressed"])
            report = open(os.path.join(scans_dir, "2026-06-14-review-queue.md")).read()
            self.assertIn("## Engagement", report)
        finally:
            (lsconfig.FRICTION_LOG, lsconfig.SCANS_DIR, lsconfig.ENGAGEMENT_LOG,
             lsconfig.LESSONS, lsconfig.RND_DIR, lsconfig.ARCHIVE_DIR) = orig


if __name__ == "__main__":
    unittest.main()
