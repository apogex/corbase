.PHONY: help install frontend sidecar run dev test tauri-dev tauri-build tauri-test backup backups restore import-xml recompute

PY      ?= .venv/bin/python
PORT    ?= 8080
BACKEND := PYTHONPATH=backend
TAURI   := PATH="$(CURDIR)/frontend/node_modules/.bin:$(HOME)/.cargo/bin:$(PATH)" ./frontend/node_modules/.bin/tauri

help:
	@echo "make install         Create .venv and install backend + frontend dependencies"
	@echo "make frontend        Build frontend/dist"
	@echo "make sidecar         Build standalone PyInstaller (--onedir) backend binary"
	@echo "make run [PORT=8080] Run standalone server (serves UI + API on 127.0.0.1)"
	@echo "make dev             Run backend with auto-reload on :8000 (use 'npm run dev' in frontend/)"
	@echo "make test            Run backend pytest suite"
	@echo "make tauri-dev       Launch Tauri desktop app in development mode"
	@echo "make tauri-build     Rebuild sidecar and build native Tauri desktop bundle"
	@echo "make tauri-test      Run Rust unit tests in src-tauri/"
	@echo "make backup          Checkpointed DuckDB backup into <data dir>/backups (14 kept)"
	@echo "make backups         List DuckDB backups"
	@echo "make restore FILE=.. Restore health.duckdb from a .duckdb backup (stop the server first)"
	@echo "make import-xml XML_PATH=..  Import an Apple Health export.xml"
	@echo "make recompute       Recompute daily_analytics & workout_analytics"

install:
	test -x $(PY) || python3.12 -m venv .venv
	$(PY) -m pip install -r backend/requirements-dev.txt
	cd frontend && npm ci

frontend:
	cd frontend && npm run build

sidecar:
	./scripts/build_sidecar.sh --clean

run:
	$(BACKEND) $(PY) -m app.server --host 127.0.0.1 --port $(PORT)

dev:
	$(BACKEND) $(PY) -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload --reload-dir backend/app

test:
	$(BACKEND) $(PY) -m pytest -v tests

tauri-dev:
	$(TAURI) dev

tauri-build: sidecar
	$(TAURI) build

tauri-test:
	cd src-tauri && PATH="$(HOME)/.cargo/bin:$(PATH)" cargo test

backup:
	$(BACKEND) $(PY) -m app.backup create

backups:
	$(BACKEND) $(PY) -m app.backup list

restore:
	@test -n "$(FILE)" || (echo "Usage: make restore FILE=<path/to/backup.duckdb>" && exit 1)
	$(BACKEND) $(PY) -m app.backup restore "$(FILE)"

import-xml:
	$(BACKEND) $(PY) -m app.ingest.xml_import $(XML_PATH)

recompute:
	$(BACKEND) $(PY) -m app.analytics.pipeline
