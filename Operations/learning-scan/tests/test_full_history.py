import importlib.util
import os
import subprocess
import sys
import tempfile
from unittest.mock import patch
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "Operations/learning-scan"))
from ledger import (parse_entries, merge_entries, coverage, latest_by_sig, anomalies,
                    swallowed_headings, malformed_sig_lines)
from metrics import recurrence_rate, graduated_open_ratio
from consolidate import run_consolidation
from review_queue import build_report
import scan
import lsconfig

spec = importlib.util.spec_from_file_location("friction_append", ROOT / "Operations/scripts/friction-log-append.py")
append_module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(append_module)


def entry(heading, status="open", occurrences=1):
    return f"{heading}\n- status: {status} · occurrences: {occurrences} · source: [[log]] · type: bug · signal: session-friction · flag: none\n- what: example\n- lesson: fix\n- routed:\n- proven: pending\n"


class FullHistory(unittest.TestCase):
    def test_all_heading_shapes_notes_and_coverage(self):
        text = "\n".join([
            entry("### L-2026-09-01-01 · sig:dot"),
            entry("### L-2026-09-01-02 - sig:hyphen (RECURRENCE, see [[note]])"),
            entry("### F-2026-09-01-03 · sig:f-dot"),
            entry("### F-2026-09-01-04 - sig:f-hyphen (repeat)"),
            entry("### L-2026-09-01-05: A Title"),
            entry("### 2026-09-01 · Bare Title"),
            entry("### 2026-09-02 - Another Title"),
            "### F-2026-09-01-03 recurrence note (2026-09-03)\n- status: rejected\n- lesson: do not overwrite\n",
        ])
        got = parse_entries(text)
        self.assertEqual(len(got), 7)
        self.assertEqual([e.sig for e in got[:4]], ["dot", "hyphen", "f-dot", "f-hyphen"])
        self.assertEqual(got[4].sig, "nosig-a-title")
        self.assertEqual(got[5].id, "D-2026-09-01-bare-title")
        self.assertEqual(got[2].status, "open")
        self.assertEqual(coverage(text), [])
        self.assertEqual(coverage("### L-2026-09-01-09"), ["### L-2026-09-01-09"])

    def test_metadata_legacy_body_split_and_collisions(self):
        text = (entry("### L-2026-09-01-01 - sig:UPPER-Sig", "applied", 2).replace(" · occurrences:", " - occurrences:").replace(" · source:", " - source:")
                + "\n" + entry("### L-2026-09-01-02 · sig:heading", "open").replace("- status: open", "- **status:** **reopened**")
                + "\n" + entry("### F-2026-09-01-06 · sig:legacy", "REOPENED 2026-09-04")
                + "\n" + entry("### L-2026-09-01-03 · sig:protected", "reopened", 6) + "- sig: `wrong`\n- occurrences: 9\n"
                + "\n## 2026-08-31 - Batch\n- sig: `first`\n- occurrences: 3 (note)\n- sig: `second`\n- occurrences: 2\n")
        got = parse_entries(text)
        self.assertEqual([e.sig for e in got], ["upper-sig", "heading", "legacy", "protected", "wrong", "first", "second"])
        self.assertEqual([(e.status, e.occurrences) for e in got[:3]], [("applied", 2), ("reopened", 1), ("reopened", 1)])
        # A nested body sig under a REAL heading sig splits into its own entry
        # (same id, shared block) instead of being dropped, and neither side leaks
        # into the other: the nested lesson's explicit occurrences (9) must not land
        # on the parent (which keeps its own 6, reopened), and the parent's fields
        # must not be inherited as the nested lesson's defaults (it has no status
        # line of its own, so it stays the dataclass default "open", not "reopened").
        protected, wrong = got[3], got[4]
        self.assertEqual(protected.id, wrong.id)
        self.assertEqual((protected.status, protected.occurrences), ("reopened", 6))
        self.assertEqual((wrong.status, wrong.occurrences), ("open", 9))
        self.assertEqual([e.occurrences for e in got[-2:]], [3, 2])
        self.assertEqual(anomalies(got)["id_collisions"], 2)
        self.assertEqual(len(anomalies(got)["status"]), 0)
        self.assertEqual(len(anomalies(got)["sig"]), 0)
        bad = parse_entries(entry("### F-2026-09-01-04 · sig:okay", "unrecognizable"))
        self.assertEqual(len(anomalies(bad)["status"]), 1)

    def test_bold_body_sig_and_occurrences_lines_are_read(self):
        text = ("### 2026-09-10 - A percentage reported without its denominator\n"
                "- **sig:** margin-denominator-unstated\n"
                "- **occurrences:** 1\n"
                "- **status:** applied\n"
                "- what: prose\n")
        got = parse_entries(text)
        self.assertEqual(len(got), 1)
        self.assertEqual(got[0].sig, "margin-denominator-unstated")
        self.assertEqual(got[0].occurrences, 1)
        self.assertEqual(got[0].status, "applied")
        self.assertEqual(got[0].id, "D-2026-09-10-a-percentage-reported-without-its-denominator")
        recurring = ("### 2026-09-10 - The Bash cwd silently reset\n"
                     "- **sig:** run-project-commands-in-a-subshell\n"
                     "- **occurrences:** 6\n"
                     "- **status:** reopened\n")
        got2 = parse_entries(recurring)
        self.assertEqual(got2[0].occurrences, 6)

    def test_inline_sig_block_splits_into_one_entry_per_lesson(self):
        text = ("### 2026-08-22 · participant-forms build (Tasks 1-11)\n\n"
                "- **what:** a. **routed to:** fixed. `sig: vacuous-migration-test-regression` (occurrence 4, reopened).\n\n"
                "- **what:** b. **routed to:** noted. `sig: permissive-test-double-hides-defect` (occurrence 3).\n\n"
                "### 2026-08-23 · unrelated next block\n"
                "- status: open · occurrences: 1 · source: [[x]] · type: bug · signal: session-friction · flag: none\n"
                "- what: y\n- lesson: z\n- routed:\n- proven: pending\n")
        got = parse_entries(text)
        by_sig = {e.sig: e for e in got}
        self.assertEqual(by_sig["vacuous-migration-test-regression"].occurrences, 4)
        self.assertEqual(by_sig["vacuous-migration-test-regression"].status, "reopened")
        self.assertEqual(by_sig["permissive-test-double-hides-defect"].occurrences, 3)
        self.assertEqual(by_sig["permissive-test-double-hides-defect"].status, "applied")
        # both split lessons share the block's synthetic id (an id collision, by design)
        self.assertEqual(by_sig["vacuous-migration-test-regression"].id,
                         by_sig["permissive-test-double-hides-defect"].id)
        self.assertEqual(anomalies(got)["id_collisions"], 1)
        # the next real heading is untouched and still parses as its own entry
        self.assertEqual(len(got), 3)
        self.assertEqual(coverage(text), [])

    def test_inline_block_ends_at_a_canonical_entry_heading_not_only_a_date_title_or_legacy(self):
        # RG2-1: the real archive shape is an inline-sig block immediately FOLLOWED by
        # an ordinary `### L-...` entry, with no intervening date-title or `## ` line.
        # Bounding the block only at those two shapes swallows the canonical entry
        # whole and it never becomes an entry at all.
        text = ("### 2026-08-22 · participant-forms build (Tasks 1-11)\n\n"
                "- **what:** a. **routed to:** fixed. `sig: vacuous-migration-test-regression` (occurrence 4, reopened).\n\n"
                + entry("### L-2026-08-29-01 · sig:hand-enumerated-git-state-truncated-the-real-picture"))
        got = parse_entries(text)
        ids_sigs = {(e.id, e.sig) for e in got}
        self.assertIn(("L-2026-08-29-01", "hand-enumerated-git-state-truncated-the-real-picture"), ids_sigs)
        self.assertIn("vacuous-migration-test-regression", {e.sig for e in got})
        self.assertEqual(len(got), 2)
        # coverage() cannot see this class of loss (it only checks the raw text for
        # unparseable heading SHAPES, not for a heading a different code path deleted);
        # swallowed_headings() is the diagnostic built to see it, and must read 0 here.
        self.assertEqual(coverage(text), [])
        self.assertEqual(swallowed_headings(text), 0)

    def test_malformed_sig_line_is_counted_not_silently_dropped(self):
        text = ("### L-2026-09-07-09 - sig:close-protocol-flips-the-claim\n"
                "- note: a false YES (see\n"
                "  sig:session-name-reuse-makes-liveness-checks-lie). Only the transcript could settle it, and it did, on\n"
                "  2026-09-16.\n")
        self.assertEqual(malformed_sig_lines(text), 1)
        self.assertEqual(malformed_sig_lines("- sig: real-kebab-sig\n"), 0)

    def test_wrapped_prose_line_starting_with_sig_colon_is_not_a_declaration(self):
        # Real shape from the archive: a note paragraph wraps mid-sentence onto a line
        # that happens to start with "sig:" while cross-referencing another entry.
        text = (entry("### L-2026-09-07-09 - sig:close-protocol-flips-the-claim") +
                "\n- note: a false YES (see\n"
                "  sig:session-name-reuse-makes-liveness-checks-lie). Only the transcript could settle it, and it did, on\n"
                "  2026-09-16.\n")
        got = parse_entries(text)
        self.assertEqual(len(got), 1)
        self.assertEqual(got[0].sig, "close-protocol-flips-the-claim")
        self.assertEqual(len(anomalies(got)["sig"]), 0)

    def test_overlap_latest_and_metrics_per_sig(self):
        archive = parse_entries(entry("### L-2026-09-01-01 · sig:repeat", "applied") + "\n" + entry("### F-2026-09-02-01 · sig:repeat"))
        live = parse_entries(entry("### L-2026-09-01-01 · sig:repeat", "graduated") + "\n" + entry("### L-2026-09-03-01 · sig:solo", "open"))
        merged = merge_entries(live, [archive])
        self.assertEqual(len(merged), 3)
        self.assertEqual(next(e.status for e in merged if e.id == "L-2026-09-01-01"), "graduated")
        self.assertEqual(recurrence_rate(merged), .5)
        self.assertEqual(graduated_open_ratio(merged), 0)
        self.assertEqual(len(latest_by_sig(merged)), 2)
        collided = merge_entries(live + parse_entries(entry("### L-2026-09-01-01 · sig:distinct")), [archive])
        self.assertEqual({e.sig for e in collided}, {"repeat", "solo", "distinct"})
        self.assertEqual(anomalies(collided)["id_collisions"], 1)
        report = build_report([], [], [], {"recurrence_rate": .5, "recurrence_numerator": 1,
            "recurrence_denominator": 2, "graduated_open_ratio": 0, "lessons_active": 0}, "2026-09-03")
        self.assertIn("1 of 2 sigs", report)

    def test_scanner_reads_future_archives_and_live_wins(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            archive = root / "archive"; archive.mkdir()
            (archive / "friction-log-archive-2026-09-25.md").write_text(entry("### L-2026-09-01-01 · sig:shared", "graduated"))
            (archive / "friction-log-archive-2027-01-01.md").write_text(entry("### F-2027-01-01-01 - sig:future"))
            live = root / "friction-log.md"
            live.write_text(entry("### L-2026-09-01-01 · sig:shared", "reopened") + "\n" + entry("### L-2026-09-02-02 · sig:shared", "reopened") + "\n" + entry("### L-2026-09-03-03 · sig:once", "open", 2))
            originals = (lsconfig.FRICTION_LOG, lsconfig.ARCHIVE_DIR, lsconfig.SCANS_DIR,
                         lsconfig.RND_DIR, lsconfig.ENGAGEMENT_LOG, lsconfig.LESSONS)
            try:
                lsconfig.FRICTION_LOG, lsconfig.ARCHIVE_DIR = live, archive
                lsconfig.SCANS_DIR, lsconfig.RND_DIR = root / "scans", root / "rnd"
                lsconfig.ENGAGEMENT_LOG, lsconfig.LESSONS = root / "engagement", root / "lessons"
                _, result = scan.run("2027-01-02")
                self.assertEqual([e.sig for e in result["reopened"]], ["shared"])
                self.assertEqual(result["metrics"]["recurrence_denominator"], 3)
                self.assertEqual(result["metrics"]["recurrence_numerator"], 2)
                report = (root / "scans/2027-01-02-review-queue.md").read_text()
                self.assertIn("(2 of 3 sigs)", report)
                self.assertIn("`shared` (L-2026-09-02-02,", report)
                self.assertRegex(report, r"(?m)^generated: \d{4}-\d{2}-\d{2}T", "scanner timestamps queue")
            finally:
                (lsconfig.FRICTION_LOG, lsconfig.ARCHIVE_DIR, lsconfig.SCANS_DIR,
                 lsconfig.RND_DIR, lsconfig.ENGAGEMENT_LOG, lsconfig.LESSONS) = originals

    def test_consolidation_never_includes_archive(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "friction-log.md"
            prompt = Path(d) / "prompt"
            text = entry("### L-2026-09-01-01 · sig:live")
            path.write_text(text)
            prompt.write_text("rewrite")
            archive = Path(d) / "archive"; archive.mkdir()
            archived = archive / "friction-log-archive-2026-09-01.md"
            archived.write_text(entry("### F-2026-08-01-01 · sig:archive-only"))
            def runner(full, *_):
                self.assertNotIn("archive-only", full)
                return text
            applied, _ = run_consolidation(path, prompt, "claude", runner=runner)
            self.assertTrue(applied)
            self.assertNotIn("archive-only", path.read_text())
            self.assertIn("archive-only", archived.read_text())

    def test_append_live_only_number_reopen_index_atomic_and_refuse_bad_sig(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); log = root / "friction-log.md"; archive = root / "archive"; archive.mkdir()
            log.write_text("## Sig index\n\n| sig | total occurrences | latest status | latest entry id | latest date |\n|---|---|---|---|---|\n| prior | 2 | graduated | L-2026-09-01-02 | 2026-09-01 |\n\n## Entries\n" + entry("### L-2026-09-01-02 · sig:prior", "graduated", 2))
            (archive / "friction-log-archive-2026-09-01.md").write_text(entry("### F-2026-09-01-03 - sig:archive-only"))
            args = dict(sig="prior", type="bug", what="broken", lesson="fix", source="[[test]]", date="2026-09-01")
            result = append_module.append(log, archive, **args)
            self.assertEqual((result.id, result.status, result.occurrences), ("L-2026-09-01-04", "reopened", 3))
            self.assertEqual(len(parse_entries(log.read_text())), 2)
            self.assertIn("| prior | 3 | reopened | L-2026-09-01-04 |", log.read_text())
            self.assertNotIn("### F-2026-09-01-03", log.read_text())
            before = log.read_bytes()
            with self.assertRaises(ValueError):
                append_module.append(log, archive, **{**args, "sig": "Bad Sig"})
            self.assertEqual(log.read_bytes(), before)
            new = append_module.append(log, archive, sig="archive-only", type="sustain",
                                       what="new", lesson="keep", source="[[test]]", date="2026-09-01")
            self.assertEqual((new.id, new.occurrences), ("L-2026-09-01-05", 2))
            self.assertIn("| archive-only | 2 | open | L-2026-09-01-05 |", log.read_text())
            self.assertLess(log.read_text().index("| archive-only |"), log.read_text().index("| prior |"))

    def test_append_preserves_the_logs_existing_file_mode(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); log = root / "friction-log.md"; archive = root / "archive"; archive.mkdir()
            log.write_text("## Sig index\n\n| sig | total occurrences | latest status | latest entry id | latest date |\n|---|---|---|---|---|\n\n## Entries\n")
            os.chmod(log, 0o644)
            before_mode = os.stat(log).st_mode
            append_module.append(log, archive, sig="mode-check", type="bug", what="x", lesson="y", source="z", date="2026-09-01")
            self.assertEqual(os.stat(log).st_mode, before_mode)

    def test_append_reopened_recurrence_stays_reopened(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); log = root / "friction-log.md"; archive = root / "archive"; archive.mkdir()
            log.write_text("## Sig index\n\n| sig | total occurrences | latest status | latest entry id | latest date |\n|---|---|---|---|---|\n\n## Entries\n"
                + entry("### L-2026-09-01-01 · sig:already-reopened", "reopened", 4))
            args = dict(type="bug", what="x", lesson="y", source="z", date="2026-09-02")
            result = append_module.append(log, archive, sig="already-reopened", **args)
            self.assertEqual((result.occurrences, result.status), (5, "reopened"))
            self.assertIn("| already-reopened | 5 | reopened |", log.read_text())

    def test_append_index_only_and_applied_hyphen_and_latest_status(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); log = root / "friction-log.md"; archive = root / "archive"; archive.mkdir()
            log.write_text("## Sig index\n\n| sig | total occurrences | latest status | latest entry id | latest date |\n|---|---|---|---|---|\n| index-only | 7 | applied | D-2026-08-01-old | 2026-08-01 |\n\n## Entries\n")
            archived = archive / "friction-log-archive-2026-09-01.md"
            archived.write_text(entry("### L-2026-07-01-01 · sig:hyphen", "open", 2) + "\n"
                + entry("### L-2026-08-01-01 - sig:hyphen", "applied", 3).replace(" · occurrences:", " - occurrences:"))
            original = archived.read_bytes()
            args = dict(type="bug", what="x", lesson="y", source="z", date="2026-09-01")
            first = append_module.append(log, archive, sig="index-only", **args)
            self.assertEqual((first.occurrences, first.status), (8, "reopened"))
            second = append_module.append(log, archive, sig="hyphen", **args)
            self.assertEqual((second.occurrences, second.status), (4, "reopened"))
            self.assertEqual(archived.read_bytes(), original)

    def test_append_uses_atomic_replace_and_lock_timeout(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); log = root / "friction-log.md"; archive = root / "archive"; archive.mkdir()
            log.write_text("## Sig index\n\n| sig | total occurrences | latest status | latest entry id | latest date |\n|---|---|---|---|---|\n\n## Entries\n")
            replace = append_module.os.replace
            def verify_atomic(source, dest):
                self.assertNotEqual(str(source), str(dest))
                self.assertTrue(Path(source).exists())
                self.assertEqual(Path(dest), log)
                replace(source, dest)
            with patch.object(append_module.os, "replace", side_effect=verify_atomic) as replaced:
                append_module.append(log, archive, sig="first", type="bug", what="x", lesson="y", source="z", date="2026-09-01")
                replaced.assert_called_once()
            lock = log.with_name(log.name + ".lock")
            original_bytes = log.read_bytes()
            held = subprocess.Popen([sys.executable, "-c", "import fcntl,sys,time; f=open(sys.argv[1],'a+b'); fcntl.flock(f,fcntl.LOCK_EX); print('held',flush=True); time.sleep(2)", str(lock)], stdout=subprocess.PIPE, text=True)
            try:
                self.assertEqual(held.stdout.readline().strip(), "held")
                with self.assertRaisesRegex(TimeoutError, "lock timed out"):
                    with append_module.exclusive_lock(log, timeout=0.05):
                        pass
                real_lock = append_module.exclusive_lock
                with patch.object(append_module, "exclusive_lock", side_effect=lambda p: real_lock(p, timeout=0.05)):
                    with self.assertRaisesRegex(TimeoutError, "lock timed out"):
                        append_module.append(log, archive, sig="blocked", type="bug", what="x", lesson="y", source="z", date="2026-09-01")
                self.assertEqual(log.read_bytes(), original_bytes)
            finally:
                held.terminate(); held.wait()

    def test_two_concurrent_appends_both_land(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d); log = root / "friction-log.md"; archive = root / "archive"; archive.mkdir()
            log.write_text("## Sig index\n\n| sig | total occurrences | latest status | latest entry id | latest date |\n|---|---|---|---|---|\n\n## Entries\n")
            code = "import importlib.util,sys,pathlib; s=importlib.util.spec_from_file_location('a',sys.argv[1]); m=importlib.util.module_from_spec(s); s.loader.exec_module(m); m.append(pathlib.Path(sys.argv[2]),pathlib.Path(sys.argv[3]),sig=sys.argv[4],type='bug',what='x',lesson='y',source='z',date='2026-09-01')"
            commands = [[sys.executable, "-c", code, str(ROOT / "Operations/scripts/friction-log-append.py"), str(log), str(archive), sig] for sig in ("alpha", "beta")]
            children = [subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE) for command in commands]
            for child in children:
                _, error = child.communicate(timeout=10)
                self.assertEqual(child.returncode, 0, error.decode())
            self.assertEqual({e.sig for e in parse_entries(log.read_text())}, {"alpha", "beta"})
            self.assertEqual(len({e.id for e in parse_entries(log.read_text())}), 2)

    def test_index_repairs_title_suffix_without_changing_entries(self):
        text = "## Sig index\n\n| sig | total occurrences | latest status | latest entry id | latest date |\n|---|---|---|---|---|\n| a | 1 | open | L-2026-09-01-01: Title | 2026-09-01 |\n\n## Entries\n"
        fixed = append_module.update_index(text, [])
        self.assertIn("| a | 1 | open | L-2026-09-01-01 |", fixed)
        self.assertEqual(fixed.split("## Entries")[1], text.split("## Entries")[1])
        dated = text.replace("L-2026-09-01-01: Title", "2026-09-01 · Title")
        known = parse_entries("### 2026-09-01 · Title\n- sig: a\n")
        self.assertIn("D-2026-09-01-title", append_module.update_index(dated, [], known))
        truncated = dated.replace("2026-09-01 · Title", "2026-09-01 · Title cut")
        parsed = parse_entries("### 2026-09-01 · Title cut short\n- sig: a\n")
        self.assertIn("D-2026-09-01-title-cut-short", append_module.update_index(truncated, [], parsed))
        uppercase = text.replace("| a |", "| zsh-path-var-clobbers- |")
        self.assertIn("| zsh-path-var-clobbers-path |", append_module.update_index(uppercase, []))


if __name__ == "__main__":
    unittest.main()
