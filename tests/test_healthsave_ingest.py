"""Integration tests for HealthSave CSV ingest, workout triple assembly, idempotency, and dedup."""

import csv
import io
import uuid

import psycopg
import pytest

from app.config import get_settings
from app.ingest.healthsave import ingest_csv_bytes


def _build_csv(rows: list[tuple[str, str, str, str, str]]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "Date",
            "Metric",
            "Value",
            "Unit",
            "Source",
            "Date (YYYY-MM-DD)",
            "Time (HH:MM:SS)",
            "Time Zone",
        ]
    )
    for date_str, metric, val, unit, source in rows:
        writer.writerow([date_str, metric, val, unit, source, date_str[:10], date_str[11:19], "UTC+01:00"])
    return buf.getvalue().encode("utf-8")


def test_healthsave_csv_ingest_idempotent_workouts_and_preserves_richer_xml_workout():
    cfg = get_settings()
    marker_ts = "2099-01-15T08:00:00Z"
    run_ts = "2099-01-15T09:00:00Z"
    cycling_ts = "2099-01-15T12:00:00+01:00"
    weights_ts = "2099-01-15T18:00:00+01:00"
    unique_src = f"TestWatch\xa0{uuid.uuid4().hex[:6]}"
    fname = f"test_hs_{uuid.uuid4().hex[:6]}.csv"

    # Pre-insert a richer XML workout row
    with psycopg.connect(cfg.database_writer_url) as conn:
        conn.execute(
            """
            INSERT INTO workouts (
                activity_type, display_type, start_at, end_at, duration_min,
                energy_kcal, distance_km, hr_avg, hr_max, power_avg, source_name, origin
            ) VALUES (
                'HKWorkoutActivityTypeRunning', 'Outdoor Run', %s, '2099-01-15T09:45:00Z',
                45.0, 520.0, 10.0, 152.0, 174.0, 285.0, %s, 'xml'
            )
            """,
            (run_ts, unique_src),
        )
        conn.commit()

    raw = _build_csv(
        [
            (marker_ts, "heart_rate", "64.0", "count/min", unique_src),
            ("2099-01-15T01:00:00Z", "sleep_deep", "0.5", "hours", unique_src),
            # Running triple matching existing XML workout
            (run_ts, "workout_duration", "45.0", "min", f"{unique_src} (Running)"),
            (run_ts, "workout_calories", "500.0", "kcal", f"{unique_src} (Running)"),
            (run_ts, "workout_distance", "9900.0", "m", f"{unique_src} (Running)"),
            # New Cycling triple
            (cycling_ts, "workout_duration", "70.0", "min", f"{unique_src} (Cycling)"),
            (cycling_ts, "workout_calories", "720.0", "kcal", f"{unique_src} (Cycling)"),
            (cycling_ts, "workout_distance", "34148.0", "m", f"{unique_src} (Cycling)"),
            # New Weights pair (no distance)
            (weights_ts, "workout_duration", "53.1", "min", f"{unique_src} (Weights)"),
            (weights_ts, "workout_calories", "196.0", "kcal", f"{unique_src} (Weights)"),
        ]
    )

    try:
        res1 = ingest_csv_bytes(raw, filename=fname, source_kind="healthsave")
        assert res1["status"] == "success"
        assert res1["rows_inserted"] == 2
        assert res1["workouts_upserted"] == 3

        # Re-ingesting identical bytes must skip via SHA-256
        res2 = ingest_csv_bytes(raw, filename=fname, source_kind="healthsave")
        assert res2["status"] == "skipped"

        with psycopg.connect(cfg.database_ro_url) as conn:
            # Richer XML workout power_avg=285 & hr_avg=152 must NOT be wiped
            row = conn.execute(
                "SELECT power_avg, hr_avg, display_type FROM workouts WHERE start_at = %s AND source_name = %s",
                (run_ts, unique_src),
            ).fetchone()
            assert row is not None
            assert row[0] == 285.0
            assert row[1] == 152.0
            assert row[2] == "Outdoor Run"

            # Cycling triple assembled properly (NBSP in source_name preserved)
            cyc = conn.execute(
                """
                SELECT activity_type, display_type, duration_min, energy_kcal, distance_km, indoor, source_name
                FROM workouts
                WHERE start_at = %s AND source_name = %s
                """,
                (cycling_ts, unique_src),
            ).fetchone()
            assert cyc is not None
            assert cyc[0] == "HKWorkoutActivityTypeCycling"
            assert cyc[1] == "Cycling"
            assert abs(cyc[2] - 70.0) < 0.01
            assert abs(cyc[3] - 720.0) < 0.01
            assert abs(cyc[4] - 34.148) < 0.001
            assert cyc[5] is None
            assert cyc[6] == unique_src

            # Weights pair assembled properly without distance
            wgt = conn.execute(
                """
                SELECT activity_type, display_type, duration_min, energy_kcal, distance_km
                FROM workouts
                WHERE start_at = %s AND source_name = %s
                """,
                (weights_ts, unique_src),
            ).fetchone()
            assert wgt is not None
            assert wgt[0] == "HKWorkoutActivityTypeTraditionalStrengthTraining"
            assert wgt[1] == "Strength Training"
            assert abs(wgt[2] - 53.1) < 0.01
            assert abs(wgt[3] - 196.0) < 0.01
            assert wgt[4] is None

            # Workout triples must NOT leak into health_samples or metric_catalog
            leaked_samples = conn.execute(
                """
                SELECT COUNT(*) FROM health_samples
                WHERE source_name LIKE %s
                  AND metric_code IN (
                      'HKQuantityTypeIdentifierWorkoutDuration',
                      'HKQuantityTypeIdentifierWorkoutCalories',
                      'HKQuantityTypeIdentifierWorkoutDistance'
                  )
                """,
                (f"{unique_src}%",),
            ).fetchone()[0]
            assert leaked_samples == 0
            leaked_catalog = conn.execute(
                """
                SELECT COUNT(*) FROM metric_catalog
                WHERE code IN (
                    'HKQuantityTypeIdentifierWorkoutDuration',
                    'HKQuantityTypeIdentifierWorkoutCalories',
                    'HKQuantityTypeIdentifierWorkoutDistance'
                )
                """,
            ).fetchone()[0]
            assert leaked_catalog == 0

        # Invalid CSV missing required Date/Metric columns raises ValueError
        with pytest.raises(ValueError, match="missing required Date/Metric columns"):
            ingest_csv_bytes(b"foo,bar\n1,2\n", filename="bad.csv", source_kind="healthsave")
    finally:
        with psycopg.connect(cfg.database_writer_url) as conn:
            conn.execute(
                "DELETE FROM health_samples WHERE source_name = %s AND start_at >= '2099-01-01'::timestamptz",
                (unique_src,),
            )
            conn.execute("DELETE FROM sleep_segments WHERE source_name = %s", (unique_src,))
            conn.execute("DELETE FROM workouts WHERE source_name = %s", (unique_src,))
            conn.execute("DELETE FROM ingest_log WHERE filename = %s", (fname,))
            conn.commit()
        with psycopg.connect(cfg.database_admin_url, autocommit=True) as aconn:
            aconn.execute(
                "CALL refresh_continuous_aggregate('samples_daily', '2099-01-13'::timestamptz, '2099-01-17'::timestamptz);"
            )
            aconn.execute(
                "CALL refresh_continuous_aggregate('samples_hourly', '2099-01-13'::timestamptz, '2099-01-17'::timestamptz);"
            )


def test_healthsave_csv_dedup_daily_summaries_sleep_and_hr_overlap():
    cfg = get_settings()
    unique_src = f"DedupWatch-{uuid.uuid4().hex[:6]}"
    watch_src = f"{unique_src}-Watch"
    iphone_src = f"{unique_src}-iPhone"
    hr_ts = "2099-01-19T12:00:00Z"
    hr_end_xml = "2099-01-19T12:00:30Z"
    sleep_ts = "2099-01-19T01:00:00Z"
    sleep_end_xml = "2099-01-19T01:09:27Z"
    f1_name = f"test_hs_dedup_1_{uuid.uuid4().hex[:6]}.csv"
    f2_name = f"test_hs_dedup_2_{uuid.uuid4().hex[:6]}.csv"

    # Pre-insert XML-like raw records for 2099-01-19
    with psycopg.connect(cfg.database_writer_url) as conn:
        conn.execute(
            """
            INSERT INTO health_samples (
                metric_code, start_at, end_at, value_num, value_text,
                value_key, unit, source_name, tz_offset_min
            ) VALUES
            ('HKQuantityTypeIdentifierHeartRate', %s, %s, 72.0, '', 'n:72', 'bpm', %s, 60),
            ('HKQuantityTypeIdentifierStepCount', '2099-01-19T09:00:00+01:00', '2099-01-19T09:30:00+01:00', 10000.0, '', 'n:10000', 'steps', %s, 60)
            """,
            (hr_ts, hr_end_xml, unique_src, unique_src),
        )
        conn.execute(
            """
            INSERT INTO sleep_segments (start_at, end_at, stage, source_name, tz_offset_min)
            VALUES (%s, %s, 'Deep', %s, 60)
            """,
            (sleep_ts, sleep_end_xml, unique_src),
        )
        conn.commit()

    csv_1 = _build_csv(
        [
            ("2099-01-19T00:00:00+01:00", "sleep_total", "7.5", "hours", "HealthKit (deduplicated)"),
            (hr_ts, "heart_rate", "72.0", "count/min", unique_src),
            (sleep_ts, "sleep_deep", "0.16", "hours", unique_src),
            ("2099-01-19T00:00:00+01:00", "step_count", "10000", "count", "Total (deduplicated)"),
            ("2099-01-19T00:00:00+01:00", "step_count", "10000", "count", watch_src),
            ("2099-01-19T00:00:00+01:00", "step_count", "8000", "count", iphone_src),
            ("2099-01-20T00:00:00+01:00", "step_count", "12345", "count", "Total (deduplicated)"),
            ("2099-01-20T00:00:00+01:00", "step_count", "12345", "count", watch_src),
            ("2099-01-20T00:00:00+01:00", "step_count", "9000", "count", iphone_src),
        ]
    )

    csv_2 = _build_csv(
        [
            ("2099-01-20T00:00:00+01:00", "step_count", "15000", "count", "Total (deduplicated)"),
            ("2099-01-20T00:00:00+01:00", "step_count", "15000", "count", watch_src),
            ("2099-01-20T00:00:00+01:00", "step_count", "11000", "count", iphone_src),
        ]
    )

    try:
        res1 = ingest_csv_bytes(csv_1, filename=f1_name, source_kind="healthsave")
        assert res1["status"] == "success"
        # Only the 2099-01-20 Total (deduplicated) step row should be inserted
        assert res1["rows_inserted"] == 1

        with psycopg.connect(cfg.database_ro_url) as conn:
            assert conn.execute(
                "SELECT COUNT(*) FROM metric_catalog WHERE code = 'HKQuantityTypeIdentifierSleepTotal'"
            ).fetchone()[0] == 0
            assert conn.execute(
                "SELECT COUNT(*) FROM health_samples WHERE metric_code = 'HKQuantityTypeIdentifierHeartRate' AND source_name = %s AND start_at = %s",
                (unique_src, hr_ts),
            ).fetchone()[0] == 1
            assert conn.execute(
                "SELECT COUNT(*) FROM sleep_segments WHERE source_name = %s AND start_at = %s",
                (unique_src, sleep_ts),
            ).fetchone()[0] == 1
            # 2099-01-19 keeps XML 10000 without Total (deduplicated) overlap
            s19 = conn.execute(
                "SELECT COUNT(*), SUM(value_num) FROM health_samples WHERE metric_code = 'HKQuantityTypeIdentifierStepCount' AND start_at >= '2099-01-19T00:00:00+01:00' AND start_at < '2099-01-20T00:00:00+01:00'",
            ).fetchone()
            assert s19[0] == 1 and abs(s19[1] - 10000.0) < 0.01

            # 2099-01-20 sits at local noon (11:00Z) with value 12345
            s20 = conn.execute(
                "SELECT start_at, source_name, value_num FROM health_samples WHERE metric_code = 'HKQuantityTypeIdentifierStepCount' AND start_at >= '2099-01-20T00:00:00+01:00' AND start_at < '2099-01-21T00:00:00+01:00'",
            ).fetchall()
            assert len(s20) == 1
            assert s20[0][0].hour == 11
            assert s20[0][1] == "Total (deduplicated)"
            assert abs(s20[0][2] - 12345.0) < 0.01

        # Second export updating 2099-01-20 to 15000 must replace 12345 cleanly
        res2 = ingest_csv_bytes(csv_2, filename=f2_name, source_kind="healthsave")
        assert res2["status"] == "success"
        assert res2["rows_inserted"] == 1

        with psycopg.connect(cfg.database_ro_url) as conn:
            s20_after = conn.execute(
                "SELECT COUNT(*), SUM(value_num) FROM health_samples WHERE metric_code = 'HKQuantityTypeIdentifierStepCount' AND start_at >= '2099-01-20T00:00:00+01:00' AND start_at < '2099-01-21T00:00:00+01:00'",
            ).fetchone()
            assert s20_after[0] == 1 and abs(s20_after[1] - 15000.0) < 0.01
    finally:
        with psycopg.connect(cfg.database_writer_url) as conn:
            conn.execute(
                "DELETE FROM health_samples WHERE source_name IN (%s, %s, %s) AND start_at >= '2099-01-01'::timestamptz",
                (unique_src, watch_src, iphone_src),
            )
            conn.execute(
                "DELETE FROM health_samples WHERE source_name = 'Total (deduplicated)' AND start_at >= '2099-01-18'::timestamptz AND start_at < '2099-01-22'::timestamptz"
            )
            conn.execute("DELETE FROM sleep_segments WHERE source_name = %s", (unique_src,))
            conn.execute("DELETE FROM ingest_log WHERE filename IN (%s, %s)", (f1_name, f2_name))
            conn.commit()
        with psycopg.connect(cfg.database_admin_url, autocommit=True) as aconn:
            aconn.execute(
                "CALL refresh_continuous_aggregate('samples_daily', '2099-01-18'::timestamptz, '2099-01-22'::timestamptz);"
            )
            aconn.execute(
                "CALL refresh_continuous_aggregate('samples_hourly', '2099-01-18'::timestamptz, '2099-01-22'::timestamptz);"
            )
