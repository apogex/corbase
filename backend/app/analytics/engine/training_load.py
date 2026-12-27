"""
src/training_load.py
────────────────────
Training Load (TRIMP), Fitness-Fatigue (Banister model), EWMA ACWR, and Weekly Forecast.

Key concepts:
1. Session TRIMP (Banister Heart Rate TRIMP):
   TRIMP = duration_min * delta_HR * 0.64 * exp(1.92 * delta_HR)  [male formula]
   where delta_HR = (HR_avg - HR_rest) / (HR_max - HR_rest)
   Fallback if HR unavailable: duration_min * factor (calibrated to approximate TRIMP).

2. Fitness-Fatigue Model (Banister):
   CTL (Chronic Training Load / Fitness): EWMA with time constant = 42 days.
   ATL (Acute Training Load / Fatigue):   EWMA with time constant = 7 days.
   TSB (Training Stress Balance / Form):  TSB = CTL - ATL

3. EWMA ACWR:
   ACWR = ATL / CTL (with safe handling of low baseline / zeroes / gaps).
   Both EWMAs are seeded with the mean load of the first 4 weeks (cold start).

4. Weekly Forecast & Budget:
   Projects forward CTL, ATL, TSB, and ACWR for the next 7 days given hypothetical
   training load scenarios, and computes the safe TRIMP budget for the upcoming week
   that keeps ACWR within optimal bounds [0.8 - 1.3].
"""

from __future__ import annotations

import math
from datetime import date, timedelta
from collections import deque
from typing import TYPE_CHECKING, Any, Dict, Iterable, List, Optional, Sequence, Tuple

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


def compute_session_trimp(
    duration_min: float,
    hr_avg: Optional[float],
    resting_hr: float = 55.0,
    max_hr: float = 195.0,
    gender: str = "male",
    activity_type: str = "",
    intensity_map: Optional[dict] = None,
) -> Tuple[float, str]:
    """
    Compute training impulse (TRIMP) for a single workout session.
    Returns (trimp_value, calculation_method).
    """
    if _is_missing(duration_min) or duration_min <= 0:
        return 0.0, "none"

    if not _is_missing(hr_avg) and hr_avg > resting_hr:
        delta_hr = (hr_avg - resting_hr) / (max_hr - resting_hr)
        delta_hr = min(max(delta_hr, 0.0), 1.0)
        # Banister TRIMP exponential weighting
        exp_k = 1.92 if gender.lower() == "male" else 1.67
        b_k = 0.64 if gender.lower() == "male" else 0.86
        trimp = duration_min * delta_hr * b_k * math.exp(exp_k * delta_hr)
        return float(round(trimp, 1)), "heart_rate"

    # Fallback to duration * activity factor (scaled to approximate TRIMP)
    factor = 1.0
    if intensity_map:
        clean_type = activity_type.replace("HKWorkoutActivityType", "")
        factor = intensity_map.get(activity_type, intensity_map.get(clean_type, intensity_map.get("default", 1.0)))
    
    # Standard aerobic session at Zone 2 (~70% HRmax, delta_HR ~ 0.5) gives TRIMP ~ duration * 0.83
    trimp = duration_min * factor * 0.85
    return float(round(trimp, 1)), "duration_factor"


def resting_hr_for_days(
    days: pd.Series,
    df_rhr: Optional[pd.DataFrame],
    default: float = 55.0,
) -> List[float]:
    """
    For each date in `days`, return the resting HR in effect on that day: the most recent
    rolling RHR baseline (falling back to the daily RHR) on or before that date.
    Days before the first RHR measurement get the earliest known value; `default` if no data.
    """
    if df_rhr is None or df_rhr.empty:
        return [default] * len(days)

    import numpy as np
    import pandas as pd

    r = df_rhr.copy()
    r["day"] = pd.to_datetime(r["day"])
    base = r["rhr_baseline"] if "rhr_baseline" in r.columns else pd.Series(np.nan, index=r.index)
    r["val"] = base.fillna(r["rhr"])
    r = r.dropna(subset=["val"]).sort_values("day")
    if r.empty:
        return [default] * len(days)

    ref_days = r["day"].dt.normalize().to_numpy().astype("datetime64[ns]")
    ref_vals = r["val"].to_numpy(dtype=float)
    q = pd.to_datetime(pd.Series(days)).dt.normalize().to_numpy().astype("datetime64[ns]")
    idx = np.searchsorted(ref_days, q, side="right") - 1
    idx = np.clip(idx, 0, len(ref_vals) - 1)
    return [float(v) for v in ref_vals[idx]]


def compute_workouts_load(
    df_workouts: pd.DataFrame,
    resting_hr: float = 55.0,
    max_hr: float = 195.0,
    gender: str = "male",
    intensity_map: Optional[dict] = None,
    df_rhr: Optional[pd.DataFrame] = None,
) -> pd.DataFrame:
    """
    Enrich df_workouts with session TRIMP and method.

    If df_rhr is given, each session uses the rolling resting HR in effect on its day
    (see resting_hr_for_days); otherwise the single `resting_hr` value is used for all.
    """
    if df_workouts.empty:
        df = df_workouts.copy()
        df["trimp"] = 0.0
        df["load_method"] = "none"
        return df

    df = df_workouts.copy()
    if df_rhr is not None and "start" in df.columns:
        rhr_per_session = resting_hr_for_days(df["start"], df_rhr, default=resting_hr)
    else:
        rhr_per_session = [resting_hr] * len(df)

    trimps = []
    methods = []
    durs = df["duration"].tolist() if "duration" in df.columns else [0.0] * len(df)
    hrs = df["hr_avg"].tolist() if "hr_avg" in df.columns else [None] * len(df)
    types = df["type"].tolist() if "type" in df.columns else [""] * len(df)
    for dur_raw, hr, w_type_raw, session_rhr in zip(durs, hrs, types, rhr_per_session):
        dur = float(dur_raw or 0)
        w_type = str(w_type_raw or "")
        trimp, method = compute_session_trimp(
            duration_min=dur,
            hr_avg=hr,
            resting_hr=session_rhr,
            max_hr=max_hr,
            gender=gender,
            activity_type=w_type,
            intensity_map=intensity_map,
        )
        trimps.append(trimp)
        methods.append(method)

    df["trimp"] = trimps
    df["load_method"] = methods
    return df


DEFAULT_ACWR_THRESHOLDS = {
    "sweet_spot_low": 0.8,
    "sweet_spot_high": 1.3,
    "danger_threshold": 1.5,
    "detraining_below": 0.5,
}

DAILY_LOAD_COLUMNS = [
    "day", "daily_load", "atl", "ctl", "tsb", "acwr", "risk_level",
    "monotony", "strain", "warmup", "gap",
]

# Gaps (days without any health data) up to this length are imputed; longer gaps reset the model
DEFAULT_MAX_GAP_FILL_DAYS = 14


def acwr_risk_level(val: Optional[float], thresholds: Optional[dict] = None) -> str:
    """Classify an ACWR value using the (configurable) sweet-spot / danger thresholds."""
    t = {**DEFAULT_ACWR_THRESHOLDS, **(thresholds or {})}
    if _is_missing(val):
        return "Insufficient data"
    if val > t["danger_threshold"]:
        return "⚠️ Danger"
    if val > t["sweet_spot_high"]:
        return "🟡 High"
    if val >= t["sweet_spot_low"]:
        return "✅ Sweet Spot"
    if val >= t["detraining_below"]:
        return "🔵 Low"
    return "⬇️ Detraining"


def compute_daily_training_load(
    df_workouts: pd.DataFrame,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    acute_days: int = 7,
    chronic_days: int = 42,
    thresholds: Optional[dict] = None,
    seed_days: int = 28,
    gap_days: Optional[Iterable[date]] = None,
    max_gap_fill_days: int = DEFAULT_MAX_GAP_FILL_DAYS,
) -> pd.DataFrame:
    """
    Computes daily load, CTL (chronic/fitness), ATL (acute/fatigue), TSB (form),
    and EWMA ACWR.

    Cold start: instead of starting both EWMAs at 0 (which makes CTL/ACWR meaningless
    for ~6 weeks), ATL and CTL are seeded with the mean daily load of the first
    `seed_days` observed days. Those first `seed_days` days are flagged `warmup=True`.
    `thresholds` overrides the ACWR risk bands (see DEFAULT_ACWR_THRESHOLDS).

    Data gaps: `gap_days` are days with no health records at all (missing data, not
    rest days). A gap of ≤ `max_gap_fill_days` is imputed with the mean daily load of
    the previous `seed_days` observed days (so it neither fakes a taper nor a spike).
    A longer gap leaves ATL/CTL undefined (NaN) and the model is re-seeded (cold start
    + warm-up) when data resumes. Gap days are flagged `gap=True`; on imputed days
    `daily_load` holds the imputed value, on long-gap days it is NaN.
    """
    import numpy as np
    import pandas as pd

    if df_workouts.empty or "start" not in df_workouts.columns:
        return pd.DataFrame(columns=DAILY_LOAD_COLUMNS)

    df = df_workouts.copy()
    df["day"] = pd.to_datetime(df["start"]).dt.date
    if "trimp" not in df.columns:
        df["trimp"] = df.get("duration", 0)

    daily_series = df.groupby("day")["trimp"].sum()

    min_day = start_date or daily_series.index.min()
    max_day = end_date or daily_series.index.max()

    full_dates = pd.date_range(min_day, max_day, freq="D").date
    timeline = pd.DataFrame({"day": full_dates})
    observed = timeline["day"].map(daily_series).fillna(0.0).to_numpy(dtype=float)

    gap_set = set(gap_days or ())
    is_gap = timeline["day"].isin(gap_set).to_numpy()
    # Length of the gap run each day belongs to
    run_id = np.cumsum(np.r_[True, is_gap[1:] != is_gap[:-1]])
    run_len = pd.Series(run_id).map(pd.Series(run_id).value_counts()).to_numpy()
    long_gap = is_gap & (run_len > max_gap_fill_days)

    # Classic Banister / Coggan decay: lambda = 1 - exp(-1/tau)
    lambda_atl = 1.0 - math.exp(-1.0 / acute_days)
    lambda_ctl = 1.0 - math.exp(-1.0 / chronic_days)
    hist_len = max(seed_days, 7)

    n = len(timeline)
    loads = np.full(n, np.nan)
    atl_out = np.full(n, np.nan)
    ctl_out = np.full(n, np.nan)
    warmup = np.zeros(n, dtype=bool)
    recent: deque = deque(maxlen=hist_len)
    atl = ctl = 0.0
    seg_start: Optional[int] = None  # index where the current (re-)seeded segment starts

    for i in range(n):
        if long_gap[i]:
            seg_start = None
            recent.clear()
            continue
        if seg_start is None:
            seg_start = i
            seg_end = i
            while seg_end < n and not long_gap[seg_end]:
                seg_end += 1
            ahead = observed[i:seg_end][~is_gap[i:seg_end]][:seed_days]
            seed = float(ahead.mean()) if seed_days > 0 and len(ahead) else 0.0
            atl = ctl = seed
        if is_gap[i]:
            load = float(np.mean(recent)) if recent else (atl if seg_start is not None else 0.0)
        else:
            load = observed[i]
            recent.append(load)
        atl += lambda_atl * (load - atl)
        ctl += lambda_ctl * (load - ctl)
        loads[i], atl_out[i], ctl_out[i] = load, atl, ctl
        warmup[i] = (i - seg_start) < seed_days

    timeline["daily_load"] = loads
    timeline["atl"] = atl_out
    timeline["ctl"] = ctl_out
    timeline["tsb"] = timeline["ctl"] - timeline["atl"]

    # ACWR = ATL / CTL (with safe minimum CTL to prevent division by zero / artifacts)
    timeline["acwr"] = np.where(
        timeline["ctl"] > 5.0,
        (timeline["atl"] / timeline["ctl"]).round(3),
        np.nan,
    )

    timeline["risk_level"] = timeline["acwr"].apply(lambda v: acwr_risk_level(v, thresholds))
    # Foster's 7-day Training Monotony (mean / SD) & Strain (7d sum * Monotony).
    # Monotony > 2.0 correlates with upper-respiratory illness & overreaching.
    roll7 = timeline["daily_load"].rolling(7, min_periods=7)
    sd7 = roll7.std(ddof=0).replace(0, np.nan)
    sum7 = roll7.sum()
    timeline["monotony"] = np.where(sum7 > 0, (roll7.mean() / sd7).round(2), np.nan)
    timeline["strain"] = (sum7 * timeline["monotony"]).round(0)
    timeline["warmup"] = warmup
    timeline["gap"] = is_gap
    return timeline


def compute_weekly_load_forecast_from_rows(
    rows: Sequence[dict[str, Any]],
    target_acwr: float = 1.1,
    acute_days: int = 7,
    chronic_days: int = 42,
    thresholds: Optional[dict] = None,
    max_weekly_increase: float = 0.15,
) -> Dict[str, Any]:
    """
    Pure-Python weekly load forecast over daily rows containing
    ``daily_load``, ``ctl``, ``atl``, ``tsb``, and ``acwr``.
    """
    t = {**DEFAULT_ACWR_THRESHOLDS, **(thresholds or {})}
    sweet_low, sweet_high = t["sweet_spot_low"], t["sweet_spot_high"]
    if not rows:
        return {
            "current_ctl": 0.0,
            "current_atl": 0.0,
            "current_tsb": 0.0,
            "current_acwr": None,
            "safe_budget_min": 0.0,
            "safe_budget_max": 0.0,
            "recommended_budget": 0.0,
            "scenario_repeat_acwr": None,
            "scenario_optimal_acwr": target_acwr,
        }

    latest: Optional[dict[str, Any]] = None
    for row in reversed(rows):
        if not _is_missing(row.get("ctl")) and not _is_missing(row.get("atl")):
            latest = row
            break
    if latest is None:
        raw_last = rows[-1]
        curr_ctl = 0.0 if _is_missing(raw_last.get("ctl")) else float(raw_last["ctl"])
        curr_atl = 0.0 if _is_missing(raw_last.get("atl")) else float(raw_last["atl"])
        curr_tsb = 0.0 if _is_missing(raw_last.get("tsb")) else float(raw_last["tsb"])
        curr_acwr = float(raw_last["acwr"]) if not _is_missing(raw_last.get("acwr")) else None
    else:
        curr_ctl = float(latest["ctl"])
        curr_atl = float(latest["atl"])
        curr_tsb = float(latest["tsb"])
        curr_acwr = float(latest["acwr"]) if not _is_missing(latest.get("acwr")) else None

    recent_7d_load = sum(
        0.0 if _is_missing(r.get("daily_load")) else float(r["daily_load"])
        for r in rows[-7:]
    )

    lambda_atl = 1.0 - math.exp(-1.0 / acute_days)
    lambda_ctl = 1.0 - math.exp(-1.0 / chronic_days)

    def simulate_next_7_days(weekly_load: float) -> Tuple[float, float, float, Optional[float]]:
        daily_amt = weekly_load / 7.0
        sim_atl, sim_ctl = curr_atl, curr_ctl
        for _ in range(7):
            sim_atl = sim_atl + lambda_atl * (daily_amt - sim_atl)
            sim_ctl = sim_ctl + lambda_ctl * (daily_amt - sim_ctl)
        sim_tsb = sim_ctl - sim_atl
        sim_acwr = round(sim_atl / sim_ctl, 2) if sim_ctl > 5.0 else None
        return sim_ctl, sim_atl, sim_tsb, sim_acwr

    decay_atl = (1.0 - lambda_atl) ** 7
    decay_ctl = (1.0 - lambda_ctl) ** 7
    sum_geom_atl = 1.0 - decay_atl
    sum_geom_ctl = 1.0 - decay_ctl

    def load_for_acwr(target_r: float) -> float:
        denom = sum_geom_atl - target_r * sum_geom_ctl
        if abs(denom) < 1e-4:
            return curr_ctl * 7.0
        daily = (target_r * curr_ctl * decay_ctl - curr_atl * decay_atl) / denom
        return max(float(daily * 7.0), 0.0)

    budget_low = round(load_for_acwr(sweet_low), 0)
    budget_target = round(load_for_acwr(target_acwr), 0)
    budget_high = round(load_for_acwr(sweet_high), 0)

    capped = False
    if recent_7d_load > 50:
        cap = round(recent_7d_load * (1.0 + max_weekly_increase), 0)
        if cap < budget_high:
            budget_high, capped = cap, True

    budget_low = min(budget_low, budget_high)
    budget_target = min(max(budget_target, budget_low), budget_high)

    _, _, _, repeat_acwr = simulate_next_7_days(recent_7d_load)
    _, _, opt_tsb, opt_acwr = simulate_next_7_days(budget_target)

    return {
        "current_ctl": round(curr_ctl, 1),
        "current_atl": round(curr_atl, 1),
        "current_tsb": round(curr_tsb, 1),
        "current_acwr": curr_acwr,
        "recent_7d_load": round(recent_7d_load, 1),
        "safe_budget_min": budget_low,
        "safe_budget_max": budget_high,
        "recommended_budget": budget_target,
        "ramp_capped": capped,
        "max_weekly_increase": max_weekly_increase,
        "scenario_repeat_acwr": repeat_acwr,
        "scenario_optimal_acwr": opt_acwr,
        "scenario_optimal_tsb": round(opt_tsb, 1),
    }


def compute_weekly_load_forecast(
    df_daily_load: pd.DataFrame,
    target_acwr: float = 1.1,
    acute_days: int = 7,
    chronic_days: int = 42,
    thresholds: Optional[dict] = None,
    max_weekly_increase: float = 0.15,
) -> Dict[str, Any]:
    """
    Forecast training metrics for next week:
    - Calculates safe weekly TRIMP budget to maintain optimal ACWR (sweet spot,
      default 0.8 - 1.3), capped at +`max_weekly_increase` vs the last 7 days.
      The result always satisfies safe_budget_min <= recommended <= safe_budget_max.
    - Simulates 2 scenarios:
      1) Repeat current week's load
      2) Target optimal load
    """
    if df_daily_load.empty:
        return compute_weekly_load_forecast_from_rows(
            [],
            target_acwr=target_acwr,
            acute_days=acute_days,
            chronic_days=chronic_days,
            thresholds=thresholds,
            max_weekly_increase=max_weekly_increase,
        )
    cols = [c for c in ("daily_load", "ctl", "atl", "tsb", "acwr") if c in df_daily_load.columns]
    rows = df_daily_load[cols].to_dict(orient="records")
    return compute_weekly_load_forecast_from_rows(
        rows,
        target_acwr=target_acwr,
        acute_days=acute_days,
        chronic_days=chronic_days,
        thresholds=thresholds,
        max_weekly_increase=max_weekly_increase,
    )


def summarize_weekly_trimp(
    df_workouts: pd.DataFrame,
    end_date: Optional[date] = None,
    window_days: int = 7,
) -> Dict[str, Any]:
    """
    Summarise TRIMP for the current window vs the previous window of equal length.

    Returns a dict with:
      week_total, prev_week_total, wow_pct (None if no prior load), daily_avg,
      today, sessions, active_days, peak (dict | None), daily (list of (date, trimp)).
    """
    end = end_date or date.today()
    start = end - timedelta(days=window_days - 1)
    prev_start = start - timedelta(days=window_days)
    prev_end = start - timedelta(days=1)

    empty = {
        "start": start, "end": end,
        "week_total": 0.0, "prev_week_total": 0.0, "wow_pct": None,
        "daily_avg": 0.0, "today": 0.0, "sessions": 0, "active_days": 0,
        "monotony": None, "strain": None,
        "peak": None,
        "daily": [(start + timedelta(days=i), 0.0) for i in range(window_days)],
    }
    if df_workouts.empty or "trimp" not in df_workouts.columns or "start" not in df_workouts.columns:
        return empty

    import numpy as np
    import pandas as pd

    df = df_workouts.copy()
    df["day"] = pd.to_datetime(df["start"]).dt.date
    df["trimp"] = pd.to_numeric(df["trimp"], errors="coerce").fillna(0.0)

    cur = df[(df["day"] >= start) & (df["day"] <= end)].reset_index(drop=True)
    prev = df[(df["day"] >= prev_start) & (df["day"] <= prev_end)]

    by_day = cur.groupby("day")["trimp"].sum()
    daily = [(start + timedelta(days=i), float(by_day.get(start + timedelta(days=i), 0.0)))
             for i in range(window_days)]

    week_total = float(cur["trimp"].sum())
    prev_total = float(prev["trimp"].sum())
    wow_pct = (week_total - prev_total) / prev_total * 100 if prev_total > 0 else None

    peak = None
    if not cur.empty and cur["trimp"].max() > 0:
        p = cur.loc[cur["trimp"].idxmax()]
        peak = {
            "trimp": float(p["trimp"]),
            "day": p["day"],
            "type": str(p.get("type", "")).replace("HKWorkoutActivityType", ""),
        }

    daily_vals = np.array([v for _, v in daily], dtype=float)
    sd_val = float(daily_vals.std(ddof=0))
    monotony = round(float(daily_vals.mean()) / sd_val, 2) if (week_total > 0 and sd_val > 1e-6) else None
    strain = round(week_total * monotony, 0) if monotony is not None else None

    return {
        "start": start,
        "end": end,
        "week_total": round(week_total, 1),
        "prev_week_total": round(prev_total, 1),
        "wow_pct": round(wow_pct, 1) if wow_pct is not None else None,
        "daily_avg": round(week_total / window_days, 1),
        "today": float(by_day.get(end, 0.0)),
        "sessions": int(len(cur)),
        "active_days": int((by_day > 0).sum()),
        "monotony": monotony,
        "strain": strain,
        "peak": peak,
        "daily": daily,
    }
