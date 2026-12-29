#!/usr/bin/env bash
# protocol-watch: opens one `agent:triage` issue per broken adapter in adapter-report.json, with dedupe and the
# two-night rule (docs/agent/workflow.md#nightly-protocol-watch).
# Env: GH_TOKEN (mallow-agent, issues: write), REPO, RUN_URL, GITHUB_STEP_SUMMARY.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[ -f adapter-report.json ] || { echo "No adapter-report.json: tests crashed. See the log." | tee -a "$GITHUB_STEP_SUMMARY"; exit 1; }
"$DIR/redact-report.sh" adapter-report.json

{
  echo "### Protocol watch $(date -u +%F)"
  echo
  [ -f prev/adapter-report.json ] || { echo "No previous report: nothing can be confirmed, no issue opened tonight."; echo; }
  echo "| adapter | category | opportunities | issue |"
  echo "|---|---|---|---|"
} >> "$GITHUB_STEP_SUMMARY"

# All issues (not PRs), open and closed, with body and close reason.
gh api --paginate "repos/$REPO/issues?state=all&per_page=100" \
  --jq '.[] | select(.pull_request == null) | {number, state, state_reason, body: (.body // "")}' > issues.jsonl

jq -c '.rows[]' adapter-report.json | while read -r row; do
  id="$(jq -r .id <<< "$row")"
  category="$(jq -r .category <<< "$row")"
  opps="$(jq -r .opportunities <<< "$row")"
  case "$category" in
    endpoint_gone|schema_changed|wrong_data) ;;
    *) echo "| $id | $category | $opps | - |" >> "$GITHUB_STEP_SUMMARY"; continue ;;
  esac

  key="protocol-broken:$id:$category"
  open_hit="$(jq -r --arg k "$key" 'select(.state == "open" and (.body | contains($k))) | .number' issues.jsonl | sed -n 1p)"
  rejected="$(jq -r --arg k "$key" 'select(.state == "closed" and .state_reason == "not_planned" and (.body | contains($k))) | .number' issues.jsonl | sed -n 1p)"
  if [ -n "$open_hit" ]; then
    echo "| $id | $category | $opps | already open #$open_hit |" >> "$GITHUB_STEP_SUMMARY"; continue
  fi
  if [ -n "$rejected" ]; then
    echo "| $id | $category | $opps | rejected #$rejected, skipped |" >> "$GITHUB_STEP_SUMMARY"; continue
  fi
  prev_category=""
  [ -f prev/adapter-report.json ] && prev_category="$(jq -r --arg id "$id" '.rows[] | select(.id == $id) | .category' prev/adapter-report.json | sed -n 1p)"
  if [ "$prev_category" != "$category" ]; then
    echo "| $id | $category | $opps | first sighting, waiting for the next run |" >> "$GITHUB_STEP_SUMMARY"; continue
  fi
  regression=""
  fixed="$(jq -r --arg k "$key" 'select(.state == "closed" and .state_reason == "completed" and (.body | contains($k))) | .number' issues.jsonl | sed -n 1p)"
  [ -n "$fixed" ] && regression="Regression: same failure as #$fixed (closed as completed)."

  severity=medium
  [ "$category" = "wrong_data" ] && severity=high
  failures="$(jq -r '.failures[:20][] | .[0:500]' <<< "$row")"
  sources="$(jq -r '.sources | join(", ")' <<< "$row")"
  files="$(jq -r '.files // "src/adapters/\(.id)/index.ts"' <<< "$row")" # rows that aren't adapters name their file
  title="[protocol broken] $id adapter: $category"
  body="$(cat <<EOF
### Category

protocol broken

### Severity

$severity

### Evidence

\`\`\`text
yarn test:adapters → $id: $category ($opps opportunities)
sources: $sources
$failures
\`\`\`

Nightly run: $RUN_URL (full report in the run artifacts: adapter-report.json).
Seen in two runs in a row. $regression

### Affected files / adapters

$files
adapter: $id

### Suggested fix

Unknown. Check the source's current API / schema and update the adapter per
.claude/skills/protocol-adapter/SKILL.md without changing existing opportunity ids.

### How to verify

\`yarn test:adapters\` shows \`$id pass\`; lint, type check and build pass.

### Source

protocol-watch (nightly)

### Fingerprint

protocol-watch:$key
EOF
)"
  url="$(gh api -X POST "repos/$REPO/issues" -f title="$title" -f body="$body" -f 'labels[]=agent:triage' --jq .html_url)"
  echo "Created: $url"
  echo "| $id | $category | $opps | created $url |" >> "$GITHUB_STEP_SUMMARY"
done
