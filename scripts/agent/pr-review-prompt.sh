#!/usr/bin/env bash
# Renders the agent-pr-review prompt (scripts/agent/pr-review-prompt.md) for one PR. Pure: no network.
#
# Usage:
#   scripts/agent/pr-review-prompt.sh --pr <n> --nonce <hex> [--base main] [--repo owner/name]
#                                     [--context-file path] [--diff-file path] [--decisions-dir path]
set -euo pipefail

usage() { sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'; }

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
pr=""; nonce=""; base="main"; repo="${GITHUB_REPOSITORY:-Neozaru/mallow}"; context_file=".agent-context/pr.md"
diff_file=".agent-context/full.diff"; decisions_dir=".agent-context/decisions"
while [ $# -gt 0 ]; do
  case "$1" in
    --pr) pr="${2:?}"; shift 2 ;;
    --nonce) nonce="${2:?}"; shift 2 ;;
    --base) base="${2:?}"; shift 2 ;;
    --repo) repo="${2:?}"; shift 2 ;;
    --context-file) context_file="${2:?}"; shift 2 ;;
    --diff-file) diff_file="${2:?}"; shift 2 ;;
    --decisions-dir) decisions_dir="${2:?}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
[[ "$pr" =~ ^[0-9]+$ ]] || { echo "pr-review-prompt.sh: --pr <number> required" >&2; exit 2; }
[[ "$nonce" =~ ^[A-Za-z0-9]{8,}$ ]] || { echo "pr-review-prompt.sh: --nonce <8+ alnum chars> required" >&2; exit 2; }

prompt="$(cat "$DIR/pr-review-prompt.md")"
prompt="${prompt//'{{PR}}'/$pr}"
prompt="${prompt//'{{REPO}}'/$repo}"
prompt="${prompt//'{{BASE}}'/$base}"
prompt="${prompt//'{{NONCE}}'/$nonce}"
prompt="${prompt//'{{CONTEXT_FILE}}'/$context_file}"
prompt="${prompt//'{{DIFF_FILE}}'/$diff_file}"
prompt="${prompt//'{{DECISIONS_DIR}}'/$decisions_dir}"
printf '%s\n' "$prompt"
