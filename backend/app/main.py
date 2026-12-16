"""FastAPI application entrypoint, startup migrations, catalog seeding, and inbox watcher."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import Any

import psycopg
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.analytics.scheduler import analytics_scheduler
from app.catalog.seed import seed_catalog
from app.config import get_settings
from app.db import close_pools, get_ro_pool, init_pools, run_migrations
from app.ingest.watcher import watcher
from app.routers import ai, categories, config_api, ingest, journal, metrics, plan, summary, workouts
from app.storage import get_athlete_config_path

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_: FastAPI):
    cfg = get_settings()
    run_migrations()
    init_pools()
    with psycopg.connect(cfg.database_writer_url) as conn:
        seed_catalog(conn)
    watcher.start()
    logger.info("Health Monitor backend started (TZ=%s, config=%s)", cfg.user_tz, get_athlete_config_path())
    try:
        yield
    finally:
        await watcher.stop()
        await analytics_scheduler.stop()
        close_pools()


app = FastAPI(
    title="Health Monitor API",
    version="1.0.0",
    lifespan=lifespan,
)

cfg = get_settings()
allowed_origins = [
    origin.strip()
    for origin in (cfg.cors_origins or "").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type"],
)

app.include_router(categories.router)
app.include_router(summary.router)
app.include_router(metrics.router)
app.include_router(workouts.router)
app.include_router(ingest.router)
app.include_router(ai.router)
app.include_router(config_api.router)
app.include_router(journal.router)
app.include_router(plan.router)


@app.get("/api/health", tags=["system"])
def health_check() -> dict[str, Any]:
    cfg = get_settings()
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
        "gemini_configured": bool(cfg.gemini_api_key.strip()),
        "gemini_model": cfg.gemini_model,
        "sample_rows": counts["sample_rows"],
        "workout_rows": counts["workout_rows"],
        "latest_analytics_day": counts["latest_analytics_day"].isoformat()
        if counts["latest_analytics_day"]
        else None,
    }
