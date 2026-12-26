#!/usr/bin/env bash
# PreToolUse guard: block Write/Edit/MultiEdit/Bash whose NEW content contains an
# em dash (U+2014). Enforces the owner's no-em-dash rule at write time. It inspects
# only the content being authored (Write.content, Edit.new_string, every
# MultiEdit edits[].new_string, and Bash.command), so editing legacy files that
# already contain em dashes is fine; it only blocks newly authored ones. The
# Bash.command check closes the gap where a literal em dash in a gws / curl /
# API payload string bypassed the file-write guard. Only the literal glyph is
# blocked; an ASCII escape such as chr(0x2014) passes, which is the documented
# workaround for fixtures that must emit U+2014. Fail-open on any error.
set -u

JQ="$(command -v jq 2>/dev/null)" || exit 0
input="$(cat)"

if printf '%s' "$input" | "$JQ" -e '
  [ .tool_input.content,
    .tool_input.new_string,
    ( .tool_input.edits[]?.new_string ),
    .tool_input.command
  ]
  | map(select(type == "string"))
  | map(contains("\u2014"))
  | any
' >/dev/null 2>&1; then
  cat <<'JSON'
{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Blocked: this content contains an em dash (the long dash, U+2014). The no-em-dash rule forbids it, in file content AND in Bash command strings (filenames, gws/curl/API payloads). Replace each one with a period, comma, colon, parentheses, or restructure. If a command genuinely must emit the glyph, generate it at runtime from an ASCII escape such as chr(0x2014) so no literal U+2014 appears in the command."}}
JSON
fi
exit 0
