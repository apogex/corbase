"""Standalone analytics recomputation pipeline backed by DuckDB + internal engine."""

from __future__ import annotations

import json
import logging
import time
from datetime import date
from typing import Any, Optional

import numpy as np
import pandas as pd

from app.analytics.engine.cycle import classify_cycle_phases, is_cycle_baselines_enabled
from app.analytics.engine.helpers import (
    _ACWR_THRESHOLD_KEYS,
    apply_calibration,
    daily_steps,
    find_coverage_gaps,
    load_config,
)
from app.analytics.engine.marathon import (
    compute_run_vdot,
    compute_vo2max_trend,
    resolve_active_race_goal,
    tanaka_max_hr,
)
from app.analytics.engine.models import (
    asymmetry_window_avg_from_daily,
    compute_readiness_gate,
    precompute_daily_asymmetry,
)
from app.analytics.engine.recovery import (
    DEFAULT_HRV_NIGHT_HOURS,
    compute_daily_hrv_features,
    compute_daily_rhr_features,
    compute_recovery_score,
    detect_respiratory_spike,
    detect_wrist_temp_spike,
)
from app.analytics.engine.sleep import compute_sleep_sessions
from app.analytics.engine.training_load import (
    DEFAULT_MAX_GAP_FILL_DAYS,
    compute_daily_training_load,
    compute_weekly_load_forecast,
    compute_workouts_load,
    summarize_weekly_trimp,
)
from app.analytics.engine.zones import (
    hr_series,
    workout_cardio_metrics,
    workout_hr_from_samples,
    workout_zone_minutes,
)
from app.db import open_ro_connection, open_writer_connection
from app.storage import get_athlete_config_path

logger = logging.getLogger(__name__)


def _clean_float(v: Any) -> Optional[float]:
    if v is None or pd.isna(v):
        return None
    f = float(v)
    return None if np.isnan(f) or np.isinf(f) else f


def _clean_int(v: Any) -> Optional[int]:
    if v is None or pd.isna(v):
        return None
    return int(round(float(v)))


def recompute_analytics(as_of: Optional[date] = None) -> dict[str, Any]:
    """
    Load relevant metrics and workouts from DuckDB, run all sports-science
    models, and upsert daily_analytics + workout_analytics.
    """
    t0 = time.monotonic()

    config = load_config(str(get_athlete_config_path()))
    personal = config.get("personal", {})
    acwr_cfg = config.get("acwr", {})
    acwr_thresholds = {k: acwr_cfg[k] for k in _ACWR_THRESHOLD_KEYS if k in acwr_cfg}
    raw_goal = personal.get("marathon_goal")
    marathon_goal = str(raw_goal).strip() if raw_goal else None
    age = personal.get("age", 35)
    gender = personal.get("gender", "male")
    max_hr = int(personal.get("max_hr") or tanaka_max_hr(age))

    with open_ro_connection() as conn:
        # 1. Fetch non-HeartRate, non-Sleep modeled samples (wall-clock naive local time)
        rows_health = conn.execute(
            """
            SELECT
                (hs.start_at AT TIME ZONE 'UTC') + to_minutes(CAST(hs.tz_offset_min AS BIGINT)) AS date,
                (hs.end_at AT TIME ZONE 'UTC') + to_minutes(CAST(hs.tz_offset_min AS BIGINT)) AS end,
                COALESCE(
                    mc.extractor_type,
                    CASE hs.metric_code
                        WHEN 'HKCategoryTypeIdentifierMenstrualFlow' THEN 'MenstrualFlow'
                        WHEN 'HKCategoryTypeIdentifierOvulationTestResult' THEN 'OvulationTestResult'
                        WHEN 'HKCategoryTypeIdentifierContraceptive' THEN 'Contraceptive'
                        WHEN 'HKCategoryTypeIdentifierPregnancy' THEN 'Pregnancy'
                        WHEN 'HKCategoryTypeIdentifierLactation' THEN 'Lactation'
                        ELSE NULL
                    END
                ) AS type,
                COALESCE(NULLIF(hs.value_text, ''), CAST(hs.value_num AS TEXT)) AS value,
                hs.value_num AS value_num
            FROM health_samples hs
            LEFT JOIN metric_catalog mc ON mc.code = hs.metric_code
            WHERE (
                mc.extractor_type IS NOT NULL
                OR hs.metric_code IN (
                    'HKCategoryTypeIdentifierMenstrualFlow',
                    'HKCategoryTypeIdentifierOvulationTestResult',
                    'HKCategoryTypeIdentifierContraceptive',
                    'HKCategoryTypeIdentifierPregnancy',
                    'HKCategoryTypeIdentifierLactation'
                )
            )
              AND COALESCE(mc.extractor_type, '') NOT IN ('HeartRate', 'Sleep')
            ORDER BY hs.start_at ASC
            """
        ).fetchall()

        # 2. Fetch Sleep segments
        rows_sleep = conn.execute(
            """
            SELECT
                (start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)) AS date,
                (end_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)) AS end,
                'Sleep' AS type,
                stage AS value,
                CAST(NULL AS DOUBLE) AS value_num
            FROM sleep_segments
            ORDER BY start_at ASC
            """
        ).fetchall()

        # 3. Fetch Workouts (preserving id for workout_analytics join)
        rows_workouts = conn.execute(
            """
            SELECT
                id AS workout_id,
                (start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)) AS start,
                (end_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)) AS end,
                activity_type AS type,
                duration_min AS duration,
                energy_kcal AS energy,
                distance_km,
                hr_avg,
                hr_max,
                power_avg,
                elevation_m,
                cadence_avg,
                indoor,
                source_name AS source
            FROM workouts
            ORDER BY start_at ASC
            """
        ).fetchall()

        # 4. Fetch HeartRate samples ONLY inside workout windows (+5 min tail for HRR1)
        rows_hr = conn.execute(
            """
            SELECT
                (hs.start_at AT TIME ZONE 'UTC') + to_minutes(CAST(hs.tz_offset_min AS BIGINT)) AS date,
                (hs.end_at AT TIME ZONE 'UTC') + to_minutes(CAST(hs.tz_offset_min AS BIGINT)) AS end,
                'HeartRate' AS type,
                CAST(hs.value_num AS TEXT) AS value,
                hs.value_num AS value_num
            FROM health_samples hs
            WHERE hs.metric_code = 'HKQuantityTypeIdentifierHeartRate'
              AND EXISTS (
                  SELECT 1 FROM workouts w
                  WHERE hs.start_at >= w.start_at - INTERVAL '1 minute'
                    AND hs.start_at <= COALESCE(
                        w.end_at,
                        w.start_at + to_minutes(CAST(COALESCE(CEIL(w.duration_min), 180) AS BIGINT))
                    ) + INTERVAL '5 minutes'
              )
            ORDER BY hs.start_at ASC
            """
        ).fetchall()

    health_cols = ["date", "end", "type", "value", "value_num"]
    df_health = pd.DataFrame(rows_health + rows_sleep + rows_hr, columns=health_cols)
    if df_health.empty:
        logger.warning("No health samples found in DB; skipping analytics recomputation.")
        return {"status": "empty", "daily_rows": 0, "workout_rows": 0}

    df_health["date"] = pd.to_datetime(df_health["date"])
    df_health["end"] = pd.to_datetime(df_health["end"])
    df_health["value_num"] = pd.to_numeric(df_health["value_num"], errors="coerce")
    df_health = df_health.sort_values("date", kind="stable").reset_index(drop=True)

    workout_cols = [
        "workout_id", "start", "end", "type", "duration", "energy", "distance_km",
        "hr_avg", "hr_max", "power_avg", "elevation_m", "cadence_avg", "indoor", "source",
    ]
    df_workouts = pd.DataFrame(rows_workouts, columns=workout_cols)
    if not df_workouts.empty:
        df_workouts["start"] = pd.to_datetime(df_workouts["start"])
        df_workouts["end"] = pd.to_datetime(df_workouts["end"])
        for c in ("duration", "energy", "distance_km", "hr_avg", "hr_max", "power_avg", "elevation_m", "cadence_avg"):
            df_workouts[c] = pd.to_numeric(df_workouts[c], errors="coerce")

    config = apply_calibration(config, df_health, df_workouts)
    personal = config.get("personal", {})

    if as_of is not None:
        cutoff = pd.Timestamp(as_of) + pd.Timedelta(days=1)
        df_health = df_health[df_health["date"] < cutoff].reset_index(drop=True)
        if not df_workouts.empty:
            df_workouts = df_workouts[df_workouts["start"] < cutoff].reset_index(drop=True)

    if df_health.empty:
        return {"status": "empty", "daily_rows": 0, "workout_rows": 0}

    data_end = df_health["date"].max().date()
    history_days = (data_end - df_health["date"].min().date()).days + 1
    gap_days = {
        a + pd.Timedelta(days=i)
        for a, b in find_coverage_gaps(df_health, end_date=data_end, lookback_days=history_days)
        for i in range((b - a).days + 1)
    }

    # Sleep
    df_sleep = compute_sleep_sessions(
        df_health,
        total_goal_min=personal.get("total_sleep_goal_min", 480),
        deep_goal_min=personal.get("deep_sleep_goal_min", 60),
        rem_goal_min=personal.get("rem_sleep_goal_min", 90),
    )
    if not df_sleep.empty:
        df_sleep = df_sleep[pd.to_datetime(df_sleep["night_date"]).dt.date <= data_end].reset_index(drop=True)

    # Cycle-aware baselines (no-op when no Cycle Tracking data or disabled in config)
    df_cycle = (
        classify_cycle_phases(df_health, end_date=data_end)
        if is_cycle_baselines_enabled(config)
        else pd.DataFrame()
    )

    # HRV & RHR
    df_hrv = compute_daily_hrv_features(
        df_health,
        baseline_days=personal.get("hrv_baseline_days", 60),
        night_hours=tuple(personal.get("hrv_night_hours", DEFAULT_HRV_NIGHT_HOURS)),
        cycle_phases=df_cycle,
    )
    if not df_hrv.empty:
        df_hrv = df_hrv[pd.to_datetime(df_hrv["day"]).dt.date <= data_end].reset_index(drop=True)
    df_rhr = compute_daily_rhr_features(
        df_health,
        baseline_days=personal.get("resting_hr_baseline_days", 30),
        cycle_phases=df_cycle,
    )

    # Vitals spikes
    rr_spike, _, rr_spike_dates = detect_respiratory_spike(
        df_health,
        baseline_days=personal.get("rr_baseline_days", 14),
        spike_threshold=personal.get("rr_spike_threshold", 1.5),
    )
    temp_spike, _, temp_spike_dates, df_temp = detect_wrist_temp_spike(
        df_health,
        baseline_days=personal.get("wrist_temp_baseline_days", 30),
        spike_threshold=personal.get("wrist_temp_spike_threshold", 0.5),
        cycle_phases=df_cycle,
    )
    if not df_temp.empty:
        df_temp = df_temp[pd.to_datetime(df_temp["day"]).dt.date <= data_end].reset_index(drop=True)
        valid_t = df_temp.dropna(subset=["wrist_temp_delta"])
        temp_spike = bool(not valid_t.empty and valid_t.iloc[-1]["day"] in temp_spike_dates)
    spike_dates = rr_spike_dates | temp_spike_dates

    # Workouts enrichment
    t_hr, v_hr = hr_series(df_health)
    if not df_workouts.empty:
        missing_hr = df_workouts["hr_avg"].isna()
        if missing_hr.any():
            est_hr = workout_hr_from_samples(df_workouts[missing_hr], t_hr, v_hr)
            df_workouts.loc[missing_hr, "hr_avg"] = est_hr["hr_avg_s"]
            df_workouts.loc[missing_hr, "hr_max"] = est_hr["hr_max_s"]

        df_workouts = compute_workouts_load(
            df_workouts,
            resting_hr=float(df_rhr["rhr"].iloc[-1]) if not df_rhr.empty else 55.0,
            max_hr=max_hr,
            gender=gender,
            intensity_map=config.get("workout_intensity", {}),
            df_rhr=df_rhr,
        )

        df_zones = workout_zone_minutes(df_workouts, t_hr, v_hr, max_hr=max_hr)
        for col in df_zones.columns:
            df_workouts[col] = df_zones[col]

        df_cardio = workout_cardio_metrics(df_workouts, t_hr, v_hr, df_health=df_health)
        for col in df_cardio.columns:
            df_workouts[col] = df_cardio[col]

        effort_rows = df_health[
            df_health["type"].isin(["WorkoutEffort", "EstWorkoutEffort"])
        ].dropna(subset=["date", "value_num"])
        if not effort_rows.empty:
            eff_df = effort_rows.copy()
            eff_df["_pri"] = (eff_df["type"] == "WorkoutEffort").astype(int)
            eff_df = eff_df.sort_values("_pri", ascending=False)
            eff_times = eff_df["date"].to_numpy()
            eff_vals = eff_df["value_num"].to_numpy()
            matched = []
            for st in df_workouts["start"].to_numpy():
                diffs = abs((eff_times - st).astype("timedelta64[s]").astype(float))
                idx = diffs.argmin()
                matched.append(float(eff_vals[idx]) if diffs[idx] <= 300 else float("nan"))
            df_workouts["effort"] = matched
            df_workouts["srpe"] = (df_workouts["duration"] * df_workouts["effort"]).round(0)
            df_workouts["srpe_per_trimp"] = np.where(
                df_workouts["trimp"] >= 10,
                (df_workouts["srpe"] / df_workouts["trimp"]).round(2),
                np.nan,
            )

    df_workouts_dedup = df_workouts
    if not df_workouts.empty:
        df_w = df_workouts.copy()
        df_w["_rich"] = df_w.notna().sum(axis=1)
        df_w["_minute"] = df_w["start"].dt.floor("min")
        df_workouts_dedup = (
            df_w.sort_values("_rich", ascending=False, kind="stable")
            .drop_duplicates(subset=["_minute", "type"])
            .drop(columns=["_rich", "_minute"])
        )

    df_daily_load = compute_daily_training_load(
        df_workouts_dedup,
        end_date=data_end,
        acute_days=acwr_cfg.get("acute_days", 7),
        chronic_days=acwr_cfg.get("chronic_days", 42),
        thresholds=acwr_thresholds,
        seed_days=acwr_cfg.get("seed_days", 28),
        gap_days=gap_days,
        max_gap_fill_days=acwr_cfg.get("max_gap_fill_days", DEFAULT_MAX_GAP_FILL_DAYS),
    )

    df_recovery = compute_recovery_score(
        df_hrv,
        df_rhr,
        df_sleep,
        df_daily_load,
        spike_dates=spike_dates,
        weights=config.get("recovery_weights"),
    )

    vdot_cfg = config.get("run_vdot", {})
    vo2_factor = float(config.get("personal", {}).get("calibration_factor", 1.0))
    run_factor = float(vdot_cfg.get("calibration_factor", 1.0))
    run_calibrated = bool(vdot_cfg.get("calibrated", run_factor != 1.0))

    active_goal = resolve_active_race_goal(config)
    target_distance_km = (
        float(active_goal["distance_km"])
        if active_goal and active_goal.get("mode") == "run_vdot" and active_goal.get("distance_km")
        else 42.195
    )
    target_distance_m = target_distance_km * 1000.0
    target_time_str = (
        active_goal.get("target_time")
        if active_goal and active_goal.get("mode") == "run_vdot"
        else marathon_goal
    )

    df_vo2 = compute_vo2max_trend(
        df_health,
        target_time_str,
        age=age,
        gender=gender,
        calibration_factor=vo2_factor,
        distance_m=target_distance_m,
    )
    run_vdot = compute_run_vdot(
        df_workouts_dedup,
        max_hr=max_hr,
        df_rhr=df_rhr,
        end_date=data_end,
        window_days=vdot_cfg.get("window_days", 42),
        min_runs=vdot_cfg.get("min_runs", 3),
        min_distance_km=vdot_cfg.get("min_distance_km", 3.0),
        min_duration_min=vdot_cfg.get("min_duration_min", 15.0),
        calibration_factor=run_factor,
        distance_m=target_distance_m,
    )
    if run_vdot:
        run_vdot["calibrated"] = run_calibrated

    forecast = compute_weekly_load_forecast(
        df_daily_load,
        target_acwr=acwr_cfg.get("target_acwr", 1.1),
        acute_days=acwr_cfg.get("acute_days", 7),
        chronic_days=acwr_cfg.get("chronic_days", 42),
        thresholds=acwr_thresholds,
        max_weekly_increase=acwr_cfg.get("max_weekly_increase", 0.15),
    )
    trimp_summary = summarize_weekly_trimp(df_workouts_dedup, end_date=data_end, window_days=7)

    s_steps = daily_steps(df_health)

    rr_sub = df_health[df_health["type"] == "RespiratoryRate"].dropna(subset=["date", "value_num"]).copy()
    if not rr_sub.empty:
        rr_sub["day"] = rr_sub["date"].dt.date
        s_rr = rr_sub.groupby("day")["value_num"].mean().round(2)
    else:
        s_rr = pd.Series(dtype=float)

    all_days: set[date] = set()
    for frame, col in (
        (df_recovery, "day"),
        (df_hrv, "day"),
        (df_rhr, "day"),
        (df_sleep, "night_date"),
        (df_daily_load, "day"),
        (df_temp, "day"),
        (df_vo2, "date"),
    ):
        if frame is not None and not frame.empty and col in frame.columns:
            all_days.update(pd.to_datetime(frame[col]).dt.date.tolist())
    all_days.update(s_steps.index.tolist())

    if not all_days:
        return {"status": "empty", "daily_rows": 0, "workout_rows": 0}

    rec_map = df_recovery.set_index("day").to_dict("index") if not df_recovery.empty else {}
    hrv_map = df_hrv.set_index("day").to_dict("index") if not df_hrv.empty else {}
    rhr_map = df_rhr.set_index("day").to_dict("index") if not df_rhr.empty else {}
    sleep_map = (
        df_sleep.assign(day=pd.to_datetime(df_sleep["night_date"]).dt.date)
        .drop_duplicates("day", keep="last")
        .set_index("day")
        .to_dict("index")
        if not df_sleep.empty
        else {}
    )
    load_map = df_daily_load.set_index("day").to_dict("index") if not df_daily_load.empty else {}
    temp_map = df_temp.set_index("day").to_dict("index") if not df_temp.empty else {}
    cycle_map = df_cycle.set_index("day").to_dict("index") if not df_cycle.empty else {}
    vo2_map = (
        df_vo2.assign(day=pd.to_datetime(df_vo2["date"]).dt.date)
        .drop_duplicates("day", keep="last")
        .set_index("day")
        .to_dict("index")
        if not df_vo2.empty
        else {}
    )

    sorted_days = sorted(all_days)
    gate_cfg = config.get("readiness_gate", {})
    trend_win = gate_cfg.get("trend_window_days", 4)
    hrv_z_series = (
        df_hrv.dropna(subset=["hrv_z"]).set_index("day")["hrv_z"].to_dict()
        if not df_hrv.empty and "hrv_z" in df_hrv.columns
        else {}
    )

    rec_history_deque: list[float] = []
    daily_records: list[dict[str, Any]] = []
    cutoff_gate_idx = max(0, len(sorted_days) - 120)
    asym_df = (
        df_health.loc[df_health["type"] == "Asymmetry"]
        if (not df_health.empty and "type" in df_health.columns)
        else df_health.iloc[0:0]
    )
    daily_asym = precompute_daily_asymmetry(asym_df)

    for idx, d in enumerate(sorted_days):
        rec = rec_map.get(d, {})
        hrv = hrv_map.get(d, {})
        rhr = rhr_map.get(d, {})
        slp = sleep_map.get(d, {})
        ld = load_map.get(d, {})
        tmp = temp_map.get(d, {})
        vo2 = vo2_map.get(d, {})

        rec_score = _clean_float(rec.get("recovery_score"))
        if rec_score is not None:
            rec_history_deque.append(rec_score)

        readiness_status = None
        readiness_reasons = None
        asym_7d = None

        if idx >= cutoff_gate_idx and rec_score is not None:
            asym_7d = _clean_float(asymmetry_window_avg_from_daily(daily_asym, end_date=d, window_days=7))
            hrv_z_recent = None
            for back in range(4):
                cand_d = (pd.Timestamp(d) - pd.Timedelta(days=back)).date()
                if cand_d in hrv_z_series:
                    hrv_z_recent = _clean_float(hrv_z_series[cand_d])
                    break
            cyc_row = cycle_map.get(d) or {}
            r_status, r_reasons = compute_readiness_gate(
                rec_score,
                _clean_float(ld.get("acwr")),
                asym_7d,
                config,
                recovery_history=rec_history_deque[-trend_win:],
                hrv_z_7d=hrv_z_recent,
                rr_spike=(d in rr_spike_dates),
                temp_spike=(d in temp_spike_dates),
                rhr=_clean_float(rhr.get("rhr")),
                rhr_baseline=_clean_float(rhr.get("rhr_baseline")),
                wrist_temp_delta=_clean_float(tmp.get("wrist_temp_delta")),
                cycle_phase=cyc_row.get("cycle_phase") if cyc_row else None,
                temp_baseline_mode=tmp.get("temp_baseline_mode"),
            )
            readiness_status = r_status
            readiness_reasons = json.dumps(r_reasons)

        forecast_payload = None
        run_vdot_val = None
        run_pred_min = None
        if d == data_end:
            if run_vdot:
                run_vdot_val = _clean_float(run_vdot.get("vdot"))
                run_pred_min = _clean_float(run_vdot.get("predicted_min"))
            forecast_dict: dict[str, Any] = {
                "forecast": {
                    k: (round(float(v), 2) if isinstance(v, (int, float, np.floating)) else v)
                    for k, v in forecast.items()
                },
                "trimp_summary": {
                    "week_total": _clean_float(trimp_summary.get("week_total")),
                    "prev_week_total": _clean_float(trimp_summary.get("prev_week_total")),
                    "wow_pct": _clean_float(trimp_summary.get("wow_pct")),
                    "daily_avg": _clean_float(trimp_summary.get("daily_avg")),
                    "today": _clean_float(trimp_summary.get("today")),
                    "sessions": trimp_summary.get("sessions"),
                    "active_days": trimp_summary.get("active_days"),
                },
                "run_vdot": {
                    "vdot": run_vdot_val,
                    "predicted_min": run_pred_min,
                    "predicted_str": run_vdot.get("predicted_str") if run_vdot else None,
                    "n_runs": run_vdot.get("n_runs") if run_vdot else None,
                    "calibrated": run_vdot.get("calibrated") if run_vdot else None,
                }
                if run_vdot
                else None,
                "recovery_components": {
                    "hrv_comp": _clean_float(rec.get("hrv_comp")),
                    "rhr_comp": _clean_float(rec.get("rhr_comp")),
                    "sleep_comp": _clean_float(rec.get("sleep_comp")),
                    "tsb_comp": _clean_float(rec.get("tsb_comp")),
                },
                "recovery_weights": config.get("recovery_weights")
                or {"hrv": 0.45, "sleep": 0.25, "rhr": 0.30, "stress": 0.0},
                "calibration": {
                    "vo2max_factor": vo2_factor,
                    "run_vdot_factor": run_factor,
                    "marathon_goal": marathon_goal,
                    "target_distance_km": target_distance_km,
                },
            }
            if not df_cycle.empty:
                cyc_info = cycle_map.get(d)
                if cyc_info is None:
                    cyc_sub = df_cycle[df_cycle["day"] <= d]
                    if not cyc_sub.empty:
                        cyc_info = cyc_sub.iloc[-1].to_dict()
                if cyc_info is not None:
                    forecast_dict["cycle_baseline"] = {
                        "phase": cyc_info.get("cycle_phase"),
                        "cycle_day": _clean_int(cyc_info.get("cycle_day")),
                        "cycle_length_est": _clean_int(cyc_info.get("cycle_length_est")),
                        "is_irregular": bool(cyc_info.get("is_irregular", False)),
                        "temp_baseline_mode": tmp.get("temp_baseline_mode"),
                    }
            forecast_payload = json.dumps(forecast_dict)

        bedtime = slp.get("bedtime")
        wake_time = slp.get("wake_time")
        daily_records.append(
            {
                "day": d,
                "recovery_score": rec_score,
                "recovery_inputs": _clean_int(rec.get("n_components")),
                "readiness_status": readiness_status,
                "readiness_reasons": readiness_reasons,
                "hrv_overnight": _clean_float(hrv.get("hrv")),
                "hrv_baseline_60d": _clean_float(hrv.get("hrv_baseline")),
                "hrv_z_7d": _clean_float(hrv.get("hrv_z")),
                "hrv_cv_7d": _clean_float(hrv.get("hrv_cv_7d")),
                "rhr": _clean_float(rhr.get("rhr")),
                "rhr_baseline_30d": _clean_float(rhr.get("rhr_baseline")),
                "sleep_total_min": _clean_float(slp.get("total_asleep_min")),
                "sleep_deep_min": _clean_float(slp.get("deep_min")),
                "sleep_rem_min": _clean_float(slp.get("rem_min")),
                "sleep_core_min": _clean_float(slp.get("core_min")),
                "sleep_awake_min": _clean_float(slp.get("awake_min")),
                "sleep_inbed_min": _clean_float(slp.get("inbed_min")),
                "sleep_nap_min": _clean_float(slp.get("nap_min")),
                "sleep_score": _clean_float(slp.get("sleep_score")),
                "sleep_efficiency": _clean_float(slp.get("sleep_efficiency")),
                "sleep_bedtime": bedtime.floor("us").to_pydatetime() if pd.notna(bedtime) else None,
                "sleep_wake_time": wake_time.floor("us").to_pydatetime() if pd.notna(wake_time) else None,
                "sleep_bedtime_sd_min": _clean_float(slp.get("bedtime_sd_min")),
                "sleep_wake_sd_min": _clean_float(slp.get("wake_sd_min")),
                "sleep_regularity_min": _clean_float(slp.get("sleep_regularity_min")),
                "trimp_daily": _clean_float(ld.get("daily_load")),
                "ctl": _clean_float(ld.get("ctl")),
                "atl": _clean_float(ld.get("atl")),
                "tsb": _clean_float(ld.get("tsb")),
                "acwr": _clean_float(ld.get("acwr")),
                "acwr_risk": ld.get("risk_level") if pd.notna(ld.get("risk_level")) else None,
                "monotony": _clean_float(ld.get("monotony")),
                "strain": _clean_float(ld.get("strain")),
                "vo2max": _clean_float(vo2.get("vo2max")),
                "marathon_pred_vo2_min": _clean_float(vo2.get("predicted_min")),
                "run_vdot": run_vdot_val,
                "marathon_pred_vdot_min": run_pred_min,
                "wrist_temp_c": _clean_float(tmp.get("wrist_temp")),
                "wrist_temp_delta": _clean_float(tmp.get("wrist_temp_delta")),
                "temp_spike": d in temp_spike_dates,
                "rr_avg": _clean_float(s_rr.get(d)),
                "rr_spike": d in rr_spike_dates,
                "asymmetry_7d": asym_7d,
                "steps_dedup": _clean_int(s_steps.get(d)),
                "forecast_json": forecast_payload,
            }
        )

    workout_records: list[dict[str, Any]] = []
    if not df_workouts.empty:
        w_cols = list(df_workouts.columns)
        col_idx = {name: i for i, name in enumerate(w_cols)}

        def _val(tup: tuple[Any, ...], name: str) -> Any:
            ci = col_idx.get(name)
            return tup[ci] if ci is not None else None

        for tup in df_workouts.itertuples(index=False, name=None):
            lm_raw = _val(tup, "load_method")
            workout_records.append(
                {
                    "workout_id": int(_val(tup, "workout_id")),
                    "trimp": _clean_float(_val(tup, "trimp")),
                    "load_method": str(lm_raw) if pd.notna(lm_raw) else None,
                    "z1_min": _clean_float(_val(tup, "z1_min")),
                    "z2_min": _clean_float(_val(tup, "z2_min")),
                    "z3_min": _clean_float(_val(tup, "z3_min")),
                    "z4_min": _clean_float(_val(tup, "z4_min")),
                    "z5_min": _clean_float(_val(tup, "z5_min")),
                    "ef": _clean_float(_val(tup, "ef")),
                    "decoupling_pct": _clean_float(_val(tup, "decoupling_pct")),
                    "hrr1_bpm": _clean_float(_val(tup, "hrr1_bpm")),
                    "effort": _clean_float(_val(tup, "effort")),
                    "srpe": _clean_float(_val(tup, "srpe")),
                    "srpe_per_trimp": _clean_float(_val(tup, "srpe_per_trimp")),
                }
            )

    with open_writer_connection() as conn:
        with conn.cursor() as cur:
            cur.executemany(
                """
                INSERT INTO daily_analytics (
                    day, recovery_score, recovery_inputs, readiness_status, readiness_reasons,
                    hrv_overnight, hrv_baseline_60d, hrv_z_7d, hrv_cv_7d,
                    rhr, rhr_baseline_30d,
                    sleep_total_min, sleep_deep_min, sleep_rem_min, sleep_core_min,
                    sleep_awake_min, sleep_inbed_min, sleep_nap_min, sleep_score, sleep_efficiency,
                    sleep_bedtime, sleep_wake_time, sleep_bedtime_sd_min, sleep_wake_sd_min,
                    sleep_regularity_min,
                    trimp_daily, ctl, atl, tsb, acwr, acwr_risk, monotony, strain,
                    vo2max, marathon_pred_vo2_min, run_vdot, marathon_pred_vdot_min,
                    wrist_temp_c, wrist_temp_delta, temp_spike, rr_avg, rr_spike,
                    asymmetry_7d, steps_dedup, forecast_json, computed_at
                ) VALUES (
                    $day, $recovery_score, $recovery_inputs, $readiness_status, $readiness_reasons,
                    $hrv_overnight, $hrv_baseline_60d, $hrv_z_7d, $hrv_cv_7d,
                    $rhr, $rhr_baseline_30d,
                    $sleep_total_min, $sleep_deep_min, $sleep_rem_min, $sleep_core_min,
                    $sleep_awake_min, $sleep_inbed_min, $sleep_nap_min, $sleep_score, $sleep_efficiency,
                    $sleep_bedtime, $sleep_wake_time, $sleep_bedtime_sd_min, $sleep_wake_sd_min,
                    $sleep_regularity_min,
                    $trimp_daily, $ctl, $atl, $tsb, $acwr, $acwr_risk, $monotony, $strain,
                    $vo2max, $marathon_pred_vo2_min, $run_vdot, $marathon_pred_vdot_min,
                    $wrist_temp_c, $wrist_temp_delta, $temp_spike, $rr_avg, $rr_spike,
                    $asymmetry_7d, $steps_dedup, $forecast_json, NOW()
                )
                ON CONFLICT (day) DO UPDATE SET
                    recovery_score = EXCLUDED.recovery_score,
                    recovery_inputs = EXCLUDED.recovery_inputs,
                    readiness_status = EXCLUDED.readiness_status,
                    readiness_reasons = EXCLUDED.readiness_reasons,
                    hrv_overnight = EXCLUDED.hrv_overnight,
                    hrv_baseline_60d = EXCLUDED.hrv_baseline_60d,
                    hrv_z_7d = EXCLUDED.hrv_z_7d,
                    hrv_cv_7d = EXCLUDED.hrv_cv_7d,
                    rhr = EXCLUDED.rhr,
                    rhr_baseline_30d = EXCLUDED.rhr_baseline_30d,
                    sleep_total_min = EXCLUDED.sleep_total_min,
                    sleep_deep_min = EXCLUDED.sleep_deep_min,
                    sleep_rem_min = EXCLUDED.sleep_rem_min,
                    sleep_core_min = EXCLUDED.sleep_core_min,
                    sleep_awake_min = EXCLUDED.sleep_awake_min,
                    sleep_inbed_min = EXCLUDED.sleep_inbed_min,
                    sleep_nap_min = EXCLUDED.sleep_nap_min,
                    sleep_score = EXCLUDED.sleep_score,
                    sleep_efficiency = EXCLUDED.sleep_efficiency,
                    sleep_bedtime = EXCLUDED.sleep_bedtime,
                    sleep_wake_time = EXCLUDED.sleep_wake_time,
                    sleep_bedtime_sd_min = EXCLUDED.sleep_bedtime_sd_min,
                    sleep_wake_sd_min = EXCLUDED.sleep_wake_sd_min,
                    sleep_regularity_min = EXCLUDED.sleep_regularity_min,
                    trimp_daily = EXCLUDED.trimp_daily,
                    ctl = EXCLUDED.ctl,
                    atl = EXCLUDED.atl,
                    tsb = EXCLUDED.tsb,
                    acwr = EXCLUDED.acwr,
                    acwr_risk = EXCLUDED.acwr_risk,
                    monotony = EXCLUDED.monotony,
                    strain = EXCLUDED.strain,
                    vo2max = EXCLUDED.vo2max,
                    marathon_pred_vo2_min = EXCLUDED.marathon_pred_vo2_min,
                    run_vdot = EXCLUDED.run_vdot,
                    marathon_pred_vdot_min = EXCLUDED.marathon_pred_vdot_min,
                    wrist_temp_c = EXCLUDED.wrist_temp_c,
                    wrist_temp_delta = EXCLUDED.wrist_temp_delta,
                    temp_spike = EXCLUDED.temp_spike,
                    rr_avg = EXCLUDED.rr_avg,
                    rr_spike = EXCLUDED.rr_spike,
                    asymmetry_7d = EXCLUDED.asymmetry_7d,
                    steps_dedup = EXCLUDED.steps_dedup,
                    forecast_json = EXCLUDED.forecast_json,
                    computed_at = NOW()
                """,
                daily_records,
            )

            if workout_records:
                cur.executemany(
                    """
                    INSERT INTO workout_analytics (
                        workout_id, trimp, load_method, z1_min, z2_min, z3_min, z4_min, z5_min,
                        ef, decoupling_pct, hrr1_bpm, effort, srpe, srpe_per_trimp, computed_at
                    ) VALUES (
                        $workout_id, $trimp, $load_method, $z1_min, $z2_min,
                        $z3_min, $z4_min, $z5_min, $ef, $decoupling_pct,
                        $hrr1_bpm, $effort, $srpe, $srpe_per_trimp, NOW()
                    )
                    ON CONFLICT (workout_id) DO UPDATE SET
                        trimp = EXCLUDED.trimp,
                        load_method = EXCLUDED.load_method,
                        z1_min = EXCLUDED.z1_min,
                        z2_min = EXCLUDED.z2_min,
                        z3_min = EXCLUDED.z3_min,
                        z4_min = EXCLUDED.z4_min,
                        z5_min = EXCLUDED.z5_min,
                        ef = EXCLUDED.ef,
                        decoupling_pct = EXCLUDED.decoupling_pct,
                        hrr1_bpm = EXCLUDED.hrr1_bpm,
                        effort = EXCLUDED.effort,
                        srpe = EXCLUDED.srpe,
                        srpe_per_trimp = EXCLUDED.srpe_per_trimp,
                        computed_at = NOW()
                    """,
                    workout_records,
                )
        conn.commit()

    elapsed_ms = int((time.monotonic() - t0) * 1000)
    logger.info(
        "Analytics recompute complete: %d daily rows, %d workouts in %d ms (data_end=%s)",
        len(daily_records),
        len(workout_records),
        elapsed_ms,
        data_end,
    )
    return {
        "status": "success",
        "data_end": data_end.isoformat(),
        "daily_rows": len(daily_records),
        "workout_rows": len(workout_records),
        "duration_ms": elapsed_ms,
    }


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )
    recompute_analytics()


if __name__ == "__main__":
    main()
