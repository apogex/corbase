#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
cd "$ROOT_DIR"

if [ -f .env ]; then
  set -a
  source .env
  set +a
fi

mkdir -p backups
STAMP="$(date +%Y%m%d_%H%M%S)"
OUT_FILE="backups/${POSTGRES_DB:-apple_health}_${STAMP}.dump"

docker compose exec -T db pg_dump \
  -U "${POSTGRES_USER:-health_admin}" \
  -d "${POSTGRES_DB:-apple_health}" \
  -Fc > "$OUT_FILE"

echo "Backup written to $OUT_FILE"

# 14-day retention
find backups -name "*.dump" -type f -mtime +14 -delete
