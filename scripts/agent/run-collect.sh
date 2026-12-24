#!/usr/bin/env bash
# agent-run, `work` job, after Claude: puts what it left behind into agent-result/, the only thing the
# `publish` job receives. No token, no GitHub write here; run-publish.sh checks all of it again.
#
#   changes.bundle  the new commits (absent: none)
#   pr-title.txt, pr-body.md   fix: the PR to open
#   reply.md                   review: the reply to post
#   stop.md                    fix: why there is no PR
#   final.txt                  Claude's last message, for the "stopped without a result" comment
#
# Env: EXECUTION_FILE (claude-code-action output, optional).
set -uo pipefail
out=agent-result
mkdir -p "$out"
for f in pr-title.txt pr-body.md reply.md stop.md; do
  [ -s ".agent-context/$f" ] && cp ".agent-context/$f" "$out/$f"
done

base="$(cat .agent-context/base-sha 2>/dev/null || true)"
if [ -n "$base" ] && [ "$(git rev-list --count "$base..HEAD" 2>/dev/null || echo 0)" -gt 0 ]; then
  git bundle create "$out/changes.bundle" HEAD --not "$base"
fi
git status --short | sed -n 1,50p

file="${EXECUTION_FILE:-${RUNNER_TEMP:-/tmp}/claude-execution-output.json}"
if [ -s "$file" ]; then
  # The last `result` entry of the execution file, else the last assistant text.
  jq -r '([.[] | select(.type == "result") | .result // empty] | last)
    // ([.[] | select(.type == "assistant") | .message.content[]? | select(.type == "text") | .text] | last)
    // empty' "$file" > "$out/final.txt" 2>/dev/null || true
fi
ls -la "$out"
