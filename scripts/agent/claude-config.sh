#!/usr/bin/env bash
# Turns one role of scripts/agent/config.json into GitHub Actions step outputs: `model`, `timeout` (minutes)
# and `claude_args` (the flags for claude-code-action). Model, turns, time and tools are changed there,
# never in .github/workflows/.
#
# Usage: scripts/agent/claude-config.sh <fix|review|conflicts|prReview|discovery|audit|auditFull|explore> >> "$GITHUB_OUTPUT"
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
role="${1:?role required}"
cfg="$(jq -ce --arg r "$role" '.[$r] // empty' "$DIR/config.json")" || { echo "claude-config.sh: unknown role $role" >&2; exit 2; }

args="$(jq -r '"--model \(.model) --max-turns \(.maxTurns) --permission-mode \(.permissionMode)"
  + " --allowedTools \"\(.allowedTools | join(","))\" --disallowedTools \"\(.disallowedTools | join(","))\""' <<< "$cfg")"
schema="$(jq -r '.schema // empty' <<< "$cfg")"
if [ -n "$schema" ]; then
  json="$(jq -c . "$DIR/$schema")"
  # The schema goes between single quotes on the command line.
  case "$json" in *"'"*) echo "claude-config.sh: $schema must not contain a single quote" >&2; exit 1 ;; esac
  args="$args --json-schema '$json'"
fi
mcp="$(jq -r '.mcpConfig // empty' <<< "$cfg")"
if [ -n "$mcp" ]; then args="$args --mcp-config $DIR/$mcp"; fi
jq -r '"model=\(.model)", "timeout=\(.timeoutMinutes)"' <<< "$cfg"
printf 'claude_args=%s\n' "$args"
