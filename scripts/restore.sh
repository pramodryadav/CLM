#!/usr/bin/env bash
# Restores a backup made by scripts/backup.sh.
#
#   scripts/restore.sh backups/clm-20270101-021500.sql.gz
#   TARGET_DB=clm_restore_test scripts/restore.sh backups/clm-....sql.gz     # test restore into a scratch database
#
# The target database is DROPPED and recreated, so you must type its name to confirm
# (or set CONFIRM=<name> for scripted test restores). Documents are restored only when the
# matching -files.tar.gz exists and the target is the live database; they replace STORAGE_DIR.
# Stop the API before restoring the live database.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
sql="${1:?Usage: scripts/restore.sh <backup.sql.gz>}"
[[ -f "$sql" ]] || { echo "No such file: $sql" >&2; exit 1; }
files="${sql%.sql.gz}-files.tar.gz"

ENV_FILE="${ENV_FILE:-$ROOT/backend/.env}"
if [[ -f "$ENV_FILE" ]]; then
  while IFS='=' read -r key value; do
    case "$key" in DB_HOST|DB_PORT|DB_USER|DB_PASSWORD|DB_NAME|STORAGE_DIR) [[ -z "${!key:-}" ]] && export "$key=$value" ;; esac
  done < <(grep -E '^(DB_HOST|DB_PORT|DB_USER|DB_PASSWORD|DB_NAME|STORAGE_DIR)=' "$ENV_FILE")
fi
DB_NAME="${DB_NAME:-clm}"
TARGET_DB="${TARGET_DB:-$DB_NAME}"
STORAGE_DIR="${STORAGE_DIR:-./storage}"
[[ "$STORAGE_DIR" = /* ]] || STORAGE_DIR="$ROOT/backend/${STORAGE_DIR#./}"
MYSQL_CONTAINER="${MYSQL_CONTAINER-clm-mvp-mysql}"
# Dropping and creating databases needs an administrative account.
ADMIN_USER="${MYSQL_ADMIN_USER:-root}"
ADMIN_PASSWORD="${MYSQL_ADMIN_PASSWORD:-${MYSQL_ROOT_PASSWORD:-rootpass}}"

[[ "$TARGET_DB" =~ ^[A-Za-z0-9_]+$ ]] || { echo "Invalid database name: $TARGET_DB" >&2; exit 1; }
gzip -t "$sql"

if [[ "${CONFIRM:-}" != "$TARGET_DB" ]]; then
  echo "This will DELETE everything in database '$TARGET_DB' and replace it with $sql."
  read -r -p "Type the database name to continue: " answer
  [[ "$answer" == "$TARGET_DB" ]] || { echo "Cancelled."; exit 1; }
fi

mysql_cmd() {
  if [[ -n "$MYSQL_CONTAINER" ]]; then
    docker exec -i -e MYSQL_PWD="$ADMIN_PASSWORD" "$MYSQL_CONTAINER" mysql -u"$ADMIN_USER" "$@"
  else
    MYSQL_PWD="$ADMIN_PASSWORD" mysql -h"${DB_HOST:-127.0.0.1}" -P"${DB_PORT:-3306}" -u"$ADMIN_USER" "$@"
  fi
}

echo "Recreating database $TARGET_DB ..."
mysql_cmd -e "DROP DATABASE IF EXISTS \`$TARGET_DB\`; CREATE DATABASE \`$TARGET_DB\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci; GRANT ALL PRIVILEGES ON \`$TARGET_DB\`.* TO '${DB_USER:-clm}'@'%';"
echo "Loading $sql ..."
gunzip -c "$sql" | mysql_cmd "$TARGET_DB"

if [[ "$TARGET_DB" == "$DB_NAME" && -f "$files" ]]; then
  echo "Restoring documents into $STORAGE_DIR ..."
  if [[ -d "$STORAGE_DIR" ]]; then mv "$STORAGE_DIR" "$STORAGE_DIR.before-restore-$(date -u +%Y%m%d-%H%M%S)"; fi
  mkdir -p "$STORAGE_DIR"
  tar -xzf "$files" -C "$STORAGE_DIR"
elif [[ "$TARGET_DB" != "$DB_NAME" ]]; then
  echo "Test restore: documents were not touched."
fi

echo "Restored. Tables in $TARGET_DB:"
mysql_cmd -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = '$TARGET_DB';"
