#!/usr/bin/env bash
# agent-run, `publish` job: the only place that holds the mallow-agent App token. Fresh runner, default
# branch's scripts, and it never runs code from the agent: it checks agent-result/ (untrusted) and pushes,
# opens the PR or comments. Every run ends with an answer on the issue or PR.
#
# Refused: changes under .github/workflows/ while `workflowChanges` is off in config.json (ADR 0014), commits
# not authored by mallow-agent, anything that looks like a secret, a review push that isn't a fast-forward.
# Refused or unfinished work stays in the run's artifact.
#
# Env: ROLE (fix|review), NUMBER, BRANCH (review), BASE, REPO, BOT_NAME, BOT_EMAIL, RUN_URL,
#      CLAUDE_OUTCOME, GH_TOKEN, AGENT_CONFIG (tests only; default: config.json). Arg: the agent-result directory.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export GH_REPO="$REPO"
result="${1:?agent-result directory required}"
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"
tmp="$(mktemp -d)"
RESULT_REF=refs/agent/result
. "$DIR/has-secret.sh"

comment() { # <file>
  if [ "$ROLE" = fix ]; then gh issue comment "$NUMBER" --body-file "$1"; else gh pr comment "$NUMBER" --body-file "$1"; fi
}

drop_label() { if [ "$ROLE" = fix ]; then gh issue edit "$NUMBER" --remove-label agent:fix; fi; }

# No result to publish: say why, give Claude's last words, go back to triage, fail the run.
fail() { # <reason>
  {
    if [ "$ROLE" = fix ]; then retry="Removing \`agent:fix\`; add it again to retry."; else retry="Comment \`@mallow-agent ...\` again to retry."; fi
    echo "mallow-agent published nothing: $1. $retry"
    echo
    echo "Run log, with any unfinished commits in its \`agent-result\` artifact: $RUN_URL"
    if [ -s "$result/final.txt" ] && ! has_secret "$result/final.txt"; then
      printf '\nIts final message:\n\n~~~~text\n'
      head -c 50000 "$result/final.txt" | sed 's/^~~~~/ ~~~~/'
      printf '\n~~~~\n'
    fi
  } > "$tmp/fail.md"
  comment "$tmp/fail.md"
  drop_label
  echo "### Nothing published: $1" >> "$summary"
  exit 1
}

[ -d "$result" ] || fail "the run ended before leaving a result (Claude step: \`${CLAUDE_OUTCOME:-not run}\`)"
[ "$CLAUDE_OUTCOME" != cancelled ] || fail "the run was cancelled"
for f in pr-title.txt pr-body.md reply.md stop.md; do
  if [ -s "$result/$f" ] && has_secret "$result/$f"; then fail "its $f contains something that looks like a secret"; fi
done

# The agent decided not to change anything, and says why.
if [ "$ROLE" = fix ] && [ -s "$result/stop.md" ]; then
  head -c 60000 "$result/stop.md" > "$tmp/stop.md"
  comment "$tmp/stop.md"
  drop_label
  echo "### No PR: explained on the issue, \`agent:fix\` removed." >> "$summary"
  exit 0
fi
if [ "$ROLE" = review ] && [ ! -s "$result/reply.md" ]; then fail "no reply was written (Claude step: \`$CLAUDE_OUTCOME\`)"; fi

# Load and check the commits.
commits=0
if [ -s "$result/changes.bundle" ]; then
  git -c transfer.fsckObjects=true fetch --quiet "$result/changes.bundle" "+HEAD:$RESULT_REF" \
    || fail "its commits could not be read"
  commits="$(git rev-list --count "$RESULT_REF" --not --remotes=origin)"
fi
if [ "$commits" -gt 0 ]; then
  git merge-base "origin/$BASE" "$RESULT_REF" > /dev/null || fail "its commits don't start from \`$BASE\`"
  blocked="$(git diff --name-only --no-renames "origin/$BASE...$RESULT_REF" -- .github/workflows/)"
  [ -z "$blocked" ] || [ "$(jq -r .workflowChanges "${AGENT_CONFIG:-$DIR/config.json}")" = true ] \
    || fail "it changed .github/workflows/, and workflowChanges is off in scripts/agent/config.json"
  others="$(git log --format='%ae%n%ce' "$RESULT_REF" --not --remotes=origin | sort -u | grep -vxF "$BOT_EMAIL" || true)"
  [ -z "$others" ] || fail "some commits are not authored by $BOT_NAME"
  git log -p -m --format='%B' "$RESULT_REF" --not --remotes=origin > "$tmp/log.txt"
  if has_secret -a "$tmp/log.txt"; then fail "its commits contain something that looks like a secret"; fi
fi

if [ "$ROLE" = review ]; then
  if [ "$commits" -gt 0 ]; then
    git merge-base --is-ancestor "origin/$BRANCH" "$RESULT_REF" || fail "\`$BRANCH\` moved during the run"
    # Plain push: GitHub refuses it if the branch moved since the checkout.
    git push origin "$RESULT_REF:refs/heads/$BRANCH" || fail "the push to \`$BRANCH\` was refused"
  fi
  head -c 60000 "$result/reply.md" > "$tmp/reply.md"
  comment "$tmp/reply.md"
  echo "### Replied, $commits commit(s) pushed" >> "$summary"
  exit 0
fi

# fix: a new branch, then the PR.
[ "$commits" -gt 0 ] || fail "no commit and no explanation (Claude step: \`$CLAUDE_OUTCOME\`)"
if [ ! -s "$result/pr-title.txt" ] || [ ! -s "$result/pr-body.md" ]; then
  fail "the work is unfinished: commits but no PR text (Claude step: \`$CLAUDE_OUTCOME\`)"
fi
title="$(head -n 1 "$result/pr-title.txt" | cut -c1-200)"
issue_title="$(gh issue view "$NUMBER" --json title --jq .title)"
name="$("$DIR/fix-prompt.sh" --issue "$NUMBER" --title "$issue_title" --print-branch)"
# An earlier, closed attempt may have left its branch: never reuse or overwrite it, take the next free name.
branch="$name"; i=2
while git show-ref --verify --quiet "refs/remotes/origin/$branch"; do branch="$name-$i"; i=$((i + 1)); done


# Every PR has its changelog line (changelog/README.md). Forgotten: one more commit adds it, from the PR title.
# Made with a temporary index: this checkout stays on the default branch.
entry="changelog/issue-$NUMBER.md"
if git diff --quiet "origin/$BASE...$RESULT_REF" -- "$entry"; then
  old="$(git show "$RESULT_REF:$entry" 2> /dev/null || true)" # the line of an earlier PR of this issue
  line="$(printf '%s' "$title" | tr -d '\r' | sed -E 's/^[a-z]+(\([^)]*\))?!?: *//')"
  blob="$({ [ -z "$old" ] || printf '%s\n' "$old"; printf '%s\n' "${line:-$title}"; } | git hash-object -w --stdin)"
  GIT_INDEX_FILE="$tmp/index" git read-tree "$RESULT_REF"
  GIT_INDEX_FILE="$tmp/index" git update-index --add --cacheinfo "100644,$blob,$entry"
  tree="$(GIT_INDEX_FILE="$tmp/index" git write-tree)"
  added="$(GIT_AUTHOR_NAME="$BOT_NAME" GIT_AUTHOR_EMAIL="$BOT_EMAIL" GIT_COMMITTER_NAME="$BOT_NAME" \
    GIT_COMMITTER_EMAIL="$BOT_EMAIL" git commit-tree "$tree" -p "$RESULT_REF" \
    -m "docs(changelog): line for #$NUMBER" -m "Refs #$NUMBER")"
  git update-ref "$RESULT_REF" "$added"
fi

{
  # The issue link is what closes the loop: add it if the agent forgot it.
  grep -qE "(Fixes|Refs) #$NUMBER\b" "$result/pr-body.md" || printf 'Refs #%s\n\n' "$NUMBER"
  head -c 60000 "$result/pr-body.md"
} > "$tmp/pr-body.md"
git push origin "$RESULT_REF:refs/heads/$branch" || fail "the push to \`$branch\` was refused"
url="$(gh pr create --base "$BASE" --head "$branch" --title "$title" --body-file "$tmp/pr-body.md")" \
  || fail "the branch \`$branch\` is pushed but the PR could not be opened"
echo "Opened $url" > "$tmp/opened.md"
comment "$tmp/opened.md"
echo "### PR opened: $url" >> "$summary"
