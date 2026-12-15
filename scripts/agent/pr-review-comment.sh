#!/usr/bin/env bash
# Renders the agent-pr-review comment (markdown) from Claude's structured output. Pure: no network.
# The first line is the marker the workflow uses to find and update its previous comment.
#
# Usage:
#   scripts/agent/pr-review-comment.sh --sha <head-sha> --model <id> --run-url <url> (--review <file> | --failed <outcome>)
#
#   --review  JSON file matching scripts/agent/pr-review-schema.json.
#   --failed  No usable review (Claude step outcome, e.g. failure): render a short failure note instead.
set -euo pipefail

usage() { sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; }

MARKER='<!-- mallow-agent:pr-review -->'
sha=""; model=""; run_url=""; review=""; failed=""
while [ $# -gt 0 ]; do
  case "$1" in
    --sha) sha="${2:?}"; shift 2 ;;
    --model) model="${2:?}"; shift 2 ;;
    --run-url) run_url="${2:?}"; shift 2 ;;
    --review) review="${2:?}"; shift 2 ;;
    --failed) failed="${2:?}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
[ -n "$sha" ] && [ -n "$model" ] && [ -n "$run_url" ] || { usage >&2; exit 2; }

footer="_Reviewed commit \`${sha:0:7}\` with \`$model\` ([run]($run_url)). Automatic review: it never approves or blocks; Neozaru decides. Updated on each push._"

if [ -n "$failed" ] || [ -z "$review" ] || ! jq -e '.verdict' "$review" > /dev/null 2>&1; then
  printf '%s\n### 🤖 Automatic review: not available\n\nThe review run ended without a result (Claude step: `%s`). See the run log.\n\n%s\n' \
    "$MARKER" "${failed:-no output}" "$footer"
  exit 0
fi

# '@' gets a zero-width space after it so the review never pings anyone (or triggers @mallow-agent).
jq -r --arg marker "$MARKER" --arg footer "$footer" '
  def safe: tostring | gsub("@"; "@​") | gsub("\r"; "");
  def oneline: safe | gsub("\n+"; " ");
  def loc: "`\(.file | oneline)\(if .line then ":\(.line)" else "" end)`";
  def findings($xs): if ($xs | length) == 0 then "_None._" else ($xs | map("- \(loc): \(.issue | oneline)") | join("\n")) end;
  def icon: {"pass": "✅", "fail": "❌", "pending": "⏳", "skipped": "➖"}[.] // "?";
  $marker,
  (if .verdict == "looks_good" then "### 🤖 Automatic review: ✅ looks good" else "### 🤖 Automatic review: ⚠️ concerns" end),
  "",
  (.summary | safe),
  "",
  "**Blocking issues (\(.blocking | length))**",
  "",
  findings(.blocking),
  "",
  "**Non-blocking nits (\(.nits | length))**",
  "",
  findings(.nits),
  "",
  "**CI (as seen by the review)**",
  "",
  (if (.ci | length) == 0 then "_None reported._" else
    (.ci | map("- \(.result | icon) `\(.name | oneline)`: \(.details | oneline)") | join("\n")) end),
  "",
  $footer
' "$review"
