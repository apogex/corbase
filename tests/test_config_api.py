"""Tests for athlete config inspection, auto-seeding, validation, and atomic persistence."""

from __future__ import annotations

import os
import stat
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app


def test_get_and_update_athlete_config(tmp_path):
    cfg = get_settings()
    athlete_file = tmp_path / "athlete.yaml"

    with (
        patch.object(cfg, "athlete_config_path", athlete_file),
        TestClient(app) as client,
    ):
        # First read auto-seeds generic athlete.yaml when missing
        r = client.get("/api/config/athlete")
        assert r.status_code == 200
        assert athlete_file.exists()
        assert stat.S_IMODE(os.stat(athlete_file).st_mode) == 0o600

        data = r.json()["config"]
        assert data["personal"]["age"] == 35
        assert data["personal"]["max_hr"] == 185

        # Invalid weights sum must be rejected with 422
        bad = {**data, "recovery_weights": {"hrv": 0.5, "sleep": 0.5, "rhr": 0.5, "stress": 0.5}}
        r_bad = client.put("/api/config/athlete", json={"config": bad, "recompute": False})
        assert r_bad.status_code == 422

        # Valid update persists atomically with 0600 mode
        updated = {**data, "personal": {**data["personal"], "max_hr": 188}}
        r_ok = client.put("/api/config/athlete", json={"config": updated, "recompute": False})
        assert r_ok.status_code == 200
        assert r_ok.json()["saved"] is True
        assert stat.S_IMODE(os.stat(athlete_file).st_mode) == 0o600

        r_again = client.get("/api/config/athlete")
        assert r_again.status_code == 200
        assert r_again.json()["config"]["personal"]["max_hr"] == 188


def test_get_and_update_ui_preferences(tmp_path):
    cfg = get_settings()
    storage_file = tmp_path / "config" / "storage.json"

    with (
        patch.object(cfg, "storage_config_path", storage_file),
        TestClient(app) as client,
    ):
        ui_file = tmp_path / "config" / "ui.json"
        assert not ui_file.exists()

        # Default when ui.json does not exist
        r_default = client.get("/api/config/ui")
        assert r_default.status_code == 200
        assert r_default.json() == {"theme": "dark", "lang": "en", "persisted": False}

        # Invalid theme or lang rejected with 422
        assert client.put("/api/config/ui", json={"theme": "sepia"}).status_code == 422
        assert client.put("/api/config/ui", json={"lang": "de"}).status_code == 422

        # Partial update persists theme and preserves default lang
        r_theme = client.put("/api/config/ui", json={"theme": "light"})
        assert r_theme.status_code == 200
        assert r_theme.json() == {"theme": "light", "lang": "en", "persisted": True}
        assert ui_file.is_file()
        assert stat.S_IMODE(os.stat(ui_file).st_mode) == 0o600

        # Subsequent partial update preserves theme and updates lang
        r_lang = client.put("/api/config/ui", json={"lang": "ru"})
        assert r_lang.status_code == 200
        assert r_lang.json() == {"theme": "light", "lang": "ru", "persisted": True}

        # Subsequent GET restores persisted settings
        r_reloaded = client.get("/api/config/ui")
        assert r_reloaded.status_code == 200
        assert r_reloaded.json() == {"theme": "light", "lang": "ru", "persisted": True}

        # Corrupt ui.json falls back cleanly to defaults
        ui_file.write_text("{not valid json", encoding="utf-8")
        r_corrupt = client.get("/api/config/ui")
        assert r_corrupt.status_code == 200
        assert r_corrupt.json() == {"theme": "dark", "lang": "en", "persisted": False}


def test_optional_marathon_goal_validation_and_vo2_trend(tmp_path):
    """marathon_goal accepts null/empty/0 for non-runners and rejects invalid strings."""
    import pandas as pd
    from app.analytics.engine.marathon import compute_vo2max_trend

    cfg = get_settings()
    athlete_file = tmp_path / "athlete.yaml"

    with (
        patch.object(cfg, "athlete_config_path", athlete_file),
        TestClient(app) as client,
    ):
        base = client.get("/api/config/athlete").json()["config"]

        for empty_val in (None, "", "0", "0:00", "0:00:00"):
            payload = {**base, "personal": {**base["personal"], "marathon_goal": empty_val}}
            r = client.put("/api/config/athlete", json={"config": payload, "recompute": False})
            assert r.status_code == 200, f"Expected 200 for {empty_val!r}, got {r.text}"
            assert r.json()["config"]["personal"]["marathon_goal"] is None

        reloaded = client.get("/api/config/athlete").json()["config"]
        assert reloaded["personal"]["marathon_goal"] is None

        for bad_val in ("abc", "3:75:00", "4:12:99", "not-a-time"):
            payload = {**base, "personal": {**base["personal"], "marathon_goal": bad_val}}
            r_bad = client.put("/api/config/athlete", json={"config": payload, "recompute": False})
            assert r_bad.status_code == 422, f"Expected 422 for {bad_val!r}"

    df = pd.DataFrame(
        [
            {"date": pd.Timestamp("2026-10-01"), "type": "VO2Max", "value_num": 50.0},
            {"date": pd.Timestamp("2026-10-02"), "type": "VO2Max", "value_num": 51.0},
        ]
    )
    trend = compute_vo2max_trend(df, marathon_goal=None, age=35, gender="male")
    assert len(trend) == 2
    assert trend["goal_min"].isna().all()
    assert trend["gap_min"].isna().all()
    assert trend["predicted_min"].notna().all()


def test_dashboard_config_and_summary_widgets(tmp_path):
    """GET/PUT /api/config/dashboard persists layout and onboarding flag; /api/summary returns widgets."""
    cfg = get_settings()
    storage_file = tmp_path / "config" / "storage.json"

    with (
        patch.object(cfg, "storage_config_path", storage_file),
        TestClient(app) as client,
    ):
        r0 = client.get("/api/config/dashboard")
        assert r0.status_code == 200
        assert r0.json() == {
            "summary_layout": None,
            "customized": False,
            "onboarding_completed": False,
        }

        custom_layout = {
            "hero": ["recovery", "budget", "sleep_rhythm"],
            "kpi": ["sleep", "hrv", "rhr"],
            "extra": ["blood_pressure", "recent_journal", "unknown_widget_ignored"],
            "show_workouts": False,
        }
        r1 = client.put(
            "/api/config/dashboard",
            json={"summary_layout": custom_layout, "onboarding_completed": True},
        )
        assert r1.status_code == 200
        body = r1.json()
        assert body["customized"] is True
        assert body["onboarding_completed"] is True
        assert body["summary_layout"] == {
            "hero": ["recovery", "budget", "sleep_rhythm"],
            "kpi": ["sleep", "hrv", "rhr"],
            "extra": ["blood_pressure", "recent_journal"],
            "show_workouts": False,
        }

        r_reset = client.put("/api/config/dashboard", json={"reset_layout": True})
        assert r_reset.status_code == 200
        assert r_reset.json()["customized"] is False
        assert r_reset.json()["summary_layout"] is None
        assert r_reset.json()["onboarding_completed"] is True

        r_sum = client.get("/api/summary?lang=en")
        assert r_sum.status_code == 200
        sbody = r_sum.json()
        if sbody.get("has_data"):
            assert "widgets" in sbody
            for key in (
                "sleep_rhythm",
                "vo2max",
                "blood_pressure",
                "body_weight",
                "recent_journal",
                "training_plan",
            ):
                assert key in sbody["widgets"]
