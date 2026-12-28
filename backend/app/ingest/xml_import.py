"""Streaming Apple Health export.xml importer using lxml.etree.iterparse + DuckDB."""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import TYPE_CHECKING, Any, Optional

if TYPE_CHECKING:
    import pandas as pd
    from lxml import etree

from app.catalog.seed import ensure_metrics_registered, seed_catalog
from app.config import get_settings
from app.db import open_writer_connection, refresh_sample_aggregates, run_migrations
from app.ingest.normalize import (
    _DISTANCE_TO_KM,
    _ENERGY_TO_KCAL,
    format_workout_display_type,
    is_cumulative_metric,
    make_value_key,
    normalize_unit_and_value,
    parse_elevation_m,
    parse_float,
    parse_timestamp,
    prune_ingest_log,
    reconcile_daily_revised_samples,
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


_SAMPLE_COLS = [
    "metric_code",
    "start_at",
    "end_at",
    "value_num",
    "value_text",
    "value_key",
    "unit",
    "source_name",
    "device",
    "tz_offset_min",
    "ingest_id",
]
_SLEEP_COLS = ["start_at", "end_at", "stage", "source_name", "tz_offset_min", "ingest_id"]
_WORKOUT_COLS = [
    "activity_type",
    "display_type",
    "start_at",
    "end_at",
    "duration_min",
    "energy_kcal",
    "distance_km",
    "hr_avg",
    "hr_max",
    "power_avg",
    "elevation_m",
    "cadence_avg",
    "indoor",
    "source_name",
    "tz_offset_min",
    "origin",
    "stats_json",
    "ingest_id",
]
_ACTIVITY_COLS = [
    "day",
    "active_energy",
    "active_goal",
    "exercise_min",
    "exercise_goal",
    "stand_hours",
    "stand_goal",
]


def _flush_samples(
    conn: Any,
    batch: list[tuple],
    discovered: dict[str, tuple[str, bool]],
    *,
    df: Optional[pd.DataFrame] = None,
) -> int:
    if not batch:
        return 0
    ensure_metrics_registered(conn, discovered)
    discovered.clear()

    orig_len = len(batch)
    batch = reconcile_daily_revised_samples(conn, batch)
    if not batch:
        return 0
    if len(batch) != orig_len:
        df = None

    min_ts = min(r[1] for r in batch)
    max_ts = max(r[1] for r in batch)
    if df is None:
        import pandas as pd

        df = pd.DataFrame(batch, columns=_SAMPLE_COLS)
    conn.register("_staging_samples", df)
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
                FROM _staging_samples
                ORDER BY metric_code, start_at, end_at, source_name, value_key
            ) s
            ANTI JOIN (
                SELECT metric_code, start_at, end_at, source_name, value_key
                FROM health_samples
                WHERE start_at >= ? AND start_at <= ?
                  AND metric_code IN (SELECT DISTINCT CAST(metric_code AS TEXT) FROM _staging_samples)
            ) h
              ON h.metric_code = CAST(s.metric_code AS TEXT)
             AND h.start_at = CAST(s.start_at AS TIMESTAMPTZ)
             AND h.end_at = CAST(s.end_at AS TIMESTAMPTZ)
             AND h.source_name = CAST(s.source_name AS TEXT)
             AND h.value_key = CAST(s.value_key AS TEXT)
            """,
            (min_ts, max_ts),
        )
        inserted = res.rowcount or 0
    finally:
        conn.unregister("_staging_samples")
    conn.commit()
    return inserted


def _flush_sleep(
    conn: Any,
    batch: list[tuple],
    *,
    df: Optional[pd.DataFrame] = None,
) -> int:
    if not batch:
        return 0
    if df is None:
        import pandas as pd

        df = pd.DataFrame(batch, columns=_SLEEP_COLS)
    conn.register("_staging_sleep", df)
    try:
        res = conn.execute(
            """
            INSERT INTO sleep_segments (start_at, end_at, stage, source_name, tz_offset_min, ingest_id)
            SELECT
                CAST(s.start_at AS TIMESTAMPTZ),
                CAST(s.end_at AS TIMESTAMPTZ),
                CAST(s.stage AS TEXT),
                CAST(s.source_name AS TEXT),
                CAST(s.tz_offset_min AS SMALLINT),
                CAST(s.ingest_id AS BIGINT)
            FROM (
                SELECT DISTINCT ON (start_at, end_at, stage, source_name)
                    start_at, end_at, stage, source_name, tz_offset_min, ingest_id
                FROM _staging_sleep
                ORDER BY start_at, end_at, stage, source_name
            ) s
            ON CONFLICT (start_at, end_at, stage, source_name) DO NOTHING
            """
        )
        inserted = res.rowcount or 0
    finally:
        conn.unregister("_staging_sleep")
    conn.commit()
    return inserted


def _build_workouts_df(batch: list[dict[str, Any]], ingest_id: int) -> pd.DataFrame:
    import pandas as pd

    rows = [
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
        for w in batch
    ]
    return pd.DataFrame(rows, columns=_WORKOUT_COLS)


def _flush_workouts(
    conn: Any,
    batch: list[dict[str, Any]],
    ingest_id: int,
    *,
    df: Optional[pd.DataFrame] = None,
) -> int:
    if not batch:
        return 0
    if df is None:
        df = _build_workouts_df(batch, ingest_id)
    conn.register("_staging_workouts", df)
    try:
        res = conn.execute(
            """
            INSERT INTO workouts (
                activity_type, display_type, start_at, end_at, duration_min,
                energy_kcal, distance_km, hr_avg, hr_max, power_avg, elevation_m,
                cadence_avg, indoor, source_name, tz_offset_min, origin, stats_json, ingest_id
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
            FROM (
                SELECT DISTINCT ON (activity_type, start_at, source_name)
                    activity_type, display_type, start_at, end_at, duration_min,
                    energy_kcal, distance_km, hr_avg, hr_max, power_avg, elevation_m,
                    cadence_avg, indoor, source_name, tz_offset_min, origin, stats_json, ingest_id
                FROM _staging_workouts
                ORDER BY activity_type, start_at, source_name
            ) s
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
                stats_json = COALESCE(EXCLUDED.stats_json, workouts.stats_json)
            """
        )
        upserted = res.rowcount or 0
    finally:
        conn.unregister("_staging_workouts")
    conn.commit()
    return upserted


def _flush_activity(
    conn: Any,
    batch: list[tuple],
    *,
    df: Optional[pd.DataFrame] = None,
) -> None:
    if not batch:
        return
    if df is None:
        import pandas as pd

        df = pd.DataFrame(batch, columns=_ACTIVITY_COLS)
    conn.register("_staging_activity", df)
    try:
        conn.execute(
            """
            INSERT INTO activity_summaries (
                day, active_energy, active_goal, exercise_min, exercise_goal, stand_hours, stand_goal
            )
            SELECT
                CAST(day AS DATE),
                CAST(active_energy AS DOUBLE),
                CAST(active_goal AS DOUBLE),
                CAST(exercise_min AS DOUBLE),
                CAST(exercise_goal AS DOUBLE),
                CAST(stand_hours AS DOUBLE),
                CAST(stand_goal AS DOUBLE)
            FROM (
                SELECT DISTINCT ON (day)
                    day, active_energy, active_goal, exercise_min, exercise_goal, stand_hours, stand_goal
                FROM _staging_activity
                ORDER BY day
            ) s
            ON CONFLICT (day) DO UPDATE SET
                active_energy = COALESCE(EXCLUDED.active_energy, activity_summaries.active_energy),
                active_goal = COALESCE(EXCLUDED.active_goal, activity_summaries.active_goal),
                exercise_min = COALESCE(EXCLUDED.exercise_min, activity_summaries.exercise_min),
                exercise_goal = COALESCE(EXCLUDED.exercise_goal, activity_summaries.exercise_goal),
                stand_hours = COALESCE(EXCLUDED.stand_hours, activity_summaries.stand_hours),
                stand_goal = COALESCE(EXCLUDED.stand_goal, activity_summaries.stand_goal)
            """
        )
    finally:
        conn.unregister("_staging_activity")
    conn.commit()


def _refresh_aggregates() -> None:
    """Recompute DuckDB daily and hourly sample aggregates post-backfill."""
    with open_writer_connection() as conn:
        logger.info("Refreshing sample aggregates (samples_daily, samples_hourly)...")
        refresh_sample_aggregates(conn)
        conn.commit()


def _purge_replace_window(replace_window_days: int) -> Optional[datetime]:
    """Delete existing telemetry before XML re-import when replace_window is enabled."""
    with open_writer_connection() as conn:
        if replace_window_days == 0:
            logger.info("replace_window=all: clearing existing telemetry tables before full XML re-import...")
            conn.execute("DELETE FROM workout_analytics")
            conn.execute("DELETE FROM workouts")
            conn.execute("DELETE FROM health_samples")
            conn.execute("DELETE FROM sleep_segments")
            conn.execute("DELETE FROM activity_summaries")
            conn.execute("DELETE FROM samples_daily")
            conn.execute("DELETE FROM samples_hourly")
            conn.commit()
            return None

        cutoff = datetime.now(timezone.utc) - timedelta(days=replace_window_days)
        logger.info("replace_window=%dd (cutoff=%s): purging overlapping telemetry window...", replace_window_days, cutoff.isoformat())
        conn.execute(
            "DELETE FROM workout_analytics WHERE workout_id IN (SELECT id FROM workouts WHERE start_at >= ?)",
            (cutoff,),
        )
        conn.execute("DELETE FROM workouts WHERE start_at >= ?", (cutoff,))
        conn.execute("DELETE FROM health_samples WHERE start_at >= ?", (cutoff,))
        conn.execute("DELETE FROM sleep_segments WHERE start_at >= ?", (cutoff,))
        conn.execute("DELETE FROM activity_summaries WHERE day >= ?", (cutoff.date(),))
        conn.commit()
        return cutoff


def import_xml(
    xml_path: str | Path,
    force: bool = False,
    replace_window_days: Optional[int] = None,
    display_filename: Optional[str] = None,
) -> dict[str, Any]:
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
        cutoff_dt = _purge_replace_window(replace_window_days)

    with open_writer_connection() as conn:
        seed_catalog(conn)

        existing = conn.execute(
            "SELECT id, status FROM ingest_log WHERE sha256 = ?",
            (sha,),
        ).fetchone()
        if existing and existing[1] == "success" and not effective_force:
            logger.info("File %s already imported (sha256=%s). Skipping.", log_filename, sha[:12])
            return {"status": "skipped", "sha256": sha}

        if existing and effective_force:
            conn.execute("DELETE FROM ingest_log WHERE id = ?", (existing[0],))
            conn.commit()

        ingest_id = conn.execute(
            """
            INSERT INTO ingest_log (filename, sha256, source_kind, status)
            VALUES (?, ?, 'xml', 'running')
            RETURNING id
            """,
            (log_filename, sha),
        ).fetchone()[0]
        conn.commit()

    sample_batch: list[tuple] = []
    sleep_batch: list[tuple] = []
    workout_batch: list[dict[str, Any]] = []
    activity_batch: list[tuple] = []
    discovered: dict[str, tuple[str, bool]] = {}

    rows_read = 0
    rows_inserted = 0
    workouts_upserted = 0

    def _commit_samples() -> None:
        nonlocal rows_inserted
        if not sample_batch:
            return
        import pandas as pd

        df = pd.DataFrame(sample_batch, columns=_SAMPLE_COLS)
        with open_writer_connection() as conn:
            rows_inserted += _flush_samples(conn, sample_batch, discovered, df=df)
        sample_batch.clear()
        time.sleep(0)

    def _commit_sleep() -> None:
        if not sleep_batch:
            return
        import pandas as pd

        df = pd.DataFrame(sleep_batch, columns=_SLEEP_COLS)
        with open_writer_connection() as conn:
            _flush_sleep(conn, sleep_batch, df=df)
        sleep_batch.clear()
        time.sleep(0)

    def _commit_workouts() -> None:
        nonlocal workouts_upserted
        if not workout_batch:
            return
        df = _build_workouts_df(workout_batch, ingest_id)
        with open_writer_connection() as conn:
            workouts_upserted += _flush_workouts(conn, workout_batch, ingest_id, df=df)
        workout_batch.clear()
        time.sleep(0)

    def _commit_activity() -> None:
        if not activity_batch:
            return
        import pandas as pd

        df = pd.DataFrame(activity_batch, columns=_ACTIVITY_COLS)
        with open_writer_connection() as conn:
            _flush_activity(conn, activity_batch, df=df)
        activity_batch.clear()
        time.sleep(0)

    try:
        from lxml import etree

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
                    _commit_samples()
                    if len(sleep_batch) >= 10_000:
                        _commit_sleep()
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
                        _commit_workouts()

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
                    _commit_activity()

            elem.clear()
            while elem.getprevious() is not None:
                del elem.getparent()[0]

        # Final flush
        _commit_samples()
        _commit_sleep()
        _commit_workouts()
        _commit_activity()

        dur_ms = int((time.monotonic() - t0) * 1000)
        with open_writer_connection() as conn:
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
        try:
            with open_writer_connection() as err_conn:
                err_conn.execute(
                    """
                    UPDATE ingest_log
                    SET status = 'error', error_message = ?,
                        duration_ms = ?
                    WHERE id = ?
                    """,
                    (str(exc)[:1000], int((time.monotonic() - t0) * 1000), ingest_id),
                )
                prune_ingest_log(err_conn)
                err_conn.commit()
        except Exception:
            logger.exception("Failed to record XML import error status in ingest_log")
        raise

    _refresh_aggregates()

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
    p = argparse.ArgumentParser(description="Import Apple Health export.xml into DuckDB")
    p.add_argument("xml_path", nargs="?", default=None)
    p.add_argument("--force", action="store_true", help="Re-run even if file SHA-256 already succeeded")
    p.add_argument(
        "--replace-window-days",
        type=int,
        default=None,
        help="Delete and replace existing data in the last N days (0 = all history) before importing",
    )
    args = p.parse_args()
    target_xml = args.xml_path or str(get_settings().export_xml_path)
    import_xml(target_xml, force=args.force, replace_window_days=args.replace_window_days)


if __name__ == "__main__":
    main()
