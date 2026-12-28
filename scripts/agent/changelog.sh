#!/usr/bin/env bash
# `yarn changelog`: every committed line of changelog/issue-<n>.md (changelog/README.md), newest first:
# <date the line was written>  #<issue>  <line>
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
git ls-tree --name-only HEAD changelog/ | while read -r file; do
  [[ "$file" =~ ^changelog/issue-([0-9]+)\.md$ ]] || continue
  git blame --line-porcelain HEAD -- "$file" | awk -v issue="${BASH_REMATCH[1]}" '
    /^committer-time / { time = $2 }
    /^\t/ {
      line = substr($0, 2); sub(/^[-*] +/, "", line)
      if (line ~ /[^ \t\r]/) print time "\t" issue "\t" line
    }'
done | sort -t $'\t' -k1,1nr -k2,2nr | while IFS=$'\t' read -r time issue line; do
  printf '%s  #%s  %s\n' "$(date -u -d "@$time" +%F)" "$issue" "$line"
done
