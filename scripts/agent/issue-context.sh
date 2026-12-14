#!/usr/bin/env bash
# Prints a GitHub issue (title, labels, body, comments) as markdown, for the agent's prompt.
# Read-only: it only calls `gh issue view`.
#
# Usage:
#   scripts/agent/issue-context.sh <issue-number> [--owner <login>] [--json <file>]
#
#   --owner  Login of the repo owner (the approver). Their comments are marked as approver guidance.
#   --json   Read a saved `gh issue view --json title,body,author,labels,comments,url,state` result
#            instead of calling GitHub (local dry runs, tests).
#
# Env: GH_TOKEN (when calling GitHub), GH_REPO (optional, e.g. Neozaru/mallow).
set -euo pipefail

usage() { sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; }

number=""; owner=""; json_file=""
while [ $# -gt 0 ]; do
  case "$1" in
    --owner) owner="${2:?--owner needs a value}"; shift 2 ;;
    --json) json_file="${2:?--json needs a file}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) [ -z "$number" ] || { usage >&2; exit 2; }; number="$1"; shift ;;
  esac
done
[[ "$number" =~ ^[0-9]+$ ]] || { echo "issue-context.sh: issue number required" >&2; usage >&2; exit 2; }

if [ -n "$json_file" ]; then
  data="$(cat "$json_file")"
else
  data="$(gh issue view "$number" --json title,body,author,labels,comments,url,state)"
fi

jq -r --arg n "$number" --arg owner "$owner" '
  def who($login): if $owner != "" and $login == $owner then "@\($login) (repo owner, approver)" else "@\($login)" end;
  "# Issue #\($n): \(.title)",
  "",
  "- URL: \(.url // "n/a")",
  "- State: \(.state // "n/a")",
  "- Author: \(who(.author.login // "unknown"))",
  "- Labels: \([.labels[]?.name] | join(", "))",
  "",
  "## Body",
  "",
  (.body // "" | if . == "" then "_(empty)_" else . end),
  "",
  "## Comments (\(.comments | length))",
  (.comments[]? | "", "### \(who(.author.login // "unknown")) at \(.createdAt // "?")", "", .body)
' <<< "$data"
