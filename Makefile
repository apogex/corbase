.PHONY: up down logs migrate import-xml recompute backup restore test

up:
	docker compose up -d --build

down:
	docker compose down

logs:
	docker compose logs -f --tail=100

migrate:
	docker compose exec -T backend python -m app.db

import-xml:
	docker compose exec -T backend python -m app.ingest.xml_import "$(or $(XML_PATH),/data/inbox/export.xml)"

recompute:
	docker compose exec -T backend python -m app.analytics.pipeline

backup:
	./scripts/backup_db.sh

restore:
	./scripts/restore_db.sh "$(DUMP)"

test:
	docker compose exec -T backend pytest -v -o cache_dir=/tmp/pytest_cache /app/tests
