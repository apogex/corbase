"""HealthSave CSV export parser & idempotent DuckDB ingester."""

from __future__ import annotations

import csv
import hashlib
import io
import logging
import re
import time
import zipfile
from datetime import date, datetime, time as dt_time, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator, Optional
from zoneinfo import ZoneInfo

from app.catalog.seed import METRICS_CATALOG, ensure_metrics_registered
from app.config import get_settings
from app.db import open_writer_connection, refresh_sample_aggregates
from app.ingest.normalize import (
    _DISTANCE_TO_KM,
    _ENERGY_TO_KCAL,
    DAILY_REVISED_METRIC_CODES,
    SLEEP_PHASES,
    format_workout_display_type,
    is_cumulative_metric,
    make_value_key,
    normalize_unit_and_value,
    normalize_workout_type,
    parse_float,
    parse_timestamp,
    prune_ingest_log,
    reconcile_daily_revised_samples,
)

logger = logging.getLogger(__name__)

_WORKOUT_TRIPLE_METRICS: set[str] = {
    "workout_duration",
    "workout_calories",
    "workout_distance",
}
_WORKOUT_SOURCE_RE = re.compile(r"^(.*?)\s*\(([^()]+)\)\s*$")
_DURATION_TO_MIN: dict[str, float] = {
    "s": 1.0 / 60.0,
    "sec": 1.0 / 60.0,
    "secs": 1.0 / 60.0,
    "second": 1.0 / 60.0,
    "seconds": 1.0 / 60.0,
    "m": 1.0,
    "min": 1.0,
    "mins": 1.0,
    "minute": 1.0,
    "minutes": 1.0,
    "h": 60.0,
    "hr": 60.0,
    "hrs": 60.0,
    "hour": 60.0,
    "hours": 60.0,
}

# Build lookup from HealthSave snake_case key -> canonical HK code
_HS_TO_HK: dict[str, str] = {
    m.healthsave_key: m.code for m in METRICS_CATALOG if m.healthsave_key
}
_HS_TO_HK.update(
    {
        "hrv": "HKQuantityTypeIdentifierHeartRateVariabilitySDNN",
        "heart_rate_variability_sdnn": "HKQuantityTypeIdentifierHeartRateVariabilitySDNN",
        "wrist_temperature": "HKQuantityTypeIdentifierAppleSleepingWristTemperature",
        "sleeping_wrist_temperature": "HKQuantityTypeIdentifierAppleSleepingWristTemperature",
        "basal_energy_burned": "HKQuantityTypeIdentifierBasalEnergyBurned",
        "active_energy_burned": "HKQuantityTypeIdentifierActiveEnergyBurned",
        "steps": "HKQuantityTypeIdentifierStepCount",
        "spo2": "HKQuantityTypeIdentifierOxygenSaturation",
        "oxygen_saturation": "HKQuantityTypeIdentifierOxygenSaturation",
        "walking_asymmetry": "HKQuantityTypeIdentifierWalkingAsymmetryPercentage",
        "walking_double_support": "HKQuantityTypeIdentifierWalkingDoubleSupportPercentage",
        "body_mass": "HKQuantityTypeIdentifierBodyMass",
        "weight": "HKQuantityTypeIdentifierBodyMass",
        "blood_oxygen": "HKQuantityTypeIdentifierOxygenSaturation",
        "heart_rate_variability": "HKQuantityTypeIdentifierHeartRateVariabilitySDNN",
        "step_count": "HKQuantityTypeIdentifierStepCount",
        "resting_heart_rate": "HKQuantityTypeIdentifierRestingHeartRate",
        "respiratory_rate": "HKQuantityTypeIdentifierRespiratoryRate",
        "vo2_max": "HKQuantityTypeIdentifierVO2Max",
        "vo2max": "HKQuantityTypeIdentifierVO2Max",
        "walking_heart_rate_average": "HKQuantityTypeIdentifierWalkingHeartRateAverage",
        "active_energy": "HKQuantityTypeIdentifierActiveEnergyBurned",
        "basal_energy": "HKQuantityTypeIdentifierBasalEnergyBurned",
        "exercise_time": "HKQuantityTypeIdentifierAppleExerciseTime",
        "apple_exercise_time": "HKQuantityTypeIdentifierAppleExerciseTime",
        "stand_time": "HKQuantityTypeIdentifierAppleStandTime",
        "apple_stand_time": "HKQuantityTypeIdentifierAppleStandTime",
        "distance_walking_running": "HKQuantityTypeIdentifierDistanceWalkingRunning",
        "walking_running_distance": "HKQuantityTypeIdentifierDistanceWalkingRunning",
        "flights_climbed": "HKQuantityTypeIdentifierFlightsClimbed",
        "running_power": "HKQuantityTypeIdentifierRunningPower",
        "running_speed": "HKQuantityTypeIdentifierRunningSpeed",
        "running_stride_length": "HKQuantityTypeIdentifierRunningStrideLength",
        "running_vertical_oscillation": "HKQuantityTypeIdentifierRunningVerticalOscillation",
        "running_ground_contact_time": "HKQuantityTypeIdentifierRunningGroundContactTime",
        "body_fat_percentage": "HKQuantityTypeIdentifierBodyFatPercentage",
        "body_fat": "HKQuantityTypeIdentifierBodyFatPercentage",
        "lean_body_mass": "HKQuantityTypeIdentifierLeanBodyMass",
        "bmi": "HKQuantityTypeIdentifierBodyMassIndex",
        "body_mass_index": "HKQuantityTypeIdentifierBodyMassIndex",
        "sleep": "HKCategoryTypeIdentifierSleepAnalysis",
        "sleep_analysis": "HKCategoryTypeIdentifierSleepAnalysis",
        "sleep_duration": "HKCategoryTypeIdentifierSleepAnalysis",
        "sleep_deep": "HKCategoryTypeIdentifierSleepAnalysis",
        "sleep_core": "HKCategoryTypeIdentifierSleepAnalysis",
        "sleep_light": "HKCategoryTypeIdentifierSleepAnalysis",
        "sleep_rem": "HKCategoryTypeIdentifierSleepAnalysis",
        "sleep_awake": "HKCategoryTypeIdentifierSleepAnalysis",
        "sleep_in_bed": "HKCategoryTypeIdentifierSleepAnalysis",
        "sleep_asleep": "HKCategoryTypeIdentifierSleepAnalysis",
    }
)

_SLEEP_METRIC_TO_STAGE: dict[str, str] = {
    "sleep_deep": "Deep",
    "sleep_core": "Core",
    "sleep_light": "Core",
    "sleep_rem": "REM",
    "sleep_awake": "Awake",
    "sleep_in_bed": "InBed",
    "sleep_asleep": "Sleep",
}


def _resolve_tz_offset(
    raw_ts: Optional[str],
    start_at: datetime,
    parsed_offset: int,
    explicit_offset: Any,
    user_tz: str,
) -> int:
    if explicit_offset is not None and not isinstance(explicit_offset, bool):
        parsed_explicit = parse_float(explicit_offset)
        if parsed_explicit is not None:
            return int(round(parsed_explicit))
    if parsed_offset != 0:
        return parsed_offset
    if raw_ts:
        s = str(raw_ts).strip()
        if s.endswith("Z") or s.endswith("+00:00"):
            try:
                off = start_at.astimezone(ZoneInfo(user_tz)).utcoffset()
                if off is not None:
                    return int(off.total_seconds() // 60)
            except Exception:
                return 0
    return parsed_offset


def _split_workout_source(raw_source: str) -> tuple[str, str]:
    """Split 'Device Name (Activity)' into (device_name, raw_activity) preserving internal NBSP."""
    s = (raw_source or "").strip()
    m = _WORKOUT_SOURCE_RE.match(s)
    if m:
        device_name = m.group(1).strip() or "HealthSave"
        raw_activity = m.group(2).strip() or "Other"
        return device_name, raw_activity
    return (s or "HealthSave"), "Other"


def _is_daily_summary_cumulative(
    m_code: str,
    start_at: datetime,
    end_at: datetime,
    tz_offset: int,
) -> bool:
    """Detect HealthSave daily-total cumulative rows stamped at local 00:00:00."""
    if not is_cumulative_metric(m_code) or end_at != start_at:
        return False
    local_dt = start_at + timedelta(minutes=tz_offset)
    return local_dt.time() == dt_time(0, 0)


_MAX_ZIP_CSV_UNCOMPRESSED_BYTES = 200 * 1024 * 1024
_ZIP_CHUNK_BYTES = 1024 * 1024


def _iter_csv_payloads_from_zipfile(
    zf: zipfile.ZipFile,
    zip_filename: str,
) -> Iterator[tuple[str, bytes]]:
    """Stream non-hidden .csv entries from an open ZipFile with a total uncompressed byte cap."""
    total_bytes = 0
    for info in zf.infolist():
        if info.is_dir():
            continue
        name = info.filename
        if name.startswith("__MACOSX/") or name.split("/")[-1].startswith("."):
            continue
        if not name.lower().endswith(".csv"):
            continue
        chunks: list[bytes] = []
        with zf.open(info.filename) as src:
            while True:
                chunk = src.read(_ZIP_CHUNK_BYTES)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > _MAX_ZIP_CSV_UNCOMPRESSED_BYTES:
                    raise ValueError("ZIP archive CSV content exceeds maximum allowed size.")
                chunks.append(chunk)
        yield (f"{zip_filename}:{name}", b"".join(chunks))


def iter_csv_payloads_from_zip_path(
    zip_path: Path,
    zip_filename: Optional[str] = None,
) -> Iterator[tuple[str, bytes]]:
    """Stream non-hidden .csv files directly from a ZIP archive on disk."""
    label = zip_filename or zip_path.name
    with zipfile.ZipFile(zip_path, "r") as zf:
        yield from _iter_csv_payloads_from_zipfile(zf, label)


def _resolve_metric_code(metric_key: str) -> str:
    s = metric_key.strip()
    if s.startswith("HK"):
        return s
    low = s.lower().replace("-", "_").replace(" ", "_")
    if low in _HS_TO_HK:
        return _HS_TO_HK[low]
    pascal = "".join(part.capitalize() for part in low.split("_") if part)
    return f"HKQuantityTypeIdentifier{pascal}"


def ingest_csv_bytes(
    raw_bytes: bytes,
    filename: str,
    source_kind: str = "healthsave",
) -> dict[str, Any]:
    cfg = get_settings()
    t0 = time.monotonic()
    sha = hashlib.sha256(raw_bytes).hexdigest()

    text = raw_bytes.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text))
    header_map: dict[str, str] = {
        col.strip().lower(): col for col in (reader.fieldnames or []) if col and col.strip()
    }
    if "date" not in header_map or "metric" not in header_map:
        raise ValueError("Invalid HealthSave CSV: missing required Date/Metric columns.")
    csv_rows = list(reader)

    date_col = header_map["date"]
    metric_col = header_map["metric"]
    value_col = header_map.get("value")
    unit_col = header_map.get("unit")
    source_col = header_map.get("source")

    with open_writer_connection() as conn:
        existing = conn.execute(
            "SELECT id, status FROM ingest_log WHERE sha256 = ?",
            (sha,),
        ).fetchone()
        if existing and existing[1] == "success":
            return {"status": "skipped", "sha256": sha, "filename": filename}

        ingest_id = conn.execute(
            """
            INSERT INTO ingest_log (filename, sha256, source_kind, status)
            VALUES (?, ?, ?, 'running')
            ON CONFLICT (sha256) DO UPDATE SET status = 'running', ingested_at = NOW()
            RETURNING id
            """,
            (filename, sha, source_kind),
        ).fetchone()[0]
        conn.commit()

        sample_rows: list[tuple] = []
        sleep_rows: list[tuple] = []
        workout_groups: dict[tuple[datetime, str, str], dict[str, Any]] = {}
        workout_rows: list[dict[str, Any]] = []
        daily_summary_candidates: dict[tuple[str, date], list[tuple[Any, ...]]] = {}
        discovered: dict[str, tuple[str, bool]] = {}
        min_start: Optional[datetime] = None
        max_start: Optional[datetime] = None
        parsed_item_count = 0

        def _track_span(dt: datetime) -> None:
            nonlocal min_start, max_start
            if min_start is None or dt < min_start:
                min_start = dt
            if max_start is None or dt > max_start:
                max_start = dt

        try:
            for row in csv_rows:
                metric_raw = str(row.get(metric_col) or "").strip()
                if not metric_raw:
                    continue

                date_raw = str(row.get(date_col) or "").strip()
                start_at, parsed_offset = parse_timestamp(date_raw or None)
                if start_at is None:
                    continue

                tz_offset = _resolve_tz_offset(
                    date_raw or None,
                    start_at,
                    parsed_offset,
                    None,
                    cfg.user_tz,
                )

                val_raw = row.get(value_col) if value_col else None
                unit_raw = str(row.get(unit_col) or "").strip() if unit_col else ""
                source_raw = str(row.get(source_col) or "").strip() if source_col else ""

                low_metric = metric_raw.lower().replace("-", "_").replace(" ", "_")
                if low_metric == "sleep_total":
                    continue

                # Workout triples (workout_duration / workout_calories / workout_distance)
                if low_metric in _WORKOUT_TRIPLE_METRICS:
                    source_name, raw_type = _split_workout_source(source_raw)
                    activity_type = normalize_workout_type(raw_type)
                    key = (start_at, activity_type, source_name)
                    grp = workout_groups.setdefault(
                        key,
                        {
                            "activity_type": activity_type,
                            "start_at": start_at,
                            "source_name": source_name,
                            "tz_offset_min": tz_offset,
                            "duration_min": None,
                            "energy_kcal": None,
                            "distance_km": None,
                        },
                    )
                    val_num = parse_float(val_raw)
                    if val_num is not None:
                        if low_metric == "workout_duration":
                            grp["duration_min"] = val_num * _DURATION_TO_MIN.get(unit_raw.lower(), 1.0)
                        elif low_metric == "workout_calories":
                            grp["energy_kcal"] = val_num * _ENERGY_TO_KCAL.get(unit_raw, 1.0)
                        elif low_metric == "workout_distance":
                            grp["distance_km"] = val_num * _DISTANCE_TO_KM.get(unit_raw, 1.0)
                    _track_span(start_at)
                    continue

                is_sleep_item = low_metric in _SLEEP_METRIC_TO_STAGE or low_metric in (
                    "sleep_analysis",
                    "sleep",
                    "sleep_duration",
                )

                source_name = source_raw or "HealthSave"
                device = None

                if is_sleep_item:
                    dur_val = parse_float(val_raw)
                    u_low = (unit_raw or "hours").lower()
                    if dur_val is not None:
                        mins = dur_val * 60.0 if "hour" in u_low or u_low == "hr" else dur_val
                        end_at = start_at + timedelta(minutes=mins)
                    else:
                        end_at = start_at

                    _track_span(start_at)
                    parsed_item_count += 1
                    stage = _SLEEP_METRIC_TO_STAGE.get(low_metric)
                    if stage is None:
                        if dur_val is not None:
                            stage = "Sleep"
                        else:
                            raw_stage = str(val_raw or "Sleep").strip()
                            stage = SLEEP_PHASES.get(raw_stage, SLEEP_PHASES.get(raw_stage.lower(), raw_stage))
                    if stage in ("Deep", "Core", "REM", "Awake", "InBed", "Sleep"):
                        sleep_rows.append((start_at, end_at, stage, source_name, tz_offset, ingest_id))
                    m_code = "HKCategoryTypeIdentifierSleepAnalysis"
                    val_num_s, val_text, canon_unit = None, stage, "stage"
                    val_key = make_value_key(val_num_s, val_text)
                    discovered.setdefault(m_code, ("min", False))
                    sample_rows.append(
                        (
                            m_code,
                            start_at,
                            end_at,
                            val_num_s,
                            val_text,
                            val_key,
                            canon_unit,
                            source_name,
                            device,
                            tz_offset,
                            ingest_id,
                        )
                    )
                    continue

                _track_span(start_at)
                end_at = start_at
                m_code = _resolve_metric_code(metric_raw)
                val_num, val_text, canon_unit = normalize_unit_and_value(
                    m_code, val_raw, unit_raw or None, from_xml=False
                )
                val_key = make_value_key(val_num, val_text)
                discovered.setdefault(m_code, (canon_unit, is_cumulative_metric(m_code)))
                parsed_item_count += 1

                if _is_daily_summary_cumulative(m_code, start_at, end_at, tz_offset):
                    local_day = (start_at + timedelta(minutes=tz_offset)).date()
                    daily_summary_candidates.setdefault((m_code, local_day), []).append(
                        (
                            m_code,
                            local_day,
                            tz_offset,
                            val_num,
                            val_text,
                            val_key,
                            canon_unit,
                            source_name,
                            device,
                        )
                    )
                    continue

                sample_rows.append(
                    (
                        m_code,
                        start_at,
                        end_at,
                        val_num,
                        val_text,
                        val_key,
                        canon_unit,
                        source_name,
                        device,
                        tz_offset,
                        ingest_id,
                    )
                )

            for grp in workout_groups.values():
                dur = grp["duration_min"]
                end_at = (grp["start_at"] + timedelta(minutes=dur)) if dur is not None else None
                if end_at is not None:
                    _track_span(end_at)
                workout_rows.append(
                    {
                        "activity_type": grp["activity_type"],
                        "display_type": format_workout_display_type(grp["activity_type"], None),
                        "start_at": grp["start_at"],
                        "end_at": end_at,
                        "duration_min": dur,
                        "energy_kcal": grp["energy_kcal"],
                        "distance_km": grp["distance_km"],
                        "hr_avg": None,
                        "hr_max": None,
                        "power_avg": None,
                        "elevation_m": None,
                        "cadence_avg": None,
                        "indoor": None,
                        "source_name": grp["source_name"],
                        "tz_offset_min": grp["tz_offset_min"],
                        "origin": "healthsave",
                        "stats_json": None,
                        "ingest_id": ingest_id,
                    }
                )

            ensure_metrics_registered(conn, discovered)

            # Resolve HealthSave daily-summary cumulative items:
            # 1) Reduce each (metric_code, local_day) to a single authoritative source
            #    ('Total (deduplicated)' preferred, otherwise highest numeric total).
            # 2) Shift timestamp to local noon so it lands on the exact local_day bucket.
            # 3) Skip if full-day granular samples already exist; otherwise replace partial/old day totals.
            for (m_code, local_day), cands in sorted(daily_summary_candidates.items()):
                winner = max(
                    cands,
                    key=lambda c: (
                        1 if "deduplicated" in str(c[7]).lower() else 0,
                        float(c[3]) if c[3] is not None else -1.0,
                    ),
                )
                _, _, tz_offset, val_num, val_text, val_key, canon_unit, source_name, device = winner
                noon_utc = datetime(
                    local_day.year, local_day.month, local_day.day, 12, 0, tzinfo=timezone.utc
                ) - timedelta(minutes=tz_offset)
                day_start_utc = datetime(
                    local_day.year, local_day.month, local_day.day, 0, 0, tzinfo=timezone.utc
                ) - timedelta(minutes=tz_offset)
                day_end_utc = day_start_utc + timedelta(days=1)

                existing_by_src = conn.execute(
                    """
                    SELECT source_name, SUM(value_num)
                    FROM health_samples
                    WHERE metric_code = ?
                      AND start_at >= ?
                      AND start_at < ?
                    GROUP BY source_name
                    """,
                    (m_code, day_start_utc, day_end_utc),
                ).fetchall()
                raw_sums = [
                    float(s)
                    for src, s in existing_by_src
                    if src and "deduplicated" not in src.lower() and s is not None
                ]
                if raw_sums and val_num is not None and max(raw_sums) >= 0.98 * val_num:
                    continue

                conn.execute(
                    """
                    DELETE FROM health_samples
                    WHERE metric_code = ?
                      AND start_at >= ?
                      AND start_at < ?
                    """,
                    (m_code, day_start_utc, day_end_utc),
                )
                _track_span(noon_utc)
                sample_rows.append(
                    (
                        m_code,
                        noon_utc,
                        noon_utc,
                        val_num,
                        val_text,
                        val_key,
                        canon_unit,
                        source_name,
                        device,
                        tz_offset,
                        ingest_id,
                    )
                )

            # Deduplicate overlapping sleep segments ignoring end_at rounding differences
            skip_sleep_keys: set[tuple[datetime, str, str]] = set()
            if sleep_rows:
                min_sl = min(r[0] for r in sleep_rows)
                max_sl = max(r[0] for r in sleep_rows)
                existing_sleep = set(
                    conn.execute(
                        """
                        SELECT start_at, stage, source_name
                        FROM sleep_segments
                        WHERE start_at >= ? AND start_at <= ?
                        """,
                        (min_sl, max_sl),
                    ).fetchall()
                )
                seen_sleep_batch: set[tuple[datetime, str, str]] = set()
                filtered_sleep: list[tuple] = []
                for row in sleep_rows:
                    key = (row[0], row[2], row[3])
                    if key in existing_sleep or key in seen_sleep_batch:
                        skip_sleep_keys.add(key)
                        continue
                    seen_sleep_batch.add(key)
                    filtered_sleep.append(row)
                sleep_rows = filtered_sleep

            # Deduplicate overlapping sample rows ignoring end_at differences
            if sample_rows:
                min_sm = min(r[1] for r in sample_rows)
                max_sm = max(r[1] for r in sample_rows)
                codes = list({r[0] for r in sample_rows if r[0] not in DAILY_REVISED_METRIC_CODES})
                existing_samples = (
                    set(
                        conn.execute(
                            """
                            SELECT metric_code, start_at, source_name, value_key
                            FROM health_samples
                            WHERE list_contains(?, metric_code)
                              AND start_at >= ?
                              AND start_at <= ?
                            """,
                            (codes, min_sm, max_sm),
                        ).fetchall()
                    )
                    if codes
                    else set()
                )
                seen_sample_batch: set[tuple[str, datetime, str, str]] = set()
                filtered_samples: list[tuple] = []
                for row in sample_rows:
                    if row[0] == "HKCategoryTypeIdentifierSleepAnalysis" and (row[1], row[4], row[7]) in skip_sleep_keys:
                        continue
                    if row[0] in DAILY_REVISED_METRIC_CODES:
                        filtered_samples.append(row)
                        continue
                    key = (row[0], row[1], row[7], row[5])
                    if key in existing_samples or key in seen_sample_batch:
                        continue
                    seen_sample_batch.add(key)
                    filtered_samples.append(row)
                sample_rows = reconcile_daily_revised_samples(conn, filtered_samples)

            rows_inserted = 0
            if sample_rows:
                sample_cols = [
                    "metric_code", "start_at", "end_at", "value_num", "value_text",
                    "value_key", "unit", "source_name", "device", "tz_offset_min", "ingest_id",
                ]
                import pandas as pd

                df_hs = pd.DataFrame(sample_rows, columns=sample_cols)
                conn.register("_hs_batch", df_hs)
                try:
                    res = conn.execute(
                        """
                        INSERT INTO health_samples (
                            metric_code, start_at, end_at, value_num, value_text,
                            value_key, unit, source_name, device, tz_offset_min, ingest_id
                        )
                        SELECT
                            CAST(s.metric_code AS TEXT),
                            CAST(s.start_at AS TIMESTAMPTZ),
                            CAST(s.end_at AS TIMESTAMPTZ),
                            CAST(s.value_num AS DOUBLE),
                            CAST(s.value_text AS TEXT),
                            CAST(s.value_key AS TEXT),
                            CAST(s.unit AS TEXT),
                            CAST(s.source_name AS TEXT),
                            CAST(s.device AS TEXT),
                            CAST(s.tz_offset_min AS SMALLINT),
                            CAST(s.ingest_id AS BIGINT)
                        FROM (
                            SELECT DISTINCT ON (metric_code, start_at, end_at, source_name, value_key)
                                metric_code, start_at, end_at, value_num, value_text,
                                value_key, unit, source_name, device, tz_offset_min, ingest_id
                            FROM _hs_batch
                            ORDER BY metric_code, start_at, end_at, source_name, value_key
                        ) s
                        ANTI JOIN health_samples h
                          ON h.metric_code = CAST(s.metric_code AS TEXT)
                         AND h.start_at = CAST(s.start_at AS TIMESTAMPTZ)
                         AND h.end_at = CAST(s.end_at AS TIMESTAMPTZ)
                         AND h.source_name = CAST(s.source_name AS TEXT)
                         AND h.value_key = CAST(s.value_key AS TEXT)
                        """
                    )
                    rows_inserted = res.rowcount or 0
                finally:
                    conn.unregister("_hs_batch")

            if sleep_rows:
                with conn.cursor() as cur:
                    cur.executemany(
                        """
                        INSERT INTO sleep_segments (start_at, end_at, stage, source_name, tz_offset_min, ingest_id)
                        VALUES (?, ?, ?, ?, ?, ?)
                        ON CONFLICT (start_at, end_at, stage, source_name) DO NOTHING
                        """,
                        sleep_rows,
                    )

            workouts_upserted = 0
            if workout_rows:
                with conn.cursor() as cur:
                    for w in workout_rows:
                        cur.execute(
                            """
                            INSERT INTO workouts (
                                activity_type, display_type, start_at, end_at, duration_min,
                                energy_kcal, distance_km, hr_avg, hr_max, power_avg, elevation_m,
                                cadence_avg, indoor, source_name, tz_offset_min, origin, stats_json, ingest_id
                            ) VALUES (
                                $activity_type, $display_type, $start_at, $end_at, $duration_min,
                                $energy_kcal, $distance_km, $hr_avg, $hr_max, $power_avg, $elevation_m,
                                $cadence_avg, $indoor, $source_name, $tz_offset_min, $origin, $stats_json, $ingest_id
                            )
                            ON CONFLICT (activity_type, start_at, source_name) DO UPDATE SET
                                end_at = COALESCE(workouts.end_at, EXCLUDED.end_at),
                                duration_min = COALESCE(workouts.duration_min, EXCLUDED.duration_min),
                                energy_kcal = COALESCE(workouts.energy_kcal, EXCLUDED.energy_kcal),
                                distance_km = COALESCE(workouts.distance_km, EXCLUDED.distance_km),
                                hr_avg = COALESCE(workouts.hr_avg, EXCLUDED.hr_avg),
                                hr_max = COALESCE(workouts.hr_max, EXCLUDED.hr_max),
                                power_avg = COALESCE(workouts.power_avg, EXCLUDED.power_avg),
                                elevation_m = COALESCE(workouts.elevation_m, EXCLUDED.elevation_m),
                                cadence_avg = COALESCE(workouts.cadence_avg, EXCLUDED.cadence_avg)
                            """,
                            w,
                        )
                        workouts_upserted += cur.rowcount or 0

            rows_read = parsed_item_count + len(workout_rows)
            dur_ms = int((time.monotonic() - t0) * 1000)
            conn.execute(
                """
                UPDATE ingest_log
                SET rows_read = ?, rows_inserted = ?, workouts_upserted = ?,
                    status = 'success', duration_ms = ?
                WHERE id = ?
                """,
                (rows_read, rows_inserted, workouts_upserted, dur_ms, ingest_id),
            )
            prune_ingest_log(conn)
            conn.commit()
        except Exception as exc:
            conn.rollback()
            conn.execute(
                "UPDATE ingest_log SET status = 'error', error_message = ? WHERE id = ?",
                (str(exc)[:1000], ingest_id),
            )
            prune_ingest_log(conn)
            conn.commit()
            raise

    # Refresh daily & hourly aggregates for the touched window
    if min_start is not None and max_start is not None:
        with open_writer_connection() as aconn:
            refresh_sample_aggregates(aconn, min_start, max_start)
            aconn.commit()

    return {
        "status": "success",
        "filename": filename,
        "sha256": sha,
        "rows_read": rows_read,
        "rows_inserted": rows_inserted,
        "workouts_upserted": workouts_upserted,
    }
