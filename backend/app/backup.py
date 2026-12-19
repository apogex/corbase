"""Safe native DuckDB backup, rotation, validation, and restore utilities."""

from __future__ import annotations

import argparse
import logging
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

import duckdb

from app.catalog.seed import seed_catalog
from app.config import get_settings
from app.db import (
    checkpoint_and_copy,
    open_ro_connection,
    open_writer_connection,
    replace_database_file,
    wipe_database_file,
)
from app.storage import (
    LOCAL_ONLY_CONFIG_FILES,
    MANAGED_CONFIG_FILES,
    get_active_config_dir,
    get_local_config_dir,
    get_storage_status,
)

logger = logging.getLogger(__name__)

DEFAULT_BACKUP_KEEP_COUNT = 14
_BACKUP_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,112}\.duckdb$")
_REQUIRED_TABLES = frozenset({"metric_catalog", "health_samples", "workouts", "schema_migrations"})


def get_backups_dir(backup_dir: Optional[Path] = None) -> Path:
    """Return the configured directory for DuckDB backups."""
    return Path(backup_dir) if backup_dir is not None else Path(get_settings().backups_dir)


def sanitize_backup_filename(filename: str) -> str:
    """Validate a backup filename strictly as a single non-hidden .duckdb file."""
    clean = (filename or "").strip()
    if (
        not clean
        or "/" in clean
        or "\\" in clean
        or ".." in clean
        or clean.startswith(".")
        or not _BACKUP_NAME_RE.match(clean)
    ):
        raise ValueError(f"Invalid backup filename: {filename!r}")
    return clean


def resolve_backup_path(filename: str, backup_dir: Optional[Path] = None) -> Path:
    """Resolve a backup filename safely inside backups_dir."""
    root = get_backups_dir(backup_dir).resolve()
    clean = sanitize_backup_filename(filename)
    candidate = (root / clean).resolve()
    if not candidate.is_relative_to(root):
        raise ValueError("Backup path must stay inside backups directory.")
    return candidate


def _backup_metadata(path: Path) -> dict[str, Any]:
    st = path.stat()
    created_at = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat()
    return {
        "filename": path.name,
        "size_bytes": int(st.st_size),
        "created_at": created_at,
    }


def list_backups(backup_dir: Optional[Path] = None) -> list[dict[str, Any]]:
    """List available .duckdb backup files ordered newest-first."""
    target_dir = get_backups_dir(backup_dir)
    if not target_dir.is_dir():
        return []
    entries: list[tuple[int, str, Path]] = []
    for entry in target_dir.iterdir():
        if entry.name.startswith(".") or entry.suffix.lower() != ".duckdb":
            continue
        try:
            if not entry.is_file():
                continue
            st = entry.stat()
        except OSError:
            continue
        entries.append((int(st.st_mtime_ns), entry.name, entry))
    entries.sort(key=lambda item: (item[0], item[1]), reverse=True)
    return [_backup_metadata(item[2]) for item in entries]


def _rotate_backups(
    backup_dir: Path,
    keep_count: int,
    *,
    preserve: Optional[Path] = None,
) -> list[str]:
    if keep_count < 1:
        return []
    entries: list[tuple[int, str, Path]] = []
    for entry in backup_dir.iterdir():
        if entry.name.startswith(".") or entry.suffix.lower() != ".duckdb":
            continue
        try:
            if not entry.is_file():
                continue
            st = entry.stat()
        except OSError:
            continue
        entries.append((int(st.st_mtime_ns), entry.name, entry))
    entries.sort(key=lambda item: (item[0], item[1]), reverse=True)

    preserve_resolved = preserve.resolve() if preserve is not None else None
    pruned: list[str] = []
    kept = 0
    for _, name, path in entries:
        is_preserved = preserve_resolved is not None and path.resolve() == preserve_resolved
        if is_preserved or kept < keep_count:
            kept += 1
            continue
        try:
            path.unlink(missing_ok=True)
            pruned.append(name)
        except OSError as exc:
            logger.warning("Failed to prune old backup %s: %s", name, exc)
    return pruned


def _next_backup_path(backup_dir: Path, tag: str = "") -> Path:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    clean_tag = re.sub(r"[^A-Za-z0-9_-]+", "_", tag.strip()).strip("_")
    base = f"health_{stamp}_{clean_tag}" if clean_tag else f"health_{stamp}"
    candidate = backup_dir / f"{base}.duckdb"
    if not candidate.exists():
        return candidate
    for idx in range(1, 1000):
        numbered = backup_dir / f"{base}_{idx:03d}.duckdb"
        if not numbered.exists():
            return numbered
    raise RuntimeError("Unable to allocate unique backup filename.")


def create_backup(
    *,
    backup_dir: Optional[Path] = None,
    keep_count: int = DEFAULT_BACKUP_KEEP_COUNT,
    tag: str = "",
) -> dict[str, Any]:
    """Checkpoint DuckDB and atomically copy health.duckdb into backups_dir with rotation."""
    target_dir = get_backups_dir(backup_dir)
    target_dir.mkdir(parents=True, exist_ok=True)
    dest = _next_backup_path(target_dir, tag=tag)
    checkpoint_and_copy(dest)
    pruned = _rotate_backups(target_dir, keep_count, preserve=dest)
    meta = _backup_metadata(dest)
    logger.info("Created DuckDB backup %s (%d bytes)", dest.name, meta["size_bytes"])
    return {
        **meta,
        "path": str(dest),
        "pruned": pruned,
    }


def validate_duckdb_backup(source_path: Path) -> dict[str, int]:
    """Verify that source_path is a readable DuckDB database containing Corbase tables."""
    if not source_path.is_file():
        raise FileNotFoundError(f"Backup file not found: {source_path}")
    if source_path.stat().st_size == 0:
        raise ValueError("Backup file is empty.")

    active_db = Path(get_settings().duckdb_path)
    try:
        if active_db.exists() and source_path.resolve() == active_db.resolve():
            raise ValueError("Cannot restore from the active live database file itself.")
    except OSError:
        pass

    conn: Optional[duckdb.DuckDBPyConnection] = None
    try:
        conn = duckdb.connect(
            str(source_path),
            read_only=True,
            config={"enable_external_access": "false"},
        )
        tables = {
            row[0]
            for row in conn.execute(
                "SELECT table_name FROM information_schema.tables WHERE table_schema = 'main'"
            ).fetchall()
        }
        missing = sorted(_REQUIRED_TABLES - tables)
        if missing:
            raise ValueError(f"Backup is missing required tables: {', '.join(missing)}")
        sample_rows = int(conn.execute("SELECT COUNT(*) FROM health_samples").fetchone()[0])
        workout_rows = int(conn.execute("SELECT COUNT(*) FROM workouts").fetchone()[0])
        return {
            "sample_rows": sample_rows,
            "workout_rows": workout_rows,
        }
    except duckdb.Error as exc:
        raise ValueError(f"Invalid DuckDB backup file: {exc}") from exc
    finally:
        if conn is not None:
            conn.close()


def restore_backup_from_file(
    source_path: Path,
    *,
    backup_dir: Optional[Path] = None,
    create_safety_backup: bool = True,
    keep_count: int = DEFAULT_BACKUP_KEEP_COUNT,
) -> dict[str, Any]:
    """Validate source_path, optionally save a pre-restore safety backup, and replace health.duckdb."""
    validate_duckdb_backup(source_path)

    safety_filename: Optional[str] = None
    active_db = Path(get_settings().duckdb_path)
    if create_safety_backup and active_db.is_file():
        safety = create_backup(
            backup_dir=backup_dir,
            keep_count=max(keep_count, 2),
            tag="pre_restore",
        )
        safety_filename = safety["filename"]

    replace_database_file(source_path)
    with open_writer_connection() as wconn:
        seed_catalog(wconn)
        wconn.commit()

    with open_ro_connection(dict_rows=True) as rconn:
        counts = rconn.execute(
            """
            SELECT
                (SELECT COUNT(*) FROM health_samples) AS sample_rows,
                (SELECT COUNT(*) FROM workouts) AS workout_rows
            """
        ).fetchone()

    logger.info("Restored DuckDB database from %s", source_path.name)
    return {
        "restored": True,
        "filename": source_path.name,
        "safety_backup": safety_filename,
        "sample_rows": int(counts["sample_rows"]),
        "workout_rows": int(counts["workout_rows"]),
    }


def restore_backup_by_filename(
    filename: str,
    *,
    backup_dir: Optional[Path] = None,
    create_safety_backup: bool = True,
) -> dict[str, Any]:
    """Restore health.duckdb from a named backup strictly inside backups_dir."""
    source_path = resolve_backup_path(filename, backup_dir=backup_dir)
    if not source_path.is_file():
        raise FileNotFoundError(f"Backup not found: {filename}")
    return restore_backup_from_file(
        source_path,
        backup_dir=backup_dir,
        create_safety_backup=create_safety_backup,
    )


def delete_backup(filename: str, backup_dir: Optional[Path] = None) -> bool:
    """Delete a named backup file inside backups_dir."""
    target = resolve_backup_path(filename, backup_dir=backup_dir)
    if not target.is_file():
        raise FileNotFoundError(f"Backup not found: {filename}")
    target.unlink()
    return True


def reset_all_data(*, include_synced_configs: bool = False) -> dict[str, Any]:
    """Delete local Corbase database, backups, inbox files, and configs; optionally delete synced managed files."""
    cfg = get_settings()
    storage_status = get_storage_status()
    local_config_dir = get_local_config_dir()
    active_config_dir = get_active_config_dir()

    try:
        same_dir = active_config_dir.resolve() == local_config_dir.resolve()
    except OSError:
        same_dir = active_config_dir == local_config_dir

    is_external_sync = storage_status["mode"] != "local" and not same_dir

    deleted_synced_files: list[str] = []
    if include_synced_configs and is_external_sync:
        for name in MANAGED_CONFIG_FILES:
            target = active_config_dir / name
            try:
                if target.is_file():
                    target.unlink()
                    deleted_synced_files.append(name)
            except OSError as exc:
                logger.warning("Failed to remove synced file %s: %s", target, exc)

    deleted_local_files: list[str] = []
    local_names = (*MANAGED_CONFIG_FILES, *LOCAL_ONLY_CONFIG_FILES, "dashboard.json", "desktop.json")
    for name in local_names:
        target = local_config_dir / name
        try:
            if target.is_file():
                target.unlink()
                deleted_local_files.append(name)
        except OSError as exc:
            logger.warning("Failed to remove local config file %s: %s", target, exc)

    if local_config_dir.is_dir():
        for entry in local_config_dir.iterdir():
            if entry.is_file() and entry.name.startswith(".") and entry.name.endswith(".tmp"):
                try:
                    entry.unlink()
                except OSError:
                    pass

    deleted_backups = 0
    backups_dir = get_backups_dir()
    if backups_dir.is_dir():
        for entry in backups_dir.iterdir():
            if entry.is_file() and entry.suffix.lower() == ".duckdb":
                try:
                    entry.unlink()
                    deleted_backups += 1
                except OSError as exc:
                    logger.warning("Failed to remove backup %s: %s", entry, exc)

    # Clear local inbox only when it lives inside the database's data directory.
    try:
        data_root = Path(cfg.duckdb_path).resolve().parent
        inbox_dir = Path(cfg.inbox_dir).resolve()
        if inbox_dir.is_dir() and inbox_dir.is_relative_to(data_root) and inbox_dir != data_root:
            for entry in inbox_dir.iterdir():
                if entry.is_file():
                    try:
                        entry.unlink()
                    except OSError:
                        pass
    except OSError:
        pass

    wipe_database_file()
    with open_writer_connection() as wconn:
        seed_catalog(wconn)
        wconn.commit()

    logger.info(
        "Reset Corbase data (local_files=%d, backups=%d, synced_files=%d, preserved_sync=%s)",
        len(deleted_local_files),
        deleted_backups,
        len(deleted_synced_files),
        bool(is_external_sync and not include_synced_configs),
    )
    return {
        "reset": True,
        "deleted_local_files": deleted_local_files,
        "deleted_backups": deleted_backups,
        "deleted_synced_files": deleted_synced_files,
        "synced_configs_preserved": bool(is_external_sync and not include_synced_configs),
    }


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )
    parser = argparse.ArgumentParser(description="Native DuckDB backup and restore utility")
    sub = parser.add_subparsers(dest="command", required=True)

    p_create = sub.add_parser("create", help="Create a checkpointed health.duckdb backup")
    p_create.add_argument("--keep", type=int, default=DEFAULT_BACKUP_KEEP_COUNT)

    sub.add_parser("list", help="List available DuckDB backups")

    p_restore = sub.add_parser("restore", help="Restore health.duckdb from a backup file")
    p_restore.add_argument("backup_path", help="Path to a .duckdb backup file")
    p_restore.add_argument("--no-safety-backup", action="store_true")

    args = parser.parse_args()
    if args.command == "create":
        res = create_backup(keep_count=args.keep)
        print(f"Backup written to {res['path']} ({res['size_bytes']} bytes)")
    elif args.command == "list":
        for item in list_backups():
            print(f"{item['filename']}\t{item['size_bytes']}\t{item['created_at']}")
    elif args.command == "restore":
        res = restore_backup_from_file(
            Path(args.backup_path).expanduser(),
            create_safety_backup=not args.no_safety_backup,
        )
        print(
            f"Restored from {res['filename']} "
            f"(samples={res['sample_rows']}, workouts={res['workout_rows']}, "
            f"safety_backup={res['safety_backup']})"
        )


if __name__ == "__main__":
    main()
