"""Concurrency and config tests for app.db RO-cursor draining and migrations."""

from __future__ import annotations

import threading
import time
from pathlib import Path

from app import db
from app.config import get_settings


def test_duckdb_root_config_limits_and_migration():
    with db.open_ro_connection() as conn:
        ext = conn.execute("SELECT current_setting('enable_external_access')").fetchone()[0]
        mem = conn.execute("SELECT current_setting('memory_limit')").fetchone()[0]
        threads = conn.execute("SELECT current_setting('threads')").fetchone()[0]
        applied = {
            row[0] for row in conn.execute("SELECT filename FROM schema_migrations").fetchall()
        }
        cols = {
            row[1] for row in conn.execute("PRAGMA table_info('daily_analytics')").fetchall()
        }

    assert ext is False
    assert mem  # e.g. '1.8 GiB' / '2.0 GiB' depending on DuckDB display formatting
    assert int(threads) == 4
    assert "002_sleep_nap_min.sql" in applied
    assert "sleep_nap_min" in cols

    # Re-running migrations is idempotent
    db.run_migrations()


def test_close_pools_drains_active_ro_cursor_before_closing():
    entered = threading.Event()
    release_ro = threading.Event()
    close_started = threading.Event()
    close_finished = threading.Event()
    ro_errors: list[BaseException] = []
    close_errors: list[BaseException] = []

    def ro_worker() -> None:
        try:
            with db.open_ro_connection() as conn:
                entered.set()
                assert release_ro.wait(timeout=5.0)
                val = conn.execute("SELECT 42").fetchone()[0]
                assert val == 42
        except BaseException as exc:
            ro_errors.append(exc)

    def closer_worker() -> None:
        try:
            close_started.set()
            db.close_pools()
        except BaseException as exc:
            close_errors.append(exc)
        finally:
            close_finished.set()

    t_ro = threading.Thread(target=ro_worker)
    t_ro.start()
    assert entered.wait(timeout=5.0)

    t_close = threading.Thread(target=closer_worker)
    t_close.start()
    assert close_started.wait(timeout=5.0)
    time.sleep(0.15)
    # close_pools must still be waiting for the active RO cursor to finish
    assert not close_finished.is_set()

    release_ro.set()
    t_ro.join(timeout=5.0)
    t_close.join(timeout=5.0)

    assert not ro_errors
    assert not close_errors
    assert close_finished.is_set()

    # Reopen cleanly and verify queries still work
    db.init_pools()
    with db.open_ro_connection() as conn:
        assert conn.execute("SELECT 1").fetchone()[0] == 1


def test_ai_readonly_cursor_drains_before_replace_and_wipe(tmp_path: Path):
    cfg = get_settings()
    orig_db_path = cfg.duckdb_path
    test_db = tmp_path / "drain_test.duckdb"
    cfg.duckdb_path = test_db
    try:
        db.close_pools()
        db.run_migrations()
        db.init_pools()

        entered = threading.Event()
        release_ai = threading.Event()
        wipe_finished = threading.Event()
        ai_errors: list[BaseException] = []
        new_reader_ok = threading.Event()

        def ai_worker() -> None:
            try:
                with db.open_ai_readonly_connection() as conn:
                    entered.set()
                    assert release_ai.wait(timeout=5.0)
                    row = conn.execute("SELECT 7 AS v").fetchone()
                    assert row["v"] == 7
            except BaseException as exc:
                ai_errors.append(exc)

        def wiper_worker() -> None:
            db.wipe_database_file()
            wipe_finished.set()

        def queued_reader() -> None:
            with db.open_ro_connection() as conn:
                if conn.execute("SELECT 9").fetchone()[0] == 9:
                    new_reader_ok.set()

        t_ai = threading.Thread(target=ai_worker)
        t_ai.start()
        assert entered.wait(timeout=5.0)

        t_wipe = threading.Thread(target=wiper_worker)
        t_wipe.start()
        time.sleep(0.1)
        assert not wipe_finished.is_set()

        t_reader = threading.Thread(target=queued_reader)
        t_reader.start()
        time.sleep(0.1)
        assert not new_reader_ok.is_set()

        release_ai.set()
        t_ai.join(timeout=5.0)
        t_wipe.join(timeout=5.0)
        t_reader.join(timeout=5.0)

        assert not ai_errors
        assert wipe_finished.is_set()
        assert new_reader_ok.is_set()
    finally:
        cfg.duckdb_path = orig_db_path
        db.close_pools()
        db.init_pools()
