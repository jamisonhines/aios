import importlib.util
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'Operations/learning-scan'))
from ledger import parse_entries, FrictionEntry, latest_by_sig, index_rows, serialize_entry
from metrics import recurrence_rate, graduated_open_ratio

spec = importlib.util.spec_from_file_location('append_graduation', ROOT / 'Operations/scripts/friction-log-append.py')
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


class Graduation(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.log = self.root / 'friction-log.md'
        self.archive = self.root / 'archive'
        self.archive.mkdir()
        self.memory = self.root / 'memory'
        self.memory.mkdir()
        self.log.write_text('## Sig index\n\n| sig | total occurrences | latest status | latest entry id | latest date |\n|---|---|---|---|---|\n| alpha | 1 | open | L-2026-09-01-01 | 2026-09-01 |\n| beta | 3 | applied | L-2026-09-02-01 | 2026-09-02 |\n\n## Entries\n')
        (self.root / 'rule.md').write_text('rule')

    def decide(self, **kw):
        return app.decision(self.log, self.archive, root=self.root, memory_dir=self.memory,
                            sig='alpha', action='graduate', level='L1', home='rule.md',
                            note='fixed', source='test', date='2026-09-30', **kw)

    def test_graduate_preserves_total_and_updates_index_and_routing(self):
        e = self.decide()
        self.assertEqual((e.status, e.occurrences, e.routed), ('graduated', 1, 'L1: rule.md. fixed'))
        self.assertIn(f'| alpha | 1 | graduated | {e.id} | 2026-09-30 |', self.log.read_text())
        self.assertEqual(parse_entries(self.log.read_text())[0].signal, 'graduation-decision')

    def test_reject_preserves_total_and_reason(self):
        e = app.decision(self.log, self.archive, root=self.root, sig='beta', action='reject', note='one-off', source='test', date='2026-09-30')
        self.assertEqual((e.status, e.occurrences, e.routed), ('rejected', 3, 'one-off'))
        self.assertIn(f'| beta | 3 | rejected | {e.id} | 2026-09-30 |', self.log.read_text())

    def test_unknown_sig_is_error_and_writes_nothing(self):
        before = self.log.read_bytes()
        with self.assertRaisesRegex(ValueError, 'unknown sig: unknown'):
            app.decision(self.log, self.archive, root=self.root, sig='unknown', action='reject', note='why', source='test')
        self.assertEqual(self.log.read_bytes(), before)

    def test_each_home_kind_resolves(self):
        tasks = self.root / 'Operations/tasks/open'; tasks.mkdir(parents=True)
        (tasks / 'tsk-2026-09-30-001-fix.md').write_text('task')
        (self.memory / 'memory-rule.md').write_text('memory')
        for home in ['rule.md', str(self.root / 'rule.md'), 'memory-rule', 'tsk-2026-09-30-001']:
            with self.subTest(home=home):
                self.assertTrue(app.resolve_home(home, self.root, self.memory))
        with patch.dict('os.environ', {'HOME': str(self.root)}):
            self.assertTrue(app.resolve_home('~/rule.md', self.root, self.memory))

    def test_default_memory_home_derived_from_owner_home_and_vault_root(self):
        encoded = str(self.root.resolve()).replace('/', '-')
        owner_home = self.root / 'owner-home'
        memory = owner_home / '.claude/projects' / encoded / 'memory'
        memory.mkdir(parents=True)
        (memory / 'portable-rule.md').write_text('rule')
        with patch.object(Path, 'home', return_value=owner_home):
            self.assertTrue(app.resolve_home('portable-rule', self.root))
            self.assertFalse(app.resolve_home('missing-portable-rule', self.root))

    def test_each_missing_home_is_error_without_write(self):
        for home in ['missing.md', 'missing-memory', 'tsk-2026-09-30-999']:
            with self.subTest(home=home):
                before = self.log.read_bytes()
                with self.assertRaisesRegex(ValueError, 'unresolved home: ' + home):
                    app.decision(self.log, self.archive, root=self.root, memory_dir=self.memory, sig='alpha', action='graduate', level='L2', home=home, note='fix', source='test')
                self.assertEqual(self.log.read_bytes(), before)

    def test_empty_home_rejected_without_write(self):
        before = self.log.read_bytes()
        with self.assertRaisesRegex(ValueError, '^unresolved home: $'):
            app.decision(self.log, self.archive, root=self.root, memory_dir=self.memory,
                         sig='alpha', action='graduate', level='L1', home='',
                         note='fix', source='test')
        self.assertEqual(self.log.read_bytes(), before)

    def test_same_day_numeric_order_selects_100_over_99(self):
        older = FrictionEntry(id='L-2026-09-30-99', sig='alpha', status='open', occurrences=3)
        newer = FrictionEntry(id='L-2026-09-30-100', sig='alpha', status='graduated',
                              occurrences=3, signal='graduation-decision')
        entries = parse_entries(serialize_entry(older) + serialize_entry(newer))
        self.assertEqual(latest_by_sig(entries)[0].id, 'L-2026-09-30-100')
        self.assertEqual(graduated_open_ratio(entries), float('inf'))
        self.log.write_text(self.log.read_text().replace(
            '| alpha | 1 | open | L-2026-09-01-01 | 2026-09-01 |',
            '| alpha | 3 | open | L-2026-09-30-99 | 2026-09-30 |'))
        updated = app.update_index(self.log.read_text(), [newer], entries)
        self.assertEqual(index_rows(updated)['alpha'][2:4], ['graduated', 'L-2026-09-30-100'])

    def unsafe_sources(self):
        return ['test · occurrences: 99', 'test · status: open',
                'test - occurrences: 99', 'test - **status:** open',
                'test - **OCCURRENCES:** 99',
                *('test' + sep + field
                  for sep in ['\n', '\r', '\r\n', '\v', '\f', '\x1c', '\x1d', '\x1e', '\x85', '\u2028', '\u2029']
                  for field in ['- status: open · occurrences: 99', 'status: open', 'occurrences: 99'])]

    def test_decision_source_injection_rejected_without_write(self):
        for action in ['graduate', 'reject']:
            for source in self.unsafe_sources():
                with self.subTest(action=action, source=source):
                    before = self.log.read_bytes()
                    with self.assertRaisesRegex(ValueError, 'source must be single-line text without metadata delimiters'):
                        app.decision(self.log, self.archive, root=self.root, sig='alpha',
                                     action=action, level='L1', home='rule.md', note='fix', source=source)
                    self.assertEqual(self.log.read_bytes(), before)

    def test_batch_source_injection_rejected_without_write(self):
        file = self.batch('| alpha | graduate | L1 | rule.md | fix |\n| beta | reject | - | - | why |')
        for source in self.unsafe_sources():
            with self.subTest(source=source):
                before = self.log.read_bytes()
                with self.assertRaisesRegex(ValueError, 'source must be single-line text without metadata delimiters'):
                    app.apply_batch(self.log, self.archive, file, root=self.root, source=source)
                self.assertEqual(self.log.read_bytes(), before)

    def test_append_source_injection_rejected_without_write(self):
        for source in self.unsafe_sources():
            with self.subTest(source=source):
                before = self.log.read_bytes()
                with self.assertRaisesRegex(ValueError, 'source must be single-line text without metadata delimiters'):
                    app.append(self.log, self.archive, sig='alpha', type='bug', what='again',
                               lesson='fix', source=source, date='2026-09-30')
                self.assertEqual(self.log.read_bytes(), before)

    def test_cli_rejects_source_metadata_injection(self):
        base = [sys.executable, str(ROOT / 'Operations/scripts/friction-log-append.py'),
                '--root', str(self.root), '--log', str(self.log), '--archive-dir', str(self.archive)]
        file = self.batch('| alpha | graduate | L1 | rule.md | fix |')
        for args in [['--graduate', '--sig', 'alpha', '--level', 'L1', '--home', 'rule.md', '--note', 'fix'],
                     ['--reject', '--sig', 'alpha', '--note', 'why'], ['--apply-batch', str(file)]]:
            with self.subTest(args=args):
                before = self.log.read_bytes()
                result = subprocess.run(base + args + ['--source', 'test · status: open'],
                                        capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0, 'unsafe source accepted by CLI')
                self.assertIn('source must be single-line text without metadata delimiters', result.stderr)
                self.assertEqual(self.log.read_bytes(), before)

    def test_safe_source_roundtrip_preserves_status_count_metrics_and_next_append(self):
        source = '[[log]] - ordinary prose; source: https://example.test/a:b'
        for action in ['graduate', 'reject']:
            with self.subTest(action=action):
                returned = app.decision(self.log, self.archive, root=self.root, sig='alpha',
                                        action=action, level='L1', home='rule.md', note='fix',
                                        source=source, date='2026-09-30')
                parsed = parse_entries(self.log.read_text())[-1]
                self.assertEqual((parsed.source, parsed.status, parsed.occurrences),
                                 (source, returned.status, returned.occurrences))
                self.assertEqual(index_rows(self.log.read_text())['alpha'][1:3],
                                 [str(parsed.occurrences), parsed.status])
        entries = parse_entries(self.log.read_text())
        self.assertEqual(recurrence_rate(entries), 0)
        self.assertEqual(graduated_open_ratio(entries), 0)
        self.decide()
        self.assertEqual(graduated_open_ratio(parse_entries(self.log.read_text())), float('inf'))
        appended = app.append(self.log, self.archive, sig='alpha', type='bug', what='again',
                              lesson='fix', source=source, date='2026-09-30')
        parsed = parse_entries(self.log.read_text())[-1]
        self.assertEqual((appended.status, appended.occurrences), ('reopened', 2))
        self.assertEqual((parsed.status, parsed.occurrences), ('reopened', 2))

    def text_boundaries(self):
        return ['\u2028', '\u2029', '\x85', '\v', '\f', '\r', '\x1c', '\x1d', '\x1e']

    def other_controls(self):
        # Non-line controls, including NUL, TAB, DEL, C1, format and surrogate.
        return ['\x00', '\t', '\x07', '\x7f', '\x80', '\x9f', '\u200b', '\ud800']

    def assert_unsafe_append_field(self, field, chars):
        for char in chars:
            with self.subTest(field=field, char=ascii(char)):
                before = self.log.read_bytes()
                kwargs = dict(sig='alpha', type='bug', what='safe', lesson='safe', source='safe', date='2026-09-30')
                kwargs[field] = 'safe' + char + 'status: open'
                message = ('source must be single-line text without metadata delimiters' if field == 'source'
                           else field + ' must be single-line text without control characters')
                with self.assertRaisesRegex(ValueError, message):
                    app.append(self.log, self.archive, **kwargs)
                self.assertEqual(self.log.read_bytes(), before)

    def test_what_rejects_all_line_boundaries_and_controls(self):
        self.assert_unsafe_append_field('what', self.text_boundaries() + self.other_controls())

    def test_lesson_rejects_all_line_boundaries_and_controls(self):
        self.assert_unsafe_append_field('lesson', self.text_boundaries() + self.other_controls())

    def test_source_rejects_all_line_boundaries_and_controls(self):
        self.assert_unsafe_append_field('source', self.text_boundaries() + self.other_controls())

    def test_note_rejects_all_line_boundaries_and_controls(self):
        for action in ['graduate', 'reject']:
            for char in self.text_boundaries() + self.other_controls():
                with self.subTest(action=action, char=ascii(char)):
                    before = self.log.read_bytes()
                    with self.assertRaisesRegex(ValueError, 'note must be single-line text without control characters'):
                        app.decision(self.log, self.archive, root=self.root, sig='alpha', action=action,
                                     level='L1', home='rule.md', note='fixed' + char + 'status: open', source='safe')
                    self.assertEqual(self.log.read_bytes(), before)

    def test_home_rejects_existing_paths_with_line_boundaries_or_controls(self):
        for char in self.text_boundaries() + self.other_controls():
            with self.subTest(char=ascii(char)):
                home = 'rule' + char + '.md'
                # The real resolver would otherwise accept these existing paths.
                if char not in ['\x00', '\ud800']:
                    (self.root / home).write_text('existing rule')
                before = self.log.read_bytes()
                with self.assertRaisesRegex(ValueError, 'home must be single-line text without control characters'):
                    app.decision(self.log, self.archive, root=self.root, sig='alpha', action='graduate',
                                 level='L1', home=home, note='safe', source='safe')
                self.assertEqual(self.log.read_bytes(), before)

    def test_batch_rejects_unsafe_note_home_and_source_before_any_write(self):
        for char in self.text_boundaries() + self.other_controls():
            for field in ['note', 'home', 'source']:
                with self.subTest(field=field, char=ascii(char)):
                    row = {'note': 'fix', 'home': 'rule.md'}
                    source = 'safe'
                    if field == 'source': source += char + 'plain text'
                    else: row[field] += char + 'plain text'
                    # Surrogates are deliberately written as UTF8 with surrogatepass:
                    # invalid text decoding must also reject without writing.
                    file = self.batch('| alpha | graduate | L1 | rule.md | good |')
                    file.write_bytes(('<!-- batch:start -->\n| sig | action | level | home | note |\n|---|---|---|---|---|\n'
                                      '| alpha | graduate | L1 | rule.md | good |\n'
                                      f"| beta | graduate | L1 | {row['home']} | {row['note']} |\n<!-- batch:end -->").encode('utf-8', errors='surrogatepass'))
                    before = self.log.read_bytes()
                    with self.assertRaises((ValueError, UnicodeError)):
                        app.apply_batch(self.log, self.archive, file, root=self.root, source=source)
                    self.assertEqual(self.log.read_bytes(), before)

    def test_batch_does_not_strip_trailing_controls_from_queued_fields(self):
        for field in ['note', 'home']:
            row = dict(note='queued', home='missing.md')
            row[field] += '\t'
            file = self.batch(f"| pending | queued | L1 | {row['home']} | {row['note']} |")
            before = self.log.read_bytes()
            with self.assertRaisesRegex(ValueError, field + ' must be single-line text without control characters'):
                app.apply_batch(self.log, self.archive, file, root=self.root, source='safe')
            self.assertEqual(self.log.read_bytes(), before)

    def test_batch_queued_only_validates_source(self):
        file = self.batch('| pending | queued | L1 | missing.md | later |')
        before = self.log.read_bytes()
        with self.assertRaisesRegex(ValueError, 'source must be single-line text without metadata delimiters'):
            app.apply_batch(self.log, self.archive, file, root=self.root, source='safe\x00text')
        self.assertEqual(self.log.read_bytes(), before)

    def test_batch_rows_rejects_unsafe_queued_note(self):
        file = self.batch('| pending | queued | L1 | missing.md | later\u2028status: open |')
        with self.assertRaisesRegex(ValueError, 'note must be single-line text without control characters'):
            app.batch_rows(file)

    def test_batch_accepts_structural_crlf_and_safe_unicode_text(self):
        file = self.batch('| alpha | graduate | L1 | rule.md | ελληνικό κείμενο |')
        file.write_bytes(file.read_bytes().replace(b'\n', b'\r\n'))
        lines = app.apply_batch(self.log, self.archive, file, root=self.root, source='ελληνική πηγή')
        self.assertEqual(len(lines), 1)
        record = parse_entries(self.log.read_text())[0]
        self.assertEqual((record.lesson, record.source, record.status, record.occurrences),
                         ('ελληνικό κείμενο', 'ελληνική πηγή', 'graduated', 1))

    def test_cli_rejects_unicode_note_injection_without_write(self):
        base = [sys.executable, str(ROOT / 'Operations/scripts/friction-log-append.py'), '--root', str(self.root),
                '--log', str(self.log), '--archive-dir', str(self.archive), '--sig', 'alpha', '--source', 'safe']
        for action in ['--graduate', '--reject']:
            for char in self.text_boundaries():
                with self.subTest(action=action, char=ascii(char)):
                    args = [action, '--note', 'fixed' + char + '- status: open · occurrences: 99']
                    if action == '--graduate': args += ['--level', 'L1', '--home', 'rule.md']
                    before = self.log.read_bytes()
                    result = subprocess.run(base + args, capture_output=True, text=True)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn('note must be single-line text without control characters', result.stderr)
                    self.assertEqual(self.log.read_bytes(), before)

    def test_reopen_after_graduation(self):
        self.decide()
        e = app.append(self.log, self.archive, sig='alpha', type='bug', what='again', lesson='fix', source='test', date='2026-09-30')
        self.assertEqual((e.status, e.occurrences), ('reopened', 2))
        self.assertIn(f'| alpha | 2 | reopened | {e.id} |', self.log.read_text())

    def batch(self, rows):
        file = self.root / 'batch.md'
        file.write_text('<!-- batch:start -->\n| sig | action | level | home | note |\n|---|---|---|---|---|\n' + rows + '\n<!-- batch:end -->')
        return file

    def apply(self, file):
        return app.apply_batch(self.log, self.archive, file, root=self.root, memory_dir=self.memory, source='batch-test', date='2026-09-30')

    def test_batch_all_or_nothing(self):
        file = self.batch('| alpha | graduate | L1 | rule.md | fix |\n| beta | graduate | L2 | missing.md | fix |')
        before = self.log.read_bytes()
        with self.assertRaisesRegex(ValueError, 'unresolved home: missing.md'):
            self.apply(file)
        self.assertEqual(self.log.read_bytes(), before)

    def test_batch_idempotent_skips_queued_and_prints_every_row(self):
        self.log.write_text(self.log.read_text().replace('\n## Entries',
            '| pending | 4 | open | L-2026-09-03-01 | 2026-09-03 |\n\n## Entries'))
        file = self.batch('| alpha | graduate | L1 | rule.md | fix |\n| beta | reject | - | - | why |\n| pending | queued | L1 | missing.md | queued |')
        lines = self.apply(file)
        self.assertEqual(len(lines), 3)
        self.assertIn('pending: skipped queued', lines)
        before = self.log.read_bytes()
        lines = self.apply(file)
        self.assertIn('alpha: skipped already graduated', lines)
        self.assertIn('beta: skipped already rejected', lines)
        self.assertEqual(self.log.read_bytes(), before)
        self.assertEqual(len(parse_entries(self.log.read_text())), 2)

    def test_batch_rejects_bad_action_shape_and_markers(self):
        for rows in ['| alpha | typo | - | - | why |', '| alpha | reject | - | - |', '| alpha | graduate | L4 | rule.md | why |']:
            file = self.batch(rows)
            before = self.log.read_bytes()
            with self.assertRaises(ValueError): self.apply(file)
            self.assertEqual(self.log.read_bytes(), before)
        file.write_text('no markers')
        with self.assertRaisesRegex(ValueError, 'batch markers'): self.apply(file)

    def test_allocator_uses_archives_and_crosses_99(self):
        (self.archive / 'friction-log-archive-test.md').write_text('### L-2026-09-30-99 · sig:alpha\n- status: open · occurrences: 1\n')
        first = self.decide()
        second = app.decision(self.log, self.archive, root=self.root, sig='alpha', action='reject', note='why', source='test', date='2026-09-30')
        self.assertEqual((first.id, second.id), ('L-2026-09-30-100', 'L-2026-09-30-101'))
        self.assertIn('| alpha | 1 | rejected | L-2026-09-30-101 |', self.log.read_text())

    def test_cli_modes_and_injectable_paths(self):
        base = [sys.executable, str(ROOT / 'Operations/scripts/friction-log-append.py'), '--root', str(self.root), '--log', str(self.log), '--archive-dir', str(self.archive)]
        for args in [['--graduate', '--sig', 'alpha', '--level', 'L1', '--home', 'rule.md', '--note', 'fix', '--source', 'cli'], ['--reject', '--sig', 'beta', '--note', 'why', '--source', 'cli'], ['--apply-batch', str(self.batch('| alpha | graduate | L1 | rule.md | fix |'))]]:
            result = subprocess.run(base + args, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue(result.stdout.strip())
        before = self.log.read_bytes()
        result = subprocess.run(base + ['--graduate', '--sig', 'alpha', '--home', 'rule.md', '--note', 'x', '--source', 'x'], capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('level must be L1, L2 or L3', result.stderr)
        self.assertEqual(self.log.read_bytes(), before)

    def test_metrics_decisions_not_recurrences_or_extra_ratio_entries(self):
        original = [FrictionEntry(id='L-2026-09-01-01', sig='alpha'), FrictionEntry(id='L-2026-09-02-01', sig='beta', occurrences=3)]
        self.decide()
        decision = parse_entries(self.log.read_text())[0]
        after = original + [decision]
        self.assertEqual(recurrence_rate(original), .5)
        self.assertEqual(recurrence_rate(after), .5)
        self.assertEqual(graduated_open_ratio(after), 1)
        self.assertEqual(graduated_open_ratio(after + [FrictionEntry(id='L-2026-09-30-02', sig='alpha', status='graduated', occurrences=1, signal='graduation-decision')]), 1)

    def test_metrics_index_only_decisions_use_total_not_record_count(self):
        entries = [FrictionEntry(id='L-2026-09-30-01', sig='once', occurrences=1, signal='graduation-decision'),
                   FrictionEntry(id='L-2026-09-30-02', sig='once', occurrences=1, signal='graduation-decision'),
                   FrictionEntry(id='L-2026-09-30-03', sig='repeat', occurrences=3, signal='graduation-decision')]
        self.assertEqual(recurrence_rate(entries), .5)

    def test_graduation_check_threshold_order_statuses_and_exit(self):
        self.log.write_text('## Sig index\n| sig | total occurrences | latest status | latest entry id | latest date |\n|---|---|---|---|---|\n| new | 3 | open | L-2026-09-02-01 | 2026-09-02 |\n| old | 4 | reopened | L-2026-09-01-01 | 2026-09-01 |\n| done | 9 | graduated | L-2026-09-01-02 | 2026-09-01 |\n| no | 9 | rejected | L-2026-09-01-03 | 2026-09-01 |\n')
        cmd = [sys.executable, str(ROOT / 'Operations/learning-scan/graduation_check.py'), '--log', str(self.log)]
        result = subprocess.run(cmd, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, 'Graduation: 2 sig(s) at 3+ occurrences not graduated or rejected\nold (4x, reopened, last 2026-09-01)\nnew (3x, open, last 2026-09-02)\n')
        result = subprocess.run(cmd + ['--threshold', '4'], capture_output=True, text=True)
        self.assertEqual(result.stdout, 'Graduation: 1 sig(s) at 4+ occurrences not graduated or rejected\nold (4x, reopened, last 2026-09-01)\n')
        result = subprocess.run(cmd + ['--threshold', '5'], capture_output=True, text=True)
        self.assertEqual(result.stdout, 'Graduation: every sig at 5+ is graduated or rejected\n')
        self.assertEqual(result.returncode, 0)


if __name__ == '__main__':
    unittest.main()
