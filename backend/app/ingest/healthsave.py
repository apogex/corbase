"""HealthSave (and Health Auto Export) JSON payload parser & idempotent Postgres ingester."""

from __future__ import annotations

import hashlib
import io
import json
import logging
import time
import zipfile
from datetime import date, datetime, time as dt_time, timedelta, timezone
from typing import Any, Optional
from zoneinfo import ZoneInfo

import psycopg

from app.catalog.seed import METRICS_CATALOG, ensure_metrics_registered
from app.config import get_settings
from app.ingest.normalize import (
    _DISTANCE_TO_KM,
    _ENERGY_TO_KCAL,
    SLEEP_PHASES,
    format_workout_display_type,
    is_cumulative_metric,
    make_value_key,
    normalize_unit_and_value,
    normalize_workout_type,
    parse_float,
    parse_timestamp,
)

logger = logging.getLogger(__name__)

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


def _extract_qty_unit(raw: Any, fallback_unit: str = "") -> tuple[Optional[float], str]:
    if isinstance(raw, dict):
        val = parse_float(raw.get("qty") if raw.get("qty") is not None else raw.get("value"))
        unit = str(raw.get("units") or raw.get("unit") or fallback_unit or "")
        return val, unit
    return parse_float(raw), str(fallback_unit or "")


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


def extract_json_payloads_from_zip(raw_bytes: bytes, zip_filename: str) -> list[tuple[str, bytes]]:
    """Extract non-hidden .json files from a ZIP archive safely."""
    extracted: list[tuple[str, bytes]] = []
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            name = info.filename
            if name.startswith("__MACOSX/") or name.split("/")[-1].startswith("."):
                continue
            if not name.lower().endswith(".json"):
                continue
            extracted.append((f"{zip_filename}:{name}", zf.read(info.filename)))
    return extracted


def _resolve_metric_code(metric_key: str) -> str:
    s = metric_key.strip()
    if s.startswith("HK"):
        return s
    low = s.lower().replace("-", "_").replace(" ", "_")
    if low in _HS_TO_HK:
        return _HS_TO_HK[low]
    pascal = "".join(part.capitalize() for part in low.split("_") if part)
    return f"HKQuantityTypeIdentifier{pascal}"


def ingest_json_bytes(
    raw_bytes: bytes,
    filename: str,
    source_kind: str = "healthsave",
) -> dict[str, Any]:
    cfg = get_settings()
    t0 = time.monotonic()
    sha = hashlib.sha256(raw_bytes).hexdigest()

    payload = json.loads(raw_bytes.decode("utf-8"))

    with psycopg.connect(cfg.database_writer_url) as conn:
        existing = conn.execute(
            "SELECT id, status FROM ingest_log WHERE sha256 = %s",
            (sha,),
        ).fetchone()
        if existing and existing[1] == "success":
            return {"status": "skipped", "sha256": sha, "filename": filename}

        ingest_id = conn.execute(
            """
            INSERT INTO ingest_log (filename, sha256, source_kind, status)
            VALUES (%s, %s, %s, 'running')
            ON CONFLICT (sha256) DO UPDATE SET status = 'running', ingested_at = NOW()
            RETURNING id
            """,
            (filename, sha, source_kind),
        ).fetchone()[0]
        conn.commit()

        sample_rows: list[tuple] = []
        sleep_rows: list[tuple] = []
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
            items: list[dict[str, Any]] = []
            nested_workouts: list[dict[str, Any]] = []
            payload_device = str(payload.get("device") or "").strip() if isinstance(payload, dict) else ""
            deletions_received = 0

            if isinstance(payload, list):
                items = [x for x in payload if isinstance(x, dict)]
            elif isinstance(payload, dict):
                if isinstance(payload.get("deletions"), list):
                    deletions_received = len(payload["deletions"])
                if isinstance(payload.get("data"), dict):
                    data = payload["data"]
                    for m in data.get("metrics") or []:
                        m_name = m.get("name") or m.get("metric") or ""
                        m_unit = m.get("units") or m.get("unit") or ""
                        for pt in m.get("data") or []:
                            if isinstance(pt, dict):
                                items.append({**pt, "metric": m_name, "unit": pt.get("unit") or m_unit})
                    nested_workouts.extend([x for x in (data.get("workouts") or []) if isinstance(x, dict)])
                if any(k in payload for k in ("samples", "workouts", "sleep", "deletions")):
                    items.extend([x for x in (payload.get("samples") or []) if isinstance(x, dict)])
                    for s_item in payload.get("sleep") or []:
                        if isinstance(s_item, dict):
                            sc = dict(s_item)
                            sc.setdefault("metric", "sleep_analysis")
                            items.append(sc)
                    nested_workouts.extend([x for x in (payload.get("workouts") or []) if isinstance(x, dict)])

            for item in items:
                metric_raw = str(
                    item.get("metric") or item.get("metric_id") or item.get("type") or item.get("name") or ""
                ).strip()
                if not metric_raw:
                    continue

                # Workout item inside flat array
                if metric_raw.lower() == "workout" or any(
                    k in item
                    for k in ("workout_type", "workoutType", "workoutActivityType", "activity_type", "activityType")
                ):
                    nested_workouts.append(item)
                    continue

                start_raw = item.get("startDate") or item.get("start_date") or item.get("start") or item.get("date")
                end_raw = item.get("endDate") or item.get("end_date") or item.get("end")
                start_at, parsed_offset = parse_timestamp(str(start_raw) if start_raw else None)
                if start_at is None:
                    continue
                explicit_tz = (
                    item.get("tzOffsetMinutes")
                    if item.get("tzOffsetMinutes") is not None
                    else item.get("tz_offset_minutes")
                )
                tz_offset = _resolve_tz_offset(
                    str(start_raw) if start_raw else None,
                    start_at,
                    parsed_offset,
                    explicit_tz,
                    cfg.user_tz,
                )

                low_metric = metric_raw.lower().replace("-", "_").replace(" ", "_")
                if low_metric == "sleep_total":
                    continue

                is_sleep_item = low_metric in _SLEEP_METRIC_TO_STAGE or low_metric in (
                    "sleep_analysis",
                    "sleep",
                    "sleep_duration",
                )

                end_at, _ = parse_timestamp(str(end_raw) if end_raw else None)
                if end_at is None or (is_sleep_item and end_at <= start_at):
                    # If sleep item has duration in hours/min and no distinct endDate
                    if is_sleep_item and item.get("value") is not None:
                        dur_val = parse_float(item.get("value"))
                        u_low = str(item.get("unit") or "hours").lower()
                        if dur_val is not None:
                            mins = dur_val * 60.0 if "hour" in u_low or u_low == "hr" else dur_val
                            end_at = start_at + timedelta(minutes=mins)
                        else:
                            end_at = end_at or start_at
                    else:
                        end_at = end_at or start_at

                _track_span(start_at)
                source_name = str(
                    item.get("source")
                    or item.get("sourceName")
                    or item.get("source_name")
                    or payload_device
                    or "HealthSave"
                ).strip()
                device = item.get("device") or payload_device or None

                if is_sleep_item:
                    parsed_item_count += 1
                    stage = _SLEEP_METRIC_TO_STAGE.get(low_metric)
                    if stage is None:
                        raw_stage_obj = item.get("value") if item.get("value") is not None else item.get("stage")
                        if parse_float(raw_stage_obj) is not None:
                            stage = "Sleep"
                        else:
                            raw_stage = str(raw_stage_obj or "Sleep").strip()
                            stage = SLEEP_PHASES.get(raw_stage, SLEEP_PHASES.get(raw_stage.lower(), raw_stage))
                    if stage in ("Deep", "Core", "REM", "Awake", "InBed", "Sleep"):
                        sleep_rows.append((start_at, end_at, stage, source_name, tz_offset, ingest_id))
                    m_code = "HKCategoryTypeIdentifierSleepAnalysis"
                    val_num, val_text, canon_unit = None, stage, "stage"
                    val_key = make_value_key(val_num, val_text)
                    discovered.setdefault(m_code, ("min", False))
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
                    continue

                m_code = _resolve_metric_code(metric_raw)
                raw_val = item.get("value") if item.get("value") is not None else item.get("qty")
                raw_unit = item.get("unit") or item.get("units")
                val_num, val_text, canon_unit = normalize_unit_and_value(
                    m_code, raw_val, raw_unit, from_xml=False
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

            for w in nested_workouts:
                raw_type = str(
                    w.get("workout_type")
                    or w.get("workoutType")
                    or w.get("workoutActivityType")
                    or w.get("activity_type")
                    or w.get("activityType")
                    or w.get("name")
                    or "Other"
                )
                activity_type = normalize_workout_type(raw_type)
                w_start_raw = w.get("startDate") or w.get("start_date") or w.get("start") or w.get("date") or ""
                start_at, parsed_offset = parse_timestamp(str(w_start_raw))
                if start_at is None:
                    continue
                explicit_tz = (
                    w.get("tzOffsetMinutes")
                    if w.get("tzOffsetMinutes") is not None
                    else w.get("tz_offset_minutes")
                )
                tz_offset = _resolve_tz_offset(
                    str(w_start_raw),
                    start_at,
                    parsed_offset,
                    explicit_tz,
                    cfg.user_tz,
                )
                w_end_raw = w.get("endDate") or w.get("end_date") or w.get("end") or ""
                end_at, _ = parse_timestamp(str(w_end_raw))
                dur_raw = parse_float(w.get("duration") if w.get("duration") is not None else w.get("value"))
                dur_unit = str(w.get("durationUnit") or w.get("duration_unit") or "").lower()
                if end_at is not None and end_at > start_at:
                    dur = (end_at - start_at).total_seconds() / 60.0
                elif dur_raw is not None:
                    dur = dur_raw / 60.0 if dur_unit in ("s", "sec", "secs", "second", "seconds") else dur_raw
                    if end_at is None:
                        end_at = start_at + timedelta(minutes=dur)
                else:
                    dur = None

                raw_energy = (
                    w.get("totalEnergyBurned")
                    if w.get("totalEnergyBurned") is not None
                    else (
                        w.get("total_energy_burned")
                        if w.get("total_energy_burned") is not None
                        else (w.get("activeEnergyBurned") if w.get("activeEnergyBurned") is not None else w.get("energy"))
                    )
                )
                energy, e_unit = _extract_qty_unit(raw_energy, str(w.get("energyUnit") or "kcal"))
                if energy is not None:
                    energy *= _ENERGY_TO_KCAL.get(e_unit, 1.0)

                raw_dist = (
                    w.get("totalDistance")
                    if w.get("totalDistance") is not None
                    else (
                        w.get("total_distance")
                        if w.get("total_distance") is not None
                        else (w.get("distance_km") if w.get("distance_km") is not None else w.get("distance"))
                    )
                )
                dist, d_unit = _extract_qty_unit(raw_dist, str(w.get("distanceUnit") or "km"))
                if dist is not None:
                    dist *= _DISTANCE_TO_KM.get(d_unit, 1.0)

                hr_avg = parse_float(
                    w.get("hr_avg")
                    or w.get("avgHeartRate")
                    or w.get("avg_heart_rate")
                    or w.get("averageHeartRate")
                    or w.get("heartRateAvg")
                )
                hr_max = parse_float(
                    w.get("hr_max")
                    or w.get("maxHeartRate")
                    or w.get("max_heart_rate")
                    or w.get("heartRateMax")
                )
                indoor = w.get("indoor") if isinstance(w.get("indoor"), bool) else None
                source_name = str(
                    w.get("source") or w.get("sourceName") or w.get("source_name") or payload_device or "HealthSave"
                ).strip()

                workout_rows.append(
                    {
                        "activity_type": activity_type,
                        "display_type": format_workout_display_type(activity_type, indoor),
                        "start_at": start_at,
                        "end_at": end_at,
                        "duration_min": dur,
                        "energy_kcal": energy,
                        "distance_km": dist,
                        "hr_avg": hr_avg,
                        "hr_max": hr_max,
                        "power_avg": parse_float(w.get("power_avg")),
                        "elevation_m": parse_float(w.get("elevation_m")),
                        "cadence_avg": parse_float(w.get("cadence_avg")),
                        "indoor": indoor if indoor is not None else False,
                        "source_name": source_name,
                        "tz_offset_min": tz_offset,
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
                    WHERE metric_code = %s
                      AND start_at >= %s
                      AND start_at < %s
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
                    WHERE metric_code = %s
                      AND start_at >= %s
                      AND start_at < %s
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
                        WHERE start_at >= %s AND start_at <= %s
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
                codes = list({r[0] for r in sample_rows})
                existing_samples = set(
                    conn.execute(
                        """
                        SELECT metric_code, start_at, source_name, value_key
                        FROM health_samples
                        WHERE metric_code = ANY(%s)
                          AND start_at >= %s
                          AND start_at <= %s
                        """,
                        (codes, min_sm, max_sm),
                    ).fetchall()
                )
                seen_sample_batch: set[tuple[str, datetime, str, str]] = set()
                filtered_samples: list[tuple] = []
                for row in sample_rows:
                    if row[0] == "HKCategoryTypeIdentifierSleepAnalysis" and (row[1], row[4], row[7]) in skip_sleep_keys:
                        continue
                    key = (row[0], row[1], row[7], row[5])
                    if key in existing_samples or key in seen_sample_batch:
                        continue
                    seen_sample_batch.add(key)
                    filtered_samples.append(row)
                sample_rows = filtered_samples

            rows_inserted = 0
            if sample_rows:
                with conn.cursor() as cur:
                    cur.executemany(
                        """
                        INSERT INTO health_samples (
                            metric_code, start_at, end_at, value_num, value_text,
                            value_key, unit, source_name, device, tz_offset_min, ingest_id
                        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                        ON CONFLICT (metric_code, start_at, end_at, source_name, value_key) DO NOTHING
                        """,
                        sample_rows,
                    )
                    rows_inserted = cur.rowcount or 0

            if sleep_rows:
                with conn.cursor() as cur:
                    cur.executemany(
                        """
                        INSERT INTO sleep_segments (start_at, end_at, stage, source_name, tz_offset_min, ingest_id)
                        VALUES (%s, %s, %s, %s, %s, %s)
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
                                %(activity_type)s, %(display_type)s, %(start_at)s, %(end_at)s, %(duration_min)s,
                                %(energy_kcal)s, %(distance_km)s, %(hr_avg)s, %(hr_max)s, %(power_avg)s, %(elevation_m)s,
                                %(cadence_avg)s, %(indoor)s, %(source_name)s, %(tz_offset_min)s, %(origin)s, %(stats_json)s, %(ingest_id)s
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
                SET rows_read = %s, rows_inserted = %s, workouts_upserted = %s,
                    status = 'success', duration_ms = %s
                WHERE id = %s
                """,
                (rows_read, rows_inserted, workouts_upserted, dur_ms, ingest_id),
            )
            conn.commit()
        except Exception as exc:
            conn.rollback()
            conn.execute(
                "UPDATE ingest_log SET status = 'error', error_message = %s WHERE id = %s",
                (str(exc)[:1000], ingest_id),
            )
            conn.commit()
            raise

    # Refresh continuous aggregates for the touched window
    if min_start is not None and max_start is not None:
        with psycopg.connect(cfg.database_admin_url, autocommit=True) as aconn:
            w_start = min_start - timedelta(days=1)
            w_end = max_start + timedelta(days=1)
            aconn.execute("CALL refresh_continuous_aggregate('samples_daily', %s, %s);", (w_start, w_end))
            aconn.execute("CALL refresh_continuous_aggregate('samples_hourly', %s, %s);", (w_start, w_end))

    return {
        "status": "success",
        "filename": filename,
        "sha256": sha,
        "rows_read": rows_read,
        "rows_inserted": rows_inserted,
        "workouts_upserted": workouts_upserted,
        "deletions_received": deletions_received,
    }
