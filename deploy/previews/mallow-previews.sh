#!/usr/bin/env bash
# Keeps one container per open PR, on the server. Run every 2 min by mallow-previews.timer, as root.
# Installed by install.sh as /usr/local/sbin/mallow-previews; a merge on main does NOT update it.
#
# Pull only: reads the open PRs from GitHub's public API and the images from GHCR (pr-preview.yml pushes them).
# The code in these images is unreviewed. It gets no secret, no volume, no Docker socket, and a network that
# only reaches public DNS and web ports (docs/decisions/0011-pr-previews.md).
set -euo pipefail

REPO=${REPO:-Neozaru/mallow}
IMAGE=${IMAGE:-ghcr.io/neozaru/mallow-preview}
API=${API:-https://api.github.com}
STATE=${STATE:-/var/lib/mallow-previews}
STAGING_ENV=${STAGING_ENV:-/opt/mallow/staging.env}
MIN_FREE_GB=${MIN_FREE_GB:-5}
LOCK=${LOCK:-/run/mallow-previews.lock}
COMING_MIN=20     # a new commit not up after this: its build probably failed
MAX_FILE_CALLS=25 # per hour, on top of the 30 of the PR list: GitHub allows 60/h without a token
# What ends up in the image: the `paths` of .github/workflows/pr-preview.yml (test.sh compares them).
APP_PATHS='^(src/|public/|(Dockerfile|\.dockerignore|package\.json|yarn\.lock|\.yarnrc\.yml|tsconfig\.json|next\.config\.ts|postcss\.config\.mjs|tailwind\.config\.ts|\.eslintrc\.json|\.github/workflows/pr-preview\.yml)$)'
SLOTS=(1 2 3) # preview-<slot>.mallow.money → 127.0.0.1:310<slot>. Also in mallow-previews.conf.
NET=mallow-previews
BRIDGE=mallow-prev0

exec 9> "$LOCK"
flock -n 9 || exit 0
log() { echo "$*"; }

# --- Network: containers can't talk to each other, to the host or to private ranges; out = DNS + web only.
docker network inspect "$NET" > /dev/null 2>&1 || docker network create "$NET" \
  -o com.docker.network.bridge.name="$BRIDGE" -o com.docker.network.bridge.enable_icc=false > /dev/null

chain_rules() { # iptables-restore input: the whole MALLOW-PREVIEW chain
  echo '*filter'
  echo ':MALLOW-PREVIEW - [0:0]' # creates the chain, or empties it
  echo '-A MALLOW-PREVIEW -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN'
  local range
  for range in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10; do
    echo "-A MALLOW-PREVIEW -d $range -j DROP"
  done
  echo '-A MALLOW-PREVIEW -p tcp -m multiport --dports 80,443 -j RETURN'
  echo '-A MALLOW-PREVIEW -d 1.1.1.1 -p udp --dport 53 -j RETURN'
  echo '-A MALLOW-PREVIEW -d 1.1.1.1 -p tcp --dport 53 -j RETURN'
  echo '-A MALLOW-PREVIEW -j DROP'
  echo 'COMMIT'
}
firewall() {
  # Rebuilt on every run, so that a new version of this script applies its rules. In one commit: the old rules stay
  # until the new ones replace them. --noflush: the other chains are not touched.
  chain_rules | iptables-restore -w --noflush
  iptables -C DOCKER-USER -i "$BRIDGE" -j MALLOW-PREVIEW 2> /dev/null \
    || iptables -I DOCKER-USER -i "$BRIDGE" -j MALLOW-PREVIEW
  iptables -C INPUT -i "$BRIDGE" -m conntrack --ctstate NEW -j DROP 2> /dev/null \
    || iptables -I INPUT -i "$BRIDGE" -m conntrack --ctstate NEW -j DROP
}
firewall # fails → the script stops here: no preview without the firewall

# --- Open PRs from this repo (no forks), newest first. API down: go on with the last list, so that running
# previews stay up and "coming" still ends.
mkdir -p "$STATE/prs" "$STATE/www"
if json=$(curl -fsS --max-time 20 "$API/repos/$REPO/pulls?state=open&per_page=100"); then
  jq -r --arg repo "$REPO" '[.[] | select(.head.repo.full_name == $repo)] | sort_by(-.number) | .[]
    | "\(.number) \(.head.sha)"' <<< "$json" > "$STATE/open.new"
  mv "$STATE/open.new" "$STATE/open"
else
  log "GitHub API unreachable: using the last list of PRs"
fi
prs=$(cat "$STATE/open")

# --- Per PR, in $STATE/prs/<n>: its latest commit, when it was first seen, whether the PR changes the app.
now=$(date +%s)
declare -A head=() since=() app=()
while read -r pr sha; do
  [ -n "$pr" ] || continue
  seen="" first="" changes=""
  [ ! -f "$STATE/prs/$pr" ] || read -r seen first changes < "$STATE/prs/$pr"
  [ "$seen" = "$sha" ] || { first=$now; changes=unknown; }
  head[$pr]=$sha; since[$pr]=$first; app[$pr]=$changes
done <<< "$prs"
for file in "$STATE"/prs/*; do
  [ ! -f "$file" ] || [ -n "${head[${file##*/}]:-}" ] || rm "$file" # closed: a reopened PR starts again
done

slot_of() { docker ps -a --filter "label=mallow.preview.pr=$1" --format '{{.Label "mallow.preview.slot"}}'; }
sha_of() { docker ps --filter "label=mallow.preview.pr=$1" --format '{{.Label "mallow.preview.sha"}}'; }
has_space() {
  local free; free=$(df --output=avail -BG "$(docker info -f '{{.DockerRootDir}}')" | tail -1 | tr -dc 0-9)
  [ "$free" -ge "$MIN_FREE_GB" ] || { log "Less than $MIN_FREE_GB GB free: no new preview"; return 1; }
}

# --- Which PRs get a slot: the newest ones that have an image.
declare -A want=() # pr → sha to run
order=()
no_space=""
while read -r pr sha; do
  [ -n "$pr" ] || continue
  [ "${#order[@]}" -lt "${#SLOTS[@]}" ] || break
  current=$(sha_of "$pr")
  if [ "$current" != "$sha" ]; then
    # No space or not built yet: keep the previous commit's preview, if any.
    if ! has_space; then no_space=1; sha=$current
    elif ! docker pull -q "$IMAGE:pr-$pr-$sha" > /dev/null 2>&1; then sha=$current
    fi
  fi
  [ -n "$sha" ] || continue
  want[$pr]=$sha; order+=("$pr")
done <<< "$prs"

# --- Stop previews of closed PRs (and of PRs pushed out by newer ones).
for pr in $(docker ps -a --filter label=mallow.preview.pr --format '{{.Label "mallow.preview.pr"}}'); do
  [ -n "${want[$pr]:-}" ] && continue
  log "PR #$pr: stop"
  docker rm -f "mallow-preview-$(slot_of "$pr")" > /dev/null
done

# The WalletConnect id is public (sent to every visitor). Nothing else from staging.env is passed on.
wc_id=$(sed -n 's/^NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=//p' "$STAGING_ENV" 2> /dev/null | tail -1 || true)
[ -n "$wc_id" ] || log "No NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID in $STAGING_ENV: previews crash in the browser"

# Not "unless-stopped": after a reboot, only this script starts previews, once the firewall is back.
start() { # <pr> <sha> <slot>
  docker rm -f "mallow-preview-$3" > /dev/null 2>&1 || true
  docker run -d --name "mallow-preview-$3" --restart on-failure:5 \
    --label "mallow.preview.pr=$1" --label "mallow.preview.sha=$2" --label "mallow.preview.slot=$3" \
    --network "$NET" --dns 1.1.1.1 -p "127.0.0.1:310$3:3000" \
    --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges \
    --read-only --tmpfs /tmp:size=64m --tmpfs /mallow/.next/cache:size=128m,uid=1000 \
    --memory 768m --memory-swap 768m --cpus 1 --pids-limit 256 \
    --log-opt max-size=5m --log-opt max-file=1 \
    -e NODE_ENV=production -e TRUST_PROXY=1 -e "NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=$wc_id" \
    --workdir /mallow --entrypoint node "$IMAGE:pr-$1-$2" node_modules/next/dist/bin/next start > /dev/null
}

for pr in "${order[@]}"; do
  sha=${want[$pr]}
  [ "$(sha_of "$pr")" != "$sha" ] || continue
  slot=$(slot_of "$pr")
  if [ -z "$slot" ]; then
    for s in "${SLOTS[@]}"; do
      docker container inspect "mallow-preview-$s" > /dev/null 2>&1 || { slot=$s; break; }
    done
  fi
  log "PR #$pr: start ${sha:0:7} on preview-$slot"
  start "$pr" "$sha" "$slot" || log "PR #$pr: failed to start"
done

# --- For Apache: /pr/<n> → slot (re-read when the file changes, no reload), else a page saying why not. And the list.
publish() { # <file>: replaced only when its content changes
  cat > "$1.new"; chmod 644 "$1.new"
  if cmp -s "$1.new" "$1"; then rm "$1.new"; else mv "$1.new" "$1"; fi
}
html_head() { # <title>
  echo '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
  echo "<title>$1</title><style>body{font:18px system-ui;margin:2rem;line-height:2}</style>"
}
app_changes() { # <pr> → yes, no, or unknown (GitHub not asked or not answering: asked again on the next run)
  local calls="" files
  [ ! -f "$STATE/calls" ] || calls=$(awk -v from=$((now - 3600)) '$1 > from' "$STATE/calls")
  [ "$(grep -c . <<< "$calls")" -lt "$MAX_FILE_CALLS" ] || { echo unknown; return; }
  printf '%s\n%s\n' "$calls" "$now" | sed '/^$/d' > "$STATE/calls"
  files=$(curl -fsS --max-time 20 "$API/repos/$REPO/pulls/$1/files?per_page=100") || { echo unknown; return; }
  # A full page may not be all the files: assume the app changes.
  jq -r --arg re "$APP_PATHS" 'if length == 100 or any(.[] | (.filename, (.previous_filename // empty)); test($re))
    then "yes" else "no" end' <<< "$files"
}
why() { # <pr> → why its latest commit isn't up
  if [ "${app[$1]}" = no ]; then echo no-app
  elif [ "${#order[@]}" -eq "${#SLOTS[@]}" ] && [ "$1" -lt "${order[-1]}" ]; then echo no-slot
  elif [ -n "$no_space" ]; then echo no-space
  elif [ "${want[$1]:-}" = "${head[$1]}" ]; then echo no-start
  elif [ $((now - since[$1])) -lt $((COMING_MIN * 60)) ]; then echo coming
  else echo failed
  fi
}
page() { # <pr> <text> [reload]: what /pr/<n> shows while it has no preview
  install -d -m 755 "$STATE/www/pr" "$STATE/www/pr/$1"
  {
    html_head "PR #$1 preview"
    [ -z "${3:-}" ] || echo '<meta http-equiv="refresh" content="30">'
    echo "<p>$2</p><p><a href=\"/\">All previews</a></p>"
  } | publish "$STATE/www/pr/$1/index.html"
}

map=""; list=""
declare -A up=()
while read -r pr sha; do
  [ -n "$pr" ] || continue
  slot=$(slot_of "$pr")
  [ "${want[$pr]:-}" = "$sha" ] || [ "${app[$pr]}" != unknown ] || app[$pr]=$(app_changes "$pr")
  echo "$sha ${since[$pr]} ${app[$pr]}" > "$STATE/prs/$pr"
  checks="<a href=\"https://github.com/$REPO/pull/$pr/checks\">checks</a>"
  link="<a href=\"/pr/$pr\">PR #$pr</a>"
  if [ -n "$slot" ]; then
    up[$pr]=1
    map+="$pr $slot"$'\n'
    note=""
    if [ "${want[$pr]}" != "$sha" ]; then
      case $(why "$pr") in
        coming) note=": older version, new one coming" ;;
        failed) note=": older version, the new build probably failed (see $checks)" ;;
        no-space) note=": older version, no disk space for the new one" ;;
        *) note=": older version" ;;
      esac
    fi
    list+="<li>$link <small>${want[$pr]:0:7}</small>$note</li>"
    continue
  fi
  case $(why "$pr") in
    coming)
      page "$pr" "Preview of PR #$pr is coming, usually about 5 minutes after a push. This page reloads by itself." reload
      list+="<li>$link: coming</li>" ;;
    failed)
      page "$pr" "No preview of PR #$pr after $COMING_MIN minutes: the build probably failed. See the PR's $checks."
      list+="<li>$link: build probably failed (see $checks)</li>" ;;
    no-start)
      page "$pr" "The preview of PR #$pr is built but didn't start on the server."
      list+="<li>$link: built, but didn't start</li>" ;;
    no-space)
      page "$pr" "No preview of PR #$pr: the server is short of disk space."
      list+="<li>$link: no disk space on the server</li>" ;;
    no-slot) page "$pr" "No free slot for PR #$pr: only the ${#SLOTS[@]} newest PRs with app changes have a preview." ;;
    no-app) page "$pr" "PR #$pr doesn't change the app, so it has no preview." ;;
  esac
done <<< "$prs"
printf '%s' "$map" | publish "$STATE/map.txt"
{
  html_head "mallow previews"
  echo "<h1>PR previews</h1>"
  [ -n "$wc_id" ] || echo "<p><b>No WalletConnect id on the server: previews crash in the browser.</b></p>"
  echo "<ul>${list:-<li>None running</li>}</ul>"
} | publish "$STATE/www/index.html"
# Pages of PRs that are up or no longer open go away: Apache answers 404 for the latter.
for dir in "$STATE"/www/pr/*; do
  pr=${dir##*/}
  [ ! -d "$dir" ] || { [ -n "${head[$pr]:-}" ] && [ -z "${up[$pr]:-}" ]; } || rm -rf "$dir"
done

# --- Images no preview uses any more.
used=$(docker ps -a --filter label=mallow.preview.pr --format '{{.Image}}')
for image in $(docker images --filter "reference=$IMAGE" --format '{{.Repository}}:{{.Tag}}'); do
  grep -qxF "$image" <<< "$used" || docker rmi "$image" > /dev/null 2>&1 || true
done
