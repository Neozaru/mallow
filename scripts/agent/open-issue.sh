#!/usr/bin/env bash
# Opens a GitHub issue labelled `agent:triage`, as the mallow-agent App, from a markdown file in the
# agent-report format (see docs/agent/seed-issues/ and .github/ISSUE_TEMPLATE/agent-report.yml).
#
# Usage:
#   scripts/agent/open-issue.sh <file.md> [--dry-run] [--repo owner/name]
#
# File format: a front matter block with `title:`, then the body with the issue-form headings
# (### Category, ### Severity, ### Evidence, ### Affected files / adapters, ### Suggested fix,
#  ### How to verify, ### Source, ### Fingerprint).
#
# Dedupe: if the body has a Fingerprint, the script searches the repo's issues (open AND closed, so a
# rejected issue is not reopened every night) and does nothing when one already carries it.
#
# --dry-run  Validate and print what would be sent. No network, no token.
# Token: ~/.config/mallow-agent/token.sh (override with MALLOW_AGENT_TOKEN_CMD). Never printed.
# Needs: bash, jq, curl.
set -euo pipefail

usage() { sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; }

file=""; dry_run=false; repo="${MALLOW_AGENT_REPO:-Neozaru/mallow}"
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) dry_run=true; shift ;;
    --repo) repo="${2:?--repo needs owner/name}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    -*) usage >&2; exit 2 ;;
    *) [ -z "$file" ] || { usage >&2; exit 2; }; file="$1"; shift ;;
  esac
done
[ -n "$file" ] && [ -f "$file" ] || { echo "open-issue.sh: file not found: ${file:-<none>}" >&2; exit 2; }

# --- Parse: front matter (title) + body ------------------------------------------------------------
[ "$(head -1 "$file")" = "---" ] || { echo "open-issue.sh: $file must start with a '---' front matter" >&2; exit 1; }
fm_end="$(awk 'NR > 1 && /^---$/ { print NR; exit }' "$file")"
[ -n "$fm_end" ] || { echo "open-issue.sh: unterminated front matter in $file" >&2; exit 1; }
title="$(sed -n "2,$((fm_end - 1))p" "$file" | sed -n 's/^title:[[:space:]]*//p' | sed -n 1p)"
title="${title#\"}"; title="${title%\"}"
body="$(tail -n "+$((fm_end + 1))" "$file" | sed '/./,$!d')"
[ -n "$title" ] || { echo "open-issue.sh: missing 'title:' in front matter" >&2; exit 1; }

section() { # first non-empty line under "### <name>"
  awk -v h="### $1" '$0 == h { f = 1; next } f && /^### / { exit } f && NF { print; exit }' <<< "$body"
}
missing=()
for h in "Category" "Severity" "Evidence" "Affected files / adapters" "Suggested fix" "How to verify" "Source"; do
  grep -qxF "### $h" <<< "$body" || missing+=("$h")
done
[ ${#missing[@]} -eq 0 ] || { echo "open-issue.sh: missing sections: ${missing[*]}" >&2; exit 1; }

category="$(section Category)"
severity="$(section Severity)"
case "$category" in bug|security|"protocol broken"|"protocol new"|"protocol removed") ;; *)
  echo "open-issue.sh: invalid Category '$category'" >&2; exit 1 ;; esac
case "$severity" in critical|high|medium|low) ;; *)
  echo "open-issue.sh: invalid Severity '$severity'" >&2; exit 1 ;; esac
fingerprint="$(section Fingerprint || true)"
[ "$fingerprint" = "_No response_" ] && fingerprint=""

payload="$(jq -n --arg title "$title" --arg body "$body" '{title: $title, body: $body, labels: ["agent:triage"]}')"

if $dry_run; then
  echo "DRY RUN: nothing sent."
  echo "repo:        $repo"
  echo "title:       $title"
  echo "category:    $category"
  echo "severity:    $severity"
  echo "fingerprint: ${fingerprint:-<none>}"
  echo "labels:      agent:triage"
  echo "body:        $(wc -l <<< "$body") lines, $(wc -c <<< "$body") bytes"
  [ -n "$fingerprint" ] && echo "would search: repo:$repo is:issue in:body \"$fingerprint\" (skip if found)"
  echo "would POST:  https://api.github.com/repos/$repo/issues"
  exit 0
fi

# --- Live -----------------------------------------------------------------------------------------
token_cmd="${MALLOW_AGENT_TOKEN_CMD:-$HOME/.config/mallow-agent/token.sh}"
GH_TOKEN="$("$token_cmd")"
[ -n "$GH_TOKEN" ] && [ "$GH_TOKEN" != "null" ] || { echo "open-issue.sh: could not get an App token" >&2; exit 1; }

api() {
  curl -fsS -H "Authorization: Bearer $GH_TOKEN" -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" "$@"
}

if [ -n "$fingerprint" ]; then
  q="$(jq -rn --arg q "repo:$repo is:issue in:body \"$fingerprint\"" '$q | @uri')"
  existing="$(api "https://api.github.com/search/issues?q=$q&per_page=1" | jq -r '.items[0].html_url // empty')"
  if [ -n "$existing" ]; then
    echo "Already reported (fingerprint $fingerprint): $existing"
    exit 0
  fi
fi

api -X POST "https://api.github.com/repos/$repo/issues" -d "$payload" | jq -r '"Created #\(.number): \(.html_url)"'
