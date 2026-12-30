#!/usr/bin/env bash
# Renders the conflict prompt (scripts/agent/conflicts-prompt.md) for one PR. Pure: no network.
#
# Usage:
#   scripts/agent/conflicts-prompt.sh --pr <n> --branch <agent/...> --main-sha <sha> --nonce <hex> [--base main]
#                                     [--repo owner/name]
set -euo pipefail

usage() { sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; }

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
pr=""; branch=""; main_sha=""; nonce=""; base="main"; repo="${GITHUB_REPOSITORY:-Neozaru/mallow}"
while [ $# -gt 0 ]; do
  case "$1" in
    --pr) pr="${2:?}"; shift 2 ;;
    --branch) branch="${2:?}"; shift 2 ;;
    --main-sha) main_sha="${2:?}"; shift 2 ;;
    --nonce) nonce="${2:?}"; shift 2 ;;
    --base) base="${2:?}"; shift 2 ;;
    --repo) repo="${2:?}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
[[ "$pr" =~ ^[0-9]+$ ]] || { echo "conflicts-prompt.sh: --pr <number> required" >&2; exit 2; }
[[ "$branch" =~ ^agent/[A-Za-z0-9._/-]+$ ]] || { echo "conflicts-prompt.sh: --branch agent/... required" >&2; exit 2; }
[[ "$main_sha" =~ ^[0-9a-f]{40,}$ ]] || { echo "conflicts-prompt.sh: --main-sha <commit> required" >&2; exit 2; }
[[ "$nonce" =~ ^[A-Za-z0-9]{8,}$ ]] || { echo "conflicts-prompt.sh: --nonce <8+ alnum chars> required" >&2; exit 2; }

prompt="$(cat "$DIR/conflicts-prompt.md")"
prompt="${prompt//'{{PR}}'/$pr}"
prompt="${prompt//'{{REPO}}'/$repo}"
prompt="${prompt//'{{BRANCH}}'/$branch}"
prompt="${prompt//'{{BASE}}'/$base}"
prompt="${prompt//'{{MAIN_SHA}}'/$main_sha}"
prompt="${prompt//'{{NONCE}}'/$nonce}"
prompt="${prompt//'{{CONTEXT_FILE}}'/.agent-context/pr.md}"
prompt="${prompt//'{{REPLY_FILE}}'/.agent-context/reply.md}"
prompt="${prompt//'{{STOP_FILE}}'/.agent-context/stop.md}"
printf '%s\n' "$prompt"
