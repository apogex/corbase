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

    by_night, naps_by_day = _build_night_segments(raw, start_d, end_d)
    assert date(2026, 12, 2) in by_night
    segs = by_night[date(2026, 12, 2)]
    total_dur = sum(s["duration_min"] for s in segs)
    assert total_dur == 240.0
    # Starts at 23:00 (23.0h from Dec 1 00:00), NOT 22:30 InBed
    assert segs[0]["start_h"] == 23.0
    assert segs[-1]["end_h"] == 27.0
    # Short 45m daytime nap at 14:00 is captured separately in naps_by_day
    assert date(2026, 12, 2) in naps_by_day
    assert len(naps_by_day[date(2026, 12, 2)]) == 1
    assert naps_by_day[date(2026, 12, 2)][0]["duration_min"] == 45.0
    assert naps_by_day[date(2026, 12, 2)][0]["start_local"] == "14:00"
    assert naps_by_day[date(2026, 12, 2)][0]["end_local"] == "14:45"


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


def test_classify_sleep_session_boundaries():
    from app.analytics.engine.sleep import classify_sleep_session

    assert classify_sleep_session(14, 10.0) == "ignore"
    assert classify_sleep_session(14, 14.9) == "ignore"
    assert classify_sleep_session(14, 15.0) == "nap"
    assert classify_sleep_session(14, 20.0) == "nap"
    assert classify_sleep_session(13, 130.0) == "nap"
    assert classify_sleep_session(9, 67.7) == "nap"
    assert classify_sleep_session(18, 179.9) == "nap"
    assert classify_sleep_session(10, 180.0) == "main"
    assert classify_sleep_session(10, 240.0) == "main"
    assert classify_sleep_session(19, 60.0) == "main"
    assert classify_sleep_session(23, 45.0) == "main"
    assert classify_sleep_session(8, 60.0) == "main"


def test_compute_sleep_sessions_tracks_daytime_naps_separately_and_multiple_naps():
    import pandas as pd

    from app.analytics.engine.sleep import compute_sleep_sessions

    rows = [
        # Night sleep 22:42 -> 05:59 (437m) across stages
        {"date": pd.Timestamp("2026-12-24 22:42:00"), "end": pd.Timestamp("2026-12-25 00:42:00"), "type": "Sleep", "value": "Core"},
        {"date": pd.Timestamp("2026-12-25 00:42:00"), "end": pd.Timestamp("2026-12-25 02:12:00"), "type": "Sleep", "value": "Deep"},
        {"date": pd.Timestamp("2026-12-25 02:12:00"), "end": pd.Timestamp("2026-12-25 04:12:00"), "type": "Sleep", "value": "Core"},
        {"date": pd.Timestamp("2026-12-25 04:12:00"), "end": pd.Timestamp("2026-12-25 05:59:00"), "type": "Sleep", "value": "REM"},
        # Noise 10m nap at 11:00 (> 3h gap before 15:21) -> ignored
        {"date": pd.Timestamp("2026-12-25 11:00:00"), "end": pd.Timestamp("2026-12-25 11:10:00"), "type": "Sleep", "value": "Sleep"},
        # Unspecified Sleep nap 15:21 -> 16:28:42 (67.7m) on Dec 25
        {"date": pd.Timestamp("2026-12-25 15:21:00"), "end": pd.Timestamp("2026-12-25 16:28:42"), "type": "Sleep", "value": "Sleep"},
        # Two naps on Dec 26 (30m + 40m = 70m, > 3h apart) with NO main night sleep
        {"date": pd.Timestamp("2026-12-26 12:00:00"), "end": pd.Timestamp("2026-12-26 12:30:00"), "type": "Sleep", "value": "Sleep"},
        {"date": pd.Timestamp("2026-12-26 16:00:00"), "end": pd.Timestamp("2026-12-26 16:40:00"), "type": "Sleep", "value": "Core"},
    ]
    df = pd.DataFrame(rows)
    res_with_nap = compute_sleep_sessions(df, total_goal_min=480, deep_goal_min=60, rem_goal_min=90)

    # Compare baseline Dec 25 without nap: bedtime, wake_time, total_asleep_min, sleep_score MUST match
    res_no_nap = compute_sleep_sessions(df.iloc[:4].copy(), total_goal_min=480, deep_goal_min=60, rem_goal_min=90)
    r_dec25 = res_with_nap[res_with_nap["night_date"] == pd.Timestamp("2026-12-25")].iloc[0]
    b_dec25 = res_no_nap[res_no_nap["night_date"] == pd.Timestamp("2026-12-25")].iloc[0]
    assert abs(r_dec25["total_asleep_min"] - 437.0) < 0.1
    assert abs(r_dec25["nap_min"] - 67.7) < 0.1
    assert r_dec25["total_asleep_min"] == b_dec25["total_asleep_min"]
    assert r_dec25["bedtime"] == b_dec25["bedtime"]
    assert r_dec25["wake_time"] == b_dec25["wake_time"]
    assert r_dec25["sleep_score"] == b_dec25["sleep_score"]

    # Dec 26 nap-only day preserves nap_min = 70.0 without creating fake 0h main sleep
    r_dec26 = res_with_nap[res_with_nap["night_date"] == pd.Timestamp("2026-12-26")].iloc[0]
    assert abs(r_dec26["nap_min"] - 70.0) < 0.1
    assert pd.isna(r_dec26["total_asleep_min"])
    assert pd.isna(r_dec26["sleep_score"])


def test_rhythm_multiple_naps_nap_only_and_summary_debt_consistency():
    from app.db import open_writer_connection

    start_d = date(2026, 12, 25)
    end_d = date(2026, 12, 26)
    raw = [
        {"start_local": datetime(2026, 12, 25, 12, 0), "end_local": datetime(2026, 12, 25, 12, 30), "stage": "Sleep"},
        {"start_local": datetime(2026, 12, 25, 16, 0), "end_local": datetime(2026, 12, 25, 16, 40), "stage": "Core"},
    ]
    _, naps_by_day = _build_night_segments(raw, start_d, end_d)
    assert len(naps_by_day[date(2026, 12, 25)]) == 2
    assert sum(n["duration_min"] for n in naps_by_day[date(2026, 12, 25)]) == 70.0

    # Nap-only day must NOT enter recorded_nights or create a -goal debt dip
    nights = [
        {
            "day": "2026-12-26",
            "weekday": 5,
            "is_weekend": True,
            "has_data": False,
            "has_nap": True,
            "nap_min": 70.0,
            "bed_h": None,
            "wake_h": None,
            "midpoint_h": None,
            "asleep_min": None,
            "efficiency_pct": None,
        },
        {
            "day": "2026-12-25",
            "weekday": 4,
            "is_weekend": False,
            "has_data": True,
            "has_nap": True,
            "nap_min": 67.7,
            "bed_h": 22.7,
            "wake_h": 29.98,
            "midpoint_h": 26.34,
            "asleep_min": 437.0,
            "efficiency_pct": 94.0,
        },
    ]
    summary, debt_series = _compute_rhythm_summary(nights, goal_min=480, window_days=2)
    assert summary["recorded_nights"] == 1
    assert summary["total_nap_min"] == 67.7
    assert summary["nap_days"] == 1
    # 437.0 + 67.7 - 480 = +24.7 min
    assert summary["cumulative_debt_min"] == 24.7
    assert len(debt_series) == 1
    assert debt_series[0]["nap_min"] == 67.7
    assert debt_series[0]["total_asleep_min"] == 504.7

    # End-to-end SQL window (end_d afternoon nap past 14:00) + summary vs rhythm debt parity
    with TestClient(app) as client:
        base_rhythm = client.get("/api/sleep/rhythm?days=14").json()
        end_iso = base_rhythm["end_date"]
        end_day = date.fromisoformat(end_iso)
        nap_start = datetime(end_day.year, end_day.month, end_day.day, 15, 21)
        nap_end = datetime(end_day.year, end_day.month, end_day.day, 16, 28, 42)
        orig_nap = None
        try:
            with open_writer_connection() as conn:
                orig_row = conn.execute(
                    "SELECT sleep_nap_min FROM daily_analytics WHERE day = ?",
                    (end_day,),
                ).fetchone()
                orig_nap = orig_row[0] if orig_row else None
                conn.execute(
                    """
                    INSERT INTO sleep_segments (start_at, end_at, stage, source_name, tz_offset_min, ingest_id)
                    VALUES (?, ?, 'Sleep', 'NapTestWatch', 0, NULL)
                    """,
                    (nap_start, nap_end),
                )
                conn.execute(
                    "UPDATE daily_analytics SET sleep_nap_min = 67.7 WHERE day = ?",
                    (end_day,),
                )
                conn.commit()

            r_after = client.get(f"/api/sleep/rhythm?days=14&end={end_iso}").json()
            s_after = client.get("/api/summary").json()

            today_night = r_after["nights"][0]
            assert today_night["day"] == end_iso
            assert today_night["has_nap"] is True
            assert len(today_night["naps"]) == 1
            assert today_night["naps"][0]["start_local"] == "15:21"
            assert today_night["naps"][0]["end_local"] == "16:28"
            assert abs(today_night["nap_min"] - 67.7) < 0.2

            # Debt sign convention: summary.sleep_rhythm.debt_min = -cumulative_debt_min
            sr_debt = s_after["widgets"]["sleep_rhythm"]["debt_min"]
            rhythm_cum = r_after["summary"]["cumulative_debt_min"]
            assert round(sr_debt + rhythm_cum) == 0
            assert abs(s_after["kpis"]["sleep"]["nap_min"] - 67.7) < 0.2
            assert abs(s_after["widgets"]["sleep_rhythm"]["nap_min_14d"] - 67.7) < 0.2
        finally:
            with open_writer_connection() as conn:
                conn.execute("DELETE FROM sleep_segments WHERE source_name = 'NapTestWatch'")
                conn.execute(
                    "UPDATE daily_analytics SET sleep_nap_min = ? WHERE day = ?",
                    (orig_nap, end_day),
                )
                conn.commit()


def test_1d_sleep_hypnogram_excludes_previous_day_nap():
    from datetime import timedelta

    from app.db import open_writer_connection

    with TestClient(app) as client:
        base_rhythm = client.get("/api/sleep/rhythm?days=14").json()
        end_iso = base_rhythm["end_date"]
        end_day = date.fromisoformat(end_iso)
        prev_day = end_day - timedelta(days=1)
        nap_start = datetime(prev_day.year, prev_day.month, prev_day.day, 15, 21)
        nap_end = datetime(prev_day.year, prev_day.month, prev_day.day, 16, 28, 42)
        nap_prefix = nap_start.strftime("%Y-%m-%dT%H:%M")

        try:
            with open_writer_connection() as conn:
                conn.execute(
                    """
                    INSERT INTO sleep_segments (start_at, end_at, stage, source_name, tz_offset_min, ingest_id)
                    VALUES (?, ?, 'Sleep', 'PrevDayNapTest', 0, NULL)
                    """,
                    (nap_start, nap_end),
                )
                conn.commit()

            r_night = client.get(f"/api/sleep/{end_iso}")
            assert r_night.status_code == 200
            assert not any(s["start"].startswith(nap_prefix) for s in r_night.json()["segments"])

            r_1d = client.get(f"/api/metrics/sleep/series?range=1D&end={end_iso}")
            assert r_1d.status_code == 200
            assert not any(s["start"].startswith(nap_prefix) for s in r_1d.json()["series"])
        finally:
            with open_writer_connection() as conn:
                conn.execute("DELETE FROM sleep_segments WHERE source_name = 'PrevDayNapTest'")
                conn.commit()
