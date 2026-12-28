"""FastAPI application entrypoint, security middleware, static SPA serving, and lifespan hooks."""

from __future__ import annotations

import hmac
import json
import logging
import mimetypes
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.ai.config import load_ai_settings
from app.analytics.scheduler import analytics_scheduler
from app.catalog.seed import seed_catalog
from app.config import get_settings
from app.config_store import get_active_config_dir, trigger_icloud_download
from app.config_store.migration import migrate_configs_v1_to_v2
from app.db import close_pools, get_ro_pool, init_pools, open_writer_connection, run_migrations
from app.ingest.watcher import watcher
from app.routers import (
    ai,
    backups,
    categories,
    config_api,
    ingest,
    journal,
    metrics,
    plan,
    sleep,
    summary,
    workouts,
)
from app.storage import get_athlete_config_path

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)

for _ext, _mime in (
    (".js", "text/javascript"),
    (".mjs", "text/javascript"),
    (".css", "text/css"),
    (".svg", "image/svg+xml"),
    (".json", "application/json"),
    (".woff2", "font/woff2"),
    (".wasm", "application/wasm"),
):
    mimetypes.add_type(_mime, _ext)


_CSP_HEADER = (
    b"default-src 'self'; "
    b"script-src 'self'; "
    b"style-src 'self' 'unsafe-inline'; "
    b"img-src 'self' data: blob:; "
    b"font-src 'self' data:; "
    b"connect-src 'self' http://127.0.0.1:* http://localhost:*; "
    b"object-src 'none'; "
    b"base-uri 'self'; "
    b"form-action 'none'; "
    b"frame-ancestors 'none'"
)


class SecurityHeadersMiddleware:
    """Zero-buffering pure ASGI middleware attaching defensive HTTP security headers."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                raw_headers = list(message.get("headers", []))
                present = {k.lower() for k, _ in raw_headers}

                defaults: list[tuple[bytes, bytes]] = [
                    (b"x-content-type-options", b"nosniff"),
                    (b"referrer-policy", b"no-referrer"),
                    (b"permissions-policy", b"camera=(), microphone=(), geolocation=()"),
                    (b"content-security-policy", _CSP_HEADER),
                ]
                # Skip X-Frame-Options when running with a desktop sidecar token so WebViews are never blocked.
                if not (get_settings().corbase_token or "").strip():
                    defaults.append((b"x-frame-options", b"SAMEORIGIN"))

                for key, val in defaults:
                    if key not in present:
                        raw_headers.append((key, val))
                        present.add(key)

                message = {**message, "headers": raw_headers}
            await send(message)

        await self.app(scope, receive, send_with_headers)


class TokenAuthMiddleware:
    """Zero-buffering pure ASGI middleware enforcing X-Corbase-Token on /api/* when configured."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        expected = (get_settings().corbase_token or "").strip()
        host_header = ""
        origin_header = ""
        sec_fetch_site = ""
        for k, v in scope.get("headers", ()):
            low = k.lower()
            if low == b"host":
                host_header = v.decode("latin-1").strip()
            elif low == b"origin":
                origin_header = v.decode("latin-1").strip()
            elif low == b"sec-fetch-site":
                sec_fetch_site = v.decode("latin-1").strip().lower()

        if host_header:
            if host_header.startswith("["):
                host_only = host_header.split("]", 1)[0].lstrip("[").lower()
            else:
                host_only = host_header.split(":", 1)[0].lower()
            allowed_hosts = (
                ("127.0.0.1", "localhost", "::1", "testserver")
                if os.environ.get("PYTEST_CURRENT_TEST")
                else ("127.0.0.1", "localhost", "::1")
            )
            if host_only not in allowed_hosts:
                body = json.dumps({"detail": "Invalid Host header."}).encode("utf-8")
                await send(
                    {
                        "type": "http.response.start",
                        "status": 403,
                        "headers": [
                            (b"content-type", b"application/json"),
                            (b"content-length", str(len(body)).encode("ascii")),
                            (b"cache-control", b"no-store"),
                        ],
                    }
                )
                await send({"type": "http.response.body", "body": body})
                return

        method = str(scope.get("method", "GET")).upper()
        path = str(scope.get("path", "/"))
        is_api = path == "/api" or path.startswith("/api/")
        is_docs = path in ("/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc")

        if not expected:
            # In local web mode without CORBASE_TOKEN, block cross-site mutating CSRF requests
            if is_api and method in ("POST", "PUT", "DELETE", "PATCH"):
                evil_origin = bool(origin_header) and origin_header not in allowed_origins
                if evil_origin or sec_fetch_site == "cross-site":
                    body = json.dumps({"detail": "Cross-site mutating request blocked."}).encode("utf-8")
                    await send(
                        {
                            "type": "http.response.start",
                            "status": 403,
                            "headers": [
                                (b"content-type", b"application/json"),
                                (b"content-length", str(len(body)).encode("ascii")),
                                (b"cache-control", b"no-store"),
                            ],
                        }
                    )
                    await send({"type": "http.response.body", "body": body})
                    return
            await self.app(scope, receive, send)
            return

        if method == "OPTIONS" or (not is_api and not is_docs):
            await self.app(scope, receive, send)
            return

        provided = ""
        for k, v in scope.get("headers", ()):
            low = k.lower()
            if low in (b"x-corbase-token", b"x-hm-token"):
                provided = v.decode("latin-1").strip()
                break

        if not provided or not hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8")):
            body = json.dumps({"detail": "Missing or invalid X-Corbase-Token."}).encode("utf-8")
            await send(
                {
                    "type": "http.response.start",
                    "status": 401,
                    "headers": [
                        (b"content-type", b"application/json"),
                        (b"content-length", str(len(body)).encode("ascii")),
                        (b"cache-control", b"no-store"),
                    ],
                }
            )
            await send({"type": "http.response.body", "body": body})
            return

        await self.app(scope, receive, send)


def resolve_static_dir() -> Optional[Path]:
    """Locate built frontend/dist static bundle if present."""
    cfg = get_settings()
    if cfg.corbase_static_dir is not None:
        cand = Path(cfg.corbase_static_dir)
        return cand if (cand / "index.html").is_file() else None

    candidates: list[Path] = []
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        candidates.append(Path(meipass) / "frontend" / "dist")
        candidates.append(Path(meipass) / "static")
    candidates.append(Path(__file__).resolve().parents[2] / "frontend" / "dist")
    candidates.append(Path(__file__).resolve().parents[1] / "static")

    for cand in candidates:
        if (cand / "index.html").is_file():
            return cand
    return None


@asynccontextmanager
async def lifespan(_: FastAPI):
    cfg = get_settings()
    migrate_configs_v1_to_v2()
    trigger_icloud_download(get_active_config_dir())
    newly_applied = run_migrations()
    init_pools()
    has_daily_analytics = False
    with open_writer_connection() as conn:
        seed_catalog(conn)
        if "003_fix_daily_agg_and_revised_samples.sql" in newly_applied:
            row = conn.execute("SELECT COUNT(*) FROM daily_analytics").fetchone()
            has_daily_analytics = bool(row and row[0] > 0)
    watcher.start()
    if "003_fix_daily_agg_and_revised_samples.sql" in newly_applied and has_daily_analytics:
        analytics_scheduler.schedule(delay_seconds=0.5)
    logger.info("Corbase backend started (TZ=%s, config=%s)", cfg.user_tz, get_athlete_config_path())
    try:
        yield
    finally:
        await watcher.stop()
        await analytics_scheduler.stop()
        if "app.ai.url_guard" in sys.modules:
            from app.ai.url_guard import close_shared_async_clients

            await close_shared_async_clients()
        close_pools()


app = FastAPI(
    title="Corbase API",
    version="2.1.1",
    lifespan=lifespan,
)

TAURI_CORS_ORIGINS: tuple[str, ...] = (
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
)

cfg = get_settings()
allowed_origins: list[str] = []
for origin in [
    *[item.strip() for item in (cfg.cors_origins or "").split(",") if item.strip()],
    *TAURI_CORS_ORIGINS,
]:
    if origin not in allowed_origins:
        allowed_origins.append(origin)

# Middleware stack (outermost added last): SecurityHeaders -> CORS -> TokenAuth -> Router
app.add_middleware(TokenAuthMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-Corbase-Token", "X-HM-Token"],
)
app.add_middleware(SecurityHeadersMiddleware)

app.include_router(categories.router)
app.include_router(summary.router)
app.include_router(sleep.router)
app.include_router(metrics.router)
app.include_router(workouts.router)
app.include_router(ingest.router)
app.include_router(ai.router)
app.include_router(config_api.router)
app.include_router(journal.router)
app.include_router(plan.router)
app.include_router(backups.router)


@app.get("/api/health", tags=["system"])
def health_check() -> dict[str, Any]:
    ai_settings = load_ai_settings()
    pool = get_ro_pool()
    with pool.connection() as conn:
        db_ok = conn.execute("SELECT 1 AS ok").fetchone()["ok"] == 1
        counts = conn.execute(
            """
            SELECT
                (SELECT COUNT(*) FROM health_samples) AS sample_rows,
                (SELECT COUNT(*) FROM workouts) AS workout_rows,
                (SELECT MAX(day) FROM daily_analytics) AS latest_analytics_day
            """
        ).fetchone()
    return {
        "status": "ok" if db_ok else "degraded",
        "db_connected": db_ok,
        "config_loaded": get_athlete_config_path().exists(),
        "gemini_configured": bool(ai_settings["api_key"]),
        "gemini_model": ai_settings["model"],
        "sample_rows": counts["sample_rows"],
        "workout_rows": counts["workout_rows"],
        "latest_analytics_day": counts["latest_analytics_day"].isoformat()
        if counts["latest_analytics_day"]
        else None,
    }


@app.api_route("/{full_path:path}", methods=["GET", "HEAD"], include_in_schema=False)
def serve_spa(full_path: str) -> FileResponse:
    """Serve built React static assets and fall back client-side routes to index.html."""
    rel_path = full_path.lstrip("/")
    if rel_path == "api" or rel_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="Not Found")

    static_dir = resolve_static_dir()
    if static_dir is None:
        raise HTTPException(status_code=404, detail="Not Found")

    static_root = static_dir.resolve()
    index_path = static_root / "index.html"

    segments = [seg for seg in rel_path.replace("\\", "/").split("/") if seg]
    if any(seg in (".", "..") or seg.startswith(".") for seg in segments):
        raise HTTPException(status_code=404, detail="Not Found")

    if not rel_path or rel_path == "index.html":
        return FileResponse(
            index_path,
            headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
        )

    candidate = (static_root / rel_path).resolve()
    if not candidate.is_relative_to(static_root):
        raise HTTPException(status_code=404, detail="Not Found")

    if candidate.is_file():
        if rel_path.startswith("assets/"):
            return FileResponse(
                candidate,
                headers={"Cache-Control": "public, max-age=31536000, immutable"},
            )
        return FileResponse(
            candidate,
            headers={"Cache-Control": "public, max-age=3600"},
        )

    if rel_path.startswith("assets/"):
        raise HTTPException(status_code=404, detail="Not Found")

    return FileResponse(
        index_path,
        headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
    )
