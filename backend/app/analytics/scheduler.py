"""Debounced background scheduler for serializing sports-science analytics recomputation."""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any, Optional

from app.config import get_settings

logger = logging.getLogger(__name__)


class AnalyticsScheduler:
    """Coalesces bursts of incoming HealthSave batches before running recompute_analytics()."""

    def __init__(self) -> None:
        self._lock: Optional[asyncio.Lock] = None
        self._timer_task: Optional[asyncio.Task] = None
        self._drain_task: Optional[asyncio.Task] = None
        self.running: bool = False
        self.pending: bool = False
        self.last_started_at: Optional[datetime] = None
        self.last_finished_at: Optional[datetime] = None
        self.last_error: Optional[str] = None

    def _get_lock(self) -> asyncio.Lock:
        if self._lock is None:
            self._lock = asyncio.Lock()
        return self._lock

    def schedule(self, delay_seconds: Optional[float] = None) -> bool:
        """Request a debounced background recompute on the active asyncio event loop."""
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            return False

        delay = (
            float(delay_seconds)
            if delay_seconds is not None
            else float(get_settings().analytics_debounce_seconds)
        )
        self.pending = True

        # Only cancel the sleep debounce timer; never cancel an in-flight worker thread.
        if self._timer_task is not None and not self._timer_task.done():
            self._timer_task.cancel()

        self._timer_task = asyncio.create_task(
            self._run_after(max(0.0, delay)),
            name="analytics-recompute-debounce",
        )
        return True

    async def _run_after(self, delay_seconds: float) -> None:
        try:
            if delay_seconds > 0:
                await asyncio.sleep(delay_seconds)
        except asyncio.CancelledError:
            return

        if self._drain_task is None or self._drain_task.done():
            self._drain_task = asyncio.create_task(
                self._drain_pending(),
                name="analytics-recompute-worker",
            )

    async def _drain_pending(self) -> Optional[dict[str, Any]]:
        result: Optional[dict[str, Any]] = None
        lock = self._get_lock()
        async with lock:
            while self.pending:
                self.pending = False
                self.running = True
                self.last_started_at = datetime.now(timezone.utc)
                self.last_error = None
                try:
                    from app.analytics.pipeline import recompute_analytics

                    result = await asyncio.to_thread(recompute_analytics)
                    self.last_finished_at = datetime.now(timezone.utc)
                except Exception as exc:
                    self.last_error = str(exc)
                    logger.exception("Background analytics recompute failed: %s", exc)
                finally:
                    self.running = False
        return result

    async def run_now(self) -> dict[str, Any]:
        """Run analytics recomputation immediately while sharing the serialized lock."""
        if self._timer_task is not None and not self._timer_task.done():
            self._timer_task.cancel()
            try:
                await self._timer_task
            except asyncio.CancelledError:
                pass
            self._timer_task = None

        lock = self._get_lock()
        async with lock:
            self.pending = False
            self.running = True
            self.last_started_at = datetime.now(timezone.utc)
            self.last_error = None
            try:
                from app.analytics.pipeline import recompute_analytics

                result = await asyncio.to_thread(recompute_analytics)
                self.last_finished_at = datetime.now(timezone.utc)
                return result
            except Exception as exc:
                self.last_error = str(exc)
                raise
            finally:
                self.running = False

    async def stop(self) -> None:
        if self._timer_task is not None:
            self._timer_task.cancel()
            try:
                await self._timer_task
            except asyncio.CancelledError:
                pass
            self._timer_task = None
        if self._drain_task is not None and not self._drain_task.done():
            try:
                await self._drain_task
            except Exception:
                pass
        self._drain_task = None
        self.pending = False

    def status(self) -> dict[str, Any]:
        return {
            "running": self.running,
            "pending": self.pending,
            "last_started_at": self.last_started_at.isoformat() if self.last_started_at else None,
            "last_finished_at": self.last_finished_at.isoformat() if self.last_finished_at else None,
            "last_error": self.last_error,
        }


analytics_scheduler = AnalyticsScheduler()
