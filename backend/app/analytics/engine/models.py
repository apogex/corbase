"""
src/models.py
─────────────
Readiness Gate evaluation and consolidated models interface.
"""

from __future__ import annotations

from dataclasses import dataclass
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
DEFAULT_TEMP_SPIKE_DELTA = 0.5     # °C above wrist temp baseline -> spike / NO-GO signal
DEFAULT_RR_SPIKE_THRESHOLD = 1.5   # breaths/min above RR baseline -> spike / CAUTION signal


def precompute_daily_asymmetry(df_health: pd.DataFrame) -> dict[date, tuple[float, int]]:
    """Pre-aggregate daily walking asymmetry into ``{day: (sum, count)}`` for O(1) window queries."""
    if df_health.empty or "type" not in df_health.columns:
        return {}
    asym = df_health.loc[df_health["type"] == "Asymmetry", ["date", "value_num"]].dropna()
    if asym.empty:
        return {}
    grouped = asym.groupby(asym["date"].dt.date)["value_num"].agg(["sum", "count"])
    return {
        day: (float(total), int(cnt))
        for day, total, cnt in zip(grouped.index, grouped["sum"].to_numpy(), grouped["count"].to_numpy())
        if cnt > 0
    }


def asymmetry_window_avg_from_daily(
    daily_asym: dict[date, tuple[float, int]],
    end_date: date,
    window_days: int = 7,
) -> Optional[float]:
    """Compute exact mean walking asymmetry over [end_date - window_days + 1, end_date] in O(window_days)."""
    if not daily_asym:
        return None
    total = 0.0
    count = 0
    for offset in range(window_days):
        entry = daily_asym.get(end_date - timedelta(days=offset))
        if entry is not None:
            total += entry[0]
            count += entry[1]
    return (total / count) if count > 0 else None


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


@dataclass(frozen=True)
class ReadinessThresholds:
    go_rec_min: float
    caution_rec_min: float
    go_rec_raw: Any
    caution_rec_raw: Any
    low_days_nogo: int
    trend_window: int
    hrv_z_caution: float
    hrv_z_caution_raw: Any
    rhr_caution_delta: float
    temp_caution_delta: float
    temp_spike_delta: float
    rr_spike_threshold: float
    go_acwr_lo: float
    go_acwr_hi: float
    nogo_acwr: float
    go_acwr_lo_raw: Any
    go_acwr_hi_raw: Any
    nogo_acwr_raw: Any
    max_asym: float
    hard_asym: float
    max_asym_raw: Any
    hard_asym_raw: Any


_ReadinessThresholds = ReadinessThresholds


def resolve_readiness_thresholds(config: dict) -> ReadinessThresholds:
    gate = config.get("readiness_gate", {})
    personal = config.get("personal", {})
    acwr_cfg = config.get("acwr", {})

    go_rec_raw = gate.get("go_recovery_min", gate.get("go_battery_min", DEFAULT_GO_RECOVERY_MIN))
    caution_rec_raw = gate.get(
        "caution_recovery_min", gate.get("caution_battery_min", DEFAULT_CAUTION_RECOVERY_MIN)
    )
    hrv_z_raw = gate.get("hrv_z_caution", DEFAULT_HRV_Z_CAUTION)
    go_acwr_lo_raw = gate.get("go_acwr_low", acwr_cfg.get("sweet_spot_low", 0.8))
    go_acwr_hi_raw = gate.get("go_acwr_high", acwr_cfg.get("sweet_spot_high", 1.3))
    nogo_acwr_raw = gate.get("nogo_acwr", acwr_cfg.get("danger_threshold", 1.5))
    max_asym_raw = personal.get("max_safe_asymmetry", DEFAULT_ASYM_CAUTION)
    hard_asym_raw = personal.get("max_hard_asymmetry", DEFAULT_ASYM_NOGO)

    return ReadinessThresholds(
        go_rec_min=float(go_rec_raw),
        caution_rec_min=float(caution_rec_raw),
        go_rec_raw=go_rec_raw,
        caution_rec_raw=caution_rec_raw,
        low_days_nogo=int(gate.get("low_days_nogo", DEFAULT_LOW_DAYS_NOGO)),
        trend_window=int(gate.get("trend_window_days", DEFAULT_TREND_WINDOW)),
        hrv_z_caution=float(hrv_z_raw),
        hrv_z_caution_raw=hrv_z_raw,
        rhr_caution_delta=float(gate.get("rhr_caution_delta", DEFAULT_RHR_CAUTION_DELTA)),
        temp_caution_delta=float(personal.get("wrist_temp_caution_threshold", DEFAULT_TEMP_CAUTION_DELTA)),
        temp_spike_delta=float(personal.get("wrist_temp_spike_threshold", DEFAULT_TEMP_SPIKE_DELTA)),
        rr_spike_threshold=float(personal.get("rr_spike_threshold", DEFAULT_RR_SPIKE_THRESHOLD)),
        go_acwr_lo=float(go_acwr_lo_raw),
        go_acwr_hi=float(go_acwr_hi_raw),
        nogo_acwr=float(nogo_acwr_raw),
        go_acwr_lo_raw=go_acwr_lo_raw,
        go_acwr_hi_raw=go_acwr_hi_raw,
        nogo_acwr_raw=nogo_acwr_raw,
        max_asym=float(max_asym_raw),
        hard_asym=float(hard_asym_raw),
        max_asym_raw=max_asym_raw,
        hard_asym_raw=hard_asym_raw,
    )


_resolve_readiness_thresholds = resolve_readiness_thresholds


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


def _strip_status_prefix(text: str) -> str:
    for prefix in ("✅ ", "🟡 ", "🔴 ", "⚠️ ", "⚠ ", "⬜ ", "ℹ️ ", "ℹ "):
        if text.startswith(prefix):
            return text[len(prefix):].strip()
    return text.strip()


def _evaluate_readiness(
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
    *,
    include_reason_for_missing_recovery: bool = False,
) -> Tuple[str, List[str], List[dict[str, Any]]]:
    """Single source of truth evaluating readiness status, reason lines, and structured signals."""
    th = _resolve_readiness_thresholds(config)

    def _fmt_num(val: float) -> str:
        return f"{val:g}"

    reasons: List[str] = []
    signals: List[dict[str, Any]] = []
    flags_nogo = 0
    flags_caution = 0

    # 1. Recovery Score
    rec_val = _finite_float(recovery_score)
    if rec_val is not None or include_reason_for_missing_recovery:
        rec_num = float(recovery_score) if rec_val is None else rec_val
        go_rec_disp = _fmt_num(th.go_rec_min)
        caution_rec_disp = _fmt_num(th.caution_rec_min)
        rec_thresholds: dict[str, Any] = {
            "ok_min": th.go_rec_min,
            "ok_max": 100.0,
            "low_days": None,
            "window_days": None,
            "cycle_phase": None,
        }
        if rec_num >= th.go_rec_min:
            sev = "positive"
            state_key = "well_recovered"
            reasons.append(f"✅ Recovery Score {rec_num:.1f}% ≥ {th.go_rec_raw}% (Normal / well recovered)")
            detail = f"Recovery Score {rec_num:.1f}% ≥ {go_rec_disp}% (Normal / well recovered)"
        elif rec_num >= th.caution_rec_min:
            sev = "caution"
            state_key = "below_baseline"
            reasons.append(f"🟡 Recovery Score {rec_num:.1f}% (Slightly below baseline)")
            detail = f"Recovery Score {rec_num:.1f}% (Slightly below baseline)"
            flags_caution += 1
        else:
            hist = [v for v in (_finite_float(x) for x in (recovery_history or [])) if v is not None]
            recent = hist[-th.trend_window:]
            low_days = sum(1 for v in recent if v < th.caution_rec_min)
            if recovery_history is not None:
                rec_thresholds["low_days"] = low_days
                rec_thresholds["window_days"] = len(recent)
            if recovery_history is None or low_days >= th.low_days_nogo:
                sev = "danger"
                state_key = "sustained_low"
                sustained = f" on {low_days}/{len(recent)} days" if recovery_history is not None else ""
                reasons.append(
                    f"🔴 Recovery Score {rec_num:.1f}% < {th.caution_rec_raw}%{sustained} "
                    f"(Sustained fatigue / impaired recovery)"
                )
                detail = (
                    f"Recovery Score {rec_num:.1f}% < {caution_rec_disp}%{sustained} "
                    f"(Sustained fatigue / impaired recovery)"
                )
                flags_nogo += 1
            else:
                sev = "caution"
                state_key = "isolated_low"
                if low_days <= 1:
                    reasons.append(
                        f"🟡 Recovery Score {rec_num:.1f}% < {th.caution_rec_raw}% "
                        f"(isolated low day: {low_days}/{len(recent)} recent days low)"
                    )
                    detail = (
                        f"Recovery Score {rec_num:.1f}% < {caution_rec_disp}% "
                        f"(isolated low day: {low_days}/{len(recent)} recent days low)"
                    )
                else:
                    reasons.append(
                        f"🟡 Recovery Score {rec_num:.1f}% < {th.caution_rec_raw}% "
                        f"({low_days}/{len(recent)} recent days below threshold)"
                    )
                    detail = (
                        f"Recovery Score {rec_num:.1f}% < {caution_rec_disp}% "
                        f"({low_days}/{len(recent)} recent days below threshold)"
                    )
                flags_caution += 1
        if rec_val is not None:
            signals.append(
                {
                    "id": "recovery",
                    "severity": sev,
                    "value": round(rec_val, 1),
                    "delta": None,
                    "state_key": state_key,
                    "detail": detail,
                    "target_metric": "recovery-score",
                    "widget_id": "recovery",
                    "thresholds": rec_thresholds,
                    "gauge": {
                        "value": round(rec_val, 1),
                        "min": 0.0,
                        "max": 100.0,
                        "ok_min": th.go_rec_min,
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
        if hrv_z < th.hrv_z_caution:
            sev = "caution"
            state_key = "below_norm"
            reasons.append(f"🟡 HRV 7-day trend below normal range (z {hrv_z:+.2f} < {th.hrv_z_caution_raw})")
            detail = f"HRV 7-day trend below normal range (z {hrv_z:+.2f} < {_fmt_num(th.hrv_z_caution)})"
            flags_caution += 1
        else:
            sev = "positive"
            state_key = "normal"
            reasons.append(f"✅ HRV 7-day trend within normal range (z {hrv_z:+.2f})")
            detail = f"HRV 7-day trend within normal range (z {hrv_z:+.2f})"
        signals.append(
            {
                "id": "hrv",
                "severity": sev,
                "value": round(hrv_z, 2),
                "delta": None,
                "state_key": state_key,
                "detail": detail,
                "target_metric": "hrv",
                "widget_id": "hrv",
                "thresholds": {
                    "ok_min": th.hrv_z_caution,
                    "ok_max": None,
                    "low_days": None,
                    "window_days": None,
                    "cycle_phase": None,
                },
                "gauge": {
                    "value": round(hrv_z, 2),
                    "min": g_min,
                    "max": g_max,
                    "ok_min": th.hrv_z_caution,
                    "ok_max": g_max,
                    "unit_kind": "z",
                },
            }
        )

    # 3. ACWR
    acwr_val = _finite_float(acwr)
    if acwr_val is None:
        reasons.append("⬜ ACWR not available (baseline building)")
        signals.append(
            {
                "id": "acwr",
                "severity": "neutral",
                "value": None,
                "delta": None,
                "state_key": "unavailable",
                "detail": "ACWR not available (baseline building)",
                "target_metric": "workload-ratio-acwr",
                "widget_id": "acwr",
                "thresholds": {
                    "ok_min": th.go_acwr_lo,
                    "ok_max": th.go_acwr_hi,
                    "low_days": None,
                    "window_days": None,
                    "cycle_phase": None,
                },
                "gauge": None,
            }
        )
    else:
        g_max = max(1.8, round(th.nogo_acwr + 0.3, 2), round(acwr_val + 0.15, 2))
        if acwr_val > th.nogo_acwr:
            sev = "danger"
            state_key = "load_spike"
            reasons.append(f"🔴 ACWR {acwr_val:.2f} > {th.nogo_acwr_raw} (Spike in acute load / elevated injury risk)")
            detail = f"ACWR {acwr_val:.2f} > {_fmt_num(th.nogo_acwr)} (Spike in acute load / elevated injury risk)"
            flags_nogo += 1
        elif th.go_acwr_lo <= acwr_val <= th.go_acwr_hi:
            sev = "positive"
            state_key = "optimal"
            reasons.append(f"✅ ACWR {acwr_val:.2f} in optimal zone [{th.go_acwr_lo_raw}–{th.go_acwr_hi_raw}]")
            detail = f"ACWR {acwr_val:.2f} in optimal zone [{_fmt_num(th.go_acwr_lo)}–{_fmt_num(th.go_acwr_hi)}]"
        elif acwr_val > th.go_acwr_hi:
            sev = "caution"
            state_key = "elevated"
            reasons.append(
                f"🟡 ACWR {acwr_val:.2f} elevated ({th.go_acwr_hi_raw}–{th.nogo_acwr_raw}) - prioritize easy aerobic volume"
            )
            detail = (
                f"ACWR {acwr_val:.2f} elevated ({_fmt_num(th.go_acwr_hi)}–{_fmt_num(th.nogo_acwr)}) "
                f"- prioritize easy aerobic volume"
            )
            flags_caution += 1
        else:
            sev = "caution"
            state_key = "low_stimulus"
            reasons.append(f"🟡 ACWR {acwr_val:.2f} < {th.go_acwr_lo_raw} (Low acute training stimulus)")
            detail = f"ACWR {acwr_val:.2f} < {_fmt_num(th.go_acwr_lo)} (Low acute training stimulus)"
            flags_caution += 1
        signals.append(
            {
                "id": "acwr",
                "severity": sev,
                "value": round(acwr_val, 2),
                "delta": None,
                "state_key": state_key,
                "detail": detail,
                "target_metric": "workload-ratio-acwr",
                "widget_id": "acwr",
                "thresholds": {
                    "ok_min": th.go_acwr_lo,
                    "ok_max": th.go_acwr_hi,
                    "low_days": None,
                    "window_days": None,
                    "cycle_phase": None,
                },
                "gauge": {
                    "value": round(acwr_val, 2),
                    "min": 0.0,
                    "max": g_max,
                    "ok_min": th.go_acwr_lo,
                    "ok_max": th.go_acwr_hi,
                    "unit_kind": "ratio",
                },
            }
        )

    # 4. Gait Asymmetry (conditional - only surfaced when elevated above safe threshold)
    asym_val = _finite_float(asymmetry_7d_avg)
    if asym_val is not None and asym_val >= th.max_asym:
        g_max = max(th.hard_asym + 1.0, round(asym_val + 0.5, 2))
        if asym_val >= th.hard_asym:
            sev = "danger"
            state_key = "high_risk"
            reasons.append(f"🔴 Gait Asymmetry {asym_val:.2f}% ≥ {th.hard_asym_raw}% - High biomechanical risk")
            detail = f"Gait Asymmetry {asym_val:.2f}% ≥ {_fmt_num(th.hard_asym)}% - High biomechanical risk"
            flags_nogo += 1
        else:
            sev = "caution"
            state_key = "monitor"
            reasons.append(f"🟡 Gait Asymmetry {asym_val:.2f}% ≥ {th.max_asym_raw}% - Monitor running mechanics")
            detail = f"Gait Asymmetry {asym_val:.2f}% ≥ {_fmt_num(th.max_asym)}% - Monitor running mechanics"
            flags_caution += 1
        signals.append(
            {
                "id": "gait",
                "severity": sev,
                "value": round(asym_val, 2),
                "delta": None,
                "state_key": state_key,
                "detail": detail,
                "target_metric": "vitals-overview",
                "widget_id": "vitals",
                "thresholds": {
                    "ok_min": 0.0,
                    "ok_max": th.max_asym,
                    "low_days": None,
                    "window_days": None,
                    "cycle_phase": None,
                },
                "gauge": {
                    "value": round(asym_val, 2),
                    "min": 0.0,
                    "max": g_max,
                    "ok_min": 0.0,
                    "ok_max": th.max_asym,
                    "unit_kind": "pct",
                },
            }
        )

    # 5. Elevated Resting HR
    rhr_val = _finite_float(rhr)
    rhr_base = _finite_float(rhr_baseline)
    if rhr_val is not None and rhr_base is not None:
        rhr_delta = rhr_val - rhr_base
        if rhr_delta >= th.rhr_caution_delta:
            g_max = max(8.0, round(rhr_delta + 1.5, 1))
            detail = (
                f"Resting HR elevated: {rhr_val:.0f} bpm (+{rhr_delta:.1f} vs {rhr_base:.1f} baseline) "
                f"- elevated physiological strain or incomplete recovery"
            )
            reasons.append(f"🟡 {detail}")
            signals.append(
                {
                    "id": "rhr",
                    "severity": "caution",
                    "value": round(rhr_val, 1),
                    "delta": round(rhr_delta, 1),
                    "state_key": "elevated",
                    "detail": detail,
                    "target_metric": "resting-heart-rate",
                    "widget_id": "rhr",
                    "thresholds": {
                        "ok_min": None,
                        "ok_max": th.rhr_caution_delta,
                        "low_days": None,
                        "window_days": None,
                        "cycle_phase": None,
                    },
                    "gauge": {
                        "value": round(rhr_delta, 1),
                        "min": -4.0,
                        "max": g_max,
                        "ok_min": -4.0,
                        "ok_max": th.rhr_caution_delta,
                        "unit_kind": "delta_bpm",
                    },
                }
            )
            flags_caution += 1

    # 6. Wrist Temperature
    effective_temp_caution = th.temp_caution_delta + (
        LUTEAL_TEMP_FALLBACK_OFFSET if temp_baseline_mode == "rolling_luteal_fallback" else 0.0
    )
    temp_delta = _finite_float(wrist_temp_delta)
    if temp_spike or (temp_delta is not None and temp_delta >= effective_temp_caution):
        if temp_spike:
            sev = "danger"
            state_key = "temp_spike"
            detail = "Wrist temperature spike above baseline - elevated physiological strain (consider rest and monitor how you feel)"
            reasons.append(f"🔴 {detail}")
            flags_nogo += 1
        else:
            sev = "caution"
            state_key = "temp_elevated"
            detail = (
                f"Wrist temperature mildly elevated (+{temp_delta:.2f}°C vs baseline) "
                f"- monitor recovery and how you feel"
            )
            reasons.append(f"🟡 {detail}")
            flags_caution += 1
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
                "detail": detail,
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
        detail = "Respiratory rate spike above baseline - elevated physiological strain or high fatigue"
        reasons.append(f"🟡 {detail}")
        flags_caution += 1
        rr_val = _finite_float(rr_avg)
        rr_base = _finite_float(rr_baseline)
        rr_delta = round(rr_val - rr_base, 1) if (rr_val is not None and rr_base is not None) else None
        rr_thr = th.rr_spike_threshold
        gauge = None
        if rr_val is not None and rr_base is not None:
            g_min = max(8.0, round(rr_base - max(2.0, rr_thr + 1.0), 1))
            g_max = max(round(rr_base + max(4.0, rr_thr * 2.5), 1), round(rr_val + 1.0, 1))
            gauge = {
                "value": round(rr_val, 1),
                "min": g_min,
                "max": g_max,
                "ok_min": max(8.0, round(rr_base - rr_thr, 1)),
                "ok_max": round(rr_base + rr_thr, 1),
                "unit_kind": "br_min",
            }
        signals.append(
            {
                "id": "rr",
                "severity": "caution",
                "value": round(rr_val, 1) if rr_val is not None else None,
                "delta": rr_delta,
                "state_key": "rr_spike",
                "detail": detail,
                "target_metric": "vitals-overview",
                "widget_id": "vitals",
                "thresholds": {
                    "ok_min": round(rr_base - rr_thr, 1) if rr_base is not None else None,
                    "ok_max": round(rr_base + rr_thr, 1) if rr_base is not None else None,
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
        detail = f"Cycle-aware baselines active ({cycle_phase} phase)"
        reasons.append(f"ℹ️ {detail}")
        signals.append(
            {
                "id": "cycle",
                "severity": "info",
                "value": None,
                "delta": None,
                "state_key": f"cycle_{cycle_phase}",
                "detail": detail,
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

    if flags_nogo:
        status = "NO-GO"
    elif flags_caution:
        status = "CAUTION"
    else:
        status = "GO"
    return status, reasons, signals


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
    status, reasons, _ = _evaluate_readiness(
        recovery_score=recovery_score,
        acwr=acwr,
        asymmetry_7d_avg=asymmetry_7d_avg,
        config=config,
        recovery_history=recovery_history,
        hrv_z_7d=hrv_z_7d,
        rr_spike=rr_spike,
        temp_spike=temp_spike,
        rhr=rhr,
        rhr_baseline=rhr_baseline,
        wrist_temp_delta=wrist_temp_delta,
        cycle_phase=cycle_phase,
        temp_baseline_mode=temp_baseline_mode,
        include_reason_for_missing_recovery=True,
    )
    return status, reasons


def evaluate_readiness(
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
) -> Tuple[str, List[str], List[dict[str, Any]]]:
    """
    Single source of truth returning (status, reasons, priority-sorted signals)
    evaluated live against the given athlete config.
    """
    status, reasons, signals = _evaluate_readiness(
        recovery_score=recovery_score,
        acwr=acwr,
        asymmetry_7d_avg=asymmetry_7d_avg,
        config=config,
        recovery_history=recovery_history,
        hrv_z_7d=hrv_z_7d,
        rr_spike=rr_spike,
        rr_avg=rr_avg,
        rr_baseline=rr_baseline,
        temp_spike=temp_spike,
        rhr=rhr,
        rhr_baseline=rhr_baseline,
        wrist_temp_delta=wrist_temp_delta,
        cycle_phase=cycle_phase,
        temp_baseline_mode=temp_baseline_mode,
    )

    if detail_localizer is not None:
        for sig in signals:
            sig["detail"] = _strip_status_prefix(detail_localizer(str(sig["detail"])))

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
    return status, reasons, signals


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
    _, _, signals = evaluate_readiness(
        recovery_score=recovery_score,
        acwr=acwr,
        asymmetry_7d_avg=asymmetry_7d_avg,
        config=config,
        recovery_history=recovery_history,
        hrv_z_7d=hrv_z_7d,
        rr_spike=rr_spike,
        rr_avg=rr_avg,
        rr_baseline=rr_baseline,
        temp_spike=temp_spike,
        rhr=rhr,
        rhr_baseline=rhr_baseline,
        wrist_temp_delta=wrist_temp_delta,
        cycle_phase=cycle_phase,
        temp_baseline_mode=temp_baseline_mode,
        detail_localizer=detail_localizer,
    )
    return signals
