#!/usr/bin/env bash
# protocol-discovery: run summary, and one `protocol removed` issue per covered protocol gone from DefiLlama.
# Env: GH_TOKEN (mallow-agent, issues: write), REPO, GITHUB_STEP_SUMMARY.
set -euo pipefail
{
  echo "### Protocol discovery $(date -u +%F)"
  echo
  jq -r '"\(.poolsKept) of \(.poolsTotal) DefiLlama pools kept (single-asset stablecoin, mallow chains, ≥ $\(.minPoolTvlUsd / 1e6)M TVL each). Shortlist: \(.shortlist | length)."' discovery-report.json
  jq -e .protocolsLoaded discovery-report.json >/dev/null || echo "DefiLlama /protocols was unavailable: no names or risk notes."
  echo
  echo "#### Covered protocols"
  echo
  echo "| adapter | DefiLlama slugs | TVL kept | status |"
  echo "|---|---|---|---|"
} >> "$GITHUB_STEP_SUMMARY"
jq -c '.covered[]' discovery-report.json | while read -r row; do
  adapter="$(jq -r .adapter <<< "$row")"
  status="$(jq -r .status <<< "$row")"
  line="| $adapter | $(jq -r '.slugs | join(", ") | if . == "" then "-" else . end' <<< "$row") | \$$(jq -r '.tvlUsd / 1e6 | floor' <<< "$row")M"
  case "$status" in
    ok) echo "$line | ok |" >> "$GITHUB_STEP_SUMMARY"; continue ;;
    below_threshold) echo "$line | **below threshold** (summary only) |" >> "$GITHUB_STEP_SUMMARY"; continue ;;
    not_tracked) echo "$line | not tracked separately on DefiLlama |" >> "$GITHUB_STEP_SUMMARY"; continue ;;
  esac
  key="$(jq -r .issue.key <<< "$row")"
  hit() { jq -r --arg k "$key" ".[] | select(.kind == \"issue\" and ($1) and (.keys | index(\$k))) | .number" .agent-context/existing.json | sed -n 1p; }
  open_hit="$(hit '.state == "open"')"
  rejected="$(hit '.state == "closed" and .reason != "completed"')"
  fixed="$(hit '.state == "closed" and .reason == "completed"')"
  if [ -n "$open_hit" ]; then echo "$line | **gone**, already open #$open_hit |" >> "$GITHUB_STEP_SUMMARY"; continue; fi
  if [ -n "$rejected" ]; then echo "$line | **gone**, rejected #$rejected, skipped |" >> "$GITHUB_STEP_SUMMARY"; continue; fi
  body="$(jq -r .issue.body <<< "$row")"
  [ -n "$fixed" ] && body="$(printf '%s\n\nRegression: same as #%s (closed as completed).' "$body" "$fixed")"
  url="$(gh api -X POST "repos/$REPO/issues" -f title="$(jq -r .issue.title <<< "$row")" -f body="$body" -f 'labels[]=agent:triage' --jq .html_url)"
  echo "$line | **gone**, created $url |" >> "$GITHUB_STEP_SUMMARY"
done
