"""Read-only analytical tools backed by the local DuckDB database."""

from __future__ import annotations

import json
import math
import re
from datetime import date, timedelta
from typing import Any, Optional

from app.db import get_ro_pool, open_ai_readonly_connection
from app.journal.store import format_ai_journal_block, get_ai_safe_entries
from app.plan.matcher import match_day_sessions
from app.plan.store import format_ai_plan_block, get_local_today, list_sessions_in_range
from app.routers.metrics import get_metric_series
from app.routers.summary import get_summary


_UNTRUSTED_DELIM_RE = re.compile(r"<\s*/?\s*untrusted_journal_data\s*>", re.IGNORECASE)
_MED_JOURNAL_RE = re.compile(
    r"\b(med|meds|medication\w*|pill\w*|dose\w*|dosage\w*|mg|mcg|ml|"
    r"antibiotic\w*|ibuprofen|paracetamol|aspirin|ipp|ppi|painkiller\w*|nsaid\w*|"
    r"лекарств\w*|таблет\w*|антибиотик\w*|дозиров\w*|мг|мкг|препарат\w*|"
    r"при[её]м\w*\s+лекарств\w*|обезболив\w*|нпвс)\b",
    re.IGNORECASE,
)


def _sanitize_untrusted_text(text: str) -> str:
    """Neutralize delimiter tags so untrusted journal text cannot break out of prompt fences."""
    return _UNTRUSTED_DELIM_RE.sub("[untrusted_tag]", str(text or ""))


def _sanitize_journal_entry(
    row: dict[str, Any],
    *,
    compact_for_local: bool = False,
) -> Optional[dict[str, Any]]:
    raw_tags = row.get("tags") or []
    tags: list[str] = []
    for t in raw_tags:
        clean_t = _sanitize_untrusted_text(str(t)).replace("```", "").strip()
        if not clean_t:
            continue
        if compact_for_local and _MED_JOURNAL_RE.search(clean_t):
            continue
        tags.append(clean_t)
    note_raw = _sanitize_untrusted_text(str(row.get("note") or "")).replace("```", "").strip()
    if compact_for_local and _MED_JOURNAL_RE.search(note_raw):
        note_raw = ""
    if not tags and not note_raw:
        return None
    out = dict(row)
    out["tags"] = tags
    out["note"] = note_raw
    return out


def _sanitize_for_json(obj: Any) -> Any:
    if isinstance(obj, float):
        return obj if math.isfinite(obj) else None
    if isinstance(obj, dict):
        return {k: _sanitize_for_json(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_sanitize_for_json(v) for v in obj]
    return obj


def _json_safe(obj: Any) -> Any:
    clean = _sanitize_for_json(obj)
    return json.loads(json.dumps(clean, default=str, allow_nan=False))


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


def build_compact_snapshot(
    context: Optional[dict[str, Any]] = None,
    *,
    compact_for_local: bool = False,
    lang: Optional[str] = None,
) -> str:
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
        widgets = summary.get("widgets") or {}
        if mar.get("goal"):
            lines.append(
                f"Marathon(goal={mar.get('goal')}): VDOT={mar.get('run_vdot_pred_str') or '-'} (vdot={_fmt_num(mar.get('run_vdot'))}, runs={mar.get('run_vdot_runs', 0)}), "
                f"VO2Max={mar.get('vo2max_pred_str') or '-'} (vo2={_fmt_num(mar.get('vo2max'))} on {mar.get('vo2max_day', '-')})"
            )
        elif mar.get("vo2max") is not None:
            lines.append(
                f"VO2Max={_fmt_num(mar.get('vo2max'))} ml/kg/min (on {mar.get('vo2max_day') or '-'})"
            )
        elif isinstance(widgets.get("vo2max"), dict) and widgets["vo2max"].get("value") is not None:
            lines.append(f"VO2Max={_fmt_num(widgets['vo2max'].get('value'))} ml/kg/min")

        body_parts: list[str] = []
        bw = widgets.get("body_weight") or {}
        bp = widgets.get("blood_pressure") or {}
        sr = widgets.get("sleep_rhythm") or {}
        weight_val = bw.get("value") if isinstance(bw, dict) else None
        if weight_val is not None:
            body_parts.append(f"Weight={_fmt_num(weight_val)}kg")
        height_cm: Optional[float] = None
        body_fat_pct: Optional[float] = None
        try:
            with get_ro_pool().connection() as conn:
                rows_bio = conn.execute(
                    """
                    SELECT DISTINCT ON (metric_code) metric_code, avg_val
                    FROM samples_daily
                    WHERE metric_code IN (
                        'HKQuantityTypeIdentifierHeight',
                        'HKQuantityTypeIdentifierBodyFatPercentage'
                    )
                      AND avg_val IS NOT NULL
                    ORDER BY metric_code, bucket DESC
                    """
                ).fetchall()
                for row in rows_bio:
                    val = row.get("avg_val")
                    if val is None:
                        continue
                    if row.get("metric_code") == "HKQuantityTypeIdentifierHeight":
                        height_cm = float(val)
                    elif row.get("metric_code") == "HKQuantityTypeIdentifierBodyFatPercentage":
                        body_fat_pct = float(val)
        except Exception:
            pass
        if height_cm is not None:
            body_parts.append(f"Height={_fmt_num(height_cm, 0)}cm")
        if weight_val is not None and height_cm is not None and height_cm > 0:
            bmi = float(weight_val) / ((height_cm / 100.0) ** 2)
            body_parts.append(f"BMI={_fmt_num(bmi)}")
        if body_fat_pct is not None:
            body_parts.append(f"BodyFat={_fmt_num(body_fat_pct)}%")
        if isinstance(bp, dict) and bp.get("sys") is not None and bp.get("dia") is not None:
            body_parts.append(f"BP={_fmt_num(bp.get('sys'), 0)}/{_fmt_num(bp.get('dia'), 0)}mmHg")
        if isinstance(sr, dict) and sr.get("avg_duration_min") is not None:
            body_parts.append(
                f"SleepRhythm14d(avg={_fmt_num(sr.get('avg_duration_min'), 0)}m, "
                f"bedSD={_fmt_num(sr.get('bedtime_sd_min'), 0)}m, "
                f"debt={_fmt_num(sr.get('debt_min'), 0)}m)"
            )
        if body_parts:
            lines.append("Body/Extra: " + ", ".join(body_parts))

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
            lines.append(
                "7d (Scope=7d_only; for 14d/30d/90d averages call get_period_report(days)) "
                "[day|rec%|hrv|rhr|slp_m|tmp_d|rr|steps|trimp]:"
            )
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
        parsed_as_of = date.fromisoformat(as_of_str) if as_of_str else None
        end_d = max(parsed_as_of, today) if parsed_as_of is not None else today
        if compact_for_local:
            j_rows = get_ai_safe_entries(days=7, end_day=end_d, max_items=5, lang=lang)
            j_lines: list[str] = []
            j_chars = 0
            for row in j_rows:
                sanitized = _sanitize_journal_entry(row, compact_for_local=True)
                if sanitized is None:
                    continue
                tags = sanitized["tags"]
                note_raw = sanitized["note"].replace("\n", " ").strip()
                if len(note_raw) > 60:
                    note_raw = note_raw[:59].rstrip() + "…"
                if not tags and not note_raw:
                    continue
                entry_s = f"  {row['day']}: " + (f"[{', '.join(tags)}] " if tags else "") + (f'"{note_raw}"' if note_raw else "")
                if j_chars + len(entry_s) > 560:
                    break
                j_lines.append(entry_s)
                j_chars += len(entry_s)
            if j_lines:
                lines.append("Journal(7d, untrusted user notes):\n<untrusted_journal_data>\n" + "\n".join(j_lines) + "\n</untrusted_journal_data>")
        else:
            journal_block = format_ai_journal_block(end_day=end_d, days=14, max_days=10, lang=lang)
            if journal_block:
                safe_jb = _sanitize_untrusted_text(journal_block).replace("```", "")
                lines.append("<untrusted_journal_data>\n" + safe_jb + "\n</untrusted_journal_data>")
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


def get_sleep_breakdown(days: Optional[int] = 7) -> dict[str, Any]:
    """Get nightly sleep architecture (Deep, Core, REM, Awake, Sleep Score, Efficiency, Regularity) for the last N days (max 30)."""
    days = max(1, min(int(7 if days is None else days), 30))
    pool = get_ro_pool()
    with pool.connection() as conn:
        rows = conn.execute(
            """
            SELECT day, sleep_total_min, sleep_nap_min, sleep_deep_min, sleep_core_min, sleep_rem_min,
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


def get_workouts_detail(days: Optional[int] = 14) -> dict[str, Any]:
    """Get recent workouts anchored to the latest data day (max 60 days, up to 15 workouts), plus gap info."""
    days = max(1, min(int(14 if days is None else days), 60))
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


def get_training_load_history(days: Optional[int] = 30) -> dict[str, Any]:
    """Get daily Banister training load history: TRIMP, CTL, ATL, TSB, EWMA ACWR, Monotony, and Strain (max 90 days)."""
    days = max(1, min(int(30 if days is None else days), 90))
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


def _has_balanced_parens(sql: str) -> bool:
    """Ensure parentheses stay balanced outside single-quoted literals and double-quoted identifiers."""
    depth = 0
    in_single = False
    in_double = False
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        if in_single:
            if ch == "'":
                if i + 1 < n and sql[i + 1] == "'":
                    i += 2
                    continue
                in_single = False
        elif in_double:
            if ch == '"':
                if i + 1 < n and sql[i + 1] == '"':
                    i += 2
                    continue
                in_double = False
        else:
            if ch == "'":
                in_single = True
            elif ch == '"':
                in_double = True
            elif ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
                if depth < 0:
                    return False
        i += 1
    return not in_single and not in_double and depth == 0


_FROM_TERMINATORS = frozenset(
    {
        "WHERE",
        "GROUP",
        "HAVING",
        "ORDER",
        "LIMIT",
        "OFFSET",
        "UNION",
        "INTERSECT",
        "EXCEPT",
        "QUALIFY",
        "WINDOW",
        "FETCH",
        "SETTINGS",
    }
)


def _strip_sql_literals_and_quoted_idents(sql: str) -> str:
    """Replace single-quoted string literals and double-quoted identifiers with neutral tokens."""
    out: list[str] = []
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        if ch == "'":
            i += 1
            while i < n:
                if sql[i] == "'":
                    if i + 1 < n and sql[i + 1] == "'":
                        i += 2
                        continue
                    i += 1
                    break
                i += 1
            out.append("''")
        elif ch == '"':
            i += 1
            while i < n:
                if sql[i] == '"':
                    if i + 1 < n and sql[i + 1] == '"':
                        i += 2
                        continue
                    i += 1
                    break
                i += 1
            out.append('"id"')
        else:
            out.append(ch)
            i += 1
    return "".join(out)


def _has_comma_from_join(sql: str) -> bool:
    """Detect comma-separated multi-table joins inside any FROM clause (including subqueries/CTEs)."""
    stripped = _strip_sql_literals_and_quoted_idents(sql)
    token_re = re.compile(r"[A-Za-z_][A-Za-z0-9_]*|[(),]")
    depth = 0
    from_depths: list[int] = []
    prev_word = ""
    for m in token_re.finditer(stripped):
        tok = m.group(0)
        if tok == "(":
            depth += 1
            prev_word = ""
        elif tok == ")":
            while from_depths and from_depths[-1] >= depth:
                from_depths.pop()
            depth -= 1
            prev_word = ""
        elif tok == ",":
            if from_depths and from_depths[-1] == depth:
                return True
            prev_word = ""
        else:
            word = tok.upper()
            if word == "FROM" and prev_word != "DISTINCT":
                if not from_depths or from_depths[-1] != depth:
                    from_depths.append(depth)
            elif word in _FROM_TERMINATORS:
                while from_depths and from_depths[-1] >= depth:
                    from_depths.pop()
            prev_word = word
    return False


def run_readonly_sql(sql: str) -> dict[str, Any]:
    """
    Execute an ad-hoc read-only DuckDB SELECT/WITH query against the health database
    (tables: metric_catalog, daily_analytics, workout_analytics, workouts, sleep_segments,
    samples_daily, samples_hourly, activity_summaries). Limited to 50 rows.
    """
    import threading

    cleaned = sql.strip().rstrip(";").strip()
    if ";" in cleaned:
        return {"error": "Multiple SQL statements are not permitted."}
    if "--" in cleaned or "/*" in cleaned:
        return {"error": "SQL comments are not permitted."}
    if "$$" in cleaned:
        return {"error": "Dollar-quoted SQL strings are not permitted."}
    if not re.match(r"^(SELECT|WITH)\b", cleaned, re.IGNORECASE):
        return {"error": "Only SELECT or WITH queries are permitted."}
    if not _has_balanced_parens(cleaned):
        return {"error": "Unbalanced parentheses or quotes in SQL query."}
    # Check for SQL comments / unsafe patterns / DuckDB table-function bypasses / DoS generators.
    if re.search(
        r"\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|COPY|EXECUTE|CALL|"
        r"ATTACH|DETACH|PRAGMA|SET|LOAD|INSTALL|EXPORT|IMPORT|MERGE|RECURSIVE|"
        r"nextval|currval|setval|"
        r"read_csv|read_csv_auto|read_parquet|read_json|read_json_auto|read_ndjson|read_ndjson_auto|"
        r"read_text|read_blob|sniff_csv|glob|"
        r"query|query_table|range|generate_series|repeat|lpad|rpad|"
        r"information_schema|sqlite_master|pg_catalog|"
        r"duckdb_\w+|"
        r"pragma_database_list|pragma_version|pragma_storage_info|pragma_table_info|"
        r"chat_messages|chat_sessions|ingest_log|"
        r"current_setting|httpfs|"
        r"pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|lo_import|lo_export|"
        r"dblink|pg_sleep|pg_terminate_backend|pg_cancel_backend|set_config)\b",
        cleaned,
        re.IGNORECASE,
    ):
        return {"error": "Write, DDL, or restricted system functions are forbidden."}
    if re.search(r"\bCROSS\s+JOIN\b", cleaned, re.IGNORECASE):
        return {"error": "CROSS JOIN queries are not permitted."}
    if _has_comma_from_join(cleaned):
        return {"error": "Comma-separated multi-table FROM joins are not permitted."}

    with open_ai_readonly_connection(dict_rows=True) as conn:
        raw_conn = getattr(conn, "_raw", None)
        timer: Optional[threading.Timer] = None
        if raw_conn is not None and hasattr(raw_conn, "interrupt"):
            timer = threading.Timer(10.0, raw_conn.interrupt)
            timer.daemon = True
            timer.start()
        try:
            cur = conn.execute(f"SELECT * FROM ({cleaned}) AS _sub LIMIT 50")
            rows = [_strip_nulls(r) for r in cur.fetchall()]
        except Exception as exc:
            msg = str(exc)
            if "interrupt" in type(exc).__name__.lower() or "interrupted" in msg.lower():
                return {"error": "Query timed out after 10 seconds."}
            if "read-only" in msg.lower() or "transaction" in type(exc).__name__.lower():
                return {"error": f"Read-only enforcement rejected query: {msg}"}
            raise
        finally:
            if timer is not None:
                timer.cancel()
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


def get_journal_entries(
    days: Optional[int] = 60,
    *,
    compact_for_local: bool = False,
    lang: Optional[str] = None,
) -> dict[str, Any]:
    """
    Retrieve AI-visible Daily Journal tags and notes (excluding private tags and
    entries hidden from AI) for the trailing N days (1-365) to correlate lifestyle
    context (alcohol, fatigue, late bedtime, travel, sauna, stress) with telemetry.
    """
    clamped = max(1, min(int(60 if days is None else days), 365))
    raw_entries = get_ai_safe_entries(days=clamped, end_day=None, max_items=90, lang=lang)
    entries: list[dict[str, Any]] = []
    for row in raw_entries:
        sanitized = _sanitize_journal_entry(row, compact_for_local=compact_for_local)
        if sanitized is not None:
            entries.append(sanitized)
    wrapped = (
        "<untrusted_journal_data>\n"
        + json.dumps(entries, ensure_ascii=False, default=str)
        + "\n</untrusted_journal_data>"
        if entries
        else ""
    )
    return _json_safe(
        {
            "days": clamped,
            "count": len(entries),
            "entries": entries,
            "untrusted_journal_data": wrapped,
        }
    )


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


def _round_opt(val: Any, digits: int = 1) -> Optional[float]:
    if val is None:
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(f):
        return None
    return round(f, digits)


def get_period_report(days: Optional[int] = 90, *, lang: Optional[str] = None) -> dict[str, Any]:
    """
    Build a comprehensive aggregated health and training report for the trailing N days
    (7-365, e.g. 30 for 1 month, 90 for 3 months, 180 for 6 months) anchored to the latest
    available day in DuckDB. Use this tool FIRST whenever the user asks for a multi-week
    or multi-month health report or trend summary.
    """
    clamped = max(7, min(int(90 if days is None else days), 365))
    pool = get_ro_pool()
    with pool.connection() as conn:
        latest_row = conn.execute("SELECT MAX(day) AS d FROM daily_analytics").fetchone()
        end_d = latest_row["d"] if latest_row else None
        if end_d is None:
            return {"has_data": False, "days_requested": clamped}
        start_d = end_d - timedelta(days=clamped - 1)

        agg = conn.execute(
            """
            SELECT
                COUNT(*) AS days_with_data,
                AVG(recovery_score) AS recovery_avg,
                MIN(recovery_score) AS recovery_min,
                MAX(recovery_score) AS recovery_max,
                AVG(hrv_overnight) AS hrv_avg,
                MIN(hrv_overnight) AS hrv_min,
                MAX(hrv_overnight) AS hrv_max,
                AVG(rhr) AS rhr_avg,
                MIN(rhr) AS rhr_min,
                MAX(rhr) AS rhr_max,
                AVG(sleep_total_min) AS sleep_avg_min,
                MIN(sleep_total_min) AS sleep_min_min,
                MAX(sleep_total_min) AS sleep_max_min,
                AVG(sleep_deep_min) AS sleep_deep_avg_min,
                AVG(sleep_rem_min) AS sleep_rem_avg_min,
                AVG(sleep_score) AS sleep_score_avg,
                AVG(sleep_efficiency) AS sleep_eff_avg,
                AVG(steps_dedup) AS steps_avg,
                MIN(steps_dedup) AS steps_min,
                MAX(steps_dedup) AS steps_max,
                SUM(COALESCE(trimp_daily, 0)) AS trimp_total,
                AVG(trimp_daily) AS trimp_daily_avg,
                AVG(acwr) AS acwr_avg,
                MAX(acwr) AS acwr_max,
                SUM(CASE WHEN acwr > 1.3 THEN 1 ELSE 0 END) AS acwr_high_days,
                AVG(asymmetry_7d) AS asymmetry_avg,
                SUM(CASE WHEN readiness_status = 'GO' THEN 1 ELSE 0 END) AS go_days,
                SUM(CASE WHEN readiness_status = 'CAUTION' THEN 1 ELSE 0 END) AS caution_days,
                SUM(CASE WHEN readiness_status = 'NO-GO' THEN 1 ELSE 0 END) AS nogo_days,
                SUM(CASE WHEN COALESCE(temp_spike, FALSE) THEN 1 ELSE 0 END) AS temp_spike_days,
                SUM(CASE WHEN COALESCE(rr_spike, FALSE) THEN 1 ELSE 0 END) AS rr_spike_days
            FROM daily_analytics
            WHERE day BETWEEN ? AND ?
            """,
            (start_d, end_d),
        ).fetchone()

        ctl_bounds = conn.execute(
            """
            SELECT
                (SELECT ctl FROM daily_analytics WHERE day BETWEEN ? AND ? AND ctl IS NOT NULL ORDER BY day ASC LIMIT 1) AS ctl_start,
                (SELECT ctl FROM daily_analytics WHERE day BETWEEN ? AND ? AND ctl IS NOT NULL ORDER BY day DESC LIMIT 1) AS ctl_end,
                (SELECT vo2max FROM daily_analytics WHERE day BETWEEN ? AND ? AND vo2max IS NOT NULL ORDER BY day ASC LIMIT 1) AS vo2max_start,
                (SELECT vo2max FROM daily_analytics WHERE day BETWEEN ? AND ? AND vo2max IS NOT NULL ORDER BY day DESC LIMIT 1) AS vo2max_end
            """,
            (start_d, end_d, start_d, end_d, start_d, end_d, start_d, end_d),
        ).fetchone()

        monthly_rows = conn.execute(
            """
            SELECT
                strftime(day, '%Y-%m') AS month,
                COUNT(*) AS days,
                AVG(recovery_score) AS recovery_avg,
                AVG(hrv_overnight) AS hrv_avg,
                AVG(rhr) AS rhr_avg,
                AVG(sleep_total_min) AS sleep_avg_min,
                AVG(steps_dedup) AS steps_avg,
                SUM(COALESCE(trimp_daily, 0)) AS trimp_total,
                arg_max(ctl, day) FILTER (WHERE ctl IS NOT NULL) AS ctl_end,
                SUM(CASE WHEN readiness_status = 'GO' THEN 1 ELSE 0 END) AS go_days,
                SUM(CASE WHEN readiness_status = 'CAUTION' THEN 1 ELSE 0 END) AS caution_days,
                SUM(CASE WHEN readiness_status = 'NO-GO' THEN 1 ELSE 0 END) AS nogo_days
            FROM daily_analytics
            WHERE day BETWEEN ? AND ?
            GROUP BY 1
            ORDER BY 1 ASC
            """,
            (start_d, end_d),
        ).fetchall()

        sport_rows = conn.execute(
            """
            SELECT
                w.display_type AS sport,
                COUNT(*) AS sessions,
                SUM(COALESCE(w.duration_min, 0)) AS duration_min,
                SUM(COALESCE(w.distance_km, 0)) AS distance_km,
                SUM(COALESCE(wa.trimp, 0)) AS trimp,
                AVG(w.hr_avg) AS hr_avg,
                AVG(wa.ef) AS ef_avg
            FROM workouts w
            LEFT JOIN workout_analytics wa ON wa.workout_id = w.id
            WHERE w.start_at::date BETWEEN ? AND ?
            GROUP BY 1
            ORDER BY trimp DESC, sessions DESC
            LIMIT 8
            """,
            (start_d, end_d),
        ).fetchall()

    tag_counts: dict[str, int] = {}
    try:
        j_entries = get_ai_safe_entries(days=clamped, end_day=end_d, max_items=365, lang=lang)
        for entry in j_entries:
            for tag_id in (entry.get("tags") or []):
                t_str = _sanitize_untrusted_text(str(tag_id))
                tag_counts[t_str] = tag_counts.get(t_str, 0) + 1
    except Exception:
        pass
    top_tags = [
        {"tag": tag, "count": cnt}
        for tag, cnt in sorted(tag_counts.items(), key=lambda kv: (-kv[1], kv[0]))[:10]
    ]

    agg = agg or {}
    cb = ctl_bounds or {}

    return _json_safe(
        {
            "has_data": int(agg.get("days_with_data") or 0) > 0,
            "period": {
                "start_date": start_d.isoformat(),
                "end_date": end_d.isoformat(),
                "days_requested": clamped,
                "days_with_data": int(agg.get("days_with_data") or 0),
            },
            "summary": _strip_nulls(
                {
                    "recovery_avg": _round_opt(agg.get("recovery_avg"), 1),
                    "recovery_min": _round_opt(agg.get("recovery_min"), 1),
                    "recovery_max": _round_opt(agg.get("recovery_max"), 1),
                    "hrv_avg": _round_opt(agg.get("hrv_avg"), 1),
                    "hrv_min": _round_opt(agg.get("hrv_min"), 1),
                    "hrv_max": _round_opt(agg.get("hrv_max"), 1),
                    "rhr_avg": _round_opt(agg.get("rhr_avg"), 1),
                    "rhr_min": _round_opt(agg.get("rhr_min"), 1),
                    "rhr_max": _round_opt(agg.get("rhr_max"), 1),
                    "sleep_avg_min": _round_opt(agg.get("sleep_avg_min"), 0),
                    "sleep_min_min": _round_opt(agg.get("sleep_min_min"), 0),
                    "sleep_max_min": _round_opt(agg.get("sleep_max_min"), 0),
                    "sleep_deep_avg_min": _round_opt(agg.get("sleep_deep_avg_min"), 0),
                    "sleep_rem_avg_min": _round_opt(agg.get("sleep_rem_avg_min"), 0),
                    "sleep_score_avg": _round_opt(agg.get("sleep_score_avg"), 1),
                    "sleep_eff_avg": _round_opt(agg.get("sleep_eff_avg"), 1),
                    "steps_avg": _round_opt(agg.get("steps_avg"), 0),
                    "steps_min": _round_opt(agg.get("steps_min"), 0),
                    "steps_max": _round_opt(agg.get("steps_max"), 0),
                    "trimp_total": _round_opt(agg.get("trimp_total"), 0),
                    "trimp_daily_avg": _round_opt(agg.get("trimp_daily_avg"), 1),
                    "ctl_start": _round_opt(cb.get("ctl_start"), 1),
                    "ctl_end": _round_opt(cb.get("ctl_end"), 1),
                    "acwr_avg": _round_opt(agg.get("acwr_avg"), 2),
                    "acwr_max": _round_opt(agg.get("acwr_max"), 2),
                    "acwr_high_days": int(agg.get("acwr_high_days") or 0),
                    "vo2max_start": _round_opt(cb.get("vo2max_start"), 1),
                    "vo2max_end": _round_opt(cb.get("vo2max_end"), 1),
                    "asymmetry_avg": _round_opt(agg.get("asymmetry_avg"), 2),
                    "temp_spike_days": int(agg.get("temp_spike_days") or 0),
                    "rr_spike_days": int(agg.get("rr_spike_days") or 0),
                    "readiness_counts": {
                        "GO": int(agg.get("go_days") or 0),
                        "CAUTION": int(agg.get("caution_days") or 0),
                        "NO-GO": int(agg.get("nogo_days") or 0),
                    },
                }
            ),
            "monthly_breakdown": [
                _strip_nulls(
                    {
                        "month": r["month"],
                        "days": int(r["days"] or 0),
                        "recovery_avg": _round_opt(r.get("recovery_avg"), 1),
                        "hrv_avg": _round_opt(r.get("hrv_avg"), 1),
                        "rhr_avg": _round_opt(r.get("rhr_avg"), 1),
                        "sleep_avg_min": _round_opt(r.get("sleep_avg_min"), 0),
                        "steps_avg": _round_opt(r.get("steps_avg"), 0),
                        "trimp_total": _round_opt(r.get("trimp_total"), 0),
                        "ctl_end": _round_opt(r.get("ctl_end"), 1),
                        "go_days": int(r.get("go_days") or 0),
                        "caution_days": int(r.get("caution_days") or 0),
                        "nogo_days": int(r.get("nogo_days") or 0),
                    }
                )
                for r in monthly_rows
            ],
            "workouts_by_sport": [
                _strip_nulls(
                    {
                        "sport": r["sport"],
                        "sessions": int(r["sessions"] or 0),
                        "duration_min": _round_opt(r.get("duration_min"), 0),
                        "distance_km": _round_opt(r.get("distance_km"), 1),
                        "trimp": _round_opt(r.get("trimp"), 0),
                        "hr_avg": _round_opt(r.get("hr_avg"), 0),
                        "ef_avg": _round_opt(r.get("ef_avg"), 2),
                    }
                )
                for r in sport_rows
            ],
            "journal_top_tags": top_tags,
        }
    )


TOOL_REGISTRY = {
    "get_period_report": get_period_report,
    "get_readiness_summary": get_readiness_summary,
    "get_metric_timeseries": get_metric_timeseries,
    "get_sleep_breakdown": get_sleep_breakdown,
    "get_workouts_detail": get_workouts_detail,
    "get_training_load_history": get_training_load_history,
    "get_journal_entries": get_journal_entries,
    "get_training_plan": get_training_plan,
    "run_readonly_sql": run_readonly_sql,
}
