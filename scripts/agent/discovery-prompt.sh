#!/usr/bin/env bash
# protocol-discovery: step outputs for the Claude step (prompt, model, timeout, claude_args).
# Env: REPO, GITHUB_OUTPUT. Reads discovery-shortlist.json.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
"$DIR/claude-config.sh" discovery >> "$GITHUB_OUTPUT"
prompt="$(cat "$DIR/discovery-prompt.md")"
prompt="${prompt//'{{REPO}}'/$REPO}"
prompt="${prompt//'{{SHORTLIST_FILE}}'/discovery-shortlist.json}"
prompt="${prompt//'{{MAX_PICKS}}'/$(jq -r .maxPicks discovery-shortlist.json)}"
delim="PROMPT_$(openssl rand -hex 16)"
{ echo "prompt<<$delim"; printf '%s\n' "$prompt"; echo "$delim"; } >> "$GITHUB_OUTPUT"
