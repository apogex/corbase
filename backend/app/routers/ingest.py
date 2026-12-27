"""Ingest status, sync settings, manual CSV/ZIP/XML upload, and analytics recompute endpoints."""

from __future__ import annotations

import asyncio
import logging
import os
import shutil
import stat
import tempfile
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel

from app.analytics.scheduler import analytics_scheduler
from app.config import get_settings
from app.db import get_ro_pool
from app.ingest.corbase_zip import (
    get_corbase_zip_uncompressed_bytes,
    ingest_corbase_zip_path,
    is_corbase_ios_zip,
)
from app.ingest.healthsave import ingest_csv_bytes
from app.ingest.normalize import MAX_INGEST_LOG_ENTRIES
from app.ingest.sync_config import (
    get_active_inbox_dir,
    get_sync_root_label,
    is_icloud_available,
    list_icloud_folders,
    load_sync_settings,
    sanitize_replace_window_days,
    save_sync_settings,
)
from app.ingest.watcher import watcher
from app.ingest.xml_import import import_xml

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api", tags=["ingest"])

_CHUNK_BYTES = 1024 * 1024
_MAX_CSV_UPLOAD_BYTES = 100 * 1024 * 1024
_MAX_ZIP_CSV_UNCOMPRESSED_BYTES = 200 * 1024 * 1024
_MAX_ZIP_XML_UNCOMPRESSED_BYTES = 4 * 1024 * 1024 * 1024
_CORBASE_ASYNC_THRESHOLD_BYTES = 5 * 1024 * 1024

_xml_import_lock = asyncio.Lock()
_xml_import_state: dict[str, Any] = {
    "running": False,
    "started_at": None,
    "finished_at": None,
    "replace_window_days": None,
    "filename": None,
    "last_result": None,
    "last_error": None,
}
_background_tasks: set[asyncio.Task[Any]] = set()


def _to_utc_dt(raw: Any) -> Optional[datetime]:
    if raw is None:
        return None
    if isinstance(raw, datetime):
        return raw.replace(tzinfo=timezone.utc) if raw.tzinfo is None else raw.astimezone(timezone.utc)
    if isinstance(raw, str):
        s = raw.strip()
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        try:
            dt = datetime.fromisoformat(s)
        except ValueError:
            return None
        return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)
    return None


@router.get("/ingest/status")
def get_ingest_status() -> dict[str, Any]:
    cfg = get_settings()
    pool = get_ro_pool()
    with pool.connection() as conn:
        logs = conn.execute(
            """
            SELECT id, filename, source_kind, rows_read, rows_inserted,
                   workouts_upserted, status, error_message, duration_ms, ingested_at
            FROM ingest_log
            ORDER BY ingested_at DESC, id DESC
            LIMIT ?
            """,
            (MAX_INGEST_LOG_ENTRIES,),
        ).fetchall()
        latest_sample = conn.execute(
            "SELECT MAX(bucket)::date AS last_day FROM samples_daily"
        ).fetchone()
        latest_analytics = conn.execute(
            "SELECT MAX(day) AS last_day FROM daily_analytics"
        ).fetchone()
        corbase_log_row = conn.execute(
            """
            SELECT MAX(ingested_at) AS last_ts
            FROM ingest_log
            WHERE status = 'success'
              AND (
                source_kind = 'corbase_ios'
                OR LOWER(filename) LIKE 'corbase-%.zip'
                OR (source_kind = 'downloads' AND LOWER(filename) LIKE 'corbase-%')
              )
            """
        ).fetchone()
        hs_log_row = conn.execute(
            """
            SELECT MAX(ingested_at) AS last_ts
            FROM ingest_log
            WHERE status = 'success'
              AND (
                source_kind = 'healthsave'
                OR LOWER(filename) LIKE '%.csv'
                OR LOWER(filename) LIKE 'healthsave%.zip'
              )
            """
        ).fetchone()

    sync_settings = load_sync_settings()
    latest_cb_dt = _to_utc_dt(corbase_log_row["last_ts"]) if corbase_log_row else None
    hs_log_dt = _to_utc_dt(hs_log_row["last_ts"]) if hs_log_row else None
    cutoff_30d = datetime.now(timezone.utc) - timedelta(days=30)
    legacy_healthsave_active = bool(
        hs_log_dt is not None
        and hs_log_dt >= cutoff_30d
        and (latest_cb_dt is None or hs_log_dt > latest_cb_dt)
    )
    has_corbase_sync_import = bool(latest_cb_dt is not None)
    has_any_import = bool(logs) or has_corbase_sync_import

    subfolder = sync_settings["icloud_subfolder"]
    custom_sync_path = str(sync_settings.get("custom_sync_path") or "")
    active_inbox = get_active_inbox_dir()
    root_label = get_sync_root_label()

    return {
        "watcher_last_scan_at": watcher.last_scan_at.isoformat() if watcher.last_scan_at else None,
        "watcher_ingesting": watcher.ingesting,
        "icloud_stubs": watcher.icloud_stubs,
        "ignored_files": list(watcher.ignored_files),
        "icloud_subfolder": subfolder,
        "sync_root_label": root_label,
        "inbox_mounted": active_inbox.exists(),
        "inbox_display_path": f"{root_label}/{subfolder}",
        "available_folders": list_icloud_folders(),
        "watch_icloud": bool(sync_settings["watch_icloud"]),
        "icloud_available": is_icloud_available(),
        "corbase_icloud_mounted": Path(cfg.corbase_icloud_dir).exists(),
        "watch_custom_folder": bool(sync_settings["watch_custom_folder"]),
        "custom_sync_path": custom_sync_path,
        "custom_sync_mounted": bool(custom_sync_path) and Path(custom_sync_path).is_dir(),
        "watch_downloads": sync_settings["watch_downloads"],
        "downloads_prefix": sync_settings["downloads_prefix"],
        "downloads_mounted": Path(cfg.downloads_dir).exists(),
        "corbase_ios_last_sync_at": latest_cb_dt.isoformat() if latest_cb_dt is not None else None,
        "has_corbase_sync_import": has_corbase_sync_import,
        "legacy_healthsave_active": legacy_healthsave_active,
        "has_any_import": has_any_import,
        "xml_replace_window": sync_settings["xml_replace_window"],
        "xml_replace_window_days": sync_settings["xml_replace_window_days"],
        "xml_file_mounted": Path(cfg.export_xml_path).exists(),
        "xml_file_path": str(cfg.export_xml_path),
        "xml_reimport": dict(_xml_import_state),
        "analytics_recompute": analytics_scheduler.status(),
        "latest_sample_day": latest_sample["last_day"].isoformat() if latest_sample and latest_sample["last_day"] else None,
        "latest_analytics_day": latest_analytics["last_day"].isoformat() if latest_analytics and latest_analytics["last_day"] else None,
        "recent_logs": logs,
    }


class SyncSettingsUpdate(BaseModel):
    icloud_subfolder: Optional[str] = None
    watch_icloud: Optional[bool] = None
    watch_custom_folder: Optional[bool] = None
    custom_sync_path: Optional[str] = None
    watch_downloads: Optional[bool] = None
    downloads_prefix: Optional[str] = None
    xml_replace_window: Optional[bool] = None
    xml_replace_window_days: Optional[int] = None


@router.put("/ingest/settings")
async def update_ingest_settings(req: SyncSettingsUpdate) -> dict[str, Any]:
    try:
        saved = save_sync_settings(
            icloud_subfolder=req.icloud_subfolder,
            watch_icloud=req.watch_icloud,
            watch_custom_folder=req.watch_custom_folder,
            custom_sync_path=req.custom_sync_path,
            watch_downloads=req.watch_downloads,
            downloads_prefix=req.downloads_prefix,
            xml_replace_window=req.xml_replace_window,
            xml_replace_window_days=req.xml_replace_window_days,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    watcher.reset_cache()
    results = await asyncio.to_thread(watcher.scan_once)
    if any(
        r.get("status") == "success"
        and (
            r.get("rows_inserted", 0) > 0
            or r.get("workouts_upserted", 0) > 0
            or r.get("activity_summaries_upserted", 0) > 0
        )
        for r in results
    ):
        analytics_scheduler.schedule(delay_seconds=5.0)
    return saved


@router.post("/ingest/scan")
async def scan_ingest_now() -> dict[str, Any]:
    """Immediately scan iCloud inbox and ~/Downloads without waiting for two poll cycles."""
    results = await asyncio.to_thread(watcher.scan_once, True)
    total_inserted = sum(int(r.get("rows_inserted", 0) or 0) for r in results)
    total_workouts = sum(int(r.get("workouts_upserted", 0) or 0) for r in results)
    if any(
        r.get("status") == "success"
        and (
            r.get("rows_inserted", 0) > 0
            or r.get("workouts_upserted", 0) > 0
            or r.get("activity_summaries_upserted", 0) > 0
        )
        for r in results
    ):
        await analytics_scheduler.run_now()

    return {
        "scanned_at": watcher.last_scan_at.isoformat() if watcher.last_scan_at else None,
        "files_processed": len(results),
        "rows_inserted": total_inserted,
        "workouts_upserted": total_workouts,
        "results": results,
        "ignored_files": list(watcher.ignored_files),
        "icloud_stubs": list(watcher.icloud_stubs),
    }


def _pick_zip_entries(zip_path: Path) -> tuple[list[str], Optional[str]]:
    """Return (csv_entry_names, preferred_xml_entry_name) from a ZIP archive."""
    csv_entries: list[str] = []
    xml_entries: list[str] = []
    with zipfile.ZipFile(zip_path) as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            name = info.filename
            if name.startswith("__MACOSX/") or name.split("/")[-1].startswith("."):
                continue
            low = name.lower()
            if low.endswith(".csv"):
                if "/electrocardiograms/" in f"/{low}":
                    continue
                csv_entries.append(name)
            elif low.endswith(".xml"):
                xml_entries.append(name)

    xml_entry: Optional[str] = None
    if xml_entries:
        for candidate in xml_entries:
            if candidate.rsplit("/", 1)[-1].lower() == "export.xml":
                xml_entry = candidate
                break
        if xml_entry is None:
            for candidate in xml_entries:
                if candidate.rsplit("/", 1)[-1].lower() != "export_cda.xml":
                    xml_entry = candidate
                    break
        if xml_entry is None:
            xml_entry = xml_entries[0]
    return csv_entries, xml_entry


def _read_zip_csv_entries(zip_path: Path, entries: list[str], zip_filename: str) -> list[tuple[str, bytes]]:
    results: list[tuple[str, bytes]] = []
    total_bytes = 0
    with zipfile.ZipFile(zip_path) as zf:
        for name in entries:
            chunks: list[bytes] = []
            with zf.open(name) as src:
                while True:
                    chunk = src.read(_CHUNK_BYTES)
                    if not chunk:
                        break
                    total_bytes += len(chunk)
                    if total_bytes > _MAX_ZIP_CSV_UNCOMPRESSED_BYTES:
                        raise ValueError("ZIP archive CSV content exceeds maximum allowed size.")
                    chunks.append(chunk)
            results.append((f"{zip_filename}:{name}", b"".join(chunks)))
    return results


def _extract_zip_member(zip_path: Path, member_name: str, dest_path: Path) -> None:
    total_bytes = 0
    with zipfile.ZipFile(zip_path) as zf, zf.open(member_name) as src, dest_path.open("wb") as dst:
        while True:
            chunk = src.read(_CHUNK_BYTES)
            if not chunk:
                break
            total_bytes += len(chunk)
            if total_bytes > _MAX_ZIP_XML_UNCOMPRESSED_BYTES:
                raise ValueError("ZIP archive XML content exceeds maximum allowed size.")
            dst.write(chunk)


def _resolve_xml_replace_days(
    replace_window: Optional[bool],
    replace_window_days: Optional[int],
) -> Optional[int]:
    sync_settings = load_sync_settings()
    use_replace = (
        replace_window
        if replace_window is not None
        else bool(sync_settings["xml_replace_window"])
    )
    if not use_replace:
        return None
    raw_days = (
        replace_window_days
        if replace_window_days is not None
        else sync_settings["xml_replace_window_days"]
    )
    try:
        return sanitize_replace_window_days(raw_days)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


async def _run_xml_reimport(
    xml_path: Path,
    replace_days: Optional[int],
    *,
    display_filename: Optional[str] = None,
    zip_member: Optional[str] = None,
    cleanup_dir: Optional[Path] = None,
    delete_source_zip: bool = True,
) -> None:
    async with _xml_import_lock:
        try:
            target_xml = xml_path
            if zip_member:
                target_xml = (cleanup_dir or xml_path.parent) / "export.xml"
                await asyncio.to_thread(_extract_zip_member, xml_path, zip_member, target_xml)
                if delete_source_zip:
                    xml_path.unlink(missing_ok=True)
            res = await asyncio.to_thread(
                import_xml,
                target_xml,
                force=True,
                replace_window_days=replace_days,
                display_filename=display_filename,
            )
            await analytics_scheduler.run_now()
            _xml_import_state["last_result"] = res
            _xml_import_state["last_error"] = None
        except Exception as exc:
            logger.exception("Background XML re-import failed: %s", exc)
            _xml_import_state["last_error"] = str(exc)
        finally:
            _xml_import_state["running"] = False
            _xml_import_state["finished_at"] = datetime.now(timezone.utc).isoformat()
            if cleanup_dir is not None:
                shutil.rmtree(cleanup_dir, ignore_errors=True)


def _ensure_xml_import_idle(detail: str = "An Apple Health XML import is already running.") -> None:
    if _xml_import_state["running"] or _xml_import_lock.locked():
        raise HTTPException(status_code=409, detail=detail)


def _start_xml_import(
    source_path: Path,
    replace_days: Optional[int],
    *,
    display_filename: str,
    zip_member: Optional[str] = None,
    cleanup_dir: Optional[Path] = None,
    delete_source_zip: bool = True,
) -> None:
    """Mark XML import as running and dispatch it as a tracked background task.

    The task reference is kept in ``_background_tasks`` so it cannot be garbage-collected
    mid-flight (see asyncio.create_task docs).
    """
    _xml_import_state.update(
        {
            "running": True,
            "started_at": datetime.now(timezone.utc).isoformat(),
            "finished_at": None,
            "replace_window_days": replace_days,
            "filename": display_filename,
            "last_result": None,
            "last_error": None,
        }
    )
    task = asyncio.create_task(
        _run_xml_reimport(
            source_path,
            replace_days,
            display_filename=display_filename,
            zip_member=zip_member,
            cleanup_dir=cleanup_dir,
            delete_source_zip=delete_source_zip,
        )
    )
    _background_tasks.add(task)
    task.add_done_callback(_background_tasks.discard)


def _xml_started_response(display_filename: str, replace_days: Optional[int]) -> dict[str, Any]:
    return {
        "ingest": {
            "status": "started",
            "kind": "xml",
            "filename": display_filename,
            "replace_window_days": replace_days,
        },
        "analytics": None,
    }


async def _run_corbase_zip_import(
    zip_path: Path,
    *,
    display_filename: str,
    source_kind: str = "corbase_ios",
    cleanup_dir: Optional[Path] = None,
) -> None:
    async with _xml_import_lock:
        try:
            res = await asyncio.to_thread(
                ingest_corbase_zip_path,
                zip_path,
                filename=display_filename,
                source_kind=source_kind,
            )
            if res.get("status") == "success":
                await analytics_scheduler.run_now()
            _xml_import_state["last_result"] = res
            _xml_import_state["last_error"] = None
        except Exception as exc:
            logger.exception("Background Corbase ZIP import failed: %s", exc)
            _xml_import_state["last_error"] = str(exc)
        finally:
            _xml_import_state["running"] = False
            _xml_import_state["finished_at"] = datetime.now(timezone.utc).isoformat()
            if cleanup_dir is not None:
                shutil.rmtree(cleanup_dir, ignore_errors=True)


def _start_corbase_zip_import(
    zip_path: Path,
    *,
    display_filename: str,
    source_kind: str = "corbase_ios",
    cleanup_dir: Optional[Path] = None,
) -> None:
    _xml_import_state.update(
        {
            "running": True,
            "started_at": datetime.now(timezone.utc).isoformat(),
            "finished_at": None,
            "replace_window_days": None,
            "filename": display_filename,
            "last_result": None,
            "last_error": None,
        }
    )
    task = asyncio.create_task(
        _run_corbase_zip_import(
            zip_path,
            display_filename=display_filename,
            source_kind=source_kind,
            cleanup_dir=cleanup_dir,
        )
    )
    _background_tasks.add(task)
    task.add_done_callback(_background_tasks.discard)


def _corbase_started_response(display_filename: str) -> dict[str, Any]:
    return {
        "ingest": {
            "status": "started",
            "kind": "corbase_ios",
            "format": "corbase-ios",
            "filename": display_filename,
        },
        "analytics": None,
    }


async def _ingest_csv_payload(raw: bytes, fname: str) -> dict[str, Any]:
    try:
        res = await asyncio.to_thread(ingest_csv_bytes, raw, fname, "upload")
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Failed to parse export %s: %s", fname, exc)
        raise HTTPException(status_code=400, detail="Failed to parse export file.") from exc

    recompute_res = None
    if res.get("status") == "success":
        recompute_res = await analytics_scheduler.run_now()
    return {"ingest": {**res, "legacy_format": "healthsave"}, "analytics": recompute_res}


async def _ingest_corbase_zip(
    zip_path: Path,
    fname: str,
    source_kind: str = "corbase_ios",
) -> dict[str, Any]:
    try:
        res = await asyncio.to_thread(
            ingest_corbase_zip_path,
            zip_path,
            filename=fname,
            source_kind=source_kind,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Failed to parse export %s: %s", fname, exc)
        raise HTTPException(status_code=400, detail="Failed to parse export file.") from exc

    recompute_res = None
    if res.get("status") == "success":
        recompute_res = await analytics_scheduler.run_now()
    return {"ingest": {**res, "legacy_format": "healthsave"}, "analytics": recompute_res}


async def _ingest_zip_csv_entries(zip_path: Path, csv_entries: list[str], fname: str) -> dict[str, Any]:
    try:
        payloads = await asyncio.to_thread(_read_zip_csv_entries, zip_path, csv_entries, fname)
        total_read = 0
        total_inserted = 0
        total_workouts = 0
        all_skipped = True
        for inner_name, inner_raw in payloads:
            part = await asyncio.to_thread(ingest_csv_bytes, inner_raw, inner_name, "upload")
            total_read += int(part.get("rows_read", 0) or 0)
            total_inserted += int(part.get("rows_inserted", 0) or 0)
            total_workouts += int(part.get("workouts_upserted", 0) or 0)
            if part.get("status") != "skipped":
                all_skipped = False
        res: dict[str, Any] = {
            "status": "skipped" if all_skipped else "success",
            "legacy_format": "healthsave",
            "filename": fname,
            "files_processed": len(payloads),
            "rows_read": total_read,
            "rows_inserted": total_inserted,
            "workouts_upserted": total_workouts,
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Failed to parse export %s: %s", fname, exc)
        raise HTTPException(status_code=400, detail="Failed to parse export file.") from exc

    recompute_res = None
    if res.get("status") == "success":
        recompute_res = await analytics_scheduler.run_now()
    return {"ingest": {**res, "legacy_format": "healthsave"}, "analytics": recompute_res}


def _validate_export_name(fname: str, verb: str) -> str:
    low_name = fname.lower()
    if not low_name.endswith((".csv", ".zip", ".xml")):
        raise HTTPException(
            status_code=400,
            detail=f"Please {verb} a valid .csv, .zip, or .xml export file.",
        )
    return low_name


_NO_EXPORT_IN_ZIP = "ZIP archive does not contain any .csv or Apple Health export.xml files."


@router.post("/ingest/upload")
async def upload_health_export(
    file: UploadFile = File(...),
    replace_window: Optional[bool] = Form(default=None),
    replace_window_days: Optional[int] = Form(default=None),
) -> dict[str, Any]:
    fname = Path(file.filename or "").name[:200]
    low_name = _validate_export_name(fname, "upload")

    if low_name.endswith(".csv"):
        chunks: list[bytes] = []
        total_bytes = 0
        while True:
            chunk = await file.read(_CHUNK_BYTES)
            if not chunk:
                break
            total_bytes += len(chunk)
            if total_bytes > _MAX_CSV_UPLOAD_BYTES:
                await file.close()
                raise HTTPException(
                    status_code=413,
                    detail="Uploaded CSV file exceeds maximum allowed size (100 MB).",
                )
            chunks.append(chunk)
        await file.close()
        raw = b"".join(chunks)
        if not raw:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")
        return await _ingest_csv_payload(raw, fname)

    tmp_dir = Path(tempfile.mkdtemp(prefix="corbase_upload_"))
    upload_path = tmp_dir / ("upload.xml" if low_name.endswith(".xml") else "upload.zip")
    task_dispatched = False
    try:
        total_bytes = 0
        with upload_path.open("wb") as dst:
            while True:
                chunk = await file.read(_CHUNK_BYTES)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > _MAX_ZIP_XML_UNCOMPRESSED_BYTES:
                    await file.close()
                    raise HTTPException(
                        status_code=413,
                        detail="Uploaded export file exceeds maximum allowed size (4 GiB).",
                    )
                dst.write(chunk)
        await file.close()

        if total_bytes == 0:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")

        if low_name.endswith(".xml"):
            _ensure_xml_import_idle()
            effective_days = _resolve_xml_replace_days(replace_window, replace_window_days)
            _start_xml_import(upload_path, effective_days, display_filename=fname, cleanup_dir=tmp_dir)
            task_dispatched = True
            return _xml_started_response(fname, effective_days)

        # .zip: inspect entries (Corbase Sync manifest vs HealthSave .csv vs Apple Health export.zip)
        try:
            csv_entries, xml_entry = await asyncio.to_thread(_pick_zip_entries, upload_path)
        except zipfile.BadZipFile as exc:
            raise HTTPException(status_code=400, detail="Uploaded file is not a valid ZIP archive.") from exc

        if await asyncio.to_thread(is_corbase_ios_zip, upload_path):
            uncompressed = await asyncio.to_thread(get_corbase_zip_uncompressed_bytes, upload_path)
            if uncompressed >= _CORBASE_ASYNC_THRESHOLD_BYTES:
                _ensure_xml_import_idle("An export import is already running.")
                _start_corbase_zip_import(
                    upload_path,
                    display_filename=fname,
                    source_kind="corbase_ios",
                    cleanup_dir=tmp_dir,
                )
                task_dispatched = True
                return _corbase_started_response(fname)
            return await _ingest_corbase_zip(upload_path, fname, source_kind="corbase_ios")

        # .zip: prefer Apple Health export.xml over CSVs (export.zip may include ECG CSVs)
        if xml_entry is not None:
            _ensure_xml_import_idle()
            effective_days = _resolve_xml_replace_days(replace_window, replace_window_days)
            display_name = f"{fname}:{xml_entry}"
            _start_xml_import(
                upload_path,
                effective_days,
                display_filename=display_name,
                zip_member=xml_entry,
                cleanup_dir=tmp_dir,
            )
            task_dispatched = True
            return _xml_started_response(display_name, effective_days)

        if csv_entries:
            return await _ingest_zip_csv_entries(upload_path, csv_entries, fname)

        raise HTTPException(status_code=400, detail=_NO_EXPORT_IN_ZIP)
    finally:
        if not task_dispatched:
            shutil.rmtree(tmp_dir, ignore_errors=True)


class LocalPathImportRequest(BaseModel):
    path: str
    replace_window: Optional[bool] = None
    replace_window_days: Optional[int] = None


@router.post("/ingest/upload-path")
async def upload_health_export_path(req: LocalPathImportRequest) -> dict[str, Any]:
    """Import a local export by absolute path (desktop drag-and-drop) without copying or deleting it."""
    if not (get_settings().corbase_token or "").strip() and not os.environ.get("PYTEST_CURRENT_TEST"):
        raise HTTPException(
            status_code=403,
            detail="Local path import is only available in desktop authenticated mode.",
        )

    raw_path = (req.path or "").strip()
    if not raw_path:
        raise HTTPException(status_code=400, detail="File path cannot be empty.")

    try:
        expanded = Path(raw_path).expanduser()
        st = os.lstat(expanded)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="File not found.") from exc
    except OSError as exc:
        raise HTTPException(status_code=400, detail="Invalid file path.") from exc

    if stat.S_ISLNK(st.st_mode) or expanded.is_symlink():
        raise HTTPException(status_code=400, detail="Symlinks are not allowed.")

    try:
        local_path = expanded.resolve()
    except OSError as exc:
        raise HTTPException(status_code=400, detail="Invalid file path.") from exc

    fname = local_path.name[:200]
    low_name = _validate_export_name(fname, "select")

    if not local_path.is_file():
        raise HTTPException(status_code=404, detail="File not found.")

    file_size = local_path.stat().st_size
    if file_size == 0:
        raise HTTPException(status_code=400, detail="Selected file is empty.")

    if low_name.endswith(".csv"):
        if file_size > _MAX_CSV_UPLOAD_BYTES:
            raise HTTPException(
                status_code=413,
                detail="Selected CSV file exceeds maximum allowed size (100 MB).",
            )
        raw = await asyncio.to_thread(local_path.read_bytes)
        return await _ingest_csv_payload(raw, fname)

    if low_name.endswith(".xml"):
        _ensure_xml_import_idle()
        effective_days = _resolve_xml_replace_days(req.replace_window, req.replace_window_days)
        _start_xml_import(
            local_path,
            effective_days,
            display_filename=fname,
            delete_source_zip=False,
        )
        return _xml_started_response(fname, effective_days)

    # .zip: inspect entries without modifying or deleting the user's source archive
    try:
        csv_entries, xml_entry = await asyncio.to_thread(_pick_zip_entries, local_path)
    except zipfile.BadZipFile as exc:
        raise HTTPException(status_code=400, detail="Selected file is not a valid ZIP archive.") from exc

    if await asyncio.to_thread(is_corbase_ios_zip, local_path):
        uncompressed = await asyncio.to_thread(get_corbase_zip_uncompressed_bytes, local_path)
        if uncompressed >= _CORBASE_ASYNC_THRESHOLD_BYTES:
            _ensure_xml_import_idle("An export import is already running.")
            _start_corbase_zip_import(
                local_path,
                display_filename=fname,
                source_kind="corbase_ios",
                cleanup_dir=None,
            )
            return _corbase_started_response(fname)
        return await _ingest_corbase_zip(local_path, fname, source_kind="corbase_ios")

    if xml_entry is not None:
        _ensure_xml_import_idle()
        effective_days = _resolve_xml_replace_days(req.replace_window, req.replace_window_days)
        display_name = f"{fname}:{xml_entry}"
        tmp_dir = Path(tempfile.mkdtemp(prefix="corbase_zip_extract_"))
        try:
            _start_xml_import(
                local_path,
                effective_days,
                display_filename=display_name,
                zip_member=xml_entry,
                cleanup_dir=tmp_dir,
                delete_source_zip=False,
            )
        except Exception:
            shutil.rmtree(tmp_dir, ignore_errors=True)
            raise
        return _xml_started_response(display_name, effective_days)

    if csv_entries:
        return await _ingest_zip_csv_entries(local_path, csv_entries, fname)

    raise HTTPException(status_code=400, detail=_NO_EXPORT_IN_ZIP)


class XmlReimportRequest(BaseModel):
    replace_window: Optional[bool] = None
    replace_window_days: Optional[int] = None


@router.post("/ingest/reimport-xml")
async def trigger_xml_reimport(req: Optional[XmlReimportRequest] = None) -> dict[str, Any]:
    cfg = get_settings()
    xml_path = Path(cfg.export_xml_path)
    if not xml_path.exists():
        raise HTTPException(status_code=404, detail=f"XML export not found: {xml_path}")
    _ensure_xml_import_idle("XML re-import is already running.")

    effective_days = _resolve_xml_replace_days(
        req.replace_window if req is not None else None,
        req.replace_window_days if req is not None else None,
    )
    _start_xml_import(xml_path, effective_days, display_filename=xml_path.name)
    return {
        "status": "started",
        "replace_window_days": effective_days,
        "xml_file_path": str(xml_path),
    }


@router.post("/analytics/recompute")
async def trigger_recompute() -> dict[str, Any]:
    return await analytics_scheduler.run_now()
