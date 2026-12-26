"""End-to-end FastAPI endpoint tests across all 6 timeframes (1D..1Y)."""

from fastapi.testclient import TestClient

from app.main import app


def test_health_and_categories_and_summary():
    with TestClient(app) as client:
        r = client.get("/api/health")
        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "ok"
        assert body["sample_rows"] > 0

        cats = client.get("/api/categories")
        assert cats.status_code == 200
        cat_names = [c["name"] for c in cats.json()["categories"]]
        assert "Training & Readiness" in cat_names
        assert "Heart" in cat_names
        assert "Sleep" in cat_names

        summary = client.get("/api/summary")
        assert summary.status_code == 200
        s_body = summary.json()
        assert s_body["has_data"] is True
        assert s_body["readiness"]["status"] in ("GO", "CAUTION", "NO-GO")


def test_metric_series_all_timeframes():
    with TestClient(app) as client:
        for short_key in (
            "hrv",
            "heart-rate",
            "sleep",
            "steps",
            "recovery-score",
            "workload-ratio-acwr",
        ):
            for rng in ("1D", "1W", "1M", "3M", "6M", "1Y", "ALL"):
                resp = client.get(f"/api/metrics/{short_key}/series?range={rng}")
                assert resp.status_code == 200, f"Failed for {short_key} {rng}: {resp.text}"
                payload = resp.json()
                assert payload["range"] == rng
                assert "max_end_date" in payload
                assert "series" in payload
                assert "stats" in payload


def test_metric_series_future_end_clamped_and_all_range():
    with TestClient(app) as client:
        resp_future = client.get("/api/metrics/hrv/series?range=1W&end=2099-01-01")
        assert resp_future.status_code == 200
        fut = resp_future.json()
        assert fut["end_date"] == fut["max_end_date"]
        assert fut["end_date"] < "2099-01-01"

        resp_all = client.get("/api/metrics/hrv/series?range=ALL")
        assert resp_all.status_code == 200
        all_data = resp_all.json()
        assert all_data["stats"]["count"] > 365
        assert all_data["stats"]["delta_pct"] is None
        assert all_data["start_date"] < "2025-01-01"


def test_workouts_and_ingest_status():
    with TestClient(app) as client:
        w = client.get("/api/workouts?range=1M")
        assert w.status_code == 200
        assert "workouts" in w.json()

        st = client.get("/api/ingest/status")
        assert st.status_code == 200
        assert "recent_logs" in st.json()


def test_summary_current_week_trimp_budget():
    with TestClient(app) as client:
        # 2026-12-02 is Wednesday -> Mon=2026-11-30 .. Sun=2026-12-06
        resp = client.get("/api/summary?as_of=2026-12-02")
        assert resp.status_code == 200
        forecast = resp.json()["forecast"]

        assert forecast["week_start"] == "2026-11-30"
        assert forecast["week_end"] == "2026-12-06"
        assert forecast["days_remaining"] == 4
        assert forecast["completed_trimp"] >= 0
        assert forecast["remaining_recommended"] >= 0
        assert forecast["safe_budget_min"] <= forecast["recommended_budget"] <= forecast["safe_budget_max"]

        bars = forecast["trimp_7d"]
        assert len(bars) == 7
        assert [b["weekday"] for b in bars] == [0, 1, 2, 3, 4, 5, 6]
        assert bars[0]["day"] == "2026-11-30"
        assert bars[0]["is_future"] is False
        assert bars[2]["day"] == "2026-12-02"
        assert bars[2]["is_today"] is True
        assert bars[3]["is_future"] is True
        assert bars[6]["day"] == "2026-12-06"


def test_unified_blood_pressure_and_vitals_thresholds():
    with TestClient(app) as client:
        cats_en = client.get("/api/categories?lang=en").json()["categories"]
        heart_en = next(c for c in cats_en if c["key"] == "Heart")
        short_keys_en = {m["short_key"]: m for m in heart_en["metrics"]}
        assert "blood-pressure" in short_keys_en
        assert "blood-pressure-systolic" not in short_keys_en
        assert "blood-pressure-diastolic" not in short_keys_en
        assert short_keys_en["blood-pressure"]["has_data"] is True
        assert short_keys_en["blood-pressure"]["latest_display"] is not None
        assert "/" in short_keys_en["blood-pressure"]["latest_display"]

        cats_ru = client.get("/api/categories?lang=ru").json()["categories"]
        heart_ru = next(c for c in cats_ru if c["key"] == "Heart")
        bp_ru = next(m for m in heart_ru["metrics"] if m["short_key"] == "blood-pressure")
        assert bp_ru["display_name"] == "Артериальное давление (BP)"

        bp_1w = client.get("/api/metrics/blood-pressure/series?range=1W")
        assert bp_1w.status_code == 200
        d1w = bp_1w.json()
        assert d1w["chart_type"] == "blood_pressure"
        assert d1w["thresholds"] == {"sys_normal": 120, "dia_normal": 80}
        assert len(d1w["series"]) > 0
        assert d1w["summary"]["latest_sys"] is not None
        assert d1w["summary"]["latest_dia"] is not None
        assert d1w["summary"]["pulse_pressure_avg"] > 0

        bp_all = client.get("/api/metrics/blood-pressure/series?range=ALL")
        assert bp_all.status_code == 200
        assert len(bp_all.json()["series"]) >= len(d1w["series"])

        vo = client.get("/api/metrics/vitals-overview/series?range=1M")
        assert vo.status_code == 200
        th = vo.json()["thresholds"]
        assert th["baseline"] == 0.0
        assert th["normal_low"] == -0.3
        assert th["normal_high"] == 0.3
        assert th["temp_caution"] == 0.35
        assert th["temp_spike"] >= 0.35


def test_summary_redesign_additive_fields(tmp_path):
    """GET /api/summary returns additive v2.0.0 fields without breaking existing keys."""
    from unittest.mock import patch
    from app.config import get_settings

    cfg = get_settings()
    athlete_file = tmp_path / "athlete.yaml"

    with (
        patch.object(cfg, "config_dir", tmp_path),
        TestClient(app) as client,
    ):
        # Default athlete.yaml (no daily_steps_goal explicitly written yet) -> fallback 10000
        r_cfg = client.get("/api/config/athlete")
        assert r_cfg.status_code == 200
        athlete_cfg = r_cfg.json()["config"]
        assert athlete_cfg["personal"]["daily_steps_goal"] == 10000

        r_sum = client.get("/api/summary?as_of=2026-12-02")
        assert r_sum.status_code == 200
        body = r_sum.json()
        assert body["has_data"] is True

        activity = body["kpis"]["activity"]
        assert "steps_yesterday" in activity
        assert "steps_7d_avg" in activity
        assert activity["steps_goal"] == 10000
        assert len(activity["sparkline"]) <= 15

        slp = body["kpis"]["sleep"]
        assert slp["goal_min"] == athlete_cfg["personal"]["total_sleep_goal_min"]

        vitals = body["kpis"]["vitals"]
        assert "rr_baseline_30d" in vitals
        assert vitals["asymmetry_caution"] == athlete_cfg["personal"]["max_safe_asymmetry"]
        assert vitals["asymmetry_nogo"] == athlete_cfg["personal"]["max_hard_asymmetry"]

        sr = body["widgets"]["sleep_rhythm"]
        if sr is not None:
            assert "social_jetlag_min" in sr
            assert "avg_bedtime_min" in sr
            assert "avg_wake_min" in sr
            if sr["avg_bedtime_min"] is not None:
                assert 0 <= sr["avg_bedtime_min"] < 1440
            if sr["avg_wake_min"] is not None:
                assert 0 <= sr["avg_wake_min"] < 1440

        vo2 = body["widgets"]["vo2max"]
        if vo2 is not None:
            assert isinstance(vo2["day"], str) and len(vo2["day"]) == 10

        tp = body["widgets"]["training_plan"]
        if tp is not None:
            for item in tp["upcoming"]:
                assert "distance_km" in item

        # Custom daily_steps_goal in athlete.yaml is respected by GET /api/summary
        custom_cfg = {
            **athlete_cfg,
            "personal": {**athlete_cfg["personal"], "daily_steps_goal": 12500},
        }
        r_upd = client.put("/api/config/athlete", json={"config": custom_cfg, "recompute": False})
        assert r_upd.status_code == 200
        assert r_upd.json()["config"]["personal"]["daily_steps_goal"] == 12500

        r_sum2 = client.get("/api/summary?as_of=2026-12-02")
        assert r_sum2.status_code == 200
        assert r_sum2.json()["kpis"]["activity"]["steps_goal"] == 12500

        # Structured readiness.signals[] present alongside legacy readiness.reasons[]
        readiness = r_sum2.json()["readiness"]
        assert isinstance(readiness.get("reasons"), list)
        signals = readiness.get("signals")
        assert isinstance(signals, list) and len(signals) > 0
        for sig in signals:
            assert sig["id"] in ("recovery", "hrv", "acwr", "gait", "rhr", "temp", "rr", "cycle")
            assert sig["severity"] in ("danger", "caution", "positive", "info", "neutral")
            assert isinstance(sig["state_key"], str) and sig["state_key"]
            assert isinstance(sig["detail"], str) and sig["detail"]
            assert "target_metric" in sig
            assert "widget_id" in sig
            assert "gauge" in sig


def test_build_readiness_signals_scenarios_and_sorting():
    """build_readiness_signals matches compute_readiness_gate branches and sorts by severity."""
    from app.analytics.engine.models import build_readiness_signals

    cfg = {
        "readiness_gate": {
            "go_recovery_min": 50,
            "caution_recovery_min": 35,
            "low_days_nogo": 3,
            "trend_window_days": 4,
            "hrv_z_caution": -0.5,
            "rhr_caution_delta": 3.0,
            "go_acwr_low": 0.8,
            "go_acwr_high": 1.3,
            "nogo_acwr": 1.5,
        },
        "personal": {
            "max_safe_asymmetry": 3.0,
            "max_hard_asymmetry": 5.0,
            "wrist_temp_caution_threshold": 0.35,
        },
    }

    # GO scenario (normal gait is omitted as a conditional signal)
    go_sigs = build_readiness_signals(
        recovery_score=78.6,
        acwr=1.04,
        asymmetry_7d_avg=1.82,
        config=cfg,
        hrv_z_7d=0.42,
    )
    assert [s["id"] for s in go_sigs] == ["recovery", "hrv", "acwr"]
    assert all(s["severity"] == "positive" for s in go_sigs)
    assert all(s["gauge"] is not None for s in go_sigs)

    # CAUTION scenario (screenshot-like: Recovery + Temp + ACWR low, HRV normal; gait < 3% omitted)
    caution_sigs = build_readiness_signals(
        recovery_score=42.4,
        acwr=0.06,
        asymmetry_7d_avg=2.54,
        config=cfg,
        hrv_z_7d=-0.13,
        wrist_temp_delta=0.41,
    )
    assert [s["id"] for s in caution_sigs] == ["recovery", "temp", "acwr", "hrv"]
    assert [s["severity"] for s in caution_sigs] == [
        "caution",
        "caution",
        "caution",
        "positive",
    ]
    assert caution_sigs[0]["widget_id"] == "recovery"
    assert caution_sigs[1]["widget_id"] == "vitals"

    # NO-GO scenario with 2 danger, 3 caution, 1 positive + cycle info (gait < 3% omitted)
    nogo_sigs = build_readiness_signals(
        recovery_score=24.1,
        acwr=1.12,
        asymmetry_7d_avg=2.1,
        config=cfg,
        recovery_history=[28.0, 26.0, 24.1],
        hrv_z_7d=-0.88,
        rhr=58.0,
        rhr_baseline=52.8,
        wrist_temp_delta=0.92,
        temp_spike=True,
        rr_spike=True,
        rr_avg=18.2,
        rr_baseline=14.4,
        cycle_phase="luteal",
        temp_baseline_mode="cycle_luteal",
    )
    assert [(s["id"], s["severity"]) for s in nogo_sigs] == [
        ("temp", "danger"),
        ("recovery", "danger"),
        ("rhr", "caution"),
        ("rr", "caution"),
        ("hrv", "caution"),
        ("acwr", "positive"),
        ("cycle", "info"),
    ]
    rec_sig = next(s for s in nogo_sigs if s["id"] == "recovery")
    assert rec_sig["state_key"] == "sustained_low"
    assert rec_sig["thresholds"]["low_days"] == 3
    assert rec_sig["thresholds"]["window_days"] == 3

    # Missing ACWR -> neutral signal without gauge; missing gait is omitted
    sparse_sigs = build_readiness_signals(
        recovery_score=65.0,
        acwr=None,
        asymmetry_7d_avg=None,
        config=cfg,
    )
    neutral_ids = {s["id"]: s for s in sparse_sigs if s["severity"] == "neutral"}
    assert set(neutral_ids.keys()) == {"acwr"}
    assert all(s["gauge"] is None and s["state_key"] == "unavailable" for s in neutral_ids.values())
    assert all(s["id"] != "gait" for s in sparse_sigs)

    # Conditional gait signal parity with compute_readiness_gate
    from app.analytics.engine.models import compute_readiness_gate

    elevated_sigs = build_readiness_signals(
        recovery_score=70.0,
        acwr=1.0,
        asymmetry_7d_avg=3.4,
        config=cfg,
    )
    gait_caution = next(s for s in elevated_sigs if s["id"] == "gait")
    assert gait_caution["severity"] == "caution"
    assert gait_caution["state_key"] == "monitor"
    assert gait_caution["gauge"] is not None
    gate_st, gate_rs = compute_readiness_gate(70.0, 1.0, 3.4, cfg)
    assert gate_st == "CAUTION"
    assert any("Gait Asymmetry" in r for r in gate_rs)

    danger_sigs = build_readiness_signals(
        recovery_score=70.0,
        acwr=1.0,
        asymmetry_7d_avg=5.2,
        config=cfg,
    )
    gait_danger = next(s for s in danger_sigs if s["id"] == "gait")
    assert gait_danger["severity"] == "danger"
    assert gait_danger["state_key"] == "high_risk"
    assert gait_danger["gauge"] is not None
    gate_st, gate_rs = compute_readiness_gate(70.0, 1.0, 5.2, cfg)
    assert gate_st == "NO-GO"
    assert any("Gait Asymmetry" in r for r in gate_rs)

    for normal_asym in (2.1, None):
        gate_st, gate_rs = compute_readiness_gate(70.0, 1.0, normal_asym, cfg)
        assert gate_st == "GO"
        assert not any("Asymmetry" in r for r in gate_rs)


def test_summary_includes_readiness_thresholds(tmp_path):
    from datetime import date
    from unittest.mock import patch

    import yaml

    from app.config import get_settings
    from app.db import close_pools, get_writer_pool, init_pools, run_migrations

    cfg = get_settings()
    db_file = tmp_path / "summary_thresholds.duckdb"
    athlete_file = tmp_path / "athlete.yaml"

    athlete_data = {
        "personal": {
            "age": 34,
            "gender": "male",
            "hrv_baseline_days": 60,
            "hrv_night_hours": [22, 9],
            "resting_hr_baseline_days": 30,
            "rr_baseline_days": 14,
            "rr_spike_threshold": 1.5,
            "wrist_temp_baseline_days": 30,
            "wrist_temp_spike_threshold": 0.5,
            "deep_sleep_goal_min": 60,
            "rem_sleep_goal_min": 90,
            "total_sleep_goal_min": 480,
            "max_safe_asymmetry": 3.0,
            "max_hard_asymmetry": 5.0,
            "max_hr": 186,
            "daily_steps_goal": 10000,
            "calibration_factor": 1.0,
        },
        "recovery_weights": {"hrv": 0.30, "rhr": 0.25, "sleep": 0.45, "stress": 0.0},
        "acwr": {
            "acute_days": 7,
            "chronic_days": 42,
            "seed_days": 28,
            "sweet_spot_low": 0.8,
            "sweet_spot_high": 1.3,
            "danger_threshold": 1.5,
            "detraining_below": 0.5,
            "target_acwr": 1.1,
            "max_weekly_increase": 0.15,
            "max_gap_fill_days": 14,
        },
        "workout_intensity": {"default": 1.0},
        "readiness_gate": {
            "go_recovery_min": 58,
            "caution_recovery_min": 42,
            "low_days_nogo": 3,
            "trend_window_days": 4,
            "hrv_z_caution": -0.5,
        },
        "run_vdot": {
            "window_days": 42,
            "min_runs": 3,
            "min_distance_km": 3.0,
            "min_duration_min": 15,
            "calibration_factor": 1.0,
        },
        "gap_lookback_days": 90,
    }
    athlete_file.write_text(yaml.safe_dump(athlete_data, sort_keys=False), encoding="utf-8")

    with (
        patch.object(cfg, "duckdb_path", db_file),
        patch.object(cfg, "config_dir", tmp_path),
    ):
        close_pools()
        init_pools()
        run_migrations()
        try:
            pool = get_writer_pool()
            with pool.connection() as conn:
                conn.execute(
                    """
                    INSERT INTO daily_analytics (day, recovery_score, readiness_status)
                    VALUES (?, ?, ?)
                    """,
                    (date(2026, 12, 20), 61.0, "GO"),
                )
            with TestClient(app) as client:
                r = client.get("/api/summary?lang=en")
                assert r.status_code == 200
                payload = r.json()
                assert payload["has_data"] is True
                assert payload["readiness"]["thresholds"] == {
                    "caution_recovery_min": 42.0,
                    "go_recovery_min": 58.0,
                    "rhr_caution_delta": 3.0,
                    "hrv_z_caution": -0.5,
                    "temp_caution": 0.35,
                    "temp_spike": 0.5,
                    "asymmetry_caution": 3.0,
                    "asymmetry_nogo": 5.0,
                }
                assert payload["readiness"]["weights"] == {
                    "hrv": 0.30,
                    "rhr": 0.25,
                    "sleep": 0.45,
                    "stress": 0.0,
                }
        finally:
            close_pools()


def test_config_thresholds_propagate_to_summary_and_metrics(tmp_path):
    from datetime import date, timedelta
    from unittest.mock import patch

    import yaml

    from app.analytics.engine.models import evaluate_readiness
    from app.config import get_settings
    from app.db import close_pools, get_writer_pool, init_pools, run_migrations

    cfg = get_settings()
    db_file = tmp_path / "config_sot.duckdb"
    athlete_file = tmp_path / "athlete.yaml"

    athlete_data = {
        "personal": {
            "age": 34,
            "gender": "male",
            "hrv_baseline_days": 45,
            "hrv_night_hours": [22, 9],
            "resting_hr_baseline_days": 21,
            "rr_baseline_days": 10,
            "rr_spike_threshold": 2.2,
            "wrist_temp_baseline_days": 30,
            "wrist_temp_caution_threshold": 0.25,
            "wrist_temp_spike_threshold": 0.75,
            "deep_sleep_goal_min": 60,
            "rem_sleep_goal_min": 90,
            "total_sleep_goal_min": 480,
            "max_safe_asymmetry": 2.2,
            "max_hard_asymmetry": 4.1,
            "max_hr": 186,
            "daily_steps_goal": 12500,
            "calibration_factor": 1.0,
        },
        "race_goal": {
            "kind": "run_marathon",
            "target_time": "3:15:00",
        },
        "recovery_weights": {"hrv": 0.40, "rhr": 0.25, "sleep": 0.35, "stress": 0.0},
        "acwr": {
            "acute_days": 7,
            "chronic_days": 42,
            "seed_days": 28,
            "sweet_spot_low": 0.9,
            "sweet_spot_high": 1.25,
            "danger_threshold": 1.6,
            "detraining_below": 0.5,
            "target_acwr": 1.1,
            "max_weekly_increase": 0.15,
            "max_gap_fill_days": 14,
        },
        "workout_intensity": {"default": 1.0},
        "readiness_gate": {
            "go_recovery_min": 65,
            "caution_recovery_min": 55,
            "low_days_nogo": 3,
            "trend_window_days": 4,
            "hrv_z_caution": -0.8,
            "rhr_caution_delta": 5.0,
        },
        "run_vdot": {
            "window_days": 42,
            "min_runs": 3,
            "min_distance_km": 3.0,
            "min_duration_min": 15,
            "calibration_factor": 1.0,
        },
        "gap_lookback_days": 90,
    }
    athlete_file.write_text(yaml.safe_dump(athlete_data, sort_keys=False), encoding="utf-8")

    # Verify evaluate_readiness uses rr_spike_threshold for RR signal gauge/thresholds.
    _, _, live_sigs = evaluate_readiness(
        recovery_score=70.0,
        acwr=1.1,
        asymmetry_7d_avg=1.0,
        config=athlete_data,
        rr_spike=True,
        rr_avg=17.0,
        rr_baseline=14.0,
    )
    rr_sig = next(s for s in live_sigs if s["id"] == "rr")
    assert rr_sig["thresholds"]["ok_min"] == 11.8
    assert rr_sig["thresholds"]["ok_max"] == 16.2
    assert rr_sig["gauge"]["ok_min"] == 11.8
    assert rr_sig["gauge"]["ok_max"] == 16.2

    with (
        patch.object(cfg, "duckdb_path", db_file),
        patch.object(cfg, "config_dir", tmp_path),
    ):
        close_pools()
        init_pools()
        run_migrations()
        try:
            today = date(2026, 12, 20)
            pool = get_writer_pool()
            with pool.connection() as conn:
                # Seed 15 days so RR baseline window (10d) differs from 14d/30d.
                for offset in range(15, 0, -1):
                    d = today - timedelta(days=offset)
                    rr = 14.0 if offset <= 10 else 24.0
                    conn.execute(
                        "INSERT INTO daily_analytics (day, rr_avg) VALUES (?, ?)",
                        (d, rr),
                    )
                conn.execute(
                    """
                    INSERT INTO daily_analytics (
                        day, recovery_score, readiness_status, acwr, acwr_risk,
                        rr_avg, wrist_temp_c, wrist_temp_delta, steps_dedup,
                        marathon_pred_vo2_min
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (today, 60.0, "GO", 1.35, "✅ Sweet Spot", 15.0, 36.6, 0.30, 8000, 198.0),
                )

            with TestClient(app) as client:
                s = client.get("/api/summary?lang=en")
                assert s.status_code == 200
                summary = s.json()
                assert summary["readiness"]["thresholds"] == {
                    "caution_recovery_min": 55.0,
                    "go_recovery_min": 65.0,
                    "rhr_caution_delta": 5.0,
                    "hrv_z_caution": -0.8,
                    "temp_caution": 0.25,
                    "temp_spike": 0.75,
                    "asymmetry_caution": 2.2,
                    "asymmetry_nogo": 4.1,
                }
                # Stored readiness_status was GO, but live config (60 < go_recovery_min 65, acwr 1.35 > 1.25) gives CAUTION.
                assert summary["readiness"]["status"] == "CAUTION"
                assert "High" in (summary["kpis"]["load"]["acwr_risk"] or "")
                assert summary["kpis"]["hrv"]["baseline_days"] == 45
                assert summary["kpis"]["rhr"]["baseline_days"] == 21
                assert summary["kpis"]["rhr"]["caution_delta"] == 5.0
                assert summary["kpis"]["vitals"]["temp_caution"] == 0.25
                assert summary["kpis"]["vitals"]["rr_baseline_days"] == 10
                assert summary["kpis"]["vitals"]["rr_baseline_30d"] == 14.0
                assert summary["kpis"]["vitals"]["asymmetry_caution"] == 2.2
                assert summary["kpis"]["vitals"]["asymmetry_nogo"] == 4.1
                assert summary["kpis"]["activity"]["steps_goal"] == 12500

                rec = client.get("/api/metrics/recovery-score/series?range=1M").json()
                assert rec["thresholds"]["go_min"] == 65.0
                assert rec["thresholds"]["caution_min"] == 55.0

                acwr = client.get("/api/metrics/workload-ratio-acwr/series?range=1M").json()
                assert acwr["thresholds"] == {"sweet_low": 0.9, "sweet_high": 1.25, "danger": 1.6}

                m_fc = client.get("/api/metrics/marathon-prediction/series?range=1M").json()
                assert m_fc["thresholds"] == {"goal_min": 195.0}

                vitals = client.get("/api/metrics/vitals-overview/series?range=1M").json()
                assert vitals["thresholds"]["temp_caution"] == 0.25
                assert vitals["thresholds"]["temp_spike"] == 0.75

                steps_1m = client.get("/api/metrics/steps/series?range=1M").json()
                assert steps_1m["thresholds"] == {"goal": 12500}
                assert steps_1m["stats"]["baseline"] == 12500.0

                steps_1d = client.get("/api/metrics/steps/series?range=1D").json()
                assert steps_1d["thresholds"] == {"goal": 12500}
                assert steps_1d["stats"]["baseline"] == 12500.0

                wt_1m = client.get("/api/metrics/wrist-temperature/series?range=1M").json()
                assert wt_1m["thresholds"] == {"spike_delta": 0.75}

                wt_1d = client.get("/api/metrics/wrist-temperature/series?range=1D").json()
                assert wt_1d["thresholds"] == {"spike_delta": 0.75}

                asym = client.get("/api/metrics/walking-asymmetry/series?range=1M").json()
                assert asym["thresholds"] == {"caution": 2.2, "danger": 4.1}

                # Switch goal to 5K — marathon forecast must NOT plot 5K target or default to 180.0.
                import json
                from app.storage import get_athlete_config_path

                athlete_json = get_athlete_config_path()
                athlete_data["race_goal"] = {"kind": "run_5k", "target_time": "0:20:00"}
                athlete_json.write_text(json.dumps(athlete_data), encoding="utf-8")
                m_fc_5k = client.get("/api/metrics/marathon-prediction/series?range=1M").json()
                assert "goal_min" not in m_fc_5k["thresholds"]

                # Remove goal — marathon forecast must have no goal_min either.
                athlete_data["race_goal"] = None
                athlete_json.write_text(json.dumps(athlete_data), encoding="utf-8")
                m_fc_none = client.get("/api/metrics/marathon-prediction/series?range=1M").json()
                assert "goal_min" not in m_fc_none["thresholds"]
        finally:
            close_pools()
