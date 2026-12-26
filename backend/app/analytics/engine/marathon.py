"""
src/marathon.py
───────────────
Marathon predictions from Daniels & Gilbert's VDOT model.

Two independent estimates:
  * Apple VO2Max → treated as a VDOT and converted with Daniels' race formula
    (`daniels_race_minutes`). Apple's watch estimate is not a true VDOT (it tends
    to over-estimate race fitness), so a personal time factor is applied -
    ideally derived automatically from a reference race (`calibrate_from_race`).
  * Run-based VDOT → HR-reserve ↔ VO2-reserve extrapolation from outdoor runs,
    also calibrated against the reference race.

Also provides:
  - tanaka_max_hr(age)        : max-HR formula for use in zone calculation
  - age_graded_pct(time, age) : WMA age-grading - how good is your time for your age?
"""

from __future__ import annotations

import math
from datetime import date
from typing import TYPE_CHECKING, Any, Optional

if TYPE_CHECKING:
    import pandas as pd


def _is_missing(val: Any) -> bool:
    if val is None:
        return True
    if isinstance(val, float):
        return math.isnan(val)
    if isinstance(val, (int, bool, str)):
        return False
    try:
        return math.isnan(float(val))
    except (TypeError, ValueError):
        return False

# Daniels' formula is only validated roughly within this VDOT range
_VDOT_MIN, _VDOT_MAX = 30.0, 85.0
MARATHON_M = 42195.0

STANDARD_RACE_DISTANCES_KM: dict[str, float] = {
    "run_5k": 5.0,
    "run_10k": 10.0,
    "run_half": 21.0975,
    "run_marathon": 42.195,
}

RACE_GOAL_KINDS: tuple[str, ...] = (
    "run_5k",
    "run_10k",
    "run_half",
    "run_marathon",
    "run_custom",
    "custom_event",
)

LEGACY_REMOVED_RACE_GOAL_KINDS: frozenset[str] = frozenset({
    "ironman_70_3",
    "ironman",
})

# ── WMA 2015 age-grading factors for road running ─────────────────────────────
# Source: World Masters Athletics open-standard tables (2015 edition)
# Factor = age-group WR / open WR.  1.0 = peak performance age (~27–28).
# Open WR references (male, female) in decimal minutes:
_WR_OPEN_BY_KM: dict[float, tuple[float, float]] = {
    5.0: (12.59, 14.00),
    10.0: (26.18, 28.90),
    21.0975: (57.52, 62.87),
    42.195: (120.58, 127.83),
}

_WMA_MALE: dict[int, float] = {
    20: 0.987, 25: 1.000, 30: 0.990, 35: 0.974,
    40: 0.953, 45: 0.928, 50: 0.900, 55: 0.869,
    60: 0.836, 65: 0.800, 70: 0.762, 75: 0.723, 80: 0.681,
}
_WMA_FEMALE: dict[int, float] = {
    20: 0.979, 25: 1.000, 30: 0.993, 35: 0.979,
    40: 0.957, 45: 0.929, 50: 0.897, 55: 0.862,
    60: 0.824, 65: 0.784, 70: 0.742, 75: 0.699, 80: 0.655,
}


# ── Public helpers ────────────────────────────────────────────────────────────

def tanaka_max_hr(age: int) -> int:
    """
    Tanaka formula: max HR = 208 − 0.7 × age.
    More accurate than 220−age, especially at 40+.
    Reference: Tanaka et al. (2001), JACC.
    """
    return round(208 - 0.7 * age)


def age_grade_factor(age: int, gender: str = "male") -> float:
    """Return WMA marathon age-grading factor via linear interpolation."""
    table = _WMA_FEMALE if gender.lower() == "female" else _WMA_MALE
    ages = sorted(table.keys())
    factors = [table[a] for a in ages]
    if age <= ages[0]:
        return float(factors[0])
    if age >= ages[-1]:
        return float(factors[-1])
    for i in range(len(ages) - 1):
        a0, a1 = ages[i], ages[i + 1]
        if a0 <= age <= a1:
            t = (age - a0) / (a1 - a0)
            return float(factors[i] + t * (factors[i + 1] - factors[i]))
    return float(factors[-1])


def _match_open_wr_min(distance_m: float, gender: str = "male") -> Optional[float]:
    dist_km = distance_m / 1000.0
    is_female = gender.lower() == "female"
    for std_km, (wr_m, wr_f) in _WR_OPEN_BY_KM.items():
        if abs(dist_km - std_km) <= 0.25:
            return wr_f if is_female else wr_m
    return None


def age_graded_pct(
    predicted_min: float,
    age: int,
    gender: str = "male",
    distance_m: float = MARATHON_M,
) -> Optional[float]:
    """
    World Masters Athletics age-graded performance percentage for standard
    road distances (5K / 10K / Half Marathon / Marathon).

    Returns None for non-standard distances where open WR tables are unavailable.
    """
    wr = _match_open_wr_min(distance_m, gender)
    if wr is None or predicted_min <= 0:
        return None
    factor = age_grade_factor(age, gender)
    age_group_standard = wr / factor
    return age_group_standard / predicted_min * 100


def resolve_active_race_goal(config: Optional[dict]) -> Optional[dict]:
    """Normalize `race_goal` (or migrate legacy `personal.marathon_goal`) into a resolved dict."""
    if not isinstance(config, dict):
        return None

    personal = config.get("personal") if isinstance(config.get("personal"), dict) else {}

    def _clean_time(raw) -> Optional[str]:
        if raw is None:
            return None
        s = str(raw).strip()
        if not s or s in ("0", "0:00", "0:00:00"):
            return None
        return s

    if "race_goal" in config:
        raw_rg = config.get("race_goal")
        if raw_rg is None or not isinstance(raw_rg, dict):
            return None
        kind = str(raw_rg.get("kind") or "run_marathon").strip()
        legacy_removed = kind in LEGACY_REMOVED_RACE_GOAL_KINDS
        if legacy_removed:
            kind = "custom_event"
        if kind not in RACE_GOAL_KINDS:
            return None
        name_raw = raw_rg.get("name")
        name = str(name_raw).strip()[:60] or None if name_raw is not None else None
        date_raw = raw_rg.get("race_date")
        race_date = str(date_raw).strip()[:10] or None if date_raw is not None else None
        target_time = _clean_time(raw_rg.get("target_time"))
        raw_dist = raw_rg.get("distance_km")
        try:
            distance_km = float(raw_dist) if raw_dist is not None and str(raw_dist).strip() != "" else None
        except (TypeError, ValueError):
            distance_km = None
        raw_hrs = raw_rg.get("weekly_hours_target")
        try:
            weekly_hours = float(raw_hrs) if raw_hrs is not None and str(raw_hrs).strip() != "" else None
        except (TypeError, ValueError):
            weekly_hours = None

        if kind in STANDARD_RACE_DISTANCES_KM:
            distance_km = STANDARD_RACE_DISTANCES_KM[kind]
            weekly_hours = None
            mode = "run_vdot"
            is_ultra = False
            is_triathlon = False
        elif kind == "run_custom":
            if distance_km is None or distance_km < 1.0:
                distance_km = 50.0
            is_ultra = distance_km > 42.2
            is_triathlon = False
            if is_ultra:
                target_time = None
                mode = "event_readiness"
            else:
                weekly_hours = None
                mode = "run_vdot"
        elif kind == "custom_event":
            is_triathlon = False
            if legacy_removed:
                distance_km = None
                target_time = None
                is_ultra = False
                mode = "event_readiness"
            elif distance_km is not None and 1.0 <= distance_km <= 42.2:
                is_ultra = False
                weekly_hours = None
                mode = "run_vdot"
            else:
                is_ultra = distance_km is not None and distance_km > 42.2
                target_time = None
                mode = "event_readiness"

        return {
            "kind": kind,
            "name": name,
            "distance_km": round(distance_km, 4) if distance_km is not None else None,
            "target_time": target_time,
            "race_date": race_date,
            "weekly_hours_target": round(weekly_hours, 1) if weekly_hours is not None else None,
            "mode": mode,
            "is_triathlon": is_triathlon,
            "is_ultra": is_ultra,
        }

    legacy_goal = _clean_time(personal.get("marathon_goal"))
    if not legacy_goal:
        return None
    return {
        "kind": "run_marathon",
        "name": None,
        "distance_km": 42.195,
        "target_time": legacy_goal,
        "race_date": None,
        "weekly_hours_target": None,
        "mode": "run_vdot",
        "is_triathlon": False,
        "is_ultra": False,
    }


def vdot_to_minutes(vo2max: float, distance_m: float = MARATHON_M) -> float:
    """Predicted race time (decimal minutes) for a VDOT / VO2Max via Daniels' formula."""
    return daniels_race_minutes(float(min(max(vo2max, _VDOT_MIN), _VDOT_MAX)), distance_m)


def minutes_to_hms(minutes: float) -> str:
    """Convert decimal minutes to 'H:MM:SS' string."""
    total_sec = int(round(minutes * 60))
    h = total_sec // 3600
    m = (total_sec % 3600) // 60
    s = total_sec % 60
    return f"{h}:{m:02d}:{s:02d}"


def goal_minutes(goal_str: str) -> float:
    """Parse 'H:MM:SS' goal string to decimal minutes."""
    parts = goal_str.split(":")
    if len(parts) == 3:
        return int(parts[0]) * 60 + int(parts[1]) + int(parts[2]) / 60
    if len(parts) == 2:
        return int(parts[0]) * 60 + int(parts[1])
    return float(parts[0])


def compute_vo2max_trend(
    df_health: pd.DataFrame,
    marathon_goal: Optional[str] = "3:10:00",
    age: int | None = None,
    gender: str = "male",
    calibration_factor: float = 1.0,
    distance_m: float = MARATHON_M,
) -> pd.DataFrame:
    """
    Extract VO2Max readings, de-duplicate by day, and compute predicted race
    times for `distance_m` and WMA age-graded performance percentage (for
    standard road distances: 5K, 10K, Half Marathon, Marathon).

    Parameters
    ----------
    calibration_factor : float (default 1.0)
        Personal *time* factor (actual_marathon_time / predicted_time), see
        `calibrate_from_race`. Accounts for individual running economy, fractional
        utilisation and Apple Watch's VO2Max estimation offset.

    Returns
    -------
    DataFrame with columns:
        date, vo2max, predicted_min, predicted_str, goal_min, gap_min,
        age_graded_pct (float, 0–100, only if age is provided)
    """
    import pandas as pd

    vo2 = (
        df_health[df_health["type"] == "VO2Max"][["date", "value_num"]]
        .dropna()
        .copy()
    )
    if vo2.empty:
        return pd.DataFrame(
            columns=["date", "vo2max", "predicted_min", "predicted_str",
                     "goal_min", "gap_min", "age_graded_pct"]
        )

    vo2["day"] = vo2["date"].dt.date
    vo2 = vo2.groupby("day")["value_num"].mean().reset_index()
    vo2.columns = ["date", "vo2max"]
    vo2["date"] = pd.to_datetime(vo2["date"])
    vo2 = vo2.sort_values("date").reset_index(drop=True)

    vo2["predicted_min"] = (
        vo2["vo2max"].apply(lambda v: vdot_to_minutes(v, distance_m)) * calibration_factor
    )
    vo2["predicted_str"] = vo2["predicted_min"].apply(minutes_to_hms)

    goal_clean = marathon_goal.strip() if isinstance(marathon_goal, str) else ""
    if goal_clean:
        goal_min = goal_minutes(goal_clean)
        vo2["goal_min"] = goal_min
        vo2["gap_min"] = vo2["predicted_min"] - goal_min   # negative = faster than goal
    else:
        vo2["goal_min"] = float("nan")
        vo2["gap_min"] = float("nan")

    if age is not None:
        vo2["age_graded_pct"] = vo2["predicted_min"].apply(
            lambda m: (
                val if (val := age_graded_pct(m, age, gender, distance_m=distance_m)) is not None else float("nan")
            )
        )
    else:
        vo2["age_graded_pct"] = float("nan")

    return vo2


# ── Run-based VDOT (independent of Apple's VO2Max estimate) ───────────────────

def daniels_vo2_cost(speed_m_per_min: float) -> float:
    """Oxygen cost of running (ml/kg/min) at a given speed - Daniels & Gilbert (1979)."""
    v = speed_m_per_min
    return -4.60 + 0.182258 * v + 0.000104 * v * v


def daniels_pct_max(duration_min: float) -> float:
    """Fraction of VO2max sustainable for a race of the given duration - Daniels & Gilbert."""
    t = duration_min
    return 0.8 + 0.1894393 * math.exp(-0.012778 * t) + 0.2989558 * math.exp(-0.1932605 * t)


def daniels_race_minutes(vdot: float, distance_m: float = 42195.0) -> float:
    """
    Race time (minutes) predicted by Daniels' VDOT formula - solves
    VO2(distance / t) / pct_max(t) = VDOT for t by bisection.
    (VDOT 50 → marathon ≈ 3:10:49, matching Daniels' published table.)
    """
    lo, hi = 2.0, max(60.0, 600.0 * distance_m / 42195.0 + 60.0)
    for _ in range(80):
        mid = (lo + hi) / 2
        if daniels_vo2_cost(distance_m / mid) / daniels_pct_max(mid) > vdot:
            lo = mid  # too fast for this VDOT → need more time
        else:
            hi = mid
    return (lo + hi) / 2


def run_vdot_from_hr(
    distance_km: float,
    duration_min: float,
    hr_avg: float,
    resting_hr: float,
    max_hr: float,
) -> Optional[float]:
    """
    Estimate VDOT from a sub-maximal run using the HR-reserve ↔ VO2-reserve relation
    (Swain & Leutholtz: %HRR ≈ %VO2R):

        VO2max ≈ (VO2_pace − 3.5) / %HRR + 3.5

    Returns None if inputs are missing or the effort is outside 50–95 % HRR
    (too easy → extrapolation is unreliable; too hard → not steady state).
    """
    vals = (distance_km, duration_min, hr_avg, resting_hr, max_hr)
    if any(_is_missing(v) for v in vals) or duration_min <= 0 or max_hr <= resting_hr:
        return None
    hrr = (hr_avg - resting_hr) / (max_hr - resting_hr)
    if not 0.5 <= hrr <= 0.95:
        return None
    speed = distance_km * 1000.0 / duration_min
    vo2 = daniels_vo2_cost(speed)
    if vo2 <= 3.5:
        return None
    return (vo2 - 3.5) / hrr + 3.5


def compute_run_vdot(
    df_workouts: pd.DataFrame,
    max_hr: float,
    df_rhr: Optional[pd.DataFrame] = None,
    end_date=None,
    window_days: int = 42,
    min_runs: int = 3,
    min_distance_km: float = 3.0,
    min_duration_min: float = 15.0,
    calibration_factor: float = 1.0,
    distance_m: float = MARATHON_M,
) -> Optional[dict]:
    """
    Median run-based VDOT over the last `window_days` days (outdoor runs with HR,
    ≥ min_distance_km and ≥ min_duration_min). Returns None with fewer than
    `min_runs` qualifying runs, else a dict:
        vdot, predicted_min, predicted_str, n_runs, window_start, window_end
    The marathon prediction uses Daniels' VDOT race formula (NOT the Apple-VO2Max
    table above). HR-based extrapolation from easy runs tends to under-estimate
    trained runners (cardiac drift, terrain); `calibration_factor` multiplies the
    VDOT, e.g. derived from a recent race result.
    """
    import numpy as np
    import pandas as pd
    from app.analytics.engine.training_load import resting_hr_for_days  # local import avoids a cycle

    if df_workouts is None or df_workouts.empty or "type" not in df_workouts.columns:
        return None
    runs = df_workouts[df_workouts["type"].astype(str).str.contains("Running", na=False)].copy()
    if runs.empty:
        return None
    if "indoor" in runs.columns:
        indoor = runs["indoor"].map(
            lambda v: str(v).strip().lower() in ("true", "1", "1.0") if pd.notna(v) else False
        ).astype(bool)
        runs = runs[~indoor]
    runs = runs.dropna(subset=["distance_km", "duration", "hr_avg"])
    runs = runs[(runs["distance_km"] >= min_distance_km) & (runs["duration"] >= min_duration_min)]
    if runs.empty:
        return None

    end = end_date or pd.to_datetime(runs["start"]).max().date()
    start = end - pd.Timedelta(days=window_days - 1)
    day = pd.to_datetime(runs["start"]).dt.date
    runs = runs[(day >= start) & (day <= end)]
    if runs.empty:
        return None

    rhr = resting_hr_for_days(runs["start"], df_rhr, default=55.0)
    vdots = [
        run_vdot_from_hr(r.distance_km, r.duration, r.hr_avg, rest, max_hr)
        for r, rest in zip(runs.itertuples(), rhr)
    ]
    vdots = [v for v in vdots if v is not None and 25 <= v <= 90]
    if len(vdots) < min_runs:
        return None

    vdot = float(np.median(vdots)) * calibration_factor
    pred = daniels_race_minutes(vdot, distance_m)
    return {
        "vdot": round(vdot, 1),
        "predicted_min": pred,
        "predicted_str": minutes_to_hms(pred),
        "distance_km": round(distance_m / 1000.0, 4),
        "n_runs": len(vdots),
        "window_start": start,
        "window_end": end,
    }


# ── Calibration against a reference race ─────────────────────────────────────

def race_vdot(race_min: float, distance_m: float = MARATHON_M) -> float:
    """VDOT implied by a race result - inverse of `daniels_race_minutes`."""
    return daniels_vo2_cost(distance_m / race_min) / daniels_pct_max(race_min)


def calibrate_from_race(
    df_health: pd.DataFrame,
    df_workouts: pd.DataFrame,
    race_date: date,
    race_time: str,
    distance_km: float = 42.195,
    max_hr: float = 195.0,
    df_rhr: Optional[pd.DataFrame] = None,
    vo2_window_days: int = 28,
    run_vdot_kwargs: Optional[dict] = None,
) -> dict:
    """
    Derive both personal calibration factors from a real race result.

    vo2max_time_factor : race_time / Daniels prediction from the median Apple VO2Max
                         over the `vo2_window_days` days up to the race (None if no data).
    run_vdot_factor    : race VDOT / uncalibrated run-based VDOT as of the race date
                         (None if not enough qualifying runs).
    """
    import pandas as pd

    race_date = pd.Timestamp(race_date).date()
    race_min = goal_minutes(str(race_time))
    distance_m = distance_km * 1000.0
    out = {"race_date": race_date, "race_min": race_min,
           "race_vdot": round(race_vdot(race_min, distance_m), 2),
           "vo2max_time_factor": None, "apple_vo2max": None, "run_vdot_factor": None}

    vo2 = df_health[df_health["type"] == "VO2Max"][["date", "value_num"]].dropna()
    d = vo2["date"].dt.date
    lo = race_date - pd.Timedelta(days=vo2_window_days - 1)
    win = vo2[(d >= lo) & (d <= race_date)]["value_num"]
    if not win.empty:
        apple = float(win.median())
        out["apple_vo2max"] = round(apple, 2)
        out["vo2max_time_factor"] = round(race_min / vdot_to_minutes(apple, distance_m), 4)

    rv = compute_run_vdot(df_workouts, max_hr=max_hr, df_rhr=df_rhr, end_date=race_date,
                          calibration_factor=1.0, **(run_vdot_kwargs or {}))
    if rv:
        out["run_vdot_factor"] = round(out["race_vdot"] / rv["vdot"], 4)
    return out
