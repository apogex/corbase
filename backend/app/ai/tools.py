"""Read-only analytical tools backed by the local DuckDB database."""

from __future__ import annotations

import json
import re
from datetime import date, timedelta
from typing import Any, Optional

from app.db import get_ro_pool
from app.journal.store import format_ai_journal_block, get_ai_safe_entries
from app.plan.matcher import match_day_sessions
from app.plan.store import format_ai_plan_block, get_local_today, list_sessions_in_range
from app.routers.metrics import get_metric_series
from app.routers.summary import get_summary


def _json_safe(obj: Any) -> Any:
    return json.loads(json.dumps(obj, default=str))


def _strip_nulls(row: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in row.items() if v is not None}


def _compact_series_point(pt: dict[str, Any]) -> dict[str, Any]:
    keep = (
        "t",
        "value",
        "baseline",
        "sys",
        "dia",
        "deep",
        "core",
        "rem",
        "awake",
        "trimp",
        "ctl",
        "atl",
        "tsb",
        "acwr",
    )
    out = {k: pt[k] for k in keep if k in pt and pt[k] is not None}
    return out or _strip_nulls(pt)


def _fmt_num(val: Any, decimals: int = 1) -> str:
    if val is None:
        return "-"
    try:
        f = float(val)
    except (TypeError, ValueError):
        return str(val)
    if decimals == 0:
        return f"{round(f):.0f}"
    return f"{f:.{decimals}f}".rstrip("0").rstrip(".")


def build_compact_snapshot(context: Optional[dict[str, Any]] = None) -> str:
    """Build a dense plain-text telemetry snapshot (~350-500 tokens) to avoid redundant tool loops."""
    today = get_local_today()
    weekday_short = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")[today.weekday()]
    lines: list[str] = [f"Today={today.isoformat()} ({weekday_short})"]
    as_of_str: Optional[str] = None

    try:
        summary = get_summary(lang="en", as_of=None)
    except Exception:
        summary = {}

    if summary.get("has_data"):
        as_of_str = str(summary.get("as_of") or "")
        rd = summary.get("readiness") or {}
        comps = rd.get("components") or {}
        reasons = "; ".join(str(r) for r in (rd.get("reasons") or [])[:5])
        lines.append(
            f"as_of={as_of_str} | Readiness={rd.get('status', '-')} | "
            f"Recovery={_fmt_num(rd.get('recovery_score'))}% "
            f"(HRV {_fmt_num(comps.get('hrv_comp'), 0)}%, RHR {_fmt_num(comps.get('rhr_comp'), 0)}%, "
            f"Sleep {_fmt_num(comps.get('sleep_comp'), 0)}%, TSB {_fmt_num(comps.get('tsb_comp'), 0)}%)"
        )
        if reasons:
            lines.append(f"Signals: {reasons}")

        kpis = summary.get("kpis") or {}
        hrv = kpis.get("hrv") or {}
        rhr = kpis.get("rhr") or {}
        slp = kpis.get("sleep") or {}
        vit = kpis.get("vitals") or {}
        act = kpis.get("activity") or {}
        load = kpis.get("load") or {}

        lines.append(
            f"HRV={_fmt_num(hrv.get('value'))}ms (60d={_fmt_num(hrv.get('baseline'))}, z={_fmt_num(hrv.get('z_score'), 2)}, CV={_fmt_num(hrv.get('cv_7d'))}%) | "
            f"RHR={_fmt_num(rhr.get('value'), 0)}bpm (30d={_fmt_num(rhr.get('baseline'))}) | "
            f"Sleep={_fmt_num(slp.get('total_min'), 0)}m (deep={_fmt_num(slp.get('deep_min'), 0)}m, rem={_fmt_num(slp.get('rem_min'), 0)}m, score={_fmt_num(slp.get('score'), 0)}%, eff={_fmt_num(slp.get('efficiency'), 0)}%)"
        )
        lines.append(
            f"Vitals: WristTempDelta={_fmt_num(vit.get('wrist_temp_delta'), 2)}C (spike={bool(vit.get('temp_spike'))}), "
            f"RR={_fmt_num(vit.get('rr_avg'))} (spike={bool(vit.get('rr_spike'))}), Asym7d={_fmt_num(vit.get('asymmetry_7d'), 2)}% | "
            f"Steps={_fmt_num(act.get('steps'), 0)}, Active={_fmt_num(act.get('active_energy'), 0)}kcal"
        )

        fc = summary.get("forecast") or {}
        mar = summary.get("marathon") or {}
        lines.append(
            f"Load: CTL={_fmt_num(load.get('ctl'))}, ATL={_fmt_num(load.get('atl'))}, TSB={_fmt_num(load.get('tsb'))}, "
            f"ACWR={_fmt_num(load.get('acwr'), 2)} ({load.get('acwr_risk', '-')}) | "
            f"WeekTRIMP({fc.get('week_start', '-')}..{fc.get('week_end', '-')}): done={_fmt_num(fc.get('completed_trimp'), 0)}, "
            f"rec={_fmt_num(fc.get('recommended_budget'), 0)}, safe={_fmt_num(fc.get('safe_budget_min'), 0)}-{_fmt_num(fc.get('safe_budget_max'), 0)}, "
            f"left={_fmt_num(fc.get('remaining_recommended'), 0)}"
        )
        lines.append(
            f"Marathon(goal={mar.get('goal', '-')}): VDOT={mar.get('run_vdot_pred_str') or '-'} (vdot={_fmt_num(mar.get('run_vdot'))}, runs={mar.get('run_vdot_runs', 0)}), "
            f"VO2Max={mar.get('vo2max_pred_str') or '-'} (vo2={_fmt_num(mar.get('vo2max'))} on {mar.get('vo2max_day', '-')})"
        )

    try:
        pool = get_ro_pool()
        with pool.connection() as conn:
            d7 = conn.execute(
                """
                SELECT day, recovery_score, hrv_overnight, rhr, sleep_total_min,
                       wrist_temp_delta, rr_avg, steps_dedup, trimp_daily
                FROM daily_analytics
                ORDER BY day DESC
                LIMIT 7
                """
            ).fetchall()
        if d7:
            lines.append("7d (day|rec%|hrv|rhr|slp_m|tmp_d|rr|steps|trimp):")
            for r in reversed(d7):
                lines.append(
                    f"  {r['day']}|{_fmt_num(r['recovery_score'], 0)}|{_fmt_num(r['hrv_overnight'])}|"
                    f"{_fmt_num(r['rhr'], 0)}|{_fmt_num(r['sleep_total_min'], 0)}|"
                    f"{_fmt_num(r['wrist_temp_delta'], 2)}|{_fmt_num(r['rr_avg'])}|"
                    f"{_fmt_num(r['steps_dedup'], 0)}|{_fmt_num(r['trimp_daily'], 0)}"
                )
    except Exception:
        pass

    try:
        wk = get_workouts_detail(days=14)
        w_list = wk.get("workouts") or []
        prior = wk.get("most_recent_workouts") or []
        lines.append(
            f"Workouts14d: count={len(w_list)}, last_workout={wk.get('last_workout_date') or '-'}, "
            f"days_since_last={wk.get('days_since_last_workout') if wk.get('days_since_last_workout') is not None else '-'}"
        )
        sample_wks = (w_list or prior)[:3]
        for w in sample_wks:
            lines.append(
                f"  * {str(w.get('start_at', ''))[:10]} {w.get('display_type', 'Workout')}: "
                f"{_fmt_num(w.get('duration_min'), 0)}m, {_fmt_num(w.get('distance_km'), 2)}km, "
                f"HR {_fmt_num(w.get('hr_avg'), 0)}/{_fmt_num(w.get('hr_max'), 0)}, "
                f"TRIMP {_fmt_num(w.get('trimp'))}, EF {_fmt_num(w.get('ef'), 2)}"
            )
    except Exception:
        pass

    if context and context.get("view") == "metric" and context.get("metric"):
        m_key = str(context["metric"])
        rng = str(context.get("range") or "1W")
        valid_rng = rng if rng in ("1D", "1W", "1M", "3M", "6M", "1Y", "ALL") else "1W"
        try:
            end_d = date.fromisoformat(str(context["as_of"])) if context.get("as_of") else None
        except Exception:
            end_d = None
        try:
            mres = get_metric_series(short_key=m_key, range=valid_rng, end=end_d, lang="en")  # type: ignore[arg-type]
            st = mres.get("stats") or {}
            lines.append(
                f"ActiveMetric({m_key}, {mres.get('range')}, {mres.get('start_date')}..{mres.get('end_date')}, "
                f"unit={mres['metric'].get('unit', '')}): latest={_fmt_num(st.get('latest'), 2)}, "
                f"avg={_fmt_num(st.get('avg'), 2)}, min={_fmt_num(st.get('min'), 2)}, max={_fmt_num(st.get('max'), 2)}, "
                f"total={_fmt_num(st.get('total'), 1)}, base={_fmt_num(st.get('baseline'), 2)}, "
                f"delta={_fmt_num(st.get('delta_pct'), 1)}%, n={st.get('count', 0)}"
            )
            pts = mres.get("series") or []
            if pts:
                step = max(1, len(pts) // 14)
                sampled = pts[::step][:14]
                formatted_pts = []
                for p in sampled:
                    t_lbl = str(p.get("t", ""))[5:10] or str(p.get("t", ""))
                    if p.get("sys") is not None and p.get("dia") is not None:
                        formatted_pts.append(f"{t_lbl}:{_fmt_num(p.get('sys'), 0)}/{_fmt_num(p.get('dia'), 0)}")
                    else:
                        formatted_pts.append(f"{t_lbl}:{_fmt_num(p.get('value'), 2)}")
                lines.append("  pts: " + ", ".join(formatted_pts))
        except Exception:
            pass

    try:
        end_d = date.fromisoformat(as_of_str) if as_of_str else None
        journal_block = format_ai_journal_block(end_day=end_d, days=14, max_days=10)
        if journal_block:
            lines.append(journal_block)
    except Exception:
        pass

    try:
        plan_block = format_ai_plan_block(today=today)
        if plan_block:
            lines.append(plan_block)
    except Exception:
        pass

    return "\n".join(lines)


def get_readiness_summary(as_of_date: Optional[str] = None) -> dict[str, Any]:
    """
    Get the athlete's Readiness Gate status (GO/CAUTION/NO-GO), Recovery Score (0-100)
    with 4 components (HRV, Sleep, RHR, TSB), Apple Vitals spikes, safe weekly TRIMP
    budget, and marathon predictions (VO2Max & Run-VDOT).
    """
    d = date.fromisoformat(as_of_date) if as_of_date else None
    data = get_summary(lang="en", as_of=d)
    # Keep concise for LLM context
    if not data.get("has_data"):
        return {"has_data": False}
    return _json_safe(
        {
            "as_of": data["as_of"],
            "readiness": data["readiness"],
            "kpis": {
                k: {kk: vv for kk, vv in v.items() if kk != "sparkline"}
                for k, v in data["kpis"].items()
            },
            "forecast": data["forecast"],
            "marathon": data["marathon"],
        }
    )


def get_metric_timeseries(
    short_key: str,
    range: str = "1M",
    end_date: Optional[str] = None,
) -> dict[str, Any]:
    """
    Fetch time-series points, baseline overlay, and period statistics for any metric
    (e.g. 'hrv', 'resting-heart-rate', 'sleep', 'recovery-score', 'workload-ratio-acwr',
    'steps', 'wrist-temperature', 'respiratory-rate', 'walking-asymmetry', 'vo2-max',
    'blood-pressure', 'vitals-overview').
    Valid range values: '1D', '1W', '1M', '3M', '6M', '1Y', 'ALL'.
    """
    valid_range = range if range in ("1D", "1W", "1M", "3M", "6M", "1Y", "ALL") else "1M"
    d = date.fromisoformat(end_date) if end_date else None
    res = get_metric_series(short_key=short_key, range=valid_range, end=d, lang="en")  # type: ignore[arg-type]
    series = res.get("series") or []
    # Cap returned points to keep prompt tokens tight while keeping full stats
    if len(series) > 24:
        step = max(1, len(series) // 24)
        series = series[::step][:24]
    compact_points = [_compact_series_point(pt) for pt in series]
    return _json_safe(
        {
            "metric": res["metric"]["display_name"],
            "unit": res["metric"]["unit"],
            "range": res["range"],
            "start_date": res["start_date"],
            "end_date": res["end_date"],
            "stats": _strip_nulls(res["stats"]),
            "thresholds": res.get("thresholds"),
            "points": compact_points,
        }
    )


def get_sleep_breakdown(days: int = 7) -> dict[str, Any]:
    """Get nightly sleep architecture (Deep, Core, REM, Awake, Sleep Score, Efficiency, Regularity) for the last N days (max 30)."""
    days = max(1, min(int(days), 30))
    pool = get_ro_pool()
    with pool.connection() as conn:
        rows = conn.execute(
            """
            SELECT day, sleep_total_min, sleep_deep_min, sleep_core_min, sleep_rem_min,
                   sleep_awake_min, sleep_score, sleep_efficiency,
                   sleep_bedtime_sd_min, sleep_wake_sd_min, sleep_regularity_min
            FROM daily_analytics
            WHERE sleep_total_min IS NOT NULL
            ORDER BY day DESC
            LIMIT ?
            """,
            (days,),
        ).fetchall()
    return _json_safe({"days": len(rows), "nights": list(reversed(rows))})


def get_workouts_detail(days: int = 14) -> dict[str, Any]:
    """Get recent workouts anchored to the latest data day (max 60 days, up to 15 workouts), plus gap info."""
    days = max(1, min(int(days), 60))
    pool = get_ro_pool()
    with pool.connection() as conn:
        analytics_row = conn.execute("SELECT MAX(day) AS d FROM daily_analytics").fetchone()
        workout_row = conn.execute("SELECT MAX(start_at)::date AS d FROM workouts").fetchone()
        latest_data_day = analytics_row["d"] if analytics_row else None
        last_workout_date = workout_row["d"] if workout_row else None
        end_d = latest_data_day or last_workout_date
        if not end_d:
            return {
                "workouts": [],
                "most_recent_workouts": [],
                "latest_data_day": None,
                "last_workout_date": None,
                "days_since_last_workout": None,
            }
        start_d = end_d - timedelta(days=days - 1)
        days_since_last = (end_d - last_workout_date).days if last_workout_date else None
        rows = conn.execute(
            """
            SELECT w.display_type, w.start_at, w.duration_min, w.distance_km, w.energy_kcal,
                   w.hr_avg, w.hr_max, w.power_avg, w.indoor,
                   wa.trimp, wa.load_method, wa.z1_min, wa.z2_min, wa.z3_min, wa.z4_min, wa.z5_min,
                   wa.ef, wa.decoupling_pct, wa.hrr1_bpm, wa.effort, wa.srpe, wa.srpe_per_trimp
            FROM workouts w
            LEFT JOIN workout_analytics wa ON wa.workout_id = w.id
            WHERE w.start_at::date BETWEEN ? AND ?
            ORDER BY w.start_at DESC
            LIMIT 15
            """,
            (start_d, end_d),
        ).fetchall()
        recent_prior: list[dict[str, Any]] = []
        if not rows and last_workout_date is not None:
            recent_prior = conn.execute(
                """
                SELECT w.display_type, w.start_at, w.duration_min, w.distance_km, w.energy_kcal,
                       w.hr_avg, w.hr_max, w.power_avg, w.indoor,
                       wa.trimp, wa.load_method, wa.z1_min, wa.z2_min, wa.z3_min, wa.z4_min, wa.z5_min,
                       wa.ef, wa.decoupling_pct, wa.hrr1_bpm, wa.effort, wa.srpe, wa.srpe_per_trimp
                FROM workouts w
                LEFT JOIN workout_analytics wa ON wa.workout_id = w.id
                WHERE w.start_at::date < ?
                ORDER BY w.start_at DESC
                LIMIT 3
                """,
                (start_d,),
            ).fetchall()
    return _json_safe(
        {
            "start_date": start_d,
            "end_date": end_d,
            "latest_data_day": end_d,
            "last_workout_date": last_workout_date,
            "days_since_last_workout": days_since_last,
            "workouts": [_strip_nulls(r) for r in rows],
            "most_recent_workouts": [_strip_nulls(r) for r in recent_prior],
        }
    )


def get_training_load_history(days: int = 30) -> dict[str, Any]:
    """Get daily Banister training load history: TRIMP, CTL, ATL, TSB, EWMA ACWR, Monotony, and Strain (max 90 days)."""
    days = max(1, min(int(days), 90))
    pool = get_ro_pool()
    with pool.connection() as conn:
        rows = conn.execute(
            """
            SELECT day, trimp_daily, ctl, atl, tsb, acwr, acwr_risk, monotony, strain
            FROM daily_analytics
            WHERE ctl IS NOT NULL
            ORDER BY day DESC
            LIMIT ?
            """,
            (days,),
        ).fetchall()
    return _json_safe({"days": len(rows), "history": [_strip_nulls(r) for r in reversed(rows)]})


def run_readonly_sql(sql: str) -> dict[str, Any]:
    """
    Execute an ad-hoc read-only DuckDB SELECT/WITH query against the health database
    (tables: metric_catalog, daily_analytics, workout_analytics, workouts, sleep_segments,
    samples_daily, samples_hourly, activity_summaries). Limited to 50 rows.
    """
    cleaned = sql.strip().rstrip(";").strip()
    if ";" in cleaned:
        return {"error": "Multiple SQL statements are not permitted."}
    if "--" in cleaned or "/*" in cleaned:
        return {"error": "SQL comments are not permitted."}
    if not re.match(r"^(SELECT|WITH)\b", cleaned, re.IGNORECASE):
        return {"error": "Only SELECT or WITH queries are permitted."}
    if re.search(
        r"\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|COPY|EXECUTE|CALL|"
        r"ATTACH|DETACH|PRAGMA|SET|LOAD|INSTALL|EXPORT|IMPORT|MERGE|"
        r"read_csv|read_csv_auto|read_parquet|read_json|read_json_auto|read_ndjson|read_ndjson_auto|"
        r"read_text|read_blob|sniff_csv|glob|"
        r"duckdb_settings|duckdb_secrets|duckdb_extensions|pragma_database_list|current_setting|httpfs|"
        r"pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|lo_import|lo_export|"
        r"dblink|pg_sleep|pg_terminate_backend|pg_cancel_backend|set_config)\b",
        cleaned,
        re.IGNORECASE,
    ):
        return {"error": "Write, DDL, or restricted system functions are forbidden."}

    pool = get_ro_pool()
    with pool.connection() as conn:
        conn.execute("BEGIN TRANSACTION")
        try:
            cur = conn.execute(f"SELECT * FROM ({cleaned}) AS _sub LIMIT 50")
            rows = [_strip_nulls(r) for r in cur.fetchall()]
        finally:
            conn.execute("ROLLBACK")
    payload = _json_safe({"row_count": len(rows), "rows": rows})
    serialized = json.dumps(payload, default=str)
    if len(serialized) > 4000:
        trimmed_rows: list[Any] = []
        running_len = 60
        for row in payload["rows"]:
            row_len = len(json.dumps(row, default=str)) + 2
            if running_len + row_len > 3800:
                break
            trimmed_rows.append(row)
            running_len += row_len
        return {"row_count": len(trimmed_rows), "total_fetched": len(rows), "truncated": True, "rows": trimmed_rows}
    return payload


def get_journal_entries(days: int = 60) -> dict[str, Any]:
    """
    Retrieve AI-visible Daily Journal tags and notes (excluding private tags and
    entries hidden from AI) for the trailing N days (1-365) to correlate lifestyle
    context (alcohol, illness, late bedtime, travel, sauna, stress) with telemetry.
    """
    clamped = max(1, min(int(days), 365))
    entries = get_ai_safe_entries(days=clamped, end_day=None, max_items=90)
    return _json_safe({"days": clamped, "count": len(entries), "entries": entries})


def get_training_plan(days_back: int = 7, days_ahead: int = 14) -> dict[str, Any]:
    """
    Retrieve the user's scheduled multi-sport Training Plan and matched Apple Health
    actual workouts for [today - days_back .. today + days_ahead] (up to 42 days total).
    """
    d_back = max(0, min(int(days_back), 28))
    d_ahead = max(1, min(int(days_ahead), 28))
    today = get_local_today()
    start_d = today - timedelta(days=d_back)
    end_d = today + timedelta(days=d_ahead)

    planned = list_sessions_in_range(start_d, end_d)
    planned_by_day: dict[str, list[dict[str, Any]]] = {}
    for p in planned:
        planned_by_day.setdefault(p["day"], []).append(p)

    actuals_by_day: dict[str, list[dict[str, Any]]] = {}
    try:
        pool = get_ro_pool()
        with pool.connection() as conn:
            rows = conn.execute(
                """
                SELECT
                    w.id, w.activity_type, w.display_type, w.start_at,
                    ((w.start_at AT TIME ZONE 'UTC') + to_minutes(CAST(COALESCE(w.tz_offset_min, 0) AS BIGINT)))::date AS local_day,
                    w.duration_min, w.distance_km, w.energy_kcal, w.hr_avg, w.hr_max,
                    w.power_avg, w.indoor, w.source_name,
                    wa.trimp, wa.ef, wa.decoupling_pct
                FROM workouts w
                LEFT JOIN workout_analytics wa ON wa.workout_id = w.id
                WHERE ((w.start_at AT TIME ZONE 'UTC') + to_minutes(CAST(COALESCE(w.tz_offset_min, 0) AS BIGINT)))::date BETWEEN ? AND ?
                ORDER BY w.start_at ASC
                """,
                (start_d, end_d),
            ).fetchall()
            for r in rows:
                actuals_by_day.setdefault(r["local_day"].isoformat(), []).append(r)
    except Exception:
        pass

    today_iso = today.isoformat()
    days_out: list[dict[str, Any]] = []
    total_days = (end_d - start_d).days + 1
    for i in range(total_days):
        d = start_d + timedelta(days=i)
        d_iso = d.isoformat()
        matched = match_day_sessions(
            d_iso,
            today_iso,
            planned_by_day.get(d_iso, []),
            actuals_by_day.get(d_iso, []),
            lang="en",
        )
        if matched:
            days_out.append({"day": d_iso, "sessions": [_strip_nulls(s) for s in matched]})

    return _json_safe(
        {
            "today": today_iso,
            "start_date": start_d.isoformat(),
            "end_date": end_d.isoformat(),
            "days": days_out,
        }
    )


TOOL_REGISTRY = {
    "get_readiness_summary": get_readiness_summary,
    "get_metric_timeseries": get_metric_timeseries,
    "get_sleep_breakdown": get_sleep_breakdown,
    "get_workouts_detail": get_workouts_detail,
    "get_training_load_history": get_training_load_history,
    "get_journal_entries": get_journal_entries,
    "get_training_plan": get_training_plan,
    "run_readonly_sql": run_readonly_sql,
}
