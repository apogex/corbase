"""Unit and integration tests for Cycle-Aware Baselines (FEAT-07)."""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import pandas as pd
from fastapi.testclient import TestClient

from app.analytics.engine.cycle import classify_cycle_phases, is_cycle_baselines_enabled
from app.main import app
from app.analytics.engine.models import compute_readiness_gate
from app.analytics.engine.recovery import (
    compute_daily_hrv_features,
    compute_daily_rhr_features,
    compute_daily_wrist_temp_features,
    compute_recovery_score,
    detect_wrist_temp_spike,
)
from app.analytics.pipeline import recompute_analytics
from app.catalog.i18n_ru import localize_metric, localize_readiness_reason
from app.catalog.seed import seed_catalog
from app.config import get_settings
from app.db import (
    close_pools,
    init_pools,
    open_ro_connection,
    open_writer_connection,
    run_migrations,
)


def _row(d: date, m_type: str, val_num: float | None = None, val_str: str | None = None, hour: int = 6, end_d: date | None = None) -> dict:
    start_dt = datetime(d.year, d.month, d.day, hour, 0)
    if end_d is not None:
        end_dt = datetime(end_d.year, end_d.month, end_d.day, hour, 0)
    else:
        end_dt = start_dt
    return {
        "date": start_dt,
        "end": end_dt,
        "type": m_type,
        "value": val_str if val_str is not None else ("" if val_num is None else str(val_num)),
        "value_num": val_num,
    }


def _build_regular_biphasic_data(
    n_cycles: int = 4,
    cycle_len: int = 28,
    start_day: date = date(2026, 1, 1),
    temp_foll: float = 36.20,
    temp_luteal: float = 36.65,
    hrv_foll: float = 60.0,
    hrv_luteal: float = 48.0,
    rhr_foll: float = 52.0,
    rhr_luteal: float = 55.5,
    override_last_day_temp: float | None = None,
    override_last_day_rhr: float | None = None,
    extra_events: list[dict] | None = None,
    cycle_starts: list[int] | None = None,
) -> tuple[pd.DataFrame, date]:
    rows: list[dict] = []
    if cycle_starts is None:
        starts = [c * cycle_len for c in range(n_cycles)]
        total_days = n_cycles * cycle_len
    else:
        starts = list(cycle_starts)
        total_days = starts[-1] + 24

    for cs in starts:
        for offset in range(4):
            rows.append(_row(start_day + timedelta(days=cs + offset), "MenstrualFlow", val_str="HKCategoryValueMenstrualFlowMedium", hour=8))

    for i in range(total_days):
        d = start_day + timedelta(days=i)
        # Determine synthetic phase for generating values
        if cycle_starts is None:
            cd = (i % cycle_len) + 1
            is_luteal = cd > (cycle_len - 14)
        else:
            is_luteal = False
            for j, cs in enumerate(starts):
                nxt = starts[j + 1] if j + 1 < len(starts) else total_days
                if cs <= i < nxt:
                    is_luteal = (nxt - i) <= 14
                    break

        t_val = temp_luteal if is_luteal else temp_foll
        if override_last_day_temp is not None and i == total_days - 1:
            t_val = override_last_day_temp
        r_val = rhr_luteal if is_luteal else rhr_foll
        if override_last_day_rhr is not None and i == total_days - 1:
            r_val = override_last_day_rhr
        h_val = hrv_luteal if is_luteal else hrv_foll

        rows.append(_row(d, "WristTemp", val_num=t_val, hour=6))
        rows.append(_row(d, "RestingHR", val_num=r_val, hour=6))
        rows.append(_row(d, "HRV", val_num=h_val, hour=3))

    if extra_events:
        rows.extend(extra_events)

    df = pd.DataFrame(rows)
    df["date"] = pd.to_datetime(df["date"])
    df["end"] = pd.to_datetime(df["end"])
    df["value_num"] = pd.to_numeric(df["value_num"], errors="coerce")
    return df, start_day + timedelta(days=total_days - 1)


def test_no_cycle_data_identical_results():
    start = date(2026, 3, 1)
    rows = []
    for i in range(45):
        d = start + timedelta(days=i)
        rows.append(_row(d, "WristTemp", val_num=36.3 + (i % 5) * 0.05))
        rows.append(_row(d, "RestingHR", val_num=54.0 + (i % 3)))
        rows.append(_row(d, "HRV", val_num=55.0 + (i % 6) * 2.0, hour=3))
    df = pd.DataFrame(rows)
    df["date"] = pd.to_datetime(df["date"])
    df["end"] = pd.to_datetime(df["end"])

    phases = classify_cycle_phases(df)
    assert phases.empty

    wt_none = compute_daily_wrist_temp_features(df, cycle_phases=None)
    wt_empty = compute_daily_wrist_temp_features(df, cycle_phases=phases)
    pd.testing.assert_frame_equal(wt_none, wt_empty)

    sp_none = detect_wrist_temp_spike(df, cycle_phases=None)
    sp_empty = detect_wrist_temp_spike(df, cycle_phases=phases)
    assert sp_none[:3] == sp_empty[:3]

    hrv_none = compute_daily_hrv_features(df, cycle_phases=None)
    hrv_empty = compute_daily_hrv_features(df, cycle_phases=phases)
    pd.testing.assert_frame_equal(hrv_none, hrv_empty)

    rhr_none = compute_daily_rhr_features(df, cycle_phases=None)
    rhr_empty = compute_daily_rhr_features(df, cycle_phases=phases)
    pd.testing.assert_frame_equal(rhr_none, rhr_empty)

    st_a, rs_a = compute_readiness_gate(60.0, 1.0, 1.0, {})
    st_b, rs_b = compute_readiness_gate(60.0, 1.0, 1.0, {}, cycle_phase=None, temp_baseline_mode=None)
    assert (st_a, rs_a) == (st_b, rs_b)


def test_regular_biphasic_cycle_eliminates_false_luteal_alert_and_localizes():
    df, end_d = _build_regular_biphasic_data(n_cycles=4, cycle_len=28)
    phases = classify_cycle_phases(df, end_date=end_d)
    assert not phases.empty
    last_phase = phases[phases["day"] == end_d].iloc[0]
    assert last_phase["cycle_phase"] == "luteal"
    assert last_phase["is_irregular"] == False  # noqa: E712

    # Without cycle tracking: rolling baseline dragged down by follicular phase
    wt_plain = compute_daily_wrist_temp_features(df)
    plain_delta = float(wt_plain.iloc[-1]["wrist_temp_delta"])
    assert plain_delta >= 0.2
    # Test with explicit +0.45°C difference over 14 follicular days
    st_plain, rs_plain = compute_readiness_gate(
        recovery_score=55.0,
        acwr=1.0,
        asymmetry_7d_avg=1.0,
        config={},
        wrist_temp_delta=0.45,
    )
    assert st_plain == "CAUTION"

    # With cycle tracking: luteal baseline matches prior luteal nights (~36.65°C)
    sp_today, _, sp_dates, wt_cyc = detect_wrist_temp_spike(df, cycle_phases=phases)
    last_wt = wt_cyc.iloc[-1]
    assert last_wt["temp_baseline_mode"] == "cycle_luteal"
    assert abs(float(last_wt["wrist_temp_delta"])) < 0.05
    assert sp_today is False
    assert end_d not in sp_dates

    st_cyc, rs_cyc = compute_readiness_gate(
        recovery_score=55.0,
        acwr=1.0,
        asymmetry_7d_avg=1.0,
        config={},
        temp_spike=sp_today,
        wrist_temp_delta=float(last_wt["wrist_temp_delta"]),
        cycle_phase="luteal",
        temp_baseline_mode=str(last_wt["temp_baseline_mode"]),
    )
    assert st_cyc == "GO"
    assert any("Cycle-aware baselines active (luteal phase)" in r for r in rs_cyc)
    en_info = next(r for r in rs_cyc if "Cycle-aware" in r)
    ru_info = localize_readiness_reason(en_info, "ru")
    assert "Учитываются фазовые базовые линии цикла (лютеиновая фаза)" in ru_info


def test_real_fever_in_luteal_and_follicular_phases_still_triggers_nogo():
    # Fever +0.60°C above luteal baseline (37.25°C vs 36.65°C)
    df_lut, end_lut = _build_regular_biphasic_data(
        n_cycles=4, cycle_len=28, override_last_day_temp=37.25
    )
    phases_lut = classify_cycle_phases(df_lut, end_date=end_lut)
    sp_lut, _, sp_dates_lut, wt_lut = detect_wrist_temp_spike(df_lut, cycle_phases=phases_lut)
    assert wt_lut.iloc[-1]["temp_baseline_mode"] == "cycle_luteal"
    assert sp_lut is True
    assert end_lut in sp_dates_lut
    st_lut, _ = compute_readiness_gate(
        55.0, 1.0, 1.0, {}, temp_spike=sp_lut, wrist_temp_delta=float(wt_lut.iloc[-1]["wrist_temp_delta"]),
        cycle_phase="luteal", temp_baseline_mode="cycle_luteal",
    )
    assert st_lut == "NO-GO"

    # Fever +0.55°C above follicular baseline (36.75°C vs 36.20°C) on CD5
    start = date(2026, 1, 1)
    # Trim to day 84 + 5 = CD6 of cycle 4 (follicular)
    df_full, _ = _build_regular_biphasic_data(n_cycles=4, cycle_len=28)
    foll_end = start + timedelta(days=3 * 28 + 5)
    df_foll = df_full[df_full["date"].dt.date <= foll_end].copy()
    mask_last_wt = (df_foll["type"] == "WristTemp") & (df_foll["date"].dt.date == foll_end)
    df_foll.loc[mask_last_wt, "value_num"] = 36.75

    phases_foll = classify_cycle_phases(df_foll, end_date=foll_end)
    sp_foll, _, _, wt_foll = detect_wrist_temp_spike(df_foll, cycle_phases=phases_foll)
    assert wt_foll.iloc[-1]["temp_baseline_mode"] == "cycle_follicular"
    assert abs(float(wt_foll.iloc[-1]["wrist_temp_delta"]) - 0.55) < 0.05
    assert sp_foll is True
    st_foll, _ = compute_readiness_gate(
        55.0, 1.0, 1.0, {}, temp_spike=sp_foll, wrist_temp_delta=float(wt_foll.iloc[-1]["wrist_temp_delta"]),
        cycle_phase="follicular", temp_baseline_mode="cycle_follicular",
    )
    assert st_foll == "NO-GO"


def test_first_luteal_phase_fallback_offset():
    start = date(2026, 1, 1)
    rows: list[dict] = []
    # Cycle 1 bleeding + 28 days later Cycle 2 bleeding -> Cycle 1 has 14 foll + 14 lut
    # Give wrist temp ONLY for Cycle 2 CD1..CD17 (no prior luteal temps yet -> fallback!)
    for d_off in (0, 1, 2, 28, 29, 30):
        rows.append(_row(start + timedelta(days=d_off), "MenstrualFlow", val_str="Medium", hour=8))
    # CD1..CD14 of Cycle 2 = follicular baseline 36.20°C
    for d_off in range(28, 42):
        rows.append(_row(start + timedelta(days=d_off), "WristTemp", val_num=36.20))
    # CD15..CD17 = first 3 luteal nights at +0.40°C (36.60°C)
    for d_off in range(42, 45):
        rows.append(_row(start + timedelta(days=d_off), "WristTemp", val_num=36.60))

    df = pd.DataFrame(rows)
    df["date"] = pd.to_datetime(df["date"])
    df["end"] = pd.to_datetime(df["end"])
    end_d = start + timedelta(days=44)
    phases = classify_cycle_phases(df, end_date=end_d)

    sp, _, _, wt = detect_wrist_temp_spike(df, cycle_phases=phases)
    last = wt.iloc[-1]
    assert last["temp_baseline_mode"] == "rolling_luteal_fallback"
    assert sp is False
    st, _ = compute_readiness_gate(
        55.0, 1.0, 1.0, {}, temp_spike=sp, wrist_temp_delta=float(last["wrist_temp_delta"]),
        cycle_phase="luteal", temp_baseline_mode="rolling_luteal_fallback",
    )
    assert st == "GO"

    # +0.80°C spike during fallback MUST still trigger NO-GO (0.80 >= 0.50 + 0.25 = 0.75)
    df_fever = df.copy()
    mask_last = (df_fever["type"] == "WristTemp") & (df_fever["date"].dt.date == end_d)
    df_fever.loc[mask_last, "value_num"] = 37.05
    sp_f, _, _, wt_f = detect_wrist_temp_spike(df_fever, cycle_phases=phases)
    assert sp_f is True
    st_f, _ = compute_readiness_gate(
        55.0, 1.0, 1.0, {}, temp_spike=sp_f, wrist_temp_delta=float(wt_f.iloc[-1]["wrist_temp_delta"]),
        cycle_phase="luteal", temp_baseline_mode="rolling_luteal_fallback",
    )
    assert st_f == "NO-GO"


def test_phase_aware_hrv_and_rhr_baselines():
    df, end_d = _build_regular_biphasic_data(n_cycles=4, cycle_len=28, rhr_foll=52.0, rhr_luteal=55.5, hrv_foll=60.0, hrv_luteal=48.0)
    phases = classify_cycle_phases(df, end_date=end_d)

    hrv_cyc = compute_daily_hrv_features(df, cycle_phases=phases)
    rhr_cyc = compute_daily_rhr_features(df, cycle_phases=phases)

    # Normal luteal day compares against luteal baseline -> z-score ~ 0, no false drop
    assert abs(float(hrv_cyc.iloc[-1]["hrv_baseline"]) - 48.0) < 0.5
    assert abs(float(hrv_cyc.iloc[-1]["hrv_z_daily"])) < 0.2
    assert abs(float(rhr_cyc.iloc[-1]["rhr_baseline"]) - 55.5) < 0.2
    assert abs(float(rhr_cyc.iloc[-1]["rhr_z"])) < 0.2

    rec = compute_recovery_score(hrv_cyc, rhr_cyc, pd.DataFrame(columns=["night_date", "sleep_score"]))
    assert float(rec.iloc[-1]["recovery_score"]) >= 48.0

    # Real +5 bpm RHR spike above luteal baseline (60.5 vs 55.5) STILL triggers CAUTION
    st_rhr, rs_rhr = compute_readiness_gate(
        55.0, 1.0, 1.0, {}, rhr=60.5, rhr_baseline=float(rhr_cyc.iloc[-1]["rhr_baseline"]),
        cycle_phase="luteal", temp_baseline_mode="cycle_luteal",
    )
    assert st_rhr == "CAUTION"
    assert any("Resting HR elevated" in r for r in rs_rhr)


def test_positive_lh_surge_refines_ovulation_day():
    start = date(2026, 1, 1)
    # 30-day cycle where LH surge happens on CD11 (day 10) -> ov_day = CD12 (day 11), luteal starts CD13 (day 12)
    rows = [
        _row(start, "MenstrualFlow", val_str="Medium", hour=8),
        _row(start + timedelta(days=1), "MenstrualFlow", val_str="Light", hour=8),
        _row(start + timedelta(days=10), "OvulationTestResult", val_str="HKCategoryValueOvulationTestResultLuteinizingHormoneSurge", hour=9),
        _row(start + timedelta(days=30), "MenstrualFlow", val_str="Medium", hour=8),
    ]
    df = pd.DataFrame(rows)
    df["date"] = pd.to_datetime(df["date"])
    df["end"] = pd.to_datetime(df["end"])
    phases = classify_cycle_phases(df, end_date=start + timedelta(days=35))

    cd12 = phases[phases["day"] == start + timedelta(days=11)].iloc[0]
    cd13 = phases[phases["day"] == start + timedelta(days=12)].iloc[0]
    assert cd12["cycle_phase"] == "follicular"
    assert cd13["cycle_phase"] == "luteal"
    assert bool(cd13["ovulation_confirmed"]) is True


def test_edge_cases_none_irregular_gap_suppression_and_opt_out():
    start = date(2026, 1, 1)

    # 1. MenstrualFlowNone ignored
    df_none = pd.DataFrame([
        _row(start, "MenstrualFlow", val_str="HKCategoryValueMenstrualFlowNone"),
        _row(start + timedelta(days=1), "WristTemp", val_num=36.3),
    ])
    df_none["date"] = pd.to_datetime(df_none["date"])
    df_none["end"] = pd.to_datetime(df_none["end"])
    assert classify_cycle_phases(df_none).empty

    # 2. Irregular cycles (22, 39, 23, 38) -> is_irregular=True, open cycle = unknown
    df_irr, end_irr = _build_regular_biphasic_data(cycle_starts=[0, 22, 61, 84, 122])
    ph_irr = classify_cycle_phases(df_irr, end_date=end_irr)
    last_irr = ph_irr[ph_irr["day"] == end_irr].iloc[0]
    assert bool(last_irr["is_irregular"]) is True
    assert last_irr["cycle_phase"] == "unknown"

    # 3. Logging gap (56-day missed period) excluded from valid lengths & overdue open cycle -> unknown
    df_gap = pd.DataFrame([
        _row(start, "MenstrualFlow", val_str="Medium"),
        _row(start + timedelta(days=28), "MenstrualFlow", val_str="Medium"),
        _row(start + timedelta(days=84), "MenstrualFlow", val_str="Medium"),
        _row(start + timedelta(days=130), "WristTemp", val_num=36.4),
    ])
    df_gap["date"] = pd.to_datetime(df_gap["date"])
    df_gap["end"] = pd.to_datetime(df_gap["end"])
    ph_gap = classify_cycle_phases(df_gap, end_date=start + timedelta(days=130))
    gap_mid = ph_gap[ph_gap["day"] == start + timedelta(days=50)].iloc[0]
    assert gap_mid["cycle_phase"] == "unknown"
    overdue = ph_gap[ph_gap["day"] == start + timedelta(days=130)].iloc[0]
    assert overdue["cycle_phase"] == "unknown"

    # 4. Hormonal contraception -> suppressed
    df_bc = pd.DataFrame([
        _row(start, "MenstrualFlow", val_str="Medium"),
        _row(start + timedelta(days=28), "MenstrualFlow", val_str="Medium"),
        _row(start + timedelta(days=30), "Contraceptive", val_str="HKCategoryValueContraceptiveOral"),
        _row(start + timedelta(days=45), "WristTemp", val_num=36.6),
    ])
    df_bc["date"] = pd.to_datetime(df_bc["date"])
    df_bc["end"] = pd.to_datetime(df_bc["end"])
    ph_bc = classify_cycle_phases(df_bc, end_date=start + timedelta(days=45))
    assert ph_bc[ph_bc["day"] == start + timedelta(days=45)].iloc[0]["cycle_phase"] == "suppressed"

    # 5. Pregnancy & Lactation -> suppressed
    df_preg = pd.DataFrame([
        _row(start, "Pregnancy", val_str="Positive", end_d=start + timedelta(days=60)),
        _row(start + timedelta(days=61), "Lactation", val_str="Active", end_d=start + timedelta(days=90)),
    ])
    df_preg["date"] = pd.to_datetime(df_preg["date"])
    df_preg["end"] = pd.to_datetime(df_preg["end"])
    ph_preg = classify_cycle_phases(df_preg, end_date=start + timedelta(days=90))
    assert ph_preg[ph_preg["day"] == start + timedelta(days=30)].iloc[0]["cycle_phase"] == "suppressed"
    assert ph_preg[ph_preg["day"] == start + timedelta(days=75)].iloc[0]["cycle_phase"] == "suppressed"

    # 6. Config opt-out
    assert is_cycle_baselines_enabled({}) is True
    assert is_cycle_baselines_enabled({"cycle": {"enabled": False}}) is False
    assert is_cycle_baselines_enabled({"personal": {"cycle_aware_baselines": False}}) is False


def test_recompute_analytics_end_to_end_cycle_baselines(tmp_path: Path):
    cfg = get_settings()
    orig_db = cfg.duckdb_path
    temp_db = tmp_path / "cycle_e2e.duckdb"
    athlete_cfg = tmp_path / "athlete.yaml"
    athlete_cfg.write_text("personal:\n  age: 30\n  gender: female\n  max_hr: 190\n", encoding="utf-8")

    start = date(2026, 1, 1)
    n_days = 4 * 28  # ends on luteal CD28 of cycle 4
    end_d = start + timedelta(days=n_days - 1)

    sample_rows: list[tuple] = []
    for c in range(4):
        for off in range(3):
            d = start + timedelta(days=c * 28 + off)
            ts = datetime(d.year, d.month, d.day, 8, 0, tzinfo=timezone.utc)
            sample_rows.append(
                ("HKCategoryTypeIdentifierMenstrualFlow", ts, ts, None, "HKCategoryValueMenstrualFlowMedium", "t:HKCategoryValueMenstrualFlowMedium", "", "TestPhone", None, 0, None)
            )

    for i in range(n_days):
        d = start + timedelta(days=i)
        is_luteal = ((i % 28) + 1) > 14
        ts_t = datetime(d.year, d.month, d.day, 6, 0, tzinfo=timezone.utc)
        ts_h = datetime(d.year, d.month, d.day, 3, 0, tzinfo=timezone.utc)
        t_val = 36.65 if is_luteal else 36.20
        r_val = 55.5 if is_luteal else 52.0
        h_val = 48.0 if is_luteal else 60.0
        sample_rows.extend([
            ("HKQuantityTypeIdentifierAppleSleepingWristTemperature", ts_t, ts_t, t_val, "", f"n:{t_val}", "°C", "TestWatch", None, 0, None),
            ("HKQuantityTypeIdentifierRestingHeartRate", ts_t, ts_t, r_val, "", f"n:{r_val}", "bpm", "TestWatch", None, 0, None),
            ("HKQuantityTypeIdentifierHeartRateVariabilitySDNN", ts_h, ts_h, h_val, "", f"n:{h_val}", "ms", "TestWatch", None, 0, None),
        ])

    close_pools()
    try:
        with (
            patch.object(cfg, "duckdb_path", temp_db),
            patch.object(cfg, "athlete_config_path", athlete_cfg),
            patch("app.analytics.pipeline.get_athlete_config_path", return_value=athlete_cfg),
        ):
            run_migrations()
            init_pools()
            with open_writer_connection() as conn:
                seed_catalog(conn)
                conn.executemany(
                    """
                    INSERT INTO health_samples (
                        metric_code, start_at, end_at, value_num, value_text,
                        value_key, unit, source_name, device, tz_offset_min, ingest_id
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    sample_rows,
                )
                conn.commit()

            res = recompute_analytics(as_of=end_d)
            assert res["status"] == "success"

            with open_ro_connection() as conn:
                row = conn.execute(
                    """
                    SELECT wrist_temp_delta, temp_spike, readiness_status, readiness_reasons, forecast_json
                    FROM daily_analytics
                    WHERE day = ?
                    """,
                    (end_d,),
                ).fetchone()
                assert row is not None
                wt_delta, temp_spike, status, raw_reasons, raw_forecast = row
                assert abs(float(wt_delta)) < 0.05
                assert temp_spike is False
                assert status == "GO"
                reasons = json.loads(raw_reasons) if isinstance(raw_reasons, str) else raw_reasons
                assert any("Cycle-aware baselines active (luteal phase)" in r for r in reasons)
                forecast = json.loads(raw_forecast) if isinstance(raw_forecast, str) else raw_forecast
                cb = forecast.get("cycle_baseline")
                assert cb is not None
                assert cb["phase"] == "luteal"
                assert cb["cycle_day"] == 28
                assert cb["temp_baseline_mode"] == "cycle_luteal"

            with TestClient(app) as client:
                for lang in ("en", "ru"):
                    cats = client.get(f"/api/categories?lang={lang}").json()["categories"]
                    ct = next(c for c in cats if c["key"] == "Cycle Tracking")
                    assert ct["available_count"] == 1
                    assert ct["has_data"] is True
                    mf = next(m for m in ct["metrics"] if m["short_key"] == "menstrual-flow")
                    assert mf["has_data"] is True
                    assert mf["sample_count"] == 12
                    assert mf["latest_display"] == "Medium"

                det = client.get("/api/metrics/menstrual-flow")
                assert det.status_code == 200
                assert det.json()["latest_sample"] is not None

                ser = client.get("/api/metrics/menstrual-flow/series?range=ALL")
                assert ser.status_code == 200
                s_body = ser.json()
                assert len(s_body["series"]) == 12
                assert all(pt["value"] == 2.0 for pt in s_body["series"])
    finally:
        close_pools()
        cfg.duckdb_path = orig_db
        init_pools()


def test_ru_recovery_labels_without_english_duplicate():
    loc = localize_metric({"short_key": "recovery-score", "display_name": "Recovery Score"}, "ru")
    assert loc["display_name"] == "Оценка восстановления"

    reason = localize_readiness_reason("Recovery Score 70.0% ≥ 45% (Normal / well recovered)", "ru")
    assert reason.startswith("Оценка восстановления")
    assert "Recovery" not in reason
