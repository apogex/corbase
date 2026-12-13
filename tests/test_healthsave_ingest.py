"""Integration tests for HealthSave JSON ingest, idempotency, and workout merge preservation."""

import json
import uuid

import psycopg

from app.config import get_settings
from app.ingest.healthsave import ingest_json_bytes


def test_healthsave_ingest_idempotent_and_preserves_richer_xml_workout():
    cfg = get_settings()
    marker_ts = "2099-01-15T08:00:00Z"
    workout_ts = "2099-01-15T09:00:00Z"
    unique_src = f"TestWatch-{uuid.uuid4().hex[:6]}"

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
            (workout_ts, unique_src),
        )
        conn.commit()

    payload = [
        {
            "date": marker_ts,
            "metric": "heart_rate",
            "value": 64,
            "unit": "count/min",
            "source": unique_src,
        },
        {
            "date": "2099-01-15T01:00:00Z",
            "endDate": "2099-01-15T02:00:00Z",
            "metric": "sleep_deep",
            "value": 1.0,
            "unit": "hours",
            "source": unique_src,
        },
        {
            "date": workout_ts,
            "metric": "workout",
            "workout_type": "running",
            "duration": 45.0,
            "source": unique_src,
        },
    ]
    raw = json.dumps(payload).encode("utf-8")

    try:
        res1 = ingest_json_bytes(raw, filename="test_hs.json", source_kind="healthsave")
        assert res1["status"] == "success"
        assert res1["rows_inserted"] == 2

        # Re-ingesting identical bytes must skip via SHA-256
        res2 = ingest_json_bytes(raw, filename="test_hs.json", source_kind="healthsave")
        assert res2["status"] == "skipped"

        # Richer XML workout power_avg=285 must NOT be wiped by sparser HealthSave workout
        with psycopg.connect(cfg.database_writer_url) as conn:
            row = conn.execute(
                "SELECT power_avg, hr_avg FROM workouts WHERE start_at = %s AND source_name = %s",
                (workout_ts, unique_src),
            ).fetchone()
            assert row is not None
            assert row[0] == 285.0
            assert row[1] == 152.0
    finally:
        with psycopg.connect(cfg.database_writer_url) as conn:
            conn.execute(
                "DELETE FROM health_samples WHERE source_name = %s AND start_at >= '2099-01-01'::timestamptz",
                (unique_src,),
            )
            conn.execute("DELETE FROM sleep_segments WHERE source_name = %s", (unique_src,))
            conn.execute("DELETE FROM workouts WHERE source_name = %s", (unique_src,))
            conn.execute("DELETE FROM ingest_log WHERE filename = 'test_hs.json'")
            conn.commit()
        with psycopg.connect(cfg.database_admin_url, autocommit=True) as aconn:
            aconn.execute(
                "CALL refresh_continuous_aggregate('samples_daily', '2099-01-13'::timestamptz, '2099-01-17'::timestamptz);"
            )
            aconn.execute(
                "CALL refresh_continuous_aggregate('samples_hourly', '2099-01-13'::timestamptz, '2099-01-17'::timestamptz);"
            )


def test_healthsave_dedup_daily_summaries_sleep_and_hr_overlap():
    cfg = get_settings()
    unique_src = f"DedupWatch-{uuid.uuid4().hex[:6]}"
    watch_src = f"{unique_src}-Watch"
    iphone_src = f"{unique_src}-iPhone"
    hr_ts = "2099-01-19T12:00:00Z"
    hr_end_xml = "2099-01-19T12:00:30Z"
    sleep_ts = "2099-01-19T01:00:00Z"
    sleep_end_xml = "2099-01-19T01:09:27Z"
    sleep_end_hs = "2099-01-19T01:09:36Z"
    f1_name = f"test_hs_dedup_1_{uuid.uuid4().hex[:6]}.json"
    f2_name = f"test_hs_dedup_2_{uuid.uuid4().hex[:6]}.json"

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

    payload_1 = [
        {"date": "2099-01-19T00:00:00+01:00", "metric": "sleep_total", "source": "HealthKit (deduplicated)", "unit": "hours", "value": 7.5},
        {"date": hr_ts, "metric": "heart_rate", "unit": "count/min", "value": 72.0, "source": unique_src},
        {"start": sleep_ts, "end": sleep_end_hs, "metric": "sleep_deep", "source": unique_src},
        {"date": "2099-01-19T00:00:00+01:00", "metric": "step_count", "source": "Total (deduplicated)", "unit": "count", "value": 10000},
        {"date": "2099-01-19T00:00:00+01:00", "metric": "step_count", "source": watch_src, "unit": "count", "value": 10000},
        {"date": "2099-01-19T00:00:00+01:00", "metric": "step_count", "source": iphone_src, "unit": "count", "value": 8000},
        {"date": "2099-01-20T00:00:00+01:00", "metric": "step_count", "source": "Total (deduplicated)", "unit": "count", "value": 12345},
        {"date": "2099-01-20T00:00:00+01:00", "metric": "step_count", "source": watch_src, "unit": "count", "value": 12345},
        {"date": "2099-01-20T00:00:00+01:00", "metric": "step_count", "source": iphone_src, "unit": "count", "value": 9000},
    ]

    payload_2 = [
        {"date": "2099-01-20T00:00:00+01:00", "metric": "step_count", "source": "Total (deduplicated)", "unit": "count", "value": 15000},
        {"date": "2099-01-20T00:00:00+01:00", "metric": "step_count", "source": watch_src, "unit": "count", "value": 15000},
        {"date": "2099-01-20T00:00:00+01:00", "metric": "step_count", "source": iphone_src, "unit": "count", "value": 11000},
    ]

    try:
        res1 = ingest_json_bytes(json.dumps(payload_1).encode("utf-8"), filename=f1_name, source_kind="healthsave")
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
        res2 = ingest_json_bytes(json.dumps(payload_2).encode("utf-8"), filename=f2_name, source_kind="healthsave")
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
