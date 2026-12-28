#!/usr/bin/env bash
# code-audit, before Claude: picks the code to read, lists the known issues, and prints the step outputs (skip, prompt,
# model, timeout, claude_args). No app code changed since the last audit: skip=true, and nothing else runs.
# Env: SCOPE (changed|full), REPO, OWNER, GH_TOKEN (read), GITHUB_OUTPUT, GITHUB_STEP_SUMMARY.
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ctx=.agent-context
mkdir -p "$ctx" audit
echo ".agent-context/" >> .git/info/exclude
APP=(src next.config.ts ':!src/abis' ':!*.test.ts' ':!src/adapters/testing')

case "$SCOPE" in
  full)
    role=auditFull
    git ls-files -- "${APP[@]}" > "$ctx/audit-files.txt"
    what="all the app code"
    ;;
  changed)
    role=audit
    # A failed audit is not a success, so the next one covers its commits again.
    since="$(gh api "repos/$REPO/actions/workflows/code-audit.yml/runs?status=success&per_page=1" --jq '.workflow_runs[0].head_sha // empty')" || since=""
    if [ -z "$since" ] || ! git merge-base --is-ancestor "$since" HEAD 2> /dev/null; then
      echo "No earlier audit found: reading the last 7 days."
      since="$(git rev-list -1 --first-parent --before='7 days ago' HEAD)"
      [ -n "$since" ] || since="$(git rev-list --max-parents=0 HEAD | tail -n 1)"
    fi
    git diff --name-only --diff-filter=d "$since" HEAD -- "${APP[@]}" > "$ctx/audit-files.txt"
    git diff "$since" HEAD -- "${APP[@]}" > "$ctx/audit.diff"
    what="the app code changed since ${since:0:7}"
    ;;
  *) echo "audit-prepare.sh: unknown scope $SCOPE" >&2; exit 2 ;;
esac

count="$(wc -l < "$ctx/audit-files.txt")"
{ echo "### Code audit"; echo; echo "Scope: $what ($count files), at $(git rev-parse --short HEAD)."; echo; } >> "$GITHUB_STEP_SUMMARY"
if [ ! -s "$ctx/audit-files.txt" ]; then
  echo "Nothing to read: Claude was not called." | tee -a "$GITHUB_STEP_SUMMARY"
  echo "skip=true" >> "$GITHUB_OUTPUT"
  exit 0
fi

# Titles of what is already reported, whatever the source. Neozaru's and mallow-agent's only: this repo is public, and
# anybody can open an issue whose title is an instruction.
gh api --paginate "repos/$REPO/issues?state=all&per_page=100" \
  --jq '.[] | select(.pull_request == null) | {number, state, state_reason, title, author: .user.login}' > "$ctx/issues.jsonl"
known="$(jq -r --arg owner "$OWNER" 'select(.author == $owner or .author == "mallow-agent[bot]")
  | select(.state == "open" or .state_reason == "not_planned") | "- \(.title)"' "$ctx/issues.jsonl")"

if [ "$SCOPE" = full ]; then
  scope_text="Read all the app code: the files listed in \`$ctx/audit-files.txt\`. Start with what turns raw balances into the amounts, totals and APYs on \`/dashboard\`."
else
  scope_text="Read the app code that changed since the last audit: the diff is \`$ctx/audit.diff\`, the files are listed in \`$ctx/audit-files.txt\`. Follow the changed code into its callers: the bug must come from this change or be reached through it."
fi
prompt="$(cat "$DIR/audit-prompt.md")"
prompt="${prompt//'{{REPO}}'/"$REPO"}"
prompt="${prompt//'{{SCOPE}}'/"$scope_text"}"
prompt="${prompt//'{{MAX}}'/$(jq -r --arg r "$role" '.[$r].maxIssues' "$DIR/config.json")}"
prompt="${prompt//'{{TURNS}}'/$(jq -r --arg r "$role" '.[$r].maxTurns' "$DIR/config.json")}"
known="${known:-Nothing yet.}"
prompt="${prompt//'{{KNOWN}}'/"$known"}" # quoted: a title can contain "&"
echo "$role" > "$ctx/audit-role"
delim="PROMPT_$(openssl rand -hex 16)"
{
  echo "skip=false"
  "$DIR/claude-config.sh" "$role"
  echo "prompt<<$delim"; printf '%s\n' "$prompt"; echo "$delim"
} >> "$GITHUB_OUTPUT"
