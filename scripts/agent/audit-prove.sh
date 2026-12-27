#!/usr/bin/env bash
# code-audit: checks one finding, audit/<name>/ (finding.json + proof.test.ts or proof.spec.ts). It is proven when, on a
# clean copy of HEAD and twice in a row, every `bug: ...` test fails on an expect() and every `control: ...` test passes.
# So a broken import, a wrong mock, a timeout or an exception in the test proves nothing.
#
# Usage: scripts/agent/audit-prove.sh audit/<name>
# Prints PROVEN or NOT PROVEN with the reason (exit 1), then the tests' output. Leaves output.txt in the directory.
# proof.spec.ts needs E2E_BASE_URL: a running server of this commit. Used by Claude while it works, then by audit-collect.sh.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
name="${1:?Usage: scripts/agent/audit-prove.sh audit/<name>}"
name="${name%/}"
no() { echo "NOT PROVEN: $1"; [ ! -s "${tmp:-/nonexistent}/output.txt" ] || sed -n 1,60p "$tmp/output.txt"; exit 1; }
[[ "$name" =~ ^audit/[a-z0-9-]{1,60}$ ]] && [ -d "$name" ] || no "expected a directory audit/<name>, with a-z, 0-9 and - in the name"
rm -f "$name/output.txt"

# --- The description
finding="$name/finding.json"
jq -e . "$finding" > /dev/null 2>&1 || no "finding.json is missing or not JSON"
jq -e '.impact | IN("wrong_amount", "wrong_apy", "missing_position", "page_blocked", "security")' "$finding" > /dev/null \
  || no "impact must be wrong_amount, wrong_apy, missing_position, page_blocked or security"
for field in title file symbol conditions expected observed rule fix; do
  jq -e --arg f "$field" '.[$f] | type == "string" and (test("\\S")) and length <= 1000' "$finding" > /dev/null \
    || no "$field must be a text of 1 to 1000 characters"
done
file="$(jq -r .file "$finding")"
symbol="$(jq -r .symbol "$finding")"
[[ "$file" =~ ^(src/[]A-Za-z0-9_./[-]+|next\.config\.ts)$ ]] && [[ "$file" != *.test.ts ]] && git cat-file -e "HEAD:./$file" 2> /dev/null \
  || no "file must be an app file of this repo"
[[ "$symbol" =~ ^[A-Za-z_$][A-Za-z0-9_$]*$ ]] || no "symbol must be one identifier"
git show "HEAD:./$file" | grep -wF -- "$symbol" > /dev/null || no "$symbol is not in $file"

# --- The test
if [ -f "$name/proof.test.ts" ] && [ ! -f "$name/proof.spec.ts" ]; then kind=unit; proof="$name/proof.test.ts"
elif [ -f "$name/proof.spec.ts" ] && [ ! -f "$name/proof.test.ts" ]; then kind=browser; proof="$name/proof.spec.ts"
else no "write one test: proof.test.ts or proof.spec.ts"; fi
[ "$(wc -c < "$proof")" -le 10000 ] || no "the test is over 10,000 characters: keep only what shows the bug"

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/repo"
git archive HEAD | tar -x -C "$tmp/repo"
ln -s "$PWD/node_modules" "$tmp/repo/node_modules"
run() { # writes $tmp/tests.json: [{ title, status, error }]
  rm -f "$tmp/report.json" "$tmp/tests.json"
  if [ "$kind" = unit ]; then
    cp "$proof" "$tmp/repo/src/audit-proof.test.ts"
    ( cd "$tmp/repo" && NO_COLOR=1 timeout 120 node_modules/.bin/vitest run src/audit-proof.test.ts --testTimeout=20000 \
        --reporter=json --outputFile="$tmp/report.json" ) > "$tmp/log.txt" 2>&1 || true
    jq '[.testResults[] | . as $file | if (.assertionResults | length) == 0 then { title: "", status: "failed", error: $file.message }
      else .assertionResults[] | { title, status, error: ((.failureMessages // []) | join("\n")) } end
      | .expected = (.error | test("^AssertionError"))]' "$tmp/report.json" > "$tmp/tests.json" 2> /dev/null || return 1
  else
    [ -n "${E2E_BASE_URL:-}" ] || no "E2E_BASE_URL is not set: no server to test"
    cp "$proof" "$tmp/repo/e2e/audit-proof.spec.ts"
    ( cd "$tmp/repo" && NO_COLOR=1 FORCE_COLOR=0 PLAYWRIGHT_JSON_OUTPUT_NAME="$tmp/report.json" timeout 180 node_modules/.bin/playwright test \
        -c e2e --project=audit --reporter=json ) > "$tmp/log.txt" 2>&1 || true
    jq '([.errors[]? | { title: "", status: "failed", error: .message, expected: false }])
      + [.. | objects | select(has("tests") and has("title")) | . as $spec | .tests[].results[-1]
        | { title: $spec.title, status, error: ([.errors[]?.message // empty] | join("\n")) }
        | .error |= gsub("\u001b\\[[0-9;]*m"; "")
        | .expected = (.status == "failed" and (.error | test("expect(\\.\\w+)?\\(")))]' "$tmp/report.json" > "$tmp/tests.json" 2> /dev/null || return 1
  fi
}
for attempt in 1 2; do
  if ! run; then sed -n 1,60p "$tmp/log.txt" > "$tmp/output.txt"; no "the test did not run"; fi
  # Without the temporary path, and short: it goes in the issue.
  jq -r --arg repo "$tmp/repo/" '.[] | "\(.status): \(.title)", (if .error == "" then empty else (.error | gsub($repo; "") | split("\n") | .[0:12] | map("  " + .[0:300]) | join("\n")) end)' \
    "$tmp/tests.json" > "$tmp/output.txt"
  all() { jq -e "$1" "$tmp/tests.json" > /dev/null; }
  all 'all(.[]; .title | test("^(bug|control): "))' || no "a test did not load, or its title doesn't start with \"bug: \" or \"control: \""
  all 'any(.[]; .title | startswith("bug: "))' || no "no \"bug: \" test"
  all 'any(.[]; .title | startswith("control: "))' || no "no \"control: \" test"
  all 'all(.[] | select(.title | startswith("control: ")); .status == "passed")' || no "a control test does not pass: the test itself is wrong (attempt $attempt)"
  all 'all(.[] | select(.title | startswith("bug: ")); .status == "failed")' || no "a bug test does not fail: no bug shown (attempt $attempt)"
  all 'all(.[] | select(.title | startswith("bug: ")); .expected)' || no "a bug test fails on an exception or a timeout, not on an expect() (attempt $attempt)"
done
head -c 3000 "$tmp/output.txt" > "$name/output.txt"
echo "PROVEN"
cat "$name/output.txt"
