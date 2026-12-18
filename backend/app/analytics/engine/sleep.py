"""
src/sleep.py
────────────
Per-night sleep summaries from Apple Health sleep-stage records.

Durations
---------
* Snapshots created by the current parser store each record's ``endDate`` →
  phase duration = end − start (exact).
* Legacy snapshots only store ``startDate`` → duration is estimated as the time
  until the next record starts (shift approach), capped to avoid overcounting.

Stage records are treated as one timeline: if two sources (e.g. iPhone + Watch)
report overlapping intervals, the overlap is counted once. ``InBed`` records are
kept separate (they overlap the stage records by design).

Sessions are grouped by 3-hour gaps. A session starting at or after noon belongs
to the *next* morning's calendar date (the wake-up day); a session starting before
noon belongs to that same morning's calendar date. Short daytime naps are ignored.

Sleep score (0–100) - goal-referenced, configurable in config.yaml:
    60 % × min(total_asleep / total_goal, 1)
  + 20 % × min(deep / deep_goal, 1)
  + 20 % × min(rem / rem_goal, 1)
"""

from __future__ import annotations

import numpy as np
import pandas as pd

# Phases to include in analysis (raw value strings from CSV)
_STAGE_PHASES = {"Deep", "Core", "REM", "Awake"}
_VALID_PHASES = _STAGE_PHASES | {"InBed"}

# Legacy (no endDate): cap for the last record in a session / any record
_MAX_LAST_PHASE_MIN = 60
_MAX_PHASE_MIN      = 240

# Session boundary: gap > N hours between consecutive records → new session
_SESSION_GAP_HOURS = 3

# A session starting at or after this hour belongs to the *next* calendar date (wake-up day)
_MORNING_CUTOFF_HOUR = 12

# Daytime sessions shorter than this are naps and are skipped
_NAP_START_HOURS = (9, 19)
_NAP_MAX_ASLEEP_MIN = 90

SLEEP_COLUMNS = [
    "night_date", "deep_min", "rem_min", "core_min", "awake_min", "inbed_min",
    "total_asleep_min", "sleep_score", "sleep_efficiency", "awake_events",
    "bedtime", "wake_time", "bedtime_hour", "bedtime_sd_min", "wake_sd_min",
    "sleep_regularity_min", "exact_durations",
]


def _label_night(dt: pd.Timestamp) -> pd.Timestamp | None:
    """Return the morning / wake-up calendar date for a session start time.

    A session starting at 22:00 on July 19 → labelled July 20 (morning wake-up date).
    A session starting at 01:30 on July 20 → labelled July 20 (same morning).
    """
    if dt is pd.NaT or pd.isna(dt):
        return None
    if dt.hour >= _MORNING_CUTOFF_HOUR:
        return (dt + pd.Timedelta(days=1)).normalize()
    return dt.normalize()


def _durations(sleep: pd.DataFrame) -> pd.Series:
    """Per-record duration (minutes) - exact when endDate exists, else estimated."""
    exact = (sleep["end"] - sleep["date"]).dt.total_seconds() / 60

    # Legacy estimate: time until next record in the same session
    raw_next = (sleep["date"].shift(-1) - sleep["date"]).dt.total_seconds() / 60
    last_in_session = sleep["session_id"].shift(-1) != sleep["session_id"]
    est = raw_next.where(~last_in_session, raw_next.clip(upper=_MAX_LAST_PHASE_MIN))
    est = est.fillna(_MAX_LAST_PHASE_MIN).clip(lower=0, upper=_MAX_PHASE_MIN)

    return exact.where(sleep["end"].notna(), est).clip(lower=0)


def _dedupe_overlaps(stages: pd.DataFrame) -> pd.DataFrame:
    """Clip overlapping stage intervals so each minute is counted once."""
    stages = stages.sort_values("date").copy()
    ends = stages["date"] + pd.to_timedelta(stages["duration_min"], unit="m")
    running_end = ends.cummax().shift(1)
    eff_start = stages["date"].where(
        running_end.isna() | (stages["date"] >= running_end), running_end
    )
    stages["duration_min"] = ((ends - eff_start).dt.total_seconds() / 60).clip(lower=0)
    return stages


def compute_sleep_sessions(
    df_health: pd.DataFrame,
    total_goal_min: float = 480,
    deep_goal_min: float = 60,
    rem_goal_min: float = 90,
) -> pd.DataFrame:
    """
    Given the full health DataFrame, compute per-night sleep summaries.

    Returns
    -------
    DataFrame with columns SLEEP_COLUMNS, sorted by night_date:
        night_date       – morning wake-up date the sleep powers (Timestamp, normalised)
        deep/rem/core/awake/inbed_min
        total_asleep_min – Deep + REM + Core
        sleep_score      – goal-referenced score 0–100 (see module docstring)
        sleep_efficiency – asleep / (asleep + awake) (%)
        awake_events     – number of Awake records (fragmentation)
        bedtime / wake_time / bedtime_hour
        exact_durations  – True if durations came from endDate
    """
    sleep = df_health[
        (df_health["type"] == "Sleep") &
        (df_health["value"].isin(_VALID_PHASES))
    ].copy()

    if sleep.empty:
        return pd.DataFrame(columns=SLEEP_COLUMNS)

    if "end" not in sleep.columns:
        sleep["end"] = pd.NaT
    sleep = sleep.sort_values("date").reset_index(drop=True)

    # ── Sessions & durations ──────────────────────────────────────────────────
    gaps = sleep["date"].diff() > pd.Timedelta(hours=_SESSION_GAP_HOURS)
    sleep["session_id"] = gaps.cumsum()
    sleep["duration_min"] = _durations(sleep)

    first_records = sleep.groupby("session_id")["date"].first()
    sleep["night_date"] = sleep["session_id"].map(first_records.map(_label_night))
    sleep = sleep.dropna(subset=["night_date"])

    rows = []
    for (night, sid), grp in sleep.groupby(["night_date", "session_id"]):
        stages = _dedupe_overlaps(grp[grp["value"].isin(_STAGE_PHASES)])
        by_phase = stages.groupby("value")["duration_min"].sum()
        deep  = float(by_phase.get("Deep", 0.0))
        rem   = float(by_phase.get("REM", 0.0))
        core  = float(by_phase.get("Core", 0.0))
        awake = float(by_phase.get("Awake", 0.0))
        inbed = float(grp.loc[grp["value"] == "InBed", "duration_min"].sum())
        asleep = deep + rem + core

        bedtime = grp["date"].iloc[0]
        ends = grp["date"] + pd.to_timedelta(grp["duration_min"], unit="m")
        wake = ends.max()

        if _NAP_START_HOURS[0] <= bedtime.hour < _NAP_START_HOURS[1] and asleep < _NAP_MAX_ASLEEP_MIN:
            continue

        rows.append({
            "night_date":       night,
            "deep_min":         deep,
            "rem_min":          rem,
            "core_min":         core,
            "awake_min":        awake,
            "inbed_min":        inbed,
            "total_asleep_min": asleep,
            "awake_events":     int((stages["value"] == "Awake").sum()),
            "bedtime":          bedtime,
            "wake_time":        wake,
            "bedtime_hour":     bedtime.hour + bedtime.minute / 60,
            "exact_durations":  bool(grp["end"].notna().all()),
        })

    if not rows:
        return pd.DataFrame(columns=SLEEP_COLUMNS)

    # Several sessions on the same night (e.g. woke up for 3h+) → sum them
    df = pd.DataFrame(rows)
    summary = df.groupby("night_date").agg({
        "deep_min": "sum", "rem_min": "sum", "core_min": "sum", "awake_min": "sum",
        "inbed_min": "sum", "total_asleep_min": "sum", "awake_events": "sum",
        "bedtime": "min", "wake_time": "max", "bedtime_hour": "first",
        "exact_durations": "all",
    }).reset_index()

    # ── Goal-referenced sleep score ───────────────────────────────────────────
    summary["sleep_score"] = 100 * (
        0.6 * (summary["total_asleep_min"] / total_goal_min).clip(upper=1) +
        0.2 * (summary["deep_min"] / deep_goal_min).clip(upper=1) +
        0.2 * (summary["rem_min"] / rem_goal_min).clip(upper=1)
    )

    # ── Sleep efficiency: asleep / (asleep + awake) ───────────────────────────
    denom = summary["total_asleep_min"] + summary["awake_min"]
    summary["sleep_efficiency"] = np.where(
        denom > 0, (summary["total_asleep_min"] / denom * 100).clip(0, 100), np.nan
    )

    # ── Sleep regularity (7-day rolling SD of bedtime & wake time, minutes) ──
    summary = summary.sort_values("night_date").reset_index(drop=True)
    # Centre bedtime around midnight so 23:30 (-30m) and 00:30 (+30m) are 60m apart
    bed_min = np.where(
        summary["bedtime_hour"] >= 12,
        (summary["bedtime_hour"] - 24.0) * 60.0,
        summary["bedtime_hour"] * 60.0,
    )
    wake_dt = pd.to_datetime(summary["wake_time"])
    wake_min = wake_dt.dt.hour * 60.0 + wake_dt.dt.minute
    idx = pd.to_datetime(summary["night_date"])
    summary["bedtime_sd_min"] = (
        pd.Series(bed_min, index=idx).rolling("7D", min_periods=4).std().round(0).to_numpy()
    )
    summary["wake_sd_min"] = (
        pd.Series(wake_min.to_numpy(dtype=float), index=idx).rolling("7D", min_periods=4).std().round(0).to_numpy()
    )
    summary["sleep_regularity_min"] = (
        (summary["bedtime_sd_min"] + summary["wake_sd_min"]) / 2.0
    ).round(0)

    return summary[SLEEP_COLUMNS]
