#!/usr/bin/env bash
# Test of mallow-previews.sh, offline: fake GitHub API (curl), fake docker and iptables. Needs jq and flock.
# Then of mallow-previews.conf, with a real Apache on local ports (skipped without apache2).
# Usage: yarn test:previews
set -uo pipefail
[ "$(uname)" = Linux ] || { echo "Skipped: the preview script runs on Linux only"; exit 0; }
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
T="$(mktemp -d)"
apache_pid="" app_pid=""
# shellcheck disable=SC2086
trap 'kill $apache_pid $app_pid 2> /dev/null; wait; rm -rf "$T"' EXIT
CURL=$(command -v curl) # the real one, for Apache: a fake one is first in PATH below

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

echo "Login token (install.sh)"
check "created" bash "$DIR/token.sh" "$T/token.conf"
first=$(cat "$T/token.conf")
token=${first##* }
check "long and random" grep -qxE 'Define MallowPreviewToken [0-9a-f]{64}' "$T/token.conf"
check "owner only" test "$(stat -c %a "$T/token.conf")" = 600
again=$(bash "$DIR/token.sh" "$T/token.conf" 2>&1)
check "a second run prints nothing" test -z "$again"
check "and keeps the token" test "$(cat "$T/token.conf")" = "$first"
check "install.sh runs it" grep -qxF 'bash token.sh /etc/apache2/mallow-previews-token.conf' "$DIR/install.sh"

echo "Apache"
if [ -x /usr/sbin/apache2 ]; then
  # The vhosts as installed, with the server's files stood in for, local ports and a self-signed certificate.
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=preview.mallow.money \
    -keyout "$T/key" -out "$T/cert" 2> /dev/null
  htpasswd -bcB "$T/htpasswd" tester right-password 2> /dev/null
  mkdir -p "$T/var/acme" "$T/var/www"; echo '5 1' > "$T/var/map.txt"; echo 'THE INDEX' > "$T/var/www/index.html"
  # The app behind the three slots: answers with the headers it got, and sets two cookies of its own.
  # Also picks two free ports for Apache.
  cat > "$T/app.js" <<'APP'
const http = require('http'), net = require('net'), fs = require('fs')
const free = () => new Promise(done => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    server.close(() => done(port))
  })
})
const app = http.createServer((req, res) => {
  res.setHeader('Set-Cookie', ['app_one=1; Path=/', 'app_two=2; Path=/'])
  res.end(JSON.stringify(req.headers))
})
app.listen(0, '127.0.0.1', async () => {
  fs.writeFileSync(process.argv[2], `${app.address().port} ${await free()} ${await free()}\n`)
})
APP
  node "$T/app.js" "$T/ports" &
  app_pid=$!
  for _ in $(seq 50); do [ ! -s "$T/ports" ] || break; sleep 0.1; done
  read -r app_port http_port port < "$T/ports"
  sed -e '/<IfFile .*fullchain/,${/IfFile/d}' \
    -e "s|/etc/letsencrypt/live/preview.mallow.money/fullchain.pem|$T/cert|" \
    -e "s|/etc/letsencrypt/live/preview.mallow.money/privkey.pem|$T/key|" \
    -e "s|/etc/apache2/mallow-previews-token.conf|$T/token.conf|g" \
    -e "s|/etc/apache2/.htpasswd-mallow-staging|$T/htpasswd|" \
    -e "s|/var/lib/mallow-previews|$T/var|g" -e "s|310\$n|$app_port|g" \
    -e "s|\*:80>|127.0.0.1:$http_port>|" -e "s|\*:443>|127.0.0.1:$port>|" "$DIR/mallow-previews.conf" > "$T/vhost.conf"
  {
    for m in mpm_event authn_core authn_file authz_core authz_user auth_basic env dir rewrite ssl macro proxy \
      proxy_http headers; do
      echo "LoadModule ${m}_module /usr/lib/apache2/modules/mod_$m.so"
    done
    printf 'ServerName localhost\nListen 127.0.0.1:%s\nListen 127.0.0.1:%s https\n' "$http_port" "$port"
    printf 'PidFile %s/apache.pid\nDefaultRuntimeDir %s\nMutex file:%s default\n' "$T" "$T" "$T"
    printf 'ErrorLog %s/error.log\nDefine APACHE_LOG_DIR %s\nInclude %s/vhost.conf\n' "$T" "$T" "$T"
  } > "$T/apache.conf"
  check "configtest passes" /usr/sbin/apache2 -t -f "$T/apache.conf"
  /usr/sbin/apache2 -t -f "$T/apache.conf" 2>&1 | sed 's/^/       /'

  get() { # <host> <path> [curl options...]: headers in $T/headers, body in $T/body, status in $code
    local host=$1.mallow.money path=$2; shift 2
    : > "$T/headers"; : > "$T/body"
    code=$("$CURL" -sk --max-time 10 --resolve "$host:$port:127.0.0.1" -D "$T/headers" -o "$T/body" \
      -w '%{http_code}' "$@" "https://$host:$port$path")
  }
  start_apache() {
    /usr/sbin/apache2 -DFOREGROUND -f "$T/apache.conf" & apache_pid=$!
    for _ in $(seq 50); do get preview /; [ "$code" = 000 ] || return 0; sleep 0.1; done
    cat "$T/error.log"; echo "  FAIL Apache doesn't answer"; failures=$((failures + 1))
  }
  status() { [ "$code" = "$1" ]; }
  login_cookie() { grep -qi '^set-cookie: mallow_preview=' "$T/headers"; }
  no_cookie() { status "$1" && no login_cookie; } # <status>
  index() { status 200 && grep -qF 'THE INDEX' "$T/body"; }
  app_got() { jq -e "$1" "$T/body"; } # <jq condition on the headers the app received>
  app_cookies() { grep -qi '^set-cookie: app_one=1' "$T/headers" && grep -qi '^set-cookie: app_two=2' "$T/headers"; }
  login=(-u tester:right-password)
  start_apache

  for host in preview preview-1 preview-2 preview-3; do
    get "$host" /
    check "$host, no login: 401, no cookie" no_cookie 401
    get "$host" / -u tester:wrong-password
    check "$host, wrong password: 401, no cookie" no_cookie 401
    get "$host" / -u nobody:right-password
    check "$host, unknown user: 401, no cookie" no_cookie 401
  done

  get preview / "${login[@]}" -c "$T/jar"
  check "right password: the index" index
  check "right password: cookie, with its attributes" grep -qixF \
    "set-cookie: mallow_preview=$token; Domain=mallow.money; Path=/; Max-Age=7776000; Secure; HttpOnly; SameSite=Lax"$'\r' \
    "$T/headers"

  # curl's cookie jar, like a browser: which hosts get the cookie comes from its Domain.
  get preview / -b "$T/jar"
  check "cookie alone: the index" index
  check "cookie alone: not set again" no login_cookie
  get preview /pr/5 -b "$T/jar"
  check "cookie alone: /pr/<n> redirects" status 302
  check "to its slot" grep -qi '^location: https://preview-1.mallow.money/dashboard' "$T/headers"
  for n in 1 2 3; do
    get "preview-$n" /dashboard -b "$T/jar"
    check "cookie alone: opens preview-$n" app_got ".host | startswith(\"preview-$n.\")"
    check "preview-$n: the app gets no cookie header" app_got 'has("cookie") | not'
    check "preview-$n: the app's cookies are set" app_cookies
  done

  get preview-2 / "${login[@]}"
  check "login on a slot: cookie set" login_cookie
  check "and the app's cookies too" app_cookies
  check "the app gets no password" app_got 'has("authorization") | not'

  for cookies in "mallow_preview=$token; a=1; b=2" "a=1; mallow_preview=$token; b=2" "a=1; b=2; mallow_preview=$token" \
    "mallow_preview=other; a=1; mallow_preview=$token; b=2"; do
    get preview-1 / -H "Cookie: $cookies"
    check "app's cookies kept, ours removed (${cookies//$token/TOKEN})" app_got '.cookie == "a=1; b=2"'
  done
  get preview-1 / -H "Cookie: not_mallow_preview=x; a=1" "${login[@]}"
  check "a cookie with a longer name is kept" app_got '.cookie == "not_mallow_preview=x; a=1"'

  unset_token='mallow_preview=${MallowPreviewToken}'
  for cookie in mallow_preview=wrong "mallow_preview=${token%?}" "mallow_preview=${token}0" "x_mallow_preview=$token" \
    "other=$token" "$unset_token"; do
    for host in preview preview-1; do
      get "$host" / -H "Cookie: $cookie"
      label=${cookie//$token/TOKEN}
      check "$host: 401, no cookie (${label//${token%?}/TOKEN cut short})" no_cookie 401
    done
  done

  # The login check itself fails (500): Apache has the user name, and the status isn't 401.
  chmod 000 "$T/htpasswd"
  if [ ! -r "$T/htpasswd" ]; then # root reads it anyway
    get preview / "${login[@]}"
    check "password file unreadable: 500, no cookie" no_cookie 500
  fi
  chmod 600 "$T/htpasswd"

  # Apache redirects before it checks the login: the slot asks for it, and sets the cookie there.
  get preview /pr/5
  check "no login: /pr/<n> still redirects, no cookie" no_cookie 302
  get preview /pr/6
  check "no login, no preview for this PR: 401, no cookie" no_cookie 401

  # No token file: the password still works, no cookie does.
  kill "$apache_pid"; wait "$apache_pid"; rm "$T/token.conf"
  start_apache
  get preview / -H "Cookie: $unset_token"
  check "no token file: no cookie opens it" no_cookie 401
  get preview / "${login[@]}"
  check "no token file: the password works" index
  check "and sets no cookie" no login_cookie
else
  echo "  skipped: no apache2 here"
fi

if command -v shellcheck > /dev/null; then check "shellcheck" shellcheck -S warning "$DIR"/*.sh; fi

[ "$failures" = 0 ] || { echo "$failures failed"; exit 1; }
echo "All passed"
