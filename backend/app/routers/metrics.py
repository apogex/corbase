"""Metric detail & time-series endpoints across 1D, 1W, 1M, 3M, 6M, 1Y, and ALL."""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any, Iterable, Literal, Optional

from fastapi import APIRouter, HTTPException, Query

from app.analytics.engine.helpers import load_config
from app.analytics.engine.marathon import resolve_active_race_goal
from app.analytics.engine.models import resolve_readiness_thresholds
from app.catalog.i18n_ru import localize_metric, localize_workout_type
from app.catalog.scales import (
    count_out_of_bounds,
    get_metric_secondary_y_scale,
    get_metric_y_scale,
)
from app.config import get_settings
from app.db import get_ro_pool
from app.storage import get_athlete_config_path

router = APIRouter(prefix="/api", tags=["metrics"])

_BP_SYS_CODE = "HKQuantityTypeIdentifierBloodPressureSystolic"
_BP_DIA_CODE = "HKQuantityTypeIdentifierBloodPressureDiastolic"
_STAND_HOUR_CODE = "HKCategoryTypeIdentifierAppleStandHour"
_SPECIAL_CATEGORY_CODES = frozenset(
    {
        "HKCategoryTypeIdentifierSleepAnalysis",
        "HKCategoryTypeIdentifierMindfulSession",
        _STAND_HOUR_CODE,
    }
)


def _is_generic_category_metric(code: str) -> bool:
    return code.startswith("HKCategoryTypeIdentifier") and code not in _SPECIAL_CATEGORY_CODES


def _normalize_category_metric_unit(m: dict[str, Any]) -> dict[str, Any]:
    code = str(m.get("code") or "")
    if (
        _is_generic_category_metric(code)
        and code != "HKCategoryTypeIdentifierMenstrualFlow"
        and not str(m.get("unit") or "").strip()
    ):
        return {**m, "unit": "events"}
    return m


def _is_stood_stand_hour(value_text: Any) -> bool:
    txt = str(value_text or "").strip().lower()
    if not txt or "idle" in txt:
        return False
    return "stood" in txt or txt in ("0", "0.0")


def _parse_duration_minutes(raw: Optional[str]) -> Optional[float]:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return None
    parts = s.split(":")
    try:
        nums = [float(p) for p in parts]
    except ValueError:
        return None
    if len(nums) == 3:
        h, m, sec = nums
        total = h * 60.0 + m + sec / 60.0
    elif len(nums) == 2:
        m, sec = nums
        total = m + sec / 60.0
    else:
        return None
    return total if total > 0 else None


def _resolve_steps_goal(athlete_cfg: dict[str, Any]) -> int:
    try:
        steps_goal = int((athlete_cfg.get("personal") or {}).get("daily_steps_goal", 10000) or 10000)
        if steps_goal < 1000 or steps_goal > 50000:
            return 10000
        return steps_goal
    except (TypeError, ValueError):
        return 10000


def _get_athlete_gender(cfg_yaml: Optional[dict[str, Any]] = None) -> str:
    if cfg_yaml is None:
        cfg_yaml = load_config(str(get_athlete_config_path()))
    personal_cfg = cfg_yaml.get("personal") or {}
    return "female" if str(personal_cfg.get("gender", "male")).strip().lower() == "female" else "male"


_DERIVED_ANALYTICS_COLS = (
    "day, recovery_score, trimp_daily, ctl, atl, tsb, acwr, acwr_risk, "
    "monotony, strain, sleep_score, sleep_efficiency, sleep_regularity_min, "
    "marathon_pred_vo2_min, marathon_pred_vdot_min, vo2max, "
    "wrist_temp_delta, wrist_temp_c, rr_avg, temp_spike, rr_spike"
)


def _with_y_scale(
    payload: dict[str, Any],
    metric_raw: dict[str, Any],
    range_name: str,
    values: Iterable[Optional[float]],
) -> dict[str, Any]:
    scale = get_metric_y_scale(metric_raw, range_name)
    sec_scale = get_metric_secondary_y_scale(metric_raw, range_name)
    payload["y_scale"] = scale.to_dict() if scale is not None else None
    payload["y_scale_secondary"] = sec_scale.to_dict() if sec_scale is not None else None
    payload["out_of_bounds_count"] = count_out_of_bounds(values, scale)
    return payload

RangeType = Literal["1D", "1W", "1M", "3M", "6M", "1Y", "ALL"]

RANGE_DAYS: dict[str, int] = {
    "1D": 1,
    "1W": 7,
    "1M": 30,
    "3M": 90,
    "6M": 180,
    "1Y": 365,
}


def _get_metric_row(conn: Any, short_key: str) -> dict[str, Any]:
    row = conn.execute(
        "SELECT * FROM metric_catalog WHERE short_key = ?",
        (short_key,),
    ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail=f"Metric '{short_key}' not found")
    return row


def _default_end_date(conn: Any, metric: dict[str, Any]) -> date:
    code = metric["code"]
    if code == "derived:blood_pressure":
        row = conn.execute(
            """
            SELECT MAX(bucket)::date AS d
            FROM samples_daily
            WHERE metric_code IN (?, ?) AND bucket <= NOW() + INTERVAL '1 day'
            """,
            (_BP_SYS_CODE, _BP_DIA_CODE),
        ).fetchone()
        if row and row["d"]:
            return row["d"]
    if code == "HKCategoryTypeIdentifierSleepAnalysis":
        row = conn.execute(
            "SELECT MAX(day) AS d FROM daily_analytics WHERE sleep_total_min IS NOT NULL"
        ).fetchone()
        if row and row["d"]:
            return row["d"]
        row_fallback = conn.execute("SELECT MAX(day) AS d FROM daily_analytics").fetchone()
        if row_fallback and row_fallback["d"]:
            return row_fallback["d"]
    if metric["is_derived"] or code == "HKQuantityTypeIdentifierStepCount":
        row = conn.execute("SELECT MAX(day) AS d FROM daily_analytics").fetchone()
        if row and row["d"]:
            return row["d"]
    if code == _STAND_HOUR_CODE:
        row_act = conn.execute(
            """
            SELECT MAX(day) AS d
            FROM activity_summaries
            WHERE stand_hours IS NOT NULL
              AND day <= CURRENT_DATE + 1
            """
        ).fetchone()
        row_hs = conn.execute(
            """
            SELECT MAX(((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))::date) AS d
            FROM health_samples
            WHERE metric_code = ?
              AND start_at <= NOW() + INTERVAL '1 day'
              AND (LOWER(COALESCE(value_text, '')) LIKE '%stood%' OR TRIM(COALESCE(value_text, '')) IN ('0', '0.0'))
            """,
            (code,),
        ).fetchone()
        candidates = [r["d"] for r in (row_act, row_hs) if r and r["d"]]
        if candidates:
            return max(candidates)
    if code == "HKQuantityTypeIdentifierAppleSleepingWristTemperature":
        row = conn.execute(
            "SELECT MAX(day) AS d FROM daily_analytics WHERE wrist_temp_c IS NOT NULL"
        ).fetchone()
        if row and row["d"]:
            return row["d"]
    row = conn.execute(
        """
        SELECT MAX(bucket)::date AS d
        FROM samples_daily
        WHERE metric_code = ? AND bucket <= NOW() + INTERVAL '1 day'
        """,
        (code,),
    ).fetchone()
    if row and row["d"]:
        return row["d"]
    row_cat = conn.execute(
        """
        SELECT MAX(((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))::date) AS d
        FROM health_samples
        WHERE metric_code = ? AND start_at <= NOW() + INTERVAL '1 day'
        """,
        (code,),
    ).fetchone()
    if row_cat and row_cat["d"]:
        return row_cat["d"]
    row2 = conn.execute("SELECT MAX(day) AS d FROM daily_analytics").fetchone()
    if row2 and row2["d"]:
        return row2["d"]
    return date.today()


def _default_start_date(conn: Any, metric: dict[str, Any], end_d: date) -> date:
    code = metric["code"]
    if code == _STAND_HOUR_CODE:
        row_act = conn.execute(
            """
            SELECT MIN(day) AS d
            FROM activity_summaries
            WHERE stand_hours IS NOT NULL
              AND day <= CURRENT_DATE + 1
            """
        ).fetchone()
        row_hs = conn.execute(
            """
            SELECT MIN(((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))::date) AS d
            FROM health_samples
            WHERE metric_code = ?
              AND start_at <= NOW() + INTERVAL '1 day'
              AND (LOWER(COALESCE(value_text, '')) LIKE '%stood%' OR TRIM(COALESCE(value_text, '')) IN ('0', '0.0'))
            """,
            (code,),
        ).fetchone()
        candidates = [r["d"] for r in (row_act, row_hs) if r and r["d"]]
        if candidates:
            return min(min(candidates), end_d)
    sql_by_code = {
        "derived:workouts_efficiency": "SELECT MIN(start_at)::date AS d FROM workouts WHERE start_at <= NOW() + INTERVAL '1 day'",
        "HKCategoryTypeIdentifierSleepAnalysis": "SELECT MIN(day) AS d FROM daily_analytics WHERE sleep_total_min IS NOT NULL",
        "HKQuantityTypeIdentifierStepCount": "SELECT MIN(day) AS d FROM daily_analytics WHERE steps_dedup IS NOT NULL",
        "HKQuantityTypeIdentifierAppleSleepingWristTemperature": (
            "SELECT MIN(day) AS d FROM daily_analytics WHERE wrist_temp_c IS NOT NULL"
        ),
        "derived:recovery_score": "SELECT MIN(day) AS d FROM daily_analytics WHERE recovery_score IS NOT NULL",
        "derived:sleep_score": "SELECT MIN(day) AS d FROM daily_analytics WHERE sleep_score IS NOT NULL",
        "derived:marathon_forecast": (
            "SELECT MIN(day) AS d FROM daily_analytics "
            "WHERE marathon_pred_vo2_min IS NOT NULL OR marathon_pred_vdot_min IS NOT NULL"
        ),
        "derived:monotony_strain": "SELECT MIN(day) AS d FROM daily_analytics WHERE monotony IS NOT NULL",
        "derived:vitals_overview": (
            "SELECT MIN(day) AS d FROM daily_analytics WHERE wrist_temp_delta IS NOT NULL OR rr_avg IS NOT NULL"
        ),
        "derived:blood_pressure": (
            f"SELECT MIN(bucket)::date AS d FROM samples_daily "
            f"WHERE metric_code IN ('{_BP_SYS_CODE}', '{_BP_DIA_CODE}') AND bucket <= NOW() + INTERVAL '1 day'"
        ),
    }
    row = None
    if code in sql_by_code:
        row = conn.execute(sql_by_code[code]).fetchone()
    elif metric["is_derived"]:
        row = conn.execute("SELECT MIN(day) AS d FROM daily_analytics").fetchone()
    else:
        row = conn.execute(
            """
            SELECT MIN(bucket)::date AS d
            FROM samples_daily
            WHERE metric_code = ? AND bucket <= NOW() + INTERVAL '1 day'
            """,
            (code,),
        ).fetchone()
        if not (row and row["d"]):
            row = conn.execute(
                """
                SELECT MIN(((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))::date) AS d
                FROM health_samples
                WHERE metric_code = ? AND start_at <= NOW() + INTERVAL '1 day'
                """,
                (code,),
            ).fetchone()
    if row and row["d"]:
        return min(row["d"], end_d)
    return end_d - timedelta(days=364)


def _stats_from_values(
    values: list[float],
    prev_values: list[float],
    *,
    is_cumulative: bool = False,
    baseline: Optional[float] = None,
) -> dict[str, Any]:
    if not values:
        return {
            "avg": None,
            "min": None,
            "max": None,
            "total": None,
            "latest": None,
            "baseline": baseline,
            "prev_period_avg": None,
            "delta_pct": None,
            "count": 0,
        }
    avg_v = sum(values) / len(values)
    prev_avg = (sum(prev_values) / len(prev_values)) if prev_values else None
    delta_pct = None
    if prev_avg is not None and abs(prev_avg) > 1e-9:
        delta_pct = round((avg_v - prev_avg) / abs(prev_avg) * 100.0, 1)

    return {
        "avg": round(avg_v, 2),
        "min": round(min(values), 2),
        "max": round(max(values), 2),
        "total": round(sum(values), 1) if is_cumulative else None,
        "latest": round(values[-1], 2),
        "baseline": round(baseline, 2) if baseline is not None else None,
        "prev_period_avg": round(prev_avg, 2) if prev_avg is not None else None,
        "delta_pct": delta_pct,
        "count": len(values),
    }


@router.get("/metrics/{short_key}")
def get_metric_detail(
    short_key: str,
    lang: Literal["en", "ru"] = Query(default="en"),
) -> dict[str, Any]:
    pool = get_ro_pool()
    with pool.connection() as conn:
        m = _get_metric_row(conn, short_key)
        end_d = _default_end_date(conn, m)
        latest_daily = conn.execute(
            "SELECT day FROM daily_analytics ORDER BY day DESC LIMIT 1"
        ).fetchone()
        latest_sample = None
        if not m["is_derived"] and m["code"] == _STAND_HOUR_CODE:
            act_latest = conn.execute(
                """
                SELECT day, stand_hours
                FROM activity_summaries
                WHERE stand_hours IS NOT NULL
                  AND day <= CURRENT_DATE + 1
                ORDER BY day DESC
                LIMIT 1
                """
            ).fetchone()
            hs_latest = conn.execute(
                """
                SELECT
                    ((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))::date AS day,
                    COUNT(DISTINCT date_trunc('hour', (start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT))))::bigint AS stood_hours
                FROM health_samples
                WHERE metric_code = ?
                  AND start_at <= NOW() + INTERVAL '1 day'
                  AND (LOWER(COALESCE(value_text, '')) LIKE '%stood%' OR TRIM(COALESCE(value_text, '')) IN ('0', '0.0'))
                GROUP BY 1
                ORDER BY 1 DESC
                LIMIT 1
                """,
                (_STAND_HOUR_CODE,),
            ).fetchone()
            act_day = act_latest["day"] if act_latest else None
            hs_day = hs_latest["day"] if hs_latest else None
            if act_day is not None and (hs_day is None or act_day >= hs_day):
                val = round(float(act_latest["stand_hours"]), 0)
                latest_sample = {
                    "day": act_day,
                    "avg_val": val,
                    "sum_val": val,
                    "sample_count": int(val),
                }
            elif hs_day is not None:
                val = min(24.0, float(hs_latest["stood_hours"]))
                latest_sample = {
                    "day": hs_day,
                    "avg_val": val,
                    "sum_val": val,
                    "sample_count": int(val),
                }
        elif not m["is_derived"] and m["code"] != "HKCategoryTypeIdentifierSleepAnalysis":
            if not _is_generic_category_metric(m["code"]):
                latest_sample = conn.execute(
                    """
                    SELECT bucket::date AS day, avg_val, sum_val, sample_count
                    FROM samples_daily
                    WHERE metric_code = ?
                    ORDER BY bucket DESC
                    LIMIT 1
                    """,
                    (m["code"],),
                ).fetchone()
            if latest_sample is None:
                cat_latest = conn.execute(
                    """
                    SELECT
                        ((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))::date AS day,
                        COUNT(*)::bigint AS sample_count
                    FROM health_samples
                    WHERE metric_code = ?
                      AND start_at <= NOW() + INTERVAL '1 day'
                    GROUP BY 1
                    ORDER BY 1 DESC
                    LIMIT 1
                    """,
                    (m["code"],),
                ).fetchone()
                if cat_latest is not None:
                    cnt = int(cat_latest["sample_count"])
                    latest_sample = {
                        "day": cat_latest["day"],
                        "avg_val": None,
                        "sum_val": cnt,
                        "sample_count": cnt,
                    }

    return {
        "metric": _normalize_category_metric_unit(
            localize_metric(m, lang, gender=_get_athlete_gender())
        ),
        "default_end_date": end_d.isoformat(),
        "latest_sample": latest_sample,
        "latest_day": latest_daily["day"].isoformat() if latest_daily else None,
    }


@router.get("/metrics/{short_key}/series")
def get_metric_series(
    short_key: str,
    range: RangeType = Query(default="1M"),
    end: Optional[date] = Query(default=None),
    lang: Literal["en", "ru"] = Query(default="en"),
) -> dict[str, Any]:
    cfg = get_settings()
    athlete_cfg = load_config(str(get_athlete_config_path()))
    th = resolve_readiness_thresholds(athlete_cfg)
    athlete_gender = _get_athlete_gender(athlete_cfg)
    pool = get_ro_pool()

    with pool.connection() as conn:
        m_raw = _get_metric_row(conn, short_key)
        m = _normalize_category_metric_unit(
            localize_metric(m_raw, lang, gender=athlete_gender)
        )
        max_end_d = _default_end_date(conn, m_raw)
        if range == "ALL":
            end_d = max_end_d
            start_d = _default_start_date(conn, m_raw, end_d)
            prev_end: Optional[date] = None
            prev_start: Optional[date] = None
        else:
            end_d = min(end, max_end_d) if end else max_end_d
            n_days = RANGE_DAYS[range]
            start_d = end_d - timedelta(days=n_days - 1)
            prev_end = start_d - timedelta(days=1)
            prev_start = prev_end - timedelta(days=n_days - 1)
        code = m_raw["code"]

        def _bounds(pts: list[dict[str, Any]]) -> tuple[str, str]:
            if range == "ALL" and pts:
                return str(pts[0]["t"])[:10], str(pts[-1]["t"])[:10]
            return start_d.isoformat(), end_d.isoformat()

        # ── 0. Unified Blood Pressure (Systolic + Diastolic) ──────────────────
        if code == "derived:blood_pressure":
            if range == "1D":
                bp_rows = conn.execute(
                    """
                    SELECT
                        (start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)) AS t_local,
                        metric_code,
                        value_num
                    FROM health_samples
                    WHERE metric_code IN (?, ?)
                      AND start_at >= (?::TIMESTAMP - INTERVAL '1 day')
                      AND start_at < (?::TIMESTAMP + INTERVAL '2 days')
                      AND ((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))::date = ?
                      AND value_num IS NOT NULL
                    ORDER BY t_local ASC
                    """,
                    (_BP_SYS_CODE, _BP_DIA_CODE, end_d, end_d, end_d),
                ).fetchall()
                by_ts: dict[str, dict[str, Any]] = {}
                for r in bp_rows:
                    ts = r["t_local"].isoformat()
                    entry = by_ts.setdefault(
                        ts,
                        {"t": ts, "sys": None, "dia": None},
                    )
                    v = round(float(r["value_num"]), 1)
                    if r["metric_code"] == _BP_SYS_CODE:
                        entry["sys"] = v
                    elif r["metric_code"] == _BP_DIA_CODE:
                        entry["dia"] = v
                bp_series: list[dict[str, Any]] = []
                for ts in sorted(by_ts.keys()):
                    e = by_ts[ts]
                    bp_series.append(
                        {
                            "t": ts,
                            "sys": e["sys"],
                            "sys_min": e["sys"],
                            "sys_max": e["sys"],
                            "dia": e["dia"],
                            "dia_min": e["dia"],
                            "dia_max": e["dia"],
                            "value": e["sys"],
                            "count": 1,
                        }
                    )
                prev_sys_vals: list[float] = []
            else:
                bp_rows = conn.execute(
                    """
                    SELECT
                        (bucket AT TIME ZONE ?)::date AS day,
                        metric_code,
                        avg_val,
                        min_val,
                        max_val,
                        sample_count
                    FROM samples_daily
                    WHERE metric_code IN (?, ?)
                      AND (bucket AT TIME ZONE ?)::date BETWEEN ? AND ?
                    ORDER BY day ASC
                    """,
                    (cfg.user_tz, _BP_SYS_CODE, _BP_DIA_CODE, cfg.user_tz, start_d, end_d),
                ).fetchall()
                by_day: dict[date, dict[str, Any]] = {}
                for r in bp_rows:
                    d_day = r["day"]
                    entry = by_day.setdefault(d_day, {})
                    if r["metric_code"] == _BP_SYS_CODE:
                        entry["sys"] = r
                    elif r["metric_code"] == _BP_DIA_CODE:
                        entry["dia"] = r
                bp_series = []
                for d_day in sorted(by_day.keys()):
                    e = by_day[d_day]
                    rs = e.get("sys")
                    rd = e.get("dia")
                    sys_avg = round(float(rs["avg_val"]), 1) if rs and rs["avg_val"] is not None else None
                    sys_min = round(float(rs["min_val"]), 1) if rs and rs["min_val"] is not None else None
                    sys_max = round(float(rs["max_val"]), 1) if rs and rs["max_val"] is not None else None
                    dia_avg = round(float(rd["avg_val"]), 1) if rd and rd["avg_val"] is not None else None
                    dia_min = round(float(rd["min_val"]), 1) if rd and rd["min_val"] is not None else None
                    dia_max = round(float(rd["max_val"]), 1) if rd and rd["max_val"] is not None else None
                    cnt = max(
                        int(rs["sample_count"]) if rs and rs["sample_count"] else 0,
                        int(rd["sample_count"]) if rd and rd["sample_count"] else 0,
                    )
                    bp_series.append(
                        {
                            "t": d_day.isoformat(),
                            "sys": sys_avg,
                            "sys_min": sys_min,
                            "sys_max": sys_max,
                            "dia": dia_avg,
                            "dia_min": dia_min,
                            "dia_max": dia_max,
                            "value": sys_avg,
                            "count": cnt,
                        }
                    )
                prev_bp_rows = (
                    conn.execute(
                        """
                        SELECT avg_val
                        FROM samples_daily
                        WHERE metric_code = ?
                          AND (bucket AT TIME ZONE ?)::date BETWEEN ? AND ?
                        """,
                        (_BP_SYS_CODE, cfg.user_tz, prev_start, prev_end),
                    ).fetchall()
                    if prev_start is not None and prev_end is not None
                    else []
                )
                prev_sys_vals = [float(r["avg_val"]) for r in prev_bp_rows if r["avg_val"] is not None]

            sys_vals = [float(p["sys"]) for p in bp_series if p["sys"] is not None]
            dia_vals = [float(p["dia"]) for p in bp_series if p["dia"] is not None]
            sys_mins = [float(p["sys_min"]) for p in bp_series if p["sys_min"] is not None]
            sys_maxs = [float(p["sys_max"]) for p in bp_series if p["sys_max"] is not None]
            dia_mins = [float(p["dia_min"]) for p in bp_series if p["dia_min"] is not None]
            dia_maxs = [float(p["dia_max"]) for p in bp_series if p["dia_max"] is not None]
            pp_vals = [
                float(p["sys"]) - float(p["dia"])
                for p in bp_series
                if p["sys"] is not None and p["dia"] is not None
            ]
            latest_pt = next(
                (p for p in reversed(bp_series) if p["sys"] is not None and p["dia"] is not None),
                bp_series[-1] if bp_series else None,
            )
            bp_summary = {
                "latest_sys": latest_pt["sys"] if latest_pt else None,
                "latest_dia": latest_pt["dia"] if latest_pt else None,
                "avg_sys": round(sum(sys_vals) / len(sys_vals), 1) if sys_vals else None,
                "min_sys": round(min(sys_mins), 1) if sys_mins else None,
                "max_sys": round(max(sys_maxs), 1) if sys_maxs else None,
                "avg_dia": round(sum(dia_vals) / len(dia_vals), 1) if dia_vals else None,
                "min_dia": round(min(dia_mins), 1) if dia_mins else None,
                "max_dia": round(max(dia_maxs), 1) if dia_maxs else None,
                "pulse_pressure_avg": round(sum(pp_vals) / len(pp_vals), 1) if pp_vals else None,
                "readings_count": sum(int(p.get("count") or 0) for p in bp_series),
            }
            resp_start, resp_end = _bounds(bp_series)
            return _with_y_scale(
                {
                    "metric": m,
                    "range": range,
                    "start_date": resp_start if range != "1D" else end_d.isoformat(),
                    "end_date": resp_end if range != "1D" else end_d.isoformat(),
                    "max_end_date": max_end_d.isoformat(),
                    "chart_type": "blood_pressure",
                    "series": bp_series,
                    "thresholds": {"sys_normal": 120, "dia_normal": 80},
                    "summary": bp_summary,
                    "stats": _stats_from_values(sys_vals, prev_sys_vals),
                },
                m_raw,
                range,
                [*sys_vals, *dia_vals, *sys_mins, *sys_maxs, *dia_mins, *dia_maxs],
            )

        # ── 1. Derived Training & Readiness Metrics ───────────────────────────
        if m["is_derived"]:
            series: list[dict[str, Any]] = []
            thresholds: dict[str, Any] = {}
            vals: list[float] = []
            prev_vals: list[float] = []
            is_cum = False
            baseline_val: Optional[float] = None

            if code == "derived:workouts_efficiency":
                w_rows = conn.execute(
                    """
                    SELECT w.id, w.display_type, w.start_at, w.duration_min, w.distance_km,
                           w.hr_avg, wa.trimp, wa.ef, wa.decoupling_pct, wa.hrr1_bpm,
                           wa.z1_min, wa.z2_min, wa.z3_min, wa.z4_min, wa.z5_min, wa.effort, wa.srpe
                    FROM workouts w
                    LEFT JOIN workout_analytics wa ON wa.workout_id = w.id
                    WHERE w.start_at::date BETWEEN ? AND ?
                    ORDER BY w.start_at ASC
                    """,
                    (start_d, end_d),
                ).fetchall()
                for w in w_rows:
                    if w["ef"] is not None:
                        vals.append(float(w["ef"]))
                    series.append(
                        {
                            "t": w["start_at"].isoformat(),
                            "id": w["id"],
                            "display_type": localize_workout_type(w["display_type"], lang),
                            "duration_min": w["duration_min"],
                            "distance_km": w["distance_km"],
                            "hr_avg": w["hr_avg"],
                            "trimp": w["trimp"],
                            "value": w["ef"],
                            "decoupling_pct": w["decoupling_pct"],
                            "hrr1_bpm": w["hrr1_bpm"],
                            "z1_min": w["z1_min"],
                            "z2_min": w["z2_min"],
                            "z3_min": w["z3_min"],
                            "z4_min": w["z4_min"],
                            "z5_min": w["z5_min"],
                            "effort": w["effort"],
                            "srpe": w["srpe"],
                        }
                    )
                resp_start, resp_end = _bounds(series)
                return _with_y_scale(
                    {
                        "metric": m,
                        "range": range,
                        "start_date": resp_start,
                        "end_date": resp_end,
                        "max_end_date": max_end_d.isoformat(),
                        "chart_type": m["chart_type"],
                        "series": series,
                        "thresholds": thresholds,
                        "stats": _stats_from_values(vals, prev_vals, is_cumulative=is_cum, baseline=baseline_val),
                    },
                    m_raw,
                    range,
                    list(vals),
                )

            rows = conn.execute(
                f"""
                SELECT {_DERIVED_ANALYTICS_COLS} FROM daily_analytics
                WHERE day BETWEEN ? AND ?
                ORDER BY day ASC
                """,
                (start_d, end_d),
            ).fetchall()
            prev_rows = (
                conn.execute(
                    f"""
                    SELECT {_DERIVED_ANALYTICS_COLS} FROM daily_analytics
                    WHERE day BETWEEN ? AND ?
                    ORDER BY day ASC
                    """,
                    (prev_start, prev_end),
                ).fetchall()
                if prev_start is not None and prev_end is not None
                else []
            )

            if code == "derived:recovery_score":
                baseline_val = 50.0
                thresholds = {"go_min": th.go_rec_min, "caution_min": th.caution_rec_min, "baseline": 50}
                for r in rows:
                    if r["recovery_score"] is not None:
                        v = round(float(r["recovery_score"]), 1)
                        vals.append(v)
                        series.append({"t": r["day"].isoformat(), "value": v, "baseline": 50.0})
                prev_vals = [float(r["recovery_score"]) for r in prev_rows if r["recovery_score"] is not None]

            elif code == "derived:trimp":
                is_cum = True
                for r in rows:
                    v = round(float(r["trimp_daily"] or 0.0), 1)
                    vals.append(v)
                    series.append({"t": r["day"].isoformat(), "value": v})
                prev_vals = [float(r["trimp_daily"] or 0.0) for r in prev_rows]

            elif code == "derived:fitness_fatigue":
                for r in rows:
                    if r["ctl"] is not None:
                        ctl = round(float(r["ctl"]), 1)
                        atl = round(float(r["atl"]), 1) if r["atl"] is not None else None
                        tsb = round(float(r["tsb"]), 1) if r["tsb"] is not None else None
                        vals.append(ctl)
                        series.append({"t": r["day"].isoformat(), "ctl": ctl, "atl": atl, "tsb": tsb})
                prev_vals = [float(r["ctl"]) for r in prev_rows if r["ctl"] is not None]

            elif code == "derived:acwr":
                thresholds = {
                    "sweet_low": round(th.go_acwr_lo, 2),
                    "sweet_high": round(th.go_acwr_hi, 2),
                    "danger": round(th.nogo_acwr, 2),
                }
                for r in rows:
                    if r["acwr"] is not None:
                        v = round(float(r["acwr"]), 3)
                        vals.append(v)
                        series.append({"t": r["day"].isoformat(), "value": v, "risk": r["acwr_risk"]})
                prev_vals = [float(r["acwr"]) for r in prev_rows if r["acwr"] is not None]

            elif code == "derived:monotony_strain":
                for r in rows:
                    if r["monotony"] is not None:
                        mon = round(float(r["monotony"]), 2)
                        strn = round(float(r["strain"] or 0.0), 1)
                        vals.append(mon)
                        series.append({"t": r["day"].isoformat(), "monotony": mon, "strain": strn})
                prev_vals = [float(r["monotony"]) for r in prev_rows if r["monotony"] is not None]

            elif code == "derived:sleep_score":
                thresholds = {"goal": 85}
                for r in rows:
                    if r["sleep_score"] is not None:
                        v = round(float(r["sleep_score"]), 1)
                        vals.append(v)
                        series.append(
                            {
                                "t": r["day"].isoformat(),
                                "value": v,
                                "efficiency": round(float(r["sleep_efficiency"]), 1)
                                if r["sleep_efficiency"] is not None
                                else None,
                                "regularity_min": r["sleep_regularity_min"],
                            }
                        )
                prev_vals = [float(r["sleep_score"]) for r in prev_rows if r["sleep_score"] is not None]

            elif code == "derived:marathon_forecast":
                active_goal = resolve_active_race_goal(athlete_cfg)
                goal_min: Optional[float] = None
                if active_goal:
                    is_marathon_goal = active_goal.get("kind") == "run_marathon" or (
                        active_goal.get("distance_km") is not None
                        and abs(float(active_goal["distance_km"]) - 42.195) <= 0.1
                    )
                    if is_marathon_goal:
                        goal_min = _parse_duration_minutes(active_goal.get("target_time"))
                thresholds = {"goal_min": round(goal_min, 2)} if goal_min is not None else {}
                for r in rows:
                    if r["marathon_pred_vo2_min"] is not None or r["marathon_pred_vdot_min"] is not None:
                        v_vo2 = round(float(r["marathon_pred_vo2_min"]), 1) if r["marathon_pred_vo2_min"] else None
                        v_vdot = round(float(r["marathon_pred_vdot_min"]), 1) if r["marathon_pred_vdot_min"] else None
                        primary = v_vdot or v_vo2
                        if primary is not None:
                            vals.append(primary)
                        series.append(
                            {
                                "t": r["day"].isoformat(),
                                "value": v_vo2,
                                "vdot_min": v_vdot,
                                "vo2max": r["vo2max"],
                            }
                        )
                prev_vals = [
                    float(r["marathon_pred_vo2_min"])
                    for r in prev_rows
                    if r["marathon_pred_vo2_min"] is not None
                ]

            elif code == "derived:vitals_overview":
                thresholds = {
                    "baseline": 0.0,
                    "normal_low": -0.3,
                    "normal_high": 0.3,
                    "temp_caution": round(th.temp_caution_delta, 2),
                    "temp_spike": round(th.temp_spike_delta, 2),
                }
                for r in rows:
                    if r["wrist_temp_delta"] is not None or r["rr_avg"] is not None:
                        if r["wrist_temp_delta"] is not None:
                            vals.append(float(r["wrist_temp_delta"]))
                        series.append(
                            {
                                "t": r["day"].isoformat(),
                                "value": r["wrist_temp_delta"],
                                "wrist_temp_c": r["wrist_temp_c"],
                                "rr_avg": r["rr_avg"],
                                "temp_spike": r["temp_spike"],
                                "rr_spike": r["rr_spike"],
                            }
                        )
                prev_vals = [float(r["wrist_temp_delta"]) for r in prev_rows if r["wrist_temp_delta"] is not None]

            resp_start, resp_end = _bounds(series)
            scale_vals: list[Optional[float]] = list(vals)
            if code == "derived:marathon_forecast":
                scale_vals = []
                for pt in series:
                    if pt.get("value") is not None:
                        scale_vals.append(float(pt["value"]))
                    if pt.get("vdot_min") is not None:
                        scale_vals.append(float(pt["vdot_min"]))
            return _with_y_scale(
                {
                    "metric": m,
                    "range": range,
                    "start_date": resp_start,
                    "end_date": resp_end,
                    "max_end_date": max_end_d.isoformat(),
                    "chart_type": m["chart_type"],
                    "series": series,
                    "thresholds": thresholds,
                    "stats": _stats_from_values(vals, prev_vals, is_cumulative=is_cum, baseline=baseline_val),
                },
                m_raw,
                range,
                scale_vals,
            )

        # ── 2. Sleep Analysis (Hypnogram on 1D, Stacked Nights on 1W..ALL) ────
        if code == "HKCategoryTypeIdentifierSleepAnalysis":
            try:
                sleep_goal_min = int(round(float((athlete_cfg.get("personal") or {}).get("total_sleep_goal_min", 480))))
            except Exception:
                sleep_goal_min = 480
            if range == "1D":
                from app.routers.sleep import filter_main_sleep_segments

                # Night waking up on end_d: window from end_d - 1 day 12:00 to end_d 14:00 local,
                # filtered strictly to Main Sleep nights labelled end_d (excludes previous-day naps).
                win_start = datetime.combine(end_d - timedelta(days=1), datetime.min.time()) + timedelta(hours=12)
                win_end = datetime.combine(end_d, datetime.min.time()) + timedelta(hours=14)
                segs = conn.execute(
                    """
                    SELECT
                        (start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)) AS start_local,
                        (end_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)) AS end_local,
                        stage,
                        source_name
                    FROM sleep_segments
                    WHERE start_at >= (?::TIMESTAMP - INTERVAL '1 day')
                      AND start_at < (?::TIMESTAMP + INTERVAL '1 day')
                      AND ((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT))) BETWEEN ? AND ?
                    ORDER BY start_local ASC
                    """,
                    (win_start, win_end, win_start, win_end),
                ).fetchall()
                segs = filter_main_sleep_segments(segs, end_d)
                daily_row = conn.execute(
                    "SELECT * FROM daily_analytics WHERE day = ?",
                    (end_d,),
                ).fetchone()
                series = [
                    {
                        "start": s["start_local"].isoformat(),
                        "end": s["end_local"].isoformat(),
                        "stage": s["stage"],
                        "duration_min": round((s["end_local"] - s["start_local"]).total_seconds() / 60.0, 1),
                        "source": s["source_name"],
                    }
                    for s in segs
                ]
                total_min = float(daily_row["sleep_total_min"]) if daily_row and daily_row["sleep_total_min"] else None
                return _with_y_scale(
                    {
                        "metric": m,
                        "range": range,
                        "start_date": end_d.isoformat(),
                        "end_date": end_d.isoformat(),
                        "max_end_date": max_end_d.isoformat(),
                        "chart_type": "sleep_hypnogram",
                        "series": series,
                        "summary": daily_row,
                        "thresholds": {"goal_min": sleep_goal_min},
                        "stats": {
                            "avg": round(total_min, 1) if total_min is not None else None,
                            "min": round(float(daily_row["sleep_deep_min"]), 1) if daily_row and daily_row["sleep_deep_min"] is not None else None,
                            "max": round(float(daily_row["sleep_rem_min"]), 1) if daily_row and daily_row["sleep_rem_min"] is not None else None,
                            "total": round(total_min, 1) if total_min is not None else None,
                            "latest": round(total_min, 1) if total_min is not None else None,
                            "baseline": sleep_goal_min,
                            "prev_period_avg": None,
                            "delta_pct": None,
                            "count": len(series),
                        },
                    },
                    m_raw,
                    range,
                    [],
                )

            rows = conn.execute(
                """
                SELECT day, sleep_total_min, sleep_deep_min, sleep_core_min, sleep_rem_min,
                       sleep_awake_min, sleep_score, sleep_efficiency
                FROM daily_analytics
                WHERE day BETWEEN ? AND ?
                  AND sleep_total_min IS NOT NULL
                ORDER BY day ASC
                """,
                (start_d, end_d),
            ).fetchall()
            prev_rows = (
                conn.execute(
                    """
                    SELECT sleep_total_min FROM daily_analytics
                    WHERE day BETWEEN ? AND ? AND sleep_total_min IS NOT NULL
                    """,
                    (prev_start, prev_end),
                ).fetchall()
                if prev_start is not None and prev_end is not None
                else []
            )
            series = [
                {
                    "t": r["day"].isoformat(),
                    "deep": round(float(r["sleep_deep_min"] or 0), 1),
                    "core": round(float(r["sleep_core_min"] or 0), 1),
                    "rem": round(float(r["sleep_rem_min"] or 0), 1),
                    "awake": round(float(r["sleep_awake_min"] or 0), 1),
                    "value": round(float(r["sleep_total_min"] or 0), 1),
                    "sleep_score": r["sleep_score"],
                }
                for r in rows
            ]
            vals = [float(r["sleep_total_min"]) for r in rows]
            sleep_scale_vals = [
                max(float(s["value"]), float(s["deep"] + s["core"] + s["rem"] + s["awake"]))
                for s in series
            ]
            prev_vals = [float(r["sleep_total_min"]) for r in prev_rows]
            resp_start, resp_end = _bounds(series)
            return _with_y_scale(
                {
                    "metric": m,
                    "range": range,
                    "start_date": resp_start,
                    "end_date": resp_end,
                    "max_end_date": max_end_d.isoformat(),
                    "chart_type": "sleep_stages",
                    "series": series,
                    "thresholds": {"goal_min": sleep_goal_min},
                    "stats": _stats_from_values(vals, prev_vals, baseline=float(sleep_goal_min)),
                },
                m_raw,
                range,
                sleep_scale_vals,
            )

        # ── 3. Deduplicated Steps ─────────────────────────────────────────────
        if code == "HKQuantityTypeIdentifierStepCount":
            steps_goal = _resolve_steps_goal(athlete_cfg)
            if range == "1D":
                # 10-second bucket deduplication aggregated by hour for crisp 1D bars
                rows = conn.execute(
                    """
                    WITH buckets AS (
                        SELECT
                            time_bucket(INTERVAL '10 seconds', (start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT))) AS b10,
                            MAX(value_num) AS v
                        FROM health_samples
                        WHERE metric_code = ?
                          AND start_at >= (?::TIMESTAMP - INTERVAL '1 day')
                          AND start_at < (?::TIMESTAMP + INTERVAL '2 days')
                          AND ((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))::date = ?
                          AND value_num IS NOT NULL
                        GROUP BY 1
                    )
                    SELECT date_trunc('hour', b10) AS hr, ROUND(SUM(v))::INTEGER AS steps
                    FROM buckets
                    GROUP BY 1
                    ORDER BY 1 ASC
                    """,
                    (code, end_d, end_d, end_d),
                ).fetchall()
                series = [{"t": r["hr"].isoformat(), "value": int(r["steps"])} for r in rows]
                vals = [float(r["steps"]) for r in rows]
                return _with_y_scale(
                    {
                        "metric": m,
                        "range": range,
                        "start_date": end_d.isoformat(),
                        "end_date": end_d.isoformat(),
                        "max_end_date": max_end_d.isoformat(),
                        "chart_type": "bar_goal",
                        "series": series,
                        "thresholds": {"goal": steps_goal},
                        "stats": _stats_from_values(vals, [], is_cumulative=True, baseline=float(steps_goal)),
                    },
                    m_raw,
                    range,
                    vals,
                )

            rows = conn.execute(
                """
                SELECT day, steps_dedup FROM daily_analytics
                WHERE day BETWEEN ? AND ? AND steps_dedup IS NOT NULL
                ORDER BY day ASC
                """,
                (start_d, end_d),
            ).fetchall()
            prev_rows = (
                conn.execute(
                    """
                    SELECT steps_dedup FROM daily_analytics
                    WHERE day BETWEEN ? AND ? AND steps_dedup IS NOT NULL
                    """,
                    (prev_start, prev_end),
                ).fetchall()
                if prev_start is not None and prev_end is not None
                else []
            )
            series = [{"t": r["day"].isoformat(), "value": int(r["steps_dedup"])} for r in rows]
            vals = [float(r["steps_dedup"]) for r in rows]
            prev_vals = [float(r["steps_dedup"]) for r in prev_rows]
            resp_start, resp_end = _bounds(series)
            return _with_y_scale(
                {
                    "metric": m,
                    "range": range,
                    "start_date": resp_start,
                    "end_date": resp_end,
                    "max_end_date": max_end_d.isoformat(),
                    "chart_type": "bar_goal",
                    "series": series,
                    "thresholds": {"goal": steps_goal},
                    "stats": _stats_from_values(vals, prev_vals, is_cumulative=True, baseline=float(steps_goal)),
                },
                m_raw,
                range,
                vals,
            )

        # ── 3b. Sleeping Wrist Temperature (morning wake-up aligned) ──────────
        if code == "HKQuantityTypeIdentifierAppleSleepingWristTemperature" and range != "1D":
            rows = conn.execute(
                """
                SELECT day, wrist_temp_c, wrist_temp_delta
                FROM daily_analytics
                WHERE day BETWEEN ? AND ?
                  AND wrist_temp_c IS NOT NULL
                ORDER BY day ASC
                """,
                (start_d, end_d),
            ).fetchall()
            prev_rows = (
                conn.execute(
                    """
                    SELECT wrist_temp_c FROM daily_analytics
                    WHERE day BETWEEN ? AND ? AND wrist_temp_c IS NOT NULL
                    """,
                    (prev_start, prev_end),
                ).fetchall()
                if prev_start is not None and prev_end is not None
                else []
            )
            series = []
            vals = []
            latest_baseline: Optional[float] = None
            for r in rows:
                v = round(float(r["wrist_temp_c"]), 2)
                vals.append(v)
                pt: dict[str, Any] = {"t": r["day"].isoformat(), "value": v}
                if r["wrist_temp_delta"] is not None:
                    b = round(float(r["wrist_temp_c"]) - float(r["wrist_temp_delta"]), 2)
                    pt["baseline"] = b
                    latest_baseline = b
                series.append(pt)
            prev_vals = [float(r["wrist_temp_c"]) for r in prev_rows]
            resp_start, resp_end = _bounds(series)
            return _with_y_scale(
                {
                    "metric": m,
                    "range": range,
                    "start_date": resp_start,
                    "end_date": resp_end,
                    "max_end_date": max_end_d.isoformat(),
                    "chart_type": m["chart_type"],
                    "series": series,
                    "thresholds": {"spike_delta": round(th.temp_spike_delta, 2)},
                    "stats": _stats_from_values(vals, prev_vals, is_cumulative=False, baseline=latest_baseline),
                },
                m_raw,
                range,
                vals,
            )

        # ── 4. All Other HealthKit Metrics ────────────────────────────────────
        is_sum = m["aggregation"] in ("sum", "dedup_sum")
        is_range = m["chart_type"] == "range_bar"
        thresholds = {}
        baseline_map: dict[date, float] = {}
        latest_baseline: Optional[float] = None

        # Attach rolling baselines for key physiology metrics
        if code == "HKQuantityTypeIdentifierHeartRateVariabilitySDNN":
            b_rows = conn.execute(
                """
                SELECT day, hrv_overnight, hrv_baseline_60d FROM daily_analytics
                WHERE day BETWEEN ? AND ? ORDER BY day ASC
                """,
                (start_d, end_d),
            ).fetchall()
            for r in b_rows:
                if r["hrv_baseline_60d"] is not None:
                    baseline_map[r["day"]] = float(r["hrv_baseline_60d"])
                    latest_baseline = float(r["hrv_baseline_60d"])
        elif code == "HKQuantityTypeIdentifierRestingHeartRate":
            b_rows = conn.execute(
                """
                SELECT day, rhr_baseline_30d FROM daily_analytics
                WHERE day BETWEEN ? AND ? ORDER BY day ASC
                """,
                (start_d, end_d),
            ).fetchall()
            for r in b_rows:
                if r["rhr_baseline_30d"] is not None:
                    baseline_map[r["day"]] = float(r["rhr_baseline_30d"])
                    latest_baseline = float(r["rhr_baseline_30d"])
        elif code == "HKQuantityTypeIdentifierAppleSleepingWristTemperature":
            thresholds = {"spike_delta": round(th.temp_spike_delta, 2)}
            b_rows = conn.execute(
                """
                SELECT day, wrist_temp_c, wrist_temp_delta FROM daily_analytics
                WHERE day BETWEEN ? AND ? ORDER BY day ASC
                """,
                (start_d, end_d),
            ).fetchall()
            for r in b_rows:
                if r["wrist_temp_c"] is not None and r["wrist_temp_delta"] is not None:
                    b = float(r["wrist_temp_c"]) - float(r["wrist_temp_delta"])
                    baseline_map[r["day"]] = round(b, 2)
                    latest_baseline = round(b, 2)
        elif code == "HKQuantityTypeIdentifierWalkingAsymmetryPercentage":
            thresholds = {"caution": round(th.max_asym, 2), "danger": round(th.hard_asym, 2)}

        if range == "1D":
            if _is_generic_category_metric(code):
                series = []
                vals = []
            elif is_range or is_sum:
                # Hourly buckets in local timezone
                rows = conn.execute(
                    """
                    SELECT
                        date_trunc('hour', (start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT))) AS t_local,
                        AVG(value_num) AS avg_val,
                        MIN(value_num) AS min_val,
                        MAX(value_num) AS max_val,
                        SUM(value_num) AS sum_val
                    FROM health_samples
                    WHERE metric_code = ?
                      AND start_at >= (?::TIMESTAMP - INTERVAL '1 day')
                      AND start_at < (?::TIMESTAMP + INTERVAL '2 days')
                      AND ((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))::date = ?
                      AND value_num IS NOT NULL
                    GROUP BY 1
                    ORDER BY 1 ASC
                    """,
                    (code, end_d, end_d, end_d),
                ).fetchall()
                series = []
                vals = []
                for r in rows:
                    v = float(r["sum_val"] if is_sum else r["avg_val"])
                    vals.append(v)
                    pt: dict[str, Any] = {"t": r["t_local"].isoformat(), "value": round(v, 2)}
                    if is_range:
                        pt["min"] = round(float(r["min_val"]), 1)
                        pt["max"] = round(float(r["max_val"]), 1)
                    series.append(pt)
            else:
                # Exact timestamped readings for 1D (HRV, Weight, SpO2, etc.)
                rows = conn.execute(
                    """
                    SELECT
                        (start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)) AS t_local,
                        value_num
                    FROM health_samples
                    WHERE metric_code = ?
                      AND start_at >= (?::TIMESTAMP - INTERVAL '1 day')
                      AND start_at < (?::TIMESTAMP + INTERVAL '2 days')
                      AND ((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))::date = ?
                      AND value_num IS NOT NULL
                    ORDER BY t_local ASC
                    """,
                    (code, end_d, end_d, end_d),
                ).fetchall()
                series = []
                vals = []
                for r in rows:
                    v = round(float(r["value_num"]), 2)
                    vals.append(v)
                    pt = {"t": r["t_local"].isoformat(), "value": v}
                    if end_d in baseline_map:
                        pt["baseline"] = baseline_map[end_d]
                    series.append(pt)

            is_cat_fallback = not series and (
                m["aggregation"] == "count" or code.startswith("HKCategoryTypeIdentifier")
            )
            if is_cat_fallback:
                cat_rows = conn.execute(
                    """
                    SELECT
                        date_trunc('hour', (start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT))) AS t_local,
                        value_text
                    FROM health_samples
                    WHERE metric_code = ?
                      AND start_at >= (?::TIMESTAMP - INTERVAL '1 day')
                      AND start_at < (?::TIMESTAMP + INTERVAL '2 days')
                      AND ((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))::date = ?
                    ORDER BY 1 ASC
                    """,
                    (code, end_d, end_d, end_d),
                ).fetchall()
                buckets: dict[str, float] = {}
                is_menstrual = code == "HKCategoryTypeIdentifierMenstrualFlow"
                is_stand_hour = code == _STAND_HOUR_CODE
                for r in cat_rows:
                    t_key = r["t_local"].isoformat()
                    txt = str(r["value_text"] or "").strip().lower()
                    if is_stand_hour:
                        if not _is_stood_stand_hour(txt):
                            continue
                        buckets[t_key] = 1.0
                    elif is_menstrual:
                        if not txt or "none" in txt or txt in ("0", "0.0", "false", "no", "no_flow"):
                            continue
                        score = 3.0 if "heavy" in txt else (2.0 if "medium" in txt else 1.0)
                        buckets[t_key] = max(buckets.get(t_key, 0.0), score)
                    else:
                        buckets[t_key] = buckets.get(t_key, 0.0) + 1.0
                for t_key in sorted(buckets.keys()):
                    v = buckets[t_key]
                    vals.append(v)
                    series.append({"t": t_key, "value": v})
                out_thresholds = dict(thresholds)
                out_chart_type = (
                    "bar" if (is_stand_hour or _is_generic_category_metric(code)) else m["chart_type"]
                )
                if is_stand_hour:
                    goal_row = conn.execute(
                        """
                        SELECT stand_goal
                        FROM activity_summaries
                        WHERE stand_goal IS NOT NULL
                        ORDER BY day DESC
                        LIMIT 1
                        """
                    ).fetchone()
                    out_thresholds["goal"] = float(goal_row["stand_goal"]) if goal_row and goal_row["stand_goal"] is not None else 12.0
                return _with_y_scale(
                    {
                        "metric": m,
                        "range": range,
                        "start_date": end_d.isoformat(),
                        "end_date": end_d.isoformat(),
                        "max_end_date": max_end_d.isoformat(),
                        "chart_type": out_chart_type,
                        "series": series,
                        "thresholds": out_thresholds,
                        "stats": _stats_from_values(vals, [], is_cumulative=not is_menstrual, baseline=latest_baseline),
                    },
                    m_raw,
                    range,
                    vals,
                )

            scale_vals_1d: list[Optional[float]] = list(vals)
            if is_range:
                for pt in series:
                    scale_vals_1d.append(pt.get("min"))
                    scale_vals_1d.append(pt.get("max"))
            return _with_y_scale(
                {
                    "metric": m,
                    "range": range,
                    "start_date": end_d.isoformat(),
                    "end_date": end_d.isoformat(),
                    "max_end_date": max_end_d.isoformat(),
                    "chart_type": m["chart_type"],
                    "series": series,
                    "thresholds": thresholds,
                    "stats": _stats_from_values(vals, [], is_cumulative=is_sum, baseline=latest_baseline),
                },
                m_raw,
                range,
                scale_vals_1d,
            )

        # Multi-day (1W .. ALL) from samples_daily precomputed aggregate
        if _is_generic_category_metric(code):
            rows = []
            prev_rows = []
        else:
            rows = conn.execute(
                """
                SELECT (bucket AT TIME ZONE ?)::date AS day, avg_val, min_val, max_val, sum_val
                FROM samples_daily
                WHERE metric_code = ?
                  AND (bucket AT TIME ZONE ?)::date BETWEEN ? AND ?
                ORDER BY day ASC
                """,
                (cfg.user_tz, code, cfg.user_tz, start_d, end_d),
            ).fetchall()
            prev_rows = (
                conn.execute(
                    """
                    SELECT avg_val, sum_val
                    FROM samples_daily
                    WHERE metric_code = ?
                      AND (bucket AT TIME ZONE ?)::date BETWEEN ? AND ?
                    """,
                    (code, cfg.user_tz, prev_start, prev_end),
                ).fetchall()
                if prev_start is not None and prev_end is not None
                else []
            )

        # Fallback for categorical metrics (value_num IS NULL, not present in samples_daily)
        if not rows and (m["aggregation"] == "count" or code.startswith("HKCategoryTypeIdentifier")):
            is_menstrual = code == "HKCategoryTypeIdentifierMenstrualFlow"
            is_stand_hour = code == _STAND_HOUR_CODE

            def _agg_cat(d_lo: date, d_hi: date) -> dict[date, float]:
                if is_stand_hour:
                    raw_stand = conn.execute(
                        """
                        SELECT
                            ((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT))) AS t_local,
                            value_text
                        FROM health_samples
                        WHERE metric_code = ?
                          AND start_at >= (?::TIMESTAMP - INTERVAL '1 day')
                          AND start_at < (?::TIMESTAMP + INTERVAL '2 days')
                          AND ((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))::date BETWEEN ? AND ?
                        ORDER BY 1 ASC
                        """,
                        (code, d_lo, d_hi, d_lo, d_hi),
                    ).fetchall()
                    hours_by_day: dict[date, set[int]] = {}
                    for sr in raw_stand:
                        if not _is_stood_stand_hour(sr["value_text"]):
                            continue
                        t_loc = sr["t_local"]
                        hours_by_day.setdefault(t_loc.date(), set()).add(t_loc.hour)
                    day_map: dict[date, float] = {
                        d_key: min(24.0, float(len(hrs)))
                        for d_key, hrs in hours_by_day.items()
                    }
                    act_rows = conn.execute(
                        """
                        SELECT day, stand_hours
                        FROM activity_summaries
                        WHERE stand_hours IS NOT NULL
                          AND day BETWEEN ? AND ?
                        ORDER BY day ASC
                        """,
                        (d_lo, d_hi),
                    ).fetchall()
                    for ar in act_rows:
                        day_map[ar["day"]] = round(float(ar["stand_hours"]), 2)
                    return day_map

                raw_cat = conn.execute(
                    """
                    SELECT
                        ((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))::date AS day,
                        value_text
                    FROM health_samples
                    WHERE metric_code = ?
                      AND start_at >= (?::TIMESTAMP - INTERVAL '1 day')
                      AND start_at < (?::TIMESTAMP + INTERVAL '2 days')
                      AND ((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))::date BETWEEN ? AND ?
                    ORDER BY 1 ASC
                    """,
                    (code, d_lo, d_hi, d_lo, d_hi),
                ).fetchall()
                day_map = {}
                for cr in raw_cat:
                    d_key = cr["day"]
                    txt = str(cr["value_text"] or "").strip().lower()
                    if is_menstrual:
                        if not txt or "none" in txt or txt in ("0", "0.0", "false", "no", "no_flow"):
                            continue
                        score = 3.0 if "heavy" in txt else (2.0 if "medium" in txt else 1.0)
                        day_map[d_key] = max(day_map.get(d_key, 0.0), score)
                    else:
                        day_map[d_key] = day_map.get(d_key, 0.0) + 1.0
                return day_map

            cur_map = _agg_cat(start_d, end_d)
            prev_map = (
                _agg_cat(prev_start, prev_end)
                if prev_start is not None and prev_end is not None
                else {}
            )
            series = [{"t": d_key.isoformat(), "value": cur_map[d_key]} for d_key in sorted(cur_map.keys())]
            vals = [cur_map[d_key] for d_key in sorted(cur_map.keys())]
            prev_vals = list(prev_map.values())
            resp_start, resp_end = _bounds(series)
            out_thresholds = dict(thresholds)
            if is_stand_hour:
                goal_row = conn.execute(
                    """
                    SELECT stand_goal
                    FROM activity_summaries
                    WHERE stand_goal IS NOT NULL
                    ORDER BY day DESC
                    LIMIT 1
                    """
                ).fetchone()
                out_thresholds["goal"] = float(goal_row["stand_goal"]) if goal_row and goal_row["stand_goal"] is not None else 12.0
            return _with_y_scale(
                {
                    "metric": m,
                    "range": range,
                    "start_date": resp_start,
                    "end_date": resp_end,
                    "max_end_date": max_end_d.isoformat(),
                    "chart_type": "bar" if _is_generic_category_metric(code) else m["chart_type"],
                    "series": series,
                    "thresholds": out_thresholds,
                    "stats": _stats_from_values(vals, prev_vals, is_cumulative=not is_menstrual, baseline=latest_baseline),
                },
                m_raw,
                range,
                vals,
            )

        series = []
        vals = []
        for r in rows:
            d_day = r["day"]
            v = round(float(r["sum_val"] if is_sum else r["avg_val"]), 2)
            vals.append(v)
            pt = {"t": d_day.isoformat(), "value": v}
            if is_range:
                pt["min"] = round(float(r["min_val"]), 1)
                pt["max"] = round(float(r["max_val"]), 1)
            if d_day in baseline_map:
                pt["baseline"] = round(baseline_map[d_day], 2)
            series.append(pt)

        prev_vals = [
            float(r["sum_val"] if is_sum else r["avg_val"])
            for r in prev_rows
            if (r["sum_val"] if is_sum else r["avg_val"]) is not None
        ]

        resp_start, resp_end = _bounds(series)
        scale_vals_multi: list[Optional[float]] = list(vals)
        if is_range:
            for pt in series:
                scale_vals_multi.append(pt.get("min"))
                scale_vals_multi.append(pt.get("max"))
        return _with_y_scale(
            {
                "metric": m,
                "range": range,
                "start_date": resp_start,
                "end_date": resp_end,
                "max_end_date": max_end_d.isoformat(),
                "chart_type": m["chart_type"],
                "series": series,
                "thresholds": thresholds,
                "stats": _stats_from_values(vals, prev_vals, is_cumulative=is_sum, baseline=latest_baseline),
            },
            m_raw,
            range,
            scale_vals_multi,
        )
