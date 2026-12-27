"""API router for the Multi-Sport Training Plan Calendar & Apple Health workout matching."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Literal, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from app.catalog.i18n_ru import localize_workout_type
from app.db import get_ro_pool
from app.storage import get_display_config_path
from app.plan.matcher import match_day_sessions
from app.plan.store import (
    apply_plan_sessions,
    clear_range,
    create_session,
    delete_session,
    get_local_today,
    load_sessions,
    update_session,
)
from app.routers.summary import _compute_current_week_budget

router = APIRouter(prefix="/api/plan", tags=["plan"])


_CANONICAL_SPORT_SYNONYMS: dict[str, str] = {
    "outdoor run": "outdoor_run",
    "run": "outdoor_run",
    "бег на улице": "outdoor_run",
    "бег": "outdoor_run",
    "indoor run": "indoor_run",
    "treadmill": "indoor_run",
    "беговая дорожка": "indoor_run",
    "outdoor cycling": "outdoor_cycle",
    "cycling": "outdoor_cycle",
    "велосипед на улице": "outdoor_cycle",
    "велосипед": "outdoor_cycle",
    "шоссейный велосипед": "outdoor_cycle",
    "indoor cycling": "indoor_cycle",
    "trainer": "indoor_cycle",
    "велотренажёр": "indoor_cycle",
    "велостанок": "indoor_cycle",
    "strength training": "strength",
    "strength": "strength",
    "силовая тренировка": "strength",
    "силовая": "strength",
    "swim": "swim",
    "swimming": "swim",
    "плавание": "swim",
    "outdoor walk": "outdoor_walk",
    "walk": "outdoor_walk",
    "ходьба на улице": "outdoor_walk",
    "ходьба": "outdoor_walk",
    "indoor walk": "indoor_walk",
    "ходьба в помещении": "indoor_walk",
    "functional strength": "functional_strength",
    "функциональная тренировка": "functional_strength",
    "core training": "core",
    "кор-тренировка": "core",
    "hiit": "hiit",
    "виит (hiit)": "hiit",
    "yoga": "yoga",
    "йога": "yoga",
    "mobility": "mobility",
    "мобильность": "mobility",
    "other workout": "other_workout",
    "другая тренировка": "other_workout",
}

_CANONICAL_EN_DEFAULTS = (
    "Indoor Cycling",
    "Strength Training",
    "Functional Strength",
    "Outdoor Run",
    "Indoor Run",
    "Outdoor Cycling",
    "Swim",
    "Core Training",
    "HIIT",
    "Yoga",
    "Mobility",
)


def _canonical_sport_key(name: str) -> str:
    low = " ".join((name or "").strip().lower().split())
    return _CANONICAL_SPORT_SYNONYMS.get(low, low)


class CreateSessionRequest(BaseModel):
    day: str
    sport: str
    title: str
    duration_min: int | float = 45
    trimp: int | float = 50
    detail: str = ""
    note: str = ""
    source: Literal["manual", "ai"] = "manual"


class UpdateSessionRequest(BaseModel):
    day: Optional[str] = None
    sport: Optional[str] = None
    title: Optional[str] = None
    duration_min: Optional[int | float] = None
    trimp: Optional[int | float] = None
    detail: Optional[str] = None
    note: Optional[str] = None
    order: Optional[int] = None


class ApplySessionItem(BaseModel):
    day: str
    sport: str
    title: str = ""
    duration_min: int | float = 45
    trimp: int | float = 0
    detail: str = ""
    note: str = ""


class ApplyPlanRequest(BaseModel):
    sessions: list[ApplySessionItem] = Field(default_factory=list)
    replace_start: Optional[str] = None
    replace_end: Optional[str] = None
    mode: Literal["replace_range", "replace_days", "append"] = "replace_range"


def _compute_week_kpis(
    week: dict[str, Any],
    today_iso: str,
    safe_min: Optional[float],
    safe_max: Optional[float],
    rec_trimp: Optional[float],
    acwr_val: Optional[float],
) -> dict[str, Any]:
    elapsed_planned = 0
    done_count = 0
    total_planned = 0
    act_trimp = 0.0
    plan_trimp = 0
    act_min = 0.0
    plan_min = 0
    mix_minutes: dict[str, dict[str, Any]] = {}

    for day_obj in week["days"]:
        d_iso = day_obj["day"]
        for s in day_obj["sessions"]:
            st = s["status"]
            if s["plan"] is not None:
                total_planned += 1
                plan_trimp += int(s["plan"]["trimp"])
                plan_min += int(s["plan"]["duration_min"])
                if d_iso <= today_iso or s["actual"] is not None:
                    elapsed_planned += 1
                    if st in ("completed", "partial"):
                        done_count += 1
            if s["actual"] is not None:
                a_t = float(s["actual"].get("trimp") or 0.0)
                a_m = float(s["actual"].get("duration_min") or 0.0)
                act_trimp += a_t
                act_min += a_m
                sp_key = s["sport"]
                entry = mix_minutes.setdefault(sp_key, {"sport": sp_key, "raw_sport": s["raw_sport"], "minutes": 0.0})
                entry["minutes"] += a_m
            elif s["plan"] is not None:
                p_m = float(s["plan"]["duration_min"])
                sp_key = s["sport"]
                entry = mix_minutes.setdefault(sp_key, {"sport": sp_key, "raw_sport": s["raw_sport"], "minutes": 0.0})
                entry["minutes"] += p_m

    compliance_pct = round((done_count / elapsed_planned) * 100) if elapsed_planned > 0 else (100 if total_planned == 0 else 0)
    sport_mix = sorted(
        (
            {
                "sport": v["sport"],
                "raw_sport": v["raw_sport"],
                "minutes": round(v["minutes"]),
            }
            for v in mix_minutes.values()
            if v["minutes"] > 0
        ),
        key=lambda x: (-x["minutes"], x["sport"]),
    )

    return {
        "week_start": week["week_start"],
        "week_end": week["week_end"],
        "done_count": done_count,
        "elapsed_planned_count": elapsed_planned,
        "total_planned_count": total_planned,
        "compliance_pct": compliance_pct,
        "actual_trimp": round(act_trimp),
        "planned_trimp": plan_trimp,
        "actual_min": round(act_min),
        "planned_min": plan_min,
        "safe_trimp_min": round(safe_min) if safe_min is not None else None,
        "safe_trimp_max": round(safe_max) if safe_max is not None else None,
        "recommended_trimp": round(rec_trimp) if rec_trimp is not None else None,
        "acwr": round(float(acwr_val), 2) if acwr_val is not None else None,
        "sport_mix": sport_mix,
    }


@router.get("")
def get_training_plan(
    start: Optional[date] = Query(default=None),
    end: Optional[date] = Query(default=None),
    lang: Literal["en", "ru"] = Query(default="en"),
) -> dict[str, Any]:
    today_local = get_local_today()
    curr_mon = today_local - timedelta(days=today_local.weekday())

    if start is None and end is None:
        start_d = curr_mon - timedelta(days=7)
        end_d = curr_mon + timedelta(days=13)
    elif start is not None and end is not None:
        start_d = start
        end_d = end
    elif start is not None:
        start_d = start
        end_d = start + timedelta(days=20)
    else:
        assert end is not None
        end_d = end
        start_d = end - timedelta(days=20)

    if end_d < start_d:
        raise HTTPException(status_code=400, detail="end date must be on or after start date.")
    if (end_d - start_d).days > 62:
        raise HTTPException(status_code=400, detail="Requested plan range cannot exceed 63 days.")

    all_plan_sessions = load_sessions()
    start_iso = start_d.isoformat()
    end_iso = end_d.isoformat()
    planned_by_day: dict[str, list[dict[str, Any]]] = {}
    for p in all_plan_sessions:
        p_day = p["day"]
        if start_iso <= p_day <= end_iso:
            planned_by_day.setdefault(p_day, []).append(p)

    actuals_by_day: dict[str, list[dict[str, Any]]] = {}
    safe_min: Optional[float] = None
    safe_max: Optional[float] = None
    rec_trimp: Optional[float] = None
    acwr_val: Optional[float] = None
    db_sports: list[str] = []

    try:
        pool = get_ro_pool()
        with pool.connection() as conn:
            workout_rows = conn.execute(
                """
                SELECT
                    w.id, w.activity_type, w.display_type, w.start_at, w.end_at,
                    ((w.start_at AT TIME ZONE 'UTC') + to_minutes(CAST(COALESCE(w.tz_offset_min, 0) AS BIGINT)))::date AS local_day,
                    w.duration_min, w.distance_km, w.energy_kcal, w.hr_avg, w.hr_max,
                    w.power_avg, w.indoor, w.source_name,
                    wa.trimp, wa.ef, wa.decoupling_pct
                FROM workouts w
                LEFT JOIN workout_analytics wa ON wa.workout_id = w.id
                WHERE w.start_at >= (?::TIMESTAMP - INTERVAL '1 day')
                  AND w.start_at < (?::TIMESTAMP + INTERVAL '2 days')
                  AND ((w.start_at AT TIME ZONE 'UTC') + to_minutes(CAST(COALESCE(w.tz_offset_min, 0) AS BIGINT)))::date BETWEEN ? AND ?
                ORDER BY w.start_at ASC
                """,
                (start_d, end_d, start_d, end_d),
            ).fetchall()
            for r in workout_rows:
                d_iso = r["local_day"].isoformat()
                actuals_by_day.setdefault(d_iso, []).append(r)

            distinct_rows = conn.execute(
                """
                SELECT display_type, COUNT(*) AS cnt
                FROM workouts
                GROUP BY display_type
                ORDER BY cnt DESC, display_type ASC
                LIMIT 25
                """
            ).fetchall()
            db_sports = [localize_workout_type(r["display_type"], lang) for r in distinct_rows if r.get("display_type")]

            latest_row = conn.execute(
                """
                SELECT day, acwr, forecast_json
                FROM daily_analytics
                ORDER BY day DESC
                LIMIT 1
                """
            ).fetchone()
            if latest_row:
                acwr_val = latest_row.get("acwr")
                forecast_meta = latest_row.get("forecast_json") or {}
                budget = _compute_current_week_budget(
                    conn,
                    latest_row["day"],
                    forecast_meta.get("forecast") or {},
                    forecast_meta.get("trimp_summary") or {},
                )
                safe_min = budget.get("safe_budget_min")
                safe_max = budget.get("safe_budget_max")
                rec_trimp = budget.get("recommended_budget")
    except Exception:
        # Gracefully degrade if DuckDB is unpopulated or temporarily unavailable
        pass

    today_iso = today_local.isoformat()
    total_days = (end_d - start_d).days + 1
    weeks: list[dict[str, Any]] = []
    cur_week_days: list[dict[str, Any]] = []

    for offset in range(total_days):
        d = start_d + timedelta(days=offset)
        d_iso = d.isoformat()
        day_sessions = match_day_sessions(
            d_iso,
            today_iso,
            planned_by_day.get(d_iso, []),
            actuals_by_day.get(d_iso, []),
            lang=lang,
        )
        cur_week_days.append(
            {
                "day": d_iso,
                "weekday": d.weekday(),
                "is_today": d_iso == today_iso,
                "sessions": day_sessions,
            }
        )
        if len(cur_week_days) == 7 or offset == total_days - 1:
            w_start = cur_week_days[0]["day"]
            w_end = cur_week_days[-1]["day"]
            w_plan_t = sum(s["plan"]["trimp"] for dy in cur_week_days for s in dy["sessions"] if s["plan"])
            w_act_t = round(sum(float(s["actual"].get("trimp") or 0.0) for dy in cur_week_days for s in dy["sessions"] if s["actual"]))
            w_plan_m = sum(s["plan"]["duration_min"] for dy in cur_week_days for s in dy["sessions"] if s["plan"])
            w_act_m = round(sum(float(s["actual"].get("duration_min") or 0.0) for dy in cur_week_days for s in dy["sessions"] if s["actual"]))
            weeks.append(
                {
                    "week_start": w_start,
                    "week_end": w_end,
                    "is_current": w_start <= today_iso <= w_end,
                    "planned_trimp": w_plan_t,
                    "actual_trimp": w_act_t,
                    "planned_min": w_plan_m,
                    "actual_min": w_act_m,
                    "days": cur_week_days,
                }
            )
            cur_week_days = []

    kpi_week = next((w for w in weeks if w["is_current"]), weeks[1] if len(weeks) > 1 else weeks[0])
    kpis = _compute_week_kpis(kpi_week, today_iso, safe_min, safe_max, rec_trimp, acwr_val)

    default_suggestions = [localize_workout_type(name, lang) for name in _CANONICAL_EN_DEFAULTS]
    all_plan_sports = [s["sport"] for s in all_plan_sessions]
    known_sports: list[str] = []
    other_tail: list[str] = []
    seen_keys: set[str] = set()
    for sp in [*db_sports, *all_plan_sports, *default_suggestions]:
        clean = (sp or "").strip()
        if not clean:
            continue
        key = _canonical_sport_key(clean)
        if key in seen_keys:
            continue
        seen_keys.add(key)
        if key == "other_workout":
            other_tail.append(clean)
        else:
            known_sports.append(clean)
    known_sports.extend(other_tail)

    return {
        "today": today_iso,
        "start_date": start_d.isoformat(),
        "end_date": end_d.isoformat(),
        "plan_path": get_display_config_path("training_plan.json"),
        "weeks": weeks,
        "current_week_kpis": kpis,
        "known_sports": known_sports,
    }


@router.post("/sessions")
def create_plan_session(body: CreateSessionRequest) -> dict[str, Any]:
    try:
        sess = create_session(
            day=body.day,
            sport=body.sport,
            title=body.title,
            duration_min=body.duration_min,
            trimp=body.trimp,
            detail=body.detail,
            note=body.note,
            source=body.source,
        )
        return {"session": sess}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.put("/sessions/{session_id}")
def edit_plan_session(session_id: str, body: UpdateSessionRequest) -> dict[str, Any]:
    try:
        sess = update_session(session_id, body.model_dump(exclude_unset=True))
        return {"session": sess}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/sessions/{session_id}")
def remove_plan_session(session_id: str) -> dict[str, Any]:
    try:
        delete_session(session_id)
        return {"deleted": True}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/apply")
def apply_ai_plan(body: ApplyPlanRequest) -> dict[str, Any]:
    try:
        result = apply_plan_sessions(
            [item.model_dump() for item in body.sessions],
            replace_start=body.replace_start,
            replace_end=body.replace_end,
            mode=body.mode,
        )
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/range")
def clear_plan_range(
    start: date = Query(...),
    end: date = Query(...),
) -> dict[str, Any]:
    try:
        deleted = clear_range(start, end)
        return {"deleted_count": deleted}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
