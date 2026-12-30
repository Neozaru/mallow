#!/usr/bin/env bash
# `yarn e2e:shots [<base>]`: opens the same pages of <base> (default: origin/main) and of this checkout, both on this
# checkout's recorded smoke data, desktop and phone (e2e/shots.spec.ts). Only what differs is kept, in
# e2e-results/shots/changed/ as <page>-<device>-before.png and -after.png, one screen each, plus <page>-<device>-more
# when something also differs further down. The menu has its own pair, menu-<device>.
# Needs `yarn playwright install chromium`.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
base="${1:-origin/main}"
sha="$(git rev-parse --verify --quiet "$base^{commit}")" || { echo "ui-shots.sh: unknown base $base" >&2; exit 2; }
port="${SHOTS_PORT:-3101}" # the same for both sides: a URL shown on a page is no difference
out="$PWD/e2e-results/shots"
tmp="$(mktemp -d)"; server=""
stop() {
  if [ -n "$server" ]; then kill "$server" 2> /dev/null || true; wait "$server" 2> /dev/null || true; fi
  server=""
}
trap 'stop; rm -rf "$tmp"' EXIT
rm -rf "$out"; mkdir -p "$out/changed"
export NEXT_TELEMETRY_DISABLED=1

# Outside the repo, so this checkout's build and type check never see the base's files.
mkdir "$tmp/base"; git archive "$sha" | tar -x -C "$tmp/base"
echo "Building $base"; ( cd "$tmp/base" && yarn install --immutable && yarn build )
echo "Building this checkout"; yarn build

shoot() { # <app directory> <before|after>
  if curl -s -o /dev/null "http://localhost:$port"; then echo "ui-shots.sh: port $port is taken" >&2; exit 1; fi
  # A database that nothing answers for, whatever .env.local says: the pages are those of a site that saves portfolios
  # (ADR 0024). No background refresh of the sources (ADR 0022).
  ( cd "$1" && DATABASE_URL='postgres://nobody@127.0.0.1:1/none' OPPORTUNITIES_REFRESH=off \
    exec node node_modules/next/dist/bin/next start -p "$port" ) > "$tmp/server.log" 2>&1 &
  server=$!
  for _ in $(seq 60); do
    if ! kill -0 "$server" 2> /dev/null || curl -fs -o /dev/null "http://localhost:$port/dashboard"; then break; fi
    sleep 1
  done
  kill -0 "$server" 2> /dev/null || { cat "$tmp/server.log" >&2; echo "ui-shots.sh: the $2 server did not start" >&2; exit 1; }
  E2E_BASE_URL="http://localhost:$port" SHOTS_SIDE="$2" \
    yarn playwright test -c e2e --project=shots-desktop --project=shots-phone --reporter=line
  stop
}
shoot "$tmp/base" before
shoot "$PWD" after
# No server needed: E2E_BASE_URL only keeps Playwright from starting one.
E2E_BASE_URL="http://localhost:$port" SHOTS_SIDE=compare \
  yarn playwright test -c e2e --project=shots-desktop --project=shots-phone --reporter=line # fills changed/
# Tells ui-shots-comment.sh that the comparison ran to its end, even with nothing to show.
touch "$out/changed/done"
echo "Pairs that differ: $(find "$out/changed" -name '*-after.png' | wc -l) (in $out/changed)"
