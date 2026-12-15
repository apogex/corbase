#!/usr/bin/env bash
set -euo pipefail

DUMP_FILE="${1:-}"
if [ -z "$DUMP_FILE" ]; then
  echo "Usage: ./scripts/restore_db.sh <path/to/backup.dump>" >&2
  exit 1
fi
if [ ! -f "$DUMP_FILE" ]; then
  echo "Dump file not found: $DUMP_FILE" >&2
  exit 1
fi

DUMP_ABS="$(cd "$(dirname "$DUMP_FILE")" && pwd)/$(basename "$DUMP_FILE")"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
cd "$ROOT_DIR"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

DB_NAME="${POSTGRES_DB:-apple_health}"
DB_USER="${POSTGRES_USER:-health_admin}"

if ! [[ "$DB_NAME" =~ ^[A-Za-z0-9_]+$ ]] || ! [[ "$DB_USER" =~ ^[A-Za-z0-9_]+$ ]]; then
  echo "Invalid POSTGRES_DB or POSTGRES_USER identifier." >&2
  exit 1
fi

BACKEND_WAS_RUNNING=0
if [ -n "$(docker compose ps -q --status running backend 2>/dev/null || true)" ]; then
  BACKEND_WAS_RUNNING=1
  echo "Stopping backend before database restore..."
  docker compose stop backend >/dev/null
fi

cleanup() {
  if [ "$BACKEND_WAS_RUNNING" -eq 1 ]; then
    echo "Restarting backend..."
    docker compose start backend >/dev/null || true
  fi
}
trap cleanup EXIT

echo "Recreating database '$DB_NAME' and enabling TimescaleDB pre-restore mode..."
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d postgres <<-EOSQL
SELECT pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE datname = '${DB_NAME}' AND pid <> pg_backend_pid();
DROP DATABASE IF EXISTS "${DB_NAME}";
CREATE DATABASE "${DB_NAME}" OWNER "${DB_USER}";
EOSQL

docker compose exec -T db psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" <<-EOSQL
CREATE EXTENSION IF NOT EXISTS timescaledb;
SELECT timescaledb_pre_restore();
EOSQL

RESTORE_RC=0
docker compose exec -T db pg_restore \
  -U "$DB_USER" \
  -d "$DB_NAME" \
  --no-owner \
  --no-privileges \
  -Fc < "$DUMP_ABS" || RESTORE_RC=$?

echo "Running TimescaleDB post-restore and re-applying role grants..."
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" <<-EOSQL
SELECT timescaledb_post_restore();
GRANT CONNECT ON DATABASE "${DB_NAME}" TO health_writer, health_ro;
GRANT USAGE, CREATE ON SCHEMA public TO health_writer;
GRANT USAGE ON SCHEMA public TO health_ro;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO health_writer;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO health_writer;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO health_ro;
ALTER DEFAULT PRIVILEGES FOR ROLE "${DB_USER}" IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO health_writer;
ALTER DEFAULT PRIVILEGES FOR ROLE "${DB_USER}" IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO health_writer;
ALTER DEFAULT PRIVILEGES FOR ROLE "${DB_USER}" IN SCHEMA public
  GRANT SELECT ON TABLES TO health_ro;
EOSQL

if [ "$RESTORE_RC" -ne 0 ]; then
  echo "Warning: pg_restore exited with code $RESTORE_RC (post-restore completed)." >&2
  exit "$RESTORE_RC"
fi

echo "Restore complete from $DUMP_ABS. Run 'make recompute' if analytics need refreshing."
