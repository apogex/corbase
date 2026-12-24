"""Tests for Metric Y-Axis Scale Bounds registry, fallback resolver, and API integration."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi.testclient import TestClient

from app.catalog.scales import (
    METRIC_Y_SCALES,
    count_out_of_bounds,
    get_metric_secondary_y_scale,
    get_metric_y_scale,
)
from app.catalog.seed import METRICS_CATALOG
from app.db import open_writer_connection, refresh_sample_aggregates
from app.main import app


def test_catalog_completeness_and_bounds_invariants():
    assert len(METRICS_CATALOG) == 76
    catalog_codes = {m.code for m in METRICS_CATALOG}
    assert catalog_codes == set(METRIC_Y_SCALES.keys())

    for m in METRICS_CATALOG:
        scale = get_metric_y_scale(m, "1W")
        if m.short_key in ("fitness-fatigue", "workouts-efficiency"):
            assert scale is None, f"{m.short_key} should have y_scale=None"
            continue
        assert scale is not None, f"{m.short_key} missing scale definition"
        if scale.hard_min is not None and scale.hard_max is not None:
            assert scale.hard_min < scale.hard_max, f"{m.short_key} invalid hard bounds"
        if scale.soft_min is not None and scale.soft_max is not None:
            assert scale.soft_min <= scale.soft_max, f"{m.short_key} invalid soft bounds"
        if scale.clamp_mode == "strict":
            assert scale.outlier_policy == "clip_and_badge"
        else:
            assert scale.outlier_policy == "expand"


def test_contextual_1d_overrides_and_secondary_scale():
    by_key = {m.short_key: m for m in METRICS_CATALOG}

    ex_1d = get_metric_y_scale(by_key["exercise-minutes"], "1D")
    ex_1w = get_metric_y_scale(by_key["exercise-minutes"], "1W")
    assert ex_1d is not None and ex_1d.hard_max == 60.0
    assert ex_1w is not None and ex_1w.hard_max == 1440.0

    st_1d = get_metric_y_scale(by_key["stand-minutes"], "1D")
    st_1w = get_metric_y_scale(by_key["stand-minutes"], "1W")
    assert st_1d is not None and st_1d.hard_max == 60.0
    assert st_1w is not None and st_1w.hard_max == 1440.0

    sleep_1d = get_metric_y_scale(by_key["sleep"], "1D")
    sleep_1w = get_metric_y_scale(by_key["sleep"], "1W")
    assert sleep_1d is None
    assert sleep_1w is not None and sleep_1w.hard_max == 1440.0

    sec_mon = get_metric_secondary_y_scale(by_key["monotony-strain"], "1M")
    assert sec_mon is not None
    assert sec_mon.hard_min == 0.0
    assert sec_mon.start_at_zero is True
    assert sec_mon.integer_ticks is True


def test_fallback_resolver_for_auto_registered_metrics():
    pct = get_metric_y_scale({"code": "custom:pct", "unit": "%", "aggregation": "mean", "chart_type": "line"})
    assert pct is not None and pct.hard_min == 0.0 and pct.hard_max == 100.0 and pct.clamp_mode == "strict"

    deg_c = get_metric_y_scale({"code": "custom:c", "unit": "°C", "aggregation": "mean", "chart_type": "line"})
    assert deg_c is not None and deg_c.hard_min == 30.0 and deg_c.hard_max == 45.0 and deg_c.min_span == 1.0

    deg_f = get_metric_y_scale({"code": "custom:f", "unit": "degF", "aggregation": "mean", "chart_type": "line"})
    assert deg_f is not None and deg_f.hard_min == 86.0 and deg_f.hard_max == 113.0 and deg_f.min_span == 2.0

    db = get_metric_y_scale({"code": "custom:db", "unit": "dBASPL", "aggregation": "mean", "chart_type": "line"})
    assert db is not None and db.hard_min == 0.0 and db.hard_max == 130.0 and db.integer_ticks is True

    cnt = get_metric_y_scale({"code": "custom:cnt", "unit": "items", "aggregation": "count", "chart_type": "bar"})
    assert cnt is not None and cnt.hard_min == 0.0 and cnt.start_at_zero is True and cnt.integer_ticks is True

    s = get_metric_y_scale({"code": "custom:sum", "unit": "kJ", "aggregation": "sum", "chart_type": "bar"})
    assert s is not None and s.hard_min == 0.0 and s.start_at_zero is True and s.clamp_mode == "strict"

    assert get_metric_y_scale({"code": "custom:tbl", "unit": "x", "aggregation": "mean", "chart_type": "workouts_table"}) is None
    assert get_metric_y_scale({"code": "custom:hyp", "unit": "x", "aggregation": "mean", "chart_type": "sleep_hypnogram"}) is None
    assert get_metric_y_scale({"code": "custom:other", "unit": "arbitrary", "aggregation": "mean", "chart_type": "line"}) is None


def test_count_out_of_bounds_policies():
    strict_temp = get_metric_y_scale({"code": "HKQuantityTypeIdentifierBodyTemperature"})
    assert count_out_of_bounds([36.5, 37.0, 98.6], strict_temp) == 1
    assert count_out_of_bounds([31.0, 36.6, None, float("nan"), 46.0], strict_temp) == 2

    soft_vo2 = get_metric_y_scale({"code": "HKQuantityTypeIdentifierVO2Max"})
    assert count_out_of_bounds([5.0, 50.0, 95.0], soft_vo2) == 0


def test_series_api_returns_y_scale_and_clips_without_deleting_raw_rows():
    ts_bad_temp = datetime(2026, 12, 4, 9, 0, tzinfo=timezone.utc)
    ts_ok_temp = datetime(2026, 12, 3, 9, 0, tzinfo=timezone.utc)
    ts_bad_spo2 = datetime(2026, 12, 4, 10, 0, tzinfo=timezone.utc)
    ts_ok_spo2 = datetime(2026, 12, 3, 10, 0, tzinfo=timezone.utc)

    with open_writer_connection() as wconn:
        wconn.execute(
            """
            INSERT INTO health_samples (
                metric_code, start_at, end_at, value_num, value_text,
                value_key, unit, source_name, device, tz_offset_min, ingest_id
            ) VALUES
                (?, ?, ?, ?, '', ?, '°C', 'TestSensor', NULL, 0, NULL),
                (?, ?, ?, ?, '', ?, '°C', 'TestSensor', NULL, 0, NULL),
                (?, ?, ?, ?, '', ?, '%', 'TestSensor', NULL, 0, NULL),
                (?, ?, ?, ?, '', ?, '%', 'TestSensor', NULL, 0, NULL)
            """,
            (
                "HKQuantityTypeIdentifierBodyTemperature", ts_ok_temp, ts_ok_temp, 36.6, "n:36.6",
                "HKQuantityTypeIdentifierBodyTemperature", ts_bad_temp, ts_bad_temp, 98.6, "n:98.6",
                "HKQuantityTypeIdentifierOxygenSaturation", ts_ok_spo2, ts_ok_spo2, 98.0, "n:98.0",
                "HKQuantityTypeIdentifierOxygenSaturation", ts_bad_spo2, ts_bad_spo2, 105.0, "n:105.0",
            ),
        )
        refresh_sample_aggregates(wconn)

    try:
        with TestClient(app) as client:
            temp_resp = client.get("/api/metrics/body-temperature/series?range=1W&end=2026-12-05")
            assert temp_resp.status_code == 200
            temp_data = temp_resp.json()
            assert temp_data["y_scale"]["clamp_mode"] == "strict"
            assert temp_data["y_scale"]["hard_min"] == 32.0
            assert temp_data["y_scale"]["hard_max"] == 45.0
            assert temp_data["out_of_bounds_count"] == 1

            spo2_resp = client.get("/api/metrics/blood-oxygen/series?range=1W&end=2026-12-05")
            assert spo2_resp.status_code == 200
            spo2_data = spo2_resp.json()
            assert spo2_data["y_scale"]["clamp_mode"] == "strict"
            assert spo2_data["y_scale"]["hard_min"] == 0.0
            assert spo2_data["y_scale"]["hard_max"] == 100.0
            assert spo2_data["out_of_bounds_count"] == 1

            # Verify raw rows remain untouched in DuckDB
            with open_writer_connection() as wconn:
                cnt_temp = wconn.execute(
                    "SELECT COUNT(*) AS c FROM health_samples WHERE metric_code = ? AND source_name = 'TestSensor'",
                    ("HKQuantityTypeIdentifierBodyTemperature",),
                ).fetchone()[0]
                cnt_spo2 = wconn.execute(
                    "SELECT COUNT(*) AS c FROM health_samples WHERE metric_code = ? AND source_name = 'TestSensor'",
                    ("HKQuantityTypeIdentifierOxygenSaturation",),
                ).fetchone()[0]
                assert cnt_temp == 2
                assert cnt_spo2 == 2

            # Verify key branches return y_scale / y_scale_secondary / out_of_bounds_count
            for key, rng, expect_scale in [
                ("hrv", "1W", True),
                ("sleep", "1D", False),
                ("sleep", "1W", True),
                ("steps", "1D", True),
                ("steps", "1W", True),
                ("blood-pressure", "1W", True),
                ("recovery-score", "1W", True),
                ("workload-ratio-acwr", "1W", True),
                ("monotony-strain", "1M", True),
                ("fitness-fatigue", "1M", False),
                ("workouts-efficiency", "1M", False),
                ("vitals-overview", "1M", True),
                ("wrist-temperature", "1W", True),
            ]:
                r = client.get(f"/api/metrics/{key}/series?range={rng}")
                assert r.status_code == 200, f"{key} {rng} failed: {r.text}"
                body = r.json()
                assert "y_scale" in body
                assert "out_of_bounds_count" in body
                if expect_scale:
                    assert body["y_scale"] is not None, f"{key} {rng} expected y_scale"
                else:
                    assert body["y_scale"] is None, f"{key} {rng} expected y_scale=None"
                if key == "monotony-strain":
                    assert body["y_scale_secondary"] is not None
                    assert body["y_scale_secondary"]["start_at_zero"] is True
    finally:
        with open_writer_connection() as wconn:
            wconn.execute("DELETE FROM health_samples WHERE source_name = 'TestSensor'")
            refresh_sample_aggregates(wconn)
