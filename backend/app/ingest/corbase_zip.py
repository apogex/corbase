"""Corbase Sync iOS (.zip) archive detector & idempotent DuckDB ingester."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import logging
import time
import zipfile
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Optional

from app.catalog.seed import ensure_metrics_registered
from app.db import open_writer_connection, refresh_sample_aggregates
from app.ingest.normalize import (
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

CORBASE_IOS_FORMAT = "corbase-ios"
CORBASE_IOS_SCHEMA_VERSION = 1

_MAX_MANIFEST_BYTES = 1 * 1024 * 1024
_MAX_WORKOUTS_JSON_BYTES = 256 * 1024 * 1024
_MAX_UNCOMPRESSED_BYTES = 4 * 1024 * 1024 * 1024
_CHUNK_BYTES = 1024 * 1024
_BATCH_SIZE = 100_000
_UPSERT_BATCH_SIZE = 50_000

_VALID_SLEEP_STAGES = frozenset({"Deep", "Core", "REM", "Awake", "InBed", "Sleep"})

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


def _is_ignored_member(name: str) -> bool:
    if name.startswith("__MACOSX/"):
        return True
    parts = [p for p in name.split("/") if p]
    if not parts:
        return True
    return any(p.startswith(".") for p in parts)


def _find_manifest_member(zf: zipfile.ZipFile) -> Optional[str]:
    """Locate manifest.json at the archive root or inside a single top-level directory."""
    root_match: Optional[str] = None
    subdir_match: Optional[str] = None
    for info in zf.infolist():
        if info.is_dir():
            continue
        name = info.filename
        if _is_ignored_member(name):
            continue
        parts = [p for p in name.split("/") if p]
        if len(parts) == 1 and parts[0].lower() == "manifest.json":
            root_match = name
            break
        if len(parts) == 2 and parts[1].lower() == "manifest.json" and subdir_match is None:
            subdir_match = name
    return root_match or subdir_match


class _BudgetTracker:
    def __init__(self, limit: int) -> None:
        self.limit = limit
        self.used = 0

    @property
    def remaining(self) -> int:
        return max(0, self.limit - self.used)

    def consume(self, n: int) -> None:
        self.used += n
        if self.used > self.limit:
            raise ValueError("Corbase archive uncompressed content exceeds maximum allowed size.")


class _BoundedStream:
    """Binary stream wrapper enforcing a shared uncompressed byte budget across ZIP members."""

    def __init__(self, raw_stream: Any, budget: _BudgetTracker) -> None:
        self._raw = raw_stream
        self._budget = budget

    @property
    def closed(self) -> bool:
        return bool(getattr(self._raw, "closed", False))

    def readable(self) -> bool:
        return True

    def seekable(self) -> bool:
        return False

    def writable(self) -> bool:
        return False

    def flush(self) -> None:
        return None

    def read(self, size: int = -1) -> bytes:
        data = self._raw.read(size)
        if data:
            self._budget.consume(len(data))
        return data

    def read1(self, size: int = -1) -> bytes:
        fn = getattr(self._raw, "read1", self._raw.read)
        data = fn(size)
        if data:
            self._budget.consume(len(data))
        return data

    def readline(self, size: int = -1) -> bytes:
        data = self._raw.readline(size)
        if data:
            self._budget.consume(len(data))
        return data

    def close(self) -> None:
        self._raw.close()

    def __enter__(self) -> "_BoundedStream":
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.close()


def get_corbase_zip_uncompressed_bytes(source: Path | zipfile.ZipFile) -> int:
    """Sum declared uncompressed sizes of non-ignored members without decompressing."""
    def _sum(zf: zipfile.ZipFile) -> int:
        total = 0
        for info in zf.infolist():
            if info.is_dir() or _is_ignored_member(info.filename):
                continue
            total += int(info.file_size or 0)
        return total

    if isinstance(source, zipfile.ZipFile):
        return _sum(source)
    with zipfile.ZipFile(source) as zf:
        return _sum(zf)


def _read_member_bounded(zf: zipfile.ZipFile, member_name: str, remaining_budget: int) -> bytes:
    """Read a ZIP member in chunks without exceeding remaining_budget uncompressed bytes."""
    if remaining_budget < 0:
        raise ValueError("Corbase archive uncompressed content exceeds maximum allowed size.")
    chunks: list[bytes] = []
    total = 0
    with zf.open(member_name) as src:
        while True:
            chunk = src.read(_CHUNK_BYTES)
            if not chunk:
                break
            total += len(chunk)
            if total > remaining_budget:
                raise ValueError("Corbase archive uncompressed content exceeds maximum allowed size.")
            chunks.append(chunk)
    return b"".join(chunks)


def _parse_manifest_from_zf(zf: zipfile.ZipFile) -> tuple[Optional[str], Optional[dict[str, Any]]]:
    member = _find_manifest_member(zf)
    if member is None:
        return None, None
    try:
        raw = _read_member_bounded(zf, member, _MAX_MANIFEST_BYTES)
        data = json.loads(raw.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError, ValueError):
        return member, None
    if not isinstance(data, dict):
        return member, None
    return member, data


def _is_valid_corbase_manifest(manifest: Optional[dict[str, Any]]) -> bool:
    if not isinstance(manifest, dict):
        return False
    if manifest.get("format") != CORBASE_IOS_FORMAT:
        return False
    ver = manifest.get("schema_version")
    return not isinstance(ver, bool) and ver == CORBASE_IOS_SCHEMA_VERSION


def read_corbase_manifest(source: Path | bytes | zipfile.ZipFile) -> Optional[dict[str, Any]]:
    """Return parsed manifest.json dict if present and valid JSON, else None.

    Raises zipfile.BadZipFile when source is a Path or bytes that is not a valid ZIP archive.
    """
    if isinstance(source, zipfile.ZipFile):
        _, manifest = _parse_manifest_from_zf(source)
        return manifest
    if isinstance(source, bytes):
        with zipfile.ZipFile(io.BytesIO(source)) as zf:
            _, manifest = _parse_manifest_from_zf(zf)
            return manifest
    with zipfile.ZipFile(source) as zf:
        _, manifest = _parse_manifest_from_zf(zf)
        return manifest


def is_corbase_ios_zip(source: Path | bytes | zipfile.ZipFile) -> bool:
    """Return True if source is a valid ZIP containing manifest.json for corbase-ios v1."""
    try:
        manifest = read_corbase_manifest(source)
    except (zipfile.BadZipFile, OSError, ValueError, json.JSONDecodeError):
        return False
    return _is_valid_corbase_manifest(manifest)


def _index_archive_members(zf: zipfile.ZipFile, manifest_member: str) -> tuple[dict[str, str], int]:
    """Map lowercase filenames relative to the manifest directory to actual ZIP member names."""
    prefix = ""
    if "/" in manifest_member:
        prefix = manifest_member.rsplit("/", 1)[0] + "/"

    rel_map: dict[str, str] = {}
    routes_found = 0
    for info in zf.infolist():
        if info.is_dir():
            continue
        name = info.filename
        if _is_ignored_member(name):
            continue
        if prefix and not name.startswith(prefix):
            continue
        rel = name[len(prefix):] if prefix else name
        rel_low = rel.lower()
        if rel_low.startswith("routes/") and rel_low.endswith(".gpx"):
            routes_found += 1
        elif "/" not in rel:
            rel_map[rel_low] = name
    return rel_map, routes_found


def _normalize_stage(raw_stage: object) -> str:
    s = str(raw_stage or "").strip()
    return SLEEP_PHASES.get(s, SLEEP_PHASES.get(s.lower(), s))


def _build_workout_stats_json(item: dict[str, Any]) -> Optional[str]:
    extra: dict[str, Any] = {}

    for str_key in ("uuid", "route_file"):
        raw = item.get(str_key)
        if isinstance(raw, str):
            val = raw.strip()
            if val:
                extra[str_key] = val

    for num_key in ("weather_temp_c", "weather_humidity_pct", "effort_score"):
        val = parse_float(item.get(num_key))
        if val is not None:
            extra[num_key] = val

    events = item.get("events")
    if isinstance(events, list) and len(events) > 0:
        extra["events"] = events

    stats = item.get("stats")
    if isinstance(stats, dict):
        if len(stats) > 0:
            extra["stats"] = stats
    elif stats is not None and not isinstance(stats, list):
        extra["stats"] = stats

    return json.dumps(extra) if extra else None


def _parse_bool_optional(raw: Any) -> Optional[bool]:
    if raw is None:
        return None
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, (int, float)):
        return bool(raw)
    if isinstance(raw, str):
        low = raw.strip().lower()
        if low in ("true", "1", "yes"):
            return True
        if low in ("false", "0", "no"):
            return False
    return None


def _stream_csv_headers(reader: Any) -> dict[str, int]:
    try:
        raw_header = next(reader)
    except StopIteration:
        return {}
    header_map: dict[str, int] = {}
    for idx, col in enumerate(raw_header):
        key = str(col or "").strip().lower()
        if key and key not in header_map:
            header_map[key] = idx
    return header_map


def _cell(row: list[str], idx: Optional[int]) -> str:
    if idx is None or idx >= len(row):
        return ""
    return row[idx]


def _stream_samples_csv(
    zf: zipfile.ZipFile,
    member_name: str,
    budget: _BudgetTracker,
    ingest_id: int,
    sample_batch: list[tuple],
    sleep_batch: list[tuple],
    discovered: dict[str, tuple[str, bool]],
    track_span: Any,
    batch_size: int,
    flush_fn: Any,
) -> int:
    with (
        zf.open(member_name) as raw_src,
        _BoundedStream(raw_src, budget) as bounded,
        io.TextIOWrapper(bounded, encoding="utf-8-sig", newline="") as text_stream,
    ):
        reader = csv.reader(text_stream)
        header_map = _stream_csv_headers(reader)
        if not header_map:
            return 0
        if "metric_code" not in header_map or "start_at" not in header_map:
            raise ValueError("Invalid samples.csv: missing required metric_code/start_at columns.")

        code_idx = header_map["metric_code"]
        start_idx = header_map["start_at"]
        end_idx = header_map.get("end_at")
        val_num_idx = header_map.get("value_num")
        val_text_idx = header_map.get("value_text")
        unit_idx = header_map.get("unit")
        source_idx = header_map.get("source_name")
        device_idx = header_map.get("device")

        count = 0
        for row in reader:
            m_code = _cell(row, code_idx).strip()
            if not m_code:
                continue
            start_raw = _cell(row, start_idx).strip()
            start_at, tz_offset = parse_timestamp(start_raw or None)
            if start_at is None:
                continue
            end_raw = _cell(row, end_idx).strip()
            end_at, _ = parse_timestamp(end_raw or None)
            if end_at is None:
                end_at = start_at

            raw_val_num = _cell(row, val_num_idx) if val_num_idx is not None else None
            raw_val_text = _cell(row, val_text_idx).strip()
            raw_unit = _cell(row, unit_idx).strip()
            source_name = _cell(row, source_idx).strip()
            device = (_cell(row, device_idx).strip() or None) if device_idx is not None else None

            if m_code == "HKCategoryTypeIdentifierSleepAnalysis":
                stage = _normalize_stage(raw_val_text or raw_val_num)
                if stage in _VALID_SLEEP_STAGES:
                    sleep_batch.append((start_at, end_at, stage, source_name, tz_offset, ingest_id))
                val_key = make_value_key(None, stage)
                discovered.setdefault(m_code, ("min", False))
                sample_batch.append(
                    (
                        m_code,
                        start_at,
                        end_at,
                        None,
                        stage,
                        val_key,
                        "stage",
                        source_name,
                        device,
                        tz_offset,
                        ingest_id,
                    )
                )
            else:
                parsed_num = parse_float(raw_val_num)
                if parsed_num is not None:
                    val_num, val_text, canon_unit = normalize_unit_and_value(
                        m_code,
                        parsed_num,
                        raw_unit or None,
                        from_xml=False,
                        trust_percent_unit=True,
                    )
                else:
                    val_num, val_text, canon_unit = normalize_unit_and_value(
                        m_code,
                        raw_val_text or raw_val_num,
                        raw_unit or None,
                        from_xml=False,
                        trust_percent_unit=True,
                    )
                val_key = make_value_key(val_num, val_text)
                discovered.setdefault(m_code, (canon_unit, is_cumulative_metric(m_code)))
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

            track_span(start_at)
            track_span(end_at)
            count += 1
            if len(sample_batch) >= batch_size:
                flush_fn()
        return count


def _stream_sleep_csv(
    zf: zipfile.ZipFile,
    member_name: str,
    budget: _BudgetTracker,
    ingest_id: int,
    sample_batch: list[tuple],
    sleep_batch: list[tuple],
    discovered: dict[str, tuple[str, bool]],
    track_span: Any,
    batch_size: int,
    flush_fn: Any,
) -> int:
    m_code = "HKCategoryTypeIdentifierSleepAnalysis"
    with (
        zf.open(member_name) as raw_src,
        _BoundedStream(raw_src, budget) as bounded,
        io.TextIOWrapper(bounded, encoding="utf-8-sig", newline="") as text_stream,
    ):
        reader = csv.reader(text_stream)
        header_map = _stream_csv_headers(reader)
        if not header_map:
            return 0
        if "start_at" not in header_map or "stage" not in header_map:
            raise ValueError("Invalid sleep.csv: missing required start_at/stage columns.")

        start_idx = header_map["start_at"]
        end_idx = header_map.get("end_at")
        stage_idx = header_map["stage"]
        source_idx = header_map.get("source_name")

        count = 0
        for row in reader:
            start_raw = _cell(row, start_idx).strip()
            start_at, tz_offset = parse_timestamp(start_raw or None)
            if start_at is None:
                continue
            end_raw = _cell(row, end_idx).strip()
            end_at, _ = parse_timestamp(end_raw or None)
            if end_at is None:
                end_at = start_at

            stage = _normalize_stage(_cell(row, stage_idx))
            if stage not in _VALID_SLEEP_STAGES:
                continue

            source_name = _cell(row, source_idx).strip()
            discovered.setdefault(m_code, ("min", False))

            # Mirror every valid sleep segment into BOTH sleep_segments and health_samples
            sleep_batch.append((start_at, end_at, stage, source_name, tz_offset, ingest_id))
            sample_batch.append(
                (
                    m_code,
                    start_at,
                    end_at,
                    None,
                    stage,
                    make_value_key(None, stage),
                    "stage",
                    source_name,
                    None,
                    tz_offset,
                    ingest_id,
                )
            )
            track_span(start_at)
            track_span(end_at)
            count += 1
            if len(sleep_batch) >= batch_size:
                flush_fn()
        return count


def _parse_workouts_json(
    raw: bytes,
    ingest_id: int,
    workout_rows: list[tuple],
    track_span: Any,
) -> int:
    text = raw.decode("utf-8-sig")
    if not text.strip():
        return 0
    data = json.loads(text)
    if not isinstance(data, list):
        raise ValueError("Invalid workouts.json: expected a JSON array.")

    count = 0
    for item in data:
        if not isinstance(item, dict):
            continue
        start_at, tz_offset = parse_timestamp(item.get("start_at"))
        if start_at is None:
            continue
        end_at, _ = parse_timestamp(item.get("end_at"))
        duration_min = parse_float(item.get("duration_min"))
        if duration_min is None and end_at is not None:
            delta_min = (end_at - start_at).total_seconds() / 60.0
            if delta_min >= 0:
                duration_min = delta_min
        if end_at is None and duration_min is not None and duration_min >= 0:
            end_at = start_at + timedelta(minutes=duration_min)

        raw_type = str(item.get("activity_type") or "Other").strip() or "Other"
        activity_type = normalize_workout_type(raw_type)
        indoor = _parse_bool_optional(item.get("indoor"))
        display_type = format_workout_display_type(activity_type, indoor)
        source_name = str(item.get("source_name") or "").strip()

        workout_rows.append(
            (
                activity_type,
                display_type,
                start_at,
                end_at,
                duration_min,
                parse_float(item.get("energy_kcal")),
                parse_float(item.get("distance_km")),
                parse_float(item.get("hr_avg")),
                parse_float(item.get("hr_max")),
                parse_float(item.get("power_avg")),
                parse_float(item.get("elevation_m")),
                parse_float(item.get("cadence_avg")),
                indoor,
                source_name,
                tz_offset,
                "corbase_ios",
                _build_workout_stats_json(item),
                ingest_id,
            )
        )
        track_span(start_at)
        if end_at is not None:
            track_span(end_at)
        count += 1
    return count


def _stream_activity_summaries_csv(
    zf: zipfile.ZipFile,
    member_name: str,
    budget: _BudgetTracker,
    flush_fn: Any,
) -> int:
    with (
        zf.open(member_name) as raw_src,
        _BoundedStream(raw_src, budget) as bounded,
        io.TextIOWrapper(bounded, encoding="utf-8-sig", newline="") as text_stream,
    ):
        reader = csv.reader(text_stream)
        header_map = _stream_csv_headers(reader)
        if not header_map or "day" not in header_map:
            return 0

        day_idx = header_map["day"]
        ae_idx = header_map.get("active_energy")
        ag_idx = header_map.get("active_goal")
        ex_idx = header_map.get("exercise_min")
        exg_idx = header_map.get("exercise_goal")
        st_idx = header_map.get("stand_hours")
        stg_idx = header_map.get("stand_goal")

        batch: list[tuple] = []
        count = 0
        for row in reader:
            raw_day = _cell(row, day_idx).strip()
            if not raw_day:
                continue
            try:
                d = date.fromisoformat(raw_day[:10])
            except ValueError:
                continue
            batch.append(
                (
                    d,
                    parse_float(_cell(row, ae_idx)) if ae_idx is not None else None,
                    parse_float(_cell(row, ag_idx)) if ag_idx is not None else None,
                    parse_float(_cell(row, ex_idx)) if ex_idx is not None else None,
                    parse_float(_cell(row, exg_idx)) if exg_idx is not None else None,
                    parse_float(_cell(row, st_idx)) if st_idx is not None else None,
                    parse_float(_cell(row, stg_idx)) if stg_idx is not None else None,
                )
            )
            count += 1
            if len(batch) >= _UPSERT_BATCH_SIZE:
                flush_fn(batch)
                batch.clear()
        if batch:
            flush_fn(batch)
            batch.clear()
        return count


def _insert_sleep_segments(conn: Any, sleep_rows: list[tuple]) -> tuple[int, set[tuple[datetime, str, str]]]:
    """Deduplicate against existing sleep_segments ignoring end_at rounding differences."""
    skip_sleep_keys: set[tuple[datetime, str, str]] = set()
    if not sleep_rows:
        return 0, skip_sleep_keys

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
    seen_batch: set[tuple[datetime, str, str]] = set()
    filtered_sleep: list[tuple] = []
    for row in sleep_rows:
        key = (row[0], row[2], row[3])
        if key in existing_sleep:
            skip_sleep_keys.add(key)
            continue
        if key in seen_batch:
            continue
        seen_batch.add(key)
        filtered_sleep.append(row)

    if not filtered_sleep:
        return 0, skip_sleep_keys

    import pandas as pd

    df = pd.DataFrame(filtered_sleep, columns=_SLEEP_COLS)
    conn.register("_cb_sleep_batch", df)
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
                FROM _cb_sleep_batch
                ORDER BY start_at, end_at, stage, source_name
            ) s
            ON CONFLICT (start_at, end_at, stage, source_name) DO NOTHING
            """
        )
        return res.rowcount or 0, skip_sleep_keys
    finally:
        conn.unregister("_cb_sleep_batch")


def _insert_health_samples(
    conn: Any,
    sample_rows: list[tuple],
    skip_sleep_keys: set[tuple[datetime, str, str]],
) -> int:
    if not sample_rows:
        return 0

    if skip_sleep_keys:
        sample_rows = [
            row
            for row in sample_rows
            if not (
                row[0] == "HKCategoryTypeIdentifierSleepAnalysis"
                and (row[1], row[4], row[7]) in skip_sleep_keys
            )
        ]
    if not sample_rows:
        return 0

    sample_rows = reconcile_daily_revised_samples(conn, sample_rows)
    if not sample_rows:
        return 0

    inserted = 0
    batch_size = _BATCH_SIZE
    import pandas as pd

    for idx in range(0, len(sample_rows), batch_size):
        chunk = sample_rows[idx : idx + batch_size]
        min_ts = min(r[1] for r in chunk)
        max_ts = max(r[1] for r in chunk)
        df = pd.DataFrame(chunk, columns=_SAMPLE_COLS)
        conn.register("_cb_hs_batch", df)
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
                    FROM _cb_hs_batch
                    ORDER BY metric_code, start_at, end_at, source_name, value_key
                ) s
                ANTI JOIN (
                    SELECT metric_code, start_at, end_at, source_name, value_key
                    FROM health_samples
                    WHERE start_at >= ? AND start_at <= ?
                      AND metric_code IN (SELECT DISTINCT CAST(metric_code AS TEXT) FROM _cb_hs_batch)
                ) h
                  ON h.metric_code = CAST(s.metric_code AS TEXT)
                 AND h.start_at = CAST(s.start_at AS TIMESTAMPTZ)
                 AND h.source_name = CAST(s.source_name AS TEXT)
                 AND h.value_key = CAST(s.value_key AS TEXT)
                 AND (
                     h.end_at = CAST(s.end_at AS TIMESTAMPTZ)
                     OR h.end_at = h.start_at
                     OR CAST(s.end_at AS TIMESTAMPTZ) = CAST(s.start_at AS TIMESTAMPTZ)
                     OR CAST(s.metric_code AS TEXT) = 'HKCategoryTypeIdentifierSleepAnalysis'
                 )
                """,
                (min_ts, max_ts),
            )
            inserted += res.rowcount or 0
        finally:
            conn.unregister("_cb_hs_batch")
    return inserted


def _upsert_workouts(conn: Any, workout_rows: list[tuple]) -> int:
    if not workout_rows:
        return 0
    import pandas as pd

    df = pd.DataFrame(workout_rows, columns=_WORKOUT_COLS)
    conn.register("_cb_workouts_batch", df)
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
                FROM _cb_workouts_batch
                ORDER BY activity_type, start_at, source_name
            ) s
            ON CONFLICT (activity_type, start_at, source_name) DO UPDATE SET
                display_type = CASE
                    WHEN workouts.origin = 'xml' THEN workouts.display_type
                    WHEN EXCLUDED.indoor IS NOT NULL THEN EXCLUDED.display_type
                    ELSE COALESCE(workouts.display_type, EXCLUDED.display_type)
                END,
                end_at = CASE
                    WHEN workouts.origin = 'xml' THEN COALESCE(workouts.end_at, EXCLUDED.end_at)
                    ELSE COALESCE(EXCLUDED.end_at, workouts.end_at)
                END,
                duration_min = CASE
                    WHEN workouts.origin = 'xml' THEN COALESCE(workouts.duration_min, EXCLUDED.duration_min)
                    ELSE COALESCE(EXCLUDED.duration_min, workouts.duration_min)
                END,
                energy_kcal = CASE
                    WHEN workouts.origin = 'xml' THEN COALESCE(workouts.energy_kcal, EXCLUDED.energy_kcal)
                    ELSE COALESCE(EXCLUDED.energy_kcal, workouts.energy_kcal)
                END,
                distance_km = CASE
                    WHEN workouts.origin = 'xml' THEN COALESCE(workouts.distance_km, EXCLUDED.distance_km)
                    ELSE COALESCE(EXCLUDED.distance_km, workouts.distance_km)
                END,
                hr_avg = CASE
                    WHEN workouts.origin = 'xml' THEN COALESCE(workouts.hr_avg, EXCLUDED.hr_avg)
                    ELSE COALESCE(EXCLUDED.hr_avg, workouts.hr_avg)
                END,
                hr_max = CASE
                    WHEN workouts.origin = 'xml' THEN COALESCE(workouts.hr_max, EXCLUDED.hr_max)
                    ELSE COALESCE(EXCLUDED.hr_max, workouts.hr_max)
                END,
                power_avg = CASE
                    WHEN workouts.origin = 'xml' THEN COALESCE(workouts.power_avg, EXCLUDED.power_avg)
                    ELSE COALESCE(EXCLUDED.power_avg, workouts.power_avg)
                END,
                elevation_m = CASE
                    WHEN workouts.origin = 'xml' THEN COALESCE(workouts.elevation_m, EXCLUDED.elevation_m)
                    ELSE COALESCE(EXCLUDED.elevation_m, workouts.elevation_m)
                END,
                cadence_avg = CASE
                    WHEN workouts.origin = 'xml' THEN COALESCE(workouts.cadence_avg, EXCLUDED.cadence_avg)
                    ELSE COALESCE(EXCLUDED.cadence_avg, workouts.cadence_avg)
                END,
                indoor = CASE
                    WHEN workouts.origin = 'xml' THEN COALESCE(workouts.indoor, EXCLUDED.indoor)
                    ELSE COALESCE(EXCLUDED.indoor, workouts.indoor)
                END,
                tz_offset_min = CASE
                    WHEN workouts.origin = 'xml' THEN workouts.tz_offset_min
                    ELSE EXCLUDED.tz_offset_min
                END,
                origin = CASE
                    WHEN workouts.origin = 'xml' THEN 'xml'
                    ELSE EXCLUDED.origin
                END,
                stats_json = CASE
                    WHEN workouts.origin = 'xml' THEN COALESCE(workouts.stats_json, EXCLUDED.stats_json)
                    ELSE COALESCE(EXCLUDED.stats_json, workouts.stats_json)
                END
            """
        )
        return res.rowcount or 0
    finally:
        conn.unregister("_cb_workouts_batch")


def _upsert_activity_summaries(conn: Any, activity_rows: list[tuple]) -> int:
    if not activity_rows:
        return 0
    import pandas as pd

    df = pd.DataFrame(activity_rows, columns=_ACTIVITY_COLS)
    conn.register("_cb_activity_batch", df)
    try:
        res = conn.execute(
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
                FROM _cb_activity_batch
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
        return res.rowcount or 0
    finally:
        conn.unregister("_cb_activity_batch")


def _ingest_zipfile(
    zf: zipfile.ZipFile,
    *,
    sha: str,
    filename: str,
    source_kind: str,
) -> dict[str, Any]:
    t0 = time.monotonic()
    manifest_member, manifest = _parse_manifest_from_zf(zf)
    if manifest_member is None or not _is_valid_corbase_manifest(manifest):
        raise ValueError(
            "Invalid Corbase iOS archive: manifest.json must have "
            f'format="{CORBASE_IOS_FORMAT}" and schema_version={CORBASE_IOS_SCHEMA_VERSION}.'
        )
    rel_map, routes_found = _index_archive_members(zf, manifest_member)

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

    sample_batch: list[tuple] = []
    sleep_batch: list[tuple] = []
    discovered: dict[str, tuple[str, bool]] = {}
    min_start: Optional[datetime] = None
    max_start: Optional[datetime] = None
    budget = _BudgetTracker(_MAX_UNCOMPRESSED_BYTES)
    batch_size = _BATCH_SIZE
    rows_inserted = 0
    sleep_inserted = 0
    workouts_upserted = 0
    activity_upserted = 0

    def _track_span(dt: datetime) -> None:
        nonlocal min_start, max_start
        if min_start is None or dt < min_start:
            min_start = dt
        if max_start is None or dt > max_start:
            max_start = dt

    def _flush_sleep_and_samples() -> None:
        nonlocal rows_inserted, sleep_inserted
        if not sample_batch and not sleep_batch:
            return
        with open_writer_connection() as conn:
            if discovered:
                ensure_metrics_registered(conn, discovered)
                discovered.clear()
            if sleep_batch:
                sl_ins, skip_keys = _insert_sleep_segments(conn, sleep_batch)
                sleep_inserted += sl_ins
                sleep_batch.clear()
            else:
                skip_keys = set()
            if sample_batch:
                rows_inserted += _insert_health_samples(conn, sample_batch, skip_keys)
                sample_batch.clear()
            conn.commit()
        time.sleep(0)

    def _flush_activity(batch: list[tuple]) -> None:
        nonlocal activity_upserted
        if not batch:
            return
        with open_writer_connection() as conn:
            activity_upserted += _upsert_activity_summaries(conn, batch)
            conn.commit()
        time.sleep(0)

    try:
        samples_read = 0
        sleep_read = 0
        workouts_read = 0
        activity_read = 0

        sleep_member = rel_map.get("sleep.csv")
        if sleep_member is not None:
            sleep_read = _stream_sleep_csv(
                zf,
                sleep_member,
                budget,
                ingest_id,
                sample_batch,
                sleep_batch,
                discovered,
                _track_span,
                batch_size,
                _flush_sleep_and_samples,
            )
            _flush_sleep_and_samples()

        samples_member = rel_map.get("samples.csv")
        if samples_member is not None:
            samples_read = _stream_samples_csv(
                zf,
                samples_member,
                budget,
                ingest_id,
                sample_batch,
                sleep_batch,
                discovered,
                _track_span,
                batch_size,
                _flush_sleep_and_samples,
            )
            _flush_sleep_and_samples()

        workouts_member = rel_map.get("workouts.json")
        if workouts_member is not None:
            workout_rows: list[tuple] = []
            workouts_raw = _read_member_bounded(
                zf, workouts_member, min(budget.remaining, _MAX_WORKOUTS_JSON_BYTES)
            )
            budget.consume(len(workouts_raw))
            workouts_read = _parse_workouts_json(workouts_raw, ingest_id, workout_rows, _track_span)
            for idx in range(0, len(workout_rows), _UPSERT_BATCH_SIZE):
                chunk = workout_rows[idx : idx + _UPSERT_BATCH_SIZE]
                with open_writer_connection() as conn:
                    workouts_upserted += _upsert_workouts(conn, chunk)
                    conn.commit()
                time.sleep(0)
            workout_rows.clear()

        activity_member = rel_map.get("activity_summaries.csv")
        if activity_member is not None:
            activity_read = _stream_activity_summaries_csv(
                zf,
                activity_member,
                budget,
                _flush_activity,
            )

        rows_read = samples_read + sleep_read + workouts_read + activity_read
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
                    "UPDATE ingest_log SET status = 'error', error_message = ? WHERE id = ?",
                    (str(exc)[:1000], ingest_id),
                )
                prune_ingest_log(err_conn)
                err_conn.commit()
        except Exception:
            logger.exception("Failed to record Corbase ZIP import error status in ingest_log")
        raise

    if min_start is not None and max_start is not None:
        with open_writer_connection() as aconn:
            w_start = min_start - timedelta(days=1)
            w_end = max_start + timedelta(days=1)
            refresh_sample_aggregates(aconn, w_start, w_end)
            aconn.commit()

    return {
        "status": "success",
        "format": CORBASE_IOS_FORMAT,
        "schema_version": CORBASE_IOS_SCHEMA_VERSION,
        "filename": filename,
        "sha256": sha,
        "rows_read": rows_read,
        "rows_inserted": rows_inserted,
        "sleep_inserted": sleep_inserted,
        "workouts_upserted": workouts_upserted,
        "activity_summaries_upserted": activity_upserted,
        "routes_found": routes_found,
    }


def ingest_corbase_zip_bytes(
    raw_bytes: bytes,
    filename: str,
    source_kind: str = "corbase_ios",
) -> dict[str, Any]:
    sha = hashlib.sha256(raw_bytes).hexdigest()
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        return _ingest_zipfile(zf, sha=sha, filename=filename, source_kind=source_kind)


def ingest_corbase_zip_path(
    zip_path: str | Path,
    filename: Optional[str] = None,
    source_kind: str = "corbase_ios",
) -> dict[str, Any]:
    path = Path(zip_path)
    display_name = filename or path.name
    with path.open("rb") as fh:
        sha = hashlib.file_digest(fh, "sha256").hexdigest()
    with zipfile.ZipFile(path) as zf:
        return _ingest_zipfile(zf, sha=sha, filename=display_name, source_kind=source_kind)
