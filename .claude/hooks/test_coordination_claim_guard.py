"""Real helper/parser integration with temporary ledgers and session maps only."""
import importlib.util
import os
import json
import subprocess
from datetime import date
from pathlib import Path
import tempfile
import unittest

HOOK = Path(os.environ.get('CLAIM_GUARD_TEST_HOOK', Path(__file__).with_name('coordination-claim-guard.py')))
spec = importlib.util.spec_from_file_location('claim_guard', HOOK)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


class ClaimGuardTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.projects = str(root / 'Projects')
        self.sessions = str(root / 'sessions')
        self.repo = str(root / 'repo')
        Path(self.repo).mkdir()
        self.ledger = str(root / 'Projects' / 'probe' / 'work-ledger.md')
        guard._write_session_map(self.sessions, uuid='probe-uuid', name='aios-probe')
        self.payload = {'session_id': 'probe-uuid', 'tool_name': 'Bash',
                        'cwd': self.repo, 'tool_input': {'command': 'echo probe > file.txt'}}

    def check_claim(self, sid, env, denied, state='active'):
        guard._write_ledger(self.ledger, repo=self.repo, rows=[('probe', sid, state)])
        actual, reason = guard.decide(self.payload, vault_projects_dir=self.projects,
                                     sessions_dir=self.sessions, env=env)
        self.assertEqual(actual, denied, f'claim {sid!r}, state {state!r}: {reason}')
        if denied:
            self.assertIn('BLOCKED by the GL-011 coordination-claim guard', reason)
            self.assertIn(self.ledger, reason)
            self.assertIn('aios-probe', reason)
        else:
            self.assertEqual(reason, '')
        return reason

    def test_session_name(self):
        self.check_claim('aios-probe', {'BB_THREAD_ID': 'thr_other'}, False)

    def test_matching_thread(self):
        self.check_claim('thr_probe123', {'BB_THREAD_ID': 'thr_probe123'}, False)

    def test_different_thread(self):
        reason = self.check_claim('thr_other', {'BB_THREAD_ID': 'thr_probe123'}, True)
        self.assertIn('thr_probe123', reason)
        self.assertIn('survives resume', reason)

    def test_unset_thread(self):
        self.check_claim('thr_probe123', {}, True)

    def test_empty_thread(self):
        self.check_claim('', {'BB_THREAD_ID': ''}, True)

    def test_malformed_uppercase(self):
        self.check_claim('thr_ABC', {'BB_THREAD_ID': 'thr_ABC'}, True)

    def test_malformed_prefix(self):
        self.check_claim('x', {'BB_THREAD_ID': 'x'}, True)

    def test_malformed_newline(self):
        reason = self.check_claim('thr_abc', {'BB_THREAD_ID': 'thr_abc\n'}, True)
        # The parser trims cells, so deny alone cannot prove env validation here.
        self.assertNotIn('thr_abc', reason)

    def test_malformed_valid_prefix_uppercase_suffix(self):
        self.check_claim('thr_abcX', {'BB_THREAD_ID': 'thr_abcX'}, True)

    def test_malformed_leading_space(self):
        reason = self.check_claim('thr_abc', {'BB_THREAD_ID': ' thr_abc'}, True)
        self.assertNotIn('thr_abc', reason)

    def test_malformed_trailing_space(self):
        reason = self.check_claim('thr_abc', {'BB_THREAD_ID': 'thr_abc '}, True)
        self.assertNotIn('thr_abc', reason)

    def test_malformed_id_not_printed(self):
        reason = self.check_claim('thr_other', {'BB_THREAD_ID': 'thr_ABC'}, True)
        self.assertNotIn('thr_ABC', reason)
        self.assertIn('valid BB_THREAD_ID', reason)

    def test_done_thread(self):
        self.check_claim('thr_probe123', {'BB_THREAD_ID': 'thr_probe123'}, True, 'done')

    def test_resume_keeps_thread_claim(self):
        guard._write_session_map(self.sessions, uuid='probe-uuid', name='aios-resumed')
        self.check_claim('thr_probe123', {'BB_THREAD_ID': 'thr_probe123'}, False)

    def test_report_accepts_thread_id(self):
        self.check_claim('thr_probe123', {'BB_THREAD_ID': 'thr_probe123'}, False)
        ledger = Path(self.ledger)
        ledger.write_text(ledger.read_text().replace('2026-09-04', date.today().isoformat()))
        result = subprocess.run(['node', str(Path(__file__).resolve().parents[2] / 'Operations/scripts/coordination-report.mjs'),
                                 str(Path(self.projects).parent), '--cwd', self.repo],
                                capture_output=True, text=True, check=False)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertNotIn('WARNING', result.stdout + result.stderr)
        self.assertIn('1 active session(s): probe', result.stdout)
        parsed = guard._list_ledgers(self.projects, guard._find_node_bin(), guard.HELPER_PATH)
        self.assertEqual(parsed[0]['sessions'][0]['sessionId'], 'thr_probe123')

    def test_settings_key(self):
        settings = json.loads((Path(__file__).resolve().parents[1] / 'settings.json').read_text())
        self.assertIn('context-cap-warning.mjs', settings['hooks']['UserPromptSubmit'][0]['hooks'][0]['command'])

    def test_missing_uuid_still_fails_open(self):
        self.payload.pop('session_id')
        self.check_claim('thr_other', {'BB_THREAD_ID': 'thr_probe123'}, False)

    def test_missing_name_still_fails_open(self):
        Path(self.sessions, '99999.json').unlink()
        self.check_claim('thr_other', {'BB_THREAD_ID': 'thr_probe123'}, False)


if __name__ == '__main__':
    unittest.main()
