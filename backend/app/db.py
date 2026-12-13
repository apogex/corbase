"""Database connection pools and idempotent SQL migration runner."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Optional

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from app.config import get_settings

logger = logging.getLogger(__name__)

_writer_pool: Optional[ConnectionPool] = None
_ro_pool: Optional[ConnectionPool] = None


def init_pools() -> None:
    global _writer_pool, _ro_pool
    cfg = get_settings()
    if _writer_pool is None:
        _writer_pool = ConnectionPool(
            cfg.database_writer_url,
            min_size=1,
            max_size=8,
            kwargs={"row_factory": dict_row},
            open=True,
        )
    if _ro_pool is None:
        _ro_pool = ConnectionPool(
            cfg.database_ro_url,
            min_size=1,
            max_size=8,
            kwargs={"row_factory": dict_row},
            open=True,
        )


def close_pools() -> None:
    global _writer_pool, _ro_pool
    if _writer_pool is not None:
        _writer_pool.close()
        _writer_pool = None
    if _ro_pool is not None:
        _ro_pool.close()
        _ro_pool = None


def get_writer_pool() -> ConnectionPool:
    if _writer_pool is None:
        init_pools()
    assert _writer_pool is not None
    return _writer_pool


def get_ro_pool() -> ConnectionPool:
    if _ro_pool is None:
        init_pools()
    assert _ro_pool is not None
    return _ro_pool


def _split_sql_statements(sql: str) -> list[str]:
    """Split SQL text on semicolons while stripping '--' comments and blank statements."""
    cleaned_lines = []
    for line in sql.splitlines():
        stripped = line.lstrip()
        if stripped.startswith("--"):
            continue
        cleaned_lines.append(line)
    body = "\n".join(cleaned_lines)
    return [stmt.strip() for stmt in body.split(";") if stmt.strip()]


def run_migrations() -> None:
    """Apply all SQL migrations in migrations_dir in lexical order (idempotent)."""
    cfg = get_settings()
    mig_dir = Path(cfg.migrations_dir)
    if not mig_dir.exists():
        logger.warning("Migrations directory %s does not exist", mig_dir)
        return

    files = sorted(mig_dir.glob("*.sql"))
    if not files:
        return

    with psycopg.connect(cfg.database_admin_url, autocommit=True) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
                filename TEXT PRIMARY KEY,
                applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            """
        )
        applied = {
            row[0]
            for row in conn.execute("SELECT filename FROM schema_migrations").fetchall()
        }
        for path in files:
            if path.name in applied:
                continue
            logger.info("Applying migration %s ...", path.name)
            sql = path.read_text(encoding="utf-8")
            for stmt in _split_sql_statements(sql):
                conn.execute(stmt)
            conn.execute(
                "INSERT INTO schema_migrations (filename) VALUES (%s) ON CONFLICT DO NOTHING",
                (path.name,),
            )
            logger.info("Applied migration %s", path.name)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    run_migrations()
