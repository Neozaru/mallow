#!/usr/bin/env bash
# Renders the agent-pr-review comment (markdown) from Claude's structured output. Pure: no network.
# The first line is the marker the workflow uses to find and update its previous comment.
#
# Usage:
#   scripts/agent/pr-review-comment.sh --sha <head-sha> --model <id> --run-url <url> (--review <file> | --failed <outcome>)
#                                      [--sensitive <file>]
#
#   --review  JSON file matching scripts/agent/pr-review-schema.json.
#   --failed  No usable review (Claude step outcome, e.g. failure): render a short failure note instead.
#   --sensitive  File listing changed paths that steer the agent or CI (one per line, may be empty or absent).
set -euo pipefail

usage() { sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; }

MARKER='<!-- mallow-agent:pr-review -->'
sha=""; model=""; run_url=""; review=""; failed=""; sensitive=""
while [ $# -gt 0 ]; do
  case "$1" in
    --sha) sha="${2:?}"; shift 2 ;;
    --model) model="${2:?}"; shift 2 ;;
    --run-url) run_url="${2:?}"; shift 2 ;;
    --review) review="${2:?}"; shift 2 ;;
    --failed) failed="${2:?}"; shift 2 ;;
    --sensitive) sensitive="${2:?}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
[ -n "$sha" ] && [ -n "$model" ] && [ -n "$run_url" ] || { usage >&2; exit 2; }

footer="_Reviewed commit \`${sha:0:7}\` with \`$model\` ([run]($run_url)). Automatic review: it never approves or blocks; Neozaru decides. Updated on each push._"

# Not a model judgement: listed whenever a mallow-agent PR touches its own rules, whatever the review says.
notice=""
if [ -n "$sensitive" ] && [ -s "$sensitive" ]; then
  notice="$(printf '🔑 **This PR changes the agent'"'"'s own rules or checks. Read these yourself:** %s' \
    "$(tr -d '`' < "$sensitive" | sed 's/.*/`&`/' | paste -sd ' ' -)")"
fi

if [ -n "$failed" ] || [ -z "$review" ] || ! jq -e '.verdict' "$review" > /dev/null 2>&1; then
  printf '%s\n### 🤖 Automatic review: not available\n\nThe review run ended without a result (Claude step: `%s`). See the run log.\n\n%s%s\n' \
    "$MARKER" "${failed:-no output}" "${notice:+$notice$'\n\n'}" "$footer"
  exit 0
fi

# '@' gets a zero-width space after it so the review never pings anyone (or triggers @mallow-agent).
jq -r --arg marker "$MARKER" --arg footer "$footer" --arg notice "$notice" '
  def safe: tostring | gsub("@"; "@​") | gsub("\r"; "");
  def oneline: safe | gsub("\n+"; " ");
  def loc: "`\(.file | oneline)\(if .line then ":\(.line)" else "" end)`";
  def items($xs): $xs | map("- \(loc): \(.issue | oneline)") | join("\n");
  def section($title; $body): if ($body | length) == 0 then empty else "", "**\($title)**", "", $body end;
  (.ci // [] | map(select(.result == "fail"))) as $failing |
  $marker,
  (if .verdict == "looks_good" then "### 🤖 Automatic review: ✅ looks good" else "### 🤖 Automatic review: ⚠️ concerns" end),
  (if $notice == "" then empty else "", $notice end),
  (if (.blocking | length) + (.nits | length) + ($failing | length) == 0 then "", "No issues found." else empty end),
  section("Blocking"; items(.blocking)),
  section("Nits"; items(.nits)),
  section("Failing CI"; $failing | map("- ❌ `\(.name | oneline)`: \(.details | oneline)") | join("\n")),
  "",
  $footer
' "$review"
