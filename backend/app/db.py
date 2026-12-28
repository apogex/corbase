"""Thread-safe DuckDB connection manager, SQL migration runner, and sample aggregate refresher."""

from __future__ import annotations

import json
import logging
import os
import sys
import threading
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator, Optional, Sequence

import duckdb

from app.config import get_settings

logger = logging.getLogger(__name__)

_init_lock = threading.RLock()
_write_lock = threading.RLock()
_ro_cond = threading.Condition(_init_lock)
_active_ro_cursors: int = 0
_closing_root: bool = False
_root_conn: Optional[duckdb.DuckDBPyConnection] = None
_root_db_path: Optional[Path] = None

_writer_pool: Optional[DuckDBPool] = None
_ro_pool: Optional[DuckDBPool] = None

_JSON_COLUMNS = frozenset({"readiness_reasons", "forecast_json", "stats_json", "tool_calls"})


def _resolve_migrations_dir() -> Path:
    cfg = get_settings()
    mig_dir = Path(cfg.migrations_dir)
    if mig_dir.exists():
        return mig_dir
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        bundled = Path(meipass) / "db" / "duckdb_migrations"
        if bundled.exists():
            return bundled
    repo_fallback = Path(__file__).resolve().parents[2] / "db" / "duckdb_migrations"
    if repo_fallback.exists():
        return repo_fallback
    return mig_dir


def _decode_row_dict(columns: list[str], row: tuple[Any, ...]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for col, val in zip(columns, row):
        if col in _JSON_COLUMNS and isinstance(val, str):
            try:
                val = json.loads(val)
            except (ValueError, TypeError):
                pass
        out[col] = val
    return out


def _is_tx_control(sql: str) -> bool:
    head = sql.lstrip().split(None, 1)[0].upper() if sql.strip() else ""
    return head in {"BEGIN", "COMMIT", "ROLLBACK", "CHECKPOINT", "SET", "PRAGMA"}


class DuckDBCursor:
    """Thin DB-API-like wrapper around a DuckDB cursor supporting dict rows and rowcount."""

    def __init__(self, conn: DuckDBConnection) -> None:
        self._conn = conn
        self.rowcount: int = -1

    @property
    def description(self) -> Any:
        return self._conn._raw.description

    def execute(self, sql: str, params: Any = None) -> DuckDBCursor:
        self._conn.execute(sql, params)
        self.rowcount = self._conn.rowcount
        return self

    def executemany(self, sql: str, seq_of_params: Sequence[Any]) -> DuckDBCursor:
        self._conn.executemany(sql, seq_of_params)
        self.rowcount = self._conn.rowcount
        return self

    def fetchone(self) -> Any:
        return self._conn.fetchone()

    def fetchall(self) -> list[Any]:
        return self._conn.fetchall()

    def __enter__(self) -> DuckDBCursor:
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        return None


class DuckDBConnection:
    """Thread-safe connection wrapper over a DuckDB cursor."""

    def __init__(
        self,
        raw_conn: duckdb.DuckDBPyConnection,
        *,
        dict_rows: bool = False,
        lock: Optional[threading.RLock] = None,
        autocommit: bool = False,
    ) -> None:
        self._raw = raw_conn
        self._dict_rows = dict_rows
        self._lock = lock
        self._autocommit = autocommit
        self._in_tx = False
        self.rowcount: int = -1

    @property
    def description(self) -> Any:
        return self._raw.description

    def _ensure_tx(self, sql: str) -> None:
        if not self._autocommit and not self._in_tx and not _is_tx_control(sql):
            self._raw.begin()
            self._in_tx = True

    def execute(self, sql: str, params: Any = None) -> DuckDBConnection:
        self._ensure_tx(sql)
        if params is not None and params != () and params != [] and params != {}:
            self._raw.execute(sql, params)
        else:
            self._raw.execute(sql)
        self.rowcount = self._raw.rowcount
        return self

    def executemany(self, sql: str, seq_of_params: Sequence[Any]) -> DuckDBConnection:
        if not seq_of_params:
            self.rowcount = 0
            return self
        self._ensure_tx(sql)
        self._raw.executemany(sql, seq_of_params)
        self.rowcount = self._raw.rowcount
        return self

    def fetchone(self) -> Any:
        row = self._raw.fetchone()
        if row is None or not self._dict_rows:
            return row
        cols = [d[0] for d in (self._raw.description or ())]
        return _decode_row_dict(cols, row)

    def fetchall(self) -> list[Any]:
        rows = self._raw.fetchall()
        if not self._dict_rows or not rows:
            return rows
        cols = [d[0] for d in (self._raw.description or ())]
        return [_decode_row_dict(cols, r) for r in rows]

    def cursor(self) -> DuckDBCursor:
        return DuckDBCursor(self)

    def register(self, view_name: str, python_object: Any) -> DuckDBConnection:
        self._raw.register(view_name, python_object)
        return self

    def unregister(self, view_name: str) -> DuckDBConnection:
        self._raw.unregister(view_name)
        return self

    def commit(self) -> None:
        if self._in_tx:
            self._raw.commit()
            self._in_tx = False

    def rollback(self) -> None:
        if self._in_tx:
            self._raw.rollback()
            self._in_tx = False

    def close(self) -> None:
        try:
            self._raw.close()
        finally:
            if self._lock is not None:
                self._lock.release()
                self._lock = None

    def __enter__(self) -> DuckDBConnection:
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        try:
            if exc_type is not None:
                self.rollback()
            elif self._in_tx:
                self.commit()
        finally:
            self.close()


class DuckDBPool:
    """Pool-compatible facade producing DuckDBConnection context managers."""

    def __init__(self, *, readonly: bool, dict_rows: bool = True) -> None:
        self._readonly = readonly
        self._dict_rows = dict_rows

    @contextmanager
    def connection(self) -> Iterator[DuckDBConnection]:
        if self._readonly:
            with open_ro_connection(dict_rows=self._dict_rows) as conn:
                yield conn
        else:
            with open_writer_connection(dict_rows=self._dict_rows) as conn:
                yield conn

    def close(self) -> None:
        return None


def _open_root_connection_unlocked(db_path: Path) -> duckdb.DuckDBPyConnection:
    """Open and initialize the shared root DuckDB connection. Caller must hold _ro_cond."""
    global _root_conn, _root_db_path
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = duckdb.connect(
        str(db_path),
        config={
            "enable_external_access": "false",
            "memory_limit": "2GB",
            "threads": "4",
        },
    )
    try:
        os.chmod(db_path, 0o600)
    except OSError:
        pass
    conn.execute("SET GLOBAL TimeZone = 'UTC'")
    _root_conn = conn
    _root_db_path = db_path
    return _root_conn


def _get_root_connection_unlocked() -> duckdb.DuckDBPyConnection:
    """Return or reopen the root DuckDB connection. Caller must hold _ro_cond."""
    global _root_conn, _root_db_path, _closing_root
    cfg = get_settings()
    db_path = Path(cfg.duckdb_path)
    if _root_conn is not None and _root_db_path == db_path:
        return _root_conn
    if _root_conn is not None:
        _closing_root = True
        try:
            while _active_ro_cursors > 0:
                _ro_cond.wait()
            try:
                _root_conn.execute("CHECKPOINT")
            except Exception:
                pass
            _root_conn.close()
            _root_conn = None
            _root_db_path = None
        finally:
            _closing_root = False
            _ro_cond.notify_all()
    return _open_root_connection_unlocked(db_path)


def _get_root_connection() -> duckdb.DuckDBPyConnection:
    with _ro_cond:
        while _closing_root:
            _ro_cond.wait()
        return _get_root_connection_unlocked()


@contextmanager
def open_writer_connection(
    *,
    dict_rows: bool = False,
    autocommit: bool = False,
) -> Iterator[DuckDBConnection]:
    """Open a serialized writer connection on the shared DuckDB database."""
    _write_lock.acquire()
    try:
        raw = _get_root_connection().cursor()
        conn = DuckDBConnection(
            raw,
            dict_rows=dict_rows,
            lock=_write_lock,
            autocommit=autocommit,
        )
    except BaseException:
        _write_lock.release()
        raise
    with conn:
        yield conn


@contextmanager
def open_ro_connection(*, dict_rows: bool = False) -> Iterator[DuckDBConnection]:
    """Open a read-only autocommit cursor on the shared DuckDB database."""
    global _active_ro_cursors
    with _ro_cond:
        while _closing_root:
            _ro_cond.wait()
        raw = _get_root_connection_unlocked().cursor()
        _active_ro_cursors += 1
    try:
        with DuckDBConnection(raw, dict_rows=dict_rows, lock=None, autocommit=True) as conn:
            yield conn
    finally:
        with _ro_cond:
            _active_ro_cursors -= 1
            if _active_ro_cursors == 0 and _closing_root:
                _ro_cond.notify_all()


@contextmanager
def open_ai_readonly_connection(*, dict_rows: bool = True) -> Iterator[DuckDBConnection]:
    """Open an isolated DuckDB cursor locked in a READ ONLY transaction for AI SQL.

    DuckDB 2.0.1 forbids opening a separate ``read_only=True`` connection to the same
    database file while a read-write connection is active in the same process. Running
    the query on a dedicated cursor inside ``BEGIN TRANSACTION READ ONLY`` (inheriting
    ``enable_external_access=false`` from the root connection) enforces read-only
    isolation in the DuckDB engine itself and always rolls back on exit.
    """
    global _active_ro_cursors
    with _ro_cond:
        while _closing_root:
            _ro_cond.wait()
        raw = _get_root_connection_unlocked().cursor()
        _active_ro_cursors += 1
    try:
        with DuckDBConnection(raw, dict_rows=dict_rows, lock=None, autocommit=True) as conn:
            conn.execute("BEGIN TRANSACTION READ ONLY")
            try:
                yield conn
            finally:
                try:
                    conn.execute("ROLLBACK")
                except Exception:
                    pass
    finally:
        with _ro_cond:
            _active_ro_cursors -= 1
            if _active_ro_cursors == 0 and _closing_root:
                _ro_cond.notify_all()


def init_pools() -> None:
    global _writer_pool, _ro_pool
    _get_root_connection()
    if _writer_pool is None:
        _writer_pool = DuckDBPool(readonly=False, dict_rows=True)
    if _ro_pool is None:
        _ro_pool = DuckDBPool(readonly=True, dict_rows=True)


def close_pools() -> None:
    global _writer_pool, _ro_pool, _root_conn, _root_db_path, _closing_root
    with _write_lock:
        with _ro_cond:
            _closing_root = True
            try:
                while _active_ro_cursors > 0:
                    _ro_cond.wait()
                _writer_pool = None
                _ro_pool = None
                if _root_conn is not None:
                    try:
                        _root_conn.execute("CHECKPOINT")
                    except Exception:
                        pass
                    _root_conn.close()
                    _root_conn = None
                    _root_db_path = None
            finally:
                _closing_root = False
                _ro_cond.notify_all()


def _atomic_stream_copy(src: Path, dst: Path) -> None:
    from app.fs_atomic import atomic_stream_copy

    atomic_stream_copy(src, dst, mode=0o600, chunk_bytes=1024 * 1024)


def checkpoint_and_copy(dest_path: Path) -> Path:
    """Checkpoint the live DuckDB file and atomically stream-copy it to dest_path."""
    cfg = get_settings()
    db_path = Path(cfg.duckdb_path)
    with _write_lock:
        with _init_lock:
            conn = _get_root_connection()
            conn.execute("CHECKPOINT")
            _atomic_stream_copy(db_path, dest_path)
    return dest_path


def replace_database_file(source_path: Path) -> None:
    """Safely replace the active DuckDB file with source_path and reopen connections."""
    global _writer_pool, _ro_pool, _root_conn, _root_db_path, _closing_root
    cfg = get_settings()
    db_path = Path(cfg.duckdb_path)
    with _write_lock:
        with _ro_cond:
            _closing_root = True
            try:
                while _active_ro_cursors > 0:
                    _ro_cond.wait()
                _writer_pool = None
                _ro_pool = None
                if _root_conn is not None:
                    try:
                        _root_conn.execute("CHECKPOINT")
                    except Exception:
                        pass
                    _root_conn.close()
                    _root_conn = None
                    _root_db_path = None

                for sidecar in (Path(f"{db_path}.wal"), Path(f"{db_path}.tmp")):
                    sidecar.unlink(missing_ok=True)

                _atomic_stream_copy(source_path, db_path)
                _open_root_connection_unlocked(db_path)
            finally:
                _closing_root = False
                _ro_cond.notify_all()
        run_migrations()
        init_pools()


def wipe_database_file() -> None:
    """Close, delete, and recreate an empty migrated DuckDB database file."""
    global _writer_pool, _ro_pool, _root_conn, _root_db_path, _closing_root
    cfg = get_settings()
    db_path = Path(cfg.duckdb_path)
    with _write_lock:
        with _ro_cond:
            _closing_root = True
            try:
                while _active_ro_cursors > 0:
                    _ro_cond.wait()
                _writer_pool = None
                _ro_pool = None
                if _root_conn is not None:
                    try:
                        _root_conn.close()
                    except Exception:
                        pass
                    _root_conn = None
                    _root_db_path = None

                for target in (db_path, Path(f"{db_path}.wal"), Path(f"{db_path}.tmp")):
                    target.unlink(missing_ok=True)

                _open_root_connection_unlocked(db_path)
            finally:
                _closing_root = False
                _ro_cond.notify_all()
        run_migrations()
        init_pools()


def get_writer_pool() -> DuckDBPool:
    if _writer_pool is None:
        init_pools()
    assert _writer_pool is not None
    return _writer_pool


def get_ro_pool() -> DuckDBPool:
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


def run_migrations() -> list[str]:
    """Apply all SQL migrations in migrations_dir in lexical order (idempotent)."""
    newly_applied: list[str] = []
    mig_dir = _resolve_migrations_dir()
    if not mig_dir.exists():
        logger.warning("Migrations directory %s does not exist", mig_dir)
        return newly_applied

    files = sorted(mig_dir.glob("*.sql"))
    if not files:
        return newly_applied

    with open_writer_connection(autocommit=False) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
                filename TEXT PRIMARY KEY,
                applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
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
                "INSERT INTO schema_migrations (filename) VALUES (?) ON CONFLICT (filename) DO NOTHING",
                (path.name,),
            )
            newly_applied.append(path.name)
            logger.info("Applied migration %s", path.name)
        conn.execute(
            "ALTER TABLE daily_analytics ADD COLUMN IF NOT EXISTS sleep_nap_min DOUBLE"
        )
        conn.commit()
    return newly_applied


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


_LOCAL_DAY_BUCKET_SQL = (
    "date_trunc('day', (start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT))) AT TIME ZONE 'UTC'"
)


def refresh_sample_aggregates(
    conn: DuckDBConnection,
    start_at: Optional[datetime] = None,
    end_at: Optional[datetime] = None,
) -> None:
    """Recompute samples_daily (local calendar day) and samples_hourly (UTC) aggregates."""
    if start_at is None or end_at is None:
        conn.execute("TRUNCATE TABLE samples_daily")
        conn.execute(
            f"""
            INSERT INTO samples_daily (bucket, metric_code, avg_val, min_val, max_val, sum_val, sample_count)
            SELECT
                {_LOCAL_DAY_BUCKET_SQL} AS bucket,
                metric_code,
                AVG(value_num) AS avg_val,
                MIN(value_num) AS min_val,
                MAX(value_num) AS max_val,
                SUM(value_num) AS sum_val,
                COUNT(*) AS sample_count
            FROM health_samples
            WHERE value_num IS NOT NULL
            GROUP BY 1, 2
            """
        )
        conn.execute("DELETE FROM samples_hourly")
        conn.execute(
            """
            INSERT INTO samples_hourly (bucket, metric_code, avg_val, min_val, max_val, sum_val, sample_count)
            SELECT
                time_bucket(INTERVAL '1 hour', start_at) AS bucket,
                metric_code,
                AVG(value_num) AS avg_val,
                MIN(value_num) AS min_val,
                MAX(value_num) AS max_val,
                SUM(value_num) AS sum_val,
                COUNT(*) AS sample_count
            FROM health_samples
            WHERE value_num IS NOT NULL
            GROUP BY 1, 2
            """
        )
        return

    s_utc = _as_utc(start_at)
    e_utc = _as_utc(end_at)
    if e_utc < s_utc:
        s_utc, e_utc = e_utc, s_utc

    # Expand local-day bucket window by ±1 day to cover UTC-12 .. UTC+14 offsets safely.
    d_start = s_utc.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=1)
    d_end = e_utc.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=2)
    scan_start = d_start - timedelta(days=1)
    scan_end = d_end + timedelta(days=1)
    conn.execute(
        "DELETE FROM samples_daily WHERE bucket >= ? AND bucket < ?",
        (d_start, d_end),
    )
    conn.execute(
        f"""
        INSERT INTO samples_daily (bucket, metric_code, avg_val, min_val, max_val, sum_val, sample_count)
        SELECT
            {_LOCAL_DAY_BUCKET_SQL} AS bucket,
            metric_code,
            AVG(value_num) AS avg_val,
            MIN(value_num) AS min_val,
            MAX(value_num) AS max_val,
            SUM(value_num) AS sum_val,
            COUNT(*) AS sample_count
        FROM health_samples
        WHERE value_num IS NOT NULL
          AND start_at >= ?
          AND start_at < ?
          AND {_LOCAL_DAY_BUCKET_SQL} >= ?
          AND {_LOCAL_DAY_BUCKET_SQL} < ?
        GROUP BY 1, 2
        """,
        (scan_start, scan_end, d_start, d_end),
    )

    h_start = s_utc.replace(minute=0, second=0, microsecond=0)
    h_end = e_utc.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    conn.execute(
        "DELETE FROM samples_hourly WHERE bucket >= ? AND bucket < ?",
        (h_start, h_end),
    )
    conn.execute(
        """
        INSERT INTO samples_hourly (bucket, metric_code, avg_val, min_val, max_val, sum_val, sample_count)
        SELECT
            time_bucket(INTERVAL '1 hour', start_at) AS bucket,
            metric_code,
            AVG(value_num) AS avg_val,
            MIN(value_num) AS min_val,
            MAX(value_num) AS max_val,
            SUM(value_num) AS sum_val,
            COUNT(*) AS sample_count
        FROM health_samples
        WHERE value_num IS NOT NULL
          AND start_at >= ?
          AND start_at < ?
        GROUP BY 1, 2
        """,
        (h_start, h_end),
    )


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    run_migrations()
