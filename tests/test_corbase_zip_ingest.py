"""Integration tests for Corbase Sync iOS (.zip) detection, ingest, idempotency, watcher, and API."""

from __future__ import annotations

import csv
import io
import json
import uuid
import zipfile
from datetime import date, datetime, timezone
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

import app.ingest.corbase_zip as corbase_zip_mod
import app.routers.ingest as ingest_router_mod
import pytest
from app.analytics.scheduler import analytics_scheduler
from app.config import get_settings
from app.db import open_ro_connection, open_writer_connection, refresh_sample_aggregates
from app.ingest.corbase_zip import (
    ingest_corbase_zip_bytes,
    ingest_corbase_zip_path,
    is_corbase_ios_zip,
)
from app.ingest.healthsave import ingest_csv_bytes
from app.ingest.watcher import InboxWatcher
from app.ingest.xml_import import import_xml
from app.main import app


def _make_manifest(
    *,
    fmt: str = "corbase-ios",
    schema_version: object = 1,
    counts: dict[str, int] | None = None,
) -> dict:
    return {
        "schema_version": schema_version,
        "format": fmt,
        "app_version": "1.0.0",
        "exported_at": "2099-02-10T09:41:00+01:00",
        "range_start": "2099-02-09T08:14:00+01:00",
        "range_end": "2099-02-10T09:41:00+01:00",
        "device_tz": "Europe/Berlin",
        "counts": counts or {},
    }


def _csv_bytes(headers: list[str], rows: list[list[object]]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(headers)
    writer.writerows(rows)
    return buf.getvalue().encode("utf-8")


def _build_corbase_zip(
    *,
    manifest: dict | None = None,
    samples_rows: list[list[object]] | None = None,
    sleep_rows: list[list[object]] | None = None,
    workouts: list[dict] | None = None,
    activity_rows: list[list[object]] | None = None,
    routes: dict[str, str] | None = None,
    prefix: str = "",
) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        if manifest is not None:
            zf.writestr(f"{prefix}manifest.json", json.dumps(manifest).encode("utf-8"))
        if samples_rows is not None:
            zf.writestr(
                f"{prefix}samples.csv",
                _csv_bytes(
                    [
                        "metric_code",
                        "start_at",
                        "end_at",
                        "value_num",
                        "value_text",
                        "unit",
                        "source_name",
                        "device",
                    ],
                    samples_rows,
                ),
            )
        if sleep_rows is not None:
            zf.writestr(
                f"{prefix}sleep.csv",
                _csv_bytes(["start_at", "end_at", "stage", "source_name"], sleep_rows),
            )
        if workouts is not None:
            zf.writestr(f"{prefix}workouts.json", json.dumps(workouts).encode("utf-8"))
        if activity_rows is not None:
            zf.writestr(
                f"{prefix}activity_summaries.csv",
                _csv_bytes(
                    [
                        "day",
                        "active_energy",
                        "active_goal",
                        "exercise_min",
                        "exercise_goal",
                        "stand_hours",
                        "stand_goal",
                    ],
                    activity_rows,
                ),
            )
        for route_name, gpx_xml in (routes or {}).items():
            zf.writestr(f"{prefix}routes/{route_name}", gpx_xml.encode("utf-8"))
    return buf.getvalue()


def _cleanup(
    *,
    sources: list[str] | None = None,
    days: list[date] | None = None,
    filenames: list[str] | None = None,
) -> None:
    with open_writer_connection() as conn:
        for src in sources or []:
            conn.execute(
                "DELETE FROM health_samples WHERE source_name = ? AND start_at >= '2099-02-01'::timestamptz",
                (src,),
            )
            conn.execute(
                "DELETE FROM sleep_segments WHERE source_name = ? AND start_at >= '2099-02-01'::timestamptz",
                (src,),
            )
            conn.execute(
                "DELETE FROM workouts WHERE source_name = ? AND start_at >= '2099-02-01'::timestamptz",
                (src,),
            )
        for d in days or []:
            conn.execute("DELETE FROM activity_summaries WHERE day = ?", (d,))
        for fn in filenames or []:
            conn.execute("DELETE FROM ingest_log WHERE filename = ?", (fn,))
        refresh_sample_aggregates(
            conn,
            datetime(2099, 2, 1, tzinfo=timezone.utc),
            datetime(2099, 2, 28, tzinfo=timezone.utc),
        )
        conn.commit()


def test_is_corbase_ios_zip_detection():
    # Valid root manifest
    assert is_corbase_ios_zip(_build_corbase_zip(manifest=_make_manifest())) is True
    # Valid single-level subdirectory manifest
    assert (
        is_corbase_ios_zip(_build_corbase_zip(manifest=_make_manifest(), prefix="corbase-export/"))
        is True
    )
    # Wrong format
    assert is_corbase_ios_zip(_build_corbase_zip(manifest=_make_manifest(fmt="other"))) is False
    # Wrong schema_version
    assert is_corbase_ios_zip(_build_corbase_zip(manifest=_make_manifest(schema_version=2))) is False
    # Boolean schema_version=True must NOT pass == 1
    assert (
        is_corbase_ios_zip(_build_corbase_zip(manifest=_make_manifest(schema_version=True)))
        is False
    )
    # HealthSave ZIP without manifest.json
    hs_buf = io.BytesIO()
    with zipfile.ZipFile(hs_buf, "w") as zf:
        zf.writestr("export.csv", b"Date,Metric,Value,Unit,Source\n")
    assert is_corbase_ios_zip(hs_buf.getvalue()) is False
    # Corrupt bytes
    assert is_corbase_ios_zip(b"not-a-zip-archive") is False


def test_corbase_zip_full_ingest_sleep_mirror_percent_and_idempotency():
    src = f"CorbaseIOS\xa0{uuid.uuid4().hex[:6]}"
    fname = f"corbase-20990210-{uuid.uuid4().hex[:6]}.zip"
    act_day = date(2099, 2, 10)
    run_uuid = str(uuid.uuid4())
    run_start = "2099-02-10T07:30:00+01:00"
    sleep_start = "2099-02-10T01:10:00+01:00"
    sleep_end = "2099-02-10T01:55:00+01:00"
    hr_start = "2099-02-10T06:42:10+01:00"

    raw_zip = _build_corbase_zip(
        manifest=_make_manifest(counts={"samples": 3, "sleep": 1, "workouts": 1, "routes": 1}),
        samples_rows=[
            [
                "HKQuantityTypeIdentifierHeartRate",
                hr_start,
                hr_start,
                "58",
                "",
                "count/min",
                src,
                "Apple Watch",
            ],
            [
                "HKQuantityTypeIdentifierOxygenSaturation",
                "2099-02-10T06:45:00+01:00",
                "2099-02-10T06:45:00+01:00",
                "0.98",
                "",
                "%",
                src,
                "Apple Watch",
            ],
            [
                "HKQuantityTypeIdentifierWalkingAsymmetryPercentage",
                "2099-02-10T06:50:00+01:00",
                "2099-02-10T06:50:00+01:00",
                "0.5",
                "",
                "%",
                src,
                "iPhone",
            ],
        ],
        sleep_rows=[[sleep_start, sleep_end, "Deep", src]],
        workouts=[
            {
                "uuid": run_uuid,
                "activity_type": "HKWorkoutActivityTypeRunning",
                "start_at": run_start,
                "end_at": "2099-02-10T08:15:00+01:00",
                "duration_min": 45.0,
                "energy_kcal": 510.5,
                "distance_km": 9.5,
                "hr_avg": 151.0,
                "hr_max": 173.0,
                "power_avg": 278.0,
                "elevation_m": 64.0,
                "cadence_avg": 176.0,
                "indoor": False,
                "weather_temp_c": 6.5,
                "weather_humidity_pct": 72.0,
                "effort_score": 7.0,
                "events": [{"type": "segment", "start_at": run_start, "end_at": "2099-02-10T07:35:00+01:00"}],
                "route_file": f"routes/workout_{run_uuid}.gpx",
                "source_name": src,
                "stats": {"avg_pace_sec_km": 284},
            }
        ],
        activity_rows=[[act_day.isoformat(), "610", "550", "48", "30", "11", "12"]],
        routes={
            f"workout_{run_uuid}.gpx": '<?xml version="1.0"?><gpx version="1.1"></gpx>',
        },
    )

    try:
        res1 = ingest_corbase_zip_bytes(raw_zip, filename=fname)
        assert res1["status"] == "success"
        assert res1["format"] == "corbase-ios"
        assert res1["schema_version"] == 1
        assert res1["rows_inserted"] == 4  # 3 samples + 1 mirrored sleep segment
        assert res1["sleep_inserted"] == 1
        assert res1["workouts_upserted"] == 1
        assert res1["activity_summaries_upserted"] == 1
        assert res1["routes_found"] == 1

        # Re-ingesting identical bytes skips via SHA-256
        res2 = ingest_corbase_zip_bytes(raw_zip, filename=fname)
        assert res2["status"] == "skipped"

        with open_ro_connection() as conn:
            # Verify % unit trust (0.98 % stays 0.98, 0.5 % stays 0.5) and tz_offset_min=+60
            spo2 = conn.execute(
                """
                SELECT value_num, unit, tz_offset_min FROM health_samples
                WHERE source_name = ? AND metric_code = 'HKQuantityTypeIdentifierOxygenSaturation'
                """,
                (src,),
            ).fetchone()
            assert spo2 == (0.98, "%", 60)

            asym = conn.execute(
                """
                SELECT value_num, unit, tz_offset_min FROM health_samples
                WHERE source_name = ? AND metric_code = 'HKQuantityTypeIdentifierWalkingAsymmetryPercentage'
                """,
                (src,),
            ).fetchone()
            assert asym == (0.5, "%", 60)

            # Verify sleep segment mirrored into BOTH sleep_segments and health_samples
            sl_seg = conn.execute(
                "SELECT stage, tz_offset_min FROM sleep_segments WHERE source_name = ?",
                (src,),
            ).fetchone()
            assert sl_seg == ("Deep", 60)

            sl_hs = conn.execute(
                """
                SELECT value_text, unit, tz_offset_min FROM health_samples
                WHERE source_name = ? AND metric_code = 'HKCategoryTypeIdentifierSleepAnalysis'
                """,
                (src,),
            ).fetchone()
            assert sl_hs == ("Deep", "stage", 60)

            # Verify workout metadata & stats_json
            wo = conn.execute(
                """
                SELECT origin, display_type, hr_avg, hr_max, power_avg, elevation_m, cadence_avg,
                       indoor, tz_offset_min, stats_json
                FROM workouts WHERE source_name = ?
                """,
                (src,),
            ).fetchone()
            assert wo is not None
            assert wo[0] == "corbase_ios"
            assert wo[1] == "Outdoor Run"
            assert wo[2] == 151.0
            assert wo[3] == 173.0
            assert wo[4] == 278.0
            assert wo[5] == 64.0
            assert wo[6] == 176.0
            assert wo[7] is False
            assert wo[8] == 60
            stats = json.loads(wo[9]) if isinstance(wo[9], str) else wo[9]
            assert stats["uuid"] == run_uuid
            assert stats["weather_temp_c"] == 6.5
            assert stats["weather_humidity_pct"] == 72.0
            assert stats["effort_score"] == 7.0
            assert len(stats["events"]) == 1
            assert stats["route_file"] == f"routes/workout_{run_uuid}.gpx"
            assert stats["stats"]["avg_pace_sec_km"] == 284

            # Verify activity_summaries
            act = conn.execute(
                """
                SELECT active_energy, active_goal, exercise_min, exercise_goal, stand_hours, stand_goal
                FROM activity_summaries WHERE day = ?
                """,
                (act_day,),
            ).fetchone()
            assert act == (610.0, 550.0, 48.0, 30.0, 11.0, 12.0)
    finally:
        _cleanup(sources=[src], days=[act_day], filenames=[fname])


def test_corbase_zip_idempotent_with_export_xml(tmp_path):
    src_xml_first = f"XmlFirst-{uuid.uuid4().hex[:6]}"
    src_cb_first = f"CbFirst-{uuid.uuid4().hex[:6]}"
    f_xml1 = f"xml_first_{uuid.uuid4().hex[:6]}.xml"
    f_cb1 = f"corbase_after_xml_{uuid.uuid4().hex[:6]}.zip"
    f_cb2 = f"corbase_before_xml_{uuid.uuid4().hex[:6]}.zip"
    f_xml2 = f"xml_after_cb_{uuid.uuid4().hex[:6]}.xml"

    xml1_path = tmp_path / f_xml1
    xml1_path.write_text(
        f"""<?xml version="1.0" encoding="UTF-8"?>
<HealthData locale="en_US">
  <Record type="HKQuantityTypeIdentifierHeartRate" sourceName="{src_xml_first}" unit="count/min" startDate="2099-02-12 08:00:00 +0100" endDate="2099-02-12 08:00:00 +0100" value="60"/>
  <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="{src_xml_first}" startDate="2099-02-12 02:00:00 +0100" endDate="2099-02-12 02:40:00 +0100" value="HKCategoryValueSleepAnalysisAsleepCore"/>
  <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="40" durationUnit="min" totalEnergyBurned="450" totalEnergyBurnedUnit="kcal" totalDistance="8.0" totalDistanceUnit="km" sourceName="{src_xml_first}" startDate="2099-02-12 10:00:00 +0100" endDate="2099-02-12 10:40:00 +0100">
    <MetadataEntry key="HKIndoorWorkout" value="0"/>
    <WorkoutStatistics type="HKQuantityTypeIdentifierHeartRate" average="148" maximum="169" unit="count/min"/>
    <WorkoutStatistics type="HKQuantityTypeIdentifierRunningPower" average="290" unit="W"/>
    <WorkoutStatistics type="HKQuantityTypeIdentifierStepCount" sum="6800" unit="count"/>
  </Workout>
</HealthData>
""",
        encoding="utf-8",
    )

    cb_after_xml = _build_corbase_zip(
        manifest=_make_manifest(),
        samples_rows=[
            [
                "HKQuantityTypeIdentifierHeartRate",
                "2099-02-12T08:00:00+01:00",
                "2099-02-12T08:00:00+01:00",
                "60",
                "",
                "count/min",
                src_xml_first,
                "",
            ]
        ],
        sleep_rows=[["2099-02-12T02:00:00+01:00", "2099-02-12T02:40:00+01:00", "Core", src_xml_first]],
        workouts=[
            {
                "uuid": "should-not-override-xml-stats",
                "activity_type": "HKWorkoutActivityTypeRunning",
                "start_at": "2099-02-12T10:00:00+01:00",
                "end_at": "2099-02-12T10:40:00+01:00",
                "duration_min": 40.0,
                "energy_kcal": 400.0,
                "distance_km": 7.5,
                "hr_avg": 140.0,
                "power_avg": 200.0,
                "indoor": True,
                "source_name": src_xml_first,
                "weather_temp_c": 12.0,
            }
        ],
    )

    cb_before_xml = _build_corbase_zip(
        manifest=_make_manifest(),
        samples_rows=[
            [
                "HKQuantityTypeIdentifierHeartRate",
                "2099-02-13T08:00:00+01:00",
                "2099-02-13T08:00:00+01:00",
                "55",
                "",
                "count/min",
                src_cb_first,
                "",
            ]
        ],
        sleep_rows=[["2099-02-13T02:00:00+01:00", "2099-02-13T02:30:00+01:00", "REM", src_cb_first]],
        workouts=[
            {
                "uuid": "cb-uuid",
                "activity_type": "HKWorkoutActivityTypeRunning",
                "start_at": "2099-02-13T10:00:00+01:00",
                "duration_min": 35.0,
                "indoor": False,
                "source_name": src_cb_first,
                "weather_temp_c": 4.0,
            }
        ],
    )
    xml2_path = tmp_path / f_xml2
    xml2_path.write_text(
        f"""<?xml version="1.0" encoding="UTF-8"?>
<HealthData locale="en_US">
  <Record type="HKQuantityTypeIdentifierHeartRate" sourceName="{src_cb_first}" unit="count/min" startDate="2099-02-13 08:00:00 +0100" endDate="2099-02-13 08:00:00 +0100" value="55"/>
  <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="{src_cb_first}" startDate="2099-02-13 02:00:00 +0100" endDate="2099-02-13 02:30:00 +0100" value="HKCategoryValueSleepAnalysisAsleepREM"/>
  <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="35" durationUnit="min" sourceName="{src_cb_first}" startDate="2099-02-13 10:00:00 +0100" endDate="2099-02-13 10:35:00 +0100">
    <MetadataEntry key="HKIndoorWorkout" value="0"/>
    <WorkoutStatistics type="HKQuantityTypeIdentifierRunningPower" average="265" unit="W"/>
  </Workout>
</HealthData>
""",
        encoding="utf-8",
    )

    try:
        # Case A: export.xml -> corbase_zip
        import_xml(xml1_path, display_filename=f_xml1)
        res_cb1 = ingest_corbase_zip_bytes(cb_after_xml, filename=f_cb1)
        assert res_cb1["status"] == "success"
        assert res_cb1["rows_inserted"] == 0
        assert res_cb1["sleep_inserted"] == 0

        with open_ro_connection() as conn:
            assert conn.execute(
                "SELECT COUNT(*) FROM health_samples WHERE source_name = ?", (src_xml_first,)
            ).fetchone()[0] == 2
            assert conn.execute(
                "SELECT COUNT(*) FROM sleep_segments WHERE source_name = ?", (src_xml_first,)
            ).fetchone()[0] == 1
            wo1 = conn.execute(
                """
                SELECT origin, display_type, power_avg, hr_avg, stats_json
                FROM workouts WHERE source_name = ?
                """,
                (src_xml_first,),
            ).fetchone()
            assert wo1[0] == "xml"
            assert wo1[1] == "Outdoor Run"
            assert wo1[2] == 290.0
            assert wo1[3] == 148.0
            stats1 = json.loads(wo1[4]) if isinstance(wo1[4], str) else wo1[4]
            assert "HKQuantityTypeIdentifierStepCount" in stats1
            assert "weather_temp_c" not in stats1

        # Case B: corbase_zip -> export.xml
        res_cb2 = ingest_corbase_zip_bytes(cb_before_xml, filename=f_cb2)
        assert res_cb2["status"] == "success"
        assert res_cb2["rows_inserted"] == 2
        res_xml2 = import_xml(xml2_path, display_filename=f_xml2)
        assert res_xml2["rows_inserted"] == 0

        with open_ro_connection() as conn:
            assert conn.execute(
                "SELECT COUNT(*) FROM health_samples WHERE source_name = ?", (src_cb_first,)
            ).fetchone()[0] == 2
            assert conn.execute(
                "SELECT COUNT(*) FROM sleep_segments WHERE source_name = ?", (src_cb_first,)
            ).fetchone()[0] == 1
    finally:
        _cleanup(
            sources=[src_xml_first, src_cb_first],
            filenames=[f_xml1, f_cb1, f_cb2, f_xml2],
        )


def test_corbase_zip_idempotent_and_enriches_healthsave_csv():
    src = f"HsBridge-{uuid.uuid4().hex[:6]}"
    f_hs1 = f"hs_before_cb_{uuid.uuid4().hex[:6]}.csv"
    f_cb = f"corbase_enrich_{uuid.uuid4().hex[:6]}.zip"
    f_hs2 = f"hs_after_cb_{uuid.uuid4().hex[:6]}.csv"

    hs_csv_1 = _csv_bytes(
        ["Date", "Metric", "Value", "Unit", "Source"],
        [
            ["2099-02-14T08:00:00+01:00", "heart_rate", "62", "count/min", src],
            ["2099-02-14T01:00:00+01:00", "sleep_deep", "0.5", "hours", src],
            ["2099-02-14T11:00:00+01:00", "workout_duration", "50", "min", f"{src} (Running)"],
            ["2099-02-14T11:00:00+01:00", "workout_calories", "580", "kcal", f"{src} (Running)"],
            ["2099-02-14T11:00:00+01:00", "workout_distance", "10500", "m", f"{src} (Running)"],
        ],
    )

    cb_zip = _build_corbase_zip(
        manifest=_make_manifest(),
        samples_rows=[
            [
                "HKQuantityTypeIdentifierHeartRate",
                "2099-02-14T08:00:00+01:00",
                "2099-02-14T08:00:30+01:00",
                "62",
                "",
                "count/min",
                src,
                "Apple Watch",
            ]
        ],
        sleep_rows=[["2099-02-14T01:00:00+01:00", "2099-02-14T01:30:12+01:00", "Deep", src]],
        workouts=[
            {
                "uuid": "enrich-uuid",
                "activity_type": "HKWorkoutActivityTypeRunning",
                "start_at": "2099-02-14T11:00:00+01:00",
                "end_at": "2099-02-14T11:50:00+01:00",
                "duration_min": 50.0,
                "energy_kcal": 580.0,
                "distance_km": 10.5,
                "hr_avg": 154.0,
                "hr_max": 176.0,
                "power_avg": 292.0,
                "elevation_m": 88.0,
                "cadence_avg": 180.0,
                "indoor": False,
                "weather_temp_c": 9.0,
                "effort_score": 6.0,
                "source_name": src,
            }
        ],
    )

    hs_csv_2 = _csv_bytes(
        ["Date", "Metric", "Value", "Unit", "Source"],
        [
            ["2099-02-14T08:00:00+01:00", "heart_rate", "62", "count/min", src],
            ["2099-02-14T01:00:00+01:00", "sleep_deep", "0.5", "hours", src],
            ["2099-02-14T11:00:00+01:00", "workout_duration", "50", "min", f"{src} (Running)"],
        ],
    )

    try:
        r_hs1 = ingest_csv_bytes(hs_csv_1, filename=f_hs1, source_kind="healthsave")
        assert r_hs1["status"] == "success"
        assert r_hs1["rows_inserted"] == 2
        assert r_hs1["workouts_upserted"] == 1

        # Corbase ZIP deduplicates overlapping HR (end_at diff) and sleep (rounded end_at)
        r_cb = ingest_corbase_zip_bytes(cb_zip, filename=f_cb)
        assert r_cb["status"] == "success"
        assert r_cb["rows_inserted"] == 0
        assert r_cb["sleep_inserted"] == 0

        with open_ro_connection() as conn:
            assert conn.execute(
                "SELECT COUNT(*) FROM health_samples WHERE source_name = ?", (src,)
            ).fetchone()[0] == 2
            assert conn.execute(
                "SELECT COUNT(*) FROM sleep_segments WHERE source_name = ?", (src,)
            ).fetchone()[0] == 1
            wo = conn.execute(
                """
                SELECT origin, display_type, hr_avg, hr_max, power_avg, elevation_m, cadence_avg,
                       indoor, stats_json
                FROM workouts WHERE source_name = ?
                """,
                (src,),
            ).fetchone()
            assert wo[0] == "corbase_ios"
            assert wo[1] == "Outdoor Run"
            assert wo[2] == 154.0
            assert wo[3] == 176.0
            assert wo[4] == 292.0
            assert wo[5] == 88.0
            assert wo[6] == 180.0
            assert wo[7] is False
            stats = json.loads(wo[8]) if isinstance(wo[8], str) else wo[8]
            assert stats["uuid"] == "enrich-uuid"
            assert stats["weather_temp_c"] == 9.0
            assert stats["effort_score"] == 6.0

        # Subsequent HealthSave CSV must NOT duplicate or downgrade corbase_ios workout
        r_hs2 = ingest_csv_bytes(hs_csv_2, filename=f_hs2, source_kind="healthsave")
        assert r_hs2["status"] == "success"
        assert r_hs2["rows_inserted"] == 0

        with open_ro_connection() as conn:
            wo_after = conn.execute(
                "SELECT origin, power_avg, hr_avg, stats_json FROM workouts WHERE source_name = ?",
                (src,),
            ).fetchone()
            assert wo_after[0] == "corbase_ios"
            assert wo_after[1] == 292.0
            assert wo_after[2] == 154.0
            assert wo_after[3] is not None
    finally:
        _cleanup(sources=[src], filenames=[f_hs1, f_cb, f_hs2])


def test_watcher_catches_corbase_prefix_in_downloads_and_inbox(tmp_path):
    cfg = get_settings()
    dl_dir = tmp_path / "downloads"
    inbox_dir = tmp_path / "inbox"
    dl_dir.mkdir()
    inbox_dir.mkdir()
    device_file = tmp_path / "device.json"

    src_dl = f"DlCorbase-{uuid.uuid4().hex[:6]}"
    src_hs = f"DlHs-{uuid.uuid4().hex[:6]}"
    src_inbox = f"InboxCorbase-{uuid.uuid4().hex[:6]}"

    cb_dl_name = f"corbase-20990215-{uuid.uuid4().hex[:6]}.zip"
    hs_dl_name = f"healthsave_{uuid.uuid4().hex[:6]}.csv"
    cb_inbox_name = f"custom_sync_{uuid.uuid4().hex[:6]}.zip"
    tmp_name = ".corbase-tmp-1234"
    unrelated_name = "random_archive.zip"

    (dl_dir / cb_dl_name).write_bytes(
        _build_corbase_zip(
            manifest=_make_manifest(),
            samples_rows=[
                [
                    "HKQuantityTypeIdentifierRestingHeartRate",
                    "2099-02-15T07:00:00+01:00",
                    "2099-02-15T07:00:00+01:00",
                    "52",
                    "",
                    "count/min",
                    src_dl,
                    "Apple Watch",
                ]
            ],
        )
    )
    (dl_dir / hs_dl_name).write_bytes(
        _csv_bytes(
            ["Date", "Metric", "Value", "Unit", "Source"],
            [["2099-02-15T07:05:00+01:00", "resting_heart_rate", "53", "count/min", src_hs]],
        )
    )
    (dl_dir / tmp_name).write_bytes(b"in-progress")
    (dl_dir / unrelated_name).write_bytes(b"not-ours")

    (inbox_dir / cb_inbox_name).write_bytes(
        _build_corbase_zip(
            manifest=_make_manifest(),
            samples_rows=[
                [
                    "HKQuantityTypeIdentifierRestingHeartRate",
                    "2099-02-15T07:10:00+01:00",
                    "2099-02-15T07:10:00+01:00",
                    "51",
                    "",
                    "count/min",
                    src_inbox,
                    "Apple Watch",
                ]
            ],
        )
    )

    trashed_names: list[str] = []

    def _fake_trash(p: Path) -> Path:
        trashed_names.append(p.name)
        p.unlink(missing_ok=True)
        return p

    try:
        with (
            patch.object(cfg, "inbox_dir", inbox_dir),
            patch.object(cfg, "downloads_dir", dl_dir),
            patch.object(cfg, "config_dir", tmp_path),
            patch("app.ingest.watcher.move_to_trash", side_effect=_fake_trash),
        ):
            w = InboxWatcher()
            results = w.scan_once(force_immediate=True)
            assert len(results) == 3
            assert all(r["status"] == "success" and r["rows_inserted"] == 1 for r in results)

            # Processed files moved to Trash; temp & unrelated files preserved
            assert set(trashed_names) == {cb_dl_name, hs_dl_name, cb_inbox_name}
            assert not (dl_dir / cb_dl_name).exists()
            assert not (dl_dir / hs_dl_name).exists()
            assert not (inbox_dir / cb_inbox_name).exists()
            assert (dl_dir / tmp_name).exists()
            assert (dl_dir / unrelated_name).exists()

            with open_ro_connection() as conn:
                kinds = dict(
                    conn.execute(
                        "SELECT filename, source_kind FROM ingest_log WHERE list_contains(?, filename)",
                        ([cb_dl_name, hs_dl_name, cb_inbox_name],),
                    ).fetchall()
                )
                assert kinds[cb_dl_name] == "downloads"
                assert kinds[hs_dl_name] == "downloads"
                assert kinds[cb_inbox_name] == "corbase_ios"
    finally:
        _cleanup(
            sources=[src_dl, src_hs, src_inbox],
            filenames=[cb_dl_name, hs_dl_name, cb_inbox_name],
        )


def test_ingest_upload_and_upload_path_autodetect_corbase_zip(tmp_path):
    src_up = f"UploadCb-{uuid.uuid4().hex[:6]}"
    src_path = f"PathCb-{uuid.uuid4().hex[:6]}"
    up_name = f"corbase-upload-{uuid.uuid4().hex[:6]}.zip"
    path_name = f"corbase-path-{uuid.uuid4().hex[:6]}.zip"

    up_bytes = _build_corbase_zip(
        manifest=_make_manifest(),
        samples_rows=[
            [
                "HKQuantityTypeIdentifierHeartRateVariabilitySDNN",
                "2099-02-16T06:30:00+01:00",
                "2099-02-16T06:30:00+01:00",
                "64.2",
                "",
                "ms",
                src_up,
                "Apple Watch",
            ]
        ],
    )
    path_bytes = _build_corbase_zip(
        manifest=_make_manifest(),
        samples_rows=[
            [
                "HKQuantityTypeIdentifierHeartRateVariabilitySDNN",
                "2099-02-16T06:35:00+01:00",
                "2099-02-16T06:35:00+01:00",
                "71.5",
                "",
                "ms",
                src_path,
                "Apple Watch",
            ]
        ],
    )
    local_zip = tmp_path / path_name
    local_zip.write_bytes(path_bytes)

    try:
        with TestClient(app) as client:
            with patch.object(
                analytics_scheduler,
                "run_now",
                new=AsyncMock(return_value={"status": "mocked"}),
            ):
                r1 = client.post(
                    "/api/ingest/upload",
                    files={"file": (up_name, up_bytes, "application/zip")},
                )
                assert r1.status_code == 200
                d1 = r1.json()["ingest"]
                assert d1["status"] == "success"
                assert d1["format"] == "corbase-ios"
                assert d1["rows_inserted"] == 1

                r2 = client.post(
                    "/api/ingest/upload-path",
                    json={"path": str(local_zip)},
                )
                assert r2.status_code == 200
                d2 = r2.json()["ingest"]
                assert d2["status"] == "success"
                assert d2["format"] == "corbase-ios"
                assert d2["rows_inserted"] == 1
                # upload-path must NOT delete the user's source archive
                assert local_zip.exists()

        # Re-ingesting the path returns skipped
        assert ingest_corbase_zip_path(local_zip)["status"] == "skipped"
    finally:
        _cleanup(sources=[src_up, src_path], filenames=[up_name, path_name])


def test_corbase_zip_streaming_batches_and_budget_limit(tmp_path):
    src = f"StreamBatch-{uuid.uuid4().hex[:6]}"
    f1 = f"corbase-batch1-{uuid.uuid4().hex[:6]}.zip"
    f2 = f"corbase-batch2-{uuid.uuid4().hex[:6]}.zip"
    f_over = f"corbase-over-{uuid.uuid4().hex[:6]}.zip"

    samples = [
        [
            "HKQuantityTypeIdentifierHeartRate",
            f"2099-02-17T08:{i // 60:02d}:{i % 60:02d}+01:00",
            f"2099-02-17T08:{i // 60:02d}:{i % 60:02d}+01:00",
            str(55 + (i % 10)),
            "",
            "count/min",
            src,
            "Apple Watch",
        ]
        for i in range(35)
    ]
    sleeps = [
        [
            f"2099-02-17T01:{i:02d}:00+01:00",
            f"2099-02-17T01:{i:02d}:30+01:00",
            "Core",
            src,
        ]
        for i in range(12)
    ]
    zip1 = _build_corbase_zip(
        manifest=_make_manifest(counts={"samples": 35, "sleep": 12}),
        samples_rows=samples,
        sleep_rows=sleeps,
    )
    # Different manifest SHA-256, identical rows -> cross-batch ANTI JOIN must insert 0
    zip2 = _build_corbase_zip(
        manifest=_make_manifest(counts={"samples": 35, "sleep": 12, "reexport": 1}),
        samples_rows=samples,
        sleep_rows=sleeps,
    )
    zip_over = _build_corbase_zip(
        manifest=_make_manifest(counts={"samples": 35, "sleep": 12, "oversize": 1}),
        samples_rows=samples,
        sleep_rows=sleeps,
    )
    zip_path1 = tmp_path / f1
    zip_path2 = tmp_path / f2
    zip_path_over = tmp_path / f_over
    zip_path1.write_bytes(zip1)
    zip_path2.write_bytes(zip2)
    zip_path_over.write_bytes(zip_over)

    try:
        with patch.object(corbase_zip_mod, "_BATCH_SIZE", 10):
            r1 = ingest_corbase_zip_path(zip_path1, filename=f1)
            assert r1["status"] == "success"
            assert r1["rows_inserted"] == 47
            assert r1["sleep_inserted"] == 12

            r2 = ingest_corbase_zip_path(zip_path2, filename=f2)
            assert r2["status"] == "success"
            assert r2["rows_inserted"] == 0
            assert r2["sleep_inserted"] == 0

        with patch.object(corbase_zip_mod, "_MAX_UNCOMPRESSED_BYTES", 200):
            with pytest.raises(ValueError, match="maximum allowed size"):
                ingest_corbase_zip_path(zip_path_over, filename=f_over)

        with open_ro_connection() as conn:
            err_status = conn.execute(
                "SELECT status FROM ingest_log WHERE filename = ?",
                (f_over,),
            ).fetchone()
            assert err_status is not None and err_status[0] == "error"
    finally:
        _cleanup(sources=[src], filenames=[f1, f2, f_over])


def test_watcher_catches_corbase_icloud_container_and_stubs(tmp_path):
    cfg = get_settings()
    inbox_dir = tmp_path / "inbox"
    dl_dir = tmp_path / "downloads"
    cb_icloud_dir = tmp_path / "corbase-sync-icloud"
    inbox_dir.mkdir()
    dl_dir.mkdir()
    cb_icloud_dir.mkdir()
    device_file = tmp_path / "device.json"

    src = f"IcloudContainer-{uuid.uuid4().hex[:6]}"
    cb_name = f"corbase-20990218-{uuid.uuid4().hex[:6]}.zip"
    stub_name = ".corbase-20990219-120000.zip.icloud"
    unrelated_name = "unrelated.zip"

    (cb_icloud_dir / cb_name).write_bytes(
        _build_corbase_zip(
            manifest=_make_manifest(),
            samples_rows=[
                [
                    "HKQuantityTypeIdentifierRestingHeartRate",
                    "2099-02-18T07:00:00+01:00",
                    "2099-02-18T07:00:00+01:00",
                    "50",
                    "",
                    "count/min",
                    src,
                    "Apple Watch",
                ]
            ],
        )
    )
    (cb_icloud_dir / stub_name).write_bytes(b"placeholder")
    (cb_icloud_dir / unrelated_name).write_bytes(b"ignore-me")

    try:
        with (
            patch.object(cfg, "inbox_dir", inbox_dir),
            patch.object(cfg, "downloads_dir", dl_dir),
            patch.object(cfg, "corbase_icloud_dir", cb_icloud_dir),
            patch.object(cfg, "config_dir", tmp_path),
            patch("app.ingest.watcher.move_to_trash", side_effect=lambda p: p.unlink(missing_ok=True)),
        ):
            w = InboxWatcher()
            # Clean-install default keeps watch_icloud=False so container is ignored until enabled
            assert w.scan_once(force_immediate=True) == []
            assert (cb_icloud_dir / cb_name).exists()

            device_file.write_text(json.dumps({"version": 1, "sync": {"watch_icloud": True}}), encoding="utf-8")
            results = w.scan_once(force_immediate=True)
            assert len(results) == 1
            assert results[0]["status"] == "success"
            assert results[0]["rows_inserted"] == 1
            assert not (cb_icloud_dir / cb_name).exists()
            assert (cb_icloud_dir / unrelated_name).exists()
            assert stub_name in w.icloud_stubs

            with open_ro_connection() as conn:
                row = conn.execute(
                    "SELECT source_kind FROM ingest_log WHERE filename = ?",
                    (cb_name,),
                ).fetchone()
                assert row == ("corbase_ios",)
    finally:
        _cleanup(sources=[src], filenames=[cb_name])


def test_ingest_large_corbase_zip_dispatches_async(tmp_path):
    import time as _time

    src_up = f"AsyncUp-{uuid.uuid4().hex[:6]}"
    src_path = f"AsyncPath-{uuid.uuid4().hex[:6]}"
    up_name = f"corbase-async-up-{uuid.uuid4().hex[:6]}.zip"
    path_name = f"corbase-async-path-{uuid.uuid4().hex[:6]}.zip"

    up_bytes = _build_corbase_zip(
        manifest=_make_manifest(),
        samples_rows=[
            [
                "HKQuantityTypeIdentifierHeartRateVariabilitySDNN",
                "2099-02-20T06:30:00+01:00",
                "2099-02-20T06:30:00+01:00",
                "68.4",
                "",
                "ms",
                src_up,
                "Apple Watch",
            ]
        ],
    )
    path_bytes = _build_corbase_zip(
        manifest=_make_manifest(),
        samples_rows=[
            [
                "HKQuantityTypeIdentifierHeartRateVariabilitySDNN",
                "2099-02-20T06:35:00+01:00",
                "2099-02-20T06:35:00+01:00",
                "73.1",
                "",
                "ms",
                src_path,
                "Apple Watch",
            ]
        ],
    )
    local_zip = tmp_path / path_name
    local_zip.write_bytes(path_bytes)

    def _wait_idle(client: TestClient) -> dict:
        for _ in range(100):
            st = client.get("/api/ingest/status").json()["xml_reimport"]
            if not st["running"]:
                return st
            _time.sleep(0.05)
        raise AssertionError("Background Corbase ZIP import did not finish in time")

    try:
        with (
            patch.object(ingest_router_mod, "_CORBASE_ASYNC_THRESHOLD_BYTES", 1),
            patch.object(
                analytics_scheduler,
                "run_now",
                new=AsyncMock(return_value={"status": "mocked"}),
            ),
            TestClient(app) as client,
        ):
            r1 = client.post(
                "/api/ingest/upload",
                files={"file": (up_name, up_bytes, "application/zip")},
            )
            assert r1.status_code == 200
            d1 = r1.json()["ingest"]
            assert d1["status"] == "started"
            assert d1["kind"] == "corbase_ios"
            assert d1["format"] == "corbase-ios"
            st1 = _wait_idle(client)
            assert st1["last_error"] is None
            assert st1["last_result"]["status"] == "success"
            assert st1["last_result"]["rows_inserted"] == 1

            r2 = client.post("/api/ingest/upload-path", json={"path": str(local_zip)})
            assert r2.status_code == 200
            d2 = r2.json()["ingest"]
            assert d2["status"] == "started"
            assert d2["kind"] == "corbase_ios"
            assert d2["format"] == "corbase-ios"
            st2 = _wait_idle(client)
            assert st2["last_error"] is None
            assert st2["last_result"]["status"] == "success"
            assert st2["last_result"]["rows_inserted"] == 1
            assert local_zip.exists()
    finally:
        _cleanup(sources=[src_up, src_path], filenames=[up_name, path_name])
