#!/usr/bin/env bash
# agent-run, `work` job, before Claude: installs dependencies, writes .agent-context/ (issue or PR, prompt),
# and prints the step outputs. Runs from the default branch's copy, in a checkout of the branch to work on
# (conflicts: of the default branch, the script checks out the PR branch itself).
# Holds only the read-only GITHUB_TOKEN.
#
# Env: ROLE (fix|review|conflicts), NUMBER (issue or PR), BRANCH (review, conflicts), BASE, OWNER, REPO, GH_TOKEN,
#      GITHUB_EVENT_PATH, GITHUB_OUTPUT.
# Outputs: skip, prompt, model, timeout, claude_args; conflicts: quiet (nothing to publish), head, main.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export GH_REPO="$REPO"

mkdir -p .agent-context agent-result
printf '.agent-context/\nagent-result/\n' >> .git/info/exclude
git rev-parse HEAD > .agent-context/base-sha

case "$ROLE" in
  fix)
    # One open PR per issue: a second run would only produce a competing PR.
    open_pr="$(gh api "repos/$REPO/pulls?state=open&per_page=100" | jq -r --arg r "$REPO" --arg n "$NUMBER" '
      [.[] | select(.head.repo.full_name == $r and (.head.ref | test("^agent/issue-\($n)(-|$)")))][0].html_url // empty')"
    if [ -n "$open_pr" ]; then
      printf 'Nothing done: %s is already open for this issue. To change it, comment `@mallow-agent <instructions>` there. To start over, close it and add `agent:fix` again.\n' \
        "$open_pr" > .agent-context/stop.md
      echo "skip=true" >> "$GITHUB_OUTPUT"
      exit 0
    fi
    "$DIR/issue-context.sh" "$NUMBER" --owner "$OWNER" > .agent-context/issue.md
    prompt="$("$DIR/fix-prompt.sh" --issue "$NUMBER" --repo "$REPO")"
    ;;
  review)
    nonce="$(openssl rand -hex 12)"
    "$DIR/pr-context.sh" "$NUMBER" --event "$GITHUB_EVENT_PATH" --owner "$OWNER" --base "$BASE" \
      --nonce "$nonce" > .agent-context/pr.md
    prompt="$("$DIR/review-prompt.sh" --pr "$NUMBER" --branch "$BRANCH" --base "$BASE" --nonce "$nonce" --repo "$REPO")"
    ;;
  conflicts)
    # We hold the branch's lock now. Since the scan, the PR may have been closed, put on hold or fixed.
    found="$("$DIR/conflicts-find.sh" "$NUMBER" | jq -c --arg b "$BRANCH" '.[] | select(.branch == $b)')"
    if [ -z "$found" ]; then
      echo "### PR #$NUMBER: nothing to do anymore" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
      printf 'skip=true\nquiet=true\n' >> "$GITHUB_OUTPUT"
      exit 0
    fi
    head_sha="$(jq -r .head <<< "$found")"; main_sha="$(jq -r .main <<< "$found")"
    printf 'head=%s\nmain=%s\n' "$head_sha" "$main_sha" >> "$GITHUB_OUTPUT"
    git checkout -q -B "$BRANCH" "$head_sha"
    git rev-parse HEAD > .agent-context/base-sha
    nonce="$(openssl rand -hex 12)"
    "$DIR/pr-context.sh" "$NUMBER" --no-trigger --base "$BASE" --nonce "$nonce" > .agent-context/pr.md
    prompt="$("$DIR/conflicts-prompt.sh" --pr "$NUMBER" --branch "$BRANCH" --base "$BASE" --main-sha "$main_sha" \
      --nonce "$nonce" --repo "$REPO")"
    ;;
  *) echo "run-prepare.sh: unknown role $ROLE" >&2; exit 2 ;;
esac

yarn install --immutable

delim="PROMPT_$(openssl rand -hex 16)"
{
  echo "skip=false"
  "$DIR/claude-config.sh" "$ROLE"
  echo "prompt<<$delim"; printf '%s\n' "$prompt"; echo "$delim"
} >> "$GITHUB_OUTPUT"
