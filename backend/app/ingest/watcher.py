"""Async polling watcher for synced folder (e.g. Corbase/Sync Data) and ~/Downloads CSV/ZIP exports."""

from __future__ import annotations

import asyncio
import logging
import os
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from app.analytics.scheduler import analytics_scheduler
from app.config import get_settings
from app.ingest.corbase_zip import ingest_corbase_zip_path, is_corbase_ios_zip
from app.ingest.healthsave import ingest_csv_bytes, iter_csv_payloads_from_zip_path
from app.ingest.trash import move_to_trash
from app.ingest import sync_config as _sync_config
from app.ingest.sync_config import (
    get_active_corbase_icloud_dir,
    get_active_custom_sync_dir,
    get_active_downloads_dir,
    load_sync_settings,
)

logger = logging.getLogger(__name__)

CORBASE_DOWNLOADS_PREFIX = "corbase-"
LEGACY_HEALTHSAVE_PREFIX = "healthsave"
_MAX_WATCHER_CSV_BYTES = 100 * 1024 * 1024
_MAX_WATCHER_HS_ZIP_BYTES = 200 * 1024 * 1024


class InboxWatcher:
    def __init__(self) -> None:
        self._task: Optional[asyncio.Task] = None
        self._stop_event: Optional[asyncio.Event] = None
        self._scan_lock = threading.Lock()
        self._size_cache: dict[str, int] = {}
        self.icloud_stubs: list[str] = []
        self.ignored_files: list[dict[str, str]] = []
        self.last_scan_at: Optional[datetime] = None
        self.ingesting: bool = False

    def reset_cache(self) -> None:
        self._size_cache.clear()
        self.icloud_stubs = []
        self.ignored_files = []

    def start(self) -> None:
        if self._task is None:
            self._stop_event = asyncio.Event()
            self._task = asyncio.create_task(self._loop(), name="inbox-watcher")

    async def stop(self) -> None:
        if self._stop_event is not None:
            self._stop_event.set()
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None
        self._stop_event = None

    async def _loop(self) -> None:
        cfg = get_settings()
        assert self._stop_event is not None
        while not self._stop_event.is_set():
            try:
                results = await asyncio.to_thread(self.scan_once)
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
            except Exception as exc:
                logger.exception("Inbox watcher error: %s", exc)
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=cfg.watcher_poll_seconds)
            except asyncio.TimeoutError:
                continue

    def _collect_stable_files(
        self,
        directory: Path,
        *,
        source_kind: str,
        prefix: Optional[str] = None,
        prefixes: Optional[tuple[str, ...] | list[str]] = None,
        collect_stubs: bool = False,
        force_immediate: bool = False,
        seen_keys: Optional[set[str]] = None,
    ) -> tuple[list[tuple[Path, str]], list[str], list[dict[str, str]]]:
        stubs: list[str] = []
        ready: list[tuple[Path, str]] = []
        ignored: list[dict[str, str]] = []
        effective_prefixes: list[str] = []
        if prefixes is not None:
            effective_prefixes.extend(p.lower() for p in prefixes if p)
        if prefix:
            effective_prefixes.append(prefix.lower())

        for entry in sorted(directory.iterdir()):
            if entry.is_symlink() or not entry.is_file():
                continue
            name = entry.name
            if collect_stubs and name.startswith(".") and name.endswith(".icloud"):
                stubs.append(name)
                continue
            if name.startswith("."):
                continue
            if effective_prefixes and not any(name.lower().startswith(p) for p in effective_prefixes):
                continue
            if entry.suffix.lower() not in (".csv", ".zip"):
                if len(ignored) < 10:
                    ignored.append({"source": source_kind, "filename": name})
                continue

            cache_key = str(entry)
            if seen_keys is not None:
                seen_keys.add(cache_key)
            size = entry.stat().st_size
            prev_size = self._size_cache.get(cache_key)
            self._size_cache[cache_key] = size
            if (force_immediate and size > 0) or (
                prev_size is not None and prev_size == size and size > 0
            ):
                ready.append((entry, source_kind))

        return ready, stubs, ignored

    def scan_once(self, force_immediate: bool = False) -> list[dict]:
        with self._scan_lock:
            return self._scan_once_locked(force_immediate=force_immediate)

    def _scan_once_locked(self, force_immediate: bool = False) -> list[dict]:
        self.last_scan_at = datetime.now(timezone.utc)
        cfg = get_settings()
        default_inbox = (
            _sync_config._DEFAULT_INBOX_DIR
            if _sync_config._DEFAULT_INBOX_DIR is not None
            else cfg.default_path("inbox_dir")
        )
        explicit_inbox = Path(cfg.inbox_dir) if Path(cfg.inbox_dir) != default_inbox else None
        corbase_icloud = get_active_corbase_icloud_dir()
        custom_dir = get_active_custom_sync_dir()
        downloads = get_active_downloads_dir()

        ready_items: list[tuple[Path, str]] = []
        stubs: list[str] = []
        ignored: list[dict[str, str]] = []
        scanned_dirs: list[Path] = []
        seen_keys: set[str] = set()

        def _is_same_dir(a: Path, b: Path) -> bool:
            try:
                return a.exists() and b.exists() and (a.resolve() == b.resolve() or os.path.samefile(a, b))
            except OSError:
                return False

        def _already_scanned(candidate: Path) -> bool:
            return any(_is_same_dir(candidate, prev) for prev in scanned_dirs)

        if explicit_inbox is not None and explicit_inbox.exists():
            inbox_ready, inbox_stubs, inbox_ignored = self._collect_stable_files(
                explicit_inbox,
                source_kind="healthsave",
                collect_stubs=True,
                force_immediate=force_immediate,
                seen_keys=seen_keys,
            )
            ready_items.extend(inbox_ready)
            stubs.extend(inbox_stubs)
            ignored.extend(inbox_ignored)
            scanned_dirs.append(explicit_inbox)

        # Channel 1: iCloud Drive · Corbase Sync container (watch_icloud)
        if corbase_icloud is not None and corbase_icloud.exists() and not _already_scanned(corbase_icloud):
            cb_ready, cb_stubs, cb_ignored = self._collect_stable_files(
                corbase_icloud,
                source_kind="corbase_ios",
                prefixes=(CORBASE_DOWNLOADS_PREFIX,),
                collect_stubs=True,
                force_immediate=force_immediate,
                seen_keys=seen_keys,
            )
            ready_items.extend(cb_ready)
            stubs.extend(cb_stubs)
            ignored.extend(cb_ignored)
            scanned_dirs.append(corbase_icloud)

        # Channel 2: Custom folder (watch_custom_folder)
        if custom_dir is not None and custom_dir.exists() and not _already_scanned(custom_dir):
            cf_ready, cf_stubs, cf_ignored = self._collect_stable_files(
                custom_dir,
                source_kind="custom_folder",
                collect_stubs=True,
                force_immediate=force_immediate,
                seen_keys=seen_keys,
            )
            ready_items.extend(cf_ready)
            stubs.extend(cf_stubs)
            ignored.extend(cf_ignored)
            scanned_dirs.append(custom_dir)

        # Channel 3: Auto-import from Downloads (watch_downloads, default ON)
        if downloads is not None and downloads.exists() and not _already_scanned(downloads):
            prefix = str(load_sync_settings()["downloads_prefix"])
            dl_ready, _, dl_ignored = self._collect_stable_files(
                downloads,
                source_kind="downloads",
                prefixes=tuple(dict.fromkeys((prefix, CORBASE_DOWNLOADS_PREFIX, LEGACY_HEALTHSAVE_PREFIX))),
                collect_stubs=False,
                force_immediate=force_immediate,
                seen_keys=seen_keys,
            )
            ready_items.extend(dl_ready)
            ignored.extend(dl_ignored)
            scanned_dirs.append(downloads)

        for stale_key in [k for k in self._size_cache if k not in seen_keys]:
            self._size_cache.pop(stale_key, None)

        self.icloud_stubs = list(dict.fromkeys(stubs))
        self.ignored_files = ignored[:10]
        results: list[dict] = []

        if not ready_items:
            return results

        self.ingesting = True
        try:
            for path, source_kind in ready_items:
                cache_key = str(path)
                try:
                    if path.suffix.lower() == ".zip":
                        if is_corbase_ios_zip(path):
                            corbase_kind = "downloads" if source_kind == "downloads" else "corbase_ios"
                            res = ingest_corbase_zip_path(
                                path,
                                filename=path.name,
                                source_kind=corbase_kind,
                            )
                            results.append(res)
                            if res.get("status") in ("success", "skipped"):
                                move_to_trash(path)
                                logger.info("Moved processed %s file to Trash: %s", corbase_kind, path.name)
                                self._size_cache.pop(cache_key, None)
                            continue
                        file_size = path.stat().st_size
                        if file_size > _MAX_WATCHER_HS_ZIP_BYTES:
                            logger.warning(
                                "Skipping oversized HealthSave ZIP %s (%d bytes)", path.name, file_size
                            )
                            continue
                        found_csv = False
                        all_ok = True
                        csv_source_kind = "healthsave" if source_kind == "custom_folder" else source_kind
                        for inner_name, inner_raw in iter_csv_payloads_from_zip_path(path, path.name):
                            found_csv = True
                            res = ingest_csv_bytes(inner_raw, filename=inner_name, source_kind=csv_source_kind)
                            results.append(res)
                            if res.get("status") not in ("success", "skipped"):
                                all_ok = False
                        if not found_csv:
                            logger.warning("ZIP archive %s contained no .csv files", path.name)
                            if source_kind != "downloads":
                                move_to_trash(path)
                                logger.info("Moved processed inbox file to Trash: %s", path.name)
                                self._size_cache.pop(cache_key, None)
                            continue
                        if all_ok:
                            move_to_trash(path)
                            logger.info("Moved processed %s file to Trash: %s", source_kind, path.name)
                            self._size_cache.pop(cache_key, None)
                    else:
                        file_size = path.stat().st_size
                        if file_size > _MAX_WATCHER_CSV_BYTES:
                            logger.warning(
                                "Skipping oversized CSV %s (%d bytes)", path.name, file_size
                            )
                            continue
                        raw = path.read_bytes()
                        csv_source_kind = "healthsave" if source_kind == "custom_folder" else source_kind
                        res = ingest_csv_bytes(raw, filename=path.name, source_kind=csv_source_kind)
                        results.append(res)
                        if res.get("status") in ("success", "skipped"):
                            move_to_trash(path)
                            logger.info("Moved processed %s file to Trash: %s", source_kind, path.name)
                            self._size_cache.pop(cache_key, None)
                except Exception as exc:
                    logger.exception("Failed to ingest %s (%s): %s", path.name, source_kind, exc)
        finally:
            self.ingesting = False

        return results


watcher = InboxWatcher()
