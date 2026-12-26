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
    athlete_file = tmp_path / "athlete.json"

    with (
        patch.object(cfg, "config_dir", tmp_path),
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

    with (
        patch.object(cfg, "config_dir", tmp_path),
        TestClient(app) as client,
    ):
        prefs_file = tmp_path / "preferences.json"
        assert not prefs_file.exists()

        default_units = {
            "preset": "metric",
            "temperature": "°C",
            "distance": "km",
            "weight": "kg",
            "length": "metric",
            "energy": "kcal",
            "volume": "mL",
            "metric_overrides": {},
        }

        # Default when ui.json does not exist
        r_default = client.get("/api/config/ui")
        assert r_default.status_code == 200
        assert r_default.json() == {
            "theme": "system",
            "theme_persisted": False,
            "lang": "en",
            "persisted": False,
            "units": default_units,
            "units_persisted": False,
        }

        # Invalid theme, lang, or units rejected with 422
        assert client.put("/api/config/ui", json={"theme": "sepia"}).status_code == 422
        assert client.put("/api/config/ui", json={"lang": "de"}).status_code == 422
        assert client.put("/api/config/ui", json={"units": {"temperature": "K"}}).status_code == 422
        assert client.put(
            "/api/config/ui",
            json={"units": {"metric_overrides": {"weight": "stone_bad"}}},
        ).status_code == 422

        # Saving only lang before choosing theme must NOT lock theme into ui.json
        r_lang_only = client.put("/api/config/ui", json={"lang": "ru"})
        assert r_lang_only.status_code == 200
        assert r_lang_only.json() == {
            "theme": "system",
            "theme_persisted": False,
            "lang": "ru",
            "persisted": True,
            "units": default_units,
            "units_persisted": False,
        }
        import json as _json

        assert "theme" not in _json.loads(prefs_file.read_text(encoding="utf-8"))

        # Partial update persists theme and preserves lang without persisting units
        r_theme = client.put("/api/config/ui", json={"theme": "light"})
        assert r_theme.status_code == 200
        assert r_theme.json() == {
            "theme": "light",
            "theme_persisted": True,
            "lang": "ru",
            "persisted": True,
            "units": default_units,
            "units_persisted": False,
        }
        assert prefs_file.is_file()
        assert stat.S_IMODE(os.stat(prefs_file).st_mode) == 0o600

        # Subsequent partial update preserves theme and updates lang
        r_lang = client.put("/api/config/ui", json={"lang": "ru"})
        assert r_lang.status_code == 200
        assert r_lang.json() == {
            "theme": "light",
            "theme_persisted": True,
            "lang": "ru",
            "persisted": True,
            "units": default_units,
            "units_persisted": False,
        }

        # Persist imperial/custom units with metric override
        custom_units = {
            "preset": "imperial",
            "temperature": "°F",
            "distance": "mi",
            "weight": "lb",
            "length": "imperial",
            "energy": "kcal",
            "volume": "fl_oz",
            "metric_overrides": {"running-speed": "min/mi"},
        }
        r_units = client.put("/api/config/ui", json={"units": custom_units})
        assert r_units.status_code == 200
        assert r_units.json()["units"] == custom_units
        assert r_units.json()["units_persisted"] is True
        assert r_units.json()["theme_persisted"] is True

        # Partial theme update must NOT wipe previously saved units
        r_theme2 = client.put("/api/config/ui", json={"theme": "dark"})
        assert r_theme2.status_code == 200
        assert r_theme2.json()["units"] == custom_units
        assert r_theme2.json()["units_persisted"] is True
        assert r_theme2.json()["theme_persisted"] is True

        # Explicitly switching back to system persists "system"
        r_theme_sys = client.put("/api/config/ui", json={"theme": "system"})
        assert r_theme_sys.status_code == 200
        assert r_theme_sys.json()["theme"] == "system"
        assert r_theme_sys.json()["theme_persisted"] is True
        assert r_theme_sys.json()["units"] == custom_units

        # AI system prompt reflects saved display units
        from app.ai.gemini import _build_system_prompt

        prompt_txt = _build_system_prompt("en")
        assert "temperature=°F" in prompt_txt
        assert "distance=mi" in prompt_txt
        assert "running-speed=min/mi" in prompt_txt

        # Subsequent GET restores persisted settings
        r_reloaded = client.get("/api/config/ui")
        assert r_reloaded.status_code == 200
        assert r_reloaded.json() == {
            "theme": "system",
            "theme_persisted": True,
            "lang": "ru",
            "persisted": True,
            "units": custom_units,
            "units_persisted": True,
        }

        # Legacy preferences.json (only theme & lang) loads cleanly with units_persisted=False
        prefs_file.write_text(_json.dumps({"theme": "light", "lang": "en"}), encoding="utf-8")
        r_legacy = client.get("/api/config/ui")
        assert r_legacy.status_code == 200
        assert r_legacy.json() == {
            "theme": "light",
            "theme_persisted": True,
            "lang": "en",
            "persisted": True,
            "units": default_units,
            "units_persisted": False,
        }

        # preferences.json with only lang leaves theme_persisted=False
        prefs_file.write_text(_json.dumps({"lang": "en"}), encoding="utf-8")
        r_no_theme = client.get("/api/config/ui")
        assert r_no_theme.status_code == 200
        assert r_no_theme.json() == {
            "theme": "system",
            "theme_persisted": False,
            "lang": "en",
            "persisted": True,
            "units": default_units,
            "units_persisted": False,
        }

        # Corrupt preferences.json falls back cleanly to defaults
        prefs_file.write_text("{not valid json", encoding="utf-8")
        r_corrupt = client.get("/api/config/ui")
        assert r_corrupt.status_code == 200
        assert r_corrupt.json() == {
            "theme": "system",
            "theme_persisted": False,
            "lang": "en",
            "persisted": False,
            "units": default_units,
            "units_persisted": False,
        }


def test_optional_marathon_goal_validation_and_vo2_trend(tmp_path):
    """marathon_goal accepts null/empty/0 for non-runners and rejects invalid strings."""
    import pandas as pd
    from app.analytics.engine.marathon import compute_vo2max_trend

    cfg = get_settings()
    athlete_file = tmp_path / "athlete.json"

    with (
        patch.object(cfg, "config_dir", tmp_path),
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
        patch.object(cfg, "config_dir", tmp_path),
        TestClient(app) as client,
    ):
        r0 = client.get("/api/config/dashboard")
        assert r0.status_code == 200
        assert r0.json() == {
            "version": 2,
            "profile_preset": None,
            "active_dashboard_id": None,
            "dashboards": [],
            "summary_layout": None,
            "customized": False,
            "onboarding_completed": False,
        }

        custom_layout = {
            "hero": ["recovery", "budget", "sleep_rhythm"],
            "kpi": ["sleep", "hrv", "rhr"],
            "extra": ["blood_pressure", "recent_journal", "effort_cost", "unknown_widget_ignored"],
            "show_workouts": False,
        }
        r1 = client.put(
            "/api/config/dashboard",
            json={"summary_layout": custom_layout, "onboarding_completed": True},
        )
        assert r1.status_code == 200
        body = r1.json()
        assert body["version"] == 2
        assert body["customized"] is True
        assert body["onboarding_completed"] is True
        assert body["active_dashboard_id"] == "default"
        assert len(body["dashboards"]) == 1
        assert body["summary_layout"] == {
            "hero": ["recovery", "budget", "sleep_rhythm"],
            "kpi": ["sleep", "hrv", "rhr"],
            "extra": ["blood_pressure", "recent_journal", "effort_cost"],
            "show_workouts": False,
        }

        r_reset = client.put("/api/config/dashboard", json={"reset_layout": True})
        assert r_reset.status_code == 200
        assert r_reset.json()["customized"] is False
        assert r_reset.json()["summary_layout"] is None
        assert r_reset.json()["dashboards"] == []
        assert r_reset.json()["active_dashboard_id"] is None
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
                "effort_cost",
            ):
                assert key in sbody["widgets"]


def test_dashboard_v2_migration_and_multitab_validation(tmp_path):
    """Auto-migrates legacy v1 dashboard.json -> v2 and validates 1..5 tabs, active id, preset & names."""
    import json
    from app.config_store import migrate_configs_v1_to_v2

    cfg = get_settings()
    dash_file = tmp_path / "dashboard.json"
    dash_file.write_text(
        json.dumps(
            {
                "summary_layout": {
                    "hero": ["recovery", "sleep_rhythm"],
                    "kpi": ["sleep", "hrv"],
                    "extra": [],
                    "show_workouts": False,
                },
                "onboarding_completed": True,
            }
        ),
        encoding="utf-8",
    )

    with (
        patch.object(cfg, "config_dir", tmp_path),
        TestClient(app) as client,
    ):
        migrate_configs_v1_to_v2()
        migrated = client.get("/api/config/dashboard").json()
        assert migrated["version"] == 2
        assert migrated["customized"] is True
        assert migrated["onboarding_completed"] is True
        assert migrated["active_dashboard_id"] == "default"
        assert len(migrated["dashboards"]) == 1
        assert migrated["dashboards"][0]["id"] == "default"
        assert migrated["dashboards"][0]["layout"]["show_workouts"] is False
        assert migrated["summary_layout"] == migrated["dashboards"][0]["layout"]

        tabs = [
            {
                "id": "wellness_today",
                "preset_key": "wellness_today",
                "name": "   ",  # blank -> normalized to None
                "layout": {"hero": ["recovery"], "kpi": ["sleep"], "extra": [], "show_workouts": False},
            },
            {
                "id": "custom_2",
                "preset_key": None,
                "name": "A" * 40,  # truncated to 28 chars
                "layout": {"hero": ["budget"], "kpi": ["acwr"], "extra": ["effort_cost"], "show_workouts": True},
            },
        ]
        r_ok = client.put(
            "/api/config/dashboard",
            json={
                "profile_preset": "wellness",
                "dashboards": tabs,
                "active_dashboard_id": "custom_2",
            },
        )
        assert r_ok.status_code == 200
        b = r_ok.json()
        assert b["version"] == 2
        assert b["profile_preset"] == "wellness"
        assert b["active_dashboard_id"] == "custom_2"
        assert b["dashboards"][0]["name"] is None
        assert b["dashboards"][1]["name"] == "A" * 28
        # summary_layout mirrors active tab
        assert b["summary_layout"] == b["dashboards"][1]["layout"]

        # Reject 0 tabs
        assert client.put("/api/config/dashboard", json={"dashboards": []}).status_code == 400
        # Reject 6 tabs
        six_tabs = [
            {
                "id": f"t_{i}",
                "preset_key": None,
                "name": f"Tab {i}",
                "layout": {"hero": ["recovery"], "kpi": [], "extra": [], "show_workouts": False},
            }
            for i in range(6)
        ]
        assert client.put("/api/config/dashboard", json={"dashboards": six_tabs}).status_code == 400
        # Reject invalid active_dashboard_id
        assert (
            client.put("/api/config/dashboard", json={"active_dashboard_id": "does_not_exist"}).status_code
            == 400
        )
        # Reject invalid profile_preset
        assert (
            client.put("/api/config/dashboard", json={"profile_preset": "ultra_secret"}).status_code
            == 400
        )

        # clear_profile_preset=True explicitly clears preset without wiping dashboards
        r_clear = client.put("/api/config/dashboard", json={"clear_profile_preset": True})
        assert r_clear.status_code == 200
        assert r_clear.json()["profile_preset"] is None
        assert len(r_clear.json()["dashboards"]) == 2

        # reset_layout=True clears both dashboards and profile_preset consistently
        r_set_again = client.put("/api/config/dashboard", json={"profile_preset": "pro_lab"})
        assert r_set_again.status_code == 200
        assert r_set_again.json()["profile_preset"] == "pro_lab"
        r_reset = client.put("/api/config/dashboard", json={"reset_layout": True})
        assert r_reset.status_code == 200
        assert r_reset.json()["profile_preset"] is None
        assert r_reset.json()["dashboards"] == []
        assert r_reset.json()["active_dashboard_id"] is None
        assert r_reset.json()["customized"] is False


def test_compute_effort_cost_widget_statuses():
    """Verify all 6 status classifications of _compute_effort_cost_widget."""
    from datetime import date, timedelta
    from app.routers.summary import _compute_effort_cost_widget

    ref = date(2026, 12, 20)
    assert _compute_effort_cost_widget([], ref) is None

    # Elevated (>= +15% vs 60d baseline)
    elevated_rows = [
        {"day": ref - timedelta(days=45), "srpe_per_trimp": 2.0, "effort": 4.0},
        {"day": ref - timedelta(days=30), "srpe_per_trimp": 2.0, "effort": 4.0},
        {"day": ref - timedelta(days=2), "srpe_per_trimp": 4.0, "effort": 8.0},
    ]
    res_elev = _compute_effort_cost_widget(elevated_rows, ref)
    assert res_elev is not None
    assert res_elev["status"] == "elevated"
    assert res_elev["workouts_14d"] == 1
    assert res_elev["workouts_60d"] == 3
    assert res_elev["avg_effort_14d"] == 8.0
    assert res_elev["delta_pct"] is not None and res_elev["delta_pct"] >= 15.0

    # Easy (<= -15% vs 60d baseline)
    easy_rows = [
        {"day": ref - timedelta(days=45), "srpe_per_trimp": 4.0, "effort": 7.0},
        {"day": ref - timedelta(days=30), "srpe_per_trimp": 4.0, "effort": 7.0},
        {"day": ref - timedelta(days=1), "srpe_per_trimp": 2.0, "effort": 3.0},
    ]
    res_easy = _compute_effort_cost_widget(easy_rows, ref)
    assert res_easy is not None
    assert res_easy["status"] == "easy"
    assert res_easy["delta_pct"] is not None and res_easy["delta_pct"] <= -15.0

    # Normal (within +/- 15%)
    normal_rows = [
        {"day": ref - timedelta(days=40), "srpe_per_trimp": 3.0, "effort": 5.0},
        {"day": ref - timedelta(days=25), "srpe_per_trimp": 3.1, "effort": 5.0},
        {"day": ref - timedelta(days=3), "srpe_per_trimp": 3.2, "effort": 5.5},
    ]
    res_norm = _compute_effort_cost_widget(normal_rows, ref)
    assert res_norm is not None
    assert res_norm["status"] == "normal"

    # Insufficient baseline (< 3 workouts in 60d)
    few_rows = [
        {"day": ref - timedelta(days=3), "srpe_per_trimp": 3.0, "effort": 5.0},
        {"day": ref - timedelta(days=1), "srpe_per_trimp": 3.5, "effort": 6.0},
    ]
    res_few = _compute_effort_cost_widget(few_rows, ref)
    assert res_few is not None
    assert res_few["status"] == "insufficient_baseline"
    assert res_few["delta_pct"] is None

    # No recent (workouts in 60d but none in 14d)
    old_rows = [
        {"day": ref - timedelta(days=45), "srpe_per_trimp": 3.0, "effort": 5.0},
        {"day": ref - timedelta(days=30), "srpe_per_trimp": 3.2, "effort": 5.5},
        {"day": ref - timedelta(days=20), "srpe_per_trimp": 3.1, "effort": 5.0},
    ]
    res_old = _compute_effort_cost_widget(old_rows, ref)
    assert res_old is not None
    assert res_old["status"] == "no_recent"
    assert res_old["recent_avg"] is None
    assert res_old["workouts_14d"] == 0
    assert res_old["workouts_60d"] == 3

    # Corrupt rows (NaN, Inf, missing/invalid day) are safely skipped
    noisy_rows = [
        {"day": ref - timedelta(days=3), "srpe_per_trimp": float("nan"), "effort": 5.0},
        {"day": ref - timedelta(days=2), "srpe_per_trimp": float("inf"), "effort": 5.0},
        {"day": None, "srpe_per_trimp": 3.0, "effort": 5.0},
        {"day": "not-a-date", "srpe_per_trimp": 3.0, "effort": 5.0},
        {"day": ref - timedelta(days=1), "srpe_per_trimp": 3.0, "effort": float("nan")},
    ]
    res_noisy = _compute_effort_cost_widget(noisy_rows, ref)
    assert res_noisy is not None
    assert res_noisy["workouts_60d"] == 1
    assert res_noisy["workouts_14d"] == 1
    assert res_noisy["recent_avg"] == 3.0
    assert res_noisy["avg_effort_14d"] is None
    assert _compute_effort_cost_widget(noisy_rows[:-1], ref) is None


def test_observed_max_hr_and_daily_steps_goal_validation(tmp_path):
    from datetime import datetime, timedelta, timezone

    from app.db import close_pools, get_writer_pool, init_pools, run_migrations

    cfg = get_settings()
    db_file = tmp_path / "test_obs_hr.duckdb"
    athlete_file = tmp_path / "athlete.yaml"

    with (
        patch.object(cfg, "duckdb_path", db_file),
        patch.object(cfg, "config_dir", tmp_path),
    ):
        close_pools()
        init_pools()
        run_migrations()
        try:
            with TestClient(app) as client:
                r_empty = client.get("/api/config/athlete")
                assert r_empty.status_code == 200
                assert r_empty.json()["observed_max_hr"] is None

                # Insert valid workout peak, out-of-range outliers, and >365d old workout
                now = datetime.now(timezone.utc)
                pool = get_writer_pool()
                with pool.connection() as conn:
                    rows = [
                        (1, "HKWorkoutActivityTypeRunning", "Running", now - timedelta(days=10), 192.0, "Watch"),
                        (2, "HKWorkoutActivityTypeRunning", "Running", now - timedelta(days=30), 255.0, "Watch"),  # outlier > 230
                        (3, "HKWorkoutActivityTypeWalking", "Walking", now - timedelta(days=5), 95.0, "Watch"),     # outlier < 120
                        (4, "HKWorkoutActivityTypeCycling", "Cycling", now - timedelta(days=400), 205.0, "Watch"),  # > 365 days old
                        (5, "HKWorkoutActivityTypeCycling", "Cycling", now - timedelta(days=20), 184.0, "Watch"),
                    ]
                    for wid, act, dtype, st, hr_max, src in rows:
                        conn.execute(
                            """
                            INSERT INTO workouts (id, activity_type, display_type, start_at, end_at, duration_min, hr_max, source_name)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                            """,
                            (wid, act, dtype, st, st + timedelta(minutes=45), 45.0, hr_max, src),
                        )

                r_hr = client.get("/api/config/athlete")
                assert r_hr.status_code == 200
                obs = r_hr.json()["observed_max_hr"]
                assert obs is not None
                assert obs["bpm"] == 192
                assert obs["workout_type"] == "HKWorkoutActivityTypeRunning"
                assert obs["date"] == (now - timedelta(days=10)).date().isoformat()

                # daily_steps_goal bounds check
                data = r_hr.json()["config"]
                for bad_steps in (500, 60000):
                    bad_cfg = {**data, "personal": {**data["personal"], "daily_steps_goal": bad_steps}}
                    r_bad = client.put("/api/config/athlete", json={"config": bad_cfg, "recompute": False})
                    assert r_bad.status_code == 422

                ok_cfg = {**data, "personal": {**data["personal"], "daily_steps_goal": 12500}}
                r_ok = client.put("/api/config/athlete", json={"config": ok_cfg, "recompute": False})
                assert r_ok.status_code == 200
                assert r_ok.json()["config"]["personal"]["daily_steps_goal"] == 12500
        finally:
            close_pools()
