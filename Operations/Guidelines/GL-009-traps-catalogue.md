---
id: GL-009-traps-catalogue
title: GL-009 traps catalogue
status: active
created: 2026-09-25
applies-to: Coder, Reviewer, and any agent mutation-proving a fix
---

# GL-009 traps catalogue

Companion to [[GL-009-mutation-proof-your-fix]]. This catalogue holds the short-form entries for
test-integrity and mutation-proofing traps that would otherwise pile up as individual memory index
lines. One short entry per trap: the rule in 1 to 3 sentences, date/source, and the original
lesson slug for anyone who wants the full story.

Do not edit GL-009's own body from this file; add new traps here as they are found, and link
this catalogue from GL-009's cross-references.

## Traps

**Verify the stored value, not the rendered string.** A spreadsheet date format that hides the
year hid a whole year of drift; a check that re-derives its expectation from the same formatted
source it is checking cannot fail. Verify against an independent source. (2026-08-25, source:
`verify-underlying-value-not-rendering`)

**Seeded data is shared state.** Seeding a local DB for a visual pass is a WRITE the test suite
reads afterward; leftover seed residue broke a live test twice in one session and read as
someone else's regression. (2026-08-26, source: `seeded-data-is-shared-state`)

**Verify state, not invocation.** A success exit code proves a tool ran, not that the state
changed: `supabase start` on a cached volume, a Netlify "ready" status, a green suite, a `sed`
line-address edit that matched nothing, and a subagent run that logged ok while missing declared
tools all passed while the state stayed wrong. (2026-09-17, source: `verify-state-not-invocation`)

**Mutate the fix to test the test.** Before accepting a fix as verified, break it on purpose and
confirm a named test fails; agents repeatedly claim verification they did not actually perform.
(2026-09-17, source: `mutate-the-fix-to-test-the-test`)

**A migration file is not the database.** Before writing a migration that targets stored rows by
label or key, read the LIVE rows; a past migration's file text says what it intended to write,
never what is actually there now. (2026-09-03, source: `a-migration-file-is-not-the-database`)

**Fixture provenance is not production.** A repo fixture is never evidence about production data;
read its provenance header before letting it drive a fix. (2026-08-14, source:
`fixture-provenance-is-not-production`)

**A fixture change can disarm a test with no assertion touched.** Six sightings on one production
app: a rewritten fixture, a deleted setup line, a route gaining a DB call, a new OR-condition the
fixture already satisfied, a blind assertion mechanism, and a spread-built fixture carrying a
field production never supplies. (2026-08-25, source: `fixture-change-can-disarm-a-test`)

**Test the failure path for real, not by review.** Error and offline paths must be executed, not
read; a sidebar's offline handler looked correct in code and was broken, because
`muteHttpExceptions` makes `UrlFetchApp` return errors rather than throw. (2026-08-07, source:
`test-the-failure-path-for-real`)

**A fix can invalidate its own proof recipe.** When a change alters WHEN a test fails rather than
WHETHER it fails, every written verification recipe built for the old shape is now wrong, and
nothing tests the recipes themselves. A plausible argument that something is safe is the signal
to measure, never a substitute for measuring. (2026-09-02, source:
`a-fix-can-invalidate-its-own-proof-recipe`)

**Vendor doc beats a green suite for engine semantics.** For engine semantics (Postgres ACLs,
default privileges, any platform rule), a passing suite only proves the tests match the author's
belief about the engine; a migration was fixed three times, each version green and each wrong
about the engine, until the vendor docs settled it in one read. (2026-09-03, source:
`vendor-doc-beats-green-suite-for-engine-semantics`)

**Test a guard through its real entry path.** A guard proven only by calling its function
directly can be inert in production, because the real entry path may strip the field it keys on
before the guard ever runs. (2026-09-05, source: `test-a-guard-through-its-real-entry-path`)

**Tests that mount below the break.** A whole feature can be unreachable in the running app while
every one of its tests passes, because the tests mount the component below the wire that was
never actually connected. (2026-09-10, source: `tests-that-mount-below-the-break`)

**A gate-runner reads flags, not evidence.** When dispatching a review gate over a multi-seam
build, read each implementer report's flagged/ambiguity sections only; the Reviewer subagent
reads the full evidence in its own context, so re-reading it in the main session pays for it
twice. (2026-09-17, source: `gate-runner-reads-flags-not-evidence`)

**Apple's Python hides `__pycache__` from mutation harnesses.** `/usr/bin/python3` writes
bytecode to a different cache prefix than the working directory, so a mutation harness that
clears the local `__pycache__` clears nothing, and same-size edits can report a false GREEN.
(2026-09-17, source: `apple-python-hides-pycache-from-mutation-harnesses`)

**A skip condition must test every field the fix writes.** An "already done, skip it" guard that
checks fewer fields than the fix actually writes leaves half-updated records behind, and they
look finished. (2026-09-17, source: `skip-condition-must-test-every-field-the-fix-writes`)

**Run a gate in its own tool call.** Never put a hard-stop safety check and the action it guards
in the same tool call; a gate only gates if something can read its output BEFORE the guarded
action runs. (2026-09-17, source: `run-a-gate-in-its-own-tool-call`)

**A negative grep in a wrapper proves nothing.** Absence of a call in one file is not absence in
the chain; a file can be a thin wrapper that shells out to the real writer, so search where the
code actually writes, not where a comment or header says it does. (2026-09-18, source:
`a-negative-grep-in-a-wrapper-proves-nothing`)

**Mutation cycles can fire real outward messages.** Mutation testing reverts the guards that
prevent sends, so pin a recording decoy and control suppression state explicitly; a clean run
count is not a safety property. (2026-09-17, source: `mutation-cycles-can-fire-real-outward-messages`)

**`$TMPDIR` differs between sandboxed and unsandboxed calls.** A harness written in one context
and run in the other can silently execute nothing while still reporting all-pass; always run a
control to confirm the harness actually executed. (2026-09-17, source:
`tmpdir-differs-between-sandboxed-and-unsandboxed-calls`)

**Enumerating alternatives is the wrong instrument for a shape.** When a fix is a regex matching
a shape in untrusted text, normalize the input and test once; adding alternatives case by case
never converges. (2026-09-18, source: `enumerating-alternatives-is-the-wrong-instrument-for-a-shape`)

**Real-file fixtures must be synthetic.** A test fixture copied from a real vault file is a data
export, not a fixture; any brief asking for a real-file regression test must require a synthetic
stand-in instead. (2026-09-19, source: `real-file-fixtures-must-be-synthetic`)

**Test setup can pre-satisfy the gate under test.** A test whose SETUP performs the action that
opens the gate it then asserts proves nothing about the user's actual path. It is not disarmed,
it was born blind, and it can stay green for weeks while the feature is broken on screen.
(2026-09-20, source: `test-setup-can-pre-satisfy-the-gate-under-test`)

**A new test must fail at base for the right reason.** Run a new test against the branch's own
base commit before trusting it, and check WHY it fails there; passing at base means it exercises
nothing. (2026-09-22, source: `a-new-test-must-fail-at-base-for-the-right-reason`)

**A test's own uniqueness claim can depend on test order.** A test asserting two ids are distinct
can pass only because earlier tests in the same file already advanced shared module state past
the collision point; run it alone in a cold module before trusting an in-suite pass. (2026-09-23,
source: `a-tests-own-uniqueness-claim-can-depend-on-test-order`)

**Acceptance tests name the visible property.** An acceptance test must name the property a
human can actually see, not a correlated measurement; a re-rendered diagram's greyscale
histogram values depended on the Chromium build under mermaid-cli, so a precise wrong test was
worse than a vague one because it was confidently enforceable. (2026-09-08, source:
`acceptance-test-names-the-visible-property`)

## Cross-references

- [[GL-009-mutation-proof-your-fix]] - the parent Guideline, read unconditionally by Coder and
  Reviewer on every dispatch.
