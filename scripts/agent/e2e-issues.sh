#!/usr/bin/env bash
# e2e-nightly: opens at most MAX_ISSUES `agent:triage` issues from e2e-results/findings.jsonl (failed checks first, then
# what the agent found and the replay confirmed), each with its screenshot. Same dedupe as protocol-watch: skip when an
# open or a rejected ("not planned") issue has the key; an issue closed as completed means a regression → new issue.
#
# Screenshots: the GitHub API can't attach images to issues, so they are pushed to the branch `e2e-screenshots` of this
# repo (never merged) and linked by commit. The repo and its branches are public: only the public test wallets show.
#
# Env: GH_TOKEN (mallow-agent; issues: write, contents: write), REPO, RUN_URL, GITHUB_STEP_SUMMARY.
#      SCREENSHOTS_REMOTE (tests only).
set -euo pipefail
MAX_ISSUES=3
BRANCH=e2e-screenshots
results="$PWD/e2e-results"
row() { echo "| $1 | $2 |" >> "$GITHUB_STEP_SUMMARY"; }

if [ -f "$results/exploration.json" ]; then
  { echo "### Exploration"; echo; jq -r '.summary | gsub("@"; "@\u200b") | gsub("[<>`|]"; "")' "$results/exploration.json"; echo; } >> "$GITHUB_STEP_SUMMARY"
fi
if [ ! -s "$results/findings.jsonl" ]; then echo "No finding tonight." | tee -a "$GITHUB_STEP_SUMMARY"; exit 0; fi

gh api --paginate "repos/$REPO/issues?state=all&per_page=100" \
  --jq '.[] | select(.pull_request == null) | {number, state, state_reason, body: (.body // "")}' > "$results/issues.jsonl"
# Whole lines only: `e2e:check:pro` must not match `e2e:check:pro-with-...`.
known() { # <key> <open|not_planned|completed> → issue number
  jq -r --arg line "e2e-nightly:$1" --arg s "$2" '
    select(if $s == "open" then .state == "open" else .state == "closed" and .state_reason == $s end)
    | select(.body | gsub("\r"; "") | split("\n") | index($line)) | .number' "$results/issues.jsonl" | sed -n 1p
}

# One line per key (the same check fails on desktop and mobile), checks first, worst first.
jq -cs 'map(. + { rank: ((if .source == "check" then 0 else 10 end) + ({ high: 0, medium: 1, low: 2 }[.severity])) })
  | group_by(.key) | map(sort_by(.rank)[0]) | sort_by(.rank) | .[]' "$results/findings.jsonl" > "$results/unique.jsonl"

{ echo "### E2E findings"; echo; echo "| finding | issue |"; echo "|---|---|"; } >> "$GITHUB_STEP_SUMMARY"
new="$results/new.jsonl"; : > "$new"
while read -r finding; do
  key="$(jq -r .key <<< "$finding")"
  open="$(known "$key" open)"
  rejected="$(known "$key" not_planned)"
  if [ -n "$open" ]; then row "\`$key\`" "already open #$open"
  elif [ -n "$rejected" ]; then row "\`$key\`" "rejected #$rejected, skipped"
  elif [ "$(wc -l < "$new")" -ge "$MAX_ISSUES" ]; then row "\`$key\`" "over the limit of $MAX_ISSUES a night, not opened"
  else echo "$finding" >> "$new"; fi
done < "$results/unique.jsonl"
[ -s "$new" ] || exit 0

# Screenshots of the new issues, in one commit. Without them the issues are still opened.
images=""
shots="$(mktemp -d)"
day="$(date -u +%F)-${GITHUB_RUN_ID:-local}"
push_screenshots() {
  cd "$shots"
  git init -q
  git config user.name 'mallow-agent[bot]'; git config user.email 'mallow-agent[bot]@users.noreply.github.com'
  git remote add origin "${SCREENSHOTS_REMOTE:-https://github.com/$REPO.git}"
  if git ls-remote --exit-code origin "refs/heads/$BRANCH" > /dev/null; then
    git fetch -q --depth 1 origin "$BRANCH" && git checkout -q -b "$BRANCH" FETCH_HEAD || return 1
  else
    git checkout -q --orphan "$BRANCH"
    echo "Screenshots linked from the issues opened by e2e-nightly. Never merged." > README.md
  fi
  mkdir -p "$day"
  jq -r '.screenshot // empty' "$new" | while read -r file; do cp "$results/$(basename "$file")" "$day/"; done
  git add . && git commit -q --allow-empty -m "screenshots $day" && git push -q origin "$BRANCH" || return 1
  git rev-parse HEAD > "$results/screenshots-sha"
}
# The token goes through git's environment, not on a command line or in a remote URL.
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader
GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GH_TOKEN" | base64 -w0)"; export GIT_CONFIG_VALUE_0
if ( push_screenshots ); then
  images="https://raw.githubusercontent.com/$REPO/$(cat "$results/screenshots-sha")/$day"
else
  echo "Screenshots could not be pushed: see the run artifact." >> "$GITHUB_STEP_SUMMARY"
fi

while read -r finding; do
  key="$(jq -r .key <<< "$finding")"
  shot="$(jq -r '.screenshot // empty' <<< "$finding")"
  image="No screenshot."
  [ -z "$images" ] || [ -z "$shot" ] || image="![Screenshot]($images/$(basename "$shot"))"
  fixed="$(known "$key" completed)"
  regression=""
  [ -z "$fixed" ] || regression="Regression: same failure as #$fixed (closed as completed)."
  # Page text and Claude's text go into a public issue: no mentions, no code fences.
  body="$(jq -r --arg image "$image" --arg run "$RUN_URL" --arg regression "$regression" '
    def safe: gsub("\r"; "") | gsub("@"; "@\u200b") | gsub("```"; "") | .[0:4000];
    "### Category", "", "bug", "",
    "### Severity", "", .severity, "",
    "### Evidence", "", "```text", (.evidence | safe), "```", "", $image, "",
    (if .source == "check" then "Scripted check, failed twice in a row (" + .device + ")."
     else "Found by the exploring agent, replayed twice by a script (" + .device + ")." end),
    "Run: " + $run + " (full report in its artifacts). " + $regression, "",
    "### Affected files / adapters", "", "Unknown (page: see Evidence)", "",
    "### Suggested fix", "", "Unknown. Find the cause first; if the check is wrong, fix the check.", "",
    "### How to verify", "", .verify, "",
    "### Source", "", "e2e (nightly)", "",
    "### Fingerprint", "", "e2e-nightly:" + .key' <<< "$finding")"
  title="$(jq -r '.title | gsub("[\r\n]+"; " ") | gsub("@"; "@\u200b") | .[0:160]' <<< "$finding")"
  url="$(gh api -X POST "repos/$REPO/issues" -f title="$title" -f body="$body" -f 'labels[]=agent:triage' --jq .html_url)"
  echo "Created: $url"
  row "\`$key\`" "created $url"
done < "$new"
