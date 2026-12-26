# learning-scan

Deterministic scanner for the AIOS learning ledger. Phase 1: reads
`Operations/learning/friction-log.md`, flags promote-ready (Rule of Three / big-obvious) and
reopened lessons, reads the `Wiki/RnD/` queues for ready items, computes two metrics, and
writes a dated Review Queue to `Operations/learning/scans/`. No cron, no Telegram yet (Phase 2).

Run: `<runtime-root>/venv/bin/python scan.py`
Test: `<runtime-root>/venv/bin/python -m unittest discover -s tests -p "test_*.py" -v` (the venv has no pytest)

Consolidation prompt (Phase 2 LLM pass): `consolidate-prompt.md`.
