-- Consolidated DuckDB schema for Corbase

CREATE SEQUENCE IF NOT EXISTS seq_workouts_id START 1;
CREATE SEQUENCE IF NOT EXISTS seq_ingest_log_id START 1;
CREATE SEQUENCE IF NOT EXISTS seq_chat_messages_id START 1;

-- 1. Metric Catalog: English Apple Health & Training & Readiness taxonomy
CREATE TABLE IF NOT EXISTS metric_catalog (
    code           TEXT PRIMARY KEY,
    short_key      TEXT UNIQUE NOT NULL,
    extractor_type TEXT,
    healthsave_key TEXT,
    category       TEXT NOT NULL,
    display_name   TEXT NOT NULL,
    unit           TEXT NOT NULL,
    aggregation    TEXT NOT NULL,
    chart_type     TEXT NOT NULL,
    description    TEXT NOT NULL,
    methodology    TEXT,
    is_derived     BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order     INTEGER NOT NULL DEFAULT 100
);

-- 2. Raw Health Samples (deduplicated via ANTI JOIN on ingest; no ART unique index for low RAM)
CREATE TABLE IF NOT EXISTS health_samples (
    metric_code   TEXT NOT NULL,
    start_at      TIMESTAMPTZ NOT NULL,
    end_at        TIMESTAMPTZ NOT NULL,
    value_num     DOUBLE,
    value_text    TEXT NOT NULL DEFAULT '',
    value_key     TEXT NOT NULL,
    unit          TEXT NOT NULL DEFAULT '',
    source_name   TEXT NOT NULL DEFAULT '',
    device        TEXT,
    tz_offset_min SMALLINT NOT NULL DEFAULT 0,
    ingest_id     BIGINT
);

-- 3. Sleep Segments
CREATE TABLE IF NOT EXISTS sleep_segments (
    start_at      TIMESTAMPTZ NOT NULL,
    end_at        TIMESTAMPTZ NOT NULL,
    stage         TEXT NOT NULL,
    source_name   TEXT NOT NULL DEFAULT '',
    tz_offset_min SMALLINT NOT NULL DEFAULT 0,
    ingest_id     BIGINT,
    UNIQUE (start_at, end_at, stage, source_name)
);

-- 4. Workouts
CREATE TABLE IF NOT EXISTS workouts (
    id            BIGINT PRIMARY KEY DEFAULT nextval('seq_workouts_id'),
    activity_type TEXT NOT NULL,
    display_type  TEXT NOT NULL,
    start_at      TIMESTAMPTZ NOT NULL,
    end_at        TIMESTAMPTZ,
    duration_min  DOUBLE,
    energy_kcal   DOUBLE,
    distance_km   DOUBLE,
    hr_avg        DOUBLE,
    hr_max        DOUBLE,
    power_avg     DOUBLE,
    elevation_m   DOUBLE,
    cadence_avg   DOUBLE,
    indoor        BOOLEAN,
    source_name   TEXT NOT NULL DEFAULT '',
    tz_offset_min SMALLINT NOT NULL DEFAULT 0,
    origin        TEXT NOT NULL DEFAULT 'xml',
    stats_json    JSON,
    ingest_id     BIGINT,
    UNIQUE (activity_type, start_at, source_name)
);

-- 5. Activity Summaries (Apple Watch Move/Exercise/Stand rings)
CREATE TABLE IF NOT EXISTS activity_summaries (
    day           DATE PRIMARY KEY,
    active_energy DOUBLE,
    active_goal   DOUBLE,
    exercise_min  DOUBLE,
    exercise_goal DOUBLE,
    stand_hours   DOUBLE,
    stand_goal    DOUBLE
);

-- 6. Ingest Audit Log
CREATE TABLE IF NOT EXISTS ingest_log (
    id                BIGINT PRIMARY KEY DEFAULT nextval('seq_ingest_log_id'),
    filename          TEXT NOT NULL,
    sha256            TEXT UNIQUE NOT NULL,
    source_kind       TEXT NOT NULL,
    rows_read         INTEGER NOT NULL DEFAULT 0,
    rows_inserted     INTEGER NOT NULL DEFAULT 0,
    workouts_upserted INTEGER NOT NULL DEFAULT 0,
    status            TEXT NOT NULL,
    error_message     TEXT,
    duration_ms       INTEGER,
    ingested_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Local AI Chat History (no FK/CASCADE in DuckDB: delete chat_messages explicitly)
CREATE TABLE IF NOT EXISTS chat_sessions (
    id         UUID PRIMARY KEY DEFAULT uuid(),
    title      TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id         BIGINT PRIMARY KEY DEFAULT nextval('seq_chat_messages_id'),
    session_id UUID NOT NULL,
    role       TEXT NOT NULL,
    content    TEXT NOT NULL,
    tool_calls JSON,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Precomputed Sample Aggregates (replaces TimescaleDB continuous aggregates)
CREATE TABLE IF NOT EXISTS samples_daily (
    bucket       TIMESTAMPTZ NOT NULL,
    metric_code  TEXT NOT NULL,
    avg_val      DOUBLE,
    min_val      DOUBLE,
    max_val      DOUBLE,
    sum_val      DOUBLE,
    sample_count BIGINT NOT NULL,
    PRIMARY KEY (bucket, metric_code)
);

CREATE TABLE IF NOT EXISTS samples_hourly (
    bucket       TIMESTAMPTZ NOT NULL,
    metric_code  TEXT NOT NULL,
    avg_val      DOUBLE,
    min_val      DOUBLE,
    max_val      DOUBLE,
    sum_val      DOUBLE,
    sample_count BIGINT NOT NULL,
    PRIMARY KEY (bucket, metric_code)
);

-- 9. Analytics Tables (no FK/CASCADE in DuckDB: delete workout_analytics explicitly)
CREATE TABLE IF NOT EXISTS daily_analytics (
    day                    DATE PRIMARY KEY,
    recovery_score         DOUBLE,
    recovery_inputs        SMALLINT,
    readiness_status       TEXT,
    readiness_reasons      JSON,
    hrv_overnight          DOUBLE,
    hrv_baseline_60d       DOUBLE,
    hrv_z_7d               DOUBLE,
    hrv_cv_7d              DOUBLE,
    rhr                    DOUBLE,
    rhr_baseline_30d       DOUBLE,
    sleep_total_min        DOUBLE,
    sleep_deep_min         DOUBLE,
    sleep_rem_min          DOUBLE,
    sleep_core_min         DOUBLE,
    sleep_awake_min        DOUBLE,
    sleep_inbed_min        DOUBLE,
    sleep_nap_min          DOUBLE,
    sleep_score            DOUBLE,
    sleep_efficiency       DOUBLE,
    sleep_bedtime          TIMESTAMPTZ,
    sleep_wake_time        TIMESTAMPTZ,
    sleep_bedtime_sd_min   DOUBLE,
    sleep_wake_sd_min      DOUBLE,
    sleep_regularity_min   DOUBLE,
    trimp_daily            DOUBLE,
    ctl                    DOUBLE,
    atl                    DOUBLE,
    tsb                    DOUBLE,
    acwr                   DOUBLE,
    acwr_risk              TEXT,
    monotony               DOUBLE,
    strain                 DOUBLE,
    vo2max                 DOUBLE,
    marathon_pred_vo2_min  DOUBLE,
    run_vdot               DOUBLE,
    marathon_pred_vdot_min DOUBLE,
    wrist_temp_c           DOUBLE,
    wrist_temp_delta       DOUBLE,
    temp_spike             BOOLEAN DEFAULT FALSE,
    rr_avg                 DOUBLE,
    rr_spike               BOOLEAN DEFAULT FALSE,
    asymmetry_7d           DOUBLE,
    steps_dedup            INTEGER,
    forecast_json          JSON,
    computed_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workout_analytics (
    workout_id     BIGINT PRIMARY KEY,
    trimp          DOUBLE,
    load_method    TEXT,
    z1_min         DOUBLE,
    z2_min         DOUBLE,
    z3_min         DOUBLE,
    z4_min         DOUBLE,
    z5_min         DOUBLE,
    ef             DOUBLE,
    decoupling_pct DOUBLE,
    hrr1_bpm       DOUBLE,
    effort         DOUBLE,
    srpe           DOUBLE,
    srpe_per_trimp DOUBLE,
    computed_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
