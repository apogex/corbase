"""Regression tests for BUG-10: local-day samples_daily bucketing and daily-revised metric reconciliation."""

from __future__ import annotations

import io
import json
import zipfile
from datetime import date, datetime, timezone
from pathlib import Path

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.analytics.engine.recovery import compute_daily_rhr_features
from app.config import get_settings
from app.db import (
    _LOCAL_DAY_BUCKET_SQL,
    _split_sql_statements,
    open_ro_connection,
    open_writer_connection,
    refresh_sample_aggregates,
)
from app.ingest.corbase_zip import ingest_corbase_zip_bytes
from app.ingest.normalize import make_value_key
from app.main import app


def _build_corbase_zip(
    samples_rows: list[tuple[str, str, str, str, str, str, str, str]],
    *,
    exported_at: str = "2026-12-28T15:00:00+01:00",
) -> bytes:
    buf = io.BytesIO()
    manifest = {
        "format": "corbase-ios",
        "schema_version": 1,
        "app_version": "1.0.0",
        "exported_at": exported_at,
        "range_start": "2026-12-27T00:00:00+01:00",
        "range_end": "2026-12-28T15:00:00+01:00",
        "device_tz": "Europe/Warsaw",
        "counts": {
            "samples": len(samples_rows),
            "sleep": 0,
            "workouts": 0,
            "activity_summaries": 0,
            "routes": 0,
        },
    }
    csv_lines = ["metric_code,start_at,end_at,value_num,value_text,unit,source_name,device"]
    for row in samples_rows:
        csv_lines.append(",".join(row))
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("manifest.json", json.dumps(manifest))
        zf.writestr("samples.csv", "\n".join(csv_lines) + "\n")
    return buf.getvalue()


def _cleanup_test_rows(codes: tuple[str, ...], start_iso: str) -> None:
    with open_writer_connection() as conn:
        placeholders = ", ".join(["?"] * len(codes))
        conn.execute(
            f"DELETE FROM health_samples WHERE metric_code IN ({placeholders}) AND start_at >= CAST(? AS TIMESTAMPTZ)",
            (*codes, start_iso),
        )
        conn.execute(
            f"DELETE FROM samples_daily WHERE metric_code IN ({placeholders}) AND bucket >= CAST(? AS TIMESTAMPTZ)",
            (*codes, start_iso),
        )
        conn.execute(
            f"DELETE FROM samples_hourly WHERE metric_code IN ({placeholders}) AND bucket >= CAST(? AS TIMESTAMPTZ)",
            (*codes, start_iso),
        )
        conn.execute("DELETE FROM ingest_log WHERE filename LIKE 'bug10_%'")
        conn.commit()


def test_samples_daily_local_day_bucketing_positive_zero_negative_tz(monkeypatch: pytest.MonkeyPatch) -> None:
    """Midnight +01:00 and late-evening -05:00 samples must land on their local calendar day."""
    rhr_code = "HKQuantityTypeIdentifierRestingHeartRate"
    hr_code = "HKQuantityTypeIdentifierHeartRate"
    _cleanup_test_rows((rhr_code, hr_code), "2026-12-20T00:00:00+00:00")

    try:
        # 1) 2026-12-28 00:02:44+01:00 == 2026-12-27 23:02:44 UTC (must bucket into 2026-12-28)
        rhr_warsaw_utc = datetime(2026, 12, 27, 23, 2, 44, tzinfo=timezone.utc)
        # 2) 2026-12-28 22:30:00-05:00 == 2026-12-29 03:30:00 UTC (must bucket into 2026-12-28)
        hr_ny_utc = datetime(2026, 12, 29, 3, 30, 0, tzinfo=timezone.utc)
        # 3) 2026-12-28 12:00:00+00:00 (must bucket into 2026-12-28)
        hr_utc = datetime(2026, 12, 28, 12, 0, 0, tzinfo=timezone.utc)

        with open_writer_connection() as conn:
            conn.executemany(
                """
                INSERT INTO health_samples (
                    metric_code, start_at, end_at, value_num, value_text,
                    value_key, unit, source_name, device, tz_offset_min, ingest_id
                ) VALUES (?, ?, ?, ?, '', ?, ?, 'Bug10Watch', NULL, ?, NULL)
                """,
                [
                    (rhr_code, rhr_warsaw_utc, rhr_warsaw_utc, 72.0, make_value_key(72.0, ""), "bpm", 60),
                    (hr_code, hr_ny_utc, hr_ny_utc, 64.0, make_value_key(64.0, ""), "bpm", -300),
                    (hr_code, hr_utc, hr_utc, 80.0, make_value_key(80.0, ""), "bpm", 0),
                ],
            )
            # Test windowed refresh first
            refresh_sample_aggregates(conn, rhr_warsaw_utc, hr_ny_utc)
            conn.commit()

        with open_ro_connection() as conn:
            rhr_days = conn.execute(
                "SELECT bucket::date, avg_val FROM samples_daily WHERE metric_code = ? AND bucket >= TIMESTAMPTZ '2026-12-20 00:00:00+00'",
                (rhr_code,),
            ).fetchall()
            assert rhr_days == [(date(2026, 12, 28), 72.0)]

            hr_days = conn.execute(
                "SELECT bucket::date, avg_val, sample_count FROM samples_daily WHERE metric_code = ? AND bucket >= TIMESTAMPTZ '2026-12-20 00:00:00+00'",
                (hr_code,),
            ).fetchall()
            assert hr_days == [(date(2026, 12, 28), 72.0, 2)]

        # Also test full refresh produces the exact same buckets
        with open_writer_connection() as conn:
            refresh_sample_aggregates(conn)
            conn.commit()
        with open_ro_connection() as conn:
            rhr_days_full = conn.execute(
                "SELECT bucket::date, avg_val FROM samples_daily WHERE metric_code = ? AND bucket >= TIMESTAMPTZ '2026-12-20 00:00:00+00'",
                (rhr_code,),
            ).fetchall()
            assert rhr_days_full == [(date(2026, 12, 28), 72.0)]

        # Verify API endpoint returns 2026-12-28 under both positive and negative user_tz
        cfg = get_settings()
        client = TestClient(app)
        for tz_name in ("Europe/Warsaw", "America/New_York", "UTC"):
            monkeypatch.setattr(cfg, "user_tz", tz_name)
            resp = client.get("/api/metrics/resting-heart-rate/series?range=1W&end=2026-12-28")
            assert resp.status_code == 200
            points = resp.json()["series"]
            assert any(p["t"] == "2026-12-28" and p["value"] == 72.0 for p in points), (
                f"Expected 2026-12-28 = 72.0 under user_tz={tz_name}, got {points}"
            )
    finally:
        _cleanup_test_rows((rhr_code, hr_code), "2026-12-20T00:00:00+00:00")


def test_corbase_zip_reconciles_daily_revised_rhr_and_walking_hr() -> None:
    """Newer end_at replaces stale RHR/WalkingHR revision; older revision never downgrades."""
    rhr_code = "HKQuantityTypeIdentifierRestingHeartRate"
    whr_code = "HKQuantityTypeIdentifierWalkingHeartRateAverage"
    _cleanup_test_rows((rhr_code, whr_code), "2026-12-20T00:00:00+00:00")

    try:
        zip_rev1 = _build_corbase_zip([
            (rhr_code, "2026-12-28T00:02:44+01:00", "2026-12-28T08:15:07+01:00", "68", "", "bpm", "WatchA", ""),
            (whr_code, "2026-12-28T00:02:44+01:00", "2026-12-28T09:00:00+01:00", "92", "", "bpm", "WatchA", ""),
            # Separate source must stay independent
            (rhr_code, "2026-12-28T00:02:44+01:00", "2026-12-28T08:00:00+01:00", "65", "", "bpm", "WatchB", ""),
        ])
        res1 = ingest_corbase_zip_bytes(zip_rev1, "bug10_rev1.zip")
        assert res1["rows_inserted"] == 3

        # Revision 2 advances end_at and updates values for WatchA
        zip_rev2 = _build_corbase_zip([
            (rhr_code, "2026-12-28T00:02:44+01:00", "2026-12-28T13:12:44+01:00", "72", "", "bpm", "WatchA", ""),
            (whr_code, "2026-12-28T00:02:44+01:00", "2026-12-28T13:31:02+01:00", "99", "", "bpm", "WatchA", ""),
        ])
        res2 = ingest_corbase_zip_bytes(zip_rev2, "bug10_rev2.zip")
        assert res2["rows_inserted"] == 2

        with open_ro_connection() as conn:
            watch_a_rhr = conn.execute(
                """
                SELECT value_num, end_at
                FROM health_samples
                WHERE metric_code = ? AND source_name = 'WatchA'
                  AND start_at >= TIMESTAMPTZ '2026-12-20 00:00:00+00'
                """,
                (rhr_code,),
            ).fetchall()
            assert len(watch_a_rhr) == 1
            assert watch_a_rhr[0][0] == 72.0

            watch_a_whr = conn.execute(
                """
                SELECT value_num
                FROM health_samples
                WHERE metric_code = ? AND source_name = 'WatchA'
                  AND start_at >= TIMESTAMPTZ '2026-12-20 00:00:00+00'
                """,
                (whr_code,),
            ).fetchall()
            assert watch_a_whr == [(99.0,)]

            watch_b_rhr = conn.execute(
                """
                SELECT value_num
                FROM health_samples
                WHERE metric_code = ? AND source_name = 'WatchB'
                  AND start_at >= TIMESTAMPTZ '2026-12-20 00:00:00+00'
                """,
                (rhr_code,),
            ).fetchall()
            assert watch_b_rhr == [(65.0,)]

            sd_whr = conn.execute(
                """
                SELECT bucket::date, avg_val, sample_count
                FROM samples_daily
                WHERE metric_code = ? AND bucket >= TIMESTAMPTZ '2026-12-20 00:00:00+00'
                """,
                (whr_code,),
            ).fetchall()
            assert sd_whr == [(date(2026, 12, 28), 99.0, 1)]

        # Older revision arriving late (different filename/sha) must NOT downgrade 72 -> 68
        zip_stale = _build_corbase_zip([
            (rhr_code, "2026-12-28T00:02:44+01:00", "2026-12-28T07:00:00+01:00", "68", "", "bpm", "WatchA", ""),
            (whr_code, "2026-12-28T00:02:44+01:00", "2026-12-28T07:00:00+01:00", "85", "", "bpm", "WatchA", ""),
        ])
        res_stale = ingest_corbase_zip_bytes(zip_stale, "bug10_stale.zip")
        assert res_stale["rows_inserted"] == 0

        # Exact same rev2 with a new sha256 (different exported_at) must be 100% idempotent
        zip_dup = _build_corbase_zip(
            [
                (rhr_code, "2026-12-28T00:02:44+01:00", "2026-12-28T13:12:44+01:00", "72", "", "bpm", "WatchA", ""),
                (whr_code, "2026-12-28T00:02:44+01:00", "2026-12-28T13:31:02+01:00", "99", "", "bpm", "WatchA", ""),
            ],
            exported_at="2026-12-28T15:05:00+01:00",
        )
        res_dup = ingest_corbase_zip_bytes(zip_dup, "bug10_dup.zip")
        assert res_dup["rows_inserted"] == 0

        with open_ro_connection() as conn:
            final_rhr = conn.execute(
                """
                SELECT value_num FROM health_samples
                WHERE metric_code = ? AND source_name = 'WatchA'
                  AND start_at >= TIMESTAMPTZ '2026-12-20 00:00:00+00'
                """,
                (rhr_code,),
            ).fetchall()
            assert final_rhr == [(72.0,)]
    finally:
        _cleanup_test_rows((rhr_code, whr_code), "2026-12-20T00:00:00+00:00")


def test_compute_daily_rhr_features_picks_latest_end_revision() -> None:
    df = pd.DataFrame([
        {
            "date": pd.Timestamp("2026-12-28 00:02:44"),
            "end": pd.Timestamp("2026-12-28 08:15:07"),
            "type": "RestingHR",
            "value_num": 68.0,
        },
        {
            "date": pd.Timestamp("2026-12-28 00:02:44"),
            "end": pd.Timestamp("2026-12-28 13:12:44"),
            "type": "RestingHR",
            "value_num": 72.0,
        },
        {
            "date": pd.Timestamp("2026-12-27 00:01:58"),
            "end": pd.Timestamp("2026-12-27 22:25:26"),
            "type": "RestingHR",
            "value_num": 66.0,
        },
        {
            "date": pd.Timestamp("2026-12-27 00:01:58"),
            "end": pd.Timestamp("2026-12-27 08:22:24"),
            "type": "RestingHR",
            "value_num": 64.0,
        },
    ])
    out = compute_daily_rhr_features(df)
    by_day = dict(zip(out["day"], out["rhr"]))
    assert by_day[date(2026, 12, 27)] == 66.0
    assert by_day[date(2026, 12, 28)] == 72.0


def test_migration_003_dedups_revised_rows_and_rebuilds_local_day_samples_daily() -> None:
    rhr_code = "HKQuantityTypeIdentifierRestingHeartRate"
    whr_code = "HKQuantityTypeIdentifierWalkingHeartRateAverage"
    mig_path = (
        Path(__file__).resolve().parents[1]
        / "db"
        / "duckdb_migrations"
        / "003_fix_daily_agg_and_revised_samples.sql"
    )
    assert mig_path.is_file()

    _cleanup_test_rows((rhr_code, whr_code), "2026-12-20T00:00:00+00:00")
    try:
        s_utc = datetime(2026, 12, 27, 23, 2, 44, tzinfo=timezone.utc)
        e1_utc = datetime(2026, 12, 28, 7, 15, 7, tzinfo=timezone.utc)
        e2_utc = datetime(2026, 12, 28, 12, 12, 44, tzinfo=timezone.utc)

        with open_writer_connection() as conn:
            conn.executemany(
                """
                INSERT INTO health_samples (
                    metric_code, start_at, end_at, value_num, value_text,
                    value_key, unit, source_name, device, tz_offset_min, ingest_id
                ) VALUES (?, ?, ?, ?, '', ?, 'bpm', 'MigWatch', NULL, 60, ?)
                """,
                [
                    (rhr_code, s_utc, e1_utc, 68.0, "n:68", 10),
                    (rhr_code, s_utc, e2_utc, 72.0, "n:72", 11),
                    (whr_code, s_utc, e1_utc, 90.0, "n:90", 10),
                    (whr_code, s_utc, e2_utc, 99.0, "n:99", 11),
                ],
            )
            sql = mig_path.read_text(encoding="utf-8")
            for stmt in _split_sql_statements(sql):
                conn.execute(stmt)
            conn.commit()

        with open_ro_connection() as conn:
            rhr_rows = conn.execute(
                "SELECT value_num, end_at FROM health_samples WHERE metric_code = ? AND source_name = 'MigWatch'",
                (rhr_code,),
            ).fetchall()
            assert len(rhr_rows) == 1 and rhr_rows[0][0] == 72.0

            whr_rows = conn.execute(
                "SELECT value_num FROM health_samples WHERE metric_code = ? AND source_name = 'MigWatch'",
                (whr_code,),
            ).fetchall()
            assert whr_rows == [(99.0,)]

            sd_rhr = conn.execute(
                "SELECT bucket::date, avg_val, sample_count FROM samples_daily WHERE metric_code = ? AND bucket >= TIMESTAMPTZ '2026-12-20 00:00:00+00'",
                (rhr_code,),
            ).fetchall()
            assert sd_rhr == [(date(2026, 12, 28), 72.0, 1)]
    finally:
        _cleanup_test_rows((rhr_code, whr_code), "2026-12-20T00:00:00+00:00")
        with open_writer_connection() as conn:
            refresh_sample_aggregates(conn)
            conn.commit()


def test_samples_daily_extreme_tz_offsets_and_session_tz_invariance() -> None:
    """Offsets -300, +840, -720 must bucket identically even when session TimeZone is non-UTC."""
    import duckdb

    mem = duckdb.connect(":memory:")
    try:
        mem.execute("SET TimeZone = 'Europe/Warsaw'")
        mem.execute(
            """
            CREATE TABLE health_samples (
                metric_code TEXT NOT NULL,
                start_at TIMESTAMPTZ NOT NULL,
                end_at TIMESTAMPTZ NOT NULL,
                value_num DOUBLE,
                value_text TEXT NOT NULL DEFAULT '',
                value_key TEXT NOT NULL,
                unit TEXT NOT NULL DEFAULT '',
                source_name TEXT NOT NULL DEFAULT '',
                device TEXT,
                tz_offset_min SMALLINT NOT NULL DEFAULT 0,
                ingest_id BIGINT
            );
            CREATE TABLE samples_daily (
                bucket TIMESTAMPTZ NOT NULL,
                metric_code TEXT NOT NULL,
                avg_val DOUBLE,
                min_val DOUBLE,
                max_val DOUBLE,
                sum_val DOUBLE,
                sample_count BIGINT,
                PRIMARY KEY (bucket, metric_code)
            );
            """
        )
        # All three instants fall on local calendar day 2026-12-28:
        # 1) 2026-12-28 22:30:00-05:00 == 2026-12-29 03:30:00 UTC (tz -300)
        # 2) 2026-12-28 00:30:00+14:00 == 2026-12-27 10:30:00 UTC (tz +840)
        # 3) 2026-12-28 23:30:00-12:00 == 2026-12-29 11:30:00 UTC (tz -720)
        mem.executemany(
            """
            INSERT INTO health_samples (
                metric_code, start_at, end_at, value_num, value_text,
                value_key, unit, source_name, device, tz_offset_min, ingest_id
            ) VALUES (?, ?, ?, ?, '', ?, 'bpm', 'ExtWatch', NULL, ?, 1)
            """,
            [
                ("HKQuantityTypeIdentifierHeartRate", datetime(2026, 12, 29, 3, 30, tzinfo=timezone.utc), datetime(2026, 12, 29, 3, 30, tzinfo=timezone.utc), 60.0, "n:60", -300),
                ("HKQuantityTypeIdentifierHeartRate", datetime(2026, 12, 27, 10, 30, tzinfo=timezone.utc), datetime(2026, 12, 27, 10, 30, tzinfo=timezone.utc), 70.0, "n:70", 840),
                ("HKQuantityTypeIdentifierHeartRate", datetime(2026, 12, 29, 11, 30, tzinfo=timezone.utc), datetime(2026, 12, 29, 11, 30, tzinfo=timezone.utc), 80.0, "n:80", -720),
            ],
        )

        # Verify _LOCAL_DAY_BUCKET_SQL expression directly under Europe/Warsaw session TZ
        expr_rows = mem.execute(
            f"SELECT epoch_ms({_LOCAL_DAY_BUCKET_SQL}), value_num FROM health_samples ORDER BY value_num"
        ).fetchall()
        expected_epoch_ms = int(datetime(2026, 12, 28, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)
        assert [r[0] for r in expr_rows] == [expected_epoch_ms] * 3

        # Verify full migration 003 SQL produces the exact same UTC midnight bucket under Europe/Warsaw
        mig_path = (
            Path(__file__).resolve().parents[1]
            / "db"
            / "duckdb_migrations"
            / "003_fix_daily_agg_and_revised_samples.sql"
        )
        for stmt in _split_sql_statements(mig_path.read_text(encoding="utf-8")):
            mem.execute(stmt)

        sd_rows = mem.execute(
            "SELECT epoch_ms(bucket), avg_val, sample_count FROM samples_daily"
        ).fetchall()
        assert sd_rows == [(expected_epoch_ms, 70.0, 3)]
    finally:
        mem.close()


def test_numeric_tie_breaker_equal_end_at_picks_100_over_99() -> None:
    """When end_at is equal, 100 must beat 99 (numeric, not lexicographical 'n:99' > 'n:100')."""
    whr_code = "HKQuantityTypeIdentifierWalkingHeartRateAverage"
    rhr_code = "HKQuantityTypeIdentifierRestingHeartRate"
    _cleanup_test_rows((rhr_code, whr_code), "2026-12-20T00:00:00+00:00")

    try:
        # 1) Corbase ZIP reconciliation path (incoming batch has both 100 and 99 at same end_at)
        zip_tie = _build_corbase_zip([
            (whr_code, "2026-12-28T00:02:44+01:00", "2026-12-28T13:31:02+01:00", "100", "", "bpm", "TieWatch", ""),
            (whr_code, "2026-12-28T00:02:44+01:00", "2026-12-28T13:31:02+01:00", "99", "", "bpm", "TieWatch", ""),
        ])
        res = ingest_corbase_zip_bytes(zip_tie, "bug10_tie.zip")
        assert res["rows_inserted"] == 1

        with open_ro_connection() as conn:
            rows = conn.execute(
                """
                SELECT value_num FROM health_samples
                WHERE metric_code = ? AND source_name = 'TieWatch'
                  AND start_at >= TIMESTAMPTZ '2026-12-20 00:00:00+00'
                """,
                (whr_code,),
            ).fetchall()
            assert rows == [(100.0,)]

        # 2) Reverse order (99 then 100) in incoming batch
        zip_tie_rev = _build_corbase_zip([
            (rhr_code, "2026-12-28T00:02:44+01:00", "2026-12-28T13:31:02+01:00", "99", "", "bpm", "TieWatch", ""),
            (rhr_code, "2026-12-28T00:02:44+01:00", "2026-12-28T13:31:02+01:00", "100", "", "bpm", "TieWatch", ""),
        ])
        ingest_corbase_zip_bytes(zip_tie_rev, "bug10_tie_rev.zip")
        with open_ro_connection() as conn:
            rows_rhr = conn.execute(
                """
                SELECT value_num FROM health_samples
                WHERE metric_code = ? AND source_name = 'TieWatch'
                  AND start_at >= TIMESTAMPTZ '2026-12-20 00:00:00+00'
                """,
                (rhr_code,),
            ).fetchall()
            assert rows_rhr == [(100.0,)]

        # 3) Analytics compute_daily_rhr_features deterministic numeric tie-breaker
        df = pd.DataFrame([
            {
                "date": pd.Timestamp("2026-12-28 00:02:44"),
                "end": pd.Timestamp("2026-12-28 13:31:02"),
                "type": "RestingHR",
                "value_num": 100.0,
            },
            {
                "date": pd.Timestamp("2026-12-28 00:02:44"),
                "end": pd.Timestamp("2026-12-28 13:31:02"),
                "type": "RestingHR",
                "value_num": 99.0,
            },
        ])
        out = compute_daily_rhr_features(df)
        assert dict(zip(out["day"], out["rhr"]))[date(2026, 12, 28)] == 100.0

        # 4) Migration 003 tie-breaker (99 vs 100 with identical end_at & ingest_id)
        #    and skipping clean (non-duplicate) rows
        s_utc = datetime(2026, 12, 27, 23, 2, 44, tzinfo=timezone.utc)
        e_utc = datetime(2026, 12, 28, 12, 31, 2, tzinfo=timezone.utc)
        with open_writer_connection() as conn:
            conn.executemany(
                """
                INSERT INTO health_samples (
                    metric_code, start_at, end_at, value_num, value_text,
                    value_key, unit, source_name, device, tz_offset_min, ingest_id
                ) VALUES (?, ?, ?, ?, '', ?, 'bpm', ?, NULL, 60, ?)
                """,
                [
                    (whr_code, s_utc, e_utc, 100.0, "n:100", "MigTieWatch", 5),
                    (whr_code, s_utc, e_utc, 99.0, "n:99", "MigTieWatch", 5),
                    (rhr_code, s_utc, e_utc, 55.0, "n:55", "CleanWatch", 5),
                ],
            )
            mig_path = (
                Path(__file__).resolve().parents[1]
                / "db"
                / "duckdb_migrations"
                / "003_fix_daily_agg_and_revised_samples.sql"
            )
            for stmt in _split_sql_statements(mig_path.read_text(encoding="utf-8")):
                conn.execute(stmt)
            conn.commit()

        with open_ro_connection() as conn:
            mig_tie = conn.execute(
                "SELECT value_num FROM health_samples WHERE metric_code = ? AND source_name = 'MigTieWatch'",
                (whr_code,),
            ).fetchall()
            assert mig_tie == [(100.0,)]
            clean = conn.execute(
                "SELECT value_num FROM health_samples WHERE metric_code = ? AND source_name = 'CleanWatch'",
                (rhr_code,),
            ).fetchall()
            assert clean == [(55.0,)]
    finally:
        _cleanup_test_rows((rhr_code, whr_code), "2026-12-20T00:00:00+00:00")
        with open_writer_connection() as conn:
            refresh_sample_aggregates(conn)
            conn.commit()
