"""Streaming Apple Health export.xml importer using lxml.etree.iterparse + PostgreSQL COPY."""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

import psycopg
from lxml import etree

from app.catalog.seed import ensure_metrics_registered, seed_catalog
from app.config import get_settings
from app.db import run_migrations
from app.ingest.normalize import (
    _DISTANCE_TO_KM,
    _ENERGY_TO_KCAL,
    SLEEP_PHASES,
    format_workout_display_type,
    is_cumulative_metric,
    make_value_key,
    normalize_unit_and_value,
    parse_elevation_m,
    parse_float,
    parse_timestamp,
    prune_ingest_log,
)

logger = logging.getLogger(__name__)

_DISTANCE_TYPES = {
    "HKQuantityTypeIdentifierDistanceWalkingRunning",
    "HKQuantityTypeIdentifierDistanceCycling",
    "HKQuantityTypeIdentifierDistanceSwimming",
    "HKQuantityTypeIdentifierDistanceDownhillSnowSports",
}

BATCH_SIZE = 100_000


def _sha256_file(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def _parse_workout_elem(elem: etree._Element) -> Optional[dict[str, Any]]:
    start_at, tz_offset = parse_timestamp(elem.get("startDate"))
    if start_at is None:
        return None
    end_at, _ = parse_timestamp(elem.get("endDate"))

    dur = parse_float(elem.get("duration"))
    dur_unit = elem.get("durationUnit") or "min"
    if dur is not None:
        if dur_unit == "s":
            dur /= 60.0
        elif dur_unit == "hr":
            dur *= 60.0

    energy = parse_float(elem.get("totalEnergyBurned"))
    if energy is not None:
        energy *= _ENERGY_TO_KCAL.get(elem.get("totalEnergyBurnedUnit") or "kcal", 1.0)

    distance_km = parse_float(elem.get("totalDistance"))
    if distance_km is not None:
        distance_km *= _DISTANCE_TO_KM.get(elem.get("totalDistanceUnit") or "km", 1.0)

    activity_type = elem.get("workoutActivityType") or "HKWorkoutActivityTypeOther"
    source_name = (elem.get("sourceName") or "").strip()

    hr_avg: Optional[float] = None
    hr_max: Optional[float] = None
    power_avg: Optional[float] = None
    elevation_m: Optional[float] = None
    cadence_avg: Optional[float] = None
    indoor: Optional[bool] = None
    stats_extra: dict[str, Any] = {}

    for child in elem:
        tag = child.tag
        if tag == "MetadataEntry":
            key = child.get("key")
            if key == "HKIndoorWorkout":
                indoor = child.get("value") == "1"
            elif key == "HKElevationAscended":
                elevation_m = parse_elevation_m(child.get("value"))
        elif tag == "WorkoutStatistics":
            st = child.get("type") or ""
            unit = child.get("unit") or ""
            if st == "HKQuantityTypeIdentifierHeartRate":
                hr_avg = parse_float(child.get("average"))
                hr_max = parse_float(child.get("maximum"))
            elif st == "HKQuantityTypeIdentifierActiveEnergyBurned":
                v = parse_float(child.get("sum"))
                if v is not None:
                    energy = v * _ENERGY_TO_KCAL.get(unit, 1.0)
            elif st in _DISTANCE_TYPES:
                v = parse_float(child.get("sum"))
                if v is not None:
                    distance_km = v * _DISTANCE_TO_KM.get(unit, 1.0)
            elif st in ("HKQuantityTypeIdentifierRunningPower", "HKQuantityTypeIdentifierCyclingPower"):
                power_avg = parse_float(child.get("average"))
            elif st == "HKQuantityTypeIdentifierCyclingCadence":
                cadence_avg = parse_float(child.get("average"))
            else:
                stats_extra[st] = {
                    k: child.get(k) for k in ("average", "minimum", "maximum", "sum", "unit") if child.get(k)
                }

    if indoor is None:
        indoor = False

    return {
        "activity_type": activity_type,
        "display_type": format_workout_display_type(activity_type, indoor),
        "start_at": start_at,
        "end_at": end_at,
        "duration_min": dur,
        "energy_kcal": energy,
        "distance_km": distance_km,
        "hr_avg": hr_avg,
        "hr_max": hr_max,
        "power_avg": power_avg,
        "elevation_m": elevation_m,
        "cadence_avg": cadence_avg,
        "indoor": indoor,
        "source_name": source_name,
        "tz_offset_min": tz_offset,
        "origin": "xml",
        "stats_json": json.dumps(stats_extra) if stats_extra else None,
    }


def _create_staging_tables(conn: psycopg.Connection) -> None:
    conn.execute(
        """
        CREATE TEMP TABLE staging_samples (
            metric_code   TEXT,
            start_at      TIMESTAMPTZ,
            end_at        TIMESTAMPTZ,
            value_num     DOUBLE PRECISION,
            value_text    TEXT,
            value_key     TEXT,
            unit          TEXT,
            source_name   TEXT,
            device        TEXT,
            tz_offset_min SMALLINT,
            ingest_id     BIGINT
        ) ON COMMIT PRESERVE ROWS;

        CREATE TEMP TABLE staging_sleep (
            start_at      TIMESTAMPTZ,
            end_at        TIMESTAMPTZ,
            stage         TEXT,
            source_name   TEXT,
            tz_offset_min SMALLINT,
            ingest_id     BIGINT
        ) ON COMMIT PRESERVE ROWS;

        CREATE TEMP TABLE staging_workouts (
            activity_type TEXT,
            display_type  TEXT,
            start_at      TIMESTAMPTZ,
            end_at        TIMESTAMPTZ,
            duration_min  DOUBLE PRECISION,
            energy_kcal   DOUBLE PRECISION,
            distance_km   DOUBLE PRECISION,
            hr_avg        DOUBLE PRECISION,
            hr_max        DOUBLE PRECISION,
            power_avg     DOUBLE PRECISION,
            elevation_m   DOUBLE PRECISION,
            cadence_avg   DOUBLE PRECISION,
            indoor        BOOLEAN,
            source_name   TEXT,
            tz_offset_min SMALLINT,
            origin        TEXT,
            stats_json    JSONB,
            ingest_id     BIGINT
        ) ON COMMIT PRESERVE ROWS;

        CREATE TEMP TABLE staging_activity (
            day           DATE,
            active_energy DOUBLE PRECISION,
            active_goal   DOUBLE PRECISION,
            exercise_min  DOUBLE PRECISION,
            exercise_goal DOUBLE PRECISION,
            stand_hours   DOUBLE PRECISION,
            stand_goal    DOUBLE PRECISION
        ) ON COMMIT PRESERVE ROWS;
        """
    )


def _flush_samples(
    conn: psycopg.Connection,
    batch: list[tuple],
    discovered: dict[str, tuple[str, bool]],
) -> int:
    if not batch:
        return 0
    ensure_metrics_registered(conn, discovered)
    discovered.clear()

    with conn.cursor() as cur:
        with cur.copy(
            "COPY staging_samples (metric_code, start_at, end_at, value_num, value_text, "
            "value_key, unit, source_name, device, tz_offset_min, ingest_id) FROM STDIN"
        ) as copy:
            for row in batch:
                copy.write_row(row)

        res = cur.execute(
            """
            INSERT INTO health_samples (
                metric_code, start_at, end_at, value_num, value_text,
                value_key, unit, source_name, device, tz_offset_min, ingest_id
            )
            SELECT DISTINCT ON (metric_code, start_at, end_at, source_name, value_key)
                metric_code, start_at, end_at, value_num, value_text,
                value_key, unit, source_name, device, tz_offset_min, ingest_id
            FROM staging_samples
            ORDER BY metric_code, start_at, end_at, source_name, value_key
            ON CONFLICT (metric_code, start_at, end_at, source_name, value_key) DO NOTHING;
            """
        )
        inserted = res.rowcount or 0
        cur.execute("TRUNCATE staging_samples;")
    conn.commit()
    return inserted


def _flush_sleep(conn: psycopg.Connection, batch: list[tuple]) -> int:
    if not batch:
        return 0
    with conn.cursor() as cur:
        with cur.copy(
            "COPY staging_sleep (start_at, end_at, stage, source_name, tz_offset_min, ingest_id) FROM STDIN"
        ) as copy:
            for row in batch:
                copy.write_row(row)

        res = cur.execute(
            """
            INSERT INTO sleep_segments (start_at, end_at, stage, source_name, tz_offset_min, ingest_id)
            SELECT DISTINCT ON (start_at, end_at, stage, source_name)
                start_at, end_at, stage, source_name, tz_offset_min, ingest_id
            FROM staging_sleep
            ORDER BY start_at, end_at, stage, source_name
            ON CONFLICT (start_at, end_at, stage, source_name) DO NOTHING;
            """
        )
        inserted = res.rowcount or 0
        cur.execute("TRUNCATE staging_sleep;")
    conn.commit()
    return inserted


def _flush_workouts(conn: psycopg.Connection, batch: list[dict[str, Any]], ingest_id: int) -> int:
    if not batch:
        return 0
    with conn.cursor() as cur:
        with cur.copy(
            "COPY staging_workouts (activity_type, display_type, start_at, end_at, duration_min, "
            "energy_kcal, distance_km, hr_avg, hr_max, power_avg, elevation_m, cadence_avg, "
            "indoor, source_name, tz_offset_min, origin, stats_json, ingest_id) FROM STDIN"
        ) as copy:
            for w in batch:
                copy.write_row(
                    (
                        w["activity_type"],
                        w["display_type"],
                        w["start_at"],
                        w["end_at"],
                        w["duration_min"],
                        w["energy_kcal"],
                        w["distance_km"],
                        w["hr_avg"],
                        w["hr_max"],
                        w["power_avg"],
                        w["elevation_m"],
                        w["cadence_avg"],
                        w["indoor"],
                        w["source_name"],
                        w["tz_offset_min"],
                        w["origin"],
                        w["stats_json"],
                        ingest_id,
                    )
                )

        res = cur.execute(
            """
            INSERT INTO workouts (
                activity_type, display_type, start_at, end_at, duration_min,
                energy_kcal, distance_km, hr_avg, hr_max, power_avg, elevation_m,
                cadence_avg, indoor, source_name, tz_offset_min, origin, stats_json, ingest_id
            )
            SELECT DISTINCT ON (activity_type, start_at, source_name)
                activity_type, display_type, start_at, end_at, duration_min,
                energy_kcal, distance_km, hr_avg, hr_max, power_avg, elevation_m,
                cadence_avg, indoor, source_name, tz_offset_min, origin, stats_json, ingest_id
            FROM staging_workouts
            ORDER BY activity_type, start_at, source_name
            ON CONFLICT (activity_type, start_at, source_name) DO UPDATE SET
                display_type = EXCLUDED.display_type,
                end_at = COALESCE(EXCLUDED.end_at, workouts.end_at),
                duration_min = COALESCE(EXCLUDED.duration_min, workouts.duration_min),
                energy_kcal = COALESCE(EXCLUDED.energy_kcal, workouts.energy_kcal),
                distance_km = COALESCE(EXCLUDED.distance_km, workouts.distance_km),
                hr_avg = COALESCE(EXCLUDED.hr_avg, workouts.hr_avg),
                hr_max = COALESCE(EXCLUDED.hr_max, workouts.hr_max),
                power_avg = COALESCE(EXCLUDED.power_avg, workouts.power_avg),
                elevation_m = COALESCE(EXCLUDED.elevation_m, workouts.elevation_m),
                cadence_avg = COALESCE(EXCLUDED.cadence_avg, workouts.cadence_avg),
                indoor = COALESCE(EXCLUDED.indoor, workouts.indoor),
                origin = CASE WHEN workouts.origin = 'xml' THEN 'xml' ELSE EXCLUDED.origin END,
                stats_json = COALESCE(EXCLUDED.stats_json, workouts.stats_json);
            """
        )
        upserted = res.rowcount or 0
        cur.execute("TRUNCATE staging_workouts;")
    conn.commit()
    return upserted


def _flush_activity(conn: psycopg.Connection, batch: list[tuple]) -> None:
    if not batch:
        return
    with conn.cursor() as cur:
        with cur.copy(
            "COPY staging_activity (day, active_energy, active_goal, exercise_min, "
            "exercise_goal, stand_hours, stand_goal) FROM STDIN"
        ) as copy:
            for row in batch:
                copy.write_row(row)

        cur.execute(
            """
            INSERT INTO activity_summaries (
                day, active_energy, active_goal, exercise_min, exercise_goal, stand_hours, stand_goal
            )
            SELECT DISTINCT ON (day)
                day, active_energy, active_goal, exercise_min, exercise_goal, stand_hours, stand_goal
            FROM staging_activity
            ORDER BY day
            ON CONFLICT (day) DO UPDATE SET
                active_energy = COALESCE(EXCLUDED.active_energy, activity_summaries.active_energy),
                active_goal = COALESCE(EXCLUDED.active_goal, activity_summaries.active_goal),
                exercise_min = COALESCE(EXCLUDED.exercise_min, activity_summaries.exercise_min),
                exercise_goal = COALESCE(EXCLUDED.exercise_goal, activity_summaries.exercise_goal),
                stand_hours = COALESCE(EXCLUDED.stand_hours, activity_summaries.stand_hours),
                stand_goal = COALESCE(EXCLUDED.stand_goal, activity_summaries.stand_goal);
            """
        )
        cur.execute("TRUNCATE staging_activity;")
    conn.commit()


def _enable_compression_and_refresh(admin_url: str) -> None:
    """Refresh TimescaleDB continuous aggregates and enable chunk compression post-backfill."""
    with psycopg.connect(admin_url, autocommit=True) as conn:
        logger.info("Refreshing continuous aggregates (samples_daily, samples_hourly)...")
        conn.execute("CALL refresh_continuous_aggregate('samples_daily', NULL, NULL);")
        conn.execute("CALL refresh_continuous_aggregate('samples_hourly', NULL, NULL);")

        already_compressed = conn.execute(
            """
            SELECT 1 FROM timescaledb_information.compression_settings
            WHERE hypertable_name = 'health_samples'
            LIMIT 1
            """
        ).fetchone()
        if not already_compressed:
            logger.info("Enabling TimescaleDB compression on health_samples (>30 days)...")
            conn.execute(
                """
                ALTER TABLE health_samples SET (
                    timescaledb.compress,
                    timescaledb.compress_segmentby = 'metric_code',
                    timescaledb.compress_orderby = 'start_at DESC'
                );
                """
            )
        conn.execute(
            "SELECT add_compression_policy('health_samples', INTERVAL '30 days', if_not_exists => TRUE);"
        )
        # Compress older chunks immediately
        conn.execute(
            """
            SELECT compress_chunk(c, if_not_compressed => TRUE)
            FROM show_chunks('health_samples', older_than => INTERVAL '30 days') AS c;
            """
        )


def _purge_replace_window(admin_url: str, replace_window_days: int) -> Optional[datetime]:
    """Delete or truncate existing telemetry before XML re-import when replace_window is enabled."""
    with psycopg.connect(admin_url) as conn:
        if replace_window_days == 0:
            logger.info("replace_window=all: truncating existing telemetry tables before full XML re-import...")
            conn.execute(
                "TRUNCATE TABLE health_samples, sleep_segments, workout_analytics, workouts, activity_summaries RESTART IDENTITY;"
            )
            conn.commit()
            return None

        cutoff = datetime.now(timezone.utc) - timedelta(days=replace_window_days)
        logger.info("replace_window=%dd (cutoff=%s): decompressing overlapping chunks & purging window...", replace_window_days, cutoff.isoformat())
        conn.execute(
            """
            SELECT decompress_chunk(
                format('%%I.%%I', chunk_schema, chunk_name)::regclass,
                if_compressed => TRUE
            )
            FROM timescaledb_information.chunks
            WHERE hypertable_name = 'health_samples'
              AND is_compressed = TRUE
              AND range_end >= %s;
            """,
            (cutoff,),
        )
        conn.execute("DELETE FROM health_samples WHERE start_at >= %s;", (cutoff,))
        conn.execute("DELETE FROM sleep_segments WHERE start_at >= %s;", (cutoff,))
        conn.execute("DELETE FROM workouts WHERE start_at >= %s;", (cutoff,))
        conn.execute("DELETE FROM activity_summaries WHERE day >= %s;", (cutoff.date(),))
        conn.commit()
        return cutoff


def import_xml(
    xml_path: str | Path,
    force: bool = False,
    replace_window_days: Optional[int] = None,
    display_filename: Optional[str] = None,
) -> dict[str, Any]:
    cfg = get_settings()
    path = Path(xml_path)
    if not path.exists():
        raise FileNotFoundError(f"XML export not found: {path}")
    log_filename = display_filename or path.name

    effective_force = force or (replace_window_days is not None)
    t0 = time.monotonic()
    logger.info("Computing SHA-256 for %s (%.2f GB)...", path, path.stat().st_size / (1024**3))
    sha = _sha256_file(path)

    run_migrations()

    cutoff_dt: Optional[datetime] = None
    if replace_window_days is not None:
        cutoff_dt = _purge_replace_window(cfg.database_admin_url, replace_window_days)

    with psycopg.connect(cfg.database_writer_url) as conn:
        seed_catalog(conn)

        existing = conn.execute(
            "SELECT id, status FROM ingest_log WHERE sha256 = %s",
            (sha,),
        ).fetchone()
        if existing and existing[1] == "success" and not effective_force:
            logger.info("File %s already imported (sha256=%s). Skipping.", log_filename, sha[:12])
            return {"status": "skipped", "sha256": sha}

        if existing and effective_force:
            conn.execute("DELETE FROM ingest_log WHERE id = %s", (existing[0],))
            conn.commit()

        ingest_id = conn.execute(
            """
            INSERT INTO ingest_log (filename, sha256, source_kind, status)
            VALUES (%s, %s, 'xml', 'running')
            RETURNING id
            """,
            (log_filename, sha),
        ).fetchone()[0]
        conn.commit()

        _create_staging_tables(conn)

        sample_batch: list[tuple] = []
        sleep_batch: list[tuple] = []
        workout_batch: list[dict[str, Any]] = []
        activity_batch: list[tuple] = []
        discovered: dict[str, tuple[str, bool]] = {}

        rows_read = 0
        rows_inserted = 0
        workouts_upserted = 0

        try:
            context = etree.iterparse(
                str(path),
                events=("end",),
                tag=("Record", "Workout", "ActivitySummary"),
                recover=True,
                resolve_entities=False,
                no_network=True,
                load_dtd=False,
                huge_tree=False,
            )
            for _, elem in context:
                parent = elem.getparent()
                if parent is not None and parent.tag != "HealthData":
                    # Nested <Record> inside <Workout>/<Correlation> also appears top-level
                    continue

                tag = elem.tag
                if tag == "Record":
                    rows_read += 1
                    m_code = elem.get("type") or ""
                    start_at, tz_offset = parse_timestamp(elem.get("startDate"))
                    if not m_code or start_at is None or (cutoff_dt is not None and start_at < cutoff_dt):
                        elem.clear()
                        continue
                    end_at, _ = parse_timestamp(elem.get("endDate"))
                    if end_at is None:
                        end_at = start_at
                    source_name = (elem.get("sourceName") or "").strip()
                    device = elem.get("device")
                    raw_val = elem.get("value")
                    raw_unit = elem.get("unit")

                    val_num, val_text, canon_unit = normalize_unit_and_value(
                        m_code, raw_val, raw_unit, from_xml=True
                    )
                    val_key = make_value_key(val_num, val_text)

                    if m_code not in discovered:
                        discovered[m_code] = (canon_unit, is_cumulative_metric(m_code))

                    sample_batch.append(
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

                    if m_code == "HKCategoryTypeIdentifierSleepAnalysis" and val_text in (
                        "Deep",
                        "Core",
                        "REM",
                        "Awake",
                        "InBed",
                        "Sleep",
                    ):
                        sleep_batch.append(
                            (start_at, end_at, val_text, source_name, tz_offset, ingest_id)
                        )

                    if len(sample_batch) >= BATCH_SIZE:
                        rows_inserted += _flush_samples(conn, sample_batch, discovered)
                        sample_batch.clear()
                        if len(sleep_batch) >= 10_000:
                            _flush_sleep(conn, sleep_batch)
                            sleep_batch.clear()
                        if rows_read % 500_000 == 0:
                            logger.info(
                                "XML progress: %s records read, %s inserted (%.1fs)",
                                f"{rows_read:,}",
                                f"{rows_inserted:,}",
                                time.monotonic() - t0,
                            )

                elif tag == "Workout":
                    w = _parse_workout_elem(elem)
                    if w is not None and (cutoff_dt is None or w["start_at"] >= cutoff_dt):
                        workout_batch.append(w)
                        if len(workout_batch) >= 2_000:
                            workouts_upserted += _flush_workouts(conn, workout_batch, ingest_id)
                            workout_batch.clear()

                elif tag == "ActivitySummary":
                    date_str = elem.get("dateComponents")
                    if date_str:
                        try:
                            d = date.fromisoformat(date_str[:10])
                            if cutoff_dt is None or d >= cutoff_dt.date():
                                activity_batch.append(
                                    (
                                        d,
                                        parse_float(elem.get("activeEnergyBurned")),
                                        parse_float(elem.get("activeEnergyBurnedGoal")),
                                        parse_float(elem.get("appleExerciseTime")),
                                        parse_float(elem.get("appleExerciseTimeGoal")),
                                        parse_float(elem.get("appleStandHours")),
                                        parse_float(elem.get("appleStandHoursGoal")),
                                    )
                                )
                        except ValueError:
                            pass
                    if len(activity_batch) >= 1_000:
                        _flush_activity(conn, activity_batch)
                        activity_batch.clear()

                elem.clear()
                while elem.getprevious() is not None:
                    del elem.getparent()[0]

            # Final flush
            if sample_batch:
                rows_inserted += _flush_samples(conn, sample_batch, discovered)
            if sleep_batch:
                _flush_sleep(conn, sleep_batch)
            if workout_batch:
                workouts_upserted += _flush_workouts(conn, workout_batch, ingest_id)
            if activity_batch:
                _flush_activity(conn, activity_batch)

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
            prune_ingest_log(conn)
            conn.commit()
        except Exception as exc:
            conn.rollback()
            conn.execute(
                """
                UPDATE ingest_log
                SET status = 'error', error_message = %s,
                    duration_ms = %s
                WHERE id = %s
                """,
                (str(exc)[:1000], int((time.monotonic() - t0) * 1000), ingest_id),
            )
            prune_ingest_log(conn)
            conn.commit()
            raise

    _enable_compression_and_refresh(cfg.database_admin_url)

    logger.info(
        "XML import complete: %s read, %s inserted, %s workouts upserted in %.1fs",
        f"{rows_read:,}",
        f"{rows_inserted:,}",
        f"{workouts_upserted:,}",
        time.monotonic() - t0,
    )
    return {
        "status": "success",
        "rows_read": rows_read,
        "rows_inserted": rows_inserted,
        "workouts_upserted": workouts_upserted,
        "replace_window_days": replace_window_days,
        "duration_ms": int((time.monotonic() - t0) * 1000),
    }


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )
    p = argparse.ArgumentParser(description="Import Apple Health export.xml into TimescaleDB")
    p.add_argument("xml_path", nargs="?", default="/data/export.xml")
    p.add_argument("--force", action="store_true", help="Re-run even if file SHA-256 already succeeded")
    p.add_argument(
        "--replace-window-days",
        type=int,
        default=None,
        help="Delete and replace existing data in the last N days (0 = all history) before importing",
    )
    args = p.parse_args()
    import_xml(args.xml_path, force=args.force, replace_window_days=args.replace_window_days)


if __name__ == "__main__":
    main()
