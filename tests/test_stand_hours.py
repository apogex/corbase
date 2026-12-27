"""Regression tests for Apple Stand Hour (blue ring) aggregation and localization."""

from __future__ import annotations

from datetime import datetime, date
from pathlib import Path

from fastapi.testclient import TestClient

from app.catalog.seed import seed_catalog
from app.config import get_settings
from app.db import close_pools, init_pools, open_writer_connection, run_migrations
from app.main import app


def _setup_temp_db(tmp_path: Path, monkeypatch) -> None:
    db_path = tmp_path / "stand_hours.duckdb"
    cfg = get_settings()
    monkeypatch.setattr(cfg, "duckdb_path", db_path)
    close_pools()
    run_migrations()
    init_pools()
    with open_writer_connection() as conn:
        seed_catalog(conn)
        conn.execute(
            "DELETE FROM health_samples WHERE metric_code = 'HKCategoryTypeIdentifierAppleStandHour'"
        )
        conn.execute("DELETE FROM activity_summaries")


def test_stand_hour_counts_only_stood_dedupes_hours_and_merges_activity_summary(tmp_path: Path, monkeypatch):
    _setup_temp_db(tmp_path, monkeypatch)
    try:
        with open_writer_connection() as conn:
            # Day 2026-12-16: 15 Stood + 9 Idle = 24 raw rows -> must yield 15.0 (not 24.0)
            for h in range(24):
                vt = "HKCategoryValueAppleStandHourStood" if h < 15 else "HKCategoryValueAppleStandHourIdle"
                conn.execute(
                    """
                    INSERT INTO health_samples (
                        metric_code, start_at, end_at, value_num, value_text, value_key,
                        unit, source_name, device, tz_offset_min, ingest_id
                    ) VALUES (?, ?, ?, NULL, ?, ?, '', 'Apple Watch', 'Watch1', 0, 1)
                    """,
                    (
                        "HKCategoryTypeIdentifierAppleStandHour",
                        datetime(2026, 12, 16, h, 0, 0),
                        datetime(2026, 12, 16, h, 59, 0),
                        vt,
                        f"t:{vt}",
                    ),
                )
            # Duplicate Stood record from second device in hour 8 -> still 1.0 for hour 8 (total stays 15.0)
            conn.execute(
                """
                INSERT INTO health_samples (
                    metric_code, start_at, end_at, value_num, value_text, value_key,
                    unit, source_name, device, tz_offset_min, ingest_id
                ) VALUES (?, ?, ?, NULL, 'HKCategoryValueAppleStandHourStood', 't:HKCategoryValueAppleStandHourStood', '', 'Apple Watch 2', 'Watch2', 0, 2)
                """,
                (
                    "HKCategoryTypeIdentifierAppleStandHour",
                    datetime(2026, 12, 16, 8, 10, 0),
                    datetime(2026, 12, 16, 8, 59, 0),
                ),
            )
            # Day 2026-12-17: activity_summaries overrides raw samples (14 raw vs 16 authoritative)
            for h in range(14):
                conn.execute(
                    """
                    INSERT INTO health_samples (
                        metric_code, start_at, end_at, value_num, value_text, value_key,
                        unit, source_name, device, tz_offset_min, ingest_id
                    ) VALUES (?, ?, ?, NULL, 'HKCategoryValueAppleStandHourStood', 't:HKCategoryValueAppleStandHourStood', '', 'Apple Watch', 'Watch1', 0, 3)
                    """,
                    (
                        "HKCategoryTypeIdentifierAppleStandHour",
                        datetime(2026, 12, 17, h, 0, 0),
                        datetime(2026, 12, 17, h, 59, 0),
                    ),
                )
            conn.execute(
                """
                INSERT INTO activity_summaries (day, stand_hours, stand_goal)
                VALUES (?, 16.0, 12.0), (?, 14.0, 10.0)
                """,
                (date(2026, 12, 17), date(2026, 12, 18)),
            )

        with TestClient(app) as client:
            # 1W multi-day series
            res = client.get("/api/metrics/apple-stand-hour/series?range=1W&end=2026-12-18&lang=ru")
            assert res.status_code == 200, res.text
            body = res.json()
            assert body["metric"]["display_name"] == "Часы с разминкой (Stand Hours)"
            assert body["metric"]["unit"] == "hr"
            assert body["chart_type"] == "bar_goal"
            assert body["thresholds"]["goal"] == 10.0
            assert body["y_scale"]["hard_max"] == 24.0
            pts = {p["t"]: p["value"] for p in body["series"]}
            assert pts == {
                "2026-12-16": 15.0,
                "2026-12-17": 16.0,
                "2026-12-18": 14.0,
            }

            # 1D view filters out Idle and dedupes multi-device Stood per hour
            res_1d = client.get("/api/metrics/apple-stand-hour/series?range=1D&end=2026-12-16")
            assert res_1d.status_code == 200, res_1d.text
            b1d = res_1d.json()
            assert b1d["chart_type"] == "bar"
            assert len(b1d["series"]) == 15
            assert all(p["value"] == 1.0 for p in b1d["series"])
            assert b1d["stats"]["total"] == 15.0

            # Metric detail prefers newer authoritative activity_summaries row
            det = client.get("/api/metrics/apple-stand-hour?lang=ru")
            assert det.status_code == 200, det.text
            dbody = det.json()
            assert dbody["metric"]["display_name"] == "Часы с разминкой (Stand Hours)"
            assert dbody["latest_sample"]["day"] == "2026-12-18"
            assert dbody["latest_sample"]["avg_val"] == 14.0

            # Categories endpoint returns localized name and numeric latest_value
            cats = client.get("/api/categories?lang=ru")
            assert cats.status_code == 200, cats.text
            found = None
            for cat in cats.json()["categories"]:
                for m in cat["metrics"]:
                    if m["short_key"] == "apple-stand-hour":
                        found = m
                        break
            assert found is not None
            assert found["display_name"] == "Часы с разминкой (Stand Hours)"
            assert found["has_data"] is True
            assert found["latest_value"] == 14.0
            assert found["latest_display"] is None
            assert found["latest_at"] == "2026-12-18"
    finally:
        close_pools()


def test_generic_hk_category_intermenstrual_bleeding_counts_events_and_translates(tmp_path: Path, monkeypatch):
    from app.ingest.normalize import normalize_unit_and_value

    val_num, val_text, unit = normalize_unit_and_value("HKCategoryTypeIdentifierIntermenstrualBleeding", "0", "")
    assert val_num is None
    assert val_text == "0"
    assert unit == ""

    _setup_temp_db(tmp_path, monkeypatch)
    try:
        with open_writer_connection() as conn:
            # Simulate legacy auto-registered row with mean/line and value_num=0.0 in samples_daily
            conn.execute(
                """
                INSERT INTO metric_catalog (
                    code, short_key, category, display_name, unit,
                    aggregation, chart_type, description, is_derived, sort_order
                ) VALUES (
                    'HKCategoryTypeIdentifierIntermenstrualBleeding',
                    'intermenstrual-bleeding',
                    'Cycle Tracking',
                    'Intermenstrual Bleeding',
                    '',
                    'mean',
                    'line',
                    'Legacy auto-registered',
                    FALSE,
                    500
                )
                ON CONFLICT (code) DO UPDATE SET aggregation = 'mean', chart_type = 'line'
                """
            )
            conn.execute(
                """
                INSERT INTO health_samples (
                    metric_code, start_at, end_at, value_num, value_text, value_key,
                    unit, source_name, device, tz_offset_min, ingest_id
                ) VALUES
                    ('HKCategoryTypeIdentifierIntermenstrualBleeding', ?, ?, 0.0, '', 'n:0', '', 'iPhone', 'Phone', 0, 10),
                    ('HKCategoryTypeIdentifierIntermenstrualBleeding', ?, ?, 0.0, '', 'n:0', '', 'iPhone', 'Phone', 0, 10)
                """,
                (
                    datetime(2020, 7, 12, 9, 0, 0),
                    datetime(2020, 7, 12, 9, 0, 0),
                    datetime(2020, 7, 13, 9, 0, 0),
                    datetime(2020, 7, 13, 9, 0, 0),
                ),
            )
            conn.execute(
                """
                INSERT INTO samples_daily (
                    metric_code, bucket, avg_val, min_val, max_val, sum_val, sample_count
                ) VALUES
                    ('HKCategoryTypeIdentifierIntermenstrualBleeding', ?, 0.0, 0.0, 0.0, 0.0, 1),
                    ('HKCategoryTypeIdentifierIntermenstrualBleeding', ?, 0.0, 0.0, 0.0, 0.0, 1)
                """,
                (
                    datetime(2020, 7, 12, 0, 0, 0),
                    datetime(2020, 7, 13, 0, 0, 0),
                ),
            )

        with TestClient(app) as client:
            res = client.get("/api/metrics/intermenstrual-bleeding/series?range=1W&end=2020-07-13&lang=ru")
            assert res.status_code == 200, res.text
            body = res.json()
            assert body["metric"]["display_name"] == "Межменструальные выделения (Intermenstrual)"
            assert body["metric"]["unit"] == "events"
            assert body["chart_type"] == "bar"
            assert body["y_scale"]["integer_ticks"] is True
            assert body["series"] == [
                {"t": "2020-07-12", "value": 1.0},
                {"t": "2020-07-13", "value": 1.0},
            ]
            assert body["stats"]["total"] == 2.0

            det = client.get("/api/metrics/intermenstrual-bleeding?lang=ru")
            assert det.status_code == 200, det.text
            assert det.json()["metric"]["unit"] == "events"
            assert det.json()["latest_sample"]["sum_val"] == 1

            cats = client.get("/api/categories?lang=ru")
            assert cats.status_code == 200, cats.text
            item = next(
                m
                for c in cats.json()["categories"]
                for m in c["metrics"]
                if m["short_key"] == "intermenstrual-bleeding"
            )
            assert item["display_name"] == "Межменструальные выделения (Intermenstrual)"
            assert item["latest_display"] == "2"
    finally:
        close_pools()


def test_ensure_metrics_registered_and_normalize_category_unit(tmp_path: Path, monkeypatch):
    from app.catalog.seed import ensure_metrics_registered
    from app.routers.metrics import _normalize_category_metric_unit

    assert (
        _normalize_category_metric_unit(
            {"code": "HKCategoryTypeIdentifierIntermenstrualBleeding", "unit": ""}
        )["unit"]
        == "events"
    )
    assert (
        _normalize_category_metric_unit(
            {"code": "HKCategoryTypeIdentifierMenstrualFlow", "unit": ""}
        )["unit"]
        == ""
    )

    _setup_temp_db(tmp_path, monkeypatch)
    try:
        with open_writer_connection() as conn:
            ensure_metrics_registered(
                conn,
                {"HKCategoryTypeIdentifierIntermenstrualBleeding": ("", False)},
            )
            row = conn.execute(
                "SELECT unit, aggregation, chart_type FROM metric_catalog WHERE code = 'HKCategoryTypeIdentifierIntermenstrualBleeding'"
            ).fetchone()
            assert row == ("events", "count", "bar")
    finally:
        close_pools()


def test_stand_hour_helper_and_sql_stood_predicate_parity(tmp_path: Path, monkeypatch):
    from app.routers._category_helpers import (
        STAND_HOUR_STOOD_SQL,
        _is_stood_stand_hour,
    )

    cases = [
        (None, False),
        ("", False),
        ("   ", False),
        ("HKCategoryValueAppleStandHourIdle", False),
        ("idle", False),
        ("StoodIdle", False),
        ("HKCategoryValueAppleStandHourStood", True),
        ("stood", True),
        ("0", True),
        ("0.0", True),
        (" 0 ", True),
        ("1", False),
    ]
    _setup_temp_db(tmp_path, monkeypatch)
    try:
        with open_writer_connection() as conn:
            for val, expected in cases:
                assert _is_stood_stand_hour(val) is expected, f"Python mismatch for {val!r}"
                sql_res = conn.execute(
                    f"SELECT {STAND_HOUR_STOOD_SQL} FROM (SELECT ?::TEXT AS value_text)",
                    (val,),
                ).fetchone()[0]
                assert bool(sql_res) is expected, f"SQL mismatch for {val!r}"
    finally:
        close_pools()


def test_stand_hour_fallback_distinct_days_rounding_and_all_range(tmp_path: Path, monkeypatch):
    _setup_temp_db(tmp_path, monkeypatch)
    try:
        with open_writer_connection() as conn:
            # No activity_summaries rows at all -> fallback must count DISTINCT days (2),
            # NOT single-day stood_hours (10)!
            # Day 2026-12-10: 6 Stood + 1 StoodIdle (excluded!) + 1 '0' legacy (same hour -> deduped)
            for h in range(6):
                conn.execute(
                    """
                    INSERT INTO health_samples (
                        metric_code, start_at, end_at, value_num, value_text, value_key,
                        unit, source_name, device, tz_offset_min, ingest_id
                    ) VALUES ('HKCategoryTypeIdentifierAppleStandHour', ?, ?, NULL,
                              'HKCategoryValueAppleStandHourStood', 't:stood', '', 'Watch', 'W1', 0, 1)
                    """,
                    (datetime(2026, 12, 10, h, 0, 0), datetime(2026, 12, 10, h, 59, 0)),
                )
            conn.execute(
                """
                INSERT INTO health_samples (
                    metric_code, start_at, end_at, value_num, value_text, value_key,
                    unit, source_name, device, tz_offset_min, ingest_id
                ) VALUES
                    ('HKCategoryTypeIdentifierAppleStandHour', ?, ?, NULL, 'StoodIdle', 't:mixed', '', 'Watch', 'W1', 0, 1),
                    ('HKCategoryTypeIdentifierAppleStandHour', ?, ?, NULL, '0', 't:0', '', 'Watch', 'W1', 0, 1)
                """,
                (
                    datetime(2026, 12, 10, 7, 0, 0),
                    datetime(2026, 12, 10, 7, 59, 0),
                    datetime(2026, 12, 10, 0, 30, 0),
                    datetime(2026, 12, 10, 0, 59, 0),
                ),
            )
            # Day 2026-12-11: 10 Stood hours
            for h in range(10):
                conn.execute(
                    """
                    INSERT INTO health_samples (
                        metric_code, start_at, end_at, value_num, value_text, value_key,
                        unit, source_name, device, tz_offset_min, ingest_id
                    ) VALUES ('HKCategoryTypeIdentifierAppleStandHour', ?, ?, NULL,
                              'HKCategoryValueAppleStandHourStood', 't:stood', '', 'Watch', 'W1', 0, 1)
                    """,
                    (datetime(2026, 12, 11, h, 0, 0), datetime(2026, 12, 11, h, 59, 0)),
                )

        with TestClient(app) as client:
            cats = client.get("/api/categories")
            assert cats.status_code == 200, cats.text
            item = next(
                m
                for c in cats.json()["categories"]
                for m in c["metrics"]
                if m["short_key"] == "apple-stand-hour"
            )
            assert item["has_data"] is True
            assert item["sample_count"] == 2
            assert item["latest_value"] == 10.0
            assert item["latest_at"] == "2026-12-11"

            # 1D excludes mixed 'StoodIdle' and dedupes hour 0 ('stood' + '0')
            r1d = client.get("/api/metrics/apple-stand-hour/series?range=1D&end=2026-12-10")
            assert r1d.status_code == 200, r1d.text
            assert len(r1d.json()["series"]) == 6
            assert r1d.json()["stats"]["total"] == 6.0

            # Now insert an older activity_summary with fractional stand_hours=13.6
            # (must round to 14.0 consistently in /series while newer hs day 2026-12-11 still wins in /categories)
            with open_writer_connection() as conn:
                conn.execute(
                    "INSERT INTO activity_summaries (day, stand_hours, stand_goal) VALUES (?, 13.6, 12.0)",
                    (date(2026, 12, 9),),
                )

            rall = client.get("/api/metrics/apple-stand-hour/series?range=ALL")
            assert rall.status_code == 200, rall.text
            pts = {p["t"]: p["value"] for p in rall.json()["series"]}
            assert pts == {
                "2026-12-09": 14.0,
                "2026-12-10": 6.0,
                "2026-12-11": 10.0,
            }

            cats2 = client.get("/api/categories")
            assert cats2.status_code == 200, cats2.text
            item2 = next(
                m
                for c in cats2.json()["categories"]
                for m in c["metrics"]
                if m["short_key"] == "apple-stand-hour"
            )
            assert item2["sample_count"] == 2
            assert item2["latest_value"] == 10.0
            assert item2["latest_at"] == "2026-12-11"

            det = client.get("/api/metrics/apple-stand-hour")
            assert det.status_code == 200, det.text
            assert det.json()["latest_sample"]["day"] == "2026-12-11"
            assert det.json()["latest_sample"]["avg_val"] == 10.0
    finally:
        close_pools()


def test_menstrual_flow_sql_aggregation_and_detail_filters_no_flow(tmp_path: Path, monkeypatch):
    _setup_temp_db(tmp_path, monkeypatch)
    try:
        with open_writer_connection() as conn:
            conn.execute(
                """
                INSERT INTO health_samples (
                    metric_code, start_at, end_at, value_num, value_text, value_key,
                    unit, source_name, device, tz_offset_min, ingest_id
                ) VALUES
                    -- Previous period (2026-12-04): light = 1.0
                    ('HKCategoryTypeIdentifierMenstrualFlow', ?, ?, NULL, 'HKCategoryValueMenstrualFlowLight', 't:l', '', 'iPhone', 'P1', 0, 1),
                    -- Current period:
                    -- 2026-12-10: medium (2.0) + heavy (3.0) same day -> max 3.0; plus none (filtered out)
                    ('HKCategoryTypeIdentifierMenstrualFlow', ?, ?, NULL, 'HKCategoryValueMenstrualFlowMedium', 't:m', '', 'iPhone', 'P1', 0, 1),
                    ('HKCategoryTypeIdentifierMenstrualFlow', ?, ?, NULL, 'HKCategoryValueMenstrualFlowHeavy', 't:h', '', 'iPhone', 'P1', 0, 1),
                    ('HKCategoryTypeIdentifierMenstrualFlow', ?, ?, NULL, 'HKCategoryValueMenstrualFlowNone', 't:n', '', 'iPhone', 'P1', 0, 1),
                    -- 2026-12-11: unspecified -> 1.0
                    ('HKCategoryTypeIdentifierMenstrualFlow', ?, ?, NULL, 'HKCategoryValueMenstrualFlowUnspecified', 't:u', '', 'iPhone', 'P1', 0, 1),
                    -- 2026-12-12: ONLY no_flow / 0 / empty -> must be excluded from series AND detail cat_latest!
                    ('HKCategoryTypeIdentifierMenstrualFlow', ?, ?, NULL, 'no_flow', 't:nf', '', 'iPhone', 'P1', 0, 1),
                    ('HKCategoryTypeIdentifierMenstrualFlow', ?, ?, NULL, '0', 't:0', '', 'iPhone', 'P1', 0, 1),
                    ('HKCategoryTypeIdentifierMenstrualFlow', ?, ?, NULL, '', 't:empty', '', 'iPhone', 'P1', 0, 1)
                """,
                (
                    datetime(2026, 12, 4, 8, 0, 0), datetime(2026, 12, 4, 8, 0, 0),
                    datetime(2026, 12, 10, 8, 0, 0), datetime(2026, 12, 10, 8, 0, 0),
                    datetime(2026, 12, 10, 8, 30, 0), datetime(2026, 12, 10, 8, 30, 0),
                    datetime(2026, 12, 10, 9, 0, 0), datetime(2026, 12, 10, 9, 0, 0),
                    datetime(2026, 12, 11, 10, 0, 0), datetime(2026, 12, 11, 10, 0, 0),
                    datetime(2026, 12, 12, 9, 0, 0), datetime(2026, 12, 12, 9, 0, 0),
                    datetime(2026, 12, 12, 10, 0, 0), datetime(2026, 12, 12, 10, 0, 0),
                    datetime(2026, 12, 12, 11, 0, 0), datetime(2026, 12, 12, 11, 0, 0),
                ),
            )

        with TestClient(app) as client:
            # detail cat_latest must exclude 2026-12-12 (only no_flow/0/empty)
            det = client.get("/api/metrics/menstrual-flow")
            assert det.status_code == 200, det.text
            assert det.json()["latest_sample"]["day"] == "2026-12-11"
            assert det.json()["latest_sample"]["sample_count"] == 1

            # 1W series combines [prev_start, end_d] into one SQL aggregation query
            res = client.get("/api/metrics/menstrual-flow/series?range=1W&end=2026-12-12")
            assert res.status_code == 200, res.text
            body = res.json()
            assert body["series"] == [
                {"t": "2026-12-10", "value": 3.0},
                {"t": "2026-12-11", "value": 1.0},
            ]
            assert body["stats"]["avg"] == 2.0
            assert body["stats"]["prev_period_avg"] == 1.0
            assert body["stats"]["delta_pct"] == 100.0

            # 1D series uses SQL aggregation and excludes 'none'
            r1d = client.get("/api/metrics/menstrual-flow/series?range=1D&end=2026-12-10")
            assert r1d.status_code == 200, r1d.text
            assert r1d.json()["series"] == [
                {"t": "2026-12-10T08:00:00", "value": 3.0},
            ]
    finally:
        close_pools()

