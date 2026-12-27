#!/usr/bin/env bash
# CI, live adapter tests: writes the run summary from adapter-report.json. An adapter whose source or RPC could not be
# reached doesn't fail the job, so it is announced as not tested: a green job must not read as "all adapters work".
# Env: GITHUB_STEP_SUMMARY.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[ -f adapter-report.json ] || { echo "No adapter-report.json" >> "$GITHUB_STEP_SUMMARY"; exit 0; }
"$DIR/redact-report.sh" adapter-report.json # public artifact: no RPC key
total="$(jq '.rows | length' adapter-report.json)"
untested="$(jq -r '[.rows[] | select(.category == "inconclusive") | .id] | join(", ")' adapter-report.json)"
count="$(jq '[.rows[] | select(.category == "inconclusive")] | length' adapter-report.json)"
{
  echo "### Adapter contract tests (non-blocking)"
  echo
  if [ "$count" -gt 0 ]; then
    echo "> ⚠️ **$count of $total adapters not tested**: $untested (source or RPC unreachable)."
    echo
  fi
  echo "| adapter | category | opportunities | failures |"
  echo "|---|---|---|---|"
  jq -r '.rows[] | "| \(.id) | \(if .category == "inconclusive" then "⚠️ not tested" else .category end) | \(.opportunities) | \(.failures | length) |"' adapter-report.json
} >> "$GITHUB_STEP_SUMMARY"
# Shown on the PR's checks page, next to the green job.
if [ "$count" -gt 0 ]; then echo "::warning title=$count of $total adapters not tested::$untested: source or RPC unreachable"; fi
