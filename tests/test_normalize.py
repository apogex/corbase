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


def test_percentage_scaling_trust_percent_unit():
    for code, raw_val in (
        ("HKQuantityTypeIdentifierWalkingAsymmetryPercentage", "0.5"),
        ("HKQuantityTypeIdentifierWalkingDoubleSupportPercentage", "0.8"),
        ("HKQuantityTypeIdentifierOxygenSaturation", "0.98"),
        ("HKQuantityTypeIdentifierBodyFatPercentage", "1.0"),
        ("HKQuantityTypeIdentifierOxygenSaturation", "98.0"),
    ):
        v, _, u = normalize_unit_and_value(
            code, raw_val, "%", from_xml=False, trust_percent_unit=True
        )
        assert v == float(raw_val)
        assert u == "%"

    # Missing unit still scales fractional values <= 1.0
    v_no_unit, _, u_no_unit = normalize_unit_and_value(
        "HKQuantityTypeIdentifierOxygenSaturation",
        "0.98",
        "",
        from_xml=False,
        trust_percent_unit=True,
    )
    assert v_no_unit == 98.0
    assert u_no_unit == "%"

    # Default trust_percent_unit=False preserves existing HealthSave scaling behavior
    v_hs, _, u_hs = normalize_unit_and_value(
        "HKQuantityTypeIdentifierOxygenSaturation",
        "0.98",
        "%",
        from_xml=False,
        trust_percent_unit=False,
    )
    assert v_hs == 98.0
    assert u_hs == "%"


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


def test_extended_display_unit_input_normalization():
    # Temperature variants -> °C
    for raw_u in ("degF", "°F", "f", "℉", "Fahrenheit"):
        v, _, u = normalize_unit_and_value("HKQuantityTypeIdentifierBodyTemperature", "98.6", raw_u)
        assert abs(v - 37.0) < 0.01
        assert u == "°C"

    for raw_u in ("degC", "℃", "celsius"):
        v, _, u = normalize_unit_and_value("HKQuantityTypeIdentifierBodyTemperature", "36.8", raw_u)
        assert abs(v - 36.8) < 0.01
        assert u == "°C"

    # Height & small lengths
    h_in, _, hu = normalize_unit_and_value("HKQuantityTypeIdentifierHeight", "70", "in")
    assert abs(h_in - 177.8) < 0.01
    assert hu == "cm"

    h_ft, _, hu2 = normalize_unit_and_value("HKQuantityTypeIdentifierHeight", "6", "ft")
    assert abs(h_ft - 182.88) < 0.01
    assert hu2 == "cm"

    sl_ft, _, slu = normalize_unit_and_value("HKQuantityTypeIdentifierRunningStrideLength", "3.28084", "ft")
    assert abs(sl_ft - 1.0) < 0.01
    assert slu == "m"

    # Water volume -> mL
    w_l, _, wu = normalize_unit_and_value("HKQuantityTypeIdentifierDietaryWater", "2.5", "L")
    assert abs(w_l - 2500.0) < 0.01
    assert wu == "mL"

    w_oz, _, wu2 = normalize_unit_and_value("HKQuantityTypeIdentifierDietaryWater", "10", "fl_oz_us")
    assert abs(w_oz - 295.735) < 0.05
    assert wu2 == "mL"

    # Stair speeds -> m/s (NOT km/h)
    st_v, _, st_u = normalize_unit_and_value("HKQuantityTypeIdentifierStairAscentSpeed", "2.0", "ft/s")
    assert abs(st_v - 0.6096) < 0.001
    assert st_u == "m/s"

    # Nutrition mass -> g
    p_oz, _, pu = normalize_unit_and_value("HKQuantityTypeIdentifierDietaryProtein", "1", "oz")
    assert abs(p_oz - 28.3495) < 0.01
    assert pu == "g"

    p_mg, _, pu2 = normalize_unit_and_value("HKQuantityTypeIdentifierDietaryFatTotal", "5000", "mg")
    assert abs(p_mg - 5.0) < 0.001
    assert pu2 == "g"


def test_parse_timestamp_apple_fast_path_negative_offset():
    dt, offset = parse_timestamp("2025-11-01 23:45:10 -0500")
    assert dt is not None
    assert dt.day == 2
    assert dt.hour == 4
    assert dt.minute == 45
    assert offset == -300


def test_daily_steps_chunked_across_year_boundary():
    from datetime import date
    import pandas as pd
    from app.analytics.engine.helpers import daily_steps

    df = pd.DataFrame(
        [
            {
                "type": "Steps",
                "date": pd.Timestamp("2024-12-31 23:59:55"),
                "end": pd.Timestamp("2025-01-01 00:00:05"),
                "value_num": 20.0,
            },
            {
                "type": "Steps",
                "date": pd.Timestamp("2024-12-31 23:59:55"),
                "end": pd.Timestamp("2025-01-01 00:00:05"),
                "value_num": 10.0,
            },
            {
                "type": "Steps",
                "date": pd.Timestamp("2025-01-02 10:00:00"),
                "end": pd.Timestamp("2025-01-02 10:00:20"),
                "value_num": 30.0,
            },
        ]
    )
    res = daily_steps(df)
    assert res[date(2024, 12, 31)] == 10.0
    assert res[date(2025, 1, 1)] == 10.0
    assert res[date(2025, 1, 2)] == 30.0
