"""Tests for Multi-Sport Training Plan persistence, workout matching, and AI context integration."""

from __future__ import annotations

import os
import stat
from datetime import date, datetime, timezone
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.ai.tools import build_compact_snapshot, get_training_plan
from app.config import get_settings
from app.main import app
from app.plan.matcher import match_day_sessions, sport_family
from app.plan.store import format_ai_plan_block


def test_training_plan_crud_move_and_apply(tmp_path):
    cfg = get_settings()
    plan_file = tmp_path / "training_plan.json"

    with (
        patch.object(cfg, "training_plan_path", plan_file),
        patch("app.plan.store.get_local_today", return_value=date(2026, 12, 17)),
        TestClient(app) as client,
    ):
        # 1. Create 2 sessions on the same day (2-a-day)
        r1 = client.post(
            "/api/plan/sessions",
            json={
                "day": "2026-12-17",
                "sport": "Mobility",
                "title": "AM Mobility & Core",
                "duration_min": 25,
                "trimp": 16,
            },
        )
        assert r1.status_code == 200
        s1 = r1.json()["session"]
        assert plan_file.exists()
        assert stat.S_IMODE(os.stat(plan_file).st_mode) == 0o600

        r2 = client.post(
            "/api/plan/sessions",
            json={
                "day": "2026-12-17",
                "sport": "Trainer",
                "title": "PM Threshold 4x6m",
                "duration_min": 60,
                "trimp": 92,
                "detail": "235W · Z4",
            },
        )
        assert r2.status_code == 200
        s2 = r2.json()["session"]
        assert s2["order"] > s1["order"]

        # 2. Validation errors & 404
        assert (
            client.post(
                "/api/plan/sessions",
                json={"day": "2026-99-99", "sport": "Trainer", "title": "Bad", "duration_min": 45, "trimp": 40},
            ).status_code
            == 400
        )
        assert (
            client.post(
                "/api/plan/sessions",
                json={"day": "2026-12-18", "sport": "   ", "title": "Bad", "duration_min": 45, "trimp": 40},
            ).status_code
            == 400
        )
        assert client.put("/api/plan/sessions/ps_missing", json={"day": "2026-12-18"}).status_code == 404
        assert client.delete("/api/plan/sessions/ps_missing").status_code == 404

        # 3. Move session forward and backward + edit fields
        r_move_fwd = client.put(f"/api/plan/sessions/{s2['id']}", json={"day": "2026-12-19", "title": "Sat Ride"})
        assert r_move_fwd.status_code == 200
        assert r_move_fwd.json()["session"]["day"] == "2026-12-19"
        assert r_move_fwd.json()["session"]["title"] == "Sat Ride"

        r_move_back = client.put(f"/api/plan/sessions/{s2['id']}", json={"day": "2026-12-16"})
        assert r_move_back.status_code == 200
        assert r_move_back.json()["session"]["day"] == "2026-12-16"

        # 4. Apply AI plan for next week (Mon Dec 21 - Sun Dec 27) with a rest day on Dec 25
        # First add a stale session on Dec 25 to verify replace_range clears rest days too
        client.post(
            "/api/plan/sessions",
            json={"day": "2026-12-25", "sport": "Run", "title": "Old Friday Run", "duration_min": 45, "trimp": 60},
        )
        r_apply = client.post(
            "/api/plan/apply",
            json={
                "replace_start": "2026-12-21",
                "replace_end": "2026-12-27",
                "mode": "replace_range",
                "sessions": [
                    {"day": "2026-12-21", "sport": "Strength", "title": "Lower + Core", "duration_min": 45, "trimp": 40},
                    {"day": "2026-12-23", "sport": "Mobility", "title": "AM Mobility", "duration_min": 20, "trimp": 14},
                    {"day": "2026-12-23", "sport": "Swimming", "title": "PM Pool Swim", "duration_min": 40, "trimp": 45},
                ],
            },
        )
        assert r_apply.status_code == 200
        assert r_apply.json()["applied_count"] == 3

        # Verify GET /api/plan keeps Dec 16 & Dec 17 sessions while clearing Dec 25 rest day
        r_get = client.get("/api/plan?start=2026-12-14&end=2026-12-27&lang=en")
        assert r_get.status_code == 200
        data = r_get.json()
        days_map = {d["day"]: d["sessions"] for w in data["weeks"] for d in w["days"]}
        assert len(days_map["2026-12-16"]) >= 1
        assert len(days_map["2026-12-17"]) >= 1
        assert len(days_map["2026-12-23"]) == 2
        assert days_map["2026-12-25"] == []

        # 5. Clear range
        r_clr = client.delete("/api/plan/range?start=2026-12-21&end=2026-12-27")
        assert r_clr.status_code == 200
        assert r_clr.json()["deleted_count"] == 3

        # 6. Delete single session
        assert client.delete(f"/api/plan/sessions/{s1['id']}").status_code == 200

        # 7. Groomed known_sports deduplicates synonyms (e.g. Swim vs Swimming, Outdoor Run vs Run)
        r_en = client.get("/api/plan?lang=en")
        assert r_en.status_code == 200
        ks_en = r_en.json()["known_sports"]
        assert not ("Swim" in ks_en and "Swimming" in ks_en)
        assert not ("Outdoor Run" in ks_en and "Run" in ks_en)
        assert not ("Outdoor Cycling" in ks_en and "Cycling" in ks_en)
        if "Other Workout" in ks_en:
            assert ks_en[-1] == "Other Workout"


def test_workout_matching_and_status_transitions():
    assert sport_family("Trainer") == "cycling"
    assert sport_family("Велостанок") == "cycling"
    assert sport_family("Treadmill") == "running"
    assert sport_family("Strength") == "strength"
    assert sport_family("Swimming") == "swimming"
    assert sport_family("Custom Slackline") == "other"

    today_iso = "2026-12-17"

    # Past day with 2-a-day planned + 2 matching actuals (1 completed, 1 partial) + 1 bonus actual
    res_past = match_day_sessions(
        day_iso="2026-12-16",
        today_iso=today_iso,
        planned=[
            {"id": "p1", "sport": "Mobility", "title": "AM Mobility", "duration_min": 20, "trimp": 15, "detail": "", "note": "", "source": "manual", "order": 0},
            {"id": "p2", "sport": "Trainer", "title": "PM Z2 Ride", "duration_min": 60, "trimp": 80, "detail": "", "note": "", "source": "manual", "order": 1},
        ],
        actuals=[
            {
                "id": 101,
                "activity_type": "HKWorkoutActivityTypeYoga",
                "display_type": "Yoga",
                "start_at": datetime(2026, 12, 16, 8, 0, tzinfo=timezone.utc),
                "duration_min": 22,
                "trimp": 16,
                "indoor": True,
            },
            {
                "id": 102,
                "activity_type": "HKWorkoutActivityTypeCycling",
                "display_type": "Indoor Cycling",
                "start_at": datetime(2026, 12, 16, 18, 0, tzinfo=timezone.utc),
                "duration_min": 30,
                "trimp": 38,
                "indoor": True,
            },
            {
                "id": 103,
                "activity_type": "HKWorkoutActivityTypeSwimming",
                "display_type": "Swim",
                "start_at": datetime(2026, 12, 16, 20, 0, tzinfo=timezone.utc),
                "duration_min": 30,
                "trimp": 35,
                "indoor": True,
            },
        ],
        lang="en",
    )
    by_id = {x["id"]: x for x in res_past}
    assert by_id["p1"]["status"] == "completed"
    assert by_id["p1"]["actual"]["workout_id"] == 101
    assert by_id["p2"]["status"] == "partial"
    assert by_id["p2"]["actual"]["workout_id"] == 102
    assert by_id["act-103"]["status"] == "unplanned"

    # Past unmatched planned Run vs unrelated Strength stays honest (missed + bonus)
    res_mismatch = match_day_sessions(
        day_iso="2026-12-15",
        today_iso=today_iso,
        planned=[{"id": "p_run", "sport": "Run", "title": "8 km Run", "duration_min": 42, "trimp": 60, "detail": "", "note": "", "source": "manual", "order": 0}],
        actuals=[
            {
                "id": 201,
                "activity_type": "HKWorkoutActivityTypeTraditionalStrengthTraining",
                "display_type": "Strength Training",
                "start_at": datetime(2026, 12, 15, 18, 0, tzinfo=timezone.utc),
                "duration_min": 45,
                "trimp": 40,
                "indoor": True,
            }
        ],
        lang="en",
    )
    m_by_id = {x["id"]: x for x in res_mismatch}
    assert m_by_id["p_run"]["status"] == "missed"
    assert m_by_id["act-201"]["status"] == "unplanned"

    # Future planned workout remains 'planned'
    res_future = match_day_sessions(
        day_iso="2026-12-20",
        today_iso=today_iso,
        planned=[{"id": "p_fut", "sport": "Treadmill", "title": "Easy Jog", "duration_min": 35, "trimp": 45, "detail": "", "note": "", "source": "ai", "order": 0}],
        actuals=[],
        lang="en",
    )
    assert res_future[0]["status"] == "planned"


def test_training_plan_ai_snapshot_and_tool(tmp_path):
    cfg = get_settings()
    plan_file = tmp_path / "training_plan.json"
    fixed_today = date(2026, 12, 17)

    with (
        patch.object(cfg, "training_plan_path", plan_file),
        patch("app.plan.store.get_local_today", return_value=fixed_today),
        patch("app.ai.tools.get_local_today", return_value=fixed_today),
        patch("app.ai.tools.get_summary", return_value={"has_data": False}),
        patch("app.ai.tools.get_workouts_detail", return_value={"workouts": []}),
        patch("app.ai.tools.format_ai_journal_block", return_value=""),
    ):
        # Empty plan -> Today= present, TrainingPlan omitted (0 extra tokens)
        assert format_ai_plan_block(today=fixed_today) == ""
        snap_empty = build_compact_snapshot()
        assert snap_empty.startswith("Today=2026-12-17 (Thu)")
        assert "TrainingPlan(" not in snap_empty

        with TestClient(app) as client:
            client.post(
                "/api/plan/sessions",
                json={
                    "day": "2026-12-21",
                    "sport": "Trainer",
                    "title": "Sweet Spot 3x10m",
                    "duration_min": 60,
                    "trimp": 85,
                },
            )

        snap_filled = build_compact_snapshot()
        assert "TrainingPlan(" in snap_filled
        assert "2026-12-21: Trainer 'Sweet Spot 3x10m' (60m, 85T)" in snap_filled

        tool_res = get_training_plan(days_back=7, days_ahead=14)
        assert tool_res["today"] == "2026-12-17"
        assert any(d["day"] == "2026-12-21" for d in tool_res["days"])
