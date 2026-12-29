#!/usr/bin/env bash
# Nightly backup of the accounts data (ADR 0021), on the server, as root: mallow-accounts-backup.timer.
# pg_dump of the accounts_* tables only (safe while the app runs), encrypted with age for a key that is NOT on the
# server, copied off the server with rclone, kept 30 days. Settings: /opt/mallow/backup.env (deploy/README.md).
set -euo pipefail

BACKUP_ENV=${BACKUP_ENV:-/opt/mallow/backup.env}
# shellcheck source=/dev/null
[ ! -f "$BACKUP_ENV" ] || . "$BACKUP_ENV"
: "${AGE_RECIPIENT:?set it in $BACKUP_ENV}" "${BACKUP_REMOTE:?set it in $BACKUP_ENV}"
ENVIRONMENTS=${ENVIRONMENTS:-prod}

day=$(date -u +%F)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# pg_dump inside the database container, so of the same version as the server. Data only: the app creates the tables.
dump() {
  docker exec "mallow-db-$name" sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --data-only "$@"' pg_dump "$@"
}

for name in $ENVIRONMENTS; do
  # Never on disk unencrypted.
  dump --table='public.accounts_*' --exclude-table=public.accounts_deletions | age -r "$AGE_RECIPIENT" -o "$tmp/$name.age"
  rclone copyto "$tmp/$name.age" "$BACKUP_REMOTE/$name/accounts-$day.sql.age"
  # Ids and dates only: loaded after a restore, so that the app deletes these accounts again. Safe to load twice.
  dump --table=public.accounts_deletions --column-inserts --on-conflict-do-nothing |
    age -r "$AGE_RECIPIENT" -o "$tmp/$name.deletions.age"
  rclone copyto "$tmp/$name.deletions.age" "$BACKUP_REMOTE/$name/deletions.sql.age"
  rclone delete --min-age 30d --include 'accounts-*' "$BACKUP_REMOTE/$name"
  echo "$name: backup of $day sent"
done
