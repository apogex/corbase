"""Shared analytics helpers: deduplicated steps, coverage gaps, config & calibration."""

from __future__ import annotations

import copy
import json
import logging
from datetime import date
from pathlib import Path
from typing import TYPE_CHECKING, Optional

if TYPE_CHECKING:
    import pandas as pd

logger = logging.getLogger(__name__)

_STEP_BUCKET_S = 10
_MAX_STEP_RECORD_S = 24 * 3600
_ACWR_THRESHOLD_KEYS = ("sweet_spot_low", "sweet_spot_high", "danger_threshold", "detraining_below")
_MISSING_CONFIG_WARNED: set[str] = set()
_CONFIG_CACHE: dict[str, tuple[tuple[str, int, int], dict]] = {}


def invalidate_config_cache(path: Optional[str] = None) -> None:
    """Invalidate cached athlete config (all entries if path is None)."""
    if path is None:
        _CONFIG_CACHE.clear()
    else:
        _CONFIG_CACHE.pop(str(Path(path)), None)


def load_config(path: str) -> dict:
    """Load athlete configuration from JSON, falling back silently to legacy YAML.

    Results are cached in-process keyed by (resolved_path, mtime_ns, size) so
    every save/write automatically busts the cache.
    """
    target = Path(path)
    cache_key = str(target)

    # Determine the effective existing file for stat-based caching.
    stat_target: Optional[Path] = None
    if target.suffix.lower() in (".yaml", ".yml"):
        if target.is_file():
            stat_target = target
    else:
        if target.is_file():
            stat_target = target
        else:
            sibling_yaml = target.with_suffix(".yaml")
            if sibling_yaml.is_file():
                stat_target = sibling_yaml

    if stat_target is not None:
        try:
            st = stat_target.stat()
            sig = (str(stat_target), st.st_mtime_ns, st.st_size)
            cached = _CONFIG_CACHE.get(cache_key)
            if cached is not None and cached[0] == sig:
                return copy.deepcopy(cached[1])
        except OSError:
            sig = None
    else:
        _CONFIG_CACHE.pop(cache_key, None)
        sig = None

    # 1. Explicit YAML path (legacy callers/tests)
    if target.suffix.lower() in (".yaml", ".yml"):
        try:
            import yaml

            with target.open(encoding="utf-8") as f:
                data = yaml.safe_load(f) or {}
            _MISSING_CONFIG_WARNED.discard(path)
            result = data if isinstance(data, dict) else {}
            if sig is not None:
                _CONFIG_CACHE[cache_key] = (sig, copy.deepcopy(result))
            return result
        except FileNotFoundError:
            pass
    else:
        # 2. Primary JSON path
        try:
            with target.open(encoding="utf-8") as f:
                data = json.load(f)
            _MISSING_CONFIG_WARNED.discard(path)
            result = data if isinstance(data, dict) else {}
            if sig is not None:
                _CONFIG_CACHE[cache_key] = (sig, copy.deepcopy(result))
            return result
        except FileNotFoundError:
            # 3. Silent Stage 1 fallback to sibling athlete.yaml
            sibling_yaml = target.with_suffix(".yaml")
            if sibling_yaml.is_file():
                try:
                    import yaml

                    with sibling_yaml.open(encoding="utf-8") as f:
                        data = yaml.safe_load(f) or {}
                    _MISSING_CONFIG_WARNED.discard(path)
                    result = data if isinstance(data, dict) else {}
                    if sig is not None:
                        _CONFIG_CACHE[cache_key] = (sig, copy.deepcopy(result))
                    return result
                except Exception as exc:
                    logger.warning("Failed to read fallback YAML config '%s': %s", sibling_yaml, exc)
        except json.JSONDecodeError as exc:
            logger.warning("Failed to parse JSON athlete config '%s': %s", target, exc)
            return {}

    _CONFIG_CACHE.pop(cache_key, None)
    if path not in _MISSING_CONFIG_WARNED:
        _MISSING_CONFIG_WARNED.add(path)
        logger.warning("Athlete config '%s' not found - using defaults.", path)
    else:
        logger.debug("Athlete config '%s' not found - using defaults.", path)
    return {}


def daily_steps(df_health: pd.DataFrame, start_day: Optional[date] = None) -> pd.Series:
    """
    Daily step totals without double counting overlapping sources (10-second buckets).
    Processes by calendar year chunks to cap peak RAM on multi-year histories.
    """
    import numpy as np
    import pandas as pd

    s = df_health.loc[df_health["type"] == "Steps"]
    cols = ["date", "end", "value_num"] if "end" in s.columns else ["date", "value_num"]
    s = s[cols].dropna(subset=["date", "value_num"])
    if start_day is not None:
        s = s[s["date"] >= pd.Timestamp(start_day)]
    if s.empty:
        return pd.Series(dtype=float, name="steps")

    b = _STEP_BUCKET_S
    buckets_per_day = 86400 // b
    years = s["date"].dt.year
    unique_years = np.sort(years.unique())

    day_max_parts: list[pd.Series] = []
    for yr in unique_years:
        chunk = s.loc[years == yr]
        start = chunk["date"].to_numpy(dtype="datetime64[ns]")
        end = (
            chunk["end"].fillna(chunk["date"]) if "end" in chunk.columns else chunk["date"]
        ).to_numpy(dtype="datetime64[ns]")
        start_s = start.astype("datetime64[s]").astype(np.int64)
        end_s = end.astype("datetime64[s]").astype(np.int64)
        first = start_s // b
        n = np.clip(-(-np.minimum(end_s - first * b, _MAX_STEP_RECORD_S) // b), 1, None)
        rate = chunk["value_num"].to_numpy(dtype=float) / n

        offsets = np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n)
        bucket = np.repeat(first, n) + offsets
        day_max_parts.append(pd.Series(np.repeat(rate, n)).groupby(bucket).max())

    if len(day_max_parts) == 1:
        per_bucket = day_max_parts[0]
    else:
        # Handle rare records spanning Dec 31 23:5x -> Jan 1 00:0x across year chunks
        per_bucket = pd.concat(day_max_parts).groupby(level=0).max()
    by_day = per_bucket.groupby(per_bucket.index // buckets_per_day).sum()
    by_day.index = pd.to_datetime(by_day.index * 86400, unit="s").date
    return by_day.round(0).rename("steps")


def coverage_days(df_health: pd.DataFrame) -> set[date]:
    if df_health.empty:
        return set()
    return set(df_health["date"].dt.date.unique())


def find_coverage_gaps(
    df_health: pd.DataFrame,
    end_date: Optional[date] = None,
    lookback_days: int = 90,
) -> list[tuple[date, date]]:
    import pandas as pd

    covered = coverage_days(df_health)
    if not covered:
        return []
    end = end_date or max(covered)
    start = max(min(covered), end - pd.Timedelta(days=lookback_days - 1))
    gaps: list[tuple[date, date]] = []
    gap_start = None
    for d in pd.date_range(start, end, freq="D").date:
        if d not in covered:
            gap_start = gap_start or d
        elif gap_start is not None:
            gaps.append((gap_start, d - pd.Timedelta(days=1)))
            gap_start = None
    if gap_start is not None:
        gaps.append((gap_start, end))
    return gaps


def resolve_calibration(
    config: dict,
    df_health: pd.DataFrame,
    df_workouts: pd.DataFrame,
    df_rhr: pd.DataFrame,
    max_hr: int,
) -> tuple[float, float, bool]:
    personal = config.get("personal", {})
    vdot_cfg = config.get("run_vdot", {})
    vo2_factor = float(personal.get("calibration_factor", 1.0))
    run_factor = float(vdot_cfg.get("calibration_factor", 1.0))
    run_calibrated = run_factor != 1.0

    race = config.get("reference_race") or {}
    if not (race.get("date") and race.get("time")):
        return vo2_factor, run_factor, run_calibrated
    import pandas as pd
    from app.analytics.engine.marathon import calibrate_from_race

    race_date = pd.Timestamp(race["date"]).date()
    if df_health.empty or race_date > df_health["date"].max().date():
        return vo2_factor, run_factor, run_calibrated

    cal = calibrate_from_race(
        df_health,
        df_workouts,
        race_date,
        race["time"],
        distance_km=float(race.get("distance_km", 42.195)),
        max_hr=max_hr,
        df_rhr=df_rhr,
        run_vdot_kwargs={
            k: vdot_cfg[k]
            for k in ("window_days", "min_runs", "min_distance_km", "min_duration_min")
            if k in vdot_cfg
        },
    )
    if cal["vo2max_time_factor"]:
        vo2_factor = cal["vo2max_time_factor"]
    if cal["run_vdot_factor"]:
        run_factor, run_calibrated = cal["run_vdot_factor"], True
    logger.info(
        "Calibration: race %s on %s -> VDOT %.1f, vo2_factor=%.3f, run_factor=%.3f",
        race["time"],
        race_date,
        cal["race_vdot"],
        vo2_factor,
        run_factor,
    )
    return vo2_factor, run_factor, run_calibrated


def apply_calibration(config: dict, df_health: pd.DataFrame, df_workouts: pd.DataFrame) -> dict:
    from app.analytics.engine.marathon import tanaka_max_hr
    from app.analytics.engine.recovery import compute_daily_rhr_features

    personal = config.get("personal", {})
    vdot_cfg = config.get("run_vdot", {})
    max_hr = int(personal.get("max_hr") or tanaka_max_hr(personal.get("age", 35)))
    df_rhr = compute_daily_rhr_features(df_health, baseline_days=personal.get("resting_hr_baseline_days", 30))
    vo2_f, run_f, run_cal = resolve_calibration(config, df_health, df_workouts, df_rhr, max_hr)
    return {
        **config,
        "personal": {**personal, "calibration_factor": vo2_f},
        "run_vdot": {**vdot_cfg, "calibration_factor": run_f, "calibrated": run_cal},
    }
