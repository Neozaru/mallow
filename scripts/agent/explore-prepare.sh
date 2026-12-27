#!/usr/bin/env bash
# Before Claude explores (e2e-nightly, or `yarn e2e:explore`): writes the browser's starting state (test wallets watched) and the step outputs
# (prompt, model, timeout, claude_args). Known issues go in the prompt, so that they aren't reported again.
# Env: BASE_URL, GITHUB_OUTPUT, and REPO + GH_TOKEN (issues: read) to look up the known issues.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
mkdir -p e2e-results

jq --arg origin "$BASE_URL" '{
  cookies: [],
  origins: [{ origin: $origin, localStorage: [{ name: "settings", value: ({
    apiKeys: (["coinbaseKeyName", "coinbaseApiSecret", "krakenApiKey", "krakenApiSecret", "binanceApiKey", "binanceApiSecret",
      "bitstampApiKey", "bitstampApiSecret", "okxApiKey", "okxApiSecret", "okxApiPassphrase"] | map({ key: ., value: "" }) | from_entries),
    onChainAccounts: map({ address, chainType: "evm" }),
    manualPositions: []
  } | tojson) }] }]
}' e2e/wallets.json > e2e-results/storage-state.json

# Titles of the E2E issues, open or rejected. Written by mallow-agent only, so not free text from strangers.
known=""
if [ -n "${GH_TOKEN:-}" ]; then known="$(gh api --paginate "repos/$REPO/issues?state=all&per_page=100" --jq '.[]
  | select(.user.login == "mallow-agent[bot]" and ((.body // "") | contains("e2e-nightly:e2e:")))
  | select(.state == "open" or .state_reason == "not_planned") | "- \(.title)"')"; fi

"$DIR/claude-config.sh" explore >> "$GITHUB_OUTPUT"
prompt="$(cat "$DIR/explore-prompt.md")"
prompt="${prompt//'{{BASE_URL}}'/$BASE_URL}"
prompt="${prompt//'{{TURNS}}'/$(jq -r '.explore.maxTurns - 5' "$DIR/config.json")}"
prompt="${prompt//'{{SEED}}'/$(date -u +%F)}"
prompt="${prompt//'{{WALLETS}}'/$(jq -r '.[] | "  - \(.address) (\(.label))"' e2e/wallets.json)}"
prompt="${prompt//'{{KNOWN}}'/${known:-Nothing yet.}}"
delim="PROMPT_$(openssl rand -hex 16)"
{ echo "prompt<<$delim"; printf '%s\n' "$prompt"; echo "$delim"; } >> "$GITHUB_OUTPUT"
