"""Portable hook defaults and isolated safety signals, never live data."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def load(name):
    spec = importlib.util.spec_from_file_location(name, HERE / name)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class FrameworkHooks(unittest.TestCase):
    def test_recovery_defaults_follow_installed_vault(self):
        from unittest.mock import patch
        with patch.dict(os.environ, {}, clear=True):
            for name in ('precompact-recovery.py', 'compact-recovery-notify.py'):
                self.assertEqual(Path(load(name).OUT_DIR), ROOT / 'Operations/session-logs/_recovery')

    def test_claim_default_follows_installed_vault(self):
        self.assertEqual(Path(load('coordination-claim-guard.py').VAULT_PROJECTS_DIR), ROOT / 'Projects')

    def test_rls_hook_warns_by_table_name_and_is_silent_for_protected_table(self):
        base = {'tool_name': 'Write', 'tool_input': {'file_path': '/tmp/app/supabase/migrations/test.sql'}}
        for protected in (False, True):
            sql = 'CREATE TABLE public.example_table (id int);'
            if protected:
                sql += ' ALTER TABLE public.example_table ENABLE ROW LEVEL SECURITY;'
            base['tool_input']['content'] = sql
            r = subprocess.run(['python3', str(HERE / 'rls-guard.py')], input=json.dumps(base), text=True, capture_output=True)
            self.assertEqual(r.returncode, 0)
            if protected:
                self.assertEqual(r.stderr, '')
            else:
                self.assertIn('RLS GUARD WARNING', r.stderr)
                self.assertIn('example_table', r.stderr)

    def test_dash_hook_denies_literal_but_allows_ascii_escape(self):
        self.assertIsNotNone(shutil.which('jq'), 'jq is required for this test')
        for value, denied in [('plain', False), (chr(0x2014), True), ('chr(0x2014)', False)]:
            r = subprocess.run(['bash', str(HERE / 'no-em-dash-guard.sh')], input=json.dumps({'tool_name': 'Write', 'tool_input': {'content': value}}), text=True, capture_output=True)
            self.assertEqual(r.returncode, 0)
            if denied:
                self.assertEqual(json.loads(r.stdout)['hookSpecificOutput']['permissionDecision'], 'deny')
            else:
                self.assertEqual(r.stdout, '')


class HookEntryContracts(unittest.TestCase):
    def run_hook(self, name, payload, env=None):
        command = ['/bin/bash' if name.endswith('.sh') else sys.executable, str(HERE / name)]
        return subprocess.run(command, input=payload, text=True, capture_output=True, env={**os.environ, **(env or {})})

    def assert_silent_open(self, result):
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, '')
        self.assertEqual(result.stderr, '')

    def test_claim_bad_json_fails_open_at_entry(self):
        self.assert_silent_open(self.run_hook('coordination-claim-guard.py', '{broken'))

    def test_claim_internal_crash_fails_open_at_entry(self):
        # Valid JSON of the wrong shape raises inside decide(), not the input parser.
        self.assert_silent_open(self.run_hook('coordination-claim-guard.py', '[]'))

    def test_claim_has_no_machine_node_fallback(self):
        self.assertEqual(load('coordination-claim-guard.py').NODE_FALLBACK, '')

    def test_dash_missing_jq_fails_open_at_entry(self):
        self.assert_silent_open(self.run_hook('no-em-dash-guard.sh', '{}', {'PATH': ''}))

    def test_dash_bad_json_fails_open_at_entry(self):
        self.assert_silent_open(self.run_hook('no-em-dash-guard.sh', '{broken'))

    def test_dash_crashed_jq_fails_open_at_entry(self):
        with tempfile.TemporaryDirectory() as temp:
            jq = Path(temp) / 'jq'
            jq.write_text('#!/bin/sh\nexit 2\n')
            jq.chmod(0o755)
            self.assert_silent_open(self.run_hook('no-em-dash-guard.sh', '{}', {'PATH': temp + os.pathsep + os.environ['PATH']}))

    def assert_dash_denial(self, tool, fields):
        r = self.run_hook('no-em-dash-guard.sh', json.dumps({'tool_name': tool, 'tool_input': fields}))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stderr, '')
        self.assertNotEqual(r.stdout, '', tool + ' must emit deny JSON')
        output = json.loads(r.stdout)['hookSpecificOutput']
        self.assertEqual(output['hookEventName'], 'PreToolUse')
        self.assertEqual(output['permissionDecision'], 'deny')
        self.assertIn('U+2014', output['permissionDecisionReason'])

    def test_dash_edit_field_denies(self):
        self.assert_dash_denial('Edit', {'old_string': 'safe', 'new_string': chr(0x2014)})

    def test_dash_multiedit_second_field_denies(self):
        self.assert_dash_denial('MultiEdit', {'edits': [{'new_string': 'safe'}, {'new_string': chr(0x2014)}]})

    def test_dash_bash_field_denies(self):
        self.assert_dash_denial('Bash', {'command': chr(0x2014)})

    def test_recovery_bad_json_and_normal_early_return_fail_open_at_entry(self):
        with tempfile.TemporaryDirectory() as temp:
            for value in ('{broken', '{}'):
                self.assert_silent_open(self.run_hook('precompact-recovery.py', value, {'PRECOMPACT_RECOVERY_DIR': temp}))

    def test_recovery_harvest_crash_fails_open_at_entry(self):
        with tempfile.TemporaryDirectory() as temp:
            payload = json.dumps({'session_id': 'fixture', 'transcript_path': temp})
            # The directory exists, but opening it as a transcript raises in harvest().
            self.assert_silent_open(self.run_hook('precompact-recovery.py', payload, {'PRECOMPACT_RECOVERY_DIR': str(Path(temp) / 'out'), 'PRECOMPACT_RECOVERY': '1'}))
            self.assertFalse((Path(temp) / 'out').exists())

    def test_recovery_disable_switch_does_not_write(self):
        with tempfile.TemporaryDirectory() as temp:
            transcript = Path(temp) / 'transcript.jsonl'
            transcript.write_text(json.dumps({'type': 'user', 'message': {'content': 'recoverable fixture'}}) + '\n')
            out = Path(temp) / 'out'
            r = self.run_hook('precompact-recovery.py', json.dumps({'session_id': 'fixture', 'transcript_path': str(transcript)}), {'PRECOMPACT_RECOVERY_DIR': str(out), 'PRECOMPACT_RECOVERY': '0'})
            self.assert_silent_open(r)
            self.assertFalse(out.exists(), 'PRECOMPACT_RECOVERY=0 must suppress digest writes')

    def test_recovery_default_output_is_gitignored(self):
        self.assertTrue((HERE / 'precompact-recovery.py').is_file())
        rule = 'Operations/session-logs/_recovery/'
        self.assertIn(rule, (ROOT / '.gitignore').read_text().splitlines(), 'The exact whole-directory recovery ignore rule must ship')
        for name in ('2099/01/fixture.md', 'LATEST-fixture.txt'):
            result = subprocess.run(['git', 'check-ignore', '-v', rule + name], cwd=ROOT, text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, 'Recovery digests and pointers must never be stageable by default')
            self.assertEqual(result.stdout.split('\t')[0].split(':', 2)[2], rule)

    def test_rls_bad_json_fails_open(self):
        self.assert_silent_open(self.run_hook('rls-guard.py', '{broken'))

    def test_rls_ignores_sql_outside_migrations(self):
        self.assert_silent_open(self.run_hook('rls-guard.py', json.dumps({'tool_name': 'Write', 'tool_input': {'file_path': '/tmp/app/document.sql', 'content': 'CREATE TABLE public.example_table (id int);'}})))

    def test_database_bad_json_fails_open_at_entry(self):
        self.assert_silent_open(self.run_hook('db-destructive-guard.py', '{broken'))

    def test_database_internal_crash_fails_open_at_entry(self):
        self.assert_silent_open(self.run_hook('db-destructive-guard.py', '[]'))

    def test_database_guard_generic_approval_and_remote_denial(self):
        from unittest.mock import patch
        guard = load('db-destructive-guard.py')
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(Path(guard._approval_path()), Path.home() / '.claude/approvals/db-operation.json')
        with tempfile.TemporaryDirectory() as temp:
            approval = Path(temp) / 'human-approval.json'
            env = {'AIOS_DB_APPROVAL_FILE': str(approval), 'UNRELATED_DB_APPROVAL_FILE': str(Path(temp) / 'wrong-approval.json')}
            with patch.dict(os.environ, env):
                self.assertEqual(guard._approval_path(), str(approval), 'AIOS_DB_APPROVAL_FILE, not UNRELATED_DB_APPROVAL_FILE, owns approval selection')
            payload = json.dumps({'tool_name': 'Bash', 'tool_input': {'command': 'supabase db push'}})
            denied = self.run_hook('db-destructive-guard.py', payload, env)
            self.assertIn('BLOCKED by the destructive-DB safety hook', denied.stderr)
            self.assertEqual(denied.returncode, 2)
            self.assertIn('AIOS_DB_APPROVAL_FILE', denied.stderr)
            self.assertEqual(denied.stdout, '')
            approval.write_text(json.dumps({'expires': time.time() + 60}))
            self.assert_silent_open(self.run_hook('db-destructive-guard.py', payload, env))
            approval.write_text(json.dumps({'expires': 1}))
            expired = self.run_hook('db-destructive-guard.py', payload, env)
            self.assertIn('BLOCKED by the destructive-DB safety hook', expired.stderr)
            self.assertEqual(expired.returncode, 2)
            self.assertFalse(approval.exists(), 'Expired approvals must be removed while the command remains blocked')
            for command in ('grep -rn "drop table" supabase/migrations/', 'psql -h localhost -c "drop table example_table;"'):
                self.assert_silent_open(self.run_hook('db-destructive-guard.py', json.dumps({'tool_name': 'Bash', 'tool_input': {'command': command}}), env))

    def test_rls_non_object_input_is_silent(self):
        for payload in ('[]', 'null', '"text"', '42', 'true'):
            with self.subTest(payload=payload):
                self.assert_silent_open(self.run_hook('rls-guard.py', payload))

    def test_database_command_detection_selftest_is_in_suite(self):
        result = subprocess.run([sys.executable, str(HERE / 'db-destructive-guard.py'), '--selftest'], text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(result.stderr, '')
        self.assertIn('38/38 passed', result.stdout)
        self.assertNotIn('FAIL', result.stdout)

    def assert_invalid_approval_denied(self, content):
        with tempfile.TemporaryDirectory() as temp:
            approval = Path(temp) / 'approval.json'
            approval.write_text(content)
            result = self.run_hook('db-destructive-guard.py', json.dumps({'tool_name': 'Bash', 'tool_input': {'command': 'supabase db push'}}), {'AIOS_DB_APPROVAL_FILE': str(approval)})
            self.assertIn('BLOCKED by the destructive-DB safety hook', result.stderr, 'Malformed approval must be a denial, never a hook-error allow')
            self.assertEqual(result.returncode, 2)
            self.assertEqual(result.stdout, '')

    def test_approval_quoted_expiry_denied(self):
        self.assert_invalid_approval_denied(json.dumps({'expires': str(time.time() + 60)}))

    def test_approval_array_denied(self):
        self.assert_invalid_approval_denied('[]')

    def test_approval_empty_object_denied(self):
        self.assert_invalid_approval_denied('{}')

    def test_approval_missing_field_denied(self):
        self.assert_invalid_approval_denied('{"note":"not an approval"}')

    def test_approval_non_json_denied(self):
        self.assert_invalid_approval_denied('not json')

    def test_approval_other_wrong_types_denied(self):
        for value in ('"text"', 'null', 'true', '{"expires":true}', '{"expires":null}', '{"expires":[]}', '{"expires":{}}', '{"expires":NaN}', '{"expires":Infinity}', '{"expires":-Infinity}', '{"expires":' + '9' * 400 + '}'):
            with self.subTest(approval=value):
                self.assert_invalid_approval_denied(value)

    def test_approval_boolean_is_invalid_even_before_epoch_one(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as temp:
            approval = Path(temp) / 'approval.json'
            approval.write_text('{"expires":true}')
            with patch.dict(os.environ, {'AIOS_DB_APPROVAL_FILE': str(approval)}):
                self.assertFalse(load('db-destructive-guard.py')._approval_valid(0), 'A boolean is never an approval timestamp, even when the expiry comparison would pass')

    def test_approval_numeric_expiry_boundary(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as temp:
            approval = Path(temp) / 'approval.json'
            with patch.dict(os.environ, {'AIOS_DB_APPROVAL_FILE': str(approval)}):
                guard = load('db-destructive-guard.py')
                approval.write_text('{"expires":100}')
                self.assertTrue(guard._approval_valid(100), 'A valid numeric expiry permits its exact boundary')
                self.assertFalse(guard._approval_valid(101), 'A valid numeric approval expires after its boundary')
                self.assertFalse(approval.exists())

    def test_approval_clock_failure_denies(self):
        self.assert_approval_evaluation_fault_denied('time.time = broken', time.time() + 60)

    def test_expired_approval_cleanup_failure_still_denies(self):
        self.assert_approval_evaluation_fault_denied('os.remove = broken', 1)

    def assert_approval_evaluation_fault_denied(self, fault, expires):
        with tempfile.TemporaryDirectory() as temp:
            approval = Path(temp) / 'approval.json'
            approval.write_text(json.dumps({'expires': expires}))
            code = "import os, time, runpy\ndef broken(*args):\n    raise RuntimeError('isolated approval fault')\n" + fault + "\nrunpy.run_path(" + repr(str(HERE / 'db-destructive-guard.py')) + ", run_name='__main__')\n"
            result = subprocess.run([sys.executable, '-c', code], input=json.dumps({'tool_name': 'Bash', 'tool_input': {'command': 'supabase db push'}}), text=True, capture_output=True, env={**os.environ, 'AIOS_DB_APPROVAL_FILE': str(approval)})
            self.assertIn('BLOCKED by the destructive-DB safety hook', result.stderr, 'Approval evaluation faults must deny, not reach the general hook fail-open wrapper')
            self.assertEqual(result.returncode, 2)
            self.assertEqual(result.stdout, '')
            self.assertTrue(approval.exists())

    def test_approval_over_24_hours_denied(self):
        self.assert_invalid_approval_denied(json.dumps({'expires': time.time() + 86460}))

    def test_approval_milliseconds_denied(self):
        self.assert_invalid_approval_denied(json.dumps({'expires': int(time.time() * 1000)}))

    def test_approval_maximum_window_boundary(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as temp:
            approval = Path(temp) / 'approval.json'
            with patch.dict(os.environ, {'AIOS_DB_APPROVAL_FILE': str(approval)}):
                guard = load('db-destructive-guard.py')
                approval.write_text('{"expires":86500}')
                self.assertTrue(guard._approval_valid(100), 'Exactly 24 hours ahead is allowed')
                approval.write_text('{"expires":86500.001}')
                self.assertFalse(guard._approval_valid(100), 'More than 24 hours ahead is never approval')

    def test_database_guard_is_unregistered(self):
        settings = json.loads((ROOT / '.claude/settings.json').read_text())
        self.assertNotIn('db-destructive-guard.py', json.dumps(settings))


if __name__ == '__main__':
    unittest.main()
