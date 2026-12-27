"""Shared constants and DuckDB query helpers for categorical & Stand Hour metrics."""

from __future__ import annotations

from datetime import date
from typing import Any, Optional, Sequence

STAND_HOUR_CODE = "HKCategoryTypeIdentifierAppleStandHour"
MENSTRUAL_FLOW_CODE = "HKCategoryTypeIdentifierMenstrualFlow"
SPECIAL_CATEGORY_CODES = frozenset(
    {
        "HKCategoryTypeIdentifierSleepAnalysis",
        "HKCategoryTypeIdentifierMindfulSession",
        STAND_HOUR_CODE,
    }
)

# Backwards-compatible internal aliases used inside routers
_STAND_HOUR_CODE = STAND_HOUR_CODE
_MENSTRUAL_FLOW_CODE = MENSTRUAL_FLOW_CODE
_SPECIAL_CATEGORY_CODES = SPECIAL_CATEGORY_CODES

_LOCAL_TS_EXPR = (
    "((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))"
)
_LOCAL_DAY_EXPR = f"{_LOCAL_TS_EXPR}::date"

# SQL equivalent of is_stood_stand_hour(): explicitly excludes 'idle' just like Python.
STAND_HOUR_STOOD_SQL = """(
    LOWER(COALESCE(value_text, '')) NOT LIKE '%idle%'
    AND (
        LOWER(COALESCE(value_text, '')) LIKE '%stood%'
        OR TRIM(COALESCE(value_text, '')) IN ('0', '0.0')
    )
)"""

# SQL equivalent of MenstrualFlow filtering & scoring used in metrics endpoints.
MENSTRUAL_FLOW_VALID_SQL = """(
    TRIM(COALESCE(value_text, '')) != ''
    AND LOWER(COALESCE(value_text, '')) NOT LIKE '%none%'
    AND LOWER(TRIM(COALESCE(value_text, ''))) NOT IN ('0', '0.0', 'false', 'no', 'no_flow')
)"""

MENSTRUAL_FLOW_SCORE_SQL = """CASE
    WHEN LOWER(COALESCE(value_text, '')) LIKE '%heavy%' THEN 3.0
    WHEN LOWER(COALESCE(value_text, '')) LIKE '%medium%' THEN 2.0
    ELSE 1.0
END"""


def _is_generic_category_metric(code: str) -> bool:
    return (
        code.startswith("HKCategoryTypeIdentifier")
        and code not in SPECIAL_CATEGORY_CODES
    )


def _is_stood_stand_hour(value_text: Any) -> bool:
    txt = str(value_text or "").strip().lower()
    if not txt or "idle" in txt:
        return False
    return "stood" in txt or txt in ("0", "0.0")


def _stand_hour_hs_may_be_newer(conn: Any, act_day: Optional[date]) -> bool:
    """Return True if raw health_samples may contain Stand Hour rows newer than act_day.

    Uses DuckDB's zone-map-friendly MAX(start_at) shifted by the max UTC offset (+14h)
    so we never miss a local-date rollover while skipping full scans when
    activity_summaries is already strictly up to date.
    """
    if act_day is None:
        return True
    row = conn.execute(
        """
        SELECT (MAX(start_at) AT TIME ZONE 'UTC' + INTERVAL '14 hours')::date AS d
        FROM health_samples
        WHERE start_at <= NOW() + INTERVAL '1 day'
        """
    ).fetchone()
    hs_max_day = row["d"] if row else None
    return hs_max_day is not None and hs_max_day > act_day


def query_stand_hour_activity_stats(conn: Any) -> Optional[dict[str, Any]]:
    """Return total_count, last_day, and latest_hours from activity_summaries."""
    return conn.execute(
        """
        SELECT
            COUNT(*)::bigint AS total_count,
            MAX(day) AS last_day,
            arg_max(stand_hours, day) AS latest_hours
        FROM activity_summaries
        WHERE stand_hours IS NOT NULL
          AND day <= CURRENT_DATE + 1
        """
    ).fetchone()


def query_stand_hour_activity_bounds(
    conn: Any,
) -> tuple[Optional[date], Optional[date]]:
    """Return (min_day, max_day) for non-null stand_hours in activity_summaries."""
    row = conn.execute(
        """
        SELECT MIN(day) AS min_day, MAX(day) AS max_day
        FROM activity_summaries
        WHERE stand_hours IS NOT NULL
          AND day <= CURRENT_DATE + 1
        """
    ).fetchone()
    if not row:
        return None, None
    return row["min_day"], row["max_day"]


def query_stand_hour_hs_bounds(conn: Any) -> tuple[Optional[date], Optional[date]]:
    """Return (min_day, max_day) for Stood Stand Hour rows in health_samples."""
    row = conn.execute(
        f"""
        SELECT
            MIN({_LOCAL_DAY_EXPR}) AS min_day,
            MAX({_LOCAL_DAY_EXPR}) AS max_day
        FROM health_samples
        WHERE metric_code = ?
          AND start_at <= NOW() + INTERVAL '1 day'
          AND {STAND_HOUR_STOOD_SQL}
        """,
        (STAND_HOUR_CODE,),
    ).fetchone()
    if not row:
        return None, None
    return row["min_day"], row["max_day"]


def query_stand_hour_latest_hs(conn: Any) -> Optional[dict[str, Any]]:
    """Return latest Stand Hour day, distinct Stood hours on that day, and total_days."""
    return conn.execute(
        f"""
        WITH by_day AS (
            SELECT
                {_LOCAL_DAY_EXPR} AS day,
                COUNT(DISTINCT date_trunc('hour', {_LOCAL_TS_EXPR}))::bigint AS stood_hours
            FROM health_samples
            WHERE metric_code = ?
              AND start_at <= NOW() + INTERVAL '1 day'
              AND {STAND_HOUR_STOOD_SQL}
            GROUP BY 1
        )
        SELECT
            COUNT(*)::bigint AS total_days,
            MAX(day) AS day,
            arg_max(stood_hours, day) AS stood_hours
        FROM by_day
        """,
        (STAND_HOUR_CODE,),
    ).fetchone()


def query_stand_hour_goal(conn: Any) -> float:
    """Return the latest configured stand_goal from activity_summaries (default 12.0)."""
    goal_row = conn.execute(
        """
        SELECT stand_goal
        FROM activity_summaries
        WHERE stand_goal IS NOT NULL
        ORDER BY day DESC
        LIMIT 1
        """
    ).fetchone()
    return (
        float(goal_row["stand_goal"])
        if goal_row and goal_row["stand_goal"] is not None
        else 12.0
    )


def query_stand_hour_daily_map(
    conn: Any, d_lo: date, d_hi: date
) -> dict[date, float]:
    """Aggregate Stand Hours per local day in DuckDB, overlaid by activity_summaries."""
    rows = conn.execute(
        f"""
        SELECT
            {_LOCAL_DAY_EXPR} AS day,
            LEAST(24.0, COUNT(DISTINCT date_trunc('hour', {_LOCAL_TS_EXPR}))::double) AS stood_hours
        FROM health_samples
        WHERE metric_code = ?
          AND start_at >= (?::TIMESTAMP - INTERVAL '1 day')
          AND start_at < (?::TIMESTAMP + INTERVAL '2 days')
          AND {_LOCAL_DAY_EXPR} BETWEEN ? AND ?
          AND {STAND_HOUR_STOOD_SQL}
        GROUP BY 1
        """,
        (STAND_HOUR_CODE, d_lo, d_hi, d_lo, d_hi),
    ).fetchall()
    day_map: dict[date, float] = {
        r["day"]: float(r["stood_hours"]) for r in rows if r["day"] is not None
    }
    act_rows = conn.execute(
        """
        SELECT day, stand_hours
        FROM activity_summaries
        WHERE stand_hours IS NOT NULL
          AND day BETWEEN ? AND ?
        """,
        (d_lo, d_hi),
    ).fetchall()
    for ar in act_rows:
        day_map[ar["day"]] = round(float(ar["stand_hours"]), 0)
    return day_map


def query_generic_category_daily_map(
    conn: Any, code: str, d_lo: date, d_hi: date
) -> dict[date, float]:
    """Aggregate generic HKCategory (or MenstrualFlow) counts/scores per local day in SQL."""
    if code == MENSTRUAL_FLOW_CODE:
        rows = conn.execute(
            f"""
            SELECT
                {_LOCAL_DAY_EXPR} AS day,
                MAX({MENSTRUAL_FLOW_SCORE_SQL}) AS val
            FROM health_samples
            WHERE metric_code = ?
              AND start_at >= (?::TIMESTAMP - INTERVAL '1 day')
              AND start_at < (?::TIMESTAMP + INTERVAL '2 days')
              AND {_LOCAL_DAY_EXPR} BETWEEN ? AND ?
              AND {MENSTRUAL_FLOW_VALID_SQL}
            GROUP BY 1
            """,
            (code, d_lo, d_hi, d_lo, d_hi),
        ).fetchall()
    else:
        rows = conn.execute(
            f"""
            SELECT
                {_LOCAL_DAY_EXPR} AS day,
                COUNT(*)::double AS val
            FROM health_samples
            WHERE metric_code = ?
              AND start_at >= (?::TIMESTAMP - INTERVAL '1 day')
              AND start_at < (?::TIMESTAMP + INTERVAL '2 days')
              AND {_LOCAL_DAY_EXPR} BETWEEN ? AND ?
            GROUP BY 1
            """,
            (code, d_lo, d_hi, d_lo, d_hi),
        ).fetchall()
    return {r["day"]: float(r["val"]) for r in rows if r["day"] is not None}


def query_category_hourly_1d(
    conn: Any, code: str, end_d: date
) -> list[dict[str, Any]]:
    """Aggregate 1D categorical / Stand Hour / MenstrualFlow rows by local hour in SQL."""
    if code == STAND_HOUR_CODE:
        rows = conn.execute(
            f"""
            SELECT
                date_trunc('hour', {_LOCAL_TS_EXPR}) AS t_local,
                1.0 AS val
            FROM health_samples
            WHERE metric_code = ?
              AND start_at >= (?::TIMESTAMP - INTERVAL '1 day')
              AND start_at < (?::TIMESTAMP + INTERVAL '2 days')
              AND {_LOCAL_DAY_EXPR} = ?
              AND {STAND_HOUR_STOOD_SQL}
            GROUP BY 1
            ORDER BY 1 ASC
            """,
            (code, end_d, end_d, end_d),
        ).fetchall()
    elif code == MENSTRUAL_FLOW_CODE:
        rows = conn.execute(
            f"""
            SELECT
                date_trunc('hour', {_LOCAL_TS_EXPR}) AS t_local,
                MAX({MENSTRUAL_FLOW_SCORE_SQL}) AS val
            FROM health_samples
            WHERE metric_code = ?
              AND start_at >= (?::TIMESTAMP - INTERVAL '1 day')
              AND start_at < (?::TIMESTAMP + INTERVAL '2 days')
              AND {_LOCAL_DAY_EXPR} = ?
              AND {MENSTRUAL_FLOW_VALID_SQL}
            GROUP BY 1
            ORDER BY 1 ASC
            """,
            (code, end_d, end_d, end_d),
        ).fetchall()
    else:
        rows = conn.execute(
            f"""
            SELECT
                date_trunc('hour', {_LOCAL_TS_EXPR}) AS t_local,
                COUNT(*)::double AS val
            FROM health_samples
            WHERE metric_code = ?
              AND start_at >= (?::TIMESTAMP - INTERVAL '1 day')
              AND start_at < (?::TIMESTAMP + INTERVAL '2 days')
              AND {_LOCAL_DAY_EXPR} = ?
            GROUP BY 1
            ORDER BY 1 ASC
            """,
            (code, end_d, end_d, end_d),
        ).fetchall()
    return rows


def query_generic_category_bounds(
    conn: Any, code: str
) -> tuple[Optional[date], Optional[date]]:
    """Return (min_day, max_day) for a generic HKCategory metric in health_samples."""
    row = conn.execute(
        f"""
        SELECT
            MIN({_LOCAL_DAY_EXPR}) AS min_day,
            MAX({_LOCAL_DAY_EXPR}) AS max_day
        FROM health_samples
        WHERE metric_code = ?
          AND start_at <= NOW() + INTERVAL '1 day'
        """,
        (code,),
    ).fetchone()
    if not row:
        return None, None
    return row["min_day"], row["max_day"]


def query_category_latest_day(conn: Any, code: str) -> Optional[dict[str, Any]]:
    """Return the latest local day and sample count for a categorical metric."""
    extra_filter = (
        f"AND {MENSTRUAL_FLOW_VALID_SQL}" if code == MENSTRUAL_FLOW_CODE else ""
    )
    return conn.execute(
        f"""
        SELECT
            {_LOCAL_DAY_EXPR} AS day,
            COUNT(*)::bigint AS sample_count
        FROM health_samples
        WHERE metric_code = ?
          AND start_at <= NOW() + INTERVAL '1 day'
          {extra_filter}
        GROUP BY 1
        ORDER BY 1 DESC
        LIMIT 1
        """,
        (code,),
    ).fetchone()


def query_category_and_stand_stats(
    conn: Any,
    generic_cat_codes: Sequence[str],
    *,
    include_stand_hs: bool,
) -> tuple[dict[str, dict[str, Any]], Optional[dict[str, Any]]]:
    """Scan health_samples once for non-sleep categorical stats and optional Stand Hour fallback.

    Avoids evaluating LIKE across millions of non-null numeric rows by matching
    known generic HKCategory codes via an IN hash-set instead of wildcard LIKE.
    """
    legacy_codes = list(generic_cat_codes)
    if include_stand_hs:
        legacy_codes.append(STAND_HOUR_CODE)

    params: list[Any] = []
    if legacy_codes:
        placeholders = ", ".join("?" for _ in legacy_codes)
        null_or_cat_clause = f"(value_num IS NULL OR metric_code IN ({placeholders}))"
        params.extend(legacy_codes)
    else:
        null_or_cat_clause = "value_num IS NULL"

    excluded_codes = [
        "HKCategoryTypeIdentifierSleepAnalysis",
        "HKCategoryTypeIdentifierMindfulSession",
    ]
    if not include_stand_hs:
        excluded_codes.append(STAND_HOUR_CODE)
    excl_placeholders = ", ".join("?" for _ in excluded_codes)
    params.extend(excluded_codes)

    if not include_stand_hs:
        rows = conn.execute(
            f"""
            SELECT
                metric_code,
                COUNT(*)::bigint AS total_count,
                MAX(start_at) AS last_at,
                MAX(start_at) AS start_at,
                arg_max(value_text, start_at) AS value_text
            FROM health_samples
            WHERE start_at <= NOW() + INTERVAL '1 day'
              AND {null_or_cat_clause}
              AND metric_code NOT IN ({excl_placeholders})
            GROUP BY metric_code
            """,
            params,
        ).fetchall()
        return {r["metric_code"]: r for r in rows}, None

    params.append(STAND_HOUR_CODE)
    rows = conn.execute(
        f"""
        WITH cat_rows AS MATERIALIZED (
            SELECT metric_code, start_at, value_text, tz_offset_min
            FROM health_samples
            WHERE start_at <= NOW() + INTERVAL '1 day'
              AND {null_or_cat_clause}
              AND metric_code NOT IN ({excl_placeholders})
        ),
        stand_by_day AS (
            SELECT
                {_LOCAL_DAY_EXPR} AS day,
                COUNT(DISTINCT date_trunc('hour', {_LOCAL_TS_EXPR}))::bigint AS stood_hours
            FROM cat_rows
            WHERE metric_code = ?
              AND {STAND_HOUR_STOOD_SQL}
            GROUP BY 1
        )
        SELECT
            metric_code,
            COUNT(*)::bigint AS total_count,
            MAX(start_at) AS last_at,
            MAX(start_at) AS start_at,
            arg_max(value_text, start_at) AS value_text,
            NULL::bigint AS stand_total_days,
            NULL::date AS stand_day,
            NULL::bigint AS stand_stood_hours
        FROM cat_rows
        WHERE metric_code != '{STAND_HOUR_CODE}'
        GROUP BY metric_code
        UNION ALL
        SELECT
            '{STAND_HOUR_CODE}' AS metric_code,
            0::bigint AS total_count,
            NULL::TIMESTAMPTZ AS last_at,
            NULL::TIMESTAMPTZ AS start_at,
            NULL::TEXT AS value_text,
            COUNT(*)::bigint AS stand_total_days,
            MAX(day) AS stand_day,
            arg_max(stood_hours, day) AS stand_stood_hours
        FROM stand_by_day
        """,
        params,
    ).fetchall()

    cat_map: dict[str, dict[str, Any]] = {}
    stand_hs_st: Optional[dict[str, Any]] = None
    for r in rows:
        if r["metric_code"] == STAND_HOUR_CODE:
            if r["stand_day"] is not None:
                stand_hs_st = {
                    "total_days": int(r["stand_total_days"] or 0),
                    "day": r["stand_day"],
                    "stood_hours": int(r["stand_stood_hours"] or 0),
                }
        else:
            cat_map[r["metric_code"]] = r
    return cat_map, stand_hs_st
