# Instance

Everything in this folder is owned by this instance. The update engine creates the files here once if they are missing and never changes them again.

- `AGENTS.local.md`: instance rules and local facts. Instance-only specialists go in the `## Local` section of `Agents/agent-index.md`. Read after the framework contracts.
- Per-instance workflows can live here too.
- `local-config.json` (optional): settings for the dashboard exporters, such as which launchd job prefixes to watch. Keys: `Operations/scripts/README.md`, "Dashboard exporters: instance settings".

Per-file tweaks to a framework file go in `overrides/<same path as the framework file>` at the vault root, not here. Prefer the addendum; an override freezes that file against template changes and is flagged whenever the template changes it.
