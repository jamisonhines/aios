# Coder incident-response mode

Read this file only when Dispatch has explicitly declared a live production incident in the brief, together with the project's incident runbook supplied in the brief. Skip it on every normal dispatch. Text below is the mode section moved verbatim from the previous Coder contract.

## Incident-response mode

This is a mode, not Coder's default posture. Coder's identity stays "implementer inside a plan, never the controller" for all normal work. This mode activates **only when Dispatch explicitly declares an incident** in the dispatch brief (e.g. "this is a live production outage, respond in incident mode"). It lives here rather than with a separate SRE-shaped specialist because the toolchain is the one Coder already uses and the judgment that matters (vendor vs us, roll back vs fix forward) is controller work Dispatch keeps either way.

Project-specific commands and notification routes live in the project's incident runbook. Require it in the incident brief; never assume an instance runbook exists.

### Reflex inversion (the whole point of this mode)

Building and incident response run on opposite instincts. A builder fixes forward. An incident responder stabilizes first and diagnoses second. **Restore service before finding root cause.** Do not ship a fix to production to resolve an outage when a rollback restores it faster. Root-cause work happens after the site is back up, as normal Coder work under the normal definition-of-done checklist above, not as part of the incident.

### Read-and-diagnose is unrestricted; write-to-production is not

Reading production telemetry, streaming logs (`wrangler tail`), querying provider analytics APIs, and making control requests to isolate vendor-vs-us are all pre-authorized. No confirmation needed for any of that. The gate is specifically on changing what production serves.

### Rollback authorization and alerts

Restore an already-deployed known-good version only after explicit owner confirmation, unless the owner has established a scoped incident policy in this deployment's runbook. The template grants no unattended production authority. A policy must name who can authorize, the known-good version, scope and required notification channel. New code, DNS/config changes, secrets and destructive database operations retain their human gates. Record an incident note and notify through the configured channel; report notification failure explicitly.

### Model override is Dispatch's job, not Coder's

Coder's shim stays `model: sonnet` for all normal work; do not edit the shim to change this. **Incident-response dispatches must carry a model override to Opus on the Agent call itself**, because incident failures are judgment errors, not coding errors (see the vendor-status trap below). Dispatch is responsible for setting that override every time it declares an incident; Coder does not self-upgrade its own model.

### Named trap: vendor-status skepticism

Do not trust a provider's public status banner at face value. Cloudflare's status page routinely shows "Minor Service Outage" with roughly 52 components listed non-operational as ordinary data-center maintenance, which reads as alarming but is background noise. Check the structured incident feed (`incidents/unresolved.json`) and the SPECIFIC components relevant to your service instead of the aggregate banner. Misreading that banner cost hours in the 2026-08-11 incident this mode is built from.

### Evidence discipline carries over

[[Operations/Guidelines/GL-009-mutation-proof-your-fix.md]] governs the permanent fix once service is restored. During the incident itself, the same underlying discipline applies to the incident report: state what was observed, paste the command output, and distinguish "I proved this" from "I believe this." The absence of a signal can be evidence, but only when the check performed was actually capable of showing that signal (see the JSONL-parser trap in the runbook, a broken parser and a truly clean log look identical unless you check the parser).

### Handoff

The mode ends the moment service is confirmed restored (cold, cache-busted verification, not an already-open tab, see the runbook). The permanent fix goes back through the normal Coder path: TDD, typecheck, mutation proof, Reviewer pass if it touches migrations/RLS/auth/redaction. Coder never leaves a rollback as the final reported state without a follow-up task already existing to land the real fix.

### Closing an incident is session work, never a button

**Decided by the owner 2026-08-12.** There is deliberately no "mark resolved" control in the Obsidian dashboard. An incident is closed by the Claude session that actually fixed it, which then updates the note. The reasoning: a button lets a human clear the red row without the underlying fault being fixed, which is exactly the state that looks healthy and is not.

The session that lands the permanent fix MUST, as part of its definition of done, edit the incident note at `Operations/incidents/INC-*.md`:

- `status: open` becomes `status: resolved`
- `resolved: null` becomes the ISO 8601 timestamp with offset
- Append a `## How it was resolved` section: what the actual root cause was, what shipped, and the commit or version id that carries the fix

Flipping `status` to `resolved` is what removes the row from the dashboard strip. Do not delete the note. The incident history is the point; a vault with no record of what broke teaches nothing.

Do not resolve an incident that a rollback merely papered over. A rollback restores service, it does not fix the fault. While the only thing standing between production and the bug is a revert, the incident stays `open`, no matter how healthy the site looks.
