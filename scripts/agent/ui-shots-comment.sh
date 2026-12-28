#!/usr/bin/env bash
# pr-ui-screenshots, `publish` job: runs the default branch's copy. The directory comes from a job that ran the PR's
# code, so it is untrusted: only small PNG files named <page>-<desktop|phone>-<before|after>.png are used. Pushes them
# to the branch `e2e-screenshots` (never merged) and creates or updates the PR's one before/after comment. Nothing
# differs: no new comment, and an earlier one says so.
#
# Env: GH_TOKEN (GITHUB_TOKEN; contents: write, pull-requests: write), REPO, PR, SHA (PR head), RUN_URL.
#      SCREENSHOTS_REMOTE (tests only). Arg: the directory that ui-shots.sh filled (e2e-results/shots/changed).
set -euo pipefail
export LC_ALL=C
BRANCH=e2e-screenshots
MARKER='<!-- ui-shots -->'
MAX_BYTES=$((3 * 1024 * 1024))
MAX_FILES=60
dir="${1:?screenshots directory required}"
[[ "$PR" =~ ^[0-9]+$ ]] || { echo "ui-shots-comment.sh: PR number required" >&2; exit 2; }
[ -f "$dir/done" ] || { echo "ui-shots-comment.sh: no result from the shots job in $dir" >&2; exit 1; }
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/ok"

is_small_png() { # <file>
  [ -f "$1" ] && [ ! -L "$1" ] && [ "$(wc -c < "$1")" -le "$MAX_BYTES" ] \
    && [ "$(head -c 8 "$1" | od -An -tx1 | tr -d ' \n')" = 89504e470d0a1a0a ]
}
accepted=0; refused=0
shopt -s nullglob dotglob
for file in "$dir"/*; do
  name="${file##*/}"
  [ "$name" != 'done' ] || continue
  # "More changes further down": only the file's name is used.
  [[ ! "$name" =~ ^[a-z0-9][a-z0-9-]{0,60}-(desktop|phone)-more$ ]] || continue
  if [[ "$name" =~ ^[a-z0-9][a-z0-9-]{0,60}-(desktop|phone)-(before|after)\.png$ ]] && [ "$accepted" -lt "$MAX_FILES" ] \
    && is_small_png "$file"; then
    cp "$file" "$tmp/ok/$name"; accepted=$((accepted + 1))
  else
    # %q: a file name must not become a line of its own in the log (workflow commands).
    printf 'Refused: %q\n' "$name"; refused=$((refused + 1))
  fi
done

id="$(gh api --paginate "repos/$REPO/issues/$PR/comments?per_page=100" \
  --jq ".[] | select(.user.login == \"github-actions[bot]\" and (.body | startswith(\"$MARKER\"))) | .id" | sed -n 1p)"
if [ "$((accepted + refused))" -eq 0 ] && [ -z "$id" ]; then echo "Nothing changes on screen: no comment."; exit 0; fi

# One commit per run. Another PR, or e2e-nightly, may push to the branch at the same time: start over then.
push_screenshots() {
  local repo
  repo="$(mktemp -d "$tmp/repo.XXXXXX")"
  cd "$repo" || return 1
  git init -q
  git config user.name 'github-actions[bot]'
  git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
  git remote add origin "${SCREENSHOTS_REMOTE:-https://github.com/$REPO.git}"
  if git ls-remote --exit-code origin "refs/heads/$BRANCH" > /dev/null; then
    git fetch -q --depth 1 origin "$BRANCH" && git checkout -q -b "$BRANCH" FETCH_HEAD || return 1
  else
    git checkout -q --orphan "$BRANCH"
    echo "Screenshots linked from issues and pull requests. Never merged." > README.md
  fi
  mkdir -p "$folder" && cp "$tmp/ok/"* "$folder/" && git add . && git commit -q --allow-empty -m "screenshots $folder" \
    && git push -q origin "$BRANCH" || return 1
  git rev-parse HEAD > "$tmp/sha"
}
images=""
if [ "$accepted" -gt 0 ]; then
  folder="pr-$PR-${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}"
  # The token goes through git's environment, not on a command line or in a remote URL.
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader
  GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GH_TOKEN" | base64 -w0)"; export GIT_CONFIG_VALUE_0
  for attempt in 1 2 3; do
    if ( push_screenshots ); then break; fi
    [ "$attempt" -lt 3 ] || { echo "ui-shots-comment.sh: the screenshots could not be pushed" >&2; exit 1; }
    sleep "$attempt"
  done
  images="https://raw.githubusercontent.com/$REPO/$(cat "$tmp/sha")/$folder"
fi

cell() { # <file name>
  if [ -f "$tmp/ok/$1" ]; then echo "![$1]($images/$1)"; else echo "_not available_"; fi
}
{
  echo "$MARKER"
  echo "### Screenshots: before / after"
  echo
  if [ "$((accepted + refused))" -eq 0 ]; then
    echo "Nothing changes on screen at commit \`${SHA:0:7}\` ([run]($RUN_URL))."
  else
    echo "Commit \`${SHA:0:7}\`, on recorded data ([run]($RUN_URL)). Only what differs from the base, one screen at the first change."
    # <page>-<device>, once per pair.
    for pair in $(cd "$tmp/ok" && for f in *.png; do f="${f%-before.png}"; echo "${f%-after.png}"; done | sort -u); do
      printf '\n**%s, %s**\n\n| Before | After |\n|---|---|\n| %s | %s |\n' \
        "${pair%-*}" "${pair##*-}" "$(cell "$pair-before.png")" "$(cell "$pair-after.png")"
      [ ! -f "$dir/$pair-more" ] || printf '\nMore changes below this screen.\n'
    done
    if [ "$refused" -gt 0 ]; then
      printf '\n%s file(s) refused (not a small PNG with a plain name): see the run log.\n' "$refused"
    fi
  fi
} > "$tmp/comment.md"

if [ -n "$id" ]; then
  gh api -X PATCH "repos/$REPO/issues/comments/$id" --silent -F body=@"$tmp/comment.md"
else
  gh api -X POST "repos/$REPO/issues/$PR/comments" --silent -F body=@"$tmp/comment.md"
fi
echo "Commented on #$PR: $accepted image(s)."
