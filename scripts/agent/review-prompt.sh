#!/usr/bin/env bash
# Renders the agent-review prompt (scripts/agent/review-prompt.md) for one PR. Pure: no network.
#
# Usage:
#   scripts/agent/review-prompt.sh --pr <n> --branch <agent/...> --nonce <hex> [--base main]
#                                  [--repo owner/name] [--context-file path] [--reply-file path]
set -euo pipefail

usage() { sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; }

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
pr=""; branch=""; nonce=""; base="main"; repo="${GITHUB_REPOSITORY:-Neozaru/mallow}"
context_file=".agent-context/pr.md"; reply_file=".agent-context/reply.md"
while [ $# -gt 0 ]; do
  case "$1" in
    --pr) pr="${2:?}"; shift 2 ;;
    --branch) branch="${2:?}"; shift 2 ;;
    --nonce) nonce="${2:?}"; shift 2 ;;
    --base) base="${2:?}"; shift 2 ;;
    --repo) repo="${2:?}"; shift 2 ;;
    --context-file) context_file="${2:?}"; shift 2 ;;
    --reply-file) reply_file="${2:?}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
[[ "$pr" =~ ^[0-9]+$ ]] || { echo "review-prompt.sh: --pr <number> required" >&2; exit 2; }
[[ "$branch" =~ ^agent/[A-Za-z0-9._/-]+$ ]] || { echo "review-prompt.sh: --branch agent/... required" >&2; exit 2; }
[[ "$nonce" =~ ^[A-Za-z0-9]{8,}$ ]] || { echo "review-prompt.sh: --nonce <8+ alnum chars> required" >&2; exit 2; }

prompt="$(cat "$DIR/review-prompt.md")"
prompt="${prompt//'{{PR}}'/$pr}"
prompt="${prompt//'{{REPO}}'/$repo}"
prompt="${prompt//'{{BRANCH}}'/$branch}"
prompt="${prompt//'{{BASE}}'/$base}"
prompt="${prompt//'{{NONCE}}'/$nonce}"
prompt="${prompt//'{{CONTEXT_FILE}}'/$context_file}"
prompt="${prompt//'{{REPLY_FILE}}'/$reply_file}"
printf '%s\n' "$prompt"
