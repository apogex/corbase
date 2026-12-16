#!/usr/bin/env python3
"""One-time migration of a repo/Docker Health Monitor install into OS-native standalone paths.

Moves:
  * local-only configs from <repo>/config (ai.json, sync.json, storage.json, athlete.example.yaml)
    plus any locally stored managed configs (athlete.yaml, journal*.json, training_plan.json);
  * the database: either an existing .duckdb file (--from-duckdb) or the live TimescaleDB/PostgreSQL
    container (--from-postgres, read-only ATTACH via scripts/migrate_pg_to_duckdb.py).

Target is resolved exactly like the app does (macOS: ~/Library/Application Support/Health Monitor,
Linux: $XDG_DATA_HOME/health-monitor + $XDG_CONFIG_HOME/health-monitor, or HEALTH_MONITOR_DATA_DIR).
Nothing in the source is modified or deleted. Existing target files are never overwritten silently:
use --overwrite, in which case the previous target DB is first saved into backups/.
"""

from __future__ import annotations

import argparse
import os
import shutil
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

import duckdb

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "backend"))
sys.path.insert(0, str(REPO_ROOT / "scripts"))

from app.config import resolve_os_paths  # noqa: E402

CONFIG_FILES: tuple[str, ...] = (
    "ai.json",
    "sync.json",
    "storage.json",
    "athlete.example.yaml",
    "athlete.yaml",
    "journal.json",
    "journal_tags.json",
    "training_plan.json",
)
SECRET_MODE = 0o600
REQUIRED_TABLES = ("metric_catalog", "health_samples", "workouts", "schema_migrations")


def _atomic_copy(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=f".{dst.name}_", suffix=".tmp", dir=str(dst.parent))
    try:
        with src.open("rb") as fin, os.fdopen(fd, "wb") as fout:
            shutil.copyfileobj(fin, fout, length=1024 * 1024)
            fout.flush()
            os.fsync(fout.fileno())
        os.chmod(tmp, SECRET_MODE)
        os.replace(tmp, dst)
    except Exception:
        Path(tmp).unlink(missing_ok=True)
        raise


def migrate_configs(src_dir: Path, dst_dir: Path, *, overwrite: bool, dry_run: bool) -> None:
    print(f"\n[configs] {src_dir} -> {dst_dir}")
    found = False
    for name in CONFIG_FILES:
        src = src_dir / name
        if not src.is_file():
            continue
        found = True
        dst = dst_dir / name
        if dst.exists() and not overwrite:
            print(f"  skip   {name} (already exists in target; use --overwrite)")
            continue
        action = "would copy" if dry_run else "copy"
        print(f"  {action:<6} {name}")
        if not dry_run:
            _atomic_copy(src, dst)
    if not found:
        print("  (no config files found in source)")
    if not dry_run:
        dst_dir.mkdir(parents=True, exist_ok=True)


def _db_counts(db_path: Path) -> dict[str, int]:
    conn = duckdb.connect(str(db_path), read_only=True, config={"enable_external_access": "false"})
    try:
        tables = {
            r[0]
            for r in conn.execute(
                "SELECT table_name FROM information_schema.tables WHERE table_schema = 'main'"
            ).fetchall()
        }
        missing = [t for t in REQUIRED_TABLES if t not in tables]
        if missing:
            raise ValueError(f"{db_path} is not a Health Monitor DuckDB (missing: {', '.join(missing)})")
        return {
            t: int(conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0])
            for t in ("health_samples", "workouts", "sleep_segments", "daily_analytics", "chat_sessions")
        }
    finally:
        conn.close()


def _backup_existing_db(db_path: Path, backups_dir: Path) -> Optional[Path]:
    if not db_path.exists():
        return None
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    dst = backups_dir / f"health_{stamp}_pre_native_migration.duckdb"
    _atomic_copy(db_path, dst)
    return dst


def migrate_database(
    *,
    target_db: Path,
    backups_dir: Path,
    from_duckdb: Optional[Path],
    from_postgres: bool,
    pg_url: Optional[str],
    overwrite: bool,
    dry_run: bool,
) -> None:
    source_label = str(from_duckdb) if from_duckdb else ("PostgreSQL/TimescaleDB (read-only)" if from_postgres else None)
    print(f"\n[database] {source_label or '(skipped)'} -> {target_db}")
    if source_label is None:
        return

    if target_db.exists() and not overwrite:
        raise FileExistsError(f"Target DB already exists: {target_db}. Re-run with --overwrite to replace it.")
    if from_duckdb is not None:
        if not from_duckdb.is_file():
            raise FileNotFoundError(f"Source DuckDB not found: {from_duckdb}")
        if target_db.exists() and from_duckdb.resolve() == target_db.resolve():
            raise ValueError("Source and target DuckDB are the same file.")
        print(f"  source counts: {_db_counts(from_duckdb)}")

    if dry_run:
        print("  (dry run: database not written)")
        return

    saved = _backup_existing_db(target_db, backups_dir) if overwrite else None
    if saved:
        print(f"  previous target DB saved to {saved}")

    # Build into a temp file next to the target, validate, then atomically swap in.
    target_db.parent.mkdir(parents=True, exist_ok=True)
    staging = target_db.with_name(f".{target_db.name}.migrating")
    for p in (staging, Path(f"{staging}.wal")):
        p.unlink(missing_ok=True)
    try:
        if from_duckdb is not None:
            _atomic_copy(from_duckdb, staging)
        else:
            from migrate_pg_to_duckdb import migrate as migrate_pg

            migrate_pg(pg_url, staging, overwrite=True)
            os.chmod(staging, SECRET_MODE)

        counts = _db_counts(staging)
        for p in (target_db, Path(f"{target_db}.wal")):
            p.unlink(missing_ok=True)
        os.replace(staging, target_db)
        print(f"  target counts: {counts}")
    finally:
        for p in (staging, Path(f"{staging}.wal")):
            p.unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Migrate Health Monitor data into OS-native standalone paths")
    src = parser.add_mutually_exclusive_group()
    src.add_argument("--from-duckdb", type=Path, default=None, help="Copy an existing .duckdb file")
    src.add_argument("--from-postgres", action="store_true", help="Read-only export from TimescaleDB/PostgreSQL")
    parser.add_argument("--pg-url", default=None, help="libpq URL (default: built from repo .env)")
    parser.add_argument("--source-config-dir", type=Path, default=REPO_ROOT / "config")
    parser.add_argument("--skip-configs", action="store_true")
    parser.add_argument("--overwrite", action="store_true", help="Replace existing target files (DB is backed up first)")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    paths = resolve_os_paths()
    print(f"Target data dir:   {paths.data_dir}")
    print(f"Target config dir: {paths.config_dir}")
    print(f"Target database:   {paths.duckdb_path}")

    try:
        if not args.skip_configs:
            migrate_configs(args.source_config_dir, paths.config_dir, overwrite=args.overwrite, dry_run=args.dry_run)
        migrate_database(
            target_db=paths.duckdb_path,
            backups_dir=paths.backups_dir,
            from_duckdb=args.from_duckdb.expanduser() if args.from_duckdb else None,
            from_postgres=args.from_postgres,
            pg_url=args.pg_url,
            overwrite=args.overwrite,
            dry_run=args.dry_run,
        )
    except Exception as exc:
        print(f"\nERROR: {exc}", file=sys.stderr)
        sys.exit(1)

    print("\nDone." if not args.dry_run else "\nDry run complete (nothing written).")


if __name__ == "__main__":
    main()
