# Contributing to Corbase

Thanks for your interest in contributing to **Corbase**! Bug reports, documentation fixes, translations, and pull requests are all welcome.

## Stack & Local Development

Corbase is a local-first desktop app built with:

- **Backend:** Python 3.12 + FastAPI + embedded DuckDB (`backend/`)
- **Frontend:** React + TypeScript + Vite + Tailwind CSS v4 + ECharts (`frontend/`)
- **Desktop shell:** Tauri v2 (`src-tauri/`)

To set up your environment and run checks:

```bash
make install          # Create .venv and install Python + npm dependencies
make frontend         # Build React UI into frontend/dist
make test             # Run backend pytest suite
make tauri-dev        # Run the desktop app in dev mode
```

Before opening a pull request, please make sure the relevant CI checks pass:

```bash
PYTHONPATH=backend .venv/bin/pytest -v tests
cd frontend && npm test && npm run build
cd src-tauri && cargo test
```

For UI changes, follow the tokens and components documented in [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md).

## Contributor License Agreement (Why We Ask for a CLA)

The desktop version of Corbase will always remain free and open source under **GNU AGPLv3**, with no subscriptions and no hidden telemetry.

However, the distribution terms of the **Apple App Store** and **Microsoft Store** are legally incompatible with pure GPLv3/AGPLv3 (a well-known precedent is the temporary removal of VLC from the App Store). Signing our [Contributor License Agreement](CLA.md) lets you keep your copyright while granting the maintainer (`apogex`) permission to distribute official signed store builds and future optional commercial editions (such as Corbase Coach) alongside the AGPLv3 source release.

Signing takes a few seconds and requires no external forms or accounts — on your first pull request, simply leave this comment:

```text
I have read the CLA Document and I hereby sign the CLA
```

## Third-Party Dependencies

Because official store builds require permissive compatibility, please **do not introduce dependencies licensed under GPL or AGPL** (including LGPL only when statically linked or incompatible with store distribution). Stick to permissive licenses such as `MIT`, `Apache-2.0`, `BSD`, `ISC`, or `MPL-2.0`.

## Privacy & Git Hygiene

- Never commit personal Apple Health exports (`export.zip` / `export.xml`), local databases (`*.duckdb`), `.env` files, API keys, or anything inside `docs/local/`.
- Keep pull requests focused and follow the existing branch/commit style (`feature/<name>` for large features, `release/<x.y.z>` for release batches).
