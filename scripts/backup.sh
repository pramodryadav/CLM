#!/usr/bin/env bash
# Backs up the CLM database and the uploaded documents (NFR-6).
#
#   scripts/backup.sh                 # uses backend/.env
#   BACKUP_DIR=/mnt/backups scripts/backup.sh
#
# Writes <BACKUP_DIR>/clm-<timestamp>.sql.gz and clm-<timestamp>-files.tar.gz, then deletes
# backups older than the newest BACKUP_KEEP sets (default 14). Run it daily from cron, e.g.
#   15 2 * * * cd /opt/clm && scripts/backup.sh >> /var/log/clm-backup.log 2>&1
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT/backend/.env}"
if [[ -f "$ENV_FILE" ]]; then
  # Only read the keys we need; never execute the file.
  while IFS='=' read -r key value; do
    case "$key" in DB_HOST|DB_PORT|DB_USER|DB_PASSWORD|DB_NAME|STORAGE_DIR) [[ -z "${!key:-}" ]] && export "$key=$value" ;; esac
  done < <(grep -E '^(DB_HOST|DB_PORT|DB_USER|DB_PASSWORD|DB_NAME|STORAGE_DIR)=' "$ENV_FILE")
fi

DB_NAME="${DB_NAME:-clm}"
DB_USER="${DB_USER:-clm}"
BACKUP_DIR="${BACKUP_DIR:-$ROOT/backups}"
BACKUP_KEEP="${BACKUP_KEEP:-14}"
STORAGE_DIR="${STORAGE_DIR:-./storage}"
[[ "$STORAGE_DIR" = /* ]] || STORAGE_DIR="$ROOT/backend/${STORAGE_DIR#./}"
# Set MYSQL_CONTAINER to run mysqldump inside the database container (the default for local Docker).
MYSQL_CONTAINER="${MYSQL_CONTAINER-clm-mvp-mysql}"

stamp="$(date -u +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
sql="$BACKUP_DIR/clm-$stamp.sql.gz"
files="$BACKUP_DIR/clm-$stamp-files.tar.gz"
umask 077

dump_args=(--single-transaction --quick --routines --triggers --no-tablespaces --set-gtid-purged=OFF -u"$DB_USER" "$DB_NAME")
echo "Backing up database $DB_NAME ..."
if [[ -n "$MYSQL_CONTAINER" ]]; then
  docker exec -e MYSQL_PWD="${DB_PASSWORD:-}" "$MYSQL_CONTAINER" mysqldump "${dump_args[@]}"
else
  MYSQL_PWD="${DB_PASSWORD:-}" mysqldump -h"${DB_HOST:-127.0.0.1}" -P"${DB_PORT:-3306}" "${dump_args[@]}"
fi | sed -E 's/DEFINER=`[^`]+`@`[^`]+`//g' | gzip -9 > "$sql.tmp"
mv "$sql.tmp" "$sql"

echo "Backing up documents in $STORAGE_DIR ..."
if [[ -d "$STORAGE_DIR" ]]; then
  tar -czf "$files.tmp" -C "$STORAGE_DIR" .
else
  tar -czf "$files.tmp" -T /dev/null
fi
mv "$files.tmp" "$files"

# Quick integrity check: both archives must decompress.
gzip -t "$sql"
tar -tzf "$files" > /dev/null

ls -1t "$BACKUP_DIR"/clm-*.sql.gz 2>/dev/null | tail -n +"$((BACKUP_KEEP + 1))" | while read -r old; do
  rm -f "$old" "${old%.sql.gz}-files.tar.gz"
done

echo "Done: $sql ($(du -h "$sql" | cut -f1)), $files ($(du -h "$files" | cut -f1))"
