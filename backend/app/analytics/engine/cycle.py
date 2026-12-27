"""Causal menstrual cycle reconstruction and phase classification for cycle-aware baselines."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any, Optional

import numpy as np
import pandas as pd

CYCLE_COLUMNS = [
    "day",
    "cycle_phase",
    "cycle_day",
    "cycle_length_est",
    "is_irregular",
    "ovulation_confirmed",
]

MIN_CYCLE_LEN = 21
MAX_CYCLE_LEN = 40
LUTEAL_LEN = 14
OVERDUE_GRACE_DAYS = 5
PERIOD_CLUSTER_GAP_DAYS = 5

_MENSTRUAL_TYPES = frozenset({
    "MenstrualFlow",
    "HKCategoryTypeIdentifierMenstrualFlow",
})
_OVULATION_TYPES = frozenset({
    "OvulationTestResult",
    "HKCategoryTypeIdentifierOvulationTestResult",
})
_CONTRACEPTIVE_TYPES = frozenset({
    "Contraceptive",
    "HKCategoryTypeIdentifierContraceptive",
})
_PREGNANCY_TYPES = frozenset({
    "Pregnancy",
    "HKCategoryTypeIdentifierPregnancy",
})
_LACTATION_TYPES = frozenset({
    "Lactation",
    "HKCategoryTypeIdentifierLactation",
})


def is_cycle_baselines_enabled(config: dict) -> bool:
    """Return False only if the user explicitly opted out of cycle-aware baselines."""
    cycle_cfg = config.get("cycle")
    if isinstance(cycle_cfg, dict) and cycle_cfg.get("enabled") is False:
        return False
    personal_cfg = config.get("personal")
    if isinstance(personal_cfg, dict) and personal_cfg.get("cycle_aware_baselines") is False:
        return False
    return True


def _is_bleeding_value(val: Any, val_num: Any) -> bool:
    s = "" if val is None or (isinstance(val, float) and np.isnan(val)) else str(val).strip().lower()
    if s:
        if "none" in s or s in ("no_flow", "0", "0.0", "false", "no"):
            return False
        return True
    if val_num is not None and not pd.isna(val_num):
        try:
            return float(val_num) > 0.0
        except (TypeError, ValueError):
            return False
    return False


def _is_positive_lh_surge(val: Any, val_num: Any) -> bool:
    s = "" if val is None or (isinstance(val, float) and np.isnan(val)) else str(val).strip().lower()
    if not s:
        return False
    if "estrogensurge" in s or "negative" in s or "indeterminate" in s:
        return False
    return any(
        token in s
        for token in ("luteinizinghormonesurge", "positive", "lh_surge", "lhsurge", "surge")
    )


def _contraceptive_duration_days(val: Any) -> int:
    s = "" if val is None or (isinstance(val, float) and np.isnan(val)) else str(val).strip().lower()
    if any(k in s for k in ("implant", "intrauterinedevice", "iud")):
        return 365
    if "injection" in s:
        return 90
    return 35


def _to_date_series(series: pd.Series) -> pd.Series:
    return pd.to_datetime(series).dt.date


def _cluster_bleeding_episodes(bleed_days: list[date]) -> list[tuple[date, date]]:
    if not bleed_days:
        return []
    ordered = sorted(set(bleed_days))
    episodes: list[tuple[date, date]] = []
    ep_start = ordered[0]
    ep_end = ordered[0]
    for d in ordered[1:]:
        if (d - ep_end).days <= PERIOD_CLUSTER_GAP_DAYS:
            ep_end = d
        else:
            episodes.append((ep_start, ep_end))
            ep_start = d
            ep_end = d
    episodes.append((ep_start, ep_end))
    return episodes


def _next_bleed_after(bleed_days: list[date], threshold: date) -> Optional[date]:
    for d in bleed_days:
        if d > threshold:
            return d
    return None


def _build_suppressed_days(
    df: pd.DataFrame,
    raw_bleed_days: list[date],
    target_end: date,
) -> set[date]:
    suppressed: set[date] = set()
    has_end = "end" in df.columns

    def _add_span(start_d: date, end_d: date) -> None:
        capped_end = min(end_d, target_end)
        if capped_end < start_d:
            return
        cur = start_d
        while cur <= capped_end:
            suppressed.add(cur)
            cur += timedelta(days=1)

    has_val = "value" in df.columns

    def _span_iter(mask: pd.Series):
        part = df.loc[mask]
        if part.empty:
            return
        dates_col = pd.to_datetime(part["date"]).tolist()
        ends_col = pd.to_datetime(part["end"]).tolist() if has_end else [pd.NaT] * len(part)
        vals_col = part["value"].tolist() if has_val else [None] * len(part)
        yield from zip(dates_col, ends_col, vals_col)

    for s_dt, e_dt, _ in _span_iter(df["type"].isin(_PREGNANCY_TYPES)):
        if pd.isna(s_dt):
            continue
        start_d = s_dt.date()
        if pd.notna(e_dt) and e_dt > s_dt:
            end_d = e_dt.date()
        else:
            nxt = _next_bleed_after(raw_bleed_days, start_d + timedelta(days=30))
            end_d = min(nxt - timedelta(days=1), start_d + timedelta(days=280)) if nxt else start_d + timedelta(days=280)
        _add_span(start_d, end_d)

    for s_dt, e_dt, _ in _span_iter(df["type"].isin(_LACTATION_TYPES)):
        if pd.isna(s_dt):
            continue
        start_d = s_dt.date()
        if pd.notna(e_dt) and e_dt > s_dt:
            end_d = e_dt.date()
        else:
            nxt = _next_bleed_after(raw_bleed_days, start_d + timedelta(days=30))
            end_d = min(nxt - timedelta(days=1), start_d + timedelta(days=180)) if nxt else start_d + timedelta(days=180)
        _add_span(start_d, end_d)

    for s_dt, e_dt, val in _span_iter(df["type"].isin(_CONTRACEPTIVE_TYPES)):
        if pd.isna(s_dt):
            continue
        start_d = s_dt.date()
        if pd.notna(e_dt) and e_dt > s_dt:
            end_d = e_dt.date()
        else:
            dur = _contraceptive_duration_days(val)
            end_d = start_d + timedelta(days=dur)
        _add_span(start_d, end_d)

    return suppressed


def _latest_lh_in_window(lh_days: list[date], lo: date, hi: date) -> Optional[date]:
    candidates = [d for d in lh_days if lo <= d <= hi]
    return candidates[-1] if candidates else None


def _is_recent_irregular(valid_lengths: list[int]) -> bool:
    recent = valid_lengths[-6:]
    if len(recent) < 3:
        return False
    if (max(recent) - min(recent)) > 10:
        return True
    return float(np.std(recent, ddof=1)) > 5.0


def classify_cycle_phases(
    df_health: pd.DataFrame,
    end_date: Optional[date] = None,
) -> pd.DataFrame:
    """
    Reconstruct causal menstrual cycle phases from Apple Health Cycle Tracking events.

    Returns DataFrame with columns:
      day, cycle_phase, cycle_day, cycle_length_est, is_irregular, ovulation_confirmed
    where cycle_phase ∈ {"follicular", "luteal", "suppressed", "unknown"}.
    """
    if df_health is None or df_health.empty or "type" not in df_health.columns:
        return pd.DataFrame(columns=CYCLE_COLUMNS)

    all_cycle_types = (
        _MENSTRUAL_TYPES
        | _OVULATION_TYPES
        | _CONTRACEPTIVE_TYPES
        | _PREGNANCY_TYPES
        | _LACTATION_TYPES
    )
    sub = df_health[df_health["type"].isin(all_cycle_types)].copy()
    if sub.empty:
        return pd.DataFrame(columns=CYCLE_COLUMNS)

    sub["date"] = pd.to_datetime(sub["date"])
    sub = sub.dropna(subset=["date"]).sort_values("date").reset_index(drop=True)
    if sub.empty:
        return pd.DataFrame(columns=CYCLE_COLUMNS)

    if end_date is not None:
        target_end = end_date
        sub = sub[_to_date_series(sub["date"]) <= target_end].reset_index(drop=True)
        if sub.empty:
            return pd.DataFrame(columns=CYCLE_COLUMNS)
    else:
        target_end = max(
            _to_date_series(df_health["date"].dropna()).max(),
            _to_date_series(sub["date"]).max(),
        )

    has_val = "value" in sub.columns
    has_num = "value_num" in sub.columns

    menst = sub.loc[sub["type"].isin(_MENSTRUAL_TYPES)]
    raw_bleed_days = sorted(
        {
            dt.date()
            for dt, val, vnum in zip(
                menst["date"].tolist(),
                menst["value"].tolist() if has_val else [None] * len(menst),
                menst["value_num"].tolist() if has_num else [None] * len(menst),
            )
            if _is_bleeding_value(val, vnum)
        }
    )

    ovul = sub.loc[sub["type"].isin(_OVULATION_TYPES)]
    lh_days = sorted(
        {
            dt.date()
            for dt, val, vnum in zip(
                ovul["date"].tolist(),
                ovul["value"].tolist() if has_val else [None] * len(ovul),
                ovul["value_num"].tolist() if has_num else [None] * len(ovul),
            )
            if _is_positive_lh_surge(val, vnum)
        }
    )

    suppressed_days = _build_suppressed_days(sub, raw_bleed_days, target_end)

    natural_bleed_days = [d for d in raw_bleed_days if d not in suppressed_days]
    episodes = _cluster_bleeding_episodes(natural_bleed_days)
    period_starts = [ep[0] for ep in episodes]

    if not period_starts and not suppressed_days:
        return pd.DataFrame(columns=CYCLE_COLUMNS)

    start_candidates: list[date] = []
    if period_starts:
        start_candidates.append(period_starts[0])
    if suppressed_days:
        start_candidates.append(min(suppressed_days))
    first_day = min(start_candidates)

    records: dict[date, dict[str, Any]] = {}

    def _set_day(
        d: date,
        phase: str,
        cycle_day: Optional[int],
        cycle_length_est: Optional[int],
        is_irregular: bool,
        ov_confirmed: bool,
    ) -> None:
        if d < first_day or d > target_end:
            return
        records[d] = {
            "day": d,
            "cycle_phase": phase,
            "cycle_day": cycle_day,
            "cycle_length_est": cycle_length_est,
            "is_irregular": bool(is_irregular),
            "ovulation_confirmed": bool(ov_confirmed),
        }

    # Pre-populate suppressed days (and any days before first period_start)
    cur = first_day
    while cur <= target_end:
        if cur in suppressed_days:
            _set_day(cur, "suppressed", None, None, False, False)
        elif not period_starts or cur < period_starts[0]:
            _set_day(cur, "unknown", None, None, False, False)
        cur += timedelta(days=1)

    valid_lengths: list[int] = []

    # Closed cycles
    for i in range(len(period_starts) - 1):
        c_start = period_starts[i]
        c_next = period_starts[i + 1]
        c_end = c_next - timedelta(days=1)
        length = (c_next - c_start).days

        # Check if any day in this interval is suppressed
        has_suppression = any(
            (c_start + timedelta(days=offset)) in suppressed_days
            for offset in range(max(0, length))
        )
        if has_suppression:
            d = c_start
            while d <= c_end:
                if d in suppressed_days:
                    _set_day(d, "suppressed", None, None, False, False)
                else:
                    _set_day(d, "unknown", None, None, False, False)
                d += timedelta(days=1)
            continue

        prior_irregular = _is_recent_irregular(valid_lengths)
        lh_lo = c_start + timedelta(days=7)
        lh_hi = c_next - timedelta(days=8)
        lh_day = _latest_lh_in_window(lh_days, lh_lo, lh_hi) if lh_hi >= lh_lo else None

        if MIN_CYCLE_LEN <= length <= MAX_CYCLE_LEN:
            valid_lengths.append(length)
            cur_irregular = _is_recent_irregular(valid_lengths)
            if lh_day is not None:
                ov_day = lh_day + timedelta(days=1)
                ov_confirmed = True
            else:
                ov_day = c_next - timedelta(days=LUTEAL_LEN)
                ov_confirmed = False
            d = c_start
            while d <= c_end:
                cd = (d - c_start).days + 1
                phase = "follicular" if d <= ov_day else "luteal"
                _set_day(d, phase, cd, length, cur_irregular, ov_confirmed)
                d += timedelta(days=1)
        else:
            # Spotting (<21d) or missed period / logging gap (>40d): exclude from valid lengths
            if lh_day is not None:
                ov_day = lh_day + timedelta(days=1)
                luteal_cap = min(ov_day + timedelta(days=16), c_end)
                d = c_start
                while d <= c_end:
                    cd = (d - c_start).days + 1
                    if d <= ov_day:
                        phase = "follicular"
                    elif d <= luteal_cap:
                        phase = "luteal"
                    else:
                        phase = "unknown"
                    _set_day(d, phase, cd, None, prior_irregular, True)
                    d += timedelta(days=1)
            else:
                d = c_start
                while d <= c_end:
                    cd = (d - c_start).days + 1
                    _set_day(d, "unknown", cd, None, prior_irregular, False)
                    d += timedelta(days=1)

    # Current open cycle
    if period_starts:
        last_start = period_starts[-1]
        recent_valid = valid_lengths[-6:]
        is_irregular = _is_recent_irregular(valid_lengths)
        typical_len: Optional[int] = (
            int(round(float(np.median(recent_valid)))) if recent_valid else None
        )

        lh_lo = last_start + timedelta(days=6)
        lh_hi = min(last_start + timedelta(days=30), target_end)
        lh_day = _latest_lh_in_window(lh_days, lh_lo, lh_hi) if lh_hi >= lh_lo else None

        if lh_day is not None:
            ov_day = lh_day + timedelta(days=1)
            expected_end = ov_day + timedelta(days=LUTEAL_LEN + OVERDUE_GRACE_DAYS)
            d = last_start
            while d <= target_end:
                if d in suppressed_days:
                    _set_day(d, "suppressed", None, None, False, False)
                else:
                    cd = (d - last_start).days + 1
                    if d <= ov_day:
                        phase = "follicular"
                    elif d <= expected_end:
                        phase = "luteal"
                    else:
                        phase = "unknown"
                    _set_day(d, phase, cd, typical_len, is_irregular, True)
                d += timedelta(days=1)
        elif typical_len is not None and not is_irregular:
            ov_offset = max(8, typical_len - LUTEAL_LEN)
            d = last_start
            while d <= target_end:
                if d in suppressed_days:
                    _set_day(d, "suppressed", None, None, False, False)
                else:
                    cd = (d - last_start).days + 1
                    if 1 <= cd <= ov_offset:
                        phase = "follicular"
                    elif ov_offset < cd <= typical_len + OVERDUE_GRACE_DAYS:
                        phase = "luteal"
                    else:
                        phase = "unknown"
                    _set_day(d, phase, cd, typical_len, is_irregular, False)
                d += timedelta(days=1)
        else:
            d = last_start
            while d <= target_end:
                if d in suppressed_days:
                    _set_day(d, "suppressed", None, None, False, False)
                else:
                    cd = (d - last_start).days + 1
                    _set_day(d, "unknown", cd, typical_len, is_irregular, False)
                d += timedelta(days=1)

    if not records:
        return pd.DataFrame(columns=CYCLE_COLUMNS)

    out = pd.DataFrame(
        [records[k] for k in sorted(records.keys())],
        columns=CYCLE_COLUMNS,
    )
    return out
