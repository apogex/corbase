"""Standalone integrity verification for sports-science analytics and API copy."""

from __future__ import annotations

from datetime import date, timedelta

import pandas as pd
from fastapi.testclient import TestClient

from app.analytics.engine.helpers import apply_calibration
from app.analytics.engine.marathon import compute_vo2max_trend
from app.analytics.engine.models import compute_readiness_gate
from app.analytics.engine.recovery import compute_recovery_score
from app.main import app


def test_recovery_score_weights_pure_physiology():
    day0 = date(2025, 1, 1)
    days = [day0 + timedelta(days=i) for i in range(10)]

    df_hrv = pd.DataFrame([{"day": d, "hrv_z": 1.0 if d == days[-1] else 0.0} for d in days])
    df_rhr = pd.DataFrame([{"day": d, "rhr_z": 0.0} for d in days])
    df_sleep = pd.DataFrame([{"night_date": d, "sleep_score": 85.0} for d in days])
    df_load = pd.DataFrame([{"day": d, "tsb": -40.0} for d in days])

    out = compute_recovery_score(
        df_hrv=df_hrv,
        df_rhr=df_rhr,
        df_sleep=df_sleep,
        df_daily_load=df_load,
        weights={"hrv": 0.45, "rhr": 0.30, "sleep": 0.25, "stress": 0.0},
    )
    last = out[out["day"] == days[-1]].iloc[0]
    assert last["n_components"] == 3
    # Last day has hrv_z=+1.0 (comp=70), rhr_z=0.0 (comp=50), sleep constant (comp=50)
    # TSB=-40 must have 0% influence -> 0.45*70 + 0.30*50 + 0.25*50 = 59.0
    assert abs(float(last["recovery_score"]) - 59.0) <= 0.1


def test_marathon_calibration_math():
    race_day = date(2025, 10, 12)
    dates = pd.date_range("2025-10-01", "2025-10-12", freq="D")
    df_health = pd.DataFrame(
        {
            "date": dates,
            "type": "VO2Max",
            "value_num": [55.0] * len(dates),
        }
    )
    df_workouts = pd.DataFrame(columns=["start", "type", "distance_km", "duration", "hr_avg", "indoor"])
    cfg = {
        "personal": {"age": 35, "max_hr": 185, "marathon_goal": "3:30:00", "calibration_factor": 1.0},
        "reference_race": {"date": race_day.isoformat(), "time": "3:30:00", "distance_km": 42.195},
        "run_vdot": {"window_days": 42, "min_runs": 3, "min_distance_km": 3.0, "min_duration_min": 15},
    }
    cal = apply_calibration(cfg, df_health, df_workouts)
    factor = cal["personal"]["calibration_factor"]
    assert factor != 1.0

    trend = compute_vo2max_trend(df_health, calibration_factor=factor)
    assert abs(float(trend["predicted_min"].iloc[-1]) - 210.0) <= 0.5


def test_readiness_gate_rhr_and_mild_temp_signals():
    status_rhr, reasons_rhr = compute_readiness_gate(
        recovery_score=55.0,
        acwr=1.0,
        asymmetry_7d_avg=1.0,
        config={},
        rhr=60.0,
        rhr_baseline=56.1,
    )
    assert status_rhr == "CAUTION"
    assert any("Resting HR elevated" in r for r in reasons_rhr)

    status_tmp, reasons_tmp = compute_readiness_gate(
        recovery_score=55.0,
        acwr=1.0,
        asymmetry_7d_avg=1.0,
        config={},
        wrist_temp_delta=0.42,
    )
    assert status_tmp == "CAUTION"
    assert any("Wrist temperature mildly elevated" in r for r in reasons_tmp)


def test_summary_api_invariants():
    with TestClient(app) as client:
        s_en = client.get("/api/summary").json()
        s_ru = client.get("/api/summary?lang=ru").json()
    if s_en.get("has_data"):
        readiness = s_en["readiness"]
        assert 0.0 <= readiness["recovery_score"] <= 100.0
        assert readiness["weights"]["stress"] == 0.0
        assert s_ru["has_data"] is True


def test_no_external_or_personal_references_in_api():
    with TestClient(app) as client:
        for lang in ("en", "ru"):
            cats = client.get(f"/api/categories?lang={lang}").json()["categories"]
            for c in cats:
                for m in c["metrics"]:
                    r = client.get(f"/api/metrics/{m['short_key']}?lang={lang}")
                    assert r.status_code == 200
                    text = r.text.lower()
                    assert "health-data-extractor" not in text
                    assert "extractor " not in text
                    assert "3:14:40" not in text
                    assert "2026-09-27" not in text
                    assert "/users/" not in text


def test_readiness_gate_and_signals_single_source_parity():
    """INFRA-24: compute_readiness_gate and build_readiness_signals share identical verdicts."""
    from app.analytics.engine.models import build_readiness_signals

    cases = [
        # GO
        dict(recovery_score=65.0, acwr=1.05, asymmetry_7d_avg=1.2, hrv_z_7d=0.4),
        # CAUTION: isolated low recovery
        dict(recovery_score=30.0, acwr=1.0, asymmetry_7d_avg=1.0, recovery_history=[60, 58, 55, 30]),
        # NO-GO: sustained low recovery
        dict(recovery_score=30.0, acwr=1.0, asymmetry_7d_avg=1.0, recovery_history=[30, 32, 34, 30]),
        # CAUTION: elevated ACWR + RHR + mild temp + RR + moderate gait
        dict(
            recovery_score=55.0,
            acwr=1.38,
            asymmetry_7d_avg=3.5,
            hrv_z_7d=-0.8,
            rhr=62.0,
            rhr_baseline=57.0,
            wrist_temp_delta=0.42,
            rr_spike=True,
        ),
        # CAUTION: low ACWR
        dict(recovery_score=60.0, acwr=0.6, asymmetry_7d_avg=1.0),
        # NO-GO: ACWR spike + temp spike + high gait
        dict(recovery_score=60.0, acwr=1.7, asymmetry_7d_avg=5.5, temp_spike=True, wrist_temp_delta=0.9),
        # Sparse ACWR + luteal fallback
        dict(
            recovery_score=52.0,
            acwr=None,
            asymmetry_7d_avg=None,
            wrist_temp_delta=0.45,
            cycle_phase="luteal",
            temp_baseline_mode="rolling_luteal_fallback",
        ),
    ]

    for kwargs in cases:
        status, reasons = compute_readiness_gate(config={}, **kwargs)
        signals = build_readiness_signals(config={}, **kwargs)
        assert len(signals) == len(reasons), f"Count mismatch for {kwargs}: {len(signals)} vs {len(reasons)}"
        severities = {s["severity"] for s in signals}
        expected = "NO-GO" if "danger" in severities else "CAUTION" if "caution" in severities else "GO"
        assert status == expected, f"Status mismatch for {kwargs}: {status} vs {expected}"
