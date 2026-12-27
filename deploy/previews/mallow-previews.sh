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
SLOTS=(1 2 3) # preview-<slot>.mallow.money → 127.0.0.1:310<slot>. Also in mallow-previews.conf.
NET=mallow-previews
BRIDGE=mallow-prev0

exec 9> /run/mallow-previews.lock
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

# --- Open PRs from this repo (no forks), newest first. API down: stop here, running previews stay up.
json=$(curl -fsS --max-time 20 "$API/repos/$REPO/pulls?state=open&per_page=100")
prs=$(jq -r --arg repo "$REPO" '[.[] | select(.head.repo.full_name == $repo)] | sort_by(-.number) | .[]
  | "\(.number) \(.head.sha)"' <<< "$json")

slot_of() { docker ps -a --filter "label=mallow.preview.pr=$1" --format '{{.Label "mallow.preview.slot"}}'; }
sha_of() { docker ps --filter "label=mallow.preview.pr=$1" --format '{{.Label "mallow.preview.sha"}}'; }
has_space() {
  local free; free=$(df --output=avail -BG "$(docker info -f '{{.DockerRootDir}}')" | tail -1 | tr -dc 0-9)
  [ "$free" -ge "$MIN_FREE_GB" ] || { log "Less than $MIN_FREE_GB GB free: no new preview"; return 1; }
}

# --- Which PRs get a slot: the newest ones that have an image.
declare -A want=() # pr → sha to run
order=()
while read -r pr sha; do
  [ -n "$pr" ] || continue
  [ "${#order[@]}" -lt "${#SLOTS[@]}" ] || break
  current=$(sha_of "$pr")
  if [ "$current" != "$sha" ] && { ! has_space || ! docker pull -q "$IMAGE:pr-$pr-$sha" > /dev/null 2>&1; }; then
    sha=$current # not built yet: keep the previous commit's preview, if any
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

# --- For Apache: /pr/<n> → slot (re-read when the file changes, no reload) and the index page.
mkdir -p "$STATE/www"
map=""; list=""
for pr in "${order[@]}"; do
  slot=$(slot_of "$pr"); [ -n "$slot" ] || continue
  map+="$pr $slot"$'\n'
  list+="<li><a href=\"/pr/$pr\">PR #$pr</a> <small>${want[$pr]:0:7}</small></li>"
done
publish() { # <file>: replaced only when its content changes
  cat > "$1.new"; chmod 644 "$1.new"
  if cmp -s "$1.new" "$1"; then rm "$1.new"; else mv "$1.new" "$1"; fi
}
printf '%s' "$map" | publish "$STATE/map.txt"
publish "$STATE/www/index.html" << HTML
<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>mallow previews</title><style>body{font:18px system-ui;margin:2rem;line-height:2}</style>
<h1>PR previews</h1><ul>${list:-<li>None running</li>}</ul>
HTML

# --- Images no preview uses any more.
used=$(docker ps -a --filter label=mallow.preview.pr --format '{{.Image}}')
for image in $(docker images --filter "reference=$IMAGE" --format '{{.Repository}}:{{.Tag}}'); do
  grep -qxF "$image" <<< "$used" || docker rmi "$image" > /dev/null 2>&1 || true
done
