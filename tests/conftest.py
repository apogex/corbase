"""Shared pytest fixtures: isolated temporary DuckDB, synthetic telemetry seed, and safe cleanup."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import pandas as pd
import pytest

from app.analytics.pipeline import recompute_analytics
from app.catalog.seed import seed_catalog
from app.config import get_settings
from app.db import close_pools, init_pools, open_writer_connection, refresh_sample_aggregates, run_migrations


def _seed_synthetic_telemetry(conn) -> None:
    """Populate ~765 days (2024-11-01 .. 2026-12-05) of deterministic synthetic Apple Health telemetry."""
    start_day = date(2024, 11, 1)
    end_day = date(2026, 12, 5)
    n_days = (end_day - start_day).days + 1

    sample_rows: list[tuple] = []
    sleep_rows: list[tuple] = []
    workout_rows: list[tuple] = []

    for i in range(n_days):
        d = start_day + timedelta(days=i)
        # Morning wake / overnight HRV & RHR (UTC)
        hrv_ts = datetime(d.year, d.month, d.day, 5, 30, tzinfo=timezone.utc)
        rhr_ts = datetime(d.year, d.month, d.day, 6, 0, tzinfo=timezone.utc)
        noon_ts = datetime(d.year, d.month, d.day, 12, 0, tzinfo=timezone.utc)
        bp_ts = datetime(d.year, d.month, d.day, 8, 15, tzinfo=timezone.utc)
        temp_ts = datetime(d.year, d.month, d.day, 6, 30, tzinfo=timezone.utc)

        hrv_val = 52.0 + (i % 7) * 2.5
        rhr_val = 54.0 + (i % 5) * 1.0
        steps_val = float(8500 + (i % 6) * 700)
        ae_val = float(550 + (i % 4) * 80)
        sys_val = float(116 + (i % 5))
        dia_val = float(74 + (i % 4))
        temp_val = 36.45 + ((i % 7) - 3) * 0.04
        rr_val = 14.5 + (i % 3) * 0.4

        sample_rows.extend(
            [
                ("HKQuantityTypeIdentifierHeartRateVariabilitySDNN", hrv_ts, hrv_ts, hrv_val, "", f"n:{hrv_val}", "ms", "TestWatch", None, 0, None),
                ("HKQuantityTypeIdentifierRestingHeartRate", rhr_ts, rhr_ts, rhr_val, "", f"n:{rhr_val}", "bpm", "TestWatch", None, 0, None),
                ("HKQuantityTypeIdentifierHeartRate", noon_ts, noon_ts, 68.0 + (i % 8), "", f"n:{68 + (i % 8)}", "bpm", "TestWatch", None, 0, None),
                ("HKQuantityTypeIdentifierStepCount", noon_ts, noon_ts + timedelta(minutes=30), steps_val, "", f"n:{steps_val}", "steps", "TestWatch", None, 0, None),
                ("HKQuantityTypeIdentifierActiveEnergyBurned", noon_ts, noon_ts + timedelta(minutes=30), ae_val, "", f"n:{ae_val}", "kcal", "TestWatch", None, 0, None),
                ("HKQuantityTypeIdentifierBloodPressureSystolic", bp_ts, bp_ts, sys_val, "", f"n:{sys_val}", "mmHg", "TestCuff", None, 0, None),
                ("HKQuantityTypeIdentifierBloodPressureDiastolic", bp_ts, bp_ts, dia_val, "", f"n:{dia_val}", "mmHg", "TestCuff", None, 0, None),
                ("HKQuantityTypeIdentifierAppleSleepingWristTemperature", temp_ts, temp_ts, temp_val, "", f"n:{temp_val}", "degC", "TestWatch", None, 0, None),
                ("HKQuantityTypeIdentifierRespiratoryRate", temp_ts, temp_ts, rr_val, "", f"n:{rr_val}", "count/min", "TestWatch", None, 0, None),
            ]
        )
        if i % 7 == 0:
            vo2_val = 51.0 + (i % 28) * 0.1
            sample_rows.append(
                ("HKQuantityTypeIdentifierVO2Max", noon_ts, noon_ts, vo2_val, "", f"n:{vo2_val}", "mL/min/kg", "TestWatch", None, 0, None)
            )
        if i % 3 == 0:
            asym_val = 1.2 + (i % 5) * 0.2
            sample_rows.append(
                ("HKQuantityTypeIdentifierWalkingAsymmetryPercentage", noon_ts, noon_ts, asym_val, "", f"n:{asym_val}", "%", "TestPhone", None, 0, None)
            )

        # Sleep segments for night ending on day d (23:00 prev day .. 06:30 day d)
        bed = datetime(d.year, d.month, d.day, 6, 30, tzinfo=timezone.utc) - timedelta(hours=7, minutes=30)
        segs = [
            (bed, bed + timedelta(hours=2), "Core"),
            (bed + timedelta(hours=2), bed + timedelta(hours=3, minutes=30), "Deep"),
            (bed + timedelta(hours=3, minutes=30), bed + timedelta(hours=5, minutes=30), "Core"),
            (bed + timedelta(hours=5, minutes=30), bed + timedelta(hours=7, minutes=15), "REM"),
            (bed + timedelta(hours=7, minutes=15), bed + timedelta(hours=7, minutes=30), "Awake"),
        ]
        for s_start, s_end, stage in segs:
            sleep_rows.append((s_start, s_end, stage, "TestWatch", 0, None))
            sample_rows.append(
                ("HKCategoryTypeIdentifierSleepAnalysis", s_start, s_end, None, stage, f"t:{stage}", "stage", "TestWatch", None, 0, None)
            )

        # Running workouts every 3 days + inside last month
        if i % 3 == 0:
            w_start = datetime(d.year, d.month, d.day, 17, 0, tzinfo=timezone.utc)
            w_end = w_start + timedelta(minutes=50)
            workout_rows.append(
                (
                    "HKWorkoutActivityTypeRunning",
                    "Outdoor Run",
                    w_start,
                    w_end,
                    50.0,
                    560.0,
                    10.0,
                    152.0,
                    171.0,
                    280.0,
                    45.0,
                    174.0,
                    False,
                    "TestWatch",
                    0,
                    "xml",
                    None,
                    None,
                )
            )
            # In-workout HR samples for EF / zones / TRIMP
            for m_off in range(5, 50, 5):
                hr_t = w_start + timedelta(minutes=m_off)
                hr_v = 148.0 + (m_off % 15) * 0.5
                sample_rows.append(
                    ("HKQuantityTypeIdentifierHeartRate", hr_t, hr_t, hr_v, "", f"n:{hr_v}", "bpm", "TestWatch", None, 0, None)
                )

    df_samples = pd.DataFrame(
        sample_rows,
        columns=[
            "metric_code", "start_at", "end_at", "value_num", "value_text",
            "value_key", "unit", "source_name", "device", "tz_offset_min", "ingest_id",
        ],
    )
    conn.register("_seed_samples", df_samples)
    try:
        conn.execute(
            """
            INSERT INTO health_samples (
                metric_code, start_at, end_at, value_num, value_text,
                value_key, unit, source_name, device, tz_offset_min, ingest_id
            )
            SELECT
                CAST(metric_code AS TEXT),
                CAST(start_at AS TIMESTAMPTZ),
                CAST(end_at AS TIMESTAMPTZ),
                CAST(value_num AS DOUBLE),
                CAST(value_text AS TEXT),
                CAST(value_key AS TEXT),
                CAST(unit AS TEXT),
                CAST(source_name AS TEXT),
                CAST(device AS TEXT),
                CAST(tz_offset_min AS SMALLINT),
                CAST(ingest_id AS BIGINT)
            FROM _seed_samples
            """
        )
    finally:
        conn.unregister("_seed_samples")

    df_sleep = pd.DataFrame(
        sleep_rows,
        columns=["start_at", "end_at", "stage", "source_name", "tz_offset_min", "ingest_id"],
    )
    conn.register("_seed_sleep", df_sleep)
    try:
        conn.execute(
            """
            INSERT INTO sleep_segments (start_at, end_at, stage, source_name, tz_offset_min, ingest_id)
            SELECT
                CAST(start_at AS TIMESTAMPTZ),
                CAST(end_at AS TIMESTAMPTZ),
                CAST(stage AS TEXT),
                CAST(source_name AS TEXT),
                CAST(tz_offset_min AS SMALLINT),
                CAST(ingest_id AS BIGINT)
            FROM _seed_sleep
            """
        )
    finally:
        conn.unregister("_seed_sleep")

    df_workouts = pd.DataFrame(
        workout_rows,
        columns=[
            "activity_type", "display_type", "start_at", "end_at", "duration_min",
            "energy_kcal", "distance_km", "hr_avg", "hr_max", "power_avg",
            "elevation_m", "cadence_avg", "indoor", "source_name", "tz_offset_min",
            "origin", "stats_json", "ingest_id",
        ],
    )
    conn.register("_seed_workouts", df_workouts)
    try:
        conn.execute(
            """
            INSERT INTO workouts (
                activity_type, display_type, start_at, end_at, duration_min,
                energy_kcal, distance_km, hr_avg, hr_max, power_avg,
                elevation_m, cadence_avg, indoor, source_name, tz_offset_min,
                origin, stats_json, ingest_id
            )
            SELECT
                CAST(activity_type AS TEXT),
                CAST(display_type AS TEXT),
                CAST(start_at AS TIMESTAMPTZ),
                CAST(end_at AS TIMESTAMPTZ),
                CAST(duration_min AS DOUBLE),
                CAST(energy_kcal AS DOUBLE),
                CAST(distance_km AS DOUBLE),
                CAST(hr_avg AS DOUBLE),
                CAST(hr_max AS DOUBLE),
                CAST(power_avg AS DOUBLE),
                CAST(elevation_m AS DOUBLE),
                CAST(cadence_avg AS DOUBLE),
                CAST(indoor AS BOOLEAN),
                CAST(source_name AS TEXT),
                CAST(tz_offset_min AS SMALLINT),
                CAST(origin AS TEXT),
                CAST(stats_json AS JSON),
                CAST(ingest_id AS BIGINT)
            FROM _seed_workouts
            """
        )
    finally:
        conn.unregister("_seed_workouts")

    refresh_sample_aggregates(conn)


@pytest.fixture(scope="session", autouse=True)
def _isolated_duckdb_test_session(tmp_path_factory: pytest.TempPathFactory):
    """Redirect DuckDB and local config/sync folders to a temp directory and seed synthetic telemetry."""
    tmp_root = tmp_path_factory.mktemp("hm_test_env")
    cfg_dir = tmp_root / "config"
    backups_dir = tmp_root / "backups"
    inbox_dir = tmp_root / "inbox"
    downloads_dir = tmp_root / "downloads"
    icloud_dir = tmp_root / "icloud"
    custom_dir = tmp_root / "custom"
    for d in (cfg_dir, backups_dir, inbox_dir, downloads_dir, icloud_dir, custom_dir):
        d.mkdir(parents=True, exist_ok=True)

    cfg = get_settings()
    orig_values = {
        "duckdb_path": cfg.duckdb_path,
        "backups_dir": cfg.backups_dir,
        "storage_config_path": cfg.storage_config_path,
        "sync_config_path": cfg.sync_config_path,
        "ai_config_path": cfg.ai_config_path,
        "inbox_dir": cfg.inbox_dir,
        "downloads_dir": cfg.downloads_dir,
        "icloud_root_dir": cfg.icloud_root_dir,
        "custom_storage_dir": cfg.custom_storage_dir,
        "custom_storage_enabled": cfg.custom_storage_enabled,
        "export_xml_path": cfg.export_xml_path,
        "health_monitor_static_dir": cfg.health_monitor_static_dir,
        "health_monitor_token": cfg.health_monitor_token,
        "user_tz": cfg.user_tz,
    }

    cfg.duckdb_path = tmp_root / "test_health.duckdb"
    cfg.backups_dir = backups_dir
    cfg.storage_config_path = cfg_dir / "storage.json"
    cfg.sync_config_path = cfg_dir / "sync.json"
    cfg.ai_config_path = cfg_dir / "ai.json"
    cfg.inbox_dir = inbox_dir
    cfg.downloads_dir = downloads_dir
    cfg.icloud_root_dir = icloud_dir
    cfg.custom_storage_dir = custom_dir
    cfg.custom_storage_enabled = ""
    cfg.export_xml_path = tmp_root / "export.xml"
    cfg.health_monitor_static_dir = None
    cfg.health_monitor_token = ""
    cfg.user_tz = "UTC"

    close_pools()
    run_migrations()
    init_pools()
    with open_writer_connection() as conn:
        seed_catalog(conn)
        _seed_synthetic_telemetry(conn)
        conn.commit()
    recompute_analytics()

    try:
        yield
    finally:
        close_pools()
        for k, v in orig_values.items():
            setattr(cfg, k, v)


@pytest.fixture(autouse=True)
def _skip_live_ingest_log_pruning():
    """Prevent test ingest runs from evicting pre-existing ingest_log entries."""
    with (
        patch("app.ingest.healthsave.prune_ingest_log", return_value=0),
        patch("app.ingest.xml_import.prune_ingest_log", return_value=0),
    ):
        yield
