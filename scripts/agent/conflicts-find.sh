#!/usr/bin/env bash
# The open mallow-agent PRs that conflict with the base branch and weren't tried yet at these two commits, as a
# JSON array on stdout: [{"number","branch","lock","head","main"}]. No Claude, nothing written anywhere.
# Run in a checkout that has every branch (fetch-depth: 0). See docs/decisions/0023.
#
# Usage: scripts/agent/conflicts-find.sh [<pr number>]        only that PR (the check again, after the lock)
#        scripts/agent/conflicts-find.sh --marker <head> <main>  the line that records a tried pair of commits
# Env: REPO, BASE, GH_TOKEN.
set -euo pipefail

# First line of the comment run-publish.sh posts after a run.
marker() { printf '<!-- mallow-agent:conflicts head=%s main=%s -->' "$1" "$2"; }
if [ "${1:-}" = --marker ]; then marker "${2:?}" "${3:?}"; echo; exit 0; fi

only="${1:-}"
main="$(git rev-parse --verify "origin/$BASE^{commit}")"
# mallow-agent's own PRs only: its author, an agent/* branch of this repo, into the base branch.
prs="$(gh api "repos/$REPO/pulls?state=open&per_page=100" | jq -r --arg r "$REPO" --arg base "$BASE" --arg only "$only" '
  .[] | select(.user.login == "mallow-agent[bot]" and .head.repo.full_name == $r and .base.ref == $base
    and (.head.ref | test("^agent/[A-Za-z0-9._/-]+$")) and ($only == "" or (.number | tostring) == $only))
  | [.number, .head.ref, ([.labels[]?.name | ascii_downcase] | any(. == "on-hold"))] | @tsv')"

found=()
while IFS=$'\t' read -r number branch hold; do
  [ -n "$number" ] || continue
  if [ "$hold" = true ]; then echo "#$number: on hold" >&2; continue; fi
  head="$(git rev-parse --verify -q "origin/$branch^{commit}")" || { echo "#$number: no branch $branch" >&2; continue; }
  rc=0; git merge-tree --write-tree "$main" "$head" > /dev/null || rc=$?
  case "$rc" in
    0) echo "#$number: no conflict" >&2; continue ;;
    1) ;;
    *) echo "::warning::#$number: the merge with $BASE could not be tested" >&2; continue ;;
  esac
  # Only mallow-agent's comments count, and only their first line: quoted markers are ignored.
  seen="$(gh api --paginate "repos/$REPO/issues/$number/comments?per_page=100" \
    | jq -r '.[] | select(.user.login == "mallow-agent[bot]") | .body | split("\n")[0] | rtrimstr("\r")')"
  if grep -qxF -- "$(marker "$head" "$main")" <<< "$seen"; then
    echo "#$number: in conflict, already tried at these commits" >&2; continue
  fi
  echo "#$number: in conflict" >&2
  # The lock of agent-fix and agent-review for this branch (same names as agent-review.yml).
  if [[ "$branch" =~ ^agent/issue-([0-9]+)(-|$) ]]; then lock="agent-fix-issue-${BASH_REMATCH[1]}"; else lock="agent-review-pr-$number"; fi
  found+=("$(jq -cn --arg n "$number" --arg b "$branch" --arg l "$lock" --arg h "$head" --arg m "$main" \
    '{number: $n, branch: $b, lock: $l, head: $h, main: $m}')")
done <<< "$prs"

if [ "${#found[@]}" -eq 0 ]; then echo '[]'; else printf '%s\n' "${found[@]}" | jq -cs .; fi
