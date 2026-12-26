# Connections - registry

Every external account and integration plugged into AIOS, in one place. One file per connection. This is **infrastructure**, owned by Tooling, not personal knowledge, which is why it lives in `Operations/` and not the `Wiki/`.

> **Secrets never live in this folder.** Tokens, JSON keys, and passwords stay in a host secrets store (e.g. `~/.claude/secrets/`) or each tool's own auth store. These files only *point at* where the secret lives. Never paste a token into a connection note.

## Status legend

- active - wired up and in use
- on-demand - configured but enabled per task
- setting-up - in progress
- pending - planned, not wired yet

## How to add a connection

Create `Operations/Connections/<slug>.md` starting from this frontmatter shape:

```yaml
name: <Connection name>
service: <google-workspace | telegram | cloudflare | supabase | github | ...>
account: <email or identifier, or n/a>
method: <cli | mcp | oauth | api-token | api-key | bot-token | pending>
mcp_name: <mcp server name if method is mcp, else null>
status: <active | on-demand | setting-up | pending | inactive>
secret_location: <path to the secret, never the value>
config_location: <path to config, if any>
owner: tooling
last_verified: <YYYY-MM-DD>
tags:
  - connection
```

Then fill in: what it connects, how it is wired, how to use it, and any notes or gotchas. Add a row to a registry table here once there are two or more connections worth tracking at a glance.
