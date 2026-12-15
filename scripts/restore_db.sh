#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
cd "$ROOT_DIR"

DUMP_FILE="${1:-}"
if [ -z "$DUMP_FILE" ]; then
  echo "Usage: ./scripts/restore_db.sh <path/to/backup.dump>" >&2
  exit 1
fi
if [ ! -f "$DUMP_FILE" ]; then
  echo "Dump file not found: $DUMP_FILE" >&2
  exit 1
fi

if [ -f .env ]; then
  set -a
  source .env
  set +a
fi

docker compose exec -T db pg_restore \
  -U "${POSTGRES_USER:-health_admin}" \
  -d "${POSTGRES_DB:-apple_health}" \
  --clean \
  --if-exists \
  --no-owner < "$DUMP_FILE"

echo "Restore complete from $DUMP_FILE. Run 'make recompute' if analytics need refreshing."
