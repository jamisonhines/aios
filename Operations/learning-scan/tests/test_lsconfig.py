import importlib
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import lsconfig  # noqa: E402


class TestLsConfig(unittest.TestCase):
    def test_load_env_parses_keyvalues(self):
        with tempfile.NamedTemporaryFile("w", suffix=".env", delete=False) as f:
            f.write("# a comment\n")
            f.write("BOT_TOKEN=abc123\n")
            f.write('USER_ID="42"\n')
            f.write("\n")
            f.write("BLANKLINE_IGNORED\n")
            path = f.name
        env = lsconfig.load_env(path)
        os.unlink(path)
        self.assertEqual(env["BOT_TOKEN"], "abc123")
        self.assertEqual(env["USER_ID"], "42")
        self.assertNotIn("BLANKLINE_IGNORED", env)

    def test_load_env_missing_file_is_empty(self):
        self.assertEqual(lsconfig.load_env("/no/such/file.env"), {})

    def test_paths_resolve_under_vault(self):
        self.assertTrue(str(lsconfig.FRICTION_LOG).endswith("Operations/learning/friction-log.md"))
        self.assertTrue(str(lsconfig.ENGAGEMENT_LOG).endswith("Operations/learning/engagement-log.md"))
        self.assertTrue(str(lsconfig.NUDGE_STORE).endswith("bridge/data/nudges.json"))

    def test_throttle_dials_have_defaults(self):
        self.assertEqual(lsconfig.MAX_PINGS_PER_DAY, 2)
        self.assertEqual(lsconfig.QUIET_START_HOUR, 22)
        self.assertEqual(lsconfig.QUIET_END_HOUR, 8)
        self.assertEqual(lsconfig.IMPORTANCE_THRESHOLD, 2)

    def test_phase3_dials_default_to_3_and_7(self):
        for k in ("LS_IGNORE_STREAK_THRESHOLD", "LS_REPROBE_DAYS"):
            os.environ.pop(k, None)
        importlib.reload(lsconfig)
        self.assertEqual(lsconfig.IGNORE_STREAK_THRESHOLD, 3)
        self.assertEqual(lsconfig.REPROBE_DAYS, 7)

    def test_phase3_dials_env_override(self):
        os.environ["LS_IGNORE_STREAK_THRESHOLD"] = "5"
        os.environ["LS_REPROBE_DAYS"] = "10"
        try:
            importlib.reload(lsconfig)
            self.assertEqual(lsconfig.IGNORE_STREAK_THRESHOLD, 5)
            self.assertEqual(lsconfig.REPROBE_DAYS, 10)
        finally:
            del os.environ["LS_IGNORE_STREAK_THRESHOLD"]
            del os.environ["LS_REPROBE_DAYS"]
            importlib.reload(lsconfig)


if __name__ == "__main__":
    unittest.main()
