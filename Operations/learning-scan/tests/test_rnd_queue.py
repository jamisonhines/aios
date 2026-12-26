import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from rnd_queue import ready_rows_from_text  # noqa: E402

SAMPLE = """# Tool Candidates

## Queue

| Status | Date | Tool / repo | What it does | Install / source |
|---|---|---|---|---|
| \U0001F7E2 implemented | 2026-06-04 | Firecrawl | Extracts structure | CLI global |
| \U0001F7E1 unreviewed | 2026-06-04 | Kie API | Cheap image gen | kie.ai |
| \U0001F7E1 unreviewed | 2026-06-04 | OpenRouter | Routes to any model | openrouter.ai |
"""


class TestRndQueue(unittest.TestCase):
    def test_returns_only_yellow_rows(self):
        rows = ready_rows_from_text(SAMPLE, source="tool-candidates")
        self.assertEqual(len(rows), 2)

    def test_row_has_label_and_source(self):
        rows = ready_rows_from_text(SAMPLE, source="tool-candidates")
        self.assertEqual(rows[0]["source"], "tool-candidates")
        self.assertIn("Kie API", rows[0]["label"])

    def test_no_table_returns_empty(self):
        self.assertEqual(ready_rows_from_text("# Empty\n\nNo table here.", source="x"), [])


if __name__ == "__main__":
    unittest.main()
