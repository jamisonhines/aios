# GL-009 - Mutation-Prove Your Fix (a green suite is not evidence)

A test that passes whether or not the fix exists proves nothing. Coder and Reviewer both read this file on every dispatch. Occurrence narratives and per-date rationale are in [[GL-009-history]]; named traps are in [[GL-009-traps-catalogue]].

## The rule

Before reporting any fix as verified, break the fix on purpose and confirm a named test fails. Per fix, in order:

1. **Commit the working fix.** You need a clean point to return to.
2. **Mutate it so it is genuinely broken,** defeating the actual defect the fix closes, not a neighbour of it (delete the role gate, set the bound to `Infinity`, remove the redaction line, flip `if (dirty)` to `if (true)`).
3. **Run the test and record the literal FAIL line:** suite path, test name, assertion message, verbatim. If nothing fails, the fix is unverified; write a test that fails.
4. **Revert the mutation and confirm green again.**

A fix reported without a FAIL line is unverified and is sent back. A coder's "verified" is a claim; the FAIL line is the evidence. An implementer never judges its own diff low-risk: the controller decides the gate.

## Checklist (paste this section into any guard-shaped brief)

All mandatory on every mutation proof.

1. **Differential proof when a guard can mask another.** Name every other check on the path that could reject the same input for a different reason. The proof is valid only with each such guard disabled alongside the mutation; state which were disabled together.
2. **Every new resource identifier is asserted by name** (bucket, table, queue, storage path, endpoint, env key). A mock that discards the identifier makes it untested by construction; mocks record it and one happy-path test asserts it.
3. **Assert the specific failure, not the status code.** Assert the error body, code or message that identifies which guard fired.
4. **A guard added or reordered so it now runs earlier than an existing guard in the same path:** prove the existing guard's OWN test still reds under mutation, alone, against a fixture confirmed to clear every guard ahead of it. Reasoning that the new guard "would" let the fixture through is not proof.
5. **Fixtures must be able to go red.** In a composed calculation every factor is non-null and non-zero at once (discount x VAT, markup x fx). Candidate values a wrong implementation could have used must evaluate to different numbers. The two values a mutation separates must not be equal by construction (an index total equal to an entry count, a test file mode equal to production's).
6. **The mutation must land on executable code.** After mutating, confirm the changed line is not a comment, docstring or string literal (a first-match replace often hits the header comment).
7. **Diagnostics and counters:** the fixture drives the value away from its own zero, default or happy-path value. A pin that asserts only zero proves the counter can read zero.
8. **Coverage is a list.** Build the requirement list from the brief's own text, not from what the implementation checks, and name any clause it does not cover. On any suite rewrite list test counts before and after, with a named reason for every drop.
9. **A row marked "unverified", "not run" or "Reviewer should check" is unmutated code,** not a closed proof. If a row cannot be proven in the time available, say why, not just that it was not done.

## The proof table and its script

Report every mutation proof as a table with exactly these columns:

`| Kind | Requirement | Mutation | Co-guards | Disabled together | FAIL line |`

Kind is `identifier`, `guard`, `value` or `other`. Requirement is quoted from the brief. Co-guards lists every other check that could reject the same input, or `none`. Disabled together names each co-guard, or `n/a` when co-guards is `none`. An `identifier` row uses `correct -> wrong` as its Mutation and its FAIL line quotes both literals.

Save the report, then run and paste the output:

`node Operations/scripts/check-proof-table.mjs <report> --brief <brief>`

Do not report done unless it exits 0. The script rejects empty cells, a co-guard not disabled alongside the mutation, an identifier row without both literals, banned phrases ("unverified", "not run", "would fail", "Reviewer should check") and duplicated FAIL lines. With `--brief`, every `REQ:` line in the brief needs a row. The script cannot tell whether `none` in Co-guards is true; that is what Reviewer's hunt is for.

## Coder's proof is necessary, not sufficient: Reviewer's mutation hunt

Reviewer is the gate. In order:

1. Run the script above on Coder's report and do nothing else with it first. Nonzero exit, or no report supplied: return "REJECTED before review" with the script's output and stop.
2. Before reading Coder's table, build your own mutations from the brief and the diff: one per requirement, plus every mock that could discard an identifier and every guard pair that could mask each other (mutate each alone, then with its co-guards disabled).
3. Run them, then compare with Coder's table. A row that reds for Coder and survives for you is a false row.
4. Re-derive the requirement list from the brief; do not accept Coder's table as-is. Check every fixture against checklist items 5 to 7.
5. The verdict carries the line `Mutation hunt: <N> survivors constructed, <M> survived, <K> Coder-table rows found false`. A verdict without it is incomplete.

A survivor Reviewer catches before merge is a rate in the verdict. A survivor that escapes to merge, a verdict missing the hunt line, or a Coder row Reviewer proves false on two separate slices is an occurrence and goes to `Operations/learning/roster-gaps.md`.

## Uncommitted work is unverified work

A fix is not done until `git log <branch>` shows it. Commit as you go, not batched at the end, and report the commit SHA. When a report arrives with no SHA, run `git diff main...<branch>` before believing any of it; an empty diff against a confident report is the tell.

## Corollaries

- No test environment is an excuse to skip this. If wiring cannot be tested, that is the finding.
- Ask the GL-009 question one level up before trusting a result: could this assertion have gone red at all? Name the value that would have to change and confirm the fixture lets it change.

## Cross-references

- [[GL-009-history]] and [[GL-009-traps-catalogue]]
- [[GL-008-tool-use-hygiene]] (sibling rule) and [[GL-006-layer-boundaries]] (why Reviewer runs in a fresh context)
- `Operations/scripts/check-proof-table.mjs` and its `.test.mjs`
