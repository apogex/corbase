"""Tests for Sleep Rhythm & Sleep Debt endpoint and segment/rhythm helpers."""

from __future__ import annotations

from datetime import date, datetime

from fastapi.testclient import TestClient

from app.main import app
from app.routers.sleep import _build_night_segments, _compute_rhythm_summary


def test_sleep_rhythm_endpoints_and_route_precedence():
    with TestClient(app) as client:
        r14 = client.get("/api/sleep/rhythm?days=14")
        assert r14.status_code == 200
        d14 = r14.json()
        assert d14["has_data"] is True
        assert d14["days"] == 14
        assert len(d14["nights"]) == 14
        assert d14["config_goal_min"] >= 180
        assert d14["goal_min"] == d14["config_goal_min"]
        assert d14["summary"]["recorded_nights"] == 14
        assert d14["summary"]["avg_asleep_min"] is not None
        assert d14["summary"]["bedtime_sd_min"] is not None
        assert len(d14["debt_series"]) == 14

        # Check segments exist and exclude InBed
        first_night = d14["nights"][0]
        assert first_night["has_data"] is True
        assert len(first_night["segments"]) > 0
        assert all(s["stage"] in ("Deep", "Core", "REM", "Awake", "Sleep") for s in first_night["segments"])

        # 30-day window
        r30 = client.get("/api/sleep/rhythm?days=30")
        assert r30.status_code == 200
        d30 = r30.json()
        assert len(d30["nights"]) == 30
        assert d30["summary"]["recorded_nights"] == 30

        # Future end date should clamp to max_end_date
        r_fut = client.get("/api/sleep/rhythm?days=14&end=2099-01-01")
        assert r_fut.status_code == 200
        assert r_fut.json()["end_date"] == d14["max_end_date"]

        # Custom goal_min alters cumulative debt accurately
        r_goal_low = client.get("/api/sleep/rhythm?days=14&goal_min=390")
        r_goal_high = client.get("/api/sleep/rhythm?days=14&goal_min=540")
        assert r_goal_low.status_code == 200
        assert r_goal_high.status_code == 200
        debt_low = r_goal_low.json()["summary"]["cumulative_debt_min"]
        debt_high = r_goal_high.json()["summary"]["cumulative_debt_min"]
        assert round(debt_low - debt_high, 1) == 14 * (540 - 390)

        # Ensure /api/sleep/{day} is not shadowed by /api/sleep/rhythm
        sample_day = d14["end_date"]
        r_day = client.get(f"/api/sleep/{sample_day}")
        assert r_day.status_code == 200
        assert r_day.json()["day"] == sample_day
        assert len(r_day.json()["segments"]) > 0


def test_build_night_segments_dedupes_overlaps_and_drops_inbed_and_naps():
    start_d = date(2026, 12, 1)
    end_d = date(2026, 12, 2)
    raw = [
        # InBed should be ignored completely
        {
            "start_local": datetime(2026, 12, 1, 22, 30),
            "end_local": datetime(2026, 12, 2, 7, 0),
            "stage": "InBed",
        },
        # Watch Core 23:00 -> 01:00 (120m)
        {
            "start_local": datetime(2026, 12, 1, 23, 0),
            "end_local": datetime(2026, 12, 2, 1, 0),
            "stage": "Core",
        },
        # Overlapping iPhone Sleep 23:30 -> 01:30 (only 01:00 -> 01:30 = 30m should remain)
        {
            "start_local": datetime(2026, 12, 1, 23, 30),
            "end_local": datetime(2026, 12, 2, 1, 30),
            "stage": "Sleep",
        },
        # Deep 01:30 -> 03:00 (90m)
        {
            "start_local": datetime(2026, 12, 2, 1, 30),
            "end_local": datetime(2026, 12, 2, 3, 0),
            "stage": "Deep",
        },
        # Short daytime nap at 14:00 (45m) -> should be ignored
        {
            "start_local": datetime(2026, 12, 2, 14, 0),
            "end_local": datetime(2026, 12, 2, 14, 45),
            "stage": "Core",
        },
    ]

    by_night = _build_night_segments(raw, start_d, end_d)
    assert date(2026, 12, 2) in by_night
    segs = by_night[date(2026, 12, 2)]
    total_dur = sum(s["duration_min"] for s in segs)
    assert total_dur == 240.0
    # Starts at 23:00 (23.0h from Dec 1 00:00), NOT 22:30 InBed
    assert segs[0]["start_h"] == 23.0
    assert segs[-1]["end_h"] == 27.0


def test_compute_rhythm_summary_excludes_gaps_and_computes_social_jetlag():
    nights = [
        # Sunday (weekend): 00:00 -> 08:00 (bed=24.0, wake=32.0, mid=28.0, 480m)
        {
            "day": "2026-12-06",
            "weekday": 6,
            "is_weekend": True,
            "has_data": True,
            "bed_h": 24.0,
            "wake_h": 32.0,
            "midpoint_h": 28.0,
            "asleep_min": 480.0,
            "efficiency_pct": 94.0,
        },
        # Saturday (gap night - unworn watch): must NOT affect debt, SD, or jetlag
        {
            "day": "2026-12-05",
            "weekday": 5,
            "is_weekend": True,
            "has_data": False,
            "bed_h": None,
            "wake_h": None,
            "midpoint_h": None,
            "asleep_min": None,
            "efficiency_pct": None,
        },
        # Friday (weekday): 23:00 -> 07:00 (bed=23.0, wake=31.0, mid=27.0, 420m)
        {
            "day": "2026-12-04",
            "weekday": 4,
            "is_weekend": False,
            "has_data": True,
            "bed_h": 23.0,
            "wake_h": 31.0,
            "midpoint_h": 27.0,
            "asleep_min": 420.0,
            "efficiency_pct": 90.0,
        },
    ]

    summary, debt_series = _compute_rhythm_summary(nights, goal_min=450, window_days=3)
    assert summary["recorded_nights"] == 2
    assert summary["window_days"] == 3
    # Chronological: Dec 4 (-30m), Dec 6 (+30m) => 0m debt
    assert len(debt_series) == 2
    assert debt_series[0]["day"] == "2026-12-04"
    assert debt_series[0]["cumulative_min"] == -30.0
    assert debt_series[1]["day"] == "2026-12-06"
    assert debt_series[1]["cumulative_min"] == 0.0
    assert summary["cumulative_debt_min"] == 0.0
    # Weekday mid = 27.0, Weekend mid = 28.0 => +60 min social jetlag
    assert summary["social_jetlag_min"] == 60
    # Bedtime SD: values 23.0 and 24.0 => mean 23.5, std = 0.5h = 30 min
    assert summary["bedtime_sd_min"] == 30


def test_sleep_default_end_date_skips_null_sleep_days():
    import duckdb

    from app.db import DuckDBConnection
    from app.routers.metrics import _default_end_date

    raw = duckdb.connect(":memory:")
    conn = DuckDBConnection(raw, dict_rows=True)
    try:
        conn.execute("CREATE TABLE daily_analytics (day DATE, sleep_total_min DOUBLE)")
        conn.execute(
            "INSERT INTO daily_analytics (day, sleep_total_min) VALUES (?, ?), (?, ?)",
            ("2026-12-20", 420.0, "2026-12-21", None),
        )
        sleep_metric = {"code": "HKCategoryTypeIdentifierSleepAnalysis", "is_derived": False}
        assert _default_end_date(conn, sleep_metric) == date(2026, 12, 20)

        # Fallback when no rows have sleep_total_min recorded at all
        conn.execute("DELETE FROM daily_analytics WHERE sleep_total_min IS NOT NULL")
        assert _default_end_date(conn, sleep_metric) == date(2026, 12, 21)
    finally:
        raw.close()
