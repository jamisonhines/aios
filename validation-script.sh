#!/usr/bin/env bash
# validation-script.sh - verify a folder is a structurally valid AIOS.
#
# Usage:
#   bash validation-script.sh <aios-root>
#
# Result:
#   exit 0 when every check passes
#   exit 1 when at least one check fails (details on stderr)
#   exit 2 when called wrongly (missing argument, path is not a folder)
#
# Needs only bash and the usual command-line tools (find, grep, awk, head, wc,
# basename, dirname).

set -u

[ "$#" -eq 1 ] || { echo "Usage: $0 <aios-root>" >&2; exit 2; }

ROOT="$1"

[ -d "$ROOT" ] || { echo "FAIL: '$ROOT' is not a directory" >&2; exit 2; }

FAILS=0
WARNS=0

fail() {
  echo "FAIL: $1" >&2
  FAILS=$((FAILS + 1))
}

warn() {
  echo "WARN: $1" >&2
  WARNS=$((WARNS + 1))
}

pass() {
  echo "ok:   $1"
}

# ----------------------------------------------------------------------------
# 1. Task folders exist
# ----------------------------------------------------------------------------

for sub in open in-progress done cancelled; do
  DIR="$ROOT/Operations/tasks/$sub"
  if [ -d "$DIR" ]; then
    pass "tasks/$sub/ exists"
  else
    fail "tasks/$sub/ missing at $DIR"
  fi
done

# Catch the common mistake of creating a blocked/ folder. Blocked tasks live in in-progress/ with blocked_reason set.
if [ -d "$ROOT/Operations/tasks/blocked" ]; then
  warn "tasks/blocked/ exists but should not - blocked tasks live in in-progress/ with blocked_reason set in frontmatter"
fi

# ----------------------------------------------------------------------------
# 2. Required task templates and INDEX
# ----------------------------------------------------------------------------

for f in "_template.md" "INDEX.md"; do
  PATH_F="$ROOT/Operations/tasks/$f"
  if [ -f "$PATH_F" ]; then
    pass "tasks/$f exists"
  else
    fail "tasks/$f missing at $PATH_F"
  fi
done

# ----------------------------------------------------------------------------
# 3. Per-agent journal folders + templates
# ----------------------------------------------------------------------------

if [ ! -d "$ROOT/Agents" ]; then
  fail "Agents/ directory missing at $ROOT/Agents"
else
  AGENTS_FOUND=0
  while IFS= read -r AGENTS_FILE; do
    AGENT_DIR=$(dirname "$AGENTS_FILE")
    AGENT_NAME=$(basename "$AGENT_DIR")
    AGENTS_FOUND=$((AGENTS_FOUND + 1))

    JOURNAL_DIR="$AGENT_DIR/journal"
    if [ ! -d "$JOURNAL_DIR" ]; then
      fail "no journal/ for agent '$AGENT_NAME' (expected at $JOURNAL_DIR)"
    else
      pass "journal/ exists for '$AGENT_NAME'"
      if [ ! -f "$JOURNAL_DIR/_template.md" ]; then
        warn "no _template.md in '$AGENT_NAME' journal/"
      fi
    fi
  done < <(find "$ROOT/Agents" -mindepth 2 -maxdepth 2 -name "AGENTS.md" -type f 2>/dev/null)

  if [ "$AGENTS_FOUND" -eq 0 ]; then
    warn "no agent AGENTS.md files found under Agents/ - folder may be empty or non-standard"
  else
    pass "scanned $AGENTS_FOUND agent(s) for journal compliance"
  fi
fi

# ----------------------------------------------------------------------------
# 4. Required SOPs exist
# ----------------------------------------------------------------------------

REQUIRED_SOPS=(
  "SOP-create-task.md"
  "SOP-claim-task.md"
  "SOP-close-task.md"
  "SOP-list-open-tasks.md"
  "SOP-rebuild-task-index.md"
  "SOP-write-journal-entry.md"
  "SOP-read-own-journal.md"
  "SOP-write-session-log.md"
)

for sop in "${REQUIRED_SOPS[@]}"; do
  if [ -f "$ROOT/Operations/SOPs/$sop" ]; then
    pass "SOP exists: $sop"
  else
    fail "SOP missing: Operations/SOPs/$sop"
  fi
done

# ----------------------------------------------------------------------------
# 5. No tsk-*.md files outside the tasks/ tree (catch accidental spillage)
# ----------------------------------------------------------------------------

STRAY=$(find "$ROOT" -name "tsk-*.md" -type f 2>/dev/null | grep -v "/Operations/tasks/" || true)
if [ -n "$STRAY" ]; then
  fail "stray tsk-*.md files outside tasks/ tree:"
  echo "$STRAY" | sed 's/^/      /' >&2
else
  pass "no stray tsk-*.md files"
fi

# ----------------------------------------------------------------------------
# 6. No path-based wikilinks to tasks/ (must be basename-only)
# ----------------------------------------------------------------------------

# Task links must be bare basenames. Flag any markdown link that spells out
# the tasks folder, with or without the Operations/ prefix.
TASK_PATH_LINKS=$(grep -rE --include="*.md" '\[\[(Operations/)?tasks/' "$ROOT" 2>/dev/null) || TASK_PATH_LINKS=""
if [ -n "$TASK_PATH_LINKS" ]; then
  warn "path-based wikilinks to tasks/ found (should be basename-only - see SOP-rebuild-task-index):"
  echo "$TASK_PATH_LINKS" | head -10 | sed 's/^/      /' >&2
  if [ "$(echo "$TASK_PATH_LINKS" | wc -l)" -gt 10 ]; then
    echo "      ...(truncated)" >&2
  fi
else
  pass "no path-based task wikilinks"
fi

# ----------------------------------------------------------------------------
# 7. Frontmatter sanity: each task file has the required fields
# ----------------------------------------------------------------------------

TASK_FILES=$(find "$ROOT/Operations/tasks" -name "tsk-*.md" -type f 2>/dev/null || true)
TASKS_CHECKED=0
TASKS_BAD=0

if [ -n "$TASK_FILES" ]; then
  while IFS= read -r tf; do
    TASKS_CHECKED=$((TASKS_CHECKED + 1))
    MISSING=""

    # Lightweight quick tasks (created by the dashboard quick-add or a quick errand)
    # are exempt from the full seven-array walk. They are marked by a `quick` tag.
    # See SOP-create-task "Lightweight quick tasks" and the PM system design.
    IS_QUICK=$(awk '
      BEGIN { fm=0; intags=0 }
      NR==1 && /^---$/ { fm=1; next }
      fm && /^---$/ { exit }
      fm && /^tags:/ { if ($0 ~ /quick/) { print "yes"; exit } intags=1; next }
      fm && intags && /^[A-Za-z_]+:/ { intags=0 }
      fm && intags && /quick/ { print "yes"; exit }
    ' "$tf" 2>/dev/null)

    # Core fields every task carries (both full and lightweight).
    REQUIRED="id title status created project"
    # Heavy fields only full (non-quick) tasks must carry - the seven-array discipline.
    if [ "$IS_QUICK" != "yes" ]; then
      REQUIRED="$REQUIRED assignee priority updated created_by \
                linked_sops linked_workflows linked_guidelines \
                linked_my_life linked_session_logs linked_journal_entries"
    fi

    for field in $REQUIRED; do
      if ! awk -v fld="$field" '
        BEGIN { in_fm=0 }
        NR==1 && /^---$/ { in_fm=1; next }
        in_fm && /^---$/ { exit 1 }
        in_fm && $0 ~ "^"fld":" { found=1; exit 0 }
        END { exit (found ? 0 : 1) }
      ' "$tf" 2>/dev/null; then
        MISSING="$MISSING $field"
      fi
    done
    if [ -n "$MISSING" ]; then
      fail "task '$tf' missing required frontmatter:$MISSING"
      TASKS_BAD=$((TASKS_BAD + 1))
    fi

    # status field must match folder
    FOLDER=$(basename "$(dirname "$tf")")
    case "$FOLDER" in
      open|in-progress) EXPECTED="$FOLDER" ;;
      [0-9][0-9]) # month folder under done/ or cancelled/
        PARENT_OF_PARENT=$(basename "$(dirname "$(dirname "$tf")")")
        case "$PARENT_OF_PARENT" in
          done|cancelled) EXPECTED="$PARENT_OF_PARENT" ;;
          *) EXPECTED="" ;;
        esac
        ;;
      *) EXPECTED="" ;;
    esac
    if [ -n "$EXPECTED" ]; then
      ACTUAL=$(awk '
        BEGIN { in_fm=0 }
        NR==1 && /^---$/ { in_fm=1; next }
        in_fm && /^---$/ { exit }
        in_fm && /^status:/ { sub(/^status:[ ]*/, ""); print; exit }
      ' "$tf")
      if [ "$ACTUAL" != "$EXPECTED" ]; then
        warn "task '$tf' has status '$ACTUAL' but folder is '$EXPECTED'"
      fi
    fi
  done <<< "$TASK_FILES"
  pass "checked $TASKS_CHECKED task file(s); $TASKS_BAD with frontmatter issues"
else
  pass "no task files yet (clean install)"
fi

# ----------------------------------------------------------------------------
# Duplicate task ids: a clean template has no historical exemptions.
# ----------------------------------------------------------------------------
if [ -n "$TASK_FILES" ]; then
  DUP_IDS=$(
    while IFS= read -r tf; do
      awk 'NR==1 && /^---$/ {fm=1; next} fm && /^---$/ {exit} fm && /^id:/ {sub(/^id:[ ]*/, ""); gsub(/\"/, ""); print; exit}' "$tf"
    done <<< "$TASK_FILES" | sort | uniq -d
  )
  if [ -n "$DUP_IDS" ]; then
    fail "duplicate task id: frontmatter values: $DUP_IDS"
  else
    pass "no duplicate task id: frontmatter values"
  fi
else
  pass "no task files yet (clean install), duplicate id: check trivially passes"
fi

# ----------------------------------------------------------------------------
# Summary
# ----------------------------------------------------------------------------

echo
echo "========================================"
echo "Validation summary for $ROOT"
echo "  Failures: $FAILS"
echo "  Warnings: $WARNS"
echo "========================================"

if [ "$FAILS" -gt 0 ]; then
  exit 1
fi

exit 0
