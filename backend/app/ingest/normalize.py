"""Canonical date, unit, value, sleep-stage, and workout normalization."""

from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Optional

PCT_FRACTION_CODES: set[str] = {
    "HKQuantityTypeIdentifierBodyFatPercentage",
    "HKQuantityTypeIdentifierOxygenSaturation",
    "HKQuantityTypeIdentifierWalkingAsymmetryPercentage",
    "HKQuantityTypeIdentifierWalkingDoubleSupportPercentage",
    "HKQuantityTypeIdentifierAppleWalkingSteadiness",
}

CUMULATIVE_HINTS: tuple[str, ...] = (
    "StepCount",
    "EnergyBurned",
    "Distance",
    "FlightsClimbed",
    "ExerciseTime",
    "StandTime",
    "TimeInDaylight",
    "MindfulSession",
    "Dietary",
)

SLEEP_PHASES: dict[str, str] = {
    "HKCategoryValueSleepAnalysisInBed": "InBed",
    "HKCategoryValueSleepAnalysisAwake": "Awake",
    "HKCategoryValueSleepAnalysisAsleepREM": "REM",
    "HKCategoryValueSleepAnalysisAsleepCore": "Core",
    "HKCategoryValueSleepAnalysisAsleepDeep": "Deep",
    "HKCategoryValueSleepAnalysisAsleepUnspecified": "Sleep",
    "HKCategoryValueSleepAnalysisAsleep": "Sleep",
    # HealthSave shorthand
    "in_bed": "InBed",
    "inbed": "InBed",
    "awake": "Awake",
    "rem": "REM",
    "core": "Core",
    "light": "Core",
    "deep": "Deep",
    "asleep": "Sleep",
    "sleep": "Sleep",
    "asleepcore": "Core",
    "asleepdeep": "Deep",
    "asleeprem": "REM",
    "asleepunspecified": "Sleep",
}

_ENERGY_TO_KCAL = {"kcal": 1.0, "Cal": 1.0, "cal": 0.001, "kJ": 0.239005736}
_DISTANCE_TO_KM = {"km": 1.0, "m": 0.001, "mi": 1.609344, "yd": 0.0009144, "ft": 0.0003048}
_ELEVATION_TO_M = {"cm": 0.01, "m": 1.0, "ft": 0.3048, "km": 1000.0}
_MASS_TO_KG = {"kg": 1.0, "g": 0.001, "lb": 0.45359237, "lbs": 0.45359237}

WORKOUT_DISPLAY_MAP: dict[str, str] = {
    "HKWorkoutActivityTypeRunning": "Run",
    "HKWorkoutActivityTypeCycling": "Cycling",
    "HKWorkoutActivityTypeWalking": "Walk",
    "HKWorkoutActivityTypeSwimming": "Swim",
    "HKWorkoutActivityTypeTraditionalStrengthTraining": "Strength Training",
    "HKWorkoutActivityTypeFunctionalStrengthTraining": "Functional Strength",
    "HKWorkoutActivityTypeHighIntensityIntervalTraining": "HIIT",
    "HKWorkoutActivityTypeCoreTraining": "Core Training",
    "HKWorkoutActivityTypeYoga": "Yoga",
    "HKWorkoutActivityTypeHiking": "Hike",
    "HKWorkoutActivityTypeRowing": "Rowing",
    "HKWorkoutActivityTypeElliptical": "Elliptical",
    "HKWorkoutActivityTypeStairClimbing": "Stair Climbing",
    "HKWorkoutActivityTypeMixedCardio": "Mixed Cardio",
    "HKWorkoutActivityTypeCooldown": "Cooldown",
    "HKWorkoutActivityTypeFlexibility": "Flexibility",
    "HKWorkoutActivityTypeOther": "Other Workout",
}


_APPLE_TS_RE = re.compile(
    r"^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s*([+-]\d{2}):?(\d{2})$"
)


def parse_timestamp(raw: Optional[str]) -> tuple[Optional[datetime], int]:
    """
    Parse Apple XML ('2026-12-06 08:38:45 +0100') or ISO 8601 ('2026-12-06T07:38:45Z')
    into (UTC datetime, tz_offset_min).
    """
    if not raw:
        return None, 0
    s = raw.strip()
    if len(s) == 25 and s[19] == " " and s[20] in "+-":
        # Fast path for Apple Health XML 'YYYY-MM-DD HH:MM:SS +HHMM' (avoids ValueError overhead)
        s = f"{s[:19]}{s[20:23]}:{s[23:]}"
    elif s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
    except ValueError:
        m = _APPLE_TS_RE.match(s)
        if m:
            iso = f"{m.group(1)}{m.group(2)}:{m.group(3)}"
            try:
                dt = datetime.fromisoformat(iso)
            except ValueError:
                return None, 0
        else:
            try:
                dt = datetime.strptime(s[:19], "%Y-%m-%d %H:%M:%S")
            except ValueError:
                return None, 0

    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc), 0
    offset = dt.utcoffset()
    offset_min = int(offset.total_seconds() // 60) if offset is not None else 0
    return dt.astimezone(timezone.utc), offset_min


def parse_float(raw: object) -> Optional[float]:
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        return float(raw)
    s = str(raw).strip().replace(",", ".")
    if not s:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def parse_elevation_m(raw: Optional[str]) -> Optional[float]:
    if not raw:
        return None
    parts = raw.strip().split()
    val = parse_float(parts[0])
    if val is None:
        return None
    unit = parts[1] if len(parts) > 1 else "m"
    return round(val * _ELEVATION_TO_M.get(unit, 1.0), 1)


def normalize_unit_and_value(
    metric_code: str,
    raw_value: object,
    raw_unit: Optional[str],
    *,
    from_xml: bool = True,
    trust_percent_unit: bool = False,
) -> tuple[Optional[float], str, str]:
    """
    Normalize value and unit for storage in health_samples.
    Returns (value_num, value_text, canonical_unit).
    """
    unit = (raw_unit or "").strip()

    # Sleep & categorical records (never parse numeric HealthKit enum codes like "0" as float)
    if metric_code == "HKCategoryTypeIdentifierSleepAnalysis":
        text = SLEEP_PHASES.get(str(raw_value or "").strip(), str(raw_value or "").strip())
        return None, text, unit or "stage"
    if (
        metric_code.startswith("HKCategoryTypeIdentifier")
        and metric_code != "HKCategoryTypeIdentifierMindfulSession"
    ):
        return None, str(raw_value or "").strip(), unit

    num = parse_float(raw_value)
    if num is None:
        text = str(raw_value or "").strip()
        return None, text, unit

    # Percentage scaling (0-100%)
    if metric_code in PCT_FRACTION_CODES:
        if from_xml:
            num = round(num * 100.0, 4)
        elif trust_percent_unit:
            if unit != "%" and num <= 1.0:
                num = round(num * 100.0, 4)
        elif num <= 1.0 and unit != "%":
            num = round(num * 100.0, 4)
        elif metric_code in (
            "HKQuantityTypeIdentifierOxygenSaturation",
            "HKQuantityTypeIdentifierBodyFatPercentage",
            "HKQuantityTypeIdentifierWalkingDoubleSupportPercentage",
            "HKQuantityTypeIdentifierAppleWalkingSteadiness",
        ) and num <= 1.0:
            num = round(num * 100.0, 4)
        return num, "", "%"

    # Energy -> kcal
    if "Energy" in metric_code or metric_code == "HKQuantityTypeIdentifierBasalEnergyBurned":
        if unit in _ENERGY_TO_KCAL:
            num = num * _ENERGY_TO_KCAL[unit]
            unit = "kcal"

    # Distance -> km (except stride length which is m)
    elif "Distance" in metric_code and unit in _DISTANCE_TO_KM:
        num = num * _DISTANCE_TO_KM[unit]
        unit = "km"

    # Mass -> kg
    elif ("BodyMass" in metric_code and "Index" not in metric_code) or "LeanBodyMass" in metric_code:
        if unit in _MASS_TO_KG:
            num = num * _MASS_TO_KG[unit]
            unit = "kg"

    # Temperature -> degC
    elif "Temperature" in metric_code:
        unit_low = unit.lower()
        if unit_low in ("degf", "°f", "f", "℉", "fahrenheit"):
            num = (num - 32.0) * 5.0 / 9.0
        elif unit_low in ("degc", "°c", "c", "℃", "celsius"):
            pass
        unit = "°C"

    # Height & small lengths -> cm (RunningStrideLength -> m)
    elif metric_code in (
        "HKQuantityTypeIdentifierHeight",
        "HKQuantityTypeIdentifierRunningVerticalOscillation",
        "HKQuantityTypeIdentifierWalkingStepLength",
    ):
        unit_low = unit.lower()
        if unit_low == "in":
            num = num * 2.54
        elif unit_low == "ft":
            num = num * 30.48
        elif unit_low == "m":
            num = num * 100.0
        unit = "cm"

    elif metric_code == "HKQuantityTypeIdentifierRunningStrideLength":
        unit_low = unit.lower()
        if unit_low == "cm":
            num = num * 0.01
        elif unit_low == "in":
            num = num * 0.0254
        elif unit_low == "ft":
            num = num * 0.3048
        unit = "m"

    # Water volume -> mL
    elif metric_code == "HKQuantityTypeIdentifierDietaryWater":
        unit_low = unit.lower()
        if unit_low == "l":
            num = num * 1000.0
        elif unit_low in ("fl_oz_us", "fl oz", "fl_oz", "oz"):
            num = num * 29.5735295625
        unit = "mL"

    # Nutrition mass -> g
    elif metric_code in (
        "HKQuantityTypeIdentifierDietaryProtein",
        "HKQuantityTypeIdentifierDietaryCarbohydrates",
        "HKQuantityTypeIdentifierDietaryFatTotal",
    ):
        unit_low = unit.lower()
        if unit_low == "oz":
            num = num * 28.349523125
        elif unit_low == "mg":
            num = num * 0.001
        unit = "g"

    # Stair speeds -> m/s (must precede generic 'Speed' -> km/h)
    elif metric_code in (
        "HKQuantityTypeIdentifierStairAscentSpeed",
        "HKQuantityTypeIdentifierStairDescentSpeed",
    ):
        unit_low = unit.lower()
        if unit_low in ("ft/s", "ft/sec"):
            num = num * 0.3048
        unit = "m/s"

    # Speed -> km/h
    elif "Speed" in metric_code:
        if unit == "m/s":
            num = num * 3.6
            unit = "km/h"
        elif unit in ("km/hr", "km/h"):
            unit = "km/h"
        elif unit in ("mi/hr", "mph"):
            num = num * 1.609344
            unit = "km/h"

    # Canonical short unit names
    if unit == "count/min":
        if "Cadence" in metric_code:
            unit = "rpm"
        elif "RespiratoryRate" in metric_code:
            unit = "br/min"
        else:
            unit = "bpm"
    elif unit == "degC":
        unit = "°C"
    elif unit == "count":
        unit = "steps" if "StepCount" in metric_code else "count"

    return num, "", unit


def make_value_key(value_num: Optional[float], value_text: str) -> str:
    if value_num is not None:
        return f"n:{value_num:.6g}"
    return f"t:{value_text}"


def format_workout_display_type(activity_type: str, indoor: Optional[bool] = None) -> str:
    base = WORKOUT_DISPLAY_MAP.get(activity_type)
    if not base:
        clean = activity_type.replace("HKWorkoutActivityType", "")
        base = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", clean).strip() or "Workout"
    if indoor is True and base in ("Run", "Cycling", "Walk"):
        return f"Indoor {base}"
    if indoor is False and base in ("Run", "Cycling", "Walk"):
        return f"Outdoor {base}"
    return base


def normalize_workout_type(raw_type: str) -> str:
    s = raw_type.strip()
    if s.startswith("HKWorkoutActivityType"):
        return s
    compact = re.sub(r"[^a-zA-Z0-9]", "", s).lower()
    mapping = {
        "running": "HKWorkoutActivityTypeRunning",
        "run": "HKWorkoutActivityTypeRunning",
        "outdoorrun": "HKWorkoutActivityTypeRunning",
        "indoorrun": "HKWorkoutActivityTypeRunning",
        "cycling": "HKWorkoutActivityTypeCycling",
        "indoorcycling": "HKWorkoutActivityTypeCycling",
        "outdoorcycling": "HKWorkoutActivityTypeCycling",
        "bike": "HKWorkoutActivityTypeCycling",
        "biking": "HKWorkoutActivityTypeCycling",
        "walking": "HKWorkoutActivityTypeWalking",
        "walk": "HKWorkoutActivityTypeWalking",
        "outdoorwalk": "HKWorkoutActivityTypeWalking",
        "indoorwalk": "HKWorkoutActivityTypeWalking",
        "swimming": "HKWorkoutActivityTypeSwimming",
        "swim": "HKWorkoutActivityTypeSwimming",
        "poolswim": "HKWorkoutActivityTypeSwimming",
        "openwaterswim": "HKWorkoutActivityTypeSwimming",
        "traditionalstrengthtraining": "HKWorkoutActivityTypeTraditionalStrengthTraining",
        "strengthtraining": "HKWorkoutActivityTypeTraditionalStrengthTraining",
        "weights": "HKWorkoutActivityTypeTraditionalStrengthTraining",
        "strength": "HKWorkoutActivityTypeTraditionalStrengthTraining",
        "weightlifting": "HKWorkoutActivityTypeTraditionalStrengthTraining",
        "functionalstrengthtraining": "HKWorkoutActivityTypeFunctionalStrengthTraining",
        "functionalstrength": "HKWorkoutActivityTypeFunctionalStrengthTraining",
        "highintensityintervaltraining": "HKWorkoutActivityTypeHighIntensityIntervalTraining",
        "hiit": "HKWorkoutActivityTypeHighIntensityIntervalTraining",
        "yoga": "HKWorkoutActivityTypeYoga",
        "hiking": "HKWorkoutActivityTypeHiking",
        "hike": "HKWorkoutActivityTypeHiking",
        "coretraining": "HKWorkoutActivityTypeCoreTraining",
        "core": "HKWorkoutActivityTypeCoreTraining",
        "rowing": "HKWorkoutActivityTypeRowing",
        "row": "HKWorkoutActivityTypeRowing",
        "elliptical": "HKWorkoutActivityTypeElliptical",
        "stairclimbing": "HKWorkoutActivityTypeStairClimbing",
        "stairs": "HKWorkoutActivityTypeStairClimbing",
        "mixedcardio": "HKWorkoutActivityTypeMixedCardio",
        "cooldown": "HKWorkoutActivityTypeCooldown",
        "flexibility": "HKWorkoutActivityTypeFlexibility",
        "other": "HKWorkoutActivityTypeOther",
    }
    return mapping.get(compact, f"HKWorkoutActivityType{s.replace(' ', '')}")


def is_cumulative_metric(code: str) -> bool:
    return any(h in code for h in CUMULATIVE_HINTS)


MAX_INGEST_LOG_ENTRIES = 7


def prune_ingest_log(conn: object, keep: int = MAX_INGEST_LOG_ENTRIES) -> int:
    """Keep only the most recent `keep` entries in ingest_log."""
    res = conn.execute(  # type: ignore[attr-defined]
        """
        DELETE FROM ingest_log
        WHERE id NOT IN (
            SELECT id FROM ingest_log
            ORDER BY ingested_at DESC, id DESC
            LIMIT ?
        )
        """,
        (keep,),
    )
    return res.rowcount or 0
