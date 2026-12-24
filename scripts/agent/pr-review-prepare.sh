#!/usr/bin/env bash
# agent-pr-review, before Claude: waits for the CI checks, writes everything the reviewer needs to
# .agent-context/ (it runs no command) and prints the step outputs (prompt, model, timeout, claude_args).
# Env: GH_TOKEN (read-only), PR, HEAD_SHA, AUTHOR, OWNER, BASE, REPO, RUNNER_TEMP, GITHUB_OUTPUT.
#      CI_WAIT_SECONDS (default 720), CI_POLL_SECONDS (default 20).
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export GH_REPO="$REPO"

mkdir -p .agent-context/decisions
echo ".agent-context/" >> .git/info/exclude

# The review starts with the PR, like CI: without this it would always report the checks as pending.
# `checks (...)` is the blocking job of ci.yml. Not there or not done in time: review anyway.
deadline=$((SECONDS + ${CI_WAIT_SECONDS:-720}))
while [ "$SECONDS" -lt "$deadline" ]; do
  state="$(gh api "repos/$REPO/commits/$HEAD_SHA/check-runs?per_page=100" \
    --jq '[.check_runs[] | select(.name | startswith("checks"))] | last | .status // "missing"' || echo unknown)"
  echo "CI checks: $state"
  [ "$state" != completed ] || break
  sleep "${CI_POLL_SECONDS:-20}"
done

git diff "origin/$BASE...HEAD" > .agent-context/full.diff
git ls-tree --name-only "origin/$BASE" docs/decisions/ | while read -r f; do
  git show "origin/$BASE:$f" > ".agent-context/decisions/$(basename "$f")"
done

# What a mallow-agent PR could change to loosen its own rules or checks. Shown in the comment as is.
if [ "$AUTHOR" != "$OWNER" ]; then
  git diff --name-only --no-renames "origin/$BASE...HEAD" \
    | grep -E '^(\.github/|scripts/agent/|package\.json$|vitest\.config|\.eslintrc|\.yarnrc|Dockerfile$|deploy/)|(^|/)(CLAUDE\.md$|\.claude/)' \
    > "$RUNNER_TEMP/sensitive.txt" || true
fi

nonce="$(openssl rand -hex 12)"
"$DIR/pr-context.sh" "$PR" --no-trigger --owner "$OWNER" --base "$BASE" --nonce "$nonce" > .agent-context/pr.md
delim="PROMPT_$(openssl rand -hex 16)"
{
  "$DIR/claude-config.sh" prReview
  echo "prompt<<$delim"
  "$DIR/pr-review-prompt.sh" --pr "$PR" --base "$BASE" --nonce "$nonce"
  echo "$delim"
} >> "$GITHUB_OUTPUT"

# On mallow-agent PRs, the reviewer's rules are the base branch's: every CLAUDE.md and .claude/ at any depth
# (Claude Code also loads nested ones). All of them are deleted from the checkout, then the base's restored.
if [ "$AUTHOR" != "$OWNER" ]; then
  find . -path ./.git -prune -o \( -name CLAUDE.md -o -name .claude \) -prune -print0 | xargs -0 -r rm -rf --
  git ls-tree -r -z --name-only "origin/$BASE" \
    | grep -zE '(^|/)(CLAUDE\.md$|\.claude/)' \
    | xargs -0 -r git checkout "origin/$BASE" --
  git status --short
fi
