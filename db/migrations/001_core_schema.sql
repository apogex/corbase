CREATE EXTENSION IF NOT EXISTS timescaledb;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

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
    sort_order     INT NOT NULL DEFAULT 100
);

-- 2. Raw Health Samples (TimescaleDB Hypertable)
CREATE TABLE IF NOT EXISTS health_samples (
    metric_code   TEXT NOT NULL REFERENCES metric_catalog(code),
    start_at      TIMESTAMPTZ NOT NULL,
    end_at        TIMESTAMPTZ NOT NULL,
    value_num     DOUBLE PRECISION,
    value_text    TEXT NOT NULL DEFAULT '',
    value_key     TEXT NOT NULL,
    unit          TEXT NOT NULL DEFAULT '',
    source_name   TEXT NOT NULL DEFAULT '',
    device        TEXT,
    tz_offset_min SMALLINT NOT NULL DEFAULT 0,
    ingest_id     BIGINT
);

SELECT create_hypertable(
    'health_samples',
    'start_at',
    chunk_time_interval => INTERVAL '30 days',
    if_not_exists => TRUE
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_health_samples
    ON health_samples (metric_code, start_at, end_at, source_name, value_key);

CREATE INDEX IF NOT EXISTS idx_health_samples_code_start
    ON health_samples (metric_code, start_at DESC);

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

CREATE INDEX IF NOT EXISTS idx_sleep_segments_start
    ON sleep_segments (start_at DESC);

-- 4. Workouts
CREATE TABLE IF NOT EXISTS workouts (
    id            BIGSERIAL PRIMARY KEY,
    activity_type TEXT NOT NULL,
    display_type  TEXT NOT NULL,
    start_at      TIMESTAMPTZ NOT NULL,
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
    source_name   TEXT NOT NULL DEFAULT '',
    tz_offset_min SMALLINT NOT NULL DEFAULT 0,
    origin        TEXT NOT NULL DEFAULT 'xml',
    stats_json    JSONB,
    ingest_id     BIGINT,
    UNIQUE (activity_type, start_at, source_name)
);

CREATE INDEX IF NOT EXISTS idx_workouts_start
    ON workouts (start_at DESC);

-- 5. Activity Summaries (Apple Watch Move/Exercise/Stand rings)
CREATE TABLE IF NOT EXISTS activity_summaries (
    day           DATE PRIMARY KEY,
    active_energy DOUBLE PRECISION,
    active_goal   DOUBLE PRECISION,
    exercise_min  DOUBLE PRECISION,
    exercise_goal DOUBLE PRECISION,
    stand_hours   DOUBLE PRECISION,
    stand_goal    DOUBLE PRECISION
);

-- 6. Ingest Audit Log
CREATE TABLE IF NOT EXISTS ingest_log (
    id                BIGSERIAL PRIMARY KEY,
    filename          TEXT NOT NULL,
    sha256            TEXT UNIQUE NOT NULL,
    source_kind       TEXT NOT NULL,
    rows_read         INT NOT NULL DEFAULT 0,
    rows_inserted     INT NOT NULL DEFAULT 0,
    workouts_upserted INT NOT NULL DEFAULT 0,
    status            TEXT NOT NULL,
    error_message     TEXT,
    duration_ms       INT,
    ingested_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Local AI Chat History
CREATE TABLE IF NOT EXISTS chat_sessions (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title      TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id         BIGSERIAL PRIMARY KEY,
    session_id UUID NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    role       TEXT NOT NULL,
    content    TEXT NOT NULL,
    tool_calls JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_session
    ON chat_messages (session_id, created_at ASC);
