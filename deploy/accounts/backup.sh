#!/usr/bin/env bash
# Nightly backup of the accounts database (ADR 0021), on the server, as root: mallow-accounts-backup.timer.
# A consistent copy (VACUUM INTO, safe while the app runs), encrypted with age for a key that is NOT on the server,
# copied off the server with rclone, kept 30 days. Settings: /opt/mallow/backup.env (deploy/README.md).
set -euo pipefail

BACKUP_ENV=${BACKUP_ENV:-/opt/mallow/backup.env}
DATA=${DATA:-/opt/mallow/data}
# shellcheck source=/dev/null
[ ! -f "$BACKUP_ENV" ] || . "$BACKUP_ENV"
: "${AGE_RECIPIENT:?set it in $BACKUP_ENV}" "${BACKUP_REMOTE:?set it in $BACKUP_ENV}"
ENVIRONMENTS=${ENVIRONMENTS:-prod}

day=$(date -u +%F)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

for name in $ENVIRONMENTS; do
  copy="$DATA/$name/backup.sqlite" # /data/backup.sqlite in the container
  rm -f "$copy"                    # VACUUM INTO refuses an existing file
  docker exec "mallow-$name" node -e "const { DatabaseSync } = require('node:sqlite');
    new DatabaseSync(process.env.ACCOUNTS_DB).exec(\"VACUUM INTO '/data/backup.sqlite'\")"
  age -r "$AGE_RECIPIENT" -o "$tmp/$name.age" "$copy"
  rm -f "$copy"
  rclone copyto "$tmp/$name.age" "$BACKUP_REMOTE/$name/accounts-$day.sqlite.age"
  # Ids and dates only: after a restore, the app deletes these accounts again.
  [ ! -f "$DATA/$name/deletions.log" ] || rclone copyto "$DATA/$name/deletions.log" "$BACKUP_REMOTE/$name/deletions.log"
  rclone delete --min-age 30d --include 'accounts-*' "$BACKUP_REMOTE/$name"
  echo "$name: backup of $day sent"
done
