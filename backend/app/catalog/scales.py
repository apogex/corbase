"""Single source of truth for Y-axis scale bounds across all Corbase metrics."""

from __future__ import annotations

import math
from dataclasses import dataclass, replace
from typing import Any, Iterable, Literal, Mapping, Optional

ClampMode = Literal["strict", "soft_expand"]
OutlierPolicy = Literal["clip_and_badge", "expand"]


@dataclass(frozen=True)
class MetricYScale:
    hard_min: Optional[float] = None
    hard_max: Optional[float] = None
    clamp_mode: ClampMode = "soft_expand"
    min_span: Optional[float] = None
    soft_min: Optional[float] = None
    soft_max: Optional[float] = None
    start_at_zero: bool = False
    integer_ticks: bool = False
    nice_steps: tuple[float, ...] = ()
    outlier_policy: OutlierPolicy = "expand"

    def to_dict(self) -> dict[str, Any]:
        return {
            "hard_min": self.hard_min,
            "hard_max": self.hard_max,
            "clamp_mode": self.clamp_mode,
            "min_span": self.min_span,
            "soft_min": self.soft_min,
            "soft_max": self.soft_max,
            "start_at_zero": self.start_at_zero,
            "integer_ticks": self.integer_ticks,
            "nice_steps": list(self.nice_steps),
            "outlier_policy": self.outlier_policy,
        }


def _strict_pct(
    *,
    min_span: float,
    soft_min: Optional[float] = None,
    soft_max: Optional[float] = None,
    start_at_zero: bool = False,
) -> MetricYScale:
    return MetricYScale(
        hard_min=0.0,
        hard_max=100.0,
        clamp_mode="strict",
        min_span=min_span,
        soft_min=soft_min,
        soft_max=soft_max,
        start_at_zero=start_at_zero,
        outlier_policy="clip_and_badge",
    )


def _strict_nonneg(
    *,
    min_span: float,
    start_at_zero: bool = True,
    integer_ticks: bool = True,
) -> MetricYScale:
    return MetricYScale(
        hard_min=0.0,
        hard_max=None,
        clamp_mode="strict",
        min_span=min_span,
        start_at_zero=start_at_zero,
        integer_ticks=integer_ticks,
        outlier_policy="clip_and_badge",
    )


def _soft_nonneg(
    *,
    hard_min: float = 0.0,
    min_span: float,
    soft_min: Optional[float] = None,
    soft_max: Optional[float] = None,
    start_at_zero: bool = False,
    integer_ticks: bool = False,
    nice_steps: tuple[float, ...] = (),
) -> MetricYScale:
    return MetricYScale(
        hard_min=hard_min,
        hard_max=None,
        clamp_mode="soft_expand",
        min_span=min_span,
        soft_min=soft_min,
        soft_max=soft_max,
        start_at_zero=start_at_zero,
        integer_ticks=integer_ticks,
        nice_steps=nice_steps,
        outlier_policy="expand",
    )


# Complete registry for all 76 metrics in METRICS_CATALOG (seed.py).
METRIC_Y_SCALES: dict[str, Optional[MetricYScale]] = {
    # ── Group A: Strict percentages (0–100%, 7 metrics) ───────────────────────
    "derived:recovery_score": _strict_pct(min_span=30.0, soft_min=25.0, soft_max=65.0),
    "derived:sleep_score": _strict_pct(min_span=20.0),
    "HKQuantityTypeIdentifierOxygenSaturation": _strict_pct(min_span=4.0, soft_max=100.0),
    "HKQuantityTypeIdentifierBodyFatPercentage": _strict_pct(min_span=5.0),
    "HKQuantityTypeIdentifierWalkingAsymmetryPercentage": _strict_pct(
        min_span=5.0, soft_min=0.0, start_at_zero=True
    ),
    "HKQuantityTypeIdentifierWalkingDoubleSupportPercentage": _strict_pct(min_span=5.0),
    "HKQuantityTypeIdentifierAppleWalkingSteadiness": _strict_pct(min_span=10.0, soft_max=100.0),
    # ── Group B: Temperatures and vitals deltas (3 metrics) ───────────────────
    "HKQuantityTypeIdentifierBodyTemperature": MetricYScale(
        hard_min=32.0,
        hard_max=45.0,
        clamp_mode="strict",
        min_span=1.2,
        nice_steps=(0.2, 0.5, 1.0, 2.0),
        outlier_policy="clip_and_badge",
    ),
    "HKQuantityTypeIdentifierAppleSleepingWristTemperature": MetricYScale(
        hard_min=30.0,
        hard_max=42.0,
        clamp_mode="strict",
        min_span=1.0,
        nice_steps=(0.2, 0.5, 1.0, 2.0),
        outlier_policy="clip_and_badge",
    ),
    "derived:vitals_overview": MetricYScale(
        hard_min=-3.0,
        hard_max=4.0,
        clamp_mode="soft_expand",
        soft_min=-0.4,
        soft_max=0.6,
        min_span=1.0,
        nice_steps=(0.1, 0.2, 0.5, 1.0),
        outlier_policy="expand",
    ),
    # ── Group C: Strict ratings, daily minutes, audio, categorical (11) ───────
    "HKQuantityTypeIdentifierWorkoutEffortScore": MetricYScale(
        hard_min=0.0,
        hard_max=10.0,
        clamp_mode="strict",
        start_at_zero=True,
        integer_ticks=True,
        min_span=10.0,
        outlier_policy="clip_and_badge",
    ),
    "HKQuantityTypeIdentifierEstimatedWorkoutEffortScore": MetricYScale(
        hard_min=0.0,
        hard_max=10.0,
        clamp_mode="strict",
        start_at_zero=True,
        integer_ticks=True,
        min_span=10.0,
        outlier_policy="clip_and_badge",
    ),
    "HKCategoryTypeIdentifierMenstrualFlow": MetricYScale(
        hard_min=0.0,
        hard_max=3.0,
        clamp_mode="strict",
        start_at_zero=True,
        integer_ticks=True,
        min_span=3.0,
        outlier_policy="clip_and_badge",
    ),
    "HKCategoryTypeIdentifierSleepAnalysis": MetricYScale(
        hard_min=0.0,
        hard_max=1440.0,
        clamp_mode="strict",
        start_at_zero=True,
        integer_ticks=False,
        min_span=480.0,
        nice_steps=(60.0, 120.0, 180.0, 240.0),
        outlier_policy="clip_and_badge",
    ),
    "HKQuantityTypeIdentifierAppleExerciseTime": MetricYScale(
        hard_min=0.0,
        hard_max=1440.0,
        clamp_mode="strict",
        start_at_zero=True,
        integer_ticks=True,
        min_span=30.0,
        outlier_policy="clip_and_badge",
    ),
    "HKQuantityTypeIdentifierAppleStandTime": MetricYScale(
        hard_min=0.0,
        hard_max=1440.0,
        clamp_mode="strict",
        start_at_zero=True,
        integer_ticks=True,
        min_span=60.0,
        outlier_policy="clip_and_badge",
    ),
    "HKQuantityTypeIdentifierTimeInDaylight": MetricYScale(
        hard_min=0.0,
        hard_max=1440.0,
        clamp_mode="strict",
        start_at_zero=True,
        integer_ticks=True,
        min_span=30.0,
        outlier_policy="clip_and_badge",
    ),
    "HKCategoryTypeIdentifierAppleStandHour": MetricYScale(
        hard_min=0.0,
        hard_max=24.0,
        clamp_mode="strict",
        start_at_zero=True,
        integer_ticks=True,
        min_span=12.0,
        nice_steps=(2.0, 4.0, 6.0, 12.0),
        outlier_policy="clip_and_badge",
    ),
    "HKCategoryTypeIdentifierMindfulSession": MetricYScale(
        hard_min=0.0,
        hard_max=1440.0,
        clamp_mode="strict",
        start_at_zero=True,
        integer_ticks=True,
        min_span=15.0,
        outlier_policy="clip_and_badge",
    ),
    "HKQuantityTypeIdentifierHeadphoneAudioExposure": MetricYScale(
        hard_min=0.0,
        hard_max=130.0,
        clamp_mode="strict",
        start_at_zero=False,
        integer_ticks=True,
        min_span=20.0,
        outlier_policy="clip_and_badge",
    ),
    "HKQuantityTypeIdentifierEnvironmentalAudioExposure": MetricYScale(
        hard_min=0.0,
        hard_max=130.0,
        clamp_mode="strict",
        start_at_zero=False,
        integer_ticks=True,
        min_span=20.0,
        outlier_policy="clip_and_badge",
    ),
    "HKQuantityTypeIdentifierEnvironmentalSoundReduction": MetricYScale(
        hard_min=0.0,
        hard_max=60.0,
        clamp_mode="strict",
        start_at_zero=True,
        integer_ticks=True,
        min_span=10.0,
        outlier_policy="clip_and_badge",
    ),
    # ── Group D: Physiological biometrics & composite indices (30 metrics) ────
    # Heart (9)
    "HKQuantityTypeIdentifierHeartRate": _soft_nonneg(hard_min=20.0, min_span=20.0, integer_ticks=True),
    "HKQuantityTypeIdentifierHeartRateVariabilitySDNN": _soft_nonneg(hard_min=0.0, min_span=15.0, integer_ticks=True),
    "HKQuantityTypeIdentifierRestingHeartRate": _soft_nonneg(hard_min=25.0, min_span=10.0, integer_ticks=True),
    "HKQuantityTypeIdentifierWalkingHeartRateAverage": _soft_nonneg(hard_min=30.0, min_span=15.0, integer_ticks=True),
    "HKQuantityTypeIdentifierVO2Max": _soft_nonneg(hard_min=10.0, min_span=5.0),
    "HKQuantityTypeIdentifierHeartRateRecoveryOneMinute": _soft_nonneg(hard_min=0.0, min_span=10.0, integer_ticks=True),
    "derived:blood_pressure": _soft_nonneg(
        hard_min=30.0, soft_min=60.0, soft_max=140.0, min_span=60.0, integer_ticks=True
    ),
    "HKQuantityTypeIdentifierBloodPressureSystolic": _soft_nonneg(hard_min=50.0, min_span=20.0, integer_ticks=True),
    "HKQuantityTypeIdentifierBloodPressureDiastolic": _soft_nonneg(hard_min=30.0, min_span=15.0, integer_ticks=True),
    # Respiratory & Body (6)
    "HKQuantityTypeIdentifierRespiratoryRate": _soft_nonneg(
        hard_min=4.0, min_span=4.0, nice_steps=(0.5, 1.0, 2.0, 5.0)
    ),
    "HKQuantityTypeIdentifierAppleSleepingBreathingDisturbances": _soft_nonneg(
        hard_min=0.0, soft_min=0.0, start_at_zero=True, min_span=5.0, integer_ticks=True
    ),
    "HKQuantityTypeIdentifierBodyMass": _soft_nonneg(hard_min=20.0, min_span=2.0),
    "HKQuantityTypeIdentifierLeanBodyMass": _soft_nonneg(hard_min=15.0, min_span=2.0),
    "HKQuantityTypeIdentifierBodyMassIndex": _soft_nonneg(hard_min=10.0, min_span=4.0),
    "HKQuantityTypeIdentifierHeight": _soft_nonneg(hard_min=40.0, min_span=10.0, integer_ticks=True),
    # Biomechanics (12)
    "HKQuantityTypeIdentifierRunningSpeed": _soft_nonneg(hard_min=0.0, min_span=4.0),
    "HKQuantityTypeIdentifierRunningStrideLength": _soft_nonneg(
        hard_min=0.0, min_span=0.3, nice_steps=(0.05, 0.1, 0.2, 0.5)
    ),
    "HKQuantityTypeIdentifierRunningVerticalOscillation": _soft_nonneg(hard_min=0.0, min_span=2.0),
    "HKQuantityTypeIdentifierRunningGroundContactTime": _soft_nonneg(hard_min=0.0, min_span=30.0, integer_ticks=True),
    "HKQuantityTypeIdentifierPhysicalEffort": _soft_nonneg(hard_min=0.0, min_span=2.0),
    "HKQuantityTypeIdentifierCyclingCadence": _soft_nonneg(hard_min=0.0, min_span=20.0, integer_ticks=True),
    "HKQuantityTypeIdentifierCyclingSpeed": _soft_nonneg(hard_min=0.0, min_span=10.0),
    "HKQuantityTypeIdentifierWalkingSpeed": _soft_nonneg(hard_min=0.0, min_span=1.5),
    "HKQuantityTypeIdentifierWalkingStepLength": _soft_nonneg(hard_min=0.0, min_span=10.0, integer_ticks=True),
    "HKQuantityTypeIdentifierStairAscentSpeed": _soft_nonneg(hard_min=0.0, min_span=0.3),
    "HKQuantityTypeIdentifierStairDescentSpeed": _soft_nonneg(hard_min=0.0, min_span=0.3),
    "HKQuantityTypeIdentifierSixMinuteWalkTestDistance": _soft_nonneg(hard_min=0.0, min_span=0.2),
    # Derived (3)
    "derived:marathon_forecast": _soft_nonneg(
        hard_min=1.0, min_span=10.0, nice_steps=(1.0, 2.0, 5.0, 10.0, 15.0, 30.0)
    ),
    "derived:acwr": _soft_nonneg(
        hard_min=0.0, soft_min=0.0, soft_max=1.8, start_at_zero=True, min_span=1.8
    ),
    "derived:monotony_strain": _soft_nonneg(hard_min=0.0, soft_min=0.0, min_span=2.0),
    # ── Group E: Non-negative sums, powers & counters (23 metrics) ────────────
    "derived:trimp": _strict_nonneg(min_span=50.0, start_at_zero=True, integer_ticks=True),
    "HKQuantityTypeIdentifierStepCount": _strict_nonneg(min_span=1000.0, start_at_zero=True, integer_ticks=True),
    "HKQuantityTypeIdentifierActiveEnergyBurned": _strict_nonneg(min_span=200.0, start_at_zero=True, integer_ticks=True),
    "HKQuantityTypeIdentifierBasalEnergyBurned": _strict_nonneg(min_span=500.0, start_at_zero=True, integer_ticks=True),
    "HKQuantityTypeIdentifierDistanceWalkingRunning": _strict_nonneg(min_span=2.0, start_at_zero=True, integer_ticks=False),
    "HKQuantityTypeIdentifierDistanceCycling": _strict_nonneg(min_span=5.0, start_at_zero=True, integer_ticks=False),
    "HKQuantityTypeIdentifierDistanceSwimming": _strict_nonneg(min_span=0.5, start_at_zero=True, integer_ticks=False),
    "HKQuantityTypeIdentifierFlightsClimbed": _strict_nonneg(min_span=5.0, start_at_zero=True, integer_ticks=True),
    "HKQuantityTypeIdentifierSwimmingStrokeCount": _strict_nonneg(min_span=50.0, start_at_zero=True, integer_ticks=True),
    "HKQuantityTypeIdentifierCyclingFunctionalThresholdPower": _strict_nonneg(min_span=20.0, start_at_zero=False, integer_ticks=True),
    "HKQuantityTypeIdentifierCyclingPower": _strict_nonneg(min_span=50.0, start_at_zero=False, integer_ticks=True),
    "HKQuantityTypeIdentifierRunningPower": _strict_nonneg(min_span=50.0, start_at_zero=False, integer_ticks=True),
    "HKQuantityTypeIdentifierDietaryEnergyConsumed": _strict_nonneg(min_span=500.0, start_at_zero=True, integer_ticks=True),
    "HKQuantityTypeIdentifierDietaryProtein": _strict_nonneg(min_span=20.0, start_at_zero=True, integer_ticks=True),
    "HKQuantityTypeIdentifierDietaryCarbohydrates": _strict_nonneg(min_span=50.0, start_at_zero=True, integer_ticks=True),
    "HKQuantityTypeIdentifierDietaryFatTotal": _strict_nonneg(min_span=20.0, start_at_zero=True, integer_ticks=True),
    "HKQuantityTypeIdentifierDietaryWater": _strict_nonneg(min_span=500.0, start_at_zero=True, integer_ticks=True),
    "HKQuantityTypeIdentifierDietaryCaffeine": _strict_nonneg(min_span=50.0, start_at_zero=True, integer_ticks=True),
    "HKQuantityTypeIdentifierNumberOfTimesFallen": _strict_nonneg(min_span=2.0, start_at_zero=True, integer_ticks=True),
    "HKCategoryTypeIdentifierOvulationTestResult": _strict_nonneg(min_span=2.0, start_at_zero=True, integer_ticks=True),
    "HKCategoryTypeIdentifierContraceptive": _strict_nonneg(min_span=2.0, start_at_zero=True, integer_ticks=True),
    "HKCategoryTypeIdentifierPregnancy": _strict_nonneg(min_span=2.0, start_at_zero=True, integer_ticks=True),
    "HKCategoryTypeIdentifierLactation": _strict_nonneg(min_span=2.0, start_at_zero=True, integer_ticks=True),
    # ── Group F: Signed & non-numeric (2 metrics) ─────────────────────────────
    "derived:fitness_fatigue": None,
    "derived:workouts_efficiency": None,
}

# Secondary Y-axis scales for composite dual-axis charts.
METRIC_SECONDARY_Y_SCALES: dict[str, Optional[MetricYScale]] = {
    "derived:monotony_strain": MetricYScale(
        hard_min=0.0,
        clamp_mode="soft_expand",
        start_at_zero=True,
        integer_ticks=True,
        min_span=50.0,
        outlier_policy="expand",
    ),
}


def _metric_attr(metric: Any, key: str, default: str = "") -> str:
    if isinstance(metric, Mapping):
        val = metric.get(key, default)
    else:
        val = getattr(metric, key, default)
    return str(val or default)


def get_metric_y_scale(metric: Any, range_name: str = "1W") -> Optional[MetricYScale]:
    """Resolve the Y-axis scale definition for a catalog or auto-registered metric."""
    code = _metric_attr(metric, "code")
    unit = _metric_attr(metric, "unit")
    aggregation = _metric_attr(metric, "aggregation")
    chart_type = _metric_attr(metric, "chart_type")

    if chart_type in ("workouts_table", "sleep_hypnogram"):
        return None

    if code in METRIC_Y_SCALES:
        base = METRIC_Y_SCALES[code]
        if base is None:
            return None
        if range_name == "1D":
            if code == "HKCategoryTypeIdentifierSleepAnalysis":
                return None
            if code in (
                "HKQuantityTypeIdentifierAppleExerciseTime",
                "HKQuantityTypeIdentifierAppleStandTime",
            ):
                return replace(base, hard_max=60.0)
        return base

    # Fallback resolver for auto-registered HealthKit metrics (Section 6)
    if code.startswith("HKCategoryTypeIdentifier"):
        return _strict_nonneg(min_span=2.0, start_at_zero=True, integer_ticks=True)
    if unit == "%":
        return MetricYScale(
            hard_min=0.0,
            hard_max=100.0,
            clamp_mode="strict",
            outlier_policy="clip_and_badge",
        )
    if unit in ("°C", "degC"):
        return MetricYScale(
            hard_min=30.0,
            hard_max=45.0,
            clamp_mode="strict",
            min_span=1.0,
            outlier_policy="clip_and_badge",
        )
    if unit in ("°F", "degF"):
        return MetricYScale(
            hard_min=86.0,
            hard_max=113.0,
            clamp_mode="strict",
            min_span=2.0,
            outlier_policy="clip_and_badge",
        )
    if unit in ("dBASPL", "dB"):
        return MetricYScale(
            hard_min=0.0,
            hard_max=130.0,
            clamp_mode="strict",
            integer_ticks=True,
            outlier_policy="clip_and_badge",
        )
    if unit in ("count", "flights", "steps", "strokes") or aggregation == "count":
        return MetricYScale(
            hard_min=0.0,
            start_at_zero=True,
            integer_ticks=True,
            clamp_mode="strict",
            outlier_policy="clip_and_badge",
        )
    if aggregation in ("sum", "dedup_sum"):
        return MetricYScale(
            hard_min=0.0,
            start_at_zero=True,
            clamp_mode="strict",
            outlier_policy="clip_and_badge",
        )
    return None


def get_metric_secondary_y_scale(metric: Any, range_name: str = "1W") -> Optional[MetricYScale]:
    """Resolve the optional secondary Y-axis scale (e.g., Strain on monotony-strain)."""
    _ = range_name
    code = _metric_attr(metric, "code")
    return METRIC_SECONDARY_Y_SCALES.get(code)


def count_out_of_bounds(
    values: Iterable[Optional[float]],
    scale: Optional[MetricYScale],
) -> int:
    """Count finite values falling outside strict [hard_min, hard_max] bounds."""
    if scale is None or scale.clamp_mode != "strict" or scale.outlier_policy != "clip_and_badge":
        return 0
    if scale.hard_min is None and scale.hard_max is None:
        return 0
    oob = 0
    for raw in values:
        if raw is None:
            continue
        try:
            v = float(raw)
        except (TypeError, ValueError):
            continue
        if not math.isfinite(v):
            continue
        if (scale.hard_min is not None and v < scale.hard_min) or (
            scale.hard_max is not None and v > scale.hard_max
        ):
            oob += 1
    return oob
