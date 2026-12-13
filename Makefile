.PHONY: up down logs migrate import-xml recompute backup test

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

test:
	docker compose exec -T backend pytest -v /app/tests
