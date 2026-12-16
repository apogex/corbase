"""Unit tests for timestamp, unit, percentage, and workout normalization."""

from app.ingest.normalize import (
    format_workout_display_type,
    make_value_key,
    normalize_unit_and_value,
    normalize_workout_type,
    parse_elevation_m,
    parse_timestamp,
)


def test_parse_apple_xml_timestamp():
    dt, offset = parse_timestamp("2026-12-06 08:38:45 +0100")
    assert dt is not None
    assert dt.hour == 7
    assert dt.minute == 38
    assert offset == 60


def test_parse_iso_z_timestamp():
    dt, offset = parse_timestamp("2026-12-06T14:22:11Z")
    assert dt is not None
    assert dt.hour == 14
    assert offset == 0


def test_percentage_scaling_xml_and_json():
    v, _, u = normalize_unit_and_value(
        "HKQuantityTypeIdentifierWalkingAsymmetryPercentage", "0.025", "%", from_xml=True
    )
    assert v == 2.5
    assert u == "%"

    v2, _, u2 = normalize_unit_and_value(
        "HKQuantityTypeIdentifierOxygenSaturation", "0.97", "%", from_xml=False
    )
    assert v2 == 97.0
    assert u2 == "%"


def test_energy_distance_decimal_comma():
    v, _, u = normalize_unit_and_value(
        "HKQuantityTypeIdentifierActiveEnergyBurned", "1000,5", "kJ", from_xml=False
    )
    assert abs(v - 239.125) < 0.05
    assert u == "kcal"

    d, _, du = normalize_unit_and_value(
        "HKQuantityTypeIdentifierDistanceWalkingRunning", "5000", "m", from_xml=False
    )
    assert d == 5.0
    assert du == "km"


def test_elevation_and_workout_names():
    assert parse_elevation_m("6517 cm") == 65.2
    assert normalize_workout_type("running") == "HKWorkoutActivityTypeRunning"
    assert normalize_workout_type("Weights") == "HKWorkoutActivityTypeTraditionalStrengthTraining"
    assert normalize_workout_type("Cycling") == "HKWorkoutActivityTypeCycling"
    assert format_workout_display_type("HKWorkoutActivityTypeRunning", indoor=False) == "Outdoor Run"
    assert format_workout_display_type("HKWorkoutActivityTypeCycling", indoor=True) == "Indoor Cycling"
    assert format_workout_display_type("HKWorkoutActivityTypeCycling", indoor=None) == "Cycling"
    assert make_value_key(62.0, "") == "n:62"
    assert make_value_key(None, "Deep") == "t:Deep"
