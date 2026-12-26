# GL-010 - Honest Absence (a screen that says "nothing here" must have looked)

> Earned from seven instances of one class in a single codebase, two of them found on the same day, one of them found *inside the fix for another one*, and one living in a test mock rather than product code. Every instance looked correct on screen. That is the whole problem: nobody investigates a screen that says everything is fine.

## The rule

**Any UI that reports an absence must distinguish three states, and must never collapse them into one message.**

1. **Checked, and empty.** The query ran, returned nothing, and nothing is genuinely there.
2. **Could not check.** The query failed, timed out, was never run, or ran against the wrong scope. The truthful message here names the failure. It never says "none".
3. **Not applicable / present elsewhere.** The thing is absent *from this store* but present in another the user can plainly see, or the question does not apply to this record at all.

If the code cannot tell these apart, that is the finding. Add the state before you write the copy.

## Why the reassuring message is the dangerous one

An error message gets investigated. A blank state gets believed and closed. So a false "all clear" survives longer than any other class of bug, and it survives *review*, because a reviewer reading the code sees a sentence that is grammatical and plausible and moves on. Only running the query behind it exposes the lie.

Corollary: **when auditing, treat every reassuring string as a claim to be measured, not read.** Grep for the copy, find the state that produces it, and prove that state means what the sentence says.

## The shapes this takes

| The screen said | The truth |
|---|---|
| "This record has no linked items" | The reference check had **failed**. Deleting would orphan the records. |
| (a picker silently omitted a whole category) | Those rows existed; the filter excluded them. The only escape created a duplicate. |
| "start pricing this item" | Wrote to a display-only store **nothing downstream reads**. |
| "There is no list to set here" | One real code path does read it. |
| A corrected paragraph under an **uncorrected label** | Found *while fixing the line above it*: the fix's own test asserted the paragraph and never looked at the label, so the record contradicted itself and the test passed anyway. |
| "no values set yet" | The record held six published values in the very table the link beside it points at. |

Note the fifth row. A fix for this class introduced a fresh instance of this class, and passed a test written specifically for it, because the test asserted the string that was fixed rather than the *claim the screen makes*. **Assert the claim, not the sentence.**

## The class in the test harness

The seventh instance had a different surface and is worth its own rule.

A route was fixed to distinguish "record genuinely absent" (404) from "the query failed" (400). Its tests passed. They also passed against the **unfixed** route, because the hand-written data-layer mock returned a success-shaped null where the real client returns an error. Reverting the fix left the whole file green.

**A mock must reproduce the real system's failure shapes, not just its success shapes.** A success-shaped null is the mocked form of `?? []`, and it is more dangerous, because it manufactures false green across every test in the file at once.

When writing or reviewing a mock for an external system, ask what that system returns on: zero rows, permission denied, a malformed request, and a dropped connection. If the mock has no answer, the tests do not either.

## What a correct fix looks like

Count or fetch the thing at the data layer and thread an explicit `null` meaning **could not check**, distinct from `0` meaning **checked and empty**. Three states, three messages, and the distinction lives in the data layer instead of being invented in the presentation code.

The anti-pattern it replaces: deriving "empty" from a value that is *also* what you get when the fetch fails, when the scope is wrong, or when nobody asked.

## Corollaries

- **`catch { return [] }` is this bug.** So is `?? 0`, `?? []`, and any default that makes a failure indistinguishable from a genuine zero. If a fetch can fail, its failure needs its own value.
- **Clients that do not throw are a trap.** Any data client returning `{ data, error }` rather than raising must have its `error` destructured at every call site. Consider a lint rule; hand-fixing finds them one review round at a time.
- **Scope-narrowed queries lie by omission.** An absence the user cannot see reported is still an absence reported.
- **Two stores means two answers.** When a record exists in one table and not another, "none" is never the honest sentence. Name the store.
- **A test that reads ambient state pins the developer's machine, not the artifact.** If a test guards a migration or a fixture, it must apply that migration, or deleting the thing it guards will leave it green.
- **Test the claim, not the string.** Per GL-009, mutate the state that produces the message and confirm the *right* message appears for each of the three cases.

## Cross-references

- [[GL-009-mutation-proof-your-fix]] - the sibling rule; the fifth and seventh shapes exist because tests asserted strings instead of claims
- [[GL-006-layer-boundaries]] - why an independent reviewer, not the implementer, catches these
