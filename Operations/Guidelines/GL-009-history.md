# GL-009 history (not loaded)

Verbatim pre-slim text of [[GL-009-mutation-proof-your-fix]] (19,568 bytes), archived 2026-09-30. The occurrence narratives and per-date rationale live here; the live rules are in GL-009 itself.

## GL-009 - Mutation-Prove Your Fix (a green suite is not evidence)

> A test that passes whether or not the fix exists proves nothing. This has now cost fourteen separate review rounds, each of which found a fix reported as done and verified whose test would have passed against a broken implementation. Like [[GL-008-tool-use-hygiene]], this lived in Dispatch's memory, no subagent ever read it, and it recurred. It lives here so every agent hits it on invoke. Added 2026-08-08, extended 2026-08-17 with the two sections on a blind mutation harness and on uncommitted work.

### The rule

**Before reporting any fix as verified, break the fix on purpose and confirm a named test fails.**

Four steps, in this order, per fix:

1. **Commit the working fix.** You need a clean point to return to. Do not skip this: an uncommitted mutation is how you lose the fix.
2. **Mutate it so it is genuinely broken.** Delete the role gate. Change the bound to `Infinity`. Remove the redaction line. Flip `if (dirty)` to `if (true)`. The mutation must defeat the actual defect the fix was written to close, not a neighbour of it.
3. **Run the test and record the literal FAIL line.** Copy the output verbatim: suite path, test name, assertion message. A paraphrase is not a FAIL line. If nothing fails, **the fix is unverified**: the test is testing something else, and you must write one that isn't.
4. **Revert the mutation and confirm green again.**

Report the FAIL line for every fix. A fix reported without one is treated as unverified and sent back.

### What this catches, from real occurrences

Each of these was reported as fixed *and tested* and each passed a green suite anyway:

- A pin wired to 4 of 5 construction sites. Tests covered a site that was wired.
- A bound added to one wire field while its array sibling stayed open. A non-admin session measured a **$5 trillion** sell total afterwards.
- A UI fix whose test covered an extracted helper rather than the JSX it was written to guard.
- An `if (dirty)` guard whose mutation to `if (true)` left all 1,158 tests passing.
- A duplicate-item-id guard applied to one of two write paths, on the belief it was the only one.

The common shape: the test and the fix touch adjacent code, not the same code. Only mutation reveals the gap, because only mutation asks the question the suite never asks, which is whether this test actually depends on the fix at all.

### The mutation harness can itself be blind (added 2026-08-17, occurrence seven)

Doing GL-009 is not the same as GL-009 working. A coder ran all four steps on eight VAT/discount
call sites and reported eight FAIL lines. A reviewer re-ran them: **four left the entire
2,800-test suite green.** The mutations genuinely ran. The assertions could not see them.

The cause was the fixture, not the test. The vendors used for the discount cases were authored
`taxPercent: null`, and the tax helper returns `0` when `taxPercent` is null, so it returns `0`
no matter which rate is fed in. Mutating "extract VAT from the discounted rate" to "extract VAT
from the list rate" changed `0` into `0`.

**The rule this yields: when mutation-proving a COMPOSED calculation, the fixture must carry every
factor non-null at once.** Discount x VAT, markup x fx, unit price x quantity. If any factor in the
chain is null or zero in the fixture, a mutation to a different factor is invisible through that
one's short-circuit, and the FAIL line you did not get is the only signal, which is no signal.

Before trusting a mutation result, ask the GL-009 question one level up: *could this assertion have
gone red at all?* Name the value that would have to change and confirm the fixture lets it change.
This is [[#sig:a-check-that-cannot-fail-is-not-a-check]] applied to the guard rather than to the code.

**Non-null is not enough; the candidate values must be mutually distinct (occurrence eight, added
2026-08-18).** A fix converted a percentage into a dollar amount by multiplying it against a quote
total, and the task file itself named the obvious coincidence to avoid (a $100 quote makes 10% and
$10 identical). The implementer avoided that one and shipped a different coincidence in the same
expression: every fixture used one payment method, zero surcharges, and an empty
add-on list, which collapsed four otherwise-distinct quantities (the price charged, the
net amount received, the base price before markup, and the order total) into one number. All four were
non-null and non-zero. A reviewer swapped the basis for each of the other three and **all four
mutations passed 207 of 207 tests**, because nothing in the fixture could tell them apart.

The rule from the section above generalizes: it is not enough that every factor be non-null. When
several candidate expressions could plausibly produce the correct-looking output (the right factor,
or any of its near-neighbours), the fixture must be chosen so those candidates evaluate to
**different numbers**, not merely to non-zero ones. Before trusting a mutation result on a value
built from more than one upstream quantity, list the other quantities a wrong implementation could
have used instead, and confirm the fixture makes each of them produce a distinguishable result.

**The mutation can also land in the wrong place entirely, not just the wrong fixture (occurrence
nine, added 2026-08-28).** Reviewer caught this in itself during a review pass: "the mutation
harness can itself be blind." Three of its first-attempt mutations landed in the target file's
header comment instead of the code. The cause: single-argument `String.replace` replaces only the
FIRST occurrence, and the file's header comment quoted the pattern being mutated verbatim, so the
comment matched before the code did. The mutations reported as applied, the file genuinely changed,
the tests genuinely ran, and the suite passed clean, three tests that read as proven were three
mutations that never touched executable code. Reviewer caught it by grepping the code line after
each mutation and re-running them correctly; two of the three then did produce real failures.

**The rule: after applying a mutation, confirm the changed line is the CODE line**, not a comment,
docstring, or string literal that happens to quote it. A mutation that lands in a comment changes
the file, runs, and proves nothing, and it is indistinguishable in the output from a genuinely
disarmed test. This risk rises with comment quality: well-documented code frequently quotes its own
identifiers, patterns, and constants in a header comment above the implementation, so the comment is
often the first match a naive replace finds, which means it disproportionately bites the codebases
that are documented best. Practice: after mutating, verify the diff touches an executable line, for
example by confirming the changed line number is not inside a comment block, or by asserting the
mutated file still fails to compile or behaves differently in some observable way, before trusting a
green result.

### The mutation can be masked by an earlier guard in the SAME path, not just a blind fixture (occurrence ten, added 2026-09-02)

Occurrences seven through nine were about the fixture or the mutation harness itself being blind.
Occurrence ten, on `feat/sample-export`, is a third way a green suite proves nothing: **a guard
added earlier in a code path can silently intercept the fixture before it ever reaches a later,
pre-existing guard**, so mutating the later guard changes nothing the test can observe, and that
guard's own test stays green whether or not it still works. This recurred across three review rounds
on the same branch, including one round where Coder was told exactly what to audit for and cleared
two fixtures on the strength of reasoning about the earlier guard's behavior rather than measuring
it under mutation.

**The rule: when a guard is added or reordered so it now runs earlier than an existing guard in the
same path, re-run that existing guard's OWN mutation, alone, against a fixture confirmed to clear
every guard ahead of it.** Reasoning that the new guard "wouldn't reject this fixture" is not proof;
only an actual mutation of the downstream guard, with the actual FAIL line, is. This is the
guard-ordering case of the core rule above: the guard doing the masking is not incidental background
code in this shape, it is the diff under review, and whoever wrote it is the one positioned to prove
the fixture threads past it.

This occurrence is why the rule now lives in three places at once rather than one: `Agents/Coder/AGENTS.md`
(canonical prose), `.claude/agents/coder.md` and `.claude/agents/reviewer.md` (the dispatch-guaranteed
system-prompt copies), and here. GL-009 is read unconditionally by both Coder and Reviewer on every
dispatch ("mandatory... without exception"), which makes it the least skippable of the three surfaces.
The gap was logged in [[Operations/learning/roster-gaps.md]].

### Coverage is a list, not a feeling (occurrence eleven, 2026-09-25)

Occurrences nine and ten were about a mutation landing in the wrong place or being masked by an earlier guard. Occurrence eleven is a different gap: the mutation harness worked, the loaded rules were followed, and every individual proof filed was real, but the requirement set itself was never enumerated. Whole requirements named in the brief had no test at all, and a suite rewrite silently dropped from 11 tests to 8 with no reason given for what was removed. Reviewer caught it on a bot-offline slice review; the re-gate confirmed the gap and the fix. The original review artifacts remain in the source instance.

**The rule: before reporting done, write a requirement-to-test table.** One row per requirement named in the brief, the test that covers it, and the mutation that turned it red. A requirement with no row is untested, regardless of how green the rest of the suite reads. When rewriting or consolidating a suite, list the tests before and after in the same report; a lower count needs a named reason per removed test, or the rewrite is a regression by default. A passing suite answers "does it pass," not "does every requirement have a test," and only the table answers the second question.

### A green suite that never left the implementer's own list is not a gate (occurrence twelve, 2026-09-26)

Three review rounds on the same job (`learning-scan full history`) each passed Coder's own tests and mutation proofs, and each still had Reviewer's independent mutations survive: round 1 had 13 of 25 survivors, round 2 had two (including a test that could not fail), round 3 approved with four minors. Four repeating shapes, all invisible to the implementer who wrote the proof:

1. **The mutation list is scoped to the requirements the implementer enumerated, not every clause of the brief.** Coder's requirement-to-test table matched the brief's own wording; the brief said "measure the full list yourself," and the shapes it never enumerated (an id-collision case, three body-metadata formats) were exactly the ones that broke. A coverage counter reading `0` is not evidence when the counter's own definition cannot see the shape that is missing (`unparsed-headers 0` stayed `0` the whole time real lessons were being silently dropped).
2. **A fixture where the two values that would tell right from wrong are equal.** An index total of 2 and an entry count of 2 made a mutation that swapped one for the other invisible; a file-mode test fixture set to the same mode as production (0644) made a mutation to a hardcoded `0o644` invisible. This is the distinct-values rule from occurrence eight applied one more time: before trusting a mutation, check that the two quantities it distinguishes are not, by fixture accident, the same number.
3. **A test that asserts only the zero or default value of a diagnostic.** An assertion of `occurrences == 1` proved nothing because `1` was also the dataclass default: a nested value that was never set would read identically to one that was correctly isolated. A `swallowed_headings == 0` pin proves the counter can read zero, not that it can read a real nonzero loss. Before trusting a diagnostic's test, confirm the fixture forces the diagnostic to a value that is NOT its own zero, default, or happy-path value.
4. **Rows marked "unverified, Reviewer should check" are still unmutated code.** Flagging a row as unverified is honest, but it moves the proof burden to Reviewer rather than closing it; an implementer's own report should not contain a row it could have mutated and didn't. If a row cannot be proven in the time available, say why, not just that it wasn't done.

**The rule: before reporting a mutation proof complete, do three things in order.** First, build the requirement list from the brief's own text, not from what the implementation happens to check, and name any clause the list does not cover. Second, for every fixture a mutation depends on, name the two values the mutation is supposed to separate and confirm they are not equal by construction, not just non-null (extends occurrence eight to file modes, counts, and any other coincidental-default field). Third, for every diagnostic or counter with a test, confirm the fixture drives it away from its own zero, default, or happy value, not just toward a value that happens to be correct.

### The proof is a table a script checks, and Coder's proof is not the gate (occurrence fourteen, 2026-09-30)

Five prose rules (2026-08-28, 09-02, 09-25, 09-26 and the checklists that carried them) were each followed by another occurrence within days. Occurrence fourteen (payments S2 to S5): Coder's proofs were all red and Reviewer still built survivors on every slice. The cause is not that the rules were unread. An implementer cannot see its own blind spot, and a rule that asks the implementer to police itself relies on the very judgment that failed. So the fix changes structure, not wording. Three parts, all in force from 2026-09-30:

1. **The proof is a table, and `Operations/scripts/check-proof-table.mjs` rejects a bad one.** Coder's report carries a table with exactly these columns: `| Kind | Requirement | Mutation | Co-guards | Disabled together | FAIL line |`. Kind is `identifier`, `guard`, `value` or `other`. Requirement is quoted from the brief. Co-guards lists every OTHER check on the path that could reject the same input, or `none`. Disabled together must name each co-guard (or be `n/a` when co-guards is `none`). The FAIL line is the pasted output of that mutation. The script rejects: an empty cell, a co-guard not named as disabled alongside the mutation (the masking shape), an `identifier` row whose Mutation is not `correct -> wrong` or whose FAIL line does not quote both literals (the discarded-argument shape: a mock that drops the argument cannot print the wrong bucket name), a row containing "unverified", "not run", "would fail" or "Reviewer should check", and duplicated FAIL lines. Given `--brief <file>`, every `REQ:` line in the brief needs a row and every row's requirement must be quoted from the brief. Coder runs it and pastes the output. Reviewer runs it first and returns "REJECTED before review" on a nonzero exit, so a malformed report never reaches an Opus review round.
2. **Coder's proof is necessary, not sufficient. The gate is Reviewer's own mutation hunt.** Reviewer must build its own mutations from the brief and the diff BEFORE reading Coder's table, then compare. A Reviewer verdict must carry one line, `Mutation hunt: <N> survivors constructed, <M> survived, <K> Coder-table rows found false`. A verdict without that line is incomplete. This is the designed containment, now written in both contracts instead of being assumed.
3. **What the gap counts changes.** The table makes the two named shapes (an identifier argument discarded by a mock, one guard masking another so a single mutation stays green) unable to count as proof. What the script cannot check is whether `none` in Co-guards is true. That is what the hunt is for. A survivor Reviewer catches before merge is logged as a rate in the Reviewer verdict, not as a new occurrence. An occurrence is a survivor that ESCAPES to merge, or a Reviewer verdict missing the hunt line, or a Coder-table row that Reviewer proved false twice on separate slices (the trigger to move the hunt in front of Reviewer as a separate fresh-context step).

This structure changes the outcome when the prose did not, because a script rejects a bad table and prose cannot.

### Uncommitted work is unverified work (strengthened 2026-08-17, occurrence three)

Step 1 says commit the working fix. It has now failed twice as a *reporting* problem rather than a
mutation-safety one: an agent returns a complete, accurate report (files changed, assertions,
mutation results, suite numbers) for work that is **not committed at all**. On 2026-08-17 the
branch had zero commits while three source files sat modified and three test files untracked, in a
checkout a second agent was switching branches in.

**A fix is not done until `git log <branch>` shows it.** The controller verifies HEAD moved; a file
list is not evidence of a commit. Add to every implementation brief: *commit as you go, not batched
at the end, and report the commit SHA.* When a report arrives with no SHA, run
`git diff main...<branch>` before believing any of it. An empty diff against a confident report is
the tell.

### Corollaries

- **A coder's "verified" is not evidence.** It is a claim. The FAIL line is the evidence. This is not distrust of any particular agent; it is that the failure mode is invisible from inside the change.
- **The controller decides the gate, never the implementer.** An implementer judging its own diff low-risk is the same blind spot in a different place.
- **No test environment is an excuse to skip this, not a reason to.** One app gained its first component-test environment (jsdom, opt-in per file) precisely because a mutation had nowhere to fail. If wiring cannot be tested, that is the finding.

### Why this is a Guideline and not memory

Agents read their contract every run and Guidelines on invoke. They do not read Dispatch's memory. The lesson was filed to memory as `mutate-the-fix-to-test-the-test` (now archived; entry in [[GL-009-traps-catalogue]]) after occurrence four and recurred twice more, which is the same failure that produced GL-008. When a friction lesson is about *behavior*, it must land on an agent-facing surface or it will recur.

### Cross-references

- [[GL-009-traps-catalogue]] entry `mutate-the-fix-to-test-the-test` - the former memory this supersedes as the operative surface
- [[GL-008-tool-use-hygiene]] - the sibling rule, same promotion path, same reason
- [[GL-006-layer-boundaries]] - why the reviewer runs in a context that never saw the implementation
- The original application review history is instance-only; the shared `learning-scan` tooling also exposed these traps.
- [[Operations/learning/roster-gaps.md]] - where gaps like the ones behind occurrences ten and twelve are logged
- `Operations/scripts/check-proof-table.mjs` (with `check-proof-table.test.mjs`) - the structural gate on the proof table, occurrence fourteen
- [[GL-009-traps-catalogue]] - catalogue of named test-integrity traps (moved out of Dispatch memory 2026-09-25)
