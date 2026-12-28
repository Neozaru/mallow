#!/usr/bin/env bash
# `yarn e2e:explore [--headed]`: Claude explores the app on this machine, then each bug it reports is replayed twice.
# Same prompt, tools and limits as in e2e-nightly, but no issue is opened: the bugs are printed.
# Uses the logged-in `claude` CLI, so the subscription. ANTHROPIC_API_KEY is ignored: it would be billed per use.
# Env: E2E_BASE_URL to test a server that already runs (else `yarn build` first), E2E_CHROMIUM for another browser binary.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR/../.."
headed=false
case "${1:-}" in
  --headed) headed=true ;;
  '') ;;
  *) echo "Usage: yarn e2e:explore [--headed]" >&2; exit 2 ;;
esac
for tool in claude jq; do command -v "$tool" > /dev/null || { echo "$tool is not installed" >&2; exit 1; }; done

mkdir -p e2e-results
rm -f e2e-results/exploration.json e2e-results/findings.jsonl
if [ -z "${E2E_BASE_URL:-}" ]; then
  export PORT=3100 E2E_BASE_URL=http://localhost:3100
  if curl -fs -o /dev/null "$E2E_BASE_URL/dashboard"; then echo "Using the server already on port $PORT"; else
    TRUST_PROXY=1 node_modules/.bin/next start -p "$PORT" > e2e-results/server.log 2>&1 &
    server=$!
    trap 'kill "$server" 2> /dev/null || true' EXIT
    curl -fs -o /dev/null --retry 30 --retry-delay 1 --retry-connrefused "$E2E_BASE_URL/dashboard" \
      || { echo "The app did not start (yarn build first?): see e2e-results/server.log" >&2; exit 1; }
  fi
fi

outputs="$(mktemp)"
GITHUB_OUTPUT="$outputs" BASE_URL="$E2E_BASE_URL" GH_TOKEN='' "$DIR/explore-prepare.sh"
jq --argjson headed "$headed" --arg chromium "${E2E_CHROMIUM:-}" '.mcpServers.playwright.args |=
  (if $headed then map(select(. != "--headless")) else . end) + (if $chromium == "" then [] else ["--executable-path", $chromium] end)' \
  "$DIR/explore-mcp.json" > e2e-results/explore-mcp.json
claude_args="$(sed -n 's/^claude_args=//p' "$outputs")"
claude_args="${claude_args//"$DIR/explore-mcp.json"/e2e-results/explore-mcp.json}"
args=()
eval "args=($claude_args)" # quoted for a shell by claude-config.sh, from files of this repo
prompt="$(sed -n '/^prompt<<PROMPT_/,/^PROMPT_/p' "$outputs" | sed '1d;$d')"
rm -f "$outputs"

echo "Claude is exploring $E2E_BASE_URL ($(jq -r '.explore | "\(.model), at most \(.maxTurns) turns"' "$DIR/config.json"))..."
printf '%s\n' "$prompt" | env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN claude -p --output-format json --strict-mcp-config \
  "${args[@]}" > e2e-results/claude.json || { jq -r '.result // .subtype // .' e2e-results/claude.json >&2 || true; exit 1; }
jq -e '.structured_output' e2e-results/claude.json > e2e-results/exploration.json \
  || { echo "Claude gave no answer: see e2e-results/claude.json" >&2; exit 1; }

echo; jq -r '.summary' e2e-results/exploration.json; echo
node_modules/.bin/playwright test -c e2e --project=replay --reporter=line
if [ -s e2e-results/findings.jsonl ]; then
  echo; jq -r '"## \(.title) (\(.severity))\n\(.evidence)\nScreenshot: e2e-results/\(.screenshot)\n"' e2e-results/findings.jsonl
else
  echo "No bug that can be reproduced."
fi
