"""Executive Summary endpoint backed by daily_analytics and workout_analytics."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Literal, Optional

import pandas as pd
from fastapi import APIRouter, Query

from app.analytics.engine.helpers import _ACWR_THRESHOLD_KEYS, load_config
from app.analytics.engine.training_load import compute_weekly_load_forecast
from app.catalog.i18n_ru import localize_acwr_risk, localize_readiness_reason, localize_workout_type
from app.db import get_ro_pool
from app.storage import get_athlete_config_path

router = APIRouter(prefix="/api", tags=["summary"])


def _fmt_hms(minutes: Optional[float]) -> Optional[str]:
    if minutes is None:
        return None
    total_sec = int(round(minutes * 60))
    h = total_sec // 3600
    m = (total_sec % 3600) // 60
    s = total_sec % 60
    return f"{h}:{m:02d}:{s:02d}"


def _compute_current_week_budget(
    conn: Any,
    ref_day: date,
    fallback_forecast: dict[str, Any],
    fallback_summary: dict[str, Any],
) -> dict[str, Any]:
    """Compute Mon–Sun calendar week TRIMP budget (anchored at Sunday prior to week_start)."""
    week_start = ref_day - timedelta(days=ref_day.weekday())
    week_end = week_start + timedelta(days=6)
    prev_monday = week_start - timedelta(days=7)
    prev_sunday = week_start - timedelta(days=1)

    rows = conn.execute(
        """
        SELECT day, trimp_daily, ctl, atl, tsb, acwr
        FROM daily_analytics
        WHERE day BETWEEN ? AND ?
        ORDER BY day ASC
        """,
        (prev_monday, min(ref_day, week_end)),
    ).fetchall()

    prev_rows = [r for r in rows if r["day"] <= prev_sunday]
    curr_rows_map: dict[date, float] = {
        r["day"]: float(r["trimp_daily"] or 0.0)
        for r in rows
        if week_start <= r["day"] <= ref_day
    }

    if prev_rows:
        cfg_yaml = load_config(str(get_athlete_config_path()))
        acwr_cfg = cfg_yaml.get("acwr", {})
        acwr_thresholds = {k: acwr_cfg[k] for k in _ACWR_THRESHOLD_KEYS if k in acwr_cfg}
        prev_df = pd.DataFrame(
            [
                {
                    "date": r["day"],
                    "daily_load": float(r["trimp_daily"] or 0.0),
                    "ctl": r["ctl"],
                    "atl": r["atl"],
                    "tsb": r["tsb"],
                    "acwr": r["acwr"],
                }
                for r in prev_rows
            ]
        )
        budget = compute_weekly_load_forecast(
            prev_df,
            target_acwr=acwr_cfg.get("target_acwr", 1.1),
            acute_days=acwr_cfg.get("acute_days", 7),
            chronic_days=acwr_cfg.get("chronic_days", 42),
            thresholds=acwr_thresholds,
            max_weekly_increase=acwr_cfg.get("max_weekly_increase", 0.15),
        )
    else:
        budget = dict(fallback_forecast)

    completed_trimp = round(sum(curr_rows_map.values()), 1)
    prev_week_trimp = round(sum(float(r["trimp_daily"] or 0.0) for r in prev_rows), 1)

    rec = float(budget.get("recommended_budget") or 0.0)
    smin = float(budget.get("safe_budget_min") or 0.0)
    smax = float(budget.get("safe_budget_max") or 0.0)
    remaining_recommended = round(max(0.0, rec - completed_trimp), 0)
    remaining_min = round(max(0.0, smin - completed_trimp), 0)
    remaining_max = round(max(0.0, smax - completed_trimp), 0)
    days_remaining = max(0, (week_end - ref_day).days)

    week_bars = []
    for i in range(7):
        d = week_start + timedelta(days=i)
        is_future = d > ref_day
        week_bars.append(
            {
                "day": d.isoformat(),
                "weekday": i,
                "trimp": 0.0 if is_future else round(curr_rows_map.get(d, 0.0), 1),
                "is_future": is_future,
                "is_today": d == ref_day,
            }
        )

    trimp_summary = {
        **fallback_summary,
        "week_total": completed_trimp,
        "prev_week_total": prev_week_trimp,
    }

    return {
        **budget,
        "week_start": week_start.isoformat(),
        "week_end": week_end.isoformat(),
        "completed_trimp": completed_trimp,
        "remaining_recommended": remaining_recommended,
        "remaining_min": remaining_min,
        "remaining_max": remaining_max,
        "days_remaining": days_remaining,
        "trimp_summary": trimp_summary,
        "trimp_7d": week_bars,
    }


@router.get("/summary")
def get_summary(
    as_of: Optional[date] = Query(default=None),
    lang: Literal["en", "ru"] = Query(default="en"),
) -> dict[str, Any]:
    pool = get_ro_pool()
    with pool.connection() as conn:
        if as_of is not None:
            latest = conn.execute(
                "SELECT * FROM daily_analytics WHERE day <= ? ORDER BY day DESC LIMIT 1",
                (as_of,),
            ).fetchone()
        else:
            latest = conn.execute(
                "SELECT * FROM daily_analytics ORDER BY day DESC LIMIT 1"
            ).fetchone()

        if not latest:
            return {"has_data": False}

        ref_day: date = latest["day"]
        start_14 = ref_day - timedelta(days=13)
        start_7 = ref_day - timedelta(days=6)

        spark_rows = conn.execute(
            """
            SELECT day, recovery_score, hrv_overnight, rhr, sleep_score, sleep_total_min,
                   trimp_daily, ctl, atl, tsb, acwr, wrist_temp_delta, rr_avg, steps_dedup
            FROM daily_analytics
            WHERE day BETWEEN ? AND ?
            ORDER BY day ASC
            """,
            (start_14, ref_day),
        ).fetchall()

        # Active energy over last 14 days from samples_daily
        ae_rows = conn.execute(
            """
            SELECT bucket::date AS day, sum_val
            FROM samples_daily
            WHERE metric_code = 'HKQuantityTypeIdentifierActiveEnergyBurned'
              AND bucket::date BETWEEN ? AND ?
            ORDER BY day ASC
            """,
            (start_14, ref_day),
        ).fetchall()
        ae_map = {r["day"]: round(float(r["sum_val"]), 0) for r in ae_rows if r["sum_val"] is not None}

        recent_workouts = conn.execute(
            """
            SELECT
                w.id, w.activity_type, w.display_type, w.start_at, w.end_at,
                w.duration_min, w.energy_kcal, w.distance_km, w.hr_avg, w.hr_max,
                w.power_avg, w.indoor, w.source_name, w.origin,
                wa.trimp, wa.load_method, wa.z1_min, wa.z2_min, wa.z3_min, wa.z4_min, wa.z5_min,
                wa.ef, wa.decoupling_pct, wa.hrr1_bpm, wa.effort, wa.srpe, wa.srpe_per_trimp
            FROM workouts w
            LEFT JOIN workout_analytics wa ON wa.workout_id = w.id
            WHERE w.start_at >= ?::date AND w.start_at < (?::date + INTERVAL '1 day')
            ORDER BY w.start_at DESC
            LIMIT 25
            """,
            (start_14, ref_day),
        ).fetchall()

        # Latest VO2Max even if today had no VO2Max measurement
        latest_vo2 = conn.execute(
            """
            SELECT day, vo2max, marathon_pred_vo2_min
            FROM daily_analytics
            WHERE day <= ? AND vo2max IS NOT NULL
            ORDER BY day DESC
            LIMIT 1
            """,
            (ref_day,),
        ).fetchone()

        latest_ingest = conn.execute(
            """
            SELECT filename, source_kind, rows_inserted, workouts_upserted, status, ingested_at
            FROM ingest_log
            WHERE status = 'success'
            ORDER BY ingested_at DESC
            LIMIT 1
            """
        ).fetchone()

        forecast_meta = latest.get("forecast_json") or {}
        week_forecast = _compute_current_week_budget(
            conn,
            ref_day,
            forecast_meta.get("forecast") or {},
            forecast_meta.get("trimp_summary") or {},
        )

    vo2_pred_min = latest.get("marathon_pred_vo2_min") or (latest_vo2["marathon_pred_vo2_min"] if latest_vo2 else None)
    vo2_val = latest.get("vo2max") or (latest_vo2["vo2max"] if latest_vo2 else None)
    run_vdot_info = forecast_meta.get("run_vdot") or {}
    vdot_pred_min = latest.get("marathon_pred_vdot_min") or run_vdot_info.get("predicted_min")

    raw_reasons = latest.get("readiness_reasons") or []
    localized_reasons = [localize_readiness_reason(r, lang) for r in raw_reasons]
    localized_workouts = [
        {**w, "display_type": localize_workout_type(w["display_type"], lang)}
        for w in recent_workouts
    ]

    cfg_yaml = load_config(str(get_athlete_config_path()))
    ref_race = cfg_yaml.get("reference_race")
    ref_race_payload = (
        {
            "date": str(ref_race["date"]),
            "time": str(ref_race["time"]),
            "distance_km": float(ref_race.get("distance_km", 42.195)),
        }
        if isinstance(ref_race, dict) and ref_race.get("date") and ref_race.get("time")
        else None
    )
    personal_cfg = cfg_yaml.get("personal") if isinstance(cfg_yaml.get("personal"), dict) else {}
    if "marathon_goal" in personal_cfg:
        raw_default_goal = personal_cfg.get("marathon_goal")
        resolved_goal: Optional[str] = str(raw_default_goal).strip() or None if raw_default_goal else None
    else:
        raw_cal_goal = (forecast_meta.get("calibration") or {}).get("marathon_goal")
        resolved_goal = str(raw_cal_goal).strip() or None if raw_cal_goal else None

    return {
        "has_data": True,
        "as_of": ref_day.isoformat(),
        "readiness": {
            "status": latest.get("readiness_status") or "UNKNOWN",
            "reasons": localized_reasons,
            "recovery_score": latest.get("recovery_score"),
            "recovery_inputs": latest.get("recovery_inputs"),
            "components": forecast_meta.get("recovery_components") or {},
            "weights": forecast_meta.get("recovery_weights")
            or {"hrv": 0.45, "sleep": 0.25, "rhr": 0.30, "stress": 0.0},
        },
        "kpis": {
            "hrv": {
                "value": latest.get("hrv_overnight"),
                "baseline": latest.get("hrv_baseline_60d"),
                "z_score": latest.get("hrv_z_7d"),
                "cv_7d": latest.get("hrv_cv_7d"),
                "sparkline": [
                    {"day": r["day"].isoformat(), "value": r["hrv_overnight"]}
                    for r in spark_rows if r["hrv_overnight"] is not None
                ],
            },
            "rhr": {
                "value": latest.get("rhr"),
                "baseline": latest.get("rhr_baseline_30d"),
                "sparkline": [
                    {"day": r["day"].isoformat(), "value": r["rhr"]}
                    for r in spark_rows if r["rhr"] is not None
                ],
            },
            "sleep": {
                "total_min": latest.get("sleep_total_min"),
                "deep_min": latest.get("sleep_deep_min"),
                "rem_min": latest.get("sleep_rem_min"),
                "core_min": latest.get("sleep_core_min"),
                "awake_min": latest.get("sleep_awake_min"),
                "score": latest.get("sleep_score"),
                "efficiency": latest.get("sleep_efficiency"),
                "regularity_min": latest.get("sleep_regularity_min"),
                "sparkline": [
                    {"day": r["day"].isoformat(), "value": r["sleep_score"]}
                    for r in spark_rows if r["sleep_score"] is not None
                ],
            },
            "load": {
                "ctl": latest.get("ctl"),
                "atl": latest.get("atl"),
                "tsb": latest.get("tsb"),
                "acwr": latest.get("acwr"),
                "acwr_risk": localize_acwr_risk(latest.get("acwr_risk"), lang),
                "monotony": latest.get("monotony"),
                "strain": latest.get("strain"),
                "sparkline": [
                    {"day": r["day"].isoformat(), "value": r["acwr"]}
                    for r in spark_rows if r["acwr"] is not None
                ],
            },
            "vitals": {
                "wrist_temp_c": latest.get("wrist_temp_c"),
                "wrist_temp_delta": latest.get("wrist_temp_delta"),
                "temp_spike": latest.get("temp_spike"),
                "rr_avg": latest.get("rr_avg"),
                "rr_spike": latest.get("rr_spike"),
                "asymmetry_7d": latest.get("asymmetry_7d"),
            },
            "activity": {
                "steps": latest.get("steps_dedup"),
                "active_energy": ae_map.get(ref_day),
                "sparkline": [
                    {"day": r["day"].isoformat(), "value": r["steps_dedup"]}
                    for r in spark_rows if r["steps_dedup"] is not None
                ],
            },
        },
        "forecast": week_forecast,
        "marathon": {
            "goal": resolved_goal,
            "vo2max": vo2_val,
            "vo2max_day": latest_vo2["day"].isoformat() if latest_vo2 else None,
            "vo2max_pred_min": vo2_pred_min,
            "vo2max_pred_str": _fmt_hms(vo2_pred_min),
            "run_vdot": latest.get("run_vdot") or run_vdot_info.get("vdot"),
            "run_vdot_pred_min": vdot_pred_min,
            "run_vdot_pred_str": _fmt_hms(vdot_pred_min) or run_vdot_info.get("predicted_str"),
            "run_vdot_runs": run_vdot_info.get("n_runs"),
            "run_vdot_calibrated": run_vdot_info.get("calibrated"),
            "reference_race": ref_race_payload,
        },
        "recent_workouts": localized_workouts,
        "ingest": latest_ingest,
    }
