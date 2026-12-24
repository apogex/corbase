"""Tests for FEAT-11 expandable sport goals, Daniels short-distance fix, and summary payload."""

from __future__ import annotations

from datetime import date, timedelta
from unittest.mock import patch

import pandas as pd
from fastapi.testclient import TestClient

from app.analytics.engine.marathon import (
    age_graded_pct,
    compute_run_vdot,
    compute_vo2max_trend,
    daniels_race_minutes,
    resolve_active_race_goal,
)
from app.config import get_settings
from app.main import app


def test_daniels_race_minutes_short_and_long_distances():
    # VDOT 50 reference table checks (must NOT clamp 5K / 10K to 60 min!)
    t5 = daniels_race_minutes(50.0, 5000.0)
    t10 = daniels_race_minutes(50.0, 10000.0)
    thm = daniels_race_minutes(50.0, 21097.5)
    tm = daniels_race_minutes(50.0, 42195.0)
    assert 19.0 < t5 < 21.0
    assert 40.0 < t10 < 43.0
    assert 89.0 < thm < 95.0
    assert 188.0 < tm < 194.0


def test_age_graded_pct_standard_vs_custom_distance():
    assert age_graded_pct(20.0, 35, "male", distance_m=5000.0) is not None
    assert age_graded_pct(41.0, 35, "male", distance_m=10000.0) is not None
    assert age_graded_pct(91.0, 35, "male", distance_m=21097.5) is not None
    assert age_graded_pct(190.0, 35, "male", distance_m=42195.0) is not None
    # Non-standard custom distance returns None
    assert age_graded_pct(65.0, 35, "male", distance_m=15000.0) is None


def test_compute_vo2max_trend_and_run_vdot_for_10k():
    df_health = pd.DataFrame(
        [{"date": pd.Timestamp("2026-10-01"), "type": "VO2Max", "value_num": 50.0}]
    )
    trend = compute_vo2max_trend(
        df_health,
        marathon_goal="0:42:00",
        age=35,
        gender="male",
        distance_m=10000.0,
    )
    assert len(trend) == 1
    assert 40.0 < float(trend["predicted_min"].iloc[0]) < 43.0
    assert pd.notna(trend["age_graded_pct"].iloc[0])

    end_d = date(2026, 10, 20)
    df_workouts = pd.DataFrame(
        [
            {
                "type": "HKWorkoutActivityTypeRunning",
                "indoor": False,
                "start": pd.Timestamp(end_d - timedelta(days=i * 3)),
                "distance_km": 10.0,
                "duration": 50.0,
                "hr_avg": 152.0,
            }
            for i in range(4)
        ]
    )
    rv = compute_run_vdot(df_workouts, max_hr=188.0, end_date=end_d, distance_m=10000.0)
    assert rv is not None
    assert rv["distance_km"] == 10.0
    assert rv["predicted_min"] < 60.0


def test_resolve_active_race_goal_unified_custom_and_legacy():
    # Legacy migration
    legacy = resolve_active_race_goal({"personal": {"marathon_goal": "3:25:00"}})
    assert legacy is not None
    assert legacy["kind"] == "run_marathon"
    assert legacy["distance_km"] == 42.195
    assert legacy["mode"] == "run_vdot"

    # Unified custom_event <= 42.2 km -> run_vdot
    custom_15 = resolve_active_race_goal(
        {"race_goal": {"kind": "custom_event", "name": "City 15K", "distance_km": 15, "target_time": "1:08:00"}}
    )
    assert custom_15["mode"] == "run_vdot"
    assert custom_15["is_ultra"] is False
    assert custom_15["target_time"] == "1:08:00"

    # Unified custom_event > 42.2 km -> event_readiness (ultra)
    custom_60 = resolve_active_race_goal(
        {"race_goal": {"kind": "custom_event", "name": "Alpine 60K", "distance_km": 60, "weekly_hours_target": 12}}
    )
    assert custom_60["mode"] == "event_readiness"
    assert custom_60["is_ultra"] is True
    assert custom_60["target_time"] is None

    # Unified custom_event without distance -> event_readiness (e.g. Gran Fondo)
    custom_bike = resolve_active_race_goal(
        {"race_goal": {"kind": "custom_event", "name": "Gran Fondo", "weekly_hours_target": 9}}
    )
    assert custom_bike["mode"] == "event_readiness"
    assert custom_bike["is_ultra"] is False
    assert custom_bike["distance_km"] is None

    # Legacy removed Ironman kinds safely degrade to custom_event (event_readiness, non-triathlon)
    im = resolve_active_race_goal(
        {"race_goal": {"kind": "ironman", "name": "IM Frankfurt", "race_date": "2027-06-27", "weekly_hours_target": 14}}
    )
    assert im is not None
    assert im["kind"] == "custom_event"
    assert im["mode"] == "event_readiness"
    assert im["is_triathlon"] is False
    assert im["distance_km"] is None
    assert im["target_time"] is None
    assert im["name"] == "IM Frankfurt"
    assert im["race_date"] == "2027-06-27"
    assert im["weekly_hours_target"] == 14.0

    im70 = resolve_active_race_goal(
        {"race_goal": {"kind": "ironman_70_3", "name": "Tallinn 70.3", "race_date": "2027-08-21", "weekly_hours_target": 11}}
    )
    assert im70 is not None
    assert im70["kind"] == "custom_event"
    assert im70["mode"] == "event_readiness"
    assert im70["is_triathlon"] is False


def test_athlete_config_api_persists_race_goals_and_summary_returns_readiness(tmp_path):
    cfg = get_settings()
    athlete_file = tmp_path / "athlete.yaml"

    with (
        patch.object(cfg, "athlete_config_path", athlete_file),
        TestClient(app) as client,
    ):
        base = client.get("/api/config/athlete").json()["config"]

        # 5K running goal
        p_5k = {
            **base,
            "race_goal": {
                "kind": "run_5k",
                "name": "Parkrun",
                "target_time": "0:21:30",
                "race_date": "2027-04-10",
            },
        }
        r1 = client.put("/api/config/athlete", json={"config": p_5k, "recompute": False})
        assert r1.status_code == 200
        rg1 = r1.json()["config"]["race_goal"]
        assert rg1["kind"] == "run_5k"
        assert rg1["distance_km"] == 5.0
        assert rg1["target_time"] == "0:21:30"
        assert r1.json()["config"]["personal"]["marathon_goal"] is None

        # Legacy removed ironman_70_3 safely degrades to custom_event on PUT
        p_legacy_im = {
            **base,
            "race_goal": {
                "kind": "ironman_70_3",
                "name": "Tallinn Endurance",
                "race_date": "2027-08-21",
                "weekly_hours_target": 11.5,
            },
        }
        r2 = client.put("/api/config/athlete", json={"config": p_legacy_im, "recompute": False})
        assert r2.status_code == 200
        rg2 = r2.json()["config"]["race_goal"]
        assert rg2["kind"] == "custom_event"
        assert rg2["target_time"] is None
        assert rg2["weekly_hours_target"] == 11.5

        # Summary includes race_goal + event_readiness when DB has data
        rs = client.get("/api/summary?lang=en")
        assert rs.status_code == 200
        body = rs.json()
        if body.get("has_data"):
            assert body["marathon"]["race_goal"]["kind"] == "custom_event"
            assert body["marathon"]["race_goal"]["is_triathlon"] is False
            er = body["marathon"]["event_readiness"]
            assert er["weekly_hours_target"] == 11.5
            assert "avg_weekly_run_hours" in er
            assert er["days_until_race"] is not None

        # Explicit clear
        p_clear = {**base, "race_goal": None}
        r3 = client.put("/api/config/athlete", json={"config": p_clear, "recompute": False})
        assert r3.status_code == 200
        assert r3.json()["config"]["race_goal"] is None
        assert r3.json()["config"]["personal"]["marathon_goal"] is None
