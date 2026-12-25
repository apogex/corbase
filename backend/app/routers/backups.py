"""Native DuckDB backup, download, and restore API endpoints."""

from __future__ import annotations

import asyncio
import logging
import os
import shutil
import tempfile
from pathlib import Path
from typing import Any, Optional

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.backup import (
    DEFAULT_BACKUP_KEEP_COUNT,
    create_backup,
    delete_backup,
    get_backups_dir,
    list_backups,
    reset_all_data,
    resolve_backup_path,
    restore_backup_by_filename,
    restore_backup_from_file,
)
from app.config import get_settings

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/backups", tags=["backups"])

_CHUNK_BYTES = 1024 * 1024
_MAX_BACKUP_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024  # 2 GiB


class CreateBackupRequest(BaseModel):
    keep_count: int = Field(default=DEFAULT_BACKUP_KEEP_COUNT, ge=1, le=200)
    password: Optional[str] = None


class RestoreBackupRequest(BaseModel):
    filename: str
    create_safety_backup: bool = True
    password: Optional[str] = None


class ResetAllDataRequest(BaseModel):
    include_synced_configs: bool = False
    include_backups: bool = False


@router.get("")
def get_backups_list() -> dict[str, Any]:
    """List available DuckDB backups and current database file info."""
    cfg = get_settings()
    db_path = Path(cfg.duckdb_path)
    backups_dir = get_backups_dir()
    db_size = int(db_path.stat().st_size) if db_path.is_file() else 0
    return {
        "backups_dir": str(backups_dir),
        "db_path": str(db_path),
        "db_size_bytes": db_size,
        "backups": list_backups(),
    }


@router.post("")
def create_db_backup(req: CreateBackupRequest | None = None) -> dict[str, Any]:
    """Create a full AES-256-GCM encrypted Corbase snapshot (.corbase: DuckDB + all configs)."""
    keep_count = req.keep_count if req is not None else DEFAULT_BACKUP_KEEP_COUNT
    password = req.password if req is not None else None
    try:
        created = create_backup(keep_count=keep_count, password=password)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        logger.exception("Failed to create backup")
        raise HTTPException(
            status_code=500,
            detail="Failed to create backup. Check server logs for details.",
        ) from exc
    return {
        "backup": created,
        "backups": list_backups(),
    }


@router.post("/restore")
def restore_db_backup(req: RestoreBackupRequest) -> dict[str, Any]:
    """Restore Corbase database and configs from a named backup in backups_dir."""
    try:
        return restore_backup_by_filename(
            req.filename,
            create_safety_backup=req.create_safety_backup,
            password=req.password,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        logger.exception("Failed to restore backup")
        raise HTTPException(
            status_code=500,
            detail="Failed to restore backup. Check server logs for details.",
        ) from exc


@router.post("/upload-restore")
async def upload_and_restore_db_backup(
    file: UploadFile = File(...),
    create_safety_backup: bool = True,
    password: Optional[str] = Form(default=None),
) -> dict[str, Any]:
    """Upload a .corbase, .zip, or legacy .duckdb backup file, validate it, and restore safely."""
    raw_name = Path(file.filename or "").name
    suffix = Path(raw_name).suffix.lower()
    if suffix not in (".corbase", ".zip", ".duckdb"):
        await file.close()
        raise HTTPException(
            status_code=400,
            detail="Please upload a valid .corbase, .zip, or .duckdb backup file.",
        )

    tmp_dir = Path(tempfile.mkdtemp(prefix="corbase_restore_"))
    tmp_path = tmp_dir / f"candidate{suffix}"
    try:
        total_bytes = 0
        with tmp_path.open("wb") as dst:
            while True:
                chunk = await file.read(_CHUNK_BYTES)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > _MAX_BACKUP_UPLOAD_BYTES:
                    raise HTTPException(
                        status_code=413,
                        detail="Uploaded backup file exceeds 2 GiB limit.",
                    )
                dst.write(chunk)
        await file.close()

        if total_bytes == 0:
            raise HTTPException(status_code=400, detail="Uploaded backup file is empty.")

        return await asyncio.to_thread(
            restore_backup_from_file,
            tmp_path,
            create_safety_backup=create_safety_backup,
            password=password,
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        logger.exception("Failed to restore uploaded backup")
        raise HTTPException(
            status_code=500,
            detail="Failed to restore uploaded backup. Check server logs for details.",
        ) from exc
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


@router.get("/{filename}/download")
def download_db_backup(filename: str) -> FileResponse:
    """Download a named .duckdb backup file."""
    try:
        path = resolve_backup_path(filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"Backup not found: {filename}")
    return FileResponse(
        path,
        media_type="application/octet-stream",
        filename=path.name,
    )


@router.delete("/{filename}")
def remove_db_backup(filename: str) -> dict[str, Any]:
    """Delete a named backup file from backups_dir."""
    try:
        delete_backup(filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"deleted": True, "filename": os.path.basename(filename)}


@router.post("/reset")
def reset_corbase_data(req: ResetAllDataRequest | None = None) -> dict[str, Any]:
    """Wipe local database and configs; optionally remove backups and synced managed files."""
    include_synced = bool(req.include_synced_configs) if req is not None else False
    include_backups = bool(req.include_backups) if req is not None else False
    try:
        return reset_all_data(
            include_synced_configs=include_synced,
            include_backups=include_backups,
        )
    except OSError as exc:
        logger.exception("Failed to reset Corbase data")
        raise HTTPException(
            status_code=500,
            detail="Failed to reset Corbase data. Check server logs for details.",
        ) from exc
