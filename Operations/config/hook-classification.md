# Hook classification

Generic hooks that the framework depends on ship, genericized and Reviewer-gated. Machine, account, business and optional vendor installation hooks stay instance-only. Copy hooks to the project, never modify the source host. Files are not implicitly registered merely because they ship. Retired hooks remain unwired and are excluded rather than resurrected.

| Host hook | Class | Reason |
|---|---|---|
| `compact-recovery-notify.py` | framework, EDIT | Returns the saved recovery digest to the resumed session. |
| `confirm-db-op.sh` | personal | Human confirmation for that instance database approval file. |
| `context-budget-guard.py` | personal | Retired instance-calibrated budget guard; never wire. |
| `context-mode-cache-heal.mjs` | personal | Repairs an optional machine-local plugin installation. |
| `coordination-claim-guard-helper.mjs` | framework, EDIT | Shares the strict framework ledger parser with the claim gate. |
| `coordination-claim-guard.py` | framework, EDIT | Enforces the GL-011 live-claim write protocol. |
| `db-destructive-guard.py` | framework, EDIT | Enforces hard rule 8; genericize approval path/env and denial guidance. Ship unregistered with fail-open entry tests; human approval only. |
| `gsd-check-update-worker.js` | personal | Vendor-managed GSD installation; install from its package, not a host copy. |
| `gsd-check-update.js` | personal | Vendor-managed GSD installation; install from its package, not a host copy. |
| `gsd-context-monitor.js` | personal | Retired vendor monitor; install vendor tooling separately, never wire this copy. |
| `gsd-phase-boundary.sh` | personal | Vendor-managed GSD installation; install from its package, not a host copy. |
| `gsd-prompt-guard.js` | personal | Vendor-managed GSD installation; install from its package, not a host copy. |
| `gsd-read-guard.js` | personal | Vendor-managed GSD installation; install from its package, not a host copy. |
| `gsd-read-injection-scanner.js` | personal | Vendor-managed GSD installation; install from its package, not a host copy. |
| `gsd-session-state.sh` | personal | Vendor-managed GSD installation; install from its package, not a host copy. |
| `gsd-statusline.js` | personal | Vendor-managed GSD installation; install from its package, not a host copy. |
| `gsd-update-banner.js` | personal | Vendor-managed GSD installation; install from its package, not a host copy. |
| `gsd-validate-commit.sh` | personal | Vendor-managed GSD installation; install from its package, not a host copy. |
| `gsd-workflow-guard.js` | personal | Vendor-managed GSD installation; install from its package, not a host copy. |
| `gws-sheets-write-guard.py` | personal | Enforces one instance's spreadsheet write policy; not a framework dependency. |
| `long-session-guard.py` | personal | Retired instance-calibrated tangent guard; never wire. |
| `no-em-dash-guard.sh` | framework, EDIT | Enforces shared hard-rules rule 3 at write time. |
| `precompact-recovery.py` | framework, EDIT | Preserves human intent and tool evidence before compaction. |
| `rls-guard.py` | framework, EDIT | Backstops the generic deny-by-default migration rule. |
| `secret-path-guard.py` | personal | Protects credential folders specific to one instance; this policy is not a generic credential boundary. |
| `session-scope-inject.sh` | personal | Selects machine-local business wiki scope files. |
| `skill-creator-reminder-prompt.sh` | personal | Optional host skill workflow, not a framework dependency. |
| `skill-creator-reminder-write.sh` | personal | Optional host skill workflow, not a framework dependency. |
| `spinoff-claim.sh` | personal | Depends on the machine-local fork service and CLI. |
| `spinoff-intercept.sh` | personal | Depends on the machine-local spinoff skill installation. |
| `statusline-spinoff.js` | personal | Integrates machine-local fork state and vendor statusline. |
| `test_coordination_claim_guard.py` | framework, EDIT | Tests the framework claim gate and its integration. |
| `tests/test_precompact_recovery.py` | framework, EDIT | Recovery tests travel with their hook. |
| `__pycache__/`, `.pytest_cache/` | personal | Machine-generated caches never ship. |
