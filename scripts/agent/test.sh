#!/usr/bin/env bash
# Tests of the agent scripts, offline: a throwaway git remote and a fake `gh` that logs its calls.
# Usage: yarn test:agent
set -uo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
export GIT_CONFIG_GLOBAL="$T/gitconfig" GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
git config --global init.defaultBranch main
unset GITHUB_EVENT_PATH; export GITHUB_STEP_SUMMARY="$T/summary"

failures=0
check() { # <name> <command...>
  local name="$1"; shift
  if "$@" > /dev/null 2>&1; then echo "  ok   $name"; else echo "  FAIL $name"; failures=$((failures + 1)); fi
}
no() { ! "$@"; }

# --- fake gh: logs its arguments and the body file; canned answers.
mkdir -p "$T/bin"
cat > "$T/bin/gh" <<'GH'
#!/usr/bin/env bash
echo "gh $*" >> "$GH_LOG"
prev=""
for a in "$@"; do [ "$prev" != --body-file ] || cat "$a" >> "$GH_LOG"; prev="$a"; done
case "$1 $2" in
  "issue view") case "$*" in *title,body*) echo '{"title":"T","body":"B","author":{"login":"x"},"labels":[],"comments":[],"url":"u","state":"OPEN"}' ;; *) echo "Fix the thing" ;; esac ;;
  "pr create") echo "https://example.test/pull/9" ;;
  "api --paginate") cat "$ISSUES" ;;
  "api -X") echo "https://example.test/issues/1" ;;
  "api repos/o/r/pulls?state=open&per_page=100") echo "${OPEN_PRS:-[]}" ;;
esac
GH
printf '#!/bin/sh\nexit 0\n' > "$T/bin/yarn"
chmod +x "$T/bin/"*
export PATH="$T/bin:$PATH" GH_LOG="$T/gh.log"

BOT_NAME='mallow-agent[bot]'; BOT_EMAIL='1+mallow-agent[bot]@users.noreply.github.com'
export BOT_NAME BOT_EMAIL BASE=main REPO=o/r OWNER=o RUN_URL=https://example.test/run GH_TOKEN=x

# A remote with main and one agent PR branch.
new_remote() {
  cd "$T" || exit 1
  rm -rf "$T/remote.git" "$T/seed" "$T/work" "$T/pub"
  git init -q --bare "$T/remote.git"; git init -q "$T/seed"
  ( cd "$T/seed" && git config user.name o && git config user.email o@example.test
    mkdir -p .github/workflows && echo a > a.txt && echo w > .github/workflows/w.yml && git add . && git commit -qm init
    git remote add origin "$T/remote.git" && git push -q origin main main:agent/issue-8-x )
}
# The `work` job: checkout, prepare, then "Claude" ($3, run in the checkout), then collect.
work() { # <role> <ref> <commands>
  cd "$T" || exit 1; rm -rf "$T/work"; git clone -q "$T/remote.git" "$T/work"; cd "$T/work" || exit 1
  git checkout -q "$2"; git config user.name "$BOT_NAME"; git config user.email "$BOT_EMAIL"
  : > "$T/out"
  if [ "$1" = fix ]; then
    ROLE=fix NUMBER=7 BRANCH='' GITHUB_OUTPUT="$T/out" bash "$DIR/run-prepare.sh" || return 1
  else
    mkdir -p .agent-context agent-result; git rev-parse HEAD > .agent-context/base-sha
    printf '.agent-context/\nagent-result/\n' >> .git/info/exclude
  fi
  eval "$3"
  EXECUTION_FILE="$T/none" bash "$DIR/run-collect.sh"
}
publish() { # <role> [outcome]
  cd "$T" || exit 1; rm -rf "$T/pub"; git clone -q "$T/remote.git" "$T/pub"; cd "$T/pub" || exit 1
  : > "$GH_LOG"
  if [ "$1" = fix ]; then export NUMBER=7 BRANCH=''; else export NUMBER=5 BRANCH=agent/issue-8-x; fi
  ROLE="$1" CLAUDE_OUTCOME="${2-success}" bash "$DIR/run-publish.sh" "$T/work/agent-result"
}
remote_has() { git -C "$T/remote.git" show-ref --verify --quiet "refs/heads/$1"; }
said() { grep -qF -- "$1" "$GH_LOG"; }
refused() { # <name> <reason> : nothing pushed, a comment with the reason, label removed
  check "$1: exits non-zero" test "$rc" -ne 0
  check "$1: nothing pushed" no remote_has agent/issue-7-fix-the-thing
  check "$1: says why" said "$2"
  check "$1: back to triage" said '--remove-label agent:fix'
}
PR="echo 'fix: thing' > .agent-context/pr-title.txt; echo 'Fixes #7' > .agent-context/pr-body.md"
COMMIT="echo b >> a.txt; git commit -qam change"

echo "fix"
new_remote
work fix main "$COMMIT; $PR" > /dev/null 2>&1
check "prepare: prompt and flags in the outputs" grep -q 'claude_args=--model claude-' "$T/out"
check "prepare: no unfilled placeholder" no grep -q '{{' "$T/out"
publish fix > /dev/null 2>&1; rc=$?
check "opens a PR" test "$rc" -eq 0 -a -s "$GH_LOG"
check "pushes the issue branch" remote_has agent/issue-7-fix-the-thing
check "links the PR on the issue" said 'Opened https://example.test/pull/9'
publish fix > /dev/null 2>&1
check "leftover branch: nothing new to publish" said 'published nothing'
work fix main "$COMMIT; git commit -q --amend -m other; $PR" > /dev/null 2>&1; publish fix > /dev/null 2>&1
check "leftover branch: takes the next free name" remote_has agent/issue-7-fix-the-thing-2

new_remote; work fix main "echo 'Need an answer' > .agent-context/stop.md" > /dev/null 2>&1; publish fix > /dev/null 2>&1; rc=$?
check "stop: posts the reason, exits 0" test "$rc" -eq 0
check "stop: comment" said 'Need an answer'
check "stop: label removed" said '--remove-label agent:fix'

OPEN_PRS='[{"head":{"ref":"agent/issue-7-old","repo":{"full_name":"o/r"}},"html_url":"https://example.test/pull/3"}]' \
  work fix main ":" > /dev/null 2>&1
check "open PR: Claude is skipped" grep -q '^skip=true' "$T/out"
publish fix '' > /dev/null 2>&1
check "open PR: the comment links it" said 'https://example.test/pull/3 is already open'

work fix main "echo x >> .github/workflows/w.yml; git commit -qam wf; $PR" > /dev/null 2>&1; publish fix > /dev/null 2>&1; rc=$?
refused "workflow change" '.github/workflows/'
work fix main "git config user.email o@example.test; $COMMIT; $PR" > /dev/null 2>&1; publish fix > /dev/null 2>&1; rc=$?
refused "someone else's identity" 'not authored by'
work fix main "echo sk-ant-api03-abcdefghijkl > a.txt; git commit -qam k; $PR" > /dev/null 2>&1; publish fix > /dev/null 2>&1; rc=$?
refused "secret in a commit" 'looks like a secret'
work fix main "echo sk-ant-api03-abcdefghijkl > a.txt; git commit -qam k; echo b > a.txt; git commit -qam k2; $PR" > /dev/null 2>&1; publish fix > /dev/null 2>&1; rc=$?
refused "secret removed by a later commit" 'looks like a secret'
work fix main "$COMMIT; $PR; echo sk-ant-api03-abcdefghijkl >> .agent-context/pr-body.md" > /dev/null 2>&1; publish fix > /dev/null 2>&1; rc=$?
refused "secret in the PR text" 'looks like a secret'
check "secret in the PR text: not repeated" no said 'sk-ant-'
work fix main "$COMMIT" > /dev/null 2>&1; publish fix failure > /dev/null 2>&1; rc=$?
refused "unfinished" 'unfinished'
rm -rf "$T/work/agent-result"; publish fix '' > /dev/null 2>&1; rc=$?
refused "crash before any result" 'before leaving a result'

echo "review"
new_remote; work review agent/issue-8-x "$COMMIT; echo 'Done' > .agent-context/reply.md" > /dev/null 2>&1
want="$(git -C "$T/work" rev-parse HEAD)"; publish review > /dev/null 2>&1
check "pushes to the PR branch" test "$(git -C "$T/remote.git" rev-parse agent/issue-8-x)" = "$want"
check "replies" said 'Done'
new_remote; work review agent/issue-8-x "echo 'Answer' > .agent-context/reply.md" > /dev/null 2>&1; publish review > /dev/null 2>&1; rc=$?
check "question only: replies without a push" test "$rc" -eq 0
work review agent/issue-8-x "$COMMIT; echo 'Done' > .agent-context/reply.md" > /dev/null 2>&1
( cd "$T/seed" && git checkout -q -b n && echo c > c.txt && git add . && git commit -qm n && git push -q origin n:agent/issue-8-x )
publish review > /dev/null 2>&1; rc=$?
check "branch moved: refused" test "$rc" -ne 0
check "branch moved: says so" said 'moved during the run'
new_remote
( cd "$T/seed" && echo x >> .github/workflows/w.yml && git commit -qam 'main moves' && git push -q origin main )
work review agent/issue-8-x "$COMMIT; git merge -q origin/main -m merge; echo 'Merged' > .agent-context/reply.md" > /dev/null 2>&1
publish review > /dev/null 2>&1; rc=$?
check "merging main (with its workflow changes) is allowed" test "$rc" -eq 0

echo "config and comment"
cd "$DIR/../.." || exit 1
for r in fix review prReview discovery explore; do check "config: $r" bash "$DIR/claude-config.sh" "$r"; done
check "config: unknown role refused" no bash "$DIR/claude-config.sh" nope
echo '{"verdict":"looks_good","blocking":[],"nits":[],"ci":[]}' > "$T/review.json"; echo CLAUDE.md > "$T/sensitive"
comment() { bash "$DIR/pr-review-comment.sh" --sha abcdefg1 --model m --run-url u --review "$T/review.json" --sensitive "$1"; }
check "comment: rule changes are flagged" grep -q 'own rules or checks.*`CLAUDE.md`' <(comment "$T/sensitive")
check "comment: no flag otherwise" no grep -q 'own rules' <(comment "$T/absent")
# A diff far over the cap (and over the pipe buffer) must be cut, not fail the run.
new_remote; git clone -q "$T/remote.git" "$T/work"; cd "$T/work" || exit 1
git config user.name o; git config user.email o@example.test
seq 1 200000 > big.txt; git add . ; git commit -qm big
echo '{"title":"t","headRefName":"x","comments":[],"reviews":[],"statusCheckRollup":[],"closingIssuesReferences":[]}' > "$T/pr.json"
check "context: a huge diff doesn't fail" bash -c 'bash "$1/pr-context.sh" 5 --no-trigger --nonce abcdef123456 --pr-json "$2/pr.json" > "$2/ctx.md"' _ "$DIR" "$T"
check "context: it is cut, and closed by the marker" bash -c 'grep -q "diff cut at 1500" "$1" && tail -n 1 "$1" | grep -q "UNTRUSTED-abcdef123456>>>"' _ "$T/ctx.md"
cd "$DIR/../.." || exit 1
echo '{"u":"https://x.g.alchemy.com/v2/SECRETKEY"}' > "$T/report.json"; bash "$DIR/redact-report.sh" "$T/report.json"
check "report: the RPC key is redacted" no grep -q SECRETKEY "$T/report.json"

echo '{"rows":[{"id":"a","category":"pass","opportunities":2,"failures":[]},{"id":"b","category":"inconclusive","opportunities":0,"failures":["x"]}]}' > "$T/adapter-report.json"
: > "$T/summary"; ( cd "$T" && bash "$DIR/adapter-summary.sh" ) > "$T/out"
check "adapter summary: an unreachable source is announced as not tested" grep -q '1 of 2 adapters not tested\*\*: b' "$T/summary"
check "adapter summary: and as a warning on the PR" grep -q '^::warning' "$T/out"

echo "e2e issues"
git init -q --bare "$T/shots.git"
finding() { # <key> <source> <severity>
  echo '{"key":"'"$1"'","title":"[bug] '"$1"' @x","severity":"'"$3"'","device":"desktop","evidence":"``` @x","verify":"v","source":"'"$2"'","screenshot":"s.png"}'
}
e2e_issues() { # findings on stdin, existing issues in $ISSUES
  rm -rf "$T/e2e"; mkdir -p "$T/e2e/e2e-results"; cd "$T/e2e" || exit 1
  echo png > e2e-results/s.png; cat > e2e-results/findings.jsonl; : > "$GH_LOG"; : > "$T/summary"
  SCREENSHOTS_REMOTE="${1-$T/shots.git}" bash "$DIR/e2e-issues.sh" > /dev/null 2>&1; rc=$?
}
created() { grep -c '^gh api -X POST' "$GH_LOG"; }
export ISSUES="$T/issues.jsonl"; : > "$ISSUES"
{ finding e2e:explore:a explore low; finding e2e:check:b check medium; finding e2e:check:b check medium; finding e2e:check:c check high
  finding e2e:explore:d explore high; } | e2e_issues
check "at most 3 issues a night, one per key" test "$rc" -eq 0 -a "$(created)" -eq 3
check "checks first: the least important one is left out" no said 'e2e-nightly:e2e:explore:a'
check "over the limit: in the summary" grep -q 'e2e:explore:a.*over the limit' "$T/summary"
check "screenshot linked by commit" said "raw.githubusercontent.com/o/r/$(git -C "$T/shots.git" rev-parse e2e-screenshots)/"
check "no mention, no code fence from page text" no grep -qE '@x|^``` ' "$GH_LOG"
printf '%s\n' '{"number":4,"state":"open","state_reason":null,"body":"### Fingerprint\r\n\r\ne2e-nightly:e2e:check:b"}' \
  '{"number":5,"state":"closed","state_reason":"not_planned","body":"e2e-nightly:e2e:check:c"}' \
  '{"number":6,"state":"closed","state_reason":"completed","body":"e2e-nightly:e2e:check:d"}' \
  '{"number":7,"state":"open","state_reason":null,"body":"e2e-nightly:e2e:check:d-other"}' > "$ISSUES"
{ finding e2e:check:b check high; finding e2e:check:c check high; finding e2e:check:d check high; } | e2e_issues
check "open and rejected are skipped, a fixed one comes back" test "$(created)" -eq 1
check "regression links the fixed issue" said 'same failure as #6'
check "second night: screenshots added to the same branch" test "$(git -C "$T/shots.git" rev-list --count e2e-screenshots)" -eq 2
: > "$ISSUES"; finding e2e:check:b check high | e2e_issues "$T/absent.git"
check "screenshots refused: the issue is still opened" test "$rc" -eq 0 -a "$(created)" -eq 1
check "screenshots refused: says so" said 'No screenshot.'
e2e_issues < /dev/null
check "nothing found: no call" test "$rc" -eq 0 -a ! -s "$GH_LOG"
cd "$DIR/../.." || exit 1
if command -v shellcheck > /dev/null; then check "shellcheck" shellcheck -S warning "$DIR"/*.sh; fi

echo
if [ "$failures" -gt 0 ]; then echo "$failures failed"; exit 1; fi
echo "All agent script tests passed"
