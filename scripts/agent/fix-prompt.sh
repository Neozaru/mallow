#!/usr/bin/env bash
# Renders the agent-fix prompt (scripts/agent/fix-prompt.md) for one issue. Pure: no network.
#
# Usage:
#   scripts/agent/fix-prompt.sh --issue <n> [--repo owner/name]
#   scripts/agent/fix-prompt.sh --issue <n> --title <issue title> --print-branch
#
#   --print-branch  Print only the branch name (agent/issue-<n>-<slug>) and exit.
set -euo pipefail

usage() { sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; }

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
issue=""; title=""; repo="${GITHUB_REPOSITORY:-Neozaru/mallow}"
print_branch=false
while [ $# -gt 0 ]; do
  case "$1" in
    --issue) issue="${2:?}"; shift 2 ;;
    --title) title="${2?}"; shift 2 ;;
    --repo) repo="${2:?}"; shift 2 ;;
    --print-branch) print_branch=true; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
[[ "$issue" =~ ^[0-9]+$ ]] || { echo "fix-prompt.sh: --issue <number> required" >&2; exit 2; }

# Slug: lowercase ASCII words from the title, at most 40 chars, no leading/trailing dash.
slug="$(printf '%s' "$title" | LC_ALL=C tr '[:upper:]' '[:lower:]' | LC_ALL=C tr -c 'a-z0-9' '-' \
  | tr -s '-' | cut -c1-40 | sed 's/^-*//; s/-*$//')"
branch="agent/issue-${issue}${slug:+-$slug}"

if $print_branch; then echo "$branch"; exit 0; fi

prompt="$(cat "$DIR/fix-prompt.md")"
prompt="${prompt//'{{ISSUE}}'/$issue}"
prompt="${prompt//'{{REPO}}'/$repo}"
prompt="${prompt//'{{CONTEXT_FILE}}'/.agent-context/issue.md}"
prompt="${prompt//'{{PR_TITLE_FILE}}'/.agent-context/pr-title.txt}"
prompt="${prompt//'{{PR_BODY_FILE}}'/.agent-context/pr-body.md}"
prompt="${prompt//'{{STOP_FILE}}'/.agent-context/stop.md}"
printf '%s\n' "$prompt"
