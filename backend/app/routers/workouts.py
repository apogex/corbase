"""Workouts listing endpoint."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Literal, Optional

from fastapi import APIRouter, Query

from app.catalog.i18n_ru import localize_workout_type
from app.db import get_ro_pool

router = APIRouter(prefix="/api", tags=["workouts"])

RANGE_DAYS = {"1W": 7, "1M": 30, "3M": 90, "6M": 180, "1Y": 365}


@router.get("/workouts")
def list_workouts(
    range: Literal["1W", "1M", "3M", "6M", "1Y", "ALL"] = Query(default="1M"),
    activity_type: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    lang: Literal["en", "ru"] = Query(default="en"),
) -> dict[str, Any]:
    pool = get_ro_pool()
    with pool.connection() as conn:
        max_row = conn.execute("SELECT MAX(start_at)::date AS d FROM workouts").fetchone()
        end_d = max_row["d"] if max_row and max_row["d"] else date.today()
        if range == "ALL":
            min_row = conn.execute("SELECT MIN(start_at)::date AS d FROM workouts").fetchone()
            start_d = min_row["d"] if min_row and min_row["d"] else end_d - timedelta(days=364)
        else:
            start_d = end_d - timedelta(days=RANGE_DAYS[range] - 1)

        where = ["w.start_at::date BETWEEN %s AND %s"]
        params: list[Any] = [start_d, end_d]
        if activity_type:
            where.append("w.display_type = %s")
            params.append(activity_type)

        params.append(limit)
        rows = conn.execute(
            f"""
            SELECT
                w.id, w.activity_type, w.display_type, w.start_at, w.end_at,
                w.duration_min, w.energy_kcal, w.distance_km, w.hr_avg, w.hr_max,
                w.power_avg, w.elevation_m, w.cadence_avg, w.indoor, w.source_name, w.origin,
                wa.trimp, wa.load_method, wa.z1_min, wa.z2_min, wa.z3_min, wa.z4_min, wa.z5_min,
                wa.ef, wa.decoupling_pct, wa.hrr1_bpm, wa.effort, wa.srpe, wa.srpe_per_trimp
            FROM workouts w
            LEFT JOIN workout_analytics wa ON wa.workout_id = w.id
            WHERE {' AND '.join(where)}
            ORDER BY w.start_at DESC
            LIMIT %s
            """,
            params,
        ).fetchall()

        types = [
            r["display_type"]
            for r in conn.execute(
                "SELECT DISTINCT display_type FROM workouts ORDER BY display_type ASC"
            ).fetchall()
        ]

    return {
        "start_date": start_d.isoformat(),
        "end_date": end_d.isoformat(),
        "activity_types": [localize_workout_type(t, lang) for t in types],
        "workouts": [{**w, "display_type": localize_workout_type(w["display_type"], lang)} for w in rows],
    }
