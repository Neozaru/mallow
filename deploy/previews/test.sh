#!/usr/bin/env bash
# Test of mallow-previews.sh, offline: fake GitHub API (curl), fake docker and iptables. Needs jq and flock.
# Usage: yarn test:previews
set -uo pipefail
[ "$(uname)" = Linux ] || { echo "Skipped: the preview script runs on Linux only"; exit 0; }
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT

failures=0
check() { # <name> <command...>
  local name="$1"; shift
  if "$@" > /dev/null 2>&1; then echo "  ok   $name"; else echo "  FAIL $name"; failures=$((failures + 1)); fi
}
no() { ! "$@"; }

mkdir -p "$T/bin" "$T/api" "$T/containers"
cat > "$T/bin/curl" <<'FAKE'
#!/usr/bin/env bash
url=${!#}
echo "$url" >> "$T/curl.log"
[ ! -e "$T/api/down" ] || exit 22
case "$url" in
  */files\?*) pr=${url%/files*}; cat "$T/api/files-${pr##*/}" ;;
  *) cat "$T/api/pulls" ;;
esac
FAKE
# A container is a file $T/containers/<name>: "pr sha slot image". An image is built when listed in $T/images.
cat > "$T/bin/docker" <<'FAKE'
#!/usr/bin/env bash
case "$1" in
  info) echo / ;;
  pull) grep -qxF "${!#}" "$T/images" ;;
  rm) rm -f "$T/containers/${!#}" ;;
  container) [ -e "$T/containers/${!#}" ] ;;
  run)
    while [ $# -gt 0 ]; do
      case "$1" in
        --name) name=$2 ;;
        mallow.preview.pr=*) pr=${1#*=} ;;
        mallow.preview.sha=*) sha=${1#*=} ;;
        mallow.preview.slot=*) slot=${1#*=} ;;
        ghcr.io/*) image=$1 ;;
      esac
      shift
    done
    echo "$pr $sha $slot $image" > "$T/containers/$name" ;;
  ps)
    want=""
    for a in "$@"; do case "$a" in label=mallow.preview.pr=*) want=${a##*=} ;; esac; done
    for f in "$T"/containers/*; do
      [ -f "$f" ] || continue
      read -r pr sha slot image < "$f"
      [ -z "$want" ] || [ "$want" = "$pr" ] || continue
      case "${!#}" in *slot*) echo "$slot" ;; *sha*) echo "$sha" ;; *Image*) echo "$image" ;; *) echo "$pr" ;; esac
    done ;;
esac
FAKE
printf '#!/bin/sh\ncat > /dev/null\n' > "$T/bin/iptables-restore"
printf '#!/bin/sh\nexit 0\n' > "$T/bin/iptables"
chmod +x "$T/bin/"*
export T PATH="$T/bin:$PATH" STATE="$T/state" LOCK="$T/lock" STAGING_ENV="$T/staging.env" MIN_FREE_GB=0

open_prs() { # <pr:sha...>
  local p out=""
  for p in "$@"; do out+="{\"number\":${p%:*},\"head\":{\"sha\":\"${p#*:}\",\"repo\":{\"full_name\":\"Neozaru/mallow\"}}},"; done
  echo "[${out%,}]" > "$T/api/pulls"
}
changes() { echo "[{\"filename\":\"$2\"}]" > "$T/api/files-$1"; } # <pr> <file>
built() { echo "ghcr.io/neozaru/mallow-preview:pr-$1-$2" >> "$T/images"; }
run() { bash "$DIR/mallow-previews.sh" > "$T/log" 2>&1 || { cat "$T/log"; echo "  FAIL the script exits $?"; exit 1; }; }
reset() { rm -rf "$STATE" "$T/containers"/* "$T/api"/*; : > "$T/images"; : > "$T/curl.log"; }
later() { # <pr>: first seen 21 minutes ago
  local sha first app
  read -r sha first app < "$STATE/prs/$1"; echo "$sha $((first - 1260)) $app" > "$STATE/prs/$1"
}
page() { grep -qF -- "$2" "$STATE/www/pr/$1/index.html"; }
listed() { grep -qF -- "$1" "$STATE/www/index.html"; }
mapped() { grep -q "^$1 [1-3]$" "$STATE/map.txt"; }
calls() { grep -c -- "$1" "$T/curl.log"; }
echo 'NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=abc' > "$STAGING_ENV"

echo "Not built yet, then built"
reset; open_prs 5:aaaaaaa1; changes 5 src/a.ts; run
check "page says coming" page 5 "Preview of PR #5 is coming, usually about 5 minutes after a push"
check "page reloads by itself" page 5 'http-equiv="refresh"'
check "list says coming" listed 'PR #5</a>: coming'
check "not in the map" no mapped 5
run
check "files asked once per commit" test "$(calls /files)" = 1
later 5; run
check "after 20 min: build probably failed" page 5 "the build probably failed"
check "with a link to the checks" page 5 "https://github.com/Neozaru/mallow/pull/5/checks"
check "no more reload" no page 5 'http-equiv="refresh"'
check "list doesn't say coming" no listed coming
built 5 aaaaaaa1; run
check "built: in the map" mapped 5
check "built: page removed" test ! -e "$STATE/www/pr/5"
check "built: listed" listed "<small>aaaaaaa</small></li>"

echo "Older commit running"
open_prs 5:bbbbbbb2; run
check "kept in the map" mapped 5
check "marked as older" listed "older version, new one coming"
later 5; run
check "after 20 min: not coming" no listed coming
check "after 20 min: probably failed" listed "older version, the new build probably failed"
built 5 bbbbbbb2; run
check "new one up: no mark" no listed "older version"

echo "Closed"
open_prs; run
check "container stopped" test -z "$(ls "$T/containers")"
check "no state left" test ! -e "$STATE/prs/5"
check "nothing running" listed "None running"
open_prs 6:ccccccc3; changes 6 src/a.ts; run; open_prs; run
check "closed while coming: page removed (Apache 404)" test ! -e "$STATE/www/pr/6"

echo "No app changes"
reset; open_prs 7:ddddddd4; changes 7 docs/x.md; run
check "page says so" page 7 "doesn't change the app"
check "not coming" no listed coming

echo "No free slot"
reset; open_prs 9:a9 8:a8 7:a7 4:a4; changes 4 src/a.ts; built 9 a9; built 8 a8; built 7 a7; run
check "page says so" page 4 "No free slot for PR #4"
check "not coming" no listed coming

echo "No disk space"
reset; open_prs 5:aaaaaaa1; changes 5 src/a.ts; MIN_FREE_GB=1000000000 run
check "page says so" page 5 "short of disk space"

echo "No WalletConnect id"
reset; open_prs 5:aaaaaaa1; built 5 aaaaaaa1; : > "$STAGING_ENV"; run
check "logged" grep -q "No NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID" "$T/log"
check "shown in the list" listed "No WalletConnect id"
check "preview still started" mapped 5
echo 'NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=abc' > "$STAGING_ENV"; run
check "gone once set" no listed "No WalletConnect id"

echo "GitHub API"
reset; open_prs 5:aaaaaaa1; changes 5 src/a.ts; run; later 5; touch "$T/api/down"; run
check "down: coming still ends" page 5 "the build probably failed"
reset; many=(); for n in $(seq 100 139); do many+=("$n:a$n"); changes "$n" src/a.ts; done
open_prs "${many[@]}"; run; run
check "at most 25 file lists an hour" test "$(calls /files)" = 25

echo "Same paths as pr-preview.yml"
paths=$(sed -n '/^    paths:/,/^permissions:/s/^      - //p' "$DIR/../../.github/workflows/pr-preview.yml")
dirs=$(sed -n 's|/\*\*$|/|p' <<< "$paths" | paste -sd'|')
files=$(grep -v '\*' <<< "$paths" | sed 's/\./\\./g' | paste -sd'|')
check "APP_PATHS matches" grep -qxF "APP_PATHS='^($dirs|($files)\$)'" "$DIR/mallow-previews.sh"

echo "Apache config"
if [ -x /usr/sbin/apache2 ]; then
  # What `apachectl configtest` checks, on this vhost alone: the HTTPS part too, with a dummy certificate.
  # The server's files (install.sh makes them) are stood in for here.
  echo dummy > "$T/cert"; mkdir -p "$T/var/acme" "$T/var/www"; : > "$T/var/map.txt"
  sed -e '/IfFile/d' -e "s|/etc/letsencrypt/live/preview.mallow.money/[a-z]*\.pem|$T/cert|" \
    -e "s|/var/lib/mallow-previews|$T/var|g" "$DIR/mallow-previews.conf" > "$T/vhost.conf"
  {
    for m in mpm_event authn_core authn_file authz_core authz_user auth_basic rewrite ssl macro proxy proxy_http headers; do
      echo "LoadModule ${m}_module /usr/lib/apache2/modules/mod_$m.so"
    done
    printf 'ServerName localhost\nErrorLog %s/error.log\nDefine APACHE_LOG_DIR %s\nInclude %s/vhost.conf\n' "$T" "$T" "$T"
  } > "$T/apache.conf"
  check "configtest passes" /usr/sbin/apache2 -t -f "$T/apache.conf"
  /usr/sbin/apache2 -t -f "$T/apache.conf" 2>&1 | sed 's/^/       /'
else
  echo "  skipped: no apache2 here"
fi

if command -v shellcheck > /dev/null; then check "shellcheck" shellcheck -S warning "$DIR"/*.sh; fi

[ "$failures" = 0 ] || { echo "$failures failed"; exit 1; }
echo "All passed"
