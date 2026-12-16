#!/usr/bin/env python3
"""Migrate an existing TimescaleDB/PostgreSQL Health Monitor database into DuckDB."""

from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path
from typing import Optional

import duckdb

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SCHEMA_PATH = REPO_ROOT / "db" / "duckdb_migrations" / "001_init_schema.sql"
DEFAULT_DUCKDB_PATH = REPO_ROOT / "data" / "health.duckdb"


def _load_dotenv(env_path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not env_path.exists():
        return values
    for raw in env_path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        values[k] = v
    return values


def _build_pg_conninfo(pg_url: Optional[str]) -> str:
    if pg_url:
        return pg_url
    env = {**_load_dotenv(REPO_ROOT / ".env"), **os.environ}
    host = env.get("POSTGRES_HOST", "127.0.0.1")
    port = env.get("POSTGRES_PORT", "5432")
    dbname = env.get("POSTGRES_DB", "apple_health")
    user = env.get("POSTGRES_USER", "health_admin")
    password = env.get("POSTGRES_PASSWORD", "")
    if not password:
        raise RuntimeError(
            "POSTGRES_PASSWORD is not set in environment or .env; pass --pg-url explicitly."
        )
    escaped_pw = password.replace("'", "\\'")
    return f"host={host} port={port} dbname={dbname} user={user} password='{escaped_pw}'"


def _split_sql(sql: str) -> list[str]:
    lines = [ln for ln in sql.splitlines() if not ln.lstrip().startswith("--")]
    return [stmt.strip() for stmt in "\n".join(lines).split(";") if stmt.strip()]


_TABLE_COPIES: list[tuple[str, str, str]] = [
    (
        "metric_catalog",
        "code, short_key, extractor_type, healthsave_key, category, display_name, "
        "unit, aggregation, chart_type, description, methodology, is_derived, sort_order",
        "code, short_key, extractor_type, healthsave_key, category, display_name, "
        "unit, aggregation, chart_type, description, methodology, is_derived, sort_order",
    ),
    (
        "health_samples",
        "metric_code, start_at, end_at, value_num, value_text, value_key, unit, "
        "source_name, device, tz_offset_min, ingest_id",
        "metric_code, start_at, end_at, value_num, value_text, value_key, unit, "
        "source_name, device, tz_offset_min, ingest_id",
    ),
    (
        "sleep_segments",
        "start_at, end_at, stage, source_name, tz_offset_min, ingest_id",
        "start_at, end_at, stage, source_name, tz_offset_min, ingest_id",
    ),
    (
        "workouts",
        "id, activity_type, display_type, start_at, end_at, duration_min, energy_kcal, "
        "distance_km, hr_avg, hr_max, power_avg, elevation_m, cadence_avg, indoor, "
        "source_name, tz_offset_min, origin, stats_json, ingest_id",
        "id, activity_type, display_type, start_at, end_at, duration_min, energy_kcal, "
        "distance_km, hr_avg, hr_max, power_avg, elevation_m, cadence_avg, indoor, "
        "source_name, tz_offset_min, origin, CAST(stats_json AS JSON), ingest_id",
    ),
    (
        "activity_summaries",
        "day, active_energy, active_goal, exercise_min, exercise_goal, stand_hours, stand_goal",
        "day, active_energy, active_goal, exercise_min, exercise_goal, stand_hours, stand_goal",
    ),
    (
        "ingest_log",
        "id, filename, sha256, source_kind, rows_read, rows_inserted, workouts_upserted, "
        "status, error_message, duration_ms, ingested_at",
        "id, filename, sha256, source_kind, rows_read, rows_inserted, workouts_upserted, "
        "status, error_message, duration_ms, ingested_at",
    ),
    (
        "chat_sessions",
        "id, title, created_at, updated_at",
        "CAST(id AS UUID), title, created_at, updated_at",
    ),
    (
        "chat_messages",
        "id, session_id, role, content, tool_calls, created_at",
        "id, CAST(session_id AS UUID), role, content, CAST(tool_calls AS JSON), created_at",
    ),
    (
        "daily_analytics",
        "day, recovery_score, recovery_inputs, readiness_status, readiness_reasons, "
        "hrv_overnight, hrv_baseline_60d, hrv_z_7d, hrv_cv_7d, rhr, rhr_baseline_30d, "
        "sleep_total_min, sleep_deep_min, sleep_rem_min, sleep_core_min, sleep_awake_min, "
        "sleep_inbed_min, sleep_score, sleep_efficiency, sleep_bedtime, sleep_wake_time, "
        "sleep_bedtime_sd_min, sleep_wake_sd_min, sleep_regularity_min, trimp_daily, "
        "ctl, atl, tsb, acwr, acwr_risk, monotony, strain, vo2max, marathon_pred_vo2_min, "
        "run_vdot, marathon_pred_vdot_min, wrist_temp_c, wrist_temp_delta, temp_spike, "
        "rr_avg, rr_spike, asymmetry_7d, steps_dedup, forecast_json, computed_at",
        "day, recovery_score, recovery_inputs, readiness_status, CAST(readiness_reasons AS JSON), "
        "hrv_overnight, hrv_baseline_60d, hrv_z_7d, hrv_cv_7d, rhr, rhr_baseline_30d, "
        "sleep_total_min, sleep_deep_min, sleep_rem_min, sleep_core_min, sleep_awake_min, "
        "sleep_inbed_min, sleep_score, sleep_efficiency, sleep_bedtime, sleep_wake_time, "
        "sleep_bedtime_sd_min, sleep_wake_sd_min, sleep_regularity_min, trimp_daily, "
        "ctl, atl, tsb, acwr, acwr_risk, monotony, strain, vo2max, marathon_pred_vo2_min, "
        "run_vdot, marathon_pred_vdot_min, wrist_temp_c, wrist_temp_delta, temp_spike, "
        "rr_avg, rr_spike, asymmetry_7d, steps_dedup, CAST(forecast_json AS JSON), computed_at",
    ),
    (
        "workout_analytics",
        "workout_id, trimp, load_method, z1_min, z2_min, z3_min, z4_min, z5_min, "
        "ef, decoupling_pct, hrr1_bpm, effort, srpe, srpe_per_trimp, computed_at",
        "workout_id, trimp, load_method, z1_min, z2_min, z3_min, z4_min, z5_min, "
        "ef, decoupling_pct, hrr1_bpm, effort, srpe, srpe_per_trimp, computed_at",
    ),
]


def migrate(pg_url: Optional[str], duckdb_path: Path, overwrite: bool = False) -> None:
    if duckdb_path.exists():
        if not overwrite:
            raise FileExistsError(
                f"Target DuckDB file already exists: {duckdb_path}. Pass --overwrite to replace it."
            )
        duckdb_path.unlink()
        wal = Path(f"{duckdb_path}.wal")
        if wal.exists():
            wal.unlink()

    duckdb_path.parent.mkdir(parents=True, exist_ok=True)
    conninfo = _build_pg_conninfo(pg_url)
    t0 = time.monotonic()

    conn = duckdb.connect(str(duckdb_path))
    try:
        conn.execute("SET TimeZone = 'UTC'")
        schema_sql = DEFAULT_SCHEMA_PATH.read_text(encoding="utf-8")
        for stmt in _split_sql(schema_sql):
            conn.execute(stmt)

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
                filename TEXT PRIMARY KEY,
                applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
            """
        )
        conn.execute(
            "INSERT INTO schema_migrations (filename) VALUES (?) ON CONFLICT (filename) DO NOTHING",
            (DEFAULT_SCHEMA_PATH.name,),
        )

        conn.execute("INSTALL postgres")
        conn.execute("LOAD postgres")
        escaped_conninfo = conninfo.replace("'", "''")
        conn.execute(f"ATTACH '{escaped_conninfo}' AS pg (TYPE POSTGRES, READ_ONLY)")

        print(f"{'Table':<22} {'PG rows':>12} {'DuckDB rows':>12}")
        print("-" * 48)
        for table, dest_cols, src_exprs in _TABLE_COPIES:
            pg_cnt = conn.execute(f"SELECT COUNT(*) FROM pg.public.{table}").fetchone()[0]
            conn.execute(
                f"INSERT INTO main.{table} ({dest_cols}) "
                f"SELECT {src_exprs} FROM pg.public.{table}"
            )
            ddb_cnt = conn.execute(f"SELECT COUNT(*) FROM main.{table}").fetchone()[0]
            print(f"{table:<22} {pg_cnt:>12,} {ddb_cnt:>12,}")
            if pg_cnt != ddb_cnt:
                raise RuntimeError(f"Row count mismatch for {table}: PG={pg_cnt} vs DuckDB={ddb_cnt}")

        # Advance sequences past max(id)
        for seq_name, table in (
            ("seq_workouts_id", "workouts"),
            ("seq_ingest_log_id", "ingest_log"),
            ("seq_chat_messages_id", "chat_messages"),
        ):
            max_id = conn.execute(f"SELECT COALESCE(MAX(id), 0) FROM main.{table}").fetchone()[0]
            next_id = int(max_id) + 1
            conn.execute(f"ALTER TABLE main.{table} ALTER COLUMN id DROP DEFAULT")
            conn.execute(f"DROP SEQUENCE IF EXISTS main.{seq_name}")
            conn.execute(f"CREATE SEQUENCE main.{seq_name} START {next_id}")
            conn.execute(
                f"ALTER TABLE main.{table} ALTER COLUMN id SET DEFAULT nextval('{seq_name}')"
            )

        # Rebuild sample aggregates
        conn.execute("DELETE FROM main.samples_daily")
        conn.execute(
            """
            INSERT INTO main.samples_daily (bucket, metric_code, avg_val, min_val, max_val, sum_val, sample_count)
            SELECT
                time_bucket(INTERVAL '1 day', start_at) AS bucket,
                metric_code,
                AVG(value_num) AS avg_val,
                MIN(value_num) AS min_val,
                MAX(value_num) AS max_val,
                SUM(value_num) AS sum_val,
                COUNT(*) AS sample_count
            FROM main.health_samples
            WHERE value_num IS NOT NULL
            GROUP BY 1, 2
            """
        )
        conn.execute("DELETE FROM main.samples_hourly")
        conn.execute(
            """
            INSERT INTO main.samples_hourly (bucket, metric_code, avg_val, min_val, max_val, sum_val, sample_count)
            SELECT
                time_bucket(INTERVAL '1 hour', start_at) AS bucket,
                metric_code,
                AVG(value_num) AS avg_val,
                MIN(value_num) AS min_val,
                MAX(value_num) AS max_val,
                SUM(value_num) AS sum_val,
                COUNT(*) AS sample_count
            FROM main.health_samples
            WHERE value_num IS NOT NULL
            GROUP BY 1, 2
            """
        )
        sd_cnt = conn.execute("SELECT COUNT(*) FROM main.samples_daily").fetchone()[0]
        sh_cnt = conn.execute("SELECT COUNT(*) FROM main.samples_hourly").fetchone()[0]
        print(f"{'samples_daily':<22} {'(rebuilt)':>12} {sd_cnt:>12,}")
        print(f"{'samples_hourly':<22} {'(rebuilt)':>12} {sh_cnt:>12,}")

        conn.execute("DETACH pg")
        conn.execute("CHECKPOINT")
    finally:
        conn.close()

    size_mb = duckdb_path.stat().st_size / (1024 * 1024)
    print(f"\nMigration completed in {time.monotonic() - t0:.2f}s -> {duckdb_path} ({size_mb:.1f} MB)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Migrate Health Monitor from TimescaleDB/PG to DuckDB")
    parser.add_argument("--pg-url", default=None, help="PostgreSQL libpq connection string or URL")
    parser.add_argument("--duckdb-path", type=Path, default=DEFAULT_DUCKDB_PATH)
    parser.add_argument("--overwrite", action="store_true", help="Overwrite target DuckDB file if it exists")
    args = parser.parse_args()
    try:
        migrate(args.pg_url, args.duckdb_path, overwrite=args.overwrite)
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
