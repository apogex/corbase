"""Async polling watcher for iCloud Drive /HealthSync and filtered ~/Downloads JSON/ZIP exports."""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from app.analytics.scheduler import analytics_scheduler
from app.config import get_settings
from app.ingest.healthsave import extract_json_payloads_from_zip, ingest_json_bytes
from app.ingest.sync_config import (
    get_active_downloads_dir,
    get_active_inbox_dir,
    load_sync_settings,
)

logger = logging.getLogger(__name__)


class InboxWatcher:
    def __init__(self) -> None:
        self._task: Optional[asyncio.Task] = None
        self._stop_event: Optional[asyncio.Event] = None
        self._size_cache: dict[str, int] = {}
        self.icloud_stubs: list[str] = []
        self.last_scan_at: Optional[datetime] = None
        self.ingesting: bool = False

    def reset_cache(self) -> None:
        self._size_cache.clear()
        self.icloud_stubs = []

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
                    and (r.get("rows_inserted", 0) > 0 or r.get("workouts_upserted", 0) > 0)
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
        collect_stubs: bool = False,
    ) -> tuple[list[tuple[Path, str]], list[str]]:
        stubs: list[str] = []
        ready: list[tuple[Path, str]] = []
        prefix_low = prefix.lower() if prefix else None

        for entry in sorted(directory.iterdir()):
            if not entry.is_file():
                continue
            name = entry.name
            if collect_stubs and name.startswith(".") and name.endswith(".icloud"):
                stubs.append(name)
                continue
            if name.startswith(".") or entry.suffix.lower() not in (".json", ".zip"):
                continue
            if prefix_low is not None and not name.lower().startswith(prefix_low):
                continue

            cache_key = str(entry)
            size = entry.stat().st_size
            prev_size = self._size_cache.get(cache_key)
            self._size_cache[cache_key] = size
            if prev_size is not None and prev_size == size and size > 0:
                ready.append((entry, source_kind))

        return ready, stubs

    def scan_once(self) -> list[dict]:
        self.last_scan_at = datetime.now(timezone.utc)
        inbox = get_active_inbox_dir()
        downloads = get_active_downloads_dir()

        ready_items: list[tuple[Path, str]] = []
        stubs: list[str] = []

        if inbox.exists():
            inbox_ready, stubs = self._collect_stable_files(
                inbox,
                source_kind="healthsave",
                collect_stubs=True,
            )
            ready_items.extend(inbox_ready)

        if downloads is not None and downloads.exists():
            same_dir = False
            try:
                same_dir = inbox.exists() and downloads.resolve() == inbox.resolve()
            except OSError:
                same_dir = False

            if not same_dir:
                prefix = str(load_sync_settings()["downloads_prefix"])
                dl_ready, _ = self._collect_stable_files(
                    downloads,
                    source_kind="downloads",
                    prefix=prefix,
                    collect_stubs=False,
                )
                ready_items.extend(dl_ready)

        self.icloud_stubs = stubs
        results: list[dict] = []

        if not ready_items:
            return results

        self.ingesting = True
        try:
            for path, source_kind in ready_items:
                cache_key = str(path)
                try:
                    raw = path.read_bytes()
                    if path.suffix.lower() == ".zip":
                        payloads = extract_json_payloads_from_zip(raw, path.name)
                        if not payloads:
                            logger.warning("ZIP archive %s contained no .json files", path.name)
                            if source_kind != "downloads":
                                path.unlink(missing_ok=True)
                                logger.info("Deleted processed inbox file: %s", path.name)
                                self._size_cache.pop(cache_key, None)
                            continue
                        all_ok = True
                        for inner_name, inner_raw in payloads:
                            res = ingest_json_bytes(inner_raw, filename=inner_name, source_kind=source_kind)
                            results.append(res)
                            if res.get("status") not in ("success", "skipped"):
                                all_ok = False
                        if all_ok:
                            path.unlink(missing_ok=True)
                            logger.info("Deleted processed %s file: %s", source_kind, path.name)
                            self._size_cache.pop(cache_key, None)
                    else:
                        res = ingest_json_bytes(raw, filename=path.name, source_kind=source_kind)
                        results.append(res)
                        if res.get("status") in ("success", "skipped"):
                            path.unlink(missing_ok=True)
                            logger.info("Deleted processed %s file: %s", source_kind, path.name)
                            self._size_cache.pop(cache_key, None)
                except Exception as exc:
                    logger.exception("Failed to ingest %s (%s): %s", path.name, source_kind, exc)
        finally:
            self.ingesting = False

        return results


watcher = InboxWatcher()
