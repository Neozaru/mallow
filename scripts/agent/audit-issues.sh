#!/usr/bin/env bash
# code-audit, `report` job: opens one `agent:triage` issue per proven bug, up to maxIssues (scripts/agent/config.json).
# Same dedupe as e2e-nightly: skip when an open or a rejected ("not planned") issue has the key; closed as completed means
# a regression → new issue. Runs no code from audit-result/, which an agent wrote.
#
# A security problem gets an issue without any detail, because everything here is public.
#
# Env: GH_TOKEN (mallow-agent, issues: write), REPO, RUN_URL, GITHUB_STEP_SUMMARY.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$DIR/has-secret.sh"
result=audit-result
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
say() { echo "$1" | tee -a "$GITHUB_STEP_SUMMARY"; }

run="$(cat "$result/run.json")"
state="$(jq -r .state <<< "$run")"
max="$(jq -r --arg r "$(jq -r .role <<< "$run")" '.[$r].maxIssues' "$DIR/config.json")"
{ echo "### Code audit: findings"; echo; } >> "$GITHUB_STEP_SUMMARY"
say "$(jq -r '"Claude opened \(.read) of the \(.total) files in scope." + (if .state == "cut" then " It ran out of turns (maxTurns in scripts/agent/config.json)." else "" end)' <<< "$run")"

gh api --paginate "repos/$REPO/issues?state=all&per_page=100" \
  --jq '.[] | select(.pull_request == null) | {number, state, state_reason, body: (.body // "")}' > "$tmp/issues.jsonl"
known() { # <fingerprint> <open|not_planned|completed> → issue number
  jq -r --arg line "$1" --arg s "$2" '
    select(if $s == "open" then .state == "open" else .state == "closed" and .state_reason == $s end)
    | select(.body | gsub("\r"; "") | split("\n") | index($line)) | .number' "$tmp/issues.jsonl" | sed -n 1p
}
create() { # <title> <body file>
  gh api -X POST "repos/$REPO/issues" -f title="$1" -F body=@"$2" -f 'labels[]=agent:triage' --jq .html_url
}

opened=0
while read -r finding; do
  title="$(jq -r '.title | gsub("[\r\n]+"; " ") | gsub("@"; "@\u200b") | .[0:150]' <<< "$finding")"
  key="code-audit:$(jq -r '"\(.impact):\(.file):\(.symbol)"' <<< "$finding")"
  if ! [[ "$key" =~ ^code-audit:(wrong_amount|wrong_apy|missing_position|page_blocked):[]A-Za-z0-9_./[-]+:[A-Za-z0-9_$]+$ ]]; then
    say "- Refused: malformed finding"; continue
  fi
  open="$(known "$key" open)"; rejected="$(known "$key" not_planned)"; fixed="$(known "$key" completed)"
  if [ -n "$open" ]; then say "- $title: already open #$open"; continue; fi
  if [ -n "$rejected" ]; then say "- $title: rejected #$rejected, skipped"; continue; fi
  if [ "$opened" -ge "$max" ]; then say "- $title: over the limit of $max, not opened (proof in the audit-result artifact)"; continue; fi
  regression=""
  [ -z "$fixed" ] || regression="Regression: same key as #$fixed (closed as completed)."
  # Claude's sentences: no mentions, headings or fences. The test is code (GitHub pings nobody from a code block): kept as
  # is, in a fence it can't close.
  jq -r --arg key "$key" --arg run "$RUN_URL" --arg regression "$regression" '
    def text: gsub("\r"; "") | gsub("@"; "@\u200b") | gsub("(?m)^[ \t]*(#+|```+|~~~+)"; "") | .[0:1000];
    def code: gsub("\r"; "") | gsub("(?m)^[ \t]*~~~~~~+"; "") | sub("\n+$"; "");
    "### Category", "", "bug", "",
    "### Severity", "", (if .impact == "missing_position" then "medium" else "high" end), "",
    "### Evidence", "",
    "**When:** " + (.conditions | text), "",
    "**Expected:** " + (.expected | text) + " (" + (.rule | text) + ")", "",
    "**Observed:** " + (.observed | text), "",
    "This test shows it. The `bug:` tests must pass once fixed; they fail today:", "",
    "~~~~~~ts", (.test | code), "~~~~~~", "",
    "Its result, twice in a row on a clean copy of the code:", "",
    "~~~~~~text", (.output | code), "~~~~~~", "",
    "Found by Claude, proven by a script. Run: " + $run + ". " + $regression, "",
    "### Affected files / adapters", "", "\(.file) (`\(.symbol)`)", "",
    "### Suggested fix", "", (.fix | text), "",
    "### How to verify", "",
    (if .kind == "unit" then "Add the test above next to the code it tests (`src/**/*.test.ts`), without the `bug:` and `control:` prefixes: `yarn test:unit` passes."
     else "Add the test above to `e2e/smoke.spec.ts`, without the `bug:` and `control:` prefixes: `yarn build && yarn test:e2e:smoke` passes." end), "",
    "### Source", "", "code-audit (weekly)", "",
    "### Fingerprint", "", $key' <<< "$finding" > "$tmp/body.md"
  if has_secret "$tmp/body.md"; then say "- Refused: a finding contains something that looks like a secret"; continue; fi
  url="$(create "[bug] $title" "$tmp/body.md")"
  opened=$((opened + 1))
  say "- $title: created $url"
done < "$result/findings.jsonl"

if [ "$(jq -r .security <<< "$run")" -gt 0 ]; then
  key="code-audit:security"
  open="$(known "$key" open)"
  if [ -n "$open" ]; then say "- A possible security problem: #$open is still open"; else
    cat > "$tmp/body.md" <<EOF
### Category

security

### Severity

high

### Evidence

The code audit proved a possible security problem with a test. This repository is public, so nothing about it is written here, in the run log or in its artifacts.

Run: $RUN_URL

### Affected files / adapters

Not published.

### Suggested fix

Don't add \`agent:fix\`: this issue doesn't say what to fix. Ask Claude in a private session for a security review of the app code at $(git rev-parse --short HEAD), then fix it without describing the problem in public before it is deployed. Close this issue afterwards.

### How to verify

The private review says how.

### Source

code-audit (weekly)

### Fingerprint

$key
EOF
    say "- A possible security problem: created $(create '[security] The code audit found something to check privately' "$tmp/body.md")"
  fi
fi
[ "$opened" -gt 0 ] || say "No bug issue opened."
if [ "$state" = failed ]; then
  say "The audit did not finish (Claude failed, timed out or has no quota left): the next one reads the same code again."
  exit 1
fi
