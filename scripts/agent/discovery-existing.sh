#!/usr/bin/env bash
# protocol-discovery: lists the issues and PRs that carry a discovery key into .agent-context/existing.json, so
# nothing is proposed twice. The issues endpoint lists PRs too.
# Env: GH_TOKEN (read), REPO.
set -euo pipefail
mkdir -p .agent-context
echo ".agent-context/" >> .git/info/exclude
gh api --paginate "repos/$REPO/issues?state=all&per_page=100" --jq '.[] | {
    number,
    kind: (if .pull_request then "pr" else "issue" end),
    state,
    reason: (if .pull_request then (if .pull_request.merged_at then "merged" else (if .state == "closed" then "unmerged" else null end) end) else .state_reason end),
    keys: ([(.body // "") | scan("protocol-(?:candidate|gone):[A-Za-z0-9._-]+|protocol-candidates-proposal")] | unique)
  } | select(.keys | length > 0)' | jq -s . > .agent-context/existing.json
echo "Issues/PRs with a discovery key: $(jq length .agent-context/existing.json)"
