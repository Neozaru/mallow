#!/usr/bin/env bash
# protocol-discovery: checks Claude's answer again, then opens one `agent:triage` issue per pick, or one
# proposal issue when there is no pick.
# Env: GH_TOKEN (mallow-agent, issues: write), ANSWER (structured output), CLAUDE_OUTCOME, DISCOVERY_MODEL,
#      REPO, RUN_URL, GITHUB_STEP_SUMMARY.
set -euo pipefail
printf '%s' "$ANSWER" > discovery-answer.json
if [ "$CLAUDE_OUTCOME" != "success" ] || ! jq -e '(.picks | type) == "array" and (.fallback | type) == "array"' discovery-answer.json >/dev/null 2>&1; then
  echo "Claude step failed (${CLAUDE_OUTCOME:-not run}): no candidate issue this week." | tee -a "$GITHUB_STEP_SUMMARY"
  exit 1
fi
max="$(jq -r .maxPicks discovery-shortlist.json)"
# Claude's text goes into a public issue: no mentions, no headings (they would break the issue
# form), no code fences, no dedupe keys (they would hide a protocol from later runs), bounded length.
sanitize='gsub("\r"; "") | gsub("@"; "@\u200b") | gsub("```"; "") | gsub("(?m)^[ \t]*#+"; "") | gsub("protocol-(?<k>candidate|gone)"; "protocol \(.k)") | .[0:2000]'
# Valid picks only: in the shortlist, unique (keeping Claude's order), at most maxPicks.
jq -c --slurpfile s discovery-report.json --argjson max "$max" '
  [.picks[] | select(.slug as $x | $s[0].shortlist | any(.slug == $x))] | reduce .[] as $p ([]; if any(.[]; .slug == $p.slug) then . else . + [$p] end) | .[0:$max]' \
  discovery-answer.json > .agent-context/picks.json
jq -c --slurpfile s discovery-report.json '
  [.fallback[] | select(.slug as $x | $s[0].shortlist | any(.slug == $x))] | reduce .[] as $p ([]; if any(.[]; .slug == $p.slug) then . else . + [$p] end) | .[0:3]' \
  discovery-answer.json > .agent-context/fallback.json
{
  echo
  echo "#### Claude ($DISCOVERY_MODEL)"
  echo
  jq -r ".summary | $sanitize" discovery-answer.json
  echo
  ignored="$(jq -r --slurpfile p .agent-context/picks.json '[.picks[].slug] - [$p[0][].slug] | unique | join(", ")' discovery-answer.json)"
  [ -z "$ignored" ] || { echo "Ignored picks (not in the shortlist, duplicate or over the cap): $ignored"; echo; }
} >> "$GITHUB_STEP_SUMMARY"
rows=.agent-context/rows.md # table rows, written after the notes
: > "$rows"

listed=" " # slugs already in the table
while read -r pick; do
  slug="$(jq -r .slug <<< "$pick")"
  listed="$listed$slug "
  entry="$(jq -c --arg s "$slug" '.shortlist[] | select(.slug == $s)' discovery-report.json)"
  reasoning="$(jq -r ".reasoning | $sanitize" <<< "$pick")"
  body="$(jq -r --arg r "$reasoning" '.body | sub("\\{\\{ASSESSMENT\\}\\}"; $r)' <<< "$entry")"
  url="$(gh api -X POST "repos/$REPO/issues" -f title="$(jq -r .title <<< "$entry")" -f body="$body" -f 'labels[]=agent:triage' --jq .html_url)"
  echo "| $slug | \$$(jq -r '.tvlUsd / 1e6 | floor' <<< "$entry")M | picked (low risk) | created $url |" >> "$rows"
done < <(jq -c '.[]' .agent-context/picks.json)

if [ "$(jq length .agent-context/picks.json)" = "0" ]; then
  open_proposal="$(jq -r '.[] | select(.kind == "issue" and .state == "open" and (.keys | index("protocol-candidates-proposal"))) | .number' .agent-context/existing.json | sed -n 1p)"
  proposal="not opened"
  if [ "$(jq length .agent-context/fallback.json)" = "0" ]; then
    echo "No pick and no fallback: no issue." >> "$GITHUB_STEP_SUMMARY"
  elif [ -n "$open_proposal" ]; then
    echo "No low-risk pick. A proposal issue is still open (#$open_proposal): no new one." >> "$GITHUB_STEP_SUMMARY"
    proposal="not proposed (#$open_proposal still open)"
  else
    date="$(date -u +%F)"
    names="$(jq -r '[.[].slug] | join(", ")' .agent-context/fallback.json)"
    {
      printf '### Category\n\nprotocol new\n\n### Severity\n\nlow\n\n### Evidence\n\n'
      printf 'No shortlisted protocol was low-risk enough this week (Claude, %s, from DefiLlama data only, no web access).\n\n' "$DISCOVERY_MODEL"
      jq -r ".summary | $sanitize" discovery-answer.json
      printf '\nNext-best candidates, best first:\n\n'
      while read -r f; do
        slug="$(jq -r .slug <<< "$f")"
        jq -r --arg s "$slug" '.shortlist[] | select(.slug == $s) | .summary' discovery-report.json
        printf '\nRisk (Claude): %s\n\n' "$(jq -r .risk <<< "$f")"
        jq -r ".reasoning | $sanitize" <<< "$f"
        printf '\n\n'
      done < <(jq -c '.[]' .agent-context/fallback.json)
      printf 'Weekly run: %s\n\n' "$RUN_URL"
      printf '### Affected files / adapters\n\nNew adapter (none yet).\n\n'
      printf '### Suggested fix\n\nTo go ahead with one, comment its slug and add `agent:fix`: the agent ships the adapter for that one, in one PR.\n'
      printf 'Otherwise close as not planned. While this issue is open, discovery opens no other proposal.\n\n'
      printf '### How to verify\n\n`yarn test:adapters` passes for the new adapter and docs/protocols/<id>.md exists.\n\n'
      printf '### Source\n\nprotocol-discovery (weekly)\n\n'
      printf '### Fingerprint\n\nprotocol-discovery:protocol-candidates-proposal\n'
    } > .agent-context/proposal.md
    url="$(gh api -X POST "repos/$REPO/issues" -f title="Protocol candidates: none low-risk this week ($date), next best: $names" -F body=@.agent-context/proposal.md -f 'labels[]=agent:triage' --jq .html_url)"
    echo "No low-risk pick. Proposal: $url" >> "$GITHUB_STEP_SUMMARY"
    proposal="in $url"
  fi
  while read -r f; do
    listed="$listed$(jq -r .slug <<< "$f") "
    echo "| $(jq -r .slug <<< "$f") | | fallback ($(jq -r .risk <<< "$f")) | $proposal |" >> "$rows"
  done < <(jq -c '.[]' .agent-context/fallback.json)
fi

jq -r --arg p "$listed" '.shortlist[] | . as $c | select(($p | contains(" " + $c.slug + " ")) | not) | "| \(.slug) | $\(.tvlUsd / 1e6 | floor)M | not picked | - |"' discovery-report.json >> "$rows"
{
  echo
  echo "| protocol | TVL | Claude | issue |"
  echo "|---|---|---|---|"
  cat "$rows"
  echo
  echo "#### Not shortlisted"
  echo
  jq -r '.skipped[] | "- \(.slug) ($\(.tvlUsd / 1e6 | floor)M): \(.reason)"' discovery-report.json
} >> "$GITHUB_STEP_SUMMARY"
