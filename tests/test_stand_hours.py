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
