"""Sleep Rhythm, Sleep Debt, and per-night hypnogram endpoints."""

from __future__ import annotations

import math
from datetime import date, datetime, time, timedelta
from typing import Any, Optional

from fastapi import APIRouter, Query

from app.analytics.engine.helpers import load_config
from app.analytics.engine.sleep import (
    _ASLEEP_PHASES,
    _MORNING_CUTOFF_HOUR,
    _SESSION_GAP_HOURS,
    _STAGE_PHASES,
    classify_sleep_session,
)
from app.db import get_ro_pool
from app.storage import get_athlete_config_path

router = APIRouter(prefix="/api", tags=["sleep"])

_SESSION_GAP = timedelta(hours=_SESSION_GAP_HOURS)


def _read_sleep_goal_min() -> int:
    try:
        cfg = load_config(str(get_athlete_config_path()))
        raw = (cfg.get("personal") or {}).get("total_sleep_goal_min", 480)
        val = int(round(float(raw)))
        return max(180, min(720, val))
    except Exception:
        return 480


def _to_naive_local(dt: Any) -> Optional[datetime]:
    if dt is None:
        return None
    if isinstance(dt, datetime):
        return dt.replace(tzinfo=None)
    return None


def _hours_from_anchor(dt: datetime, night_day: date) -> float:
    anchor = datetime.combine(night_day - timedelta(days=1), time.min)
    return (dt - anchor).total_seconds() / 3600.0


def _dedupe_intervals(
    segments: list[tuple[datetime, datetime, str]],
) -> list[tuple[datetime, datetime, str, float]]:
    """Clip overlapping stage intervals so each minute is counted once."""
    ordered = sorted(segments, key=lambda item: (item[0], item[1]))
    out: list[tuple[datetime, datetime, str, float]] = []
    running_end: Optional[datetime] = None
    for s_start, s_end, stage in ordered:
        if s_end <= s_start:
            continue
        eff_start = s_start if running_end is None or s_start >= running_end else running_end
        if s_end <= eff_start:
            continue
        dur_min = (s_end - eff_start).total_seconds() / 60.0
        if dur_min < 0.05:
            continue
        out.append((eff_start, s_end, stage, dur_min))
        running_end = s_end
    return out


def filter_main_sleep_segments(
    raw_segments: list[dict[str, Any]],
    target_day: date,
) -> list[dict[str, Any]]:
    """Keep only raw segment rows belonging to Main Sleep nights labelled `target_day`."""
    valid: list[tuple[datetime, datetime, str, dict[str, Any]]] = []
    for row in raw_segments:
        s_start = _to_naive_local(row.get("start_local"))
        s_end = _to_naive_local(row.get("end_local"))
        stage = str(row.get("stage") or "")
        if s_start is None or s_end is None or stage not in _STAGE_PHASES or s_end <= s_start:
            continue
        valid.append((s_start, s_end, stage, row))

    if not valid:
        return []

    valid.sort(key=lambda item: (item[0], item[1]))

    sessions: list[list[tuple[datetime, datetime, str, dict[str, Any]]]] = []
    current_session: list[tuple[datetime, datetime, str, dict[str, Any]]] = []
    session_max_end: Optional[datetime] = None

    for item in valid:
        s_start, s_end, _, _ = item
        if current_session and session_max_end is not None and (s_start - session_max_end) > _SESSION_GAP:
            sessions.append(current_session)
            current_session = [item]
            session_max_end = s_end
        else:
            current_session.append(item)
            session_max_end = s_end if session_max_end is None or s_end > session_max_end else session_max_end
    if current_session:
        sessions.append(current_session)

    kept: list[tuple[datetime, datetime, dict[str, Any]]] = []
    for sess in sessions:
        first_start = sess[0][0]
        deduped = _dedupe_intervals([(st, en, stage) for st, en, stage, _ in sess])
        if not deduped:
            continue
        asleep_min = sum(dur for _, _, st, dur in deduped if st in _ASLEEP_PHASES)
        if classify_sleep_session(first_start.hour, asleep_min) != "main":
            continue
        night_day = (
            (first_start + timedelta(days=1)).date()
            if first_start.hour >= _MORNING_CUTOFF_HOUR
            else first_start.date()
        )
        if night_day == target_day:
            kept.extend((st, en, row) for st, en, _, row in sess)

    kept.sort(key=lambda item: (item[0], item[1]))
    return [row for _, _, row in kept]


def _build_night_segments(
    raw_segments: list[dict[str, Any]],
    start_d: date,
    end_d: date,
) -> tuple[dict[date, list[dict[str, Any]]], dict[date, list[dict[str, Any]]]]:
    """Group raw local sleep segments into wake-up main nights and same-day naps."""
    cleaned: list[tuple[datetime, datetime, str]] = []
    for row in raw_segments:
        s_start = _to_naive_local(row.get("start_local"))
        s_end = _to_naive_local(row.get("end_local"))
        stage = str(row.get("stage") or "")
        if s_start is None or s_end is None or stage not in _STAGE_PHASES or s_end <= s_start:
            continue
        cleaned.append((s_start, s_end, stage))

    if not cleaned:
        return {}, {}

    cleaned.sort(key=lambda item: (item[0], item[1]))

    sessions: list[list[tuple[datetime, datetime, str]]] = []
    current_session: list[tuple[datetime, datetime, str]] = []
    session_max_end: Optional[datetime] = None

    for seg in cleaned:
        s_start, s_end, _ = seg
        if current_session and session_max_end is not None and (s_start - session_max_end) > _SESSION_GAP:
            sessions.append(current_session)
            current_session = [seg]
            session_max_end = s_end
        else:
            current_session.append(seg)
            session_max_end = s_end if session_max_end is None or s_end > session_max_end else session_max_end
    if current_session:
        sessions.append(current_session)

    raw_by_night: dict[date, list[tuple[datetime, datetime, str]]] = {}
    naps_by_day: dict[date, list[dict[str, Any]]] = {}
    for sess in sessions:
        first_start = sess[0][0]
        deduped = _dedupe_intervals(sess)
        if not deduped:
            continue
        asleep_min = sum(dur for _, _, st, dur in deduped if st in _ASLEEP_PHASES)
        kind = classify_sleep_session(first_start.hour, asleep_min)
        if kind == "ignore":
            continue
        if kind == "nap":
            nap_day = first_start.date()
            if start_d <= nap_day <= end_d:
                last_end = max(en_dt for _, en_dt, _, _ in deduped)
                naps_by_day.setdefault(nap_day, []).append(
                    {
                        "start_local": first_start.strftime("%H:%M"),
                        "end_local": last_end.strftime("%H:%M"),
                        "start_h": round(
                            first_start.hour + first_start.minute / 60.0 + first_start.second / 3600.0,
                            4,
                        ),
                        "end_h": round(
                            last_end.hour + last_end.minute / 60.0 + last_end.second / 3600.0,
                            4,
                        ),
                        "duration_min": round(asleep_min, 1),
                    }
                )
            continue
        night_day = (
            (first_start + timedelta(days=1)).date()
            if first_start.hour >= _MORNING_CUTOFF_HOUR
            else first_start.date()
        )
        if start_d <= night_day <= end_d:
            raw_by_night.setdefault(night_day, []).extend(
                (st_dt, en_dt, stage) for st_dt, en_dt, stage, _ in deduped
            )

    result: dict[date, list[dict[str, Any]]] = {}
    for night_day, segs in raw_by_night.items():
        merged = _dedupe_intervals(segs)
        result[night_day] = [
            {
                "start_h": round(_hours_from_anchor(st_dt, night_day), 4),
                "end_h": round(_hours_from_anchor(en_dt, night_day), 4),
                "stage": stage,
                "duration_min": round(dur_min, 1),
            }
            for st_dt, en_dt, stage, dur_min in merged
        ]
    for nap_day in naps_by_day:
        naps_by_day[nap_day].sort(key=lambda item: item["start_h"])
    return result, naps_by_day


def _bucket_avg(items: list[dict[str, Any]]) -> Optional[dict[str, Any]]:
    if not items:
        return None
    beds = [float(n["bed_h"]) for n in items if n.get("bed_h") is not None]
    wakes = [float(n["wake_h"]) for n in items if n.get("wake_h") is not None]
    mids = [float(n["midpoint_h"]) for n in items if n.get("midpoint_h") is not None]
    durs = [float(n["asleep_min"]) for n in items if n.get("asleep_min") is not None]
    return {
        "count": len(items),
        "bed_h": round(sum(beds) / len(beds), 3) if beds else None,
        "wake_h": round(sum(wakes) / len(wakes), 3) if wakes else None,
        "midpoint_h": round(sum(mids) / len(mids), 3) if mids else None,
        "asleep_min": round(sum(durs) / len(durs), 1) if durs else None,
    }


def _compute_rhythm_summary(
    nights: list[dict[str, Any]],
    goal_min: int,
    window_days: int,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Compute summary KPIs and chronological cumulative debt series over recorded nights."""
    recorded = [n for n in nights if n.get("has_data")]
    chron = list(reversed(recorded))

    bal = 0.0
    debt_series: list[dict[str, Any]] = []
    for n in chron:
        asleep = float(n.get("asleep_min") or 0.0)
        nap_min = float(n.get("nap_min") or 0.0)
        effective_asleep = asleep + nap_min
        delta = effective_asleep - float(goal_min)
        bal += delta
        debt_series.append(
            {
                "day": n["day"],
                "asleep_min": round(asleep, 1),
                "nap_min": round(nap_min, 1),
                "total_asleep_min": round(effective_asleep, 1),
                "delta_min": round(delta, 1),
                "cumulative_min": round(bal, 1),
            }
        )

    beds = [float(n["bed_h"]) for n in recorded if n.get("bed_h") is not None]
    wakes = [float(n["wake_h"]) for n in recorded if n.get("wake_h") is not None]
    mids = [float(n["midpoint_h"]) for n in recorded if n.get("midpoint_h") is not None]
    durs = [float(n["asleep_min"]) for n in recorded if n.get("asleep_min") is not None]
    effs = [float(n["efficiency_pct"]) for n in recorded if n.get("efficiency_pct") is not None]

    avg_bed = (sum(beds) / len(beds)) if beds else None
    avg_wake = (sum(wakes) / len(wakes)) if wakes else None
    avg_mid = (sum(mids) / len(mids)) if mids else None

    bed_sd_min: Optional[int] = None
    if beds and avg_bed is not None:
        bed_var = sum((b - avg_bed) ** 2 for b in beds) / len(beds)
        bed_sd_min = int(round(math.sqrt(bed_var) * 60.0))

    wake_sd_min: Optional[int] = None
    if wakes and avg_wake is not None:
        wake_var = sum((w - avg_wake) ** 2 for w in wakes) / len(wakes)
        wake_sd_min = int(round(math.sqrt(wake_var) * 60.0))

    consistency_score: Optional[int] = None
    if bed_sd_min is not None:
        consistency_score = max(0, min(100, int(round(100.0 - bed_sd_min * 0.7))))

    wkday_items = [n for n in recorded if not n.get("is_weekend") and n.get("midpoint_h") is not None]
    wknd_items = [n for n in recorded if n.get("is_weekend") and n.get("midpoint_h") is not None]
    weekday_avg = _bucket_avg(wkday_items)
    weekend_avg = _bucket_avg(wknd_items)

    social_jetlag_min: Optional[int] = None
    if (
        weekday_avg is not None
        and weekend_avg is not None
        and weekday_avg.get("midpoint_h") is not None
        and weekend_avg.get("midpoint_h") is not None
    ):
        social_jetlag_min = int(round((weekend_avg["midpoint_h"] - weekday_avg["midpoint_h"]) * 60.0))

    total_nap_min = round(sum(float(n.get("nap_min") or 0.0) for n in recorded), 1)
    nap_days = sum(1 for n in recorded if float(n.get("nap_min") or 0.0) > 0)

    summary = {
        "window_days": window_days,
        "recorded_nights": len(recorded),
        "cumulative_debt_min": round(bal, 1),
        "total_nap_min": total_nap_min,
        "nap_days": nap_days,
        "avg_asleep_min": round(sum(durs) / len(durs), 1) if durs else None,
        "avg_efficiency_pct": round(sum(effs) / len(effs), 1) if effs else None,
        "avg_bed_h": round(avg_bed, 3) if avg_bed is not None else None,
        "avg_wake_h": round(avg_wake, 3) if avg_wake is not None else None,
        "avg_midpoint_h": round(avg_mid, 3) if avg_mid is not None else None,
        "bedtime_sd_min": bed_sd_min,
        "wake_sd_min": wake_sd_min,
        "consistency_score": consistency_score,
        "social_jetlag_min": social_jetlag_min,
        "weekday_avg": weekday_avg,
        "weekend_avg": weekend_avg,
    }
    return summary, debt_series


@router.get("/sleep/rhythm")
def get_sleep_rhythm(
    days: int = Query(default=14, ge=7, le=90),
    end: Optional[date] = Query(default=None),
    goal_min: Optional[int] = Query(default=None, ge=180, le=720),
) -> dict[str, Any]:
    """Return Sleep Rhythm timeline, stage segments, social jetlag, and sleep debt curve."""
    config_goal_min = _read_sleep_goal_min()
    effective_goal_min = goal_min if goal_min is not None else config_goal_min
    pool = get_ro_pool()

    with pool.connection() as conn:
        max_row = conn.execute(
            """
            SELECT MAX(day) AS d
            FROM daily_analytics
            WHERE sleep_total_min IS NOT NULL AND sleep_total_min > 0
            """
        ).fetchone()
        max_end_d: Optional[date] = max_row["d"] if max_row else None
        if max_end_d is None:
            fallback_row = conn.execute("SELECT MAX(day) AS d FROM daily_analytics").fetchone()
            max_end_d = fallback_row["d"] if fallback_row else None

        if max_end_d is None:
            empty_summary, empty_debt = _compute_rhythm_summary([], effective_goal_min, days)
            return {
                "has_data": False,
                "days": days,
                "start_date": None,
                "end_date": None,
                "max_end_date": None,
                "config_goal_min": config_goal_min,
                "goal_min": effective_goal_min,
                "nights": [],
                "debt_series": empty_debt,
                "summary": empty_summary,
            }

        end_d = min(end, max_end_d) if end else max_end_d
        start_d = end_d - timedelta(days=days - 1)

        daily_rows = conn.execute(
            """
            SELECT
                day, sleep_total_min, sleep_deep_min, sleep_core_min, sleep_rem_min,
                sleep_awake_min, sleep_inbed_min, sleep_nap_min, sleep_score, sleep_efficiency,
                sleep_bedtime, sleep_wake_time, sleep_bedtime_sd_min, sleep_wake_sd_min,
                sleep_regularity_min, hrv_overnight, rhr, recovery_score
            FROM daily_analytics
            WHERE day BETWEEN ? AND ?
            ORDER BY day ASC
            """,
            (start_d, end_d),
        ).fetchall()

        win_start = datetime.combine(start_d - timedelta(days=1), time(12, 0))
        win_end = datetime.combine(end_d, time(23, 59, 59))
        raw_segs = conn.execute(
            """
            SELECT
                (start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)) AS start_local,
                (end_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)) AS end_local,
                stage
            FROM sleep_segments
            WHERE start_at >= (?::TIMESTAMP - INTERVAL '1 day')
              AND start_at < (?::TIMESTAMP + INTERVAL '1 day')
              AND ((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT))) BETWEEN ? AND ?
              AND stage IN ('Deep', 'Core', 'REM', 'Awake', 'Sleep')
            ORDER BY start_local ASC, end_local ASC
            """,
            (win_start, win_end, win_start, win_end),
        ).fetchall()

    daily_map: dict[date, dict[str, Any]] = {r["day"]: r for r in daily_rows}
    segs_by_night, naps_by_day = _build_night_segments(raw_segs, start_d, end_d)

    nights: list[dict[str, Any]] = []
    for offset in range(days):
        d = end_d - timedelta(days=offset)
        dr = daily_map.get(d)
        segs = segs_by_night.get(d, [])
        day_naps = naps_by_day.get(d, [])
        daily_nap = (
            float(dr["sleep_nap_min"])
            if dr and dr.get("sleep_nap_min") is not None
            else 0.0
        )
        nap_min = (
            round(sum(float(item["duration_min"]) for item in day_naps), 1)
            if day_naps
            else round(max(0.0, daily_nap), 1)
        )
        has_nap = bool(nap_min > 0 or day_naps)

        daily_asleep = (
            float(dr["sleep_total_min"])
            if dr and dr.get("sleep_total_min") is not None
            else None
        )
        has_data = bool((daily_asleep is not None and daily_asleep > 0) or segs)

        hrv_ms = round(float(dr["hrv_overnight"]), 1) if dr and dr.get("hrv_overnight") is not None else None
        rhr_bpm = round(float(dr["rhr"]), 1) if dr and dr.get("rhr") is not None else None
        recovery_score = (
            round(float(dr["recovery_score"]), 1)
            if dr and dr.get("recovery_score") is not None
            else None
        )

        if not has_data:
            nights.append(
                {
                    "day": d.isoformat(),
                    "weekday": d.weekday(),
                    "is_weekend": d.weekday() in (5, 6),
                    "has_data": False,
                    "bed_h": None,
                    "wake_h": None,
                    "midpoint_h": None,
                    "asleep_min": None,
                    "deep_min": None,
                    "core_min": None,
                    "rem_min": None,
                    "awake_min": None,
                    "efficiency_pct": None,
                    "sleep_score": None,
                    "hrv_ms": hrv_ms,
                    "rhr_bpm": rhr_bpm,
                    "recovery_score": recovery_score,
                    "segments": [],
                    "nap_min": nap_min,
                    "naps": day_naps,
                    "has_nap": has_nap,
                }
            )
            continue

        bed_h: Optional[float] = None
        wake_h: Optional[float] = None
        if segs:
            bed_h = round(float(segs[0]["start_h"]), 4)
            wake_h = round(float(segs[-1]["end_h"]), 4)
        elif dr is not None:
            bed_dt = _to_naive_local(dr.get("sleep_bedtime"))
            wake_dt = _to_naive_local(dr.get("sleep_wake_time"))
            if bed_dt is not None:
                bed_h = round(_hours_from_anchor(bed_dt, d), 4)
            if wake_dt is not None:
                wake_h = round(_hours_from_anchor(wake_dt, d), 4)

        midpoint_h = (
            round((bed_h + wake_h) / 2.0, 4)
            if bed_h is not None and wake_h is not None
            else None
        )

        seg_deep = sum(float(s["duration_min"]) for s in segs if s["stage"] == "Deep")
        seg_core = sum(float(s["duration_min"]) for s in segs if s["stage"] == "Core")
        seg_rem = sum(float(s["duration_min"]) for s in segs if s["stage"] == "REM")
        seg_awake = sum(float(s["duration_min"]) for s in segs if s["stage"] == "Awake")
        seg_unspec = sum(float(s["duration_min"]) for s in segs if s["stage"] == "Sleep")
        seg_asleep = seg_deep + seg_core + seg_rem + seg_unspec

        asleep_min = round(daily_asleep, 1) if daily_asleep is not None else round(seg_asleep, 1)
        deep_min = (
            round(float(dr["sleep_deep_min"]), 1)
            if dr and dr.get("sleep_deep_min") is not None
            else round(seg_deep, 1)
        )
        core_min = (
            round(float(dr["sleep_core_min"]), 1)
            if dr and dr.get("sleep_core_min") is not None
            else round(seg_core, 1)
        )
        rem_min = (
            round(float(dr["sleep_rem_min"]), 1)
            if dr and dr.get("sleep_rem_min") is not None
            else round(seg_rem, 1)
        )
        awake_min = (
            round(float(dr["sleep_awake_min"]), 1)
            if dr and dr.get("sleep_awake_min") is not None
            else round(seg_awake, 1)
        )

        eff_pct: Optional[float] = None
        if dr and dr.get("sleep_efficiency") is not None:
            eff_pct = round(float(dr["sleep_efficiency"]), 1)
        elif asleep_min + awake_min > 0:
            eff_pct = round((asleep_min / (asleep_min + awake_min)) * 100.0, 1)

        sleep_score = (
            round(float(dr["sleep_score"]), 1)
            if dr and dr.get("sleep_score") is not None
            else None
        )

        nights.append(
            {
                "day": d.isoformat(),
                "weekday": d.weekday(),
                "is_weekend": d.weekday() in (5, 6),
                "has_data": True,
                "bed_h": bed_h,
                "wake_h": wake_h,
                "midpoint_h": midpoint_h,
                "asleep_min": asleep_min,
                "deep_min": deep_min,
                "core_min": core_min,
                "rem_min": rem_min,
                "awake_min": awake_min,
                "efficiency_pct": eff_pct,
                "sleep_score": sleep_score,
                "hrv_ms": hrv_ms,
                "rhr_bpm": rhr_bpm,
                "recovery_score": recovery_score,
                "segments": segs,
                "nap_min": nap_min,
                "naps": day_naps,
                "has_nap": has_nap,
            }
        )

    summary, debt_series = _compute_rhythm_summary(nights, effective_goal_min, days)
    return {
        "has_data": summary["recorded_nights"] > 0,
        "days": days,
        "start_date": start_d.isoformat(),
        "end_date": end_d.isoformat(),
        "max_end_date": max_end_d.isoformat(),
        "config_goal_min": config_goal_min,
        "goal_min": effective_goal_min,
        "nights": nights,
        "debt_series": debt_series,
        "summary": summary,
    }


@router.get("/sleep/{day}")
def get_sleep_night(day: date) -> dict[str, Any]:
    pool = get_ro_pool()
    win_start = datetime.combine(day - timedelta(days=1), time(12, 0))
    win_end = datetime.combine(day, time(14, 0))
    with pool.connection() as conn:
        segs = conn.execute(
            """
            SELECT
                (start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)) AS start_local,
                (end_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)) AS end_local,
                stage, source_name
            FROM sleep_segments
            WHERE start_at >= (?::TIMESTAMP - INTERVAL '1 day')
              AND start_at < (?::TIMESTAMP + INTERVAL '1 day')
              AND ((start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT))) BETWEEN ? AND ?
            ORDER BY start_local ASC
            """,
            (win_start, win_end, win_start, win_end),
        ).fetchall()
        summary = conn.execute(
            "SELECT * FROM daily_analytics WHERE day = ?",
            (day,),
        ).fetchone()
    segs = filter_main_sleep_segments(segs, day)
    return {
        "day": day.isoformat(),
        "summary": summary,
        "segments": [
            {
                "start": s["start_local"].isoformat(),
                "end": s["end_local"].isoformat(),
                "stage": s["stage"],
                "duration_min": round((s["end_local"] - s["start_local"]).total_seconds() / 60.0, 1),
                "source": s["source_name"],
            }
            for s in segs
        ],
    }
