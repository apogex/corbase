"""
src/models.py
─────────────
Readiness Gate evaluation and consolidated models interface.
"""

from __future__ import annotations

from datetime import date, timedelta
import math
from typing import TYPE_CHECKING, Any, Callable, List, Optional, Sequence, Tuple

if TYPE_CHECKING:
    import pandas as pd

# Conservative fallback adjustment (°C) during luteal phase before enough prior
# luteal wrist-temperature nights exist to build a phase-matched baseline.
LUTEAL_TEMP_FALLBACK_OFFSET = 0.25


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

DEFAULT_ASYM_CAUTION = 3.0  # % - walking asymmetry CAUTION trigger
DEFAULT_ASYM_NOGO = 5.0     # % - walking asymmetry NO-GO trigger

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
    is almost always 0 and carries no signal - the mean is the default. Pass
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
    cycle_phase: Optional[str] = None,
    temp_baseline_mode: Optional[str] = None,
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
        hist = [v for v in (recovery_history or []) if not _is_missing(v)]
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
    if not _is_missing(hrv_z_7d):
        if hrv_z_7d < hrv_z_caution:
            reasons.append(f"🟡 HRV 7-day trend below normal range (z {hrv_z_7d:+.2f} < {hrv_z_caution})")
            flags_caution += 1
        else:
            reasons.append(f"✅ HRV 7-day trend within normal range (z {hrv_z_7d:+.2f})")

    # 3. ACWR
    if _is_missing(acwr):
        reasons.append("⬜ ACWR not available (baseline building)")
    elif acwr > nogo_acwr:
        reasons.append(f"🔴 ACWR {acwr:.2f} > {nogo_acwr} (Spike in acute load / elevated injury risk)")
        flags_nogo += 1
    elif go_acwr_lo <= acwr <= go_acwr_hi:
        reasons.append(f"✅ ACWR {acwr:.2f} in optimal zone [{go_acwr_lo}–{go_acwr_hi}]")
    elif acwr > go_acwr_hi:
        reasons.append(f"🟡 ACWR {acwr:.2f} elevated ({go_acwr_hi}–{nogo_acwr}) - prioritize easy aerobic volume")
        flags_caution += 1
    else:
        reasons.append(f"🟡 ACWR {acwr:.2f} < {go_acwr_lo} (Low acute training stimulus)")
        flags_caution += 1

    # 4. Asymmetry (conditional - only surfaced when elevated above safe threshold)
    if not _is_missing(asymmetry_7d_avg):
        if asymmetry_7d_avg >= hard_asym:
            reasons.append(f"🔴 Gait Asymmetry {asymmetry_7d_avg:.2f}% ≥ {hard_asym}% - High biomechanical risk")
            flags_nogo += 1
        elif asymmetry_7d_avg >= max_asym:
            reasons.append(f"🟡 Gait Asymmetry {asymmetry_7d_avg:.2f}% ≥ {max_asym}% - Monitor running mechanics")
            flags_caution += 1

    # 5. Vitals spikes (Apple Vitals signals)
    if not _is_missing(rhr) and not _is_missing(rhr_baseline):
        rhr_delta = float(rhr) - float(rhr_baseline)
        if rhr_delta >= rhr_caution_delta:
            reasons.append(
                f"🟡 Resting HR elevated: {float(rhr):.0f} bpm (+{rhr_delta:.1f} vs {float(rhr_baseline):.1f} baseline) "
                f"- elevated physiological strain or incomplete recovery"
            )
            flags_caution += 1
    effective_temp_caution = temp_caution_delta + (
        LUTEAL_TEMP_FALLBACK_OFFSET if temp_baseline_mode == "rolling_luteal_fallback" else 0.0
    )
    if temp_spike:
        reasons.append("🔴 Wrist temperature spike above baseline - elevated physiological strain (consider rest and monitor how you feel)")
        flags_nogo += 1
    elif (
        wrist_temp_delta is not None
        and not _is_missing(wrist_temp_delta)
        and float(wrist_temp_delta) >= effective_temp_caution
    ):
        reasons.append(
            f"🟡 Wrist temperature mildly elevated (+{float(wrist_temp_delta):.2f}°C vs baseline) "
            f"- monitor recovery and how you feel"
        )
        flags_caution += 1
    if rr_spike:
        reasons.append("🟡 Respiratory rate spike above baseline - elevated physiological strain or high fatigue")
        flags_caution += 1

    if (
        temp_baseline_mode in ("cycle_follicular", "cycle_luteal", "rolling_luteal_fallback")
        and cycle_phase in ("follicular", "luteal")
    ):
        reasons.append(f"ℹ️ Cycle-aware baselines active ({cycle_phase} phase)")

    if flags_nogo:
        return "NO-GO", reasons
    if flags_caution:
        return "CAUTION", reasons
    return "GO", reasons


_SEVERITY_RANK: dict[str, int] = {
    "danger": 0,
    "caution": 1,
    "positive": 2,
    "info": 3,
    "neutral": 4,
}
_DANGER_SIGNAL_ORDER: dict[str, int] = {
    "temp": 0,
    "recovery": 1,
    "rhr": 2,
    "rr": 3,
    "acwr": 4,
    "gait": 5,
    "hrv": 6,
}
_CAUTION_SIGNAL_ORDER: dict[str, int] = {
    "recovery": 0,
    "temp": 1,
    "rhr": 2,
    "rr": 3,
    "acwr": 4,
    "gait": 5,
    "hrv": 6,
}
_POSITIVE_SIGNAL_ORDER: dict[str, int] = {
    "recovery": 0,
    "hrv": 1,
    "acwr": 2,
}


def _finite_float(val: Any) -> Optional[float]:
    if _is_missing(val):
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def build_readiness_signals(
    recovery_score: Optional[float],
    acwr: Optional[float],
    asymmetry_7d_avg: Optional[float],
    config: dict,
    recovery_history: Optional[Sequence[float]] = None,
    hrv_z_7d: Optional[float] = None,
    rr_spike: bool = False,
    rr_avg: Optional[float] = None,
    rr_baseline: Optional[float] = None,
    temp_spike: bool = False,
    rhr: Optional[float] = None,
    rhr_baseline: Optional[float] = None,
    wrist_temp_delta: Optional[float] = None,
    cycle_phase: Optional[str] = None,
    temp_baseline_mode: Optional[str] = None,
    detail_localizer: Optional[Callable[[str], str]] = None,
) -> List[dict[str, Any]]:
    """
    Build structured readiness signals aligned with compute_readiness_gate thresholds.

    Returns a priority-sorted list suitable for the Cockpit + Micro-Gauge banner,
    hover popovers, and dashboard cross-highlighting.
    """
    gate = config.get("readiness_gate", {})
    personal = config.get("personal", {})
    acwr_cfg = config.get("acwr", {})

    go_rec_min = float(gate.get("go_recovery_min", gate.get("go_battery_min", DEFAULT_GO_RECOVERY_MIN)))
    caution_rec_min = float(
        gate.get("caution_recovery_min", gate.get("caution_battery_min", DEFAULT_CAUTION_RECOVERY_MIN))
    )
    low_days_nogo = int(gate.get("low_days_nogo", DEFAULT_LOW_DAYS_NOGO))
    trend_window = int(gate.get("trend_window_days", DEFAULT_TREND_WINDOW))
    hrv_z_caution = float(gate.get("hrv_z_caution", DEFAULT_HRV_Z_CAUTION))
    rhr_caution_delta = float(gate.get("rhr_caution_delta", DEFAULT_RHR_CAUTION_DELTA))
    temp_caution_delta = float(personal.get("wrist_temp_caution_threshold", DEFAULT_TEMP_CAUTION_DELTA))
    go_acwr_lo = float(gate.get("go_acwr_low", acwr_cfg.get("sweet_spot_low", 0.8)))
    go_acwr_hi = float(gate.get("go_acwr_high", acwr_cfg.get("sweet_spot_high", 1.3)))
    nogo_acwr = float(gate.get("nogo_acwr", acwr_cfg.get("danger_threshold", 1.5)))
    max_asym = float(personal.get("max_safe_asymmetry", DEFAULT_ASYM_CAUTION))
    hard_asym = float(personal.get("max_hard_asymmetry", DEFAULT_ASYM_NOGO))

    def _loc(raw: str) -> str:
        text = detail_localizer(raw) if detail_localizer else raw
        # Strip leading status emoji prefix for clean popover display
        for prefix in ("✅ ", "🟡 ", "🔴 ", "⚠️ ", "⚠ ", "⬜ ", "ℹ️ ", "ℹ "):
            if text.startswith(prefix):
                return text[len(prefix):].strip()
        return text.strip()

    def _fmt_num(val: float) -> str:
        return f"{val:g}"

    signals: List[dict[str, Any]] = []

    # 1. Recovery Score
    rec_val = _finite_float(recovery_score)
    if rec_val is not None:
        go_rec_disp = _fmt_num(go_rec_min)
        caution_rec_disp = _fmt_num(caution_rec_min)
        thresholds: dict[str, Any] = {
            "ok_min": go_rec_min,
            "ok_max": 100.0,
            "low_days": None,
            "window_days": None,
            "cycle_phase": None,
        }
        if rec_val >= go_rec_min:
            sev = "positive"
            state_key = "well_recovered"
            detail = f"Recovery Score {rec_val:.1f}% ≥ {go_rec_disp}% (Normal / well recovered)"
        elif rec_val >= caution_rec_min:
            sev = "caution"
            state_key = "below_baseline"
            detail = f"Recovery Score {rec_val:.1f}% (Slightly below baseline)"
        else:
            hist = [v for v in (_finite_float(x) for x in (recovery_history or [])) if v is not None]
            recent = hist[-trend_window:]
            low_days = sum(1 for v in recent if v < caution_rec_min)
            if recovery_history is not None:
                thresholds["low_days"] = low_days
                thresholds["window_days"] = len(recent)
            if recovery_history is None or low_days >= low_days_nogo:
                sev = "danger"
                state_key = "sustained_low"
                sustained = f" on {low_days}/{len(recent)} days" if recovery_history is not None else ""
                detail = (
                    f"Recovery Score {rec_val:.1f}% < {caution_rec_disp}%{sustained} "
                    f"(Sustained fatigue / impaired recovery)"
                )
            else:
                sev = "caution"
                state_key = "isolated_low"
                if low_days <= 1:
                    detail = (
                        f"Recovery Score {rec_val:.1f}% < {caution_rec_disp}% "
                        f"(isolated low day: {low_days}/{len(recent)} recent days low)"
                    )
                else:
                    detail = (
                        f"Recovery Score {rec_val:.1f}% < {caution_rec_disp}% "
                        f"({low_days}/{len(recent)} recent days below threshold)"
                    )
        signals.append(
            {
                "id": "recovery",
                "severity": sev,
                "value": round(rec_val, 1),
                "delta": None,
                "state_key": state_key,
                "detail": _loc(detail),
                "target_metric": "recovery-score",
                "widget_id": "recovery",
                "thresholds": thresholds,
                "gauge": {
                    "value": round(rec_val, 1),
                    "min": 0.0,
                    "max": 100.0,
                    "ok_min": go_rec_min,
                    "ok_max": 100.0,
                    "unit_kind": "pct",
                },
            }
        )

    # 2. HRV 7-day trend
    hrv_z = _finite_float(hrv_z_7d)
    if hrv_z is not None:
        g_min = min(-1.5, round(hrv_z - 0.3, 2))
        g_max = max(1.5, round(hrv_z + 0.3, 2))
        if hrv_z < hrv_z_caution:
            sev = "caution"
            state_key = "below_norm"
            detail = f"HRV 7-day trend below normal range (z {hrv_z:+.2f} < {_fmt_num(hrv_z_caution)})"
        else:
            sev = "positive"
            state_key = "normal"
            detail = f"HRV 7-day trend within normal range (z {hrv_z:+.2f})"
        signals.append(
            {
                "id": "hrv",
                "severity": sev,
                "value": round(hrv_z, 2),
                "delta": None,
                "state_key": state_key,
                "detail": _loc(detail),
                "target_metric": "hrv",
                "widget_id": "hrv",
                "thresholds": {
                    "ok_min": hrv_z_caution,
                    "ok_max": None,
                    "low_days": None,
                    "window_days": None,
                    "cycle_phase": None,
                },
                "gauge": {
                    "value": round(hrv_z, 2),
                    "min": g_min,
                    "max": g_max,
                    "ok_min": hrv_z_caution,
                    "ok_max": g_max,
                    "unit_kind": "z",
                },
            }
        )

    # 3. ACWR
    acwr_val = _finite_float(acwr)
    if acwr_val is None:
        signals.append(
            {
                "id": "acwr",
                "severity": "neutral",
                "value": None,
                "delta": None,
                "state_key": "unavailable",
                "detail": _loc("ACWR not available (baseline building)"),
                "target_metric": "workload-ratio-acwr",
                "widget_id": "acwr",
                "thresholds": {
                    "ok_min": go_acwr_lo,
                    "ok_max": go_acwr_hi,
                    "low_days": None,
                    "window_days": None,
                    "cycle_phase": None,
                },
                "gauge": None,
            }
        )
    else:
        g_max = max(1.8, round(nogo_acwr + 0.3, 2), round(acwr_val + 0.15, 2))
        if acwr_val > nogo_acwr:
            sev = "danger"
            state_key = "load_spike"
            detail = f"ACWR {acwr_val:.2f} > {_fmt_num(nogo_acwr)} (Spike in acute load / elevated injury risk)"
        elif go_acwr_lo <= acwr_val <= go_acwr_hi:
            sev = "positive"
            state_key = "optimal"
            detail = f"ACWR {acwr_val:.2f} in optimal zone [{_fmt_num(go_acwr_lo)}–{_fmt_num(go_acwr_hi)}]"
        elif acwr_val > go_acwr_hi:
            sev = "caution"
            state_key = "elevated"
            detail = (
                f"ACWR {acwr_val:.2f} elevated ({_fmt_num(go_acwr_hi)}–{_fmt_num(nogo_acwr)}) "
                f"- prioritize easy aerobic volume"
            )
        else:
            sev = "caution"
            state_key = "low_stimulus"
            detail = f"ACWR {acwr_val:.2f} < {_fmt_num(go_acwr_lo)} (Low acute training stimulus)"
        signals.append(
            {
                "id": "acwr",
                "severity": sev,
                "value": round(acwr_val, 2),
                "delta": None,
                "state_key": state_key,
                "detail": _loc(detail),
                "target_metric": "workload-ratio-acwr",
                "widget_id": "acwr",
                "thresholds": {
                    "ok_min": go_acwr_lo,
                    "ok_max": go_acwr_hi,
                    "low_days": None,
                    "window_days": None,
                    "cycle_phase": None,
                },
                "gauge": {
                    "value": round(acwr_val, 2),
                    "min": 0.0,
                    "max": g_max,
                    "ok_min": go_acwr_lo,
                    "ok_max": go_acwr_hi,
                    "unit_kind": "ratio",
                },
            }
        )

    # 4. Gait Asymmetry (conditional - only surfaced when elevated above safe threshold)
    asym_val = _finite_float(asymmetry_7d_avg)
    if asym_val is not None and asym_val >= max_asym:
        g_max = max(hard_asym + 1.0, round(asym_val + 0.5, 2))
        if asym_val >= hard_asym:
            sev = "danger"
            state_key = "high_risk"
            detail = f"Gait Asymmetry {asym_val:.2f}% ≥ {_fmt_num(hard_asym)}% - High biomechanical risk"
        else:
            sev = "caution"
            state_key = "monitor"
            detail = f"Gait Asymmetry {asym_val:.2f}% ≥ {_fmt_num(max_asym)}% - Monitor running mechanics"
        signals.append(
            {
                "id": "gait",
                "severity": sev,
                "value": round(asym_val, 2),
                "delta": None,
                "state_key": state_key,
                "detail": _loc(detail),
                "target_metric": "vitals-overview",
                "widget_id": "vitals",
                "thresholds": {
                    "ok_min": 0.0,
                    "ok_max": max_asym,
                    "low_days": None,
                    "window_days": None,
                    "cycle_phase": None,
                },
                "gauge": {
                    "value": round(asym_val, 2),
                    "min": 0.0,
                    "max": g_max,
                    "ok_min": 0.0,
                    "ok_max": max_asym,
                    "unit_kind": "pct",
                },
            }
        )

    # 5. Elevated Resting HR
    rhr_val = _finite_float(rhr)
    rhr_base = _finite_float(rhr_baseline)
    if rhr_val is not None and rhr_base is not None:
        rhr_delta = rhr_val - rhr_base
        if rhr_delta >= rhr_caution_delta:
            g_max = max(8.0, round(rhr_delta + 1.5, 1))
            detail = (
                f"Resting HR elevated: {rhr_val:.0f} bpm (+{rhr_delta:.1f} vs {rhr_base:.1f} baseline) "
                f"- elevated physiological strain or incomplete recovery"
            )
            signals.append(
                {
                    "id": "rhr",
                    "severity": "caution",
                    "value": round(rhr_val, 1),
                    "delta": round(rhr_delta, 1),
                    "state_key": "elevated",
                    "detail": _loc(detail),
                    "target_metric": "resting-heart-rate",
                    "widget_id": "rhr",
                    "thresholds": {
                        "ok_min": None,
                        "ok_max": rhr_caution_delta,
                        "low_days": None,
                        "window_days": None,
                        "cycle_phase": None,
                    },
                    "gauge": {
                        "value": round(rhr_delta, 1),
                        "min": -4.0,
                        "max": g_max,
                        "ok_min": -4.0,
                        "ok_max": rhr_caution_delta,
                        "unit_kind": "delta_bpm",
                    },
                }
            )

    # 6. Wrist Temperature
    effective_temp_caution = temp_caution_delta + (
        LUTEAL_TEMP_FALLBACK_OFFSET if temp_baseline_mode == "rolling_luteal_fallback" else 0.0
    )
    temp_delta = _finite_float(wrist_temp_delta)
    if temp_spike or (temp_delta is not None and temp_delta >= effective_temp_caution):
        sev = "danger" if temp_spike else "caution"
        state_key = "temp_spike" if temp_spike else "temp_elevated"
        if temp_spike:
            detail = "Wrist temperature spike above baseline - elevated physiological strain (consider rest and monitor how you feel)"
        else:
            detail = (
                f"Wrist temperature mildly elevated (+{temp_delta:.2f}°C vs baseline) "
                f"- monitor recovery and how you feel"
            )
        gauge = None
        if temp_delta is not None:
            g_max = max(1.0, round(temp_delta + 0.25, 2))
            gauge = {
                "value": round(temp_delta, 2),
                "min": -0.4,
                "max": g_max,
                "ok_min": round(-effective_temp_caution, 2),
                "ok_max": round(effective_temp_caution, 2),
                "unit_kind": "delta_c",
            }
        signals.append(
            {
                "id": "temp",
                "severity": sev,
                "value": round(temp_delta, 2) if temp_delta is not None else None,
                "delta": None,
                "state_key": state_key,
                "detail": _loc(detail),
                "target_metric": "vitals-overview",
                "widget_id": "vitals",
                "thresholds": {
                    "ok_min": round(-effective_temp_caution, 2),
                    "ok_max": round(effective_temp_caution, 2),
                    "low_days": None,
                    "window_days": None,
                    "cycle_phase": None,
                },
                "gauge": gauge,
            }
        )

    # 7. Respiratory Rate spike
    if rr_spike:
        rr_val = _finite_float(rr_avg)
        rr_base = _finite_float(rr_baseline)
        rr_delta = round(rr_val - rr_base, 1) if (rr_val is not None and rr_base is not None) else None
        gauge = None
        if rr_val is not None and rr_base is not None:
            g_min = max(8.0, round(rr_base - 3.0, 1))
            g_max = max(round(rr_base + 5.0, 1), round(rr_val + 1.0, 1))
            gauge = {
                "value": round(rr_val, 1),
                "min": g_min,
                "max": g_max,
                "ok_min": max(8.0, round(rr_base - 2.0, 1)),
                "ok_max": round(rr_base + 2.0, 1),
                "unit_kind": "br_min",
            }
        signals.append(
            {
                "id": "rr",
                "severity": "caution",
                "value": round(rr_val, 1) if rr_val is not None else None,
                "delta": rr_delta,
                "state_key": "rr_spike",
                "detail": _loc("Respiratory rate spike above baseline - elevated physiological strain or high fatigue"),
                "target_metric": "vitals-overview",
                "widget_id": "vitals",
                "thresholds": {
                    "ok_min": round(rr_base - 2.0, 1) if rr_base is not None else None,
                    "ok_max": round(rr_base + 2.0, 1) if rr_base is not None else None,
                    "low_days": None,
                    "window_days": None,
                    "cycle_phase": None,
                },
                "gauge": gauge,
            }
        )

    # 8. Cycle-aware baselines note
    if (
        temp_baseline_mode in ("cycle_follicular", "cycle_luteal", "rolling_luteal_fallback")
        and cycle_phase in ("follicular", "luteal")
    ):
        signals.append(
            {
                "id": "cycle",
                "severity": "info",
                "value": None,
                "delta": None,
                "state_key": f"cycle_{cycle_phase}",
                "detail": _loc(f"Cycle-aware baselines active ({cycle_phase} phase)"),
                "target_metric": "vitals-overview",
                "widget_id": "vitals",
                "thresholds": {
                    "ok_min": None,
                    "ok_max": None,
                    "low_days": None,
                    "window_days": None,
                    "cycle_phase": cycle_phase,
                },
                "gauge": None,
            }
        )

    def _sort_key(sig: dict[str, Any]) -> tuple[int, int]:
        sev = str(sig.get("severity") or "neutral")
        sid = str(sig.get("id") or "")
        rank = _SEVERITY_RANK.get(sev, 4)
        if sev == "danger":
            sub = _DANGER_SIGNAL_ORDER.get(sid, 99)
        elif sev == "caution":
            sub = _CAUTION_SIGNAL_ORDER.get(sid, 99)
        elif sev == "positive":
            sub = _POSITIVE_SIGNAL_ORDER.get(sid, 99)
        else:
            sub = 0
        return (rank, sub)

    signals.sort(key=_sort_key)
    return signals
