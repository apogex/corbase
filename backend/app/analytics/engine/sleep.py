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

from datetime import datetime
from typing import TYPE_CHECKING, Optional

if TYPE_CHECKING:
    import pandas as pd

# Phases to include in analysis (raw value strings from CSV)
STAGE_PHASES = frozenset({"Deep", "Core", "REM", "Awake", "Sleep"})
ASLEEP_PHASES = frozenset({"Deep", "Core", "REM", "Sleep"})
_STAGE_PHASES = STAGE_PHASES
_ASLEEP_PHASES = ASLEEP_PHASES
_VALID_PHASES = STAGE_PHASES | {"InBed"}

# Legacy (no endDate): cap for the last record in a session / any record
_MAX_LAST_PHASE_MIN = 60
_MAX_PHASE_MIN      = 240

# Session boundary: gap > N hours between consecutive records → new session
SESSION_GAP_HOURS = 3
_SESSION_GAP_HOURS = SESSION_GAP_HOURS

# A session starting at or after this hour belongs to the *next* calendar date (wake-up day)
MORNING_CUTOFF_HOUR = 12
_MORNING_CUTOFF_HOUR = MORNING_CUTOFF_HOUR

# Daytime nap classification window (09:00–19:00 local time)
NAP_START_HOUR = 9
NAP_END_HOUR = 19
NAP_MIN_ASLEEP_MIN = 15.0
NAP_MAX_ASLEEP_MIN = 180.0

SLEEP_COLUMNS = [
    "night_date", "deep_min", "rem_min", "core_min", "awake_min", "inbed_min",
    "nap_min", "total_asleep_min", "sleep_score", "sleep_efficiency", "awake_events",
    "bedtime", "wake_time", "bedtime_hour", "bedtime_sd_min", "wake_sd_min",
    "sleep_regularity_min", "exact_durations",
]


def classify_sleep_session(first_start_hour: int, asleep_min: float) -> str:
    """Return 'nap', 'main', or 'ignore' for a deduplicated sleep session."""
    in_day_window = NAP_START_HOUR <= first_start_hour < NAP_END_HOUR
    if in_day_window and asleep_min < NAP_MIN_ASLEEP_MIN:
        return "ignore"
    if in_day_window and asleep_min < NAP_MAX_ASLEEP_MIN:
        return "nap"
    return "main"


def _label_night(dt: pd.Timestamp) -> pd.Timestamp | None:
    """Return the morning / wake-up calendar date for a session start time.

    A session starting at 22:00 on July 19 → labelled July 20 (morning wake-up date).
    A session starting at 01:30 on July 20 → labelled July 20 (same morning).
    """
    import pandas as pd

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


def dedupe_overlaps(
    segments: list[tuple[datetime, datetime, str]],
) -> list[tuple[datetime, datetime, str, float]]:
    """Clip overlapping (start, end, stage) intervals so each minute is counted once."""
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


def _dedupe_overlaps(stages: pd.DataFrame) -> pd.DataFrame:
    """Clip overlapping stage intervals so each minute is counted once."""
    import pandas as pd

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
    Given the full health DataFrame, compute per-night sleep summaries plus
    daytime naps attributed to their calendar date.

    Main Sleep drives sleep_score, sleep_efficiency, bedtime/wake_time and
    regularity metrics; daytime naps (15–180 min starting in 09:00–19:00) are
    tracked separately in ``nap_min`` to offset Sleep Debt.
    """
    import numpy as np
    import pandas as pd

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

    main_rows = []
    nap_rows = []
    for _, grp in sleep.groupby("session_id"):
        stages = _dedupe_overlaps(grp[grp["value"].isin(_STAGE_PHASES)])
        by_phase = stages.groupby("value")["duration_min"].sum()
        deep   = float(by_phase.get("Deep", 0.0))
        rem    = float(by_phase.get("REM", 0.0))
        core   = float(by_phase.get("Core", 0.0))
        unspec = float(by_phase.get("Sleep", 0.0))
        awake  = float(by_phase.get("Awake", 0.0))
        inbed  = float(grp.loc[grp["value"] == "InBed", "duration_min"].sum())
        asleep = deep + rem + core + unspec

        bedtime = grp["date"].iloc[0]
        ends = grp["date"] + pd.to_timedelta(grp["duration_min"], unit="m")
        wake = ends.max()

        kind = classify_sleep_session(int(bedtime.hour), asleep)
        if kind == "ignore":
            continue
        if kind == "nap":
            nap_rows.append({
                "night_date": bedtime.normalize(),
                "nap_min": asleep,
            })
            continue

        night = _label_night(bedtime)
        if night is None:
            continue

        main_rows.append({
            "night_date":       night,
            "deep_min":         deep,
            "rem_min":          rem,
            "core_min":         core,
            "unspec_min":       unspec,
            "awake_min":        awake,
            "inbed_min":        inbed,
            "total_asleep_min": asleep,
            "awake_events":     int((stages["value"] == "Awake").sum()),
            "bedtime":          bedtime,
            "wake_time":        wake,
            "bedtime_hour":     bedtime.hour + bedtime.minute / 60,
            "exact_durations":  bool(grp["end"].notna().all()),
        })

    if not main_rows and not nap_rows:
        return pd.DataFrame(columns=SLEEP_COLUMNS)

    if main_rows:
        # Several main sessions on the same night (e.g. woke up for 3h+) → sum them
        df_main = pd.DataFrame(main_rows)
        summary = df_main.groupby("night_date").agg({
            "deep_min": "sum", "rem_min": "sum", "core_min": "sum", "unspec_min": "sum",
            "awake_min": "sum", "inbed_min": "sum", "total_asleep_min": "sum",
            "awake_events": "sum", "bedtime": "min", "wake_time": "max",
            "bedtime_hour": "first", "exact_durations": "all",
        }).reset_index()

        # ── Goal-referenced sleep score (stage-less fallback for Sleep-only nights) ──
        stage_score = 100 * (
            0.6 * (summary["total_asleep_min"] / total_goal_min).clip(upper=1) +
            0.2 * (summary["deep_min"] / deep_goal_min).clip(upper=1) +
            0.2 * (summary["rem_min"] / rem_goal_min).clip(upper=1)
        )
        stageless_mask = (
            (summary["deep_min"] == 0)
            & (summary["rem_min"] == 0)
            & (summary["core_min"] == 0)
            & (summary["unspec_min"] > 0)
        )
        stageless_score = 100 * (summary["total_asleep_min"] / total_goal_min).clip(upper=1)
        summary["sleep_score"] = np.where(stageless_mask, stageless_score, stage_score)

        # ── Sleep efficiency: asleep / (asleep + awake) ───────────────────────────
        denom = summary["total_asleep_min"] + summary["awake_min"]
        summary["sleep_efficiency"] = np.where(
            denom > 0, (summary["total_asleep_min"] / denom * 100).clip(0, 100), np.nan
        )

        # ── Sleep regularity (7-day rolling SD of bedtime & wake time, minutes) ──
        summary = summary.sort_values("night_date").reset_index(drop=True)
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
        summary = summary.drop(columns=["unspec_min"])
    else:
        summary = pd.DataFrame(columns=[c for c in SLEEP_COLUMNS if c != "nap_min"])

    if nap_rows:
        df_naps = pd.DataFrame(nap_rows).groupby("night_date", as_index=False)["nap_min"].sum()
        if summary.empty:
            merged = df_naps.copy()
            for col in SLEEP_COLUMNS:
                if col not in merged.columns:
                    merged[col] = np.nan
        else:
            merged = pd.merge(summary, df_naps, on="night_date", how="outer")
            has_main = merged["total_asleep_min"].notna()
            merged["nap_min"] = merged["nap_min"].where(
                merged["nap_min"].notna() | ~has_main, 0.0
            )
    else:
        merged = summary.copy()
        merged["nap_min"] = 0.0

    merged = merged.sort_values("night_date").reset_index(drop=True)
    return merged[SLEEP_COLUMNS]
