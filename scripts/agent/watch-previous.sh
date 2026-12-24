#!/usr/bin/env bash
# protocol-watch: downloads the adapter report of the latest earlier run into prev/ (two-night rule).
# None found: fine, watch-issues.sh then only reports.
# Env: GH_TOKEN (actions: read), REPO, RUN_ID.
set -uo pipefail
runs="$(gh api "repos/$REPO/actions/workflows/protocol-watch.yml/runs?status=completed&per_page=20" \
  --jq ".workflow_runs[] | select(.id != $RUN_ID) | .id")" || runs=""
for run in $runs; do
  if gh run download "$run" -R "$REPO" -n adapter-report -D prev 2>/dev/null && [ -f prev/adapter-report.json ]; then
    echo "Previous report: run $run"; exit 0
  fi
done
echo "No previous report found."
