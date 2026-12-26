"""Executive Summary endpoint backed by daily_analytics and workout_analytics."""

from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
import math
from typing import Any, Literal, Optional

from fastapi import APIRouter, Query

from app.analytics.engine.helpers import _ACWR_THRESHOLD_KEYS, load_config
from app.analytics.engine.marathon import (
    daniels_race_minutes,
    resolve_active_race_goal,
    vdot_to_minutes,
)
from app.analytics.engine.models import (
    LUTEAL_TEMP_FALLBACK_OFFSET,
    evaluate_readiness,
    resolve_readiness_thresholds,
)
from app.analytics.engine.training_load import (
    acwr_risk_level,
    compute_weekly_load_forecast_from_rows,
)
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


def _compute_effort_cost_widget(
    rows_60d: list[dict[str, Any]],
    ref_day: date,
) -> Optional[dict[str, Any]]:
    """Aggregate sRPE/TRIMP (watchOS 11+ Effort Score) over 14d vs personal 60d baseline."""
    if not rows_60d:
        return None

    cutoff_14 = ref_day - timedelta(days=13)
    parsed: list[tuple[date, float, Optional[float]]] = []
    for r in rows_60d:
        raw_ratio = r.get("srpe_per_trimp")
        if raw_ratio is None:
            continue
        try:
            ratio = float(raw_ratio)
        except (TypeError, ValueError):
            continue
        if not math.isfinite(ratio) or ratio <= 0:
            continue
        raw_day = r.get("day")
        if raw_day is None:
            continue
        if isinstance(raw_day, datetime):
            day_val = raw_day.date()
        elif isinstance(raw_day, date):
            day_val = raw_day
        else:
            try:
                day_val = date.fromisoformat(str(raw_day)[:10])
            except ValueError:
                continue
        raw_eff = r.get("effort")
        eff_val: Optional[float] = None
        if raw_eff is not None:
            try:
                parsed_eff = float(raw_eff)
                if math.isfinite(parsed_eff):
                    eff_val = parsed_eff
            except (TypeError, ValueError):
                eff_val = None
        parsed.append((day_val, ratio, eff_val))

    if not parsed:
        return None

    all_vals = [p[1] for p in parsed]
    recent = [p for p in parsed if p[0] >= cutoff_14]
    recent_vals = [p[1] for p in recent]
    recent_efforts = [p[2] for p in recent if p[2] is not None]

    baseline_60d = round(sum(all_vals) / len(all_vals), 2)
    recent_avg = round(sum(recent_vals) / len(recent_vals), 2) if recent_vals else None
    avg_effort_14d = round(sum(recent_efforts) / len(recent_efforts), 1) if recent_efforts else None

    delta_pct: Optional[float] = None
    if recent_avg is not None and len(all_vals) >= 3 and baseline_60d > 0:
        delta_pct = round(((recent_avg - baseline_60d) / baseline_60d) * 100.0, 1)

    if recent_avg is None:
        status = "no_recent"
    elif delta_pct is None:
        status = "insufficient_baseline"
    elif delta_pct >= 15.0:
        status = "elevated"
    elif delta_pct <= -15.0:
        status = "easy"
    else:
        status = "normal"

    sparkline = [
        {"day": d.isoformat(), "value": round(val, 2)}
        for d, val, _ in parsed[-14:]
    ]

    return {
        "recent_avg": recent_avg,
        "baseline_60d": baseline_60d,
        "delta_pct": delta_pct,
        "status": status,
        "workouts_14d": len(recent_vals),
        "workouts_60d": len(all_vals),
        "avg_effort_14d": avg_effort_14d,
        "sparkline": sparkline,
    }


def _to_utc_dt(val: Any) -> Optional[datetime]:
    if not isinstance(val, datetime):
        return None
    return val.replace(tzinfo=timezone.utc) if val.tzinfo is None else val.astimezone(timezone.utc)


def _compute_current_week_budget(
    conn: Any,
    ref_day: date,
    fallback_forecast: dict[str, Any],
    fallback_summary: dict[str, Any],
    *,
    cfg_yaml: Optional[dict[str, Any]] = None,
    preloaded_rows: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    """Compute Mon–Sun calendar week TRIMP budget (anchored at Sunday prior to week_start)."""
    week_start = ref_day - timedelta(days=ref_day.weekday())
    week_end = week_start + timedelta(days=6)
    prev_monday = week_start - timedelta(days=7)
    prev_sunday = week_start - timedelta(days=1)
    upper_day = min(ref_day, week_end)

    if preloaded_rows is not None:
        rows = [r for r in preloaded_rows if prev_monday <= r["day"] <= upper_day]
    else:
        rows = conn.execute(
            """
            SELECT day, trimp_daily, ctl, atl, tsb, acwr
            FROM daily_analytics
            WHERE day BETWEEN ? AND ?
            ORDER BY day ASC
            """,
            (prev_monday, upper_day),
        ).fetchall()

    prev_rows = [r for r in rows if r["day"] <= prev_sunday]
    curr_rows_map: dict[date, float] = {
        r["day"]: float(r["trimp_daily"] or 0.0)
        for r in rows
        if week_start <= r["day"] <= ref_day
    }

    if prev_rows:
        if cfg_yaml is None:
            cfg_yaml = load_config(str(get_athlete_config_path()))
        acwr_cfg = cfg_yaml.get("acwr", {})
        acwr_thresholds = {k: acwr_cfg[k] for k in _ACWR_THRESHOLD_KEYS if k in acwr_cfg}
        prev_load_rows = [
            {
                "daily_load": float(r["trimp_daily"] or 0.0),
                "ctl": r["ctl"],
                "atl": r["atl"],
                "tsb": r["tsb"],
                "acwr": r["acwr"],
            }
            for r in prev_rows
        ]
        budget = compute_weekly_load_forecast_from_rows(
            prev_load_rows,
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
    cfg_yaml = load_config(str(get_athlete_config_path()))
    personal_cfg = cfg_yaml.get("personal") or {}
    gender: Literal["male", "female"] = (
        "female"
        if str(personal_cfg.get("gender", "male")).strip().lower() == "female"
        else "male"
    )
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
            return {"has_data": False, "gender": gender}

        th = resolve_readiness_thresholds(cfg_yaml)

        def _bounded_int(raw: Any, default: int, lo: int, hi: int) -> int:
            try:
                val = int(raw if raw is not None else default)
            except (TypeError, ValueError):
                return default
            return val if lo <= val <= hi else default

        hrv_baseline_days = _bounded_int(personal_cfg.get("hrv_baseline_days", 60), 60, 7, 365)
        rhr_baseline_days = _bounded_int(personal_cfg.get("resting_hr_baseline_days", 30), 30, 7, 365)
        rr_baseline_days = _bounded_int(personal_cfg.get("rr_baseline_days", 14), 14, 3, 180)

        ref_day: date = latest["day"]
        start_15 = ref_day - timedelta(days=14)
        start_14 = ref_day - timedelta(days=13)
        start_28 = ref_day - timedelta(days=27)
        start_30 = ref_day - timedelta(days=29)
        start_rr_prev = ref_day - timedelta(days=rr_baseline_days)
        start_60 = ref_day - timedelta(days=59)
        start_90 = ref_day - timedelta(days=89)
        start_daily_lookback = ref_day - timedelta(days=max(89, rr_baseline_days))

        try:
            slp_goal_min = int(personal_cfg.get("total_sleep_goal_min", 480) or 480)
        except (TypeError, ValueError):
            slp_goal_min = 480
        try:
            steps_goal = int(personal_cfg.get("daily_steps_goal", 10000) or 10000)
            if steps_goal < 1000 or steps_goal > 50000:
                steps_goal = 10000
        except (TypeError, ValueError):
            steps_goal = 10000
        asym_caution = round(th.max_asym, 2)
        asym_nogo = round(th.hard_asym, 2)

        # Consolidated daily_analytics read (90d or extended for rr_baseline_days, no JSON blobs).
        daily_90 = conn.execute(
            """
            SELECT day, recovery_score, hrv_overnight, rhr, sleep_score, sleep_total_min,
                   sleep_nap_min, sleep_bedtime_sd_min, sleep_regularity_min, sleep_bedtime, sleep_wake_time,
                   trimp_daily, ctl, atl, tsb, acwr, wrist_temp_delta, rr_avg, steps_dedup,
                   vo2max, marathon_pred_vo2_min
            FROM daily_analytics
            WHERE day BETWEEN ? AND ?
            ORDER BY day ASC
            """,
            (start_daily_lookback, ref_day),
        ).fetchall()

        spark_rows = [r for r in daily_90 if r["day"] >= start_15]
        rr_vals = [
            float(r["rr_avg"])
            for r in daily_90
            if start_rr_prev <= r["day"] <= ref_day - timedelta(days=1) and r["rr_avg"] is not None
        ]
        rr_baseline_30d: Optional[float] = (
            round(sum(rr_vals) / len(rr_vals), 1) if rr_vals else None
        )

        # Consolidated 30-day samples_daily read across Active Energy, BP, and Body Mass.
        sd_rows = conn.execute(
            """
            SELECT bucket::date AS day, metric_code, avg_val, sum_val
            FROM samples_daily
            WHERE metric_code IN (
                'HKQuantityTypeIdentifierActiveEnergyBurned',
                'HKQuantityTypeIdentifierBloodPressureSystolic',
                'HKQuantityTypeIdentifierBloodPressureDiastolic',
                'HKQuantityTypeIdentifierBodyMass'
            )
              AND bucket::date BETWEEN ? AND ?
            ORDER BY day ASC
            """,
            (start_30, ref_day),
        ).fetchall()
        ae_map: dict[date, float] = {}
        bp_sys: list[dict[str, Any]] = []
        bp_dia: list[dict[str, Any]] = []
        w_rows: list[dict[str, Any]] = []
        for r in sd_rows:
            mc = r["metric_code"]
            if mc == "HKQuantityTypeIdentifierActiveEnergyBurned":
                if r["day"] >= start_14 and r["sum_val"] is not None:
                    ae_map[r["day"]] = round(float(r["sum_val"]), 0)
            elif mc == "HKQuantityTypeIdentifierBloodPressureSystolic":
                if r["avg_val"] is not None:
                    bp_sys.append(r)
            elif mc == "HKQuantityTypeIdentifierBloodPressureDiastolic":
                if r["avg_val"] is not None:
                    bp_dia.append(r)
            elif mc == "HKQuantityTypeIdentifierBodyMass":
                if r["avg_val"] is not None:
                    w_rows.append(r)

        # Consolidated 60-day workouts + workout_analytics read (serves recent, effort cost, and 28d volumes).
        workouts_60 = conn.execute(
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
            ORDER BY w.start_at ASC
            """,
            (start_60, ref_day),
        ).fetchall()

        cutoff_14_utc = datetime.combine(start_14, time.min, tzinfo=timezone.utc)
        cutoff_28_utc = datetime.combine(start_28, time.min, tzinfo=timezone.utc)

        recent_workouts: list[dict[str, Any]] = []
        ec_rows: list[dict[str, Any]] = []
        vol_rows: list[dict[str, Any]] = []
        for w in workouts_60:
            st_utc = _to_utc_dt(w.get("start_at"))
            if st_utc is not None and st_utc >= cutoff_28_utc:
                vol_rows.append(w)
            ratio = w.get("srpe_per_trimp")
            if ratio is not None and ratio > 0 and st_utc is not None:
                ec_rows.append({"day": st_utc.date(), "srpe_per_trimp": ratio, "effort": w.get("effort")})
        for w in reversed(workouts_60):
            st_utc = _to_utc_dt(w.get("start_at"))
            if st_utc is not None and st_utc >= cutoff_14_utc:
                recent_workouts.append(w)
                if len(recent_workouts) >= 25:
                    break

        vo2_rows = [r for r in daily_90 if r["day"] >= start_90 and r["vo2max"] is not None]
        if vo2_rows:
            latest_vo2: Optional[dict[str, Any]] = {
                "day": vo2_rows[-1]["day"],
                "vo2max": vo2_rows[-1]["vo2max"],
                "marathon_pred_vo2_min": vo2_rows[-1]["marathon_pred_vo2_min"],
            }
        else:
            # Fallback only when no VO2Max reading exists in the last 90 days.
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
            cfg_yaml=cfg_yaml,
            preloaded_rows=daily_90,
        )

        # Optional extra widget data for customizable Summary dashboard (FEAT-03)
        sleep_rhythm_widget: Optional[dict[str, Any]] = None
        try:
            sr_rows = [r for r in daily_90 if r["day"] >= start_14 and r["sleep_total_min"] is not None]
            if sr_rows:
                durations = [float(r["sleep_total_min"]) for r in sr_rows]
                nap_vals = [float(r.get("sleep_nap_min") or 0.0) for r in sr_rows]
                debt_min = round(
                    sum(slp_goal_min - (d + nap) for d, nap in zip(durations, nap_vals)),
                    0,
                )
                nap_min_14d = round(sum(nap_vals), 1)
                nap_days_14d = sum(1 for v in nap_vals if v > 0)
                last_sr = sr_rows[-1]

                bed_hours: list[float] = []
                wake_hours: list[float] = []
                wkday_mids: list[float] = []
                wknd_mids: list[float] = []
                for r in sr_rows:
                    b_raw = r.get("sleep_bedtime")
                    w_raw = r.get("sleep_wake_time")
                    if not isinstance(b_raw, datetime) or not isinstance(w_raw, datetime):
                        continue
                    b_dt = b_raw.replace(tzinfo=None)
                    w_dt = w_raw.replace(tzinfo=None)
                    night_day = r["day"]
                    anchor = datetime.combine(night_day - timedelta(days=1), time.min)
                    bed_h = (b_dt - anchor).total_seconds() / 3600.0
                    wake_h = (w_dt - anchor).total_seconds() / 3600.0
                    if wake_h <= bed_h:
                        continue
                    bed_hours.append(bed_h)
                    wake_hours.append(wake_h)
                    mid_h = (bed_h + wake_h) / 2.0
                    if night_day.weekday() in (5, 6):
                        wknd_mids.append(mid_h)
                    else:
                        wkday_mids.append(mid_h)

                avg_bedtime_min = (
                    int(round((sum(bed_hours) / len(bed_hours)) * 60.0)) % 1440
                    if bed_hours
                    else None
                )
                avg_wake_min = (
                    int(round((sum(wake_hours) / len(wake_hours)) * 60.0)) % 1440
                    if wake_hours
                    else None
                )
                social_jetlag_min = (
                    int(round(((sum(wknd_mids) / len(wknd_mids)) - (sum(wkday_mids) / len(wkday_mids))) * 60.0))
                    if wkday_mids and wknd_mids
                    else None
                )

                sleep_rhythm_widget = {
                    "nights": len(sr_rows),
                    "goal_min": slp_goal_min,
                    "avg_duration_min": round(sum(durations) / len(durations), 0),
                    "debt_min": debt_min,
                    "nap_min_14d": nap_min_14d,
                    "nap_days_14d": nap_days_14d,
                    "bedtime_sd_min": round(float(last_sr["sleep_bedtime_sd_min"]), 0)
                    if last_sr["sleep_bedtime_sd_min"] is not None
                    else None,
                    "regularity_min": round(float(last_sr["sleep_regularity_min"]), 0)
                    if last_sr["sleep_regularity_min"] is not None
                    else None,
                    "social_jetlag_min": social_jetlag_min,
                    "avg_bedtime_min": avg_bedtime_min,
                    "avg_wake_min": avg_wake_min,
                }
        except Exception:
            sleep_rhythm_widget = None

        vo2max_widget: Optional[dict[str, Any]] = None
        try:
            if vo2_rows:
                v_latest = float(vo2_rows[-1]["vo2max"])
                v_first = float(vo2_rows[0]["vo2max"])
                vo2max_widget = {
                    "value": round(v_latest, 1),
                    "day": vo2_rows[-1]["day"].isoformat(),
                    "delta_90d": round(v_latest - v_first, 1) if len(vo2_rows) > 1 else None,
                    "sparkline": [
                        {"day": r["day"].isoformat(), "value": round(float(r["vo2max"]), 1)}
                        for r in vo2_rows[-14:]
                    ],
                }
        except Exception:
            vo2max_widget = None

        bp_widget: Optional[dict[str, Any]] = None
        try:
            if bp_sys and bp_dia:
                dia_map = {r["day"]: float(r["avg_val"]) for r in bp_dia}
                latest_bp_day = None
                latest_sys = None
                latest_dia = None
                for r in reversed(bp_sys):
                    if r["day"] in dia_map:
                        latest_bp_day = r["day"]
                        latest_sys = float(r["avg_val"])
                        latest_dia = dia_map[r["day"]]
                        break
                if latest_bp_day is not None and latest_sys is not None and latest_dia is not None:
                    bp_widget = {
                        "sys": round(latest_sys, 0),
                        "dia": round(latest_dia, 0),
                        "day": latest_bp_day.isoformat(),
                        "avg_sys_30d": round(sum(float(r["avg_val"]) for r in bp_sys) / len(bp_sys), 0),
                        "avg_dia_30d": round(sum(float(r["avg_val"]) for r in bp_dia) / len(bp_dia), 0),
                    }
        except Exception:
            bp_widget = None

        weight_widget: Optional[dict[str, Any]] = None
        try:
            if w_rows:
                w_latest = float(w_rows[-1]["avg_val"])
                w_first = float(w_rows[0]["avg_val"])
                weight_widget = {
                    "value": round(w_latest, 1),
                    "day": w_rows[-1]["day"].isoformat(),
                    "delta_30d": round(w_latest - w_first, 1) if len(w_rows) > 1 else None,
                    "sparkline": [
                        {"day": r["day"].isoformat(), "value": round(float(r["avg_val"]), 1)}
                        for r in w_rows[-14:]
                    ],
                }
        except Exception:
            weight_widget = None

        effort_cost_widget: Optional[dict[str, Any]] = None
        try:
            effort_cost_widget = _compute_effort_cost_widget(ec_rows, ref_day)
        except Exception:
            effort_cost_widget = None

    recent_journal_widget: Optional[dict[str, Any]] = None
    try:
        from app.journal.store import load_entries, load_tags

        j_tags = load_tags()
        j_entries = load_entries()
        tag_map = {t["id"]: t for t in j_tags}
        private_ids = {t["id"] for t in j_tags if t.get("private")}
        label_key = "label_ru" if lang == "ru" else "label_en"
        for day_str in sorted(j_entries.keys(), reverse=True):
            entry = j_entries[day_str]
            if entry.get("share_with_ai") is False:
                continue
            labels = []
            for tid in entry.get("tags") or []:
                if tid in private_ids or tid not in tag_map:
                    continue
                labels.append(str(tag_map[tid].get(label_key) or tag_map[tid].get("label_en") or tid))
            note_txt = str(entry.get("note") or "").strip()
            if not labels and not note_txt:
                continue
            recent_journal_widget = {
                "day": day_str,
                "tags": labels[:6],
                "note_preview": (note_txt[:260] + "...") if len(note_txt) > 260 else note_txt,
            }
            break
    except Exception:
        recent_journal_widget = None

    training_plan_widget: Optional[dict[str, Any]] = None
    try:
        from app.plan.store import get_local_today, list_sessions_in_range

        today = get_local_today()
        w_start = today - timedelta(days=today.weekday())
        w_end = w_start + timedelta(days=6)
        planned_sessions = list_sessions_in_range(w_start, w_end)
        today_iso = today.isoformat()
        upcoming = [s for s in planned_sessions if str(s.get("day") or "") >= today_iso][:2]

        def _opt_float(val: Any) -> Optional[float]:
            if val is None:
                return None
            try:
                f = float(val)
                return f if math.isfinite(f) else None
            except (TypeError, ValueError):
                return None

        training_plan_widget = {
            "planned_count": len(planned_sessions),
            "upcoming": [
                {
                    "day": str(s.get("day") or ""),
                    "title": str(s.get("title") or ""),
                    "sport": str(s.get("sport") or ""),
                    "duration_min": s.get("duration_min"),
                    "distance_km": _opt_float(s.get("distance_km")),
                }
                for s in upcoming
            ],
        }
    except Exception:
        training_plan_widget = None

    vo2_pred_min = latest.get("marathon_pred_vo2_min") or (latest_vo2["marathon_pred_vo2_min"] if latest_vo2 else None)
    vo2_val = latest.get("vo2max") or (latest_vo2["vo2max"] if latest_vo2 else None)
    run_vdot_info = forecast_meta.get("run_vdot") or {}
    vdot_pred_min = latest.get("marathon_pred_vdot_min") or run_vdot_info.get("predicted_min")

    raw_reasons = latest.get("readiness_reasons") or []
    localized_reasons = [localize_readiness_reason(r, lang, gender=gender) for r in raw_reasons]
    localized_workouts = [
        {**w, "display_type": localize_workout_type(w["display_type"], lang)}
        for w in recent_workouts
    ]

    try:
        from app.plan.store import get_local_today

        local_today = get_local_today()
    except Exception:
        local_today = date.today()

    steps_by_day: dict[date, int] = {
        r["day"]: int(round(float(r["steps_dedup"])))
        for r in spark_rows
        if r["steps_dedup"] is not None
    }
    steps_yesterday = steps_by_day.get(ref_day - timedelta(days=1))
    if ref_day == local_today:
        avg_win_days = [ref_day - timedelta(days=offset) for offset in range(1, 8)]
    else:
        avg_win_days = [ref_day - timedelta(days=offset) for offset in range(0, 7)]
    avg_win_vals = [steps_by_day[d] for d in avg_win_days if d in steps_by_day]
    steps_7d_avg = int(round(sum(avg_win_vals) / len(avg_win_vals))) if avg_win_vals else None

    spark_rows_14 = [r for r in spark_rows if r["day"] >= start_14]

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
    active_goal = resolve_active_race_goal(cfg_yaml)
    cal_meta = forecast_meta.get("calibration") or {}
    cal_dist_km = float(cal_meta.get("target_distance_km") or 42.195)
    vo2_factor = float(cal_meta.get("vo2max_factor") or 1.0)
    run_vdot_val = latest.get("run_vdot") or run_vdot_info.get("vdot")

    if (
        active_goal
        and active_goal.get("mode") == "run_vdot"
        and active_goal.get("distance_km") is not None
        and abs(float(active_goal["distance_km"]) - cal_dist_km) > 0.05
    ):
        dist_m = float(active_goal["distance_km"]) * 1000.0
        if run_vdot_val is not None:
            vdot_pred_min = daniels_race_minutes(float(run_vdot_val), dist_m)
        if vo2_val is not None:
            vo2_pred_min = vdot_to_minutes(float(vo2_val), dist_m) * vo2_factor

    resolved_goal: Optional[str] = None
    if active_goal and active_goal.get("mode") == "run_vdot":
        resolved_goal = active_goal.get("target_time")

    # 4-week rolling volumes deduplicated by (minute, activity_type)
    dedup_vol: dict[tuple[str, str], tuple[float, float]] = {}
    for vr in vol_rows:
        st = vr.get("start_at")
        st_key = st.strftime("%Y-%m-%d %H:%M") if hasattr(st, "strftime") else str(st)[:16]
        act = str(vr.get("activity_type") or "")
        dur = float(vr.get("duration_min") or 0.0)
        dist = float(vr.get("distance_km") or 0.0)
        prev = dedup_vol.get((st_key, act))
        if prev is None:
            dedup_vol[(st_key, act)] = (dur, dist)
        else:
            dedup_vol[(st_key, act)] = (max(prev[0], dur), max(prev[1], dist))

    run_min = bike_min = swim_min = other_min = run_km_28 = 0.0
    for (_, act), (dur, dist) in dedup_vol.items():
        low = act.lower()
        if "running" in low:
            run_min += dur
            run_km_28 += dist
        elif "cycling" in low or "biking" in low:
            bike_min += dur
        elif "swimming" in low:
            swim_min += dur
        else:
            other_min += dur
    total_min_28 = run_min + bike_min + swim_min + other_min

    days_until_race: Optional[int] = None
    if active_goal and active_goal.get("race_date"):
        try:
            r_date = date.fromisoformat(str(active_goal["race_date"])[:10])
            days_until_race = (r_date - date.today()).days
        except ValueError:
            days_until_race = None

    if latest.get("acwr") is not None:
        acwr_cfg = cfg_yaml.get("acwr") or {}
        try:
            detraining_below = float(acwr_cfg.get("detraining_below", 0.5))
        except (TypeError, ValueError):
            detraining_below = 0.5
        acwr_risk_raw = acwr_risk_level(
            latest.get("acwr"),
            {
                "sweet_spot_low": th.go_acwr_lo,
                "sweet_spot_high": th.go_acwr_hi,
                "danger_threshold": th.nogo_acwr,
                "detraining_below": detraining_below,
            },
        )
    else:
        acwr_risk_raw = latest.get("acwr_risk")
    localized_acwr_risk = localize_acwr_risk(acwr_risk_raw, lang)

    event_readiness: dict[str, Any] = {
        "days_until_race": days_until_race,
        "weekly_hours_target": active_goal.get("weekly_hours_target") if active_goal else None,
        "avg_weekly_hours": round(total_min_28 / 240.0, 1),
        "avg_weekly_run_km": round(run_km_28 / 4.0, 1),
        "avg_weekly_run_hours": round(run_min / 240.0, 1),
        "avg_weekly_bike_hours": round(bike_min / 240.0, 1),
        "avg_weekly_swim_hours": round(swim_min / 240.0, 1),
        "avg_weekly_other_hours": round(other_min / 240.0, 1),
        "acwr": latest.get("acwr"),
        "acwr_risk": localized_acwr_risk,
    }

    recovery_history = [
        float(r["recovery_score"])
        for r in spark_rows
        if r.get("recovery_score") is not None
    ]
    cycle_meta = forecast_meta.get("cycle_baseline") or {}
    temp_baseline_mode = cycle_meta.get("temp_baseline_mode")
    effective_temp_caution = round(
        th.temp_caution_delta
        + (LUTEAL_TEMP_FALLBACK_OFFSET if temp_baseline_mode == "rolling_luteal_fallback" else 0.0),
        2,
    )
    live_status, live_reasons, readiness_signals = evaluate_readiness(
        recovery_score=latest.get("recovery_score"),
        acwr=latest.get("acwr"),
        asymmetry_7d_avg=latest.get("asymmetry_7d"),
        config=cfg_yaml,
        recovery_history=recovery_history or None,
        hrv_z_7d=latest.get("hrv_z_7d"),
        rr_spike=bool(latest.get("rr_spike")),
        rr_avg=latest.get("rr_avg"),
        rr_baseline=rr_baseline_30d,
        temp_spike=bool(latest.get("temp_spike")),
        rhr=latest.get("rhr"),
        rhr_baseline=latest.get("rhr_baseline_30d"),
        wrist_temp_delta=latest.get("wrist_temp_delta"),
        cycle_phase=cycle_meta.get("phase"),
        temp_baseline_mode=temp_baseline_mode,
        detail_localizer=lambda s: localize_readiness_reason(s, lang, gender=gender),
    )

    if latest.get("recovery_score") is not None:
        readiness_status = live_status
        localized_reasons = [localize_readiness_reason(r, lang, gender=gender) for r in live_reasons]
    else:
        readiness_status = latest.get("readiness_status") or "UNKNOWN"

    weights_cfg = cfg_yaml.get("recovery_weights") or {}
    readiness_payload: dict[str, Any] = {
        "status": readiness_status,
        "reasons": localized_reasons,
        "signals": readiness_signals,
        "recovery_score": latest.get("recovery_score"),
        "recovery_inputs": latest.get("recovery_inputs"),
        "components": forecast_meta.get("recovery_components") or {},
        "weights": forecast_meta.get("recovery_weights")
        or (
            {
                "hrv": float(weights_cfg.get("hrv", 0.45)),
                "sleep": float(weights_cfg.get("sleep", 0.25)),
                "rhr": float(weights_cfg.get("rhr", 0.30)),
                "stress": float(weights_cfg.get("stress", 0.0)),
            }
        ),
        "thresholds": {
            "caution_recovery_min": th.caution_rec_min,
            "go_recovery_min": th.go_rec_min,
            "rhr_caution_delta": round(th.rhr_caution_delta, 1),
            "hrv_z_caution": round(th.hrv_z_caution, 2),
            "temp_caution": effective_temp_caution,
            "temp_spike": round(th.temp_spike_delta, 2),
            "asymmetry_caution": asym_caution,
            "asymmetry_nogo": asym_nogo,
        },
    }
    if forecast_meta.get("cycle_baseline"):
        readiness_payload["cycle_baseline"] = forecast_meta["cycle_baseline"]

    return {
        "has_data": True,
        "gender": gender,
        "as_of": ref_day.isoformat(),
        "readiness": readiness_payload,
        "kpis": {
            "hrv": {
                "value": latest.get("hrv_overnight"),
                "baseline": latest.get("hrv_baseline_60d"),
                "baseline_days": hrv_baseline_days,
                "z_score": latest.get("hrv_z_7d"),
                "cv_7d": latest.get("hrv_cv_7d"),
                "sparkline": [
                    {"day": r["day"].isoformat(), "value": r["hrv_overnight"]}
                    for r in spark_rows_14 if r["hrv_overnight"] is not None
                ],
            },
            "rhr": {
                "value": latest.get("rhr"),
                "baseline": latest.get("rhr_baseline_30d"),
                "baseline_days": rhr_baseline_days,
                "caution_delta": round(th.rhr_caution_delta, 1),
                "sparkline": [
                    {"day": r["day"].isoformat(), "value": r["rhr"]}
                    for r in spark_rows_14 if r["rhr"] is not None
                ],
            },
            "sleep": {
                "total_min": latest.get("sleep_total_min"),
                "nap_min": latest.get("sleep_nap_min"),
                "deep_min": latest.get("sleep_deep_min"),
                "rem_min": latest.get("sleep_rem_min"),
                "core_min": latest.get("sleep_core_min"),
                "awake_min": latest.get("sleep_awake_min"),
                "score": latest.get("sleep_score"),
                "efficiency": latest.get("sleep_efficiency"),
                "regularity_min": latest.get("sleep_regularity_min"),
                "goal_min": slp_goal_min,
                "sparkline": [
                    {"day": r["day"].isoformat(), "value": r["sleep_score"]}
                    for r in spark_rows_14 if r["sleep_score"] is not None
                ],
            },
            "load": {
                "ctl": latest.get("ctl"),
                "atl": latest.get("atl"),
                "tsb": latest.get("tsb"),
                "acwr": latest.get("acwr"),
                "acwr_risk": localized_acwr_risk,
                "monotony": latest.get("monotony"),
                "strain": latest.get("strain"),
                "sparkline": [
                    {"day": r["day"].isoformat(), "value": r["acwr"]}
                    for r in spark_rows_14 if r["acwr"] is not None
                ],
            },
            "vitals": {
                "wrist_temp_c": latest.get("wrist_temp_c"),
                "wrist_temp_delta": latest.get("wrist_temp_delta"),
                "temp_spike": latest.get("temp_spike"),
                "temp_caution": effective_temp_caution,
                "rr_avg": latest.get("rr_avg"),
                "rr_baseline_30d": rr_baseline_30d,
                "rr_baseline_days": rr_baseline_days,
                "rr_spike": latest.get("rr_spike"),
                "asymmetry_7d": latest.get("asymmetry_7d"),
                "asymmetry_caution": asym_caution,
                "asymmetry_nogo": asym_nogo,
            },
            "activity": {
                "steps": latest.get("steps_dedup"),
                "steps_yesterday": steps_yesterday,
                "steps_7d_avg": steps_7d_avg,
                "steps_goal": steps_goal,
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
            "race_goal": active_goal,
            "event_readiness": event_readiness,
            "vo2max": vo2_val,
            "vo2max_day": latest_vo2["day"].isoformat() if latest_vo2 else None,
            "vo2max_pred_min": vo2_pred_min,
            "vo2max_pred_str": _fmt_hms(vo2_pred_min),
            "run_vdot": run_vdot_val,
            "run_vdot_pred_min": vdot_pred_min,
            "run_vdot_pred_str": _fmt_hms(vdot_pred_min) or run_vdot_info.get("predicted_str"),
            "run_vdot_runs": run_vdot_info.get("n_runs"),
            "run_vdot_calibrated": run_vdot_info.get("calibrated"),
            "reference_race": ref_race_payload,
        },
        "recent_workouts": localized_workouts,
        "ingest": latest_ingest,
        "widgets": {
            "sleep_rhythm": sleep_rhythm_widget,
            "vo2max": vo2max_widget,
            "blood_pressure": bp_widget,
            "body_weight": weight_widget,
            "recent_journal": recent_journal_widget,
            "training_plan": training_plan_widget,
            "effort_cost": effort_cost_widget,
        },
    }
