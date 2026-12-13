CREATE MATERIALIZED VIEW IF NOT EXISTS samples_daily
WITH (timescaledb.continuous) AS
SELECT
    time_bucket('1 day', start_at) AS bucket,
    metric_code,
    AVG(value_num) AS avg_val,
    MIN(value_num) AS min_val,
    MAX(value_num) AS max_val,
    SUM(value_num) AS sum_val,
    COUNT(*) AS sample_count
FROM health_samples
WHERE value_num IS NOT NULL
GROUP BY 1, 2
WITH NO DATA;

SELECT add_continuous_aggregate_policy(
    'samples_daily',
    start_offset => INTERVAL '30 days',
    end_offset => INTERVAL '1 hour',
    schedule_interval => INTERVAL '1 hour',
    if_not_exists => TRUE
);

CREATE MATERIALIZED VIEW IF NOT EXISTS samples_hourly
WITH (timescaledb.continuous) AS
SELECT
    time_bucket('1 hour', start_at) AS bucket,
    metric_code,
    AVG(value_num) AS avg_val,
    MIN(value_num) AS min_val,
    MAX(value_num) AS max_val,
    SUM(value_num) AS sum_val,
    COUNT(*) AS sample_count
FROM health_samples
WHERE value_num IS NOT NULL
GROUP BY 1, 2
WITH NO DATA;

SELECT add_continuous_aggregate_policy(
    'samples_hourly',
    start_offset => INTERVAL '7 days',
    end_offset => INTERVAL '15 minutes',
    schedule_interval => INTERVAL '30 minutes',
    if_not_exists => TRUE
);
