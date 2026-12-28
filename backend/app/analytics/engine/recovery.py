"""
src/recovery.py
───────────────
Standardized Recovery Score (replaces legacy Body Battery).

Methodology:
- Scale: 0 to 100, where 50 represents the athlete's personal normal baseline.
- Uses rolling z-score transformations against historical personal baselines.
  Baselines are *calendar* windows that END THE DAY BEFORE the scored day
  (closed="left"), so today's value never contaminates its own baseline.
  * HRV: daily ln(SDNN) - preferring overnight samples - smoothed with a 7-day
    rolling mean and compared with the 60-day baseline of daily values: 45% weight
  * Resting Heart Rate (inverted: lower RHR = higher score, daily vs 30-day baseline): 30% weight
  * Sleep Quality & Architecture (goal-referenced sleep score, z-scored vs its 30-day baseline): 25% weight
  * Training Stress / Fatigue (TSB): optional weight (0% default; tracked separately from physiological readiness)

- Breathing rate spike: applies a targeted 20% penalty ONLY on days with detected spikes.
- Gracefully renormalizes weights when specific metrics are missing on a given day.
"""

from __future__ import annotations

import math
from datetime import date
from typing import Dict, Optional, Tuple

import numpy as np
import pandas as pd

_RECOVERY_COLUMNS = [
    "day", "recovery_score", "hrv_comp", "rhr_comp", "sleep_comp", "tsb_comp", "n_components",
]

HRV_COLUMNS = [
    "day", "hrv", "hrv_source", "ln_hrv", "ln_hrv_7d", "hrv_7d",
    "hrv_baseline", "hrv_z", "hrv_z_daily", "hrv_cv_7d",
]

# Overnight window for HRV samples: [start_hour, 24) ∪ [0, end_hour)
DEFAULT_HRV_NIGHT_HOURS = (22, 9)

from app.analytics.engine.models import LUTEAL_TEMP_FALLBACK_OFFSET

_VALID_CYCLE_PHASES = frozenset({"follicular", "luteal", "suppressed", "unknown"})
_NATURAL_CYCLE_PHASES = frozenset({"follicular", "luteal"})


def _phase_lookup_map(cycle_phases: Optional[pd.DataFrame]) -> Dict[date, str]:
    if cycle_phases is None or cycle_phases.empty:
        return {}
    if "day" not in cycle_phases.columns or "cycle_phase" not in cycle_phases.columns:
        return {}
    out: Dict[date, str] = {}
    for d_raw, p_raw in zip(cycle_phases["day"], cycle_phases["cycle_phase"]):
        if pd.isna(d_raw) or pd.isna(p_raw):
            continue
        p = str(p_raw).strip().lower()
        if p not in _VALID_CYCLE_PHASES:
            continue
        d = d_raw if isinstance(d_raw, date) and not isinstance(d_raw, pd.Timestamp) else pd.Timestamp(d_raw).date()
        out[d] = p
    return out


def _causal_phase_window_values(
    days_arr: np.ndarray,
    vals_arr: np.ndarray,
    phases_arr: np.ndarray,
    idx: int,
    lookback_days: int,
) -> np.ndarray:
    phase = phases_arr[idx]
    if phase not in _NATURAL_CYCLE_PHASES:
        return np.empty(0, dtype=float)
    cur_ord = int(days_arr[idx])
    lo = int(np.searchsorted(days_arr, cur_ord - lookback_days, side="left"))
    hi = int(np.searchsorted(days_arr, cur_ord, side="left"))
    if hi <= lo:
        return np.empty(0, dtype=float)
    mask = (phases_arr[lo:hi] == phase) & (~np.isnan(vals_arr[lo:hi]))
    return vals_arr[lo:hi][mask]


def _baseline_roll(daily: pd.DataFrame, col: str, window_days: int, min_periods: int = 5):
    """Calendar rolling window over the `window_days` days *before* each row (excludes the row)."""
    s = pd.Series(daily[col].to_numpy(dtype=float), index=pd.to_datetime(daily["day"]))
    return s.rolling(f"{window_days}D", min_periods=min_periods, closed="left")


def compute_daily_hrv_features(
    df_health: pd.DataFrame,
    baseline_days: int = 60,
    night_hours: Tuple[int, int] = DEFAULT_HRV_NIGHT_HOURS,
    smoothing_days: int = 7,
    cycle_phases: Optional[pd.DataFrame] = None,
    phase_lookback_days: int = 90,
    min_phase_samples: int = 10,
) -> pd.DataFrame:
    """
    Daily HRV features.

    * Apple Watch SDNN readings are taken at random times; daytime readings are noisy
      (posture, activity, caffeine). For each day we take the median of the
      *overnight* samples (hour >= night_start or < night_end; samples after
      night_start count towards the next morning). Days without overnight samples
      fall back to the median of all samples on that calendar day (`hrv_source`).
    * `hrv_z` = (7-day calendar rolling mean of ln(SDNN) − baseline mean) / baseline SD,
      where the baseline covers the previous `baseline_days` days (excluding today).
    * `hrv_z_daily` is the same z-score for the single day (more reactive, noisier).
    """
    hrv = (
        df_health[df_health["type"] == "HRV"][["date", "value_num"]]
        .dropna()
        .copy()
    )
    if hrv.empty:
        return pd.DataFrame(columns=HRV_COLUMNS)

    night_start, night_end = night_hours
    hour = hrv["date"].dt.hour
    hrv["cal_day"] = hrv["date"].dt.date
    is_night = (hour >= night_start) | (hour < night_end)
    night = hrv[is_night].copy()
    night["night_day"] = (
        night["date"] + pd.to_timedelta((night["date"].dt.hour >= night_start).astype(int), unit="D")
    ).dt.date

    night_med = night.groupby("night_day")["value_num"].median()
    all_med = hrv.groupby("cal_day")["value_num"].median()
    daily = pd.DataFrame({"night": night_med, "all": all_med})
    daily["hrv"] = daily["night"].combine_first(daily["all"])
    daily["hrv_source"] = np.where(daily["night"].notna(), "night", "all")
    daily = (
        daily.dropna(subset=["hrv"])
        .rename_axis("day")
        .reset_index()[["day", "hrv", "hrv_source"]]
        .sort_values("day")
        .reset_index(drop=True)
    )

    daily["ln_hrv"] = daily["hrv"].apply(lambda v: math.log(max(v, 1.0)))
    ln = pd.Series(daily["ln_hrv"].to_numpy(), index=pd.to_datetime(daily["day"]))
    daily["ln_hrv_7d"] = ln.rolling(f"{smoothing_days}D", min_periods=3).mean().to_numpy()
    daily["hrv_7d"] = np.exp(daily["ln_hrv_7d"])

    roll = _baseline_roll(daily, "ln_hrv", baseline_days)
    base_mean = roll.mean().to_numpy().copy()
    base_std = roll.std().replace(0, np.nan).fillna(0.1).to_numpy().copy()
    hrv_base_med = _baseline_roll(daily, "hrv", baseline_days).median().to_numpy().copy()

    phase_map = _phase_lookup_map(cycle_phases)
    if phase_map:
        lookback = max(baseline_days, phase_lookback_days)
        days_ord = np.array([d.toordinal() for d in daily["day"]], dtype=np.int64)
        ln_vals = daily["ln_hrv"].to_numpy(dtype=float)
        hrv_vals = daily["hrv"].to_numpy(dtype=float)
        phases_arr = np.array([phase_map.get(d, "unknown") for d in daily["day"]], dtype=object)
        for i in range(len(daily)):
            prior_ln = _causal_phase_window_values(days_ord, ln_vals, phases_arr, i, lookback)
            if prior_ln.size >= min_phase_samples:
                prior_hrv = _causal_phase_window_values(days_ord, hrv_vals, phases_arr, i, lookback)
                base_mean[i] = float(np.mean(prior_ln))
                sd = float(np.std(prior_ln, ddof=1)) if prior_ln.size >= 2 else np.nan
                base_std[i] = sd if (not np.isnan(sd) and sd > 1e-9) else 0.1
                if prior_hrv.size > 0:
                    hrv_base_med[i] = float(np.median(prior_hrv))

    daily["hrv_baseline"] = hrv_base_med
    daily["hrv_z"] = (daily["ln_hrv_7d"] - base_mean) / base_std
    daily["hrv_z_daily"] = (daily["ln_hrv"] - base_mean) / base_std

    # 7-day rolling coefficient of variation (SD / Mean * 100) - catches day-to-day
    # autonomic instability (e.g. illness swings) even when the 7-day mean looks normal.
    hrv_s = pd.Series(daily["hrv"].to_numpy(dtype=float), index=pd.to_datetime(daily["day"]))
    hrv_7d_roll = hrv_s.rolling(f"{smoothing_days}D", min_periods=4)
    hrv_mean_7d = hrv_7d_roll.mean().replace(0, np.nan)
    daily["hrv_cv_7d"] = (hrv_7d_roll.std() / hrv_mean_7d * 100.0).round(1).to_numpy()
    return daily[HRV_COLUMNS]


def compute_daily_rhr_features(
    df_health: pd.DataFrame,
    baseline_days: int = 30,
    cycle_phases: Optional[pd.DataFrame] = None,
    phase_lookback_days: int = 90,
    min_phase_samples: int = 10,
) -> pd.DataFrame:
    """
    Computes daily resting heart rate, baseline, and inverted z-score (lower is better).
    """
    cols = ["date", "value_num"] + (["end"] if "end" in df_health.columns else [])
    rhr = (
        df_health[df_health["type"] == "RestingHR"][cols]
        .dropna(subset=["date", "value_num"])
        .copy()
    )
    if rhr.empty:
        return pd.DataFrame(columns=["day", "rhr", "rhr_baseline", "rhr_z"])

    rhr["day"] = rhr["date"].dt.date
    if "end" in rhr.columns and rhr["end"].notna().any():
        rhr["_sort_end"] = rhr["end"].fillna(rhr["date"])
        daily = (
            rhr.sort_values(["day", "_sort_end", "date"])
            .groupby("day", sort=True)["value_num"]
            .last()
            .reset_index()
        )
    else:
        daily = (
            rhr.sort_values(["day", "date"])
            .groupby("day", sort=True)["value_num"]
            .last()
            .reset_index()
        )
    daily.columns = ["day", "rhr"]
    daily = daily.sort_values("day").reset_index(drop=True)

    roll = _baseline_roll(daily, "rhr", baseline_days)
    rolling_mean = roll.mean().to_numpy().copy()
    rolling_std = roll.std().replace(0, np.nan).fillna(1.0).to_numpy().copy()

    phase_map = _phase_lookup_map(cycle_phases)
    if phase_map:
        lookback = max(baseline_days, phase_lookback_days)
        days_ord = np.array([d.toordinal() for d in daily["day"]], dtype=np.int64)
        rhr_vals = daily["rhr"].to_numpy(dtype=float)
        phases_arr = np.array([phase_map.get(d, "unknown") for d in daily["day"]], dtype=object)
        for i in range(len(daily)):
            prior = _causal_phase_window_values(days_ord, rhr_vals, phases_arr, i, lookback)
            if prior.size >= min_phase_samples:
                rolling_mean[i] = float(np.mean(prior))
                sd = float(np.std(prior, ddof=1)) if prior.size >= 2 else np.nan
                rolling_std[i] = sd if (not np.isnan(sd) and sd > 1e-9) else 1.0

    daily["rhr_baseline"] = rolling_mean
    # Inverted: lower RHR yields positive z-score
    daily["rhr_z"] = (rolling_mean - daily["rhr"]) / rolling_std
    return daily


def detect_respiratory_spike(
    df_health: pd.DataFrame,
    baseline_days: int = 14,
    spike_threshold: float = 1.5,
) -> Tuple[bool, str, set[date]]:
    """
    Finds days where daily mean respiratory rate is > spike_threshold above baseline.
    Returns (is_today_spiking, message, set_of_spike_dates).
    """
    rr = (
        df_health[df_health["type"] == "RespiratoryRate"][["date", "value_num"]]
        .dropna()
        .sort_values("date")
    )
    if len(rr) < 5:
        return False, "", set()

    rr["day"] = rr["date"].dt.date
    daily = rr.groupby("day")["value_num"].mean().reset_index()
    daily.columns = ["day", "rr"]
    daily["baseline"] = _baseline_roll(daily, "rr", baseline_days).mean().to_numpy()

    daily["delta"] = daily["rr"] - daily["baseline"]
    spikes = daily[daily["delta"] > spike_threshold]
    spike_dates = set(spikes["day"].tolist())

    today_spike = False
    msg = ""
    valid = daily.dropna(subset=["baseline"])
    if not valid.empty:
        last_row = valid.iloc[-1]
        if last_row["delta"] > spike_threshold:
            today_spike = True
            msg = (
                f"⚠️ Respiratory rate spike detected: {last_row['rr']:.1f} br/min "
                f"vs baseline {last_row['baseline']:.1f} (+{last_row['delta']:.1f}). Elevated physiological strain - consider rest and monitor how you feel."
            )

    return today_spike, msg, spike_dates


WRIST_TEMP_COLUMNS = ["day", "wrist_temp", "wrist_temp_baseline", "wrist_temp_delta"]


def _overnight_wakeup_day(df: pd.DataFrame) -> pd.Series:
    """
    Map overnight records (startDate ~22:00, endDate ~06:00) to their wake-up calendar date.
    Uses endDate only when the record actually spans time (end > start); point-in-time
    records where end == start (common in HealthSave exports) use the >= 12:00 shift.
    """
    fallback = (
        df["date"] + pd.to_timedelta((df["date"].dt.hour >= 12).astype(int), unit="D")
    ).dt.date
    if "end" in df.columns:
        has_span = df["end"].notna() & (df["end"] > df["date"])
        if has_span.any():
            return df["end"].dt.date.where(has_span, fallback)
    return fallback


def compute_daily_wrist_temp_features(
    df_health: pd.DataFrame,
    baseline_days: int = 30,
    cycle_phases: Optional[pd.DataFrame] = None,
    phase_lookback_days: int = 90,
    min_phase_samples: int = 5,
) -> pd.DataFrame:
    """
    Nightly sleeping wrist temperature (°C) aligned to wake-up morning date,
    with a rolling `baseline_days` baseline (excluding today) and deviation (°C).
    When `cycle_phases` is supplied, uses causal same-phase baselines when at least
    `min_phase_samples` prior nights exist, or flags `rolling_luteal_fallback`.
    """
    if df_health.empty or "type" not in df_health.columns:
        return pd.DataFrame(columns=WRIST_TEMP_COLUMNS)
    cols = ["date", "end", "value_num"] if "end" in df_health.columns else ["date", "value_num"]
    wt = df_health[df_health["type"] == "WristTemp"][cols].dropna(subset=["date", "value_num"]).copy()
    if wt.empty:
        return pd.DataFrame(columns=WRIST_TEMP_COLUMNS)

    wt["day"] = _overnight_wakeup_day(wt)
    daily = wt.groupby("day")["value_num"].mean().reset_index()
    daily.columns = ["day", "wrist_temp"]
    daily = daily.sort_values("day").reset_index(drop=True)

    baseline = _baseline_roll(daily, "wrist_temp", baseline_days).mean().to_numpy().copy()
    phase_map = _phase_lookup_map(cycle_phases)

    if not phase_map:
        daily["wrist_temp_baseline"] = baseline
        daily["wrist_temp_delta"] = (daily["wrist_temp"] - daily["wrist_temp_baseline"]).round(2)
        daily["wrist_temp"] = daily["wrist_temp"].round(2)
        daily["wrist_temp_baseline"] = daily["wrist_temp_baseline"].round(2)
        return daily[WRIST_TEMP_COLUMNS]

    days_ord = np.array([d.toordinal() for d in daily["day"]], dtype=np.int64)
    temp_vals = daily["wrist_temp"].to_numpy(dtype=float)
    phases_arr = np.array([phase_map.get(d, "unknown") for d in daily["day"]], dtype=object)
    modes: list[str] = []

    for i in range(len(daily)):
        phase = phases_arr[i]
        if phase in _NATURAL_CYCLE_PHASES:
            prior = _causal_phase_window_values(days_ord, temp_vals, phases_arr, i, phase_lookback_days)
            if prior.size >= min_phase_samples:
                baseline[i] = float(np.mean(prior))
                modes.append(f"cycle_{phase}")
            elif phase == "luteal":
                modes.append("rolling_luteal_fallback")
            else:
                modes.append("rolling")
        else:
            modes.append("rolling")

    daily["wrist_temp_baseline"] = baseline
    daily["wrist_temp_delta"] = (daily["wrist_temp"] - daily["wrist_temp_baseline"]).round(2)
    daily["wrist_temp"] = daily["wrist_temp"].round(2)
    daily["wrist_temp_baseline"] = daily["wrist_temp_baseline"].round(2)
    daily["cycle_phase"] = list(phases_arr)
    daily["temp_baseline_mode"] = modes
    return daily[WRIST_TEMP_COLUMNS + ["cycle_phase", "temp_baseline_mode"]]


def detect_wrist_temp_spike(
    df_health: pd.DataFrame,
    baseline_days: int = 30,
    spike_threshold: float = 0.5,
    cycle_phases: Optional[pd.DataFrame] = None,
    phase_lookback_days: int = 90,
    min_phase_samples: int = 5,
    luteal_fallback_offset: float = LUTEAL_TEMP_FALLBACK_OFFSET,
) -> Tuple[bool, str, set[date], pd.DataFrame]:
    """
    Detect nights where sleeping wrist temperature is > `spike_threshold` °C above
    the rolling (or phase-matched) baseline (elevated vitals signal).
    Returns (is_latest_spiking, message, spike_dates, df_temp).
    """
    daily = compute_daily_wrist_temp_features(
        df_health,
        baseline_days=baseline_days,
        cycle_phases=cycle_phases,
        phase_lookback_days=phase_lookback_days,
        min_phase_samples=min_phase_samples,
    )
    if daily.empty:
        return False, "", set(), daily

    valid = daily.dropna(subset=["wrist_temp_delta"]).copy()
    if "temp_baseline_mode" in valid.columns:
        eff_thresh = np.where(
            valid["temp_baseline_mode"] == "rolling_luteal_fallback",
            spike_threshold + luteal_fallback_offset,
            spike_threshold,
        )
    else:
        eff_thresh = np.full(len(valid), spike_threshold, dtype=float)

    valid["_spike_threshold"] = eff_thresh
    spikes = valid[valid["wrist_temp_delta"] >= valid["_spike_threshold"]]
    spike_dates = set(spikes["day"].tolist())

    today_spike = False
    msg = ""
    if not valid.empty:
        last = valid.iloc[-1]
        if last["wrist_temp_delta"] >= last["_spike_threshold"]:
            today_spike = True
            msg = (
                f"🌡️ Wrist temperature spike detected: {last['wrist_temp']:.2f}°C "
                f"vs baseline {last['wrist_temp_baseline']:.2f}°C ({last['wrist_temp_delta']:+.2f}°C). "
                f"Elevated physiological strain - consider rest and monitor how you feel."
            )

    return today_spike, msg, spike_dates, daily


def compute_recovery_score(
    df_hrv: pd.DataFrame,
    df_rhr: pd.DataFrame,
    df_sleep: pd.DataFrame,
    df_daily_load: Optional[pd.DataFrame] = None,
    spike_dates: Optional[set[date]] = None,
    weights: Optional[Dict[str, float]] = None,
    sleep_baseline_days: int = 30,
) -> pd.DataFrame:
    """
    Computes daily Recovery Score (0-100, centered at 50).
    Combines HRV, RHR, Sleep, and Training Form (TSB). All components are centred
    at 50 = personal baseline. `n_components` (0-4) records how many inputs were
    available for each day; missing ones are dropped and remaining weights rescaled.
    """
    default_w = {"hrv": 0.45, "sleep": 0.25, "rhr": 0.30, "stress": 0.0}
    w = weights or default_w

    all_days = set()
    for df in [df_hrv, df_rhr, df_sleep, df_daily_load]:
        if df is not None and not df.empty:
            col = "night_date" if "night_date" in df.columns else "day"
            all_days.update(pd.to_datetime(df[col]).dt.date)

    if not all_days:
        return pd.DataFrame(columns=_RECOVERY_COLUMNS)

    res = pd.DataFrame({"day": sorted(all_days)})

    # Merge HRV
    if df_hrv is not None and not df_hrv.empty:
        res = res.merge(df_hrv[["day", "hrv_z"]], on="day", how="left")
    else:
        res["hrv_z"] = np.nan

    # Merge RHR
    if df_rhr is not None and not df_rhr.empty:
        res = res.merge(df_rhr[["day", "rhr_z"]], on="day", how="left")
    else:
        res["rhr_z"] = np.nan

    # Merge Sleep - z-score of the goal-referenced sleep score vs its own rolling
    # baseline, so the sleep component is centred at 50 like HRV / RHR / TSB.
    if df_sleep is not None and not df_sleep.empty:
        s = df_sleep[["night_date", "sleep_score"]].copy()
        s["day"] = pd.to_datetime(s["night_date"]).dt.date
        s = s.dropna(subset=["sleep_score"]).sort_values("day").drop_duplicates("day", keep="last")
        roll = _baseline_roll(s, "sleep_score", sleep_baseline_days)
        s_mean = roll.mean().to_numpy()
        s_std = roll.std().replace(0, np.nan).fillna(10.0).clip(lower=5.0).to_numpy()
        s["sleep_z"] = (s["sleep_score"] - s_mean) / s_std
        res = res.merge(s[["day", "sleep_score", "sleep_z"]], on="day", how="left")
    else:
        res["sleep_score"] = np.nan
        res["sleep_z"] = np.nan

    # Merge TSB (Form from Banister model)
    if df_daily_load is not None and not df_daily_load.empty:
        res = res.merge(df_daily_load[["day", "tsb"]], on="day", how="left")
    else:
        res["tsb"] = np.nan

    # Map z-scores (-2.5 to +2.5) linearly to 0 - 100 with baseline at 50
    # z = 0 -> 50, z = +2.0 -> 90, z = -2.0 -> 10
    res["hrv_comp"] = (50.0 + res["hrv_z"] * 20.0).clip(0, 100)
    res["rhr_comp"] = (50.0 + res["rhr_z"] * 20.0).clip(0, 100)

    # Sleep: baseline-relative (z = 0 -> 50), same mapping as HRV / RHR
    res["sleep_comp"] = (50.0 + res["sleep_z"] * 20.0).clip(0, 100)

    # TSB: TSB around 0 is neutral (50). TSB of +20 is very fresh (80), -20 is fatigue (20)
    res["tsb_comp"] = (50.0 + res["tsb"] * 1.5).clip(0, 100)

    recovery_scores = []
    n_components = []
    spike_set = spike_dates or set()

    w_hrv = w.get("hrv", 0.0)
    w_rhr = w.get("rhr", 0.0)
    w_sleep = w.get("sleep", 0.0)
    w_stress = w.get("stress", 0.0)

    for day_val, hrv_c, rhr_c, sleep_c, tsb_c in zip(
        res["day"].tolist(),
        res["hrv_comp"].to_numpy(dtype=float),
        res["rhr_comp"].to_numpy(dtype=float),
        res["sleep_comp"].to_numpy(dtype=float),
        res["tsb_comp"].to_numpy(dtype=float),
    ):
        components = []
        comp_weights = []

        if w_hrv > 0 and not np.isnan(hrv_c):
            components.append(hrv_c)
            comp_weights.append(w_hrv)

        if w_rhr > 0 and not np.isnan(rhr_c):
            components.append(rhr_c)
            comp_weights.append(w_rhr)

        if w_sleep > 0 and not np.isnan(sleep_c):
            components.append(sleep_c)
            comp_weights.append(w_sleep)

        if w_stress > 0 and not np.isnan(tsb_c):
            components.append(tsb_c)
            comp_weights.append(w_stress)

        if not components:
            recovery_scores.append(50.0)
            n_components.append(0)
            continue

        tot_w = sum(comp_weights)
        score = sum(c * (cw / tot_w) for c, cw in zip(components, comp_weights))

        # Apply respiratory rate spike penalty if present on this specific day
        if day_val in spike_set:
            score *= 0.8

        recovery_scores.append(round(float(np.clip(score, 0, 100)), 1))
        n_components.append(len(components))

    res["recovery_score"] = recovery_scores
    res["n_components"] = n_components
    return res[_RECOVERY_COLUMNS].sort_values("day").reset_index(drop=True)
