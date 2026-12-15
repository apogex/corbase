"""
src/models.py
─────────────
Readiness Gate evaluation and consolidated models interface.
"""

from __future__ import annotations

from datetime import date, timedelta

import pandas as pd
from typing import List, Optional, Sequence, Tuple

DEFAULT_ASYM_CAUTION = 3.0  # % — walking asymmetry CAUTION trigger
DEFAULT_ASYM_NOGO = 5.0     # % — walking asymmetry NO-GO trigger

# Recovery score is centred at 50 = personal baseline (z = 0); 20 points per SD.
DEFAULT_GO_RECOVERY_MIN = 45       # z ≥ -0.25 → normal / well recovered
DEFAULT_CAUTION_RECOVERY_MIN = 35  # z < -0.75 → clearly below normal
DEFAULT_LOW_DAYS_NOGO = 3          # NO-GO only if recovery is low on ≥ N …
DEFAULT_TREND_WINDOW = 4           # … of the last M days (sustained, not a single bad night)
DEFAULT_HRV_Z_CAUTION = -0.5       # 7-day HRV below the normal band (Plews et al.)
DEFAULT_RHR_CAUTION_DELTA = 3.0    # bpm above 30d RHR baseline -> CAUTION signal
DEFAULT_TEMP_CAUTION_DELTA = 0.35  # °C above wrist temp baseline -> mild CAUTION signal


def asymmetry_window_avg(
    df_health: pd.DataFrame,
    end_date: Optional[date] = None,
    window_days: int = 7,
    stat: str = "mean",
) -> Optional[float]:
    """
    Walking asymmetry (%) over the calendar window [end_date - window_days + 1, end_date].

    Note: Apple's samples are heavily zero-inflated (~85 % exact zeros), so the median
    is almost always 0 and carries no signal — the mean is the default. Pass
    stat="median" or stat="p90" for alternative summaries.
    end_date defaults to the latest date present in df_health. Returns None if no samples.
    Values are expected in percent (loader.py converts Apple's fraction to %).
    """
    if df_health.empty:
        return None
    asym = df_health[df_health["type"] == "Asymmetry"][["date", "value_num"]].dropna()
    if asym.empty:
        return None
    end = end_date or df_health["date"].max().date()
    start = end - timedelta(days=window_days - 1)
    days = asym["date"].dt.date
    window = asym[(days >= start) & (days <= end)]["value_num"]
    if window.empty:
        return None
    if stat == "median":
        return float(window.median())
    if stat == "p90":
        return float(window.quantile(0.9))
    return float(window.mean())


def compute_readiness_gate(
    recovery_score: float,
    acwr: Optional[float],
    asymmetry_7d_avg: Optional[float],
    config: dict,
    recovery_history: Optional[Sequence[float]] = None,
    hrv_z_7d: Optional[float] = None,
    rr_spike: bool = False,
    temp_spike: bool = False,
    rhr: Optional[float] = None,
    rhr_baseline: Optional[float] = None,
    wrist_temp_delta: Optional[float] = None,
) -> Tuple[str, List[str]]:
    """
    Evaluates training readiness based on Recovery Score, EWMA ACWR, Asymmetry and
    the 7-day HRV trend.

    recovery_history : recent daily recovery scores, oldest → newest (today last).
        If given, a recovery score below the caution threshold only triggers NO-GO
        when it is *sustained* (≥ low_days_nogo of the last trend_window days);
        an isolated low day is CAUTION. Without history, a low score is NO-GO.
    hrv_z_7d : z-score of the 7-day rolling ln(SDNN) vs baseline. Below
        `hrv_z_caution` (default -0.5) adds a CAUTION flag.
    """
    gate = config.get("readiness_gate", {})
    personal = config.get("personal", {})
    acwr_cfg = config.get("acwr", {})

    # Recovery thresholds (50 = personal baseline). Legacy *_battery_* keys still honoured.
    go_rec_min = gate.get("go_recovery_min", gate.get("go_battery_min", DEFAULT_GO_RECOVERY_MIN))
    caution_rec_min = gate.get("caution_recovery_min", gate.get("caution_battery_min", DEFAULT_CAUTION_RECOVERY_MIN))
    low_days_nogo = gate.get("low_days_nogo", DEFAULT_LOW_DAYS_NOGO)
    trend_window = gate.get("trend_window_days", DEFAULT_TREND_WINDOW)
    hrv_z_caution = gate.get("hrv_z_caution", DEFAULT_HRV_Z_CAUTION)
    rhr_caution_delta = gate.get("rhr_caution_delta", DEFAULT_RHR_CAUTION_DELTA)
    temp_caution_delta = personal.get("wrist_temp_caution_threshold", DEFAULT_TEMP_CAUTION_DELTA)
    # ACWR thresholds: readiness_gate keys win, then the shared acwr section
    go_acwr_lo = gate.get("go_acwr_low", acwr_cfg.get("sweet_spot_low", 0.8))
    go_acwr_hi = gate.get("go_acwr_high", acwr_cfg.get("sweet_spot_high", 1.3))
    nogo_acwr = gate.get("nogo_acwr", acwr_cfg.get("danger_threshold", 1.5))
    max_asym = personal.get("max_safe_asymmetry", DEFAULT_ASYM_CAUTION)
    hard_asym = personal.get("max_hard_asymmetry", DEFAULT_ASYM_NOGO)

    reasons: List[str] = []
    flags_nogo = 0
    flags_caution = 0

    # 1. Recovery Score
    if recovery_score >= go_rec_min:
        reasons.append(f"✅ Recovery Score {recovery_score:.1f}% ≥ {go_rec_min}% (Normal / well recovered)")
    elif recovery_score >= caution_rec_min:
        reasons.append(f"🟡 Recovery Score {recovery_score:.1f}% (Slightly below baseline)")
        flags_caution += 1
    else:
        hist = [v for v in (recovery_history or []) if v is not None and not pd.isna(v)]
        recent = hist[-trend_window:]
        low_days = sum(1 for v in recent if v < caution_rec_min)
        if recovery_history is None or low_days >= low_days_nogo:
            sustained = f" on {low_days}/{len(recent)} days" if recovery_history is not None else ""
            reasons.append(
                f"🔴 Recovery Score {recovery_score:.1f}% < {caution_rec_min}%{sustained} "
                f"(Sustained fatigue / impaired recovery)"
            )
            flags_nogo += 1
        else:
            if low_days <= 1:
                reasons.append(
                    f"🟡 Recovery Score {recovery_score:.1f}% < {caution_rec_min}% "
                    f"(isolated low day: {low_days}/{len(recent)} recent days low)"
                )
            else:
                reasons.append(
                    f"🟡 Recovery Score {recovery_score:.1f}% < {caution_rec_min}% "
                    f"({low_days}/{len(recent)} recent days below threshold)"
                )
            flags_caution += 1

    # 2. HRV 7-day trend
    if hrv_z_7d is not None and not pd.isna(hrv_z_7d):
        if hrv_z_7d < hrv_z_caution:
            reasons.append(f"🟡 HRV 7-day trend below normal range (z {hrv_z_7d:+.2f} < {hrv_z_caution})")
            flags_caution += 1
        else:
            reasons.append(f"✅ HRV 7-day trend within normal range (z {hrv_z_7d:+.2f})")

    # 3. ACWR
    if acwr is None or pd.isna(acwr):
        reasons.append("⬜ ACWR not available (baseline building)")
    elif acwr > nogo_acwr:
        reasons.append(f"🔴 ACWR {acwr:.2f} > {nogo_acwr} (Spike in acute load / elevated injury risk)")
        flags_nogo += 1
    elif go_acwr_lo <= acwr <= go_acwr_hi:
        reasons.append(f"✅ ACWR {acwr:.2f} in optimal zone [{go_acwr_lo}–{go_acwr_hi}]")
    elif acwr > go_acwr_hi:
        reasons.append(f"🟡 ACWR {acwr:.2f} elevated ({go_acwr_hi}–{nogo_acwr}) — prioritize easy aerobic volume")
        flags_caution += 1
    else:
        reasons.append(f"🟡 ACWR {acwr:.2f} < {go_acwr_lo} (Low acute training stimulus)")
        flags_caution += 1

    # 4. Asymmetry
    if asymmetry_7d_avg is None or pd.isna(asymmetry_7d_avg):
        reasons.append("⬜ Asymmetry data not available")
    elif asymmetry_7d_avg >= hard_asym:
        reasons.append(f"🔴 Gait Asymmetry {asymmetry_7d_avg:.2f}% ≥ {hard_asym}% — High biomechanical risk")
        flags_nogo += 1
    elif asymmetry_7d_avg >= max_asym:
        reasons.append(f"🟡 Gait Asymmetry {asymmetry_7d_avg:.2f}% ≥ {max_asym}% — Monitor running mechanics")
        flags_caution += 1
    else:
        reasons.append(f"✅ Gait Asymmetry {asymmetry_7d_avg:.2f}% < {max_asym}%")

    # 5. Illness / Vitals spikes (Apple Vitals signals)
    if rhr is not None and rhr_baseline is not None and not pd.isna(rhr) and not pd.isna(rhr_baseline):
        rhr_delta = float(rhr) - float(rhr_baseline)
        if rhr_delta >= rhr_caution_delta:
            reasons.append(
                f"🟡 Resting HR elevated: {float(rhr):.0f} bpm (+{rhr_delta:.1f} vs {float(rhr_baseline):.1f} baseline) "
                f"— possible illness or incomplete recovery"
            )
            flags_caution += 1
    if temp_spike:
        reasons.append("🔴 Wrist temperature spike above baseline — possible fever/illness (rest recommended)")
        flags_nogo += 1
    elif (
        wrist_temp_delta is not None
        and not pd.isna(wrist_temp_delta)
        and float(wrist_temp_delta) >= temp_caution_delta
    ):
        reasons.append(
            f"🟡 Wrist temperature mildly elevated (+{float(wrist_temp_delta):.2f}°C vs baseline) "
            f"— monitor for early illness"
        )
        flags_caution += 1
    if rr_spike:
        reasons.append("🟡 Respiratory rate spike above baseline — possible illness or high fatigue")
        flags_caution += 1

    if flags_nogo:
        return "NO-GO", reasons
    if flags_caution:
        return "CAUTION", reasons
    return "GO", reasons
