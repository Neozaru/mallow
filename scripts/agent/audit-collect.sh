#!/usr/bin/env bash
# code-audit, after Claude: runs every proof again and leaves in audit-result/ what the `report` job receives.
#   findings.jsonl  the proven bugs, in Claude's order (directory names)
#   run.json        { role, state: done|cut|failed, security, read, total }
# This repo is public, and so are this log and the artifact. A `security` finding leaves only a count: not its title, not
# its file, not why it was dropped.
# Env: CLAUDE_OUTCOME, EXECUTION_FILE, GITHUB_STEP_SUMMARY.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
out=audit-result
mkdir -p "$out"
: > "$out/findings.jsonl"

last=""; read=0
if [ -s "${EXECUTION_FILE:-}" ]; then
  last="$(jq -r '[.[] | select(.type == "result") | .subtype] | last // empty' "$EXECUTION_FILE")"
  read="$(jq -r '.[] | select(.type == "assistant") | .message.content[]? | select(.type == "tool_use" and .name == "Read") | .input.file_path' "$EXECUTION_FILE" \
    | sed "s#^$PWD/##" | sort -u | grep -cxFf .agent-context/audit-files.txt || true)"
fi
# Out of turns is a normal end: what it proved counts, and the next audit moves on. Anything else is a failure.
if [ "$CLAUDE_OUTCOME" = success ]; then state="done"
elif [ "$last" = error_max_turns ]; then state="cut"
else state="failed"; fi

security=0; dropped=""
for dir in audit/*/; do
  [ -d "$dir" ] || continue
  dir="${dir%/}"
  if grep -qiE '"impact"[^,]*security' "$dir/finding.json" 2> /dev/null; then
    if "$DIR/audit-prove.sh" "$dir" > /dev/null 2>&1; then security=$((security + 1)); fi
    continue
  fi
  if result="$("$DIR/audit-prove.sh" "$dir" 2>&1)"; then
    test_file="$dir/proof.test.ts"; kind=unit
    [ -f "$test_file" ] || { test_file="$dir/proof.spec.ts"; kind=browser; }
    jq -c --arg kind "$kind" --rawfile test "$test_file" --rawfile output "$dir/output.txt" \
      '{ impact, title, file, symbol, conditions, expected, observed, rule, fix, kind: $kind, test: $test, output: $output }' \
      "$dir/finding.json" >> "$out/findings.jsonl"
    echo "$dir: proven"
  else
    reason="$(sed -n 1p <<< "$result")"
    echo "$dir: $reason"
    dropped="$dropped- \`$dir\`: $reason"$'\n'
  fi
done

jq -n --arg role "$(cat .agent-context/audit-role)" --arg state "$state" --argjson security "$security" --argjson read "$read" \
  --argjson total "$(wc -l < .agent-context/audit-files.txt)" '{ $role, $state, $security, $read, $total }' | tee "$out/run.json"
[ -z "$dropped" ] || { echo "Dropped, no proof:"; echo; echo "$dropped"; } >> "$GITHUB_STEP_SUMMARY"
