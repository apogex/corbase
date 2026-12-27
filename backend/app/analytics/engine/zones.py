"""
src/zones.py
────────────
Heart-rate sample helpers and per-workout HR-zone time.

Zones are % of HRmax (5-zone model):

Zone 1 (Recovery)   :  < 60 % HRmax
Zone 2 (Aerobic)    : 60–70 % HRmax  ← marathon base-building zone
Zone 3 (Tempo)      : 70–80 % HRmax
Zone 4 (Threshold)  : 80–90 % HRmax
Zone 5 (VO2Max)     :  > 90 % HRmax

Only HR samples inside a workout window are used - all-day passive HR would
inflate Zone 1 to thousands of minutes per week.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

# Upper bounds as fractions of HRmax for zones 1–4 (zone 5 = everything above)
_ZONE_UPPER = np.array([0.60, 0.70, 0.80, 0.90])

ZONE_LABELS = {
    1: "Z1 Recovery",
    2: "Z2 Aerobic",
    3: "Z3 Tempo",
    4: "Z4 Threshold",
    5: "Z5 VO2Max",
}
ZONE_COLUMNS = [f"z{i}_min" for i in range(1, 6)]

# A gap between consecutive samples longer than this is not attributed to a zone
_MAX_SAMPLE_GAP_MIN = 2.0


def assign_zone(hr: float, max_hr: int) -> int:
    """Return zone number (1–5) for a single heart-rate reading."""
    return int(np.searchsorted(_ZONE_UPPER, hr / max_hr, side="right")) + 1


# ── HR sample access ──────────────────────────────────────────────────────────

def hr_series(df_health: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    """Return sorted (timestamps as int64 ns, bpm values) for all HR samples."""
    hr = df_health.loc[df_health["type"] == "HeartRate", ["date", "value_num"]].dropna()
    hr = hr.sort_values("date")
    return hr["date"].values.astype("datetime64[ns]").astype(np.int64), hr["value_num"].to_numpy(float)


def workout_windows(df_workouts: pd.DataFrame) -> tuple[pd.Series, pd.Series]:
    """(start, end) for each workout; end falls back to start + duration."""
    start = pd.to_datetime(df_workouts["start"])
    dur = pd.to_numeric(df_workouts["duration"], errors="coerce").fillna(0)
    fallback = start + pd.to_timedelta(dur, unit="m")
    end = pd.to_datetime(df_workouts["end"]) if "end" in df_workouts else fallback
    return start, end.fillna(fallback)


def _slice(t: np.ndarray, start: pd.Timestamp, end: pd.Timestamp) -> slice:
    lo = np.searchsorted(t, start.value, side="left")
    hi = np.searchsorted(t, end.value, side="right")
    return slice(lo, hi)


def workout_hr_from_samples(
    df_workouts: pd.DataFrame, t: np.ndarray, v: np.ndarray, min_samples: int = 10
) -> pd.DataFrame:
    """Average / max HR from raw samples inside each workout window."""
    out = pd.DataFrame(index=df_workouts.index, columns=["hr_avg_s", "hr_max_s", "hr_n"], dtype=float)
    if len(t) == 0 or df_workouts.empty:
        return out
    starts, ends = workout_windows(df_workouts)
    for idx in df_workouts.index:
        s = _slice(t, starts[idx], ends[idx])
        vals = v[s]
        out.loc[idx, "hr_n"] = len(vals)
        if len(vals) >= min_samples:
            out.loc[idx, "hr_avg_s"] = vals.mean()
            out.loc[idx, "hr_max_s"] = vals.max()
    return out


def workout_zone_minutes(
    df_workouts: pd.DataFrame, t: np.ndarray, v: np.ndarray, max_hr: int
) -> pd.DataFrame:
    """
    Minutes in each HR zone per workout (index aligned to df_workouts).

    Each sample covers the time until the next sample (capped at 2 min).
    Workouts without HR samples get NaN.
    """
    out = pd.DataFrame(index=df_workouts.index, columns=ZONE_COLUMNS, dtype=float)
    if len(t) == 0 or df_workouts.empty:
        return out
    starts, ends = workout_windows(df_workouts)
    for idx in df_workouts.index:
        s = _slice(t, starts[idx], ends[idx])
        ts, vals = t[s], v[s]
        if len(vals) < 2:
            continue
        dt_min = np.diff(ts) / 6e10
        dt_min = np.where(dt_min > _MAX_SAMPLE_GAP_MIN, 0.0, dt_min)
        zones = np.searchsorted(_ZONE_UPPER, vals[:-1] / max_hr, side="right")
        out.loc[idx] = np.bincount(zones, weights=dt_min, minlength=5)[:5]
    return out.round(1)


def polarisation(zone_minutes: pd.DataFrame) -> dict:
    """Summarise zone minutes → totals + share of easy (Z1–Z2) vs hard (Z3+) time."""
    tot = zone_minutes[ZONE_COLUMNS].sum()
    total = float(tot.sum())
    if total <= 0:
        return {"total_min": 0.0, "easy_pct": None, "hard_pct": None, "by_zone": tot.to_dict()}
    easy = float(tot["z1_min"] + tot["z2_min"])
    return {
        "total_min": total,
        "easy_pct": easy / total * 100,
        "hard_pct": (total - easy) / total * 100,
        "by_zone": tot.to_dict(),
    }


def workout_cardio_metrics(
    df_workouts: pd.DataFrame,
    t_hr: np.ndarray,
    v_hr: np.ndarray,
    df_health: pd.DataFrame | None = None,
) -> pd.DataFrame:
    """
    Per-workout sports-physiology metrics (index aligned to df_workouts):
      * ef             : Efficiency Factor - Cycling: power_avg / hr_avg (W/bpm);
                         Running: speed (m/min) / hr_avg.
      * decoupling_pct : Aerobic Decoupling / cardiac drift (%) comparing 1st vs 2nd
                         half of cardio sessions ≥ 20 min (skips first 5 min warm-up
                         when duration ≥ 30 min). Uses true Pw:HR when RunningPower
                         samples exist, else HR drift (HR_2 - HR_1) / HR_1 * 100.
                         Values < 5 % indicate solid aerobic coupling; > 5–8 % drift.
      * hrr1_bpm       : Heart Rate Recovery 1 min after workout end (hr_end - hr_1m),
                         computed when hr_end ≥ 110 bpm and post-workout HR exists.
    """
    cols = ["ef", "decoupling_pct", "hrr1_bpm"]
    out = pd.DataFrame(index=df_workouts.index, columns=cols, dtype=float)
    if df_workouts.empty:
        return out

    # Optional RunningPower series for true Pw:HR decoupling on runs
    t_rp, v_rp = np.array([], dtype=np.int64), np.array([], dtype=float)
    if df_health is not None and not df_health.empty and "type" in df_health.columns:
        rp = df_health.loc[df_health["type"] == "RunningPower", ["date", "value_num"]].dropna().sort_values("date")
        if not rp.empty:
            t_rp = rp["date"].values.astype("datetime64[ns]").astype(np.int64)
            v_rp = rp["value_num"].to_numpy(float)

    starts, ends = workout_windows(df_workouts)
    has_hr = len(t_hr) > 0
    n_rows = len(df_workouts)

    types_col = df_workouts["type"].tolist() if "type" in df_workouts.columns else [""] * n_rows
    durs_col = df_workouts["duration"].tolist() if "duration" in df_workouts.columns else [np.nan] * n_rows
    hrs_col = df_workouts["hr_avg"].tolist() if "hr_avg" in df_workouts.columns else [np.nan] * n_rows
    pwrs_col = df_workouts["power_avg"].tolist() if "power_avg" in df_workouts.columns else [np.nan] * n_rows
    dists_col = df_workouts["distance_km"].tolist() if "distance_km" in df_workouts.columns else [np.nan] * n_rows

    for idx, st, en, wtype_raw, dur_raw, hr_raw, pwr_raw, dist_raw in zip(
        df_workouts.index, starts, ends, types_col, durs_col, hrs_col, pwrs_col, dists_col
    ):
        wtype = str(wtype_raw or "")
        dur = float(dur_raw) if pd.notna(dur_raw) else 0.0
        hr_avg = float(hr_raw) if pd.notna(hr_raw) else np.nan
        pwr = float(pwr_raw) if pd.notna(pwr_raw) else np.nan
        dist = float(dist_raw) if pd.notna(dist_raw) else np.nan

        # 1. Efficiency Factor (EF)
        if not np.isnan(hr_avg) and hr_avg > 0:
            if "Cycling" in wtype and not np.isnan(pwr) and pwr > 0:
                out.loc[idx, "ef"] = round(pwr / hr_avg, 2)
            elif "Running" in wtype and not np.isnan(dist) and dist > 0 and dur > 0:
                out.loc[idx, "ef"] = round((dist * 1000.0 / dur) / hr_avg, 2)

        if not has_hr:
            continue

        if pd.isna(st) or pd.isna(en) or en <= st:
            continue

        # 2. Aerobic Decoupling / HR drift (cardio sessions >= 20 min)
        is_cardio = any(k in wtype for k in ("Running", "Cycling", "Swimming", "Rowing", "Elliptical"))
        if is_cardio and dur >= 20.0:
            eff_st = st + pd.Timedelta(minutes=5) if dur >= 30.0 else st
            mid = eff_st + (en - eff_st) / 2
            v1 = v_hr[_slice(t_hr, eff_st, mid)]
            v2 = v_hr[_slice(t_hr, mid, en)]
            if len(v1) >= 5 and len(v2) >= 5 and v1.mean() > 0 and v2.mean() > 0:
                hr1, hr2 = float(v1.mean()), float(v2.mean())
                used_pwr = False
                if "Running" in wtype and len(t_rp) > 0:
                    p1 = v_rp[_slice(t_rp, eff_st, mid)]
                    p2 = v_rp[_slice(t_rp, mid, en)]
                    if len(p1) >= 5 and len(p2) >= 5 and p1.mean() > 0 and p2.mean() > 0:
                        ef1, ef2 = float(p1.mean()) / hr1, float(p2.mean()) / hr2
                        out.loc[idx, "decoupling_pct"] = round((ef1 - ef2) / ef1 * 100.0, 1)
                        used_pwr = True
                if not used_pwr:
                    # Pure HR drift (valid for steady-state / ERG cycling & constant-pace runs)
                    out.loc[idx, "decoupling_pct"] = round((hr2 - hr1) / hr1 * 100.0, 1)

        # 3. HRR1: 1-minute post-workout heart-rate recovery
        end_vals = v_hr[_slice(t_hr, en - pd.Timedelta(seconds=30), en + pd.Timedelta(seconds=5))]
        post_vals = v_hr[_slice(t_hr, en + pd.Timedelta(seconds=45), en + pd.Timedelta(seconds=75))]
        if len(end_vals) >= 1 and len(post_vals) >= 1:
            hr_end = float(end_vals[-1])
            hr_1m = float(post_vals.min())
            if hr_end >= 110.0 and hr_end >= hr_1m:
                out.loc[idx, "hrr1_bpm"] = round(hr_end - hr_1m, 1)

    return out
