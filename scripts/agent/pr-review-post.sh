#!/usr/bin/env bash
# agent-pr-review, after Claude: renders the review and creates or updates mallow-agent's one comment on the PR.
# Env: GH_TOKEN (mallow-agent, pull-requests: write), BOT, REVIEW_JSON, CLAUDE_OUTCOME, REVIEW_MODEL, RUN_URL,
#      PR, REPO, HEAD_SHA, RUNNER_TEMP, GITHUB_STEP_SUMMARY.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
body="$RUNNER_TEMP/review-comment.md"
printf '%s' "$REVIEW_JSON" > "$RUNNER_TEMP/review.json"
ok=false
if [ "$CLAUDE_OUTCOME" = "success" ] && jq -e '.verdict' "$RUNNER_TEMP/review.json" > /dev/null 2>&1; then
  ok=true
  "$DIR/pr-review-comment.sh" --sha "$HEAD_SHA" --model "$REVIEW_MODEL" --run-url "$RUN_URL" --sensitive "$RUNNER_TEMP/sensitive.txt" \
    --review "$RUNNER_TEMP/review.json" > "$body"
else
  "$DIR/pr-review-comment.sh" --sha "$HEAD_SHA" --model "$REVIEW_MODEL" --run-url "$RUN_URL" --sensitive "$RUNNER_TEMP/sensitive.txt" \
    --failed "${CLAUDE_OUTCOME:-not run}" > "$body"
fi
marker="$(head -n 1 "$body")"
id=""
for page in 1 2 3 4 5 6 7 8 9 10; do
  batch="$(gh api "repos/$REPO/issues/$PR/comments?per_page=100&page=$page")"
  [ "$(jq length <<< "$batch")" -gt 0 ] || break
  found="$(jq -r --arg bot "$BOT" --arg m "$marker" \
    '[.[] | select(.user.login == $bot and (.body | startswith($m)))] | last | .id // empty' <<< "$batch")"
  [ -z "$found" ] || id="$found"
done
if [ -n "$id" ]; then
  gh api -X PATCH "repos/$REPO/issues/comments/$id" -F "body=@$body" --silent
  echo "### Review comment updated (${HEAD_SHA:0:7})" >> "$GITHUB_STEP_SUMMARY"
else
  gh api -X POST "repos/$REPO/issues/$PR/comments" -F "body=@$body" --silent
  echo "### Review comment posted (${HEAD_SHA:0:7})" >> "$GITHUB_STEP_SUMMARY"
fi
$ok || { echo "::error::Review failed (Claude step: ${CLAUDE_OUTCOME:-not run})"; exit 1; }
