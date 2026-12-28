-- Deduplicate intraday Apple Watch revisions for daily summary metrics
-- and rebuild samples_daily using each sample's local calendar day.

CREATE TEMP TABLE _cb_revised_dedup AS
SELECT
    metric_code,
    start_at,
    end_at,
    value_num,
    value_text,
    value_key,
    unit,
    source_name,
    device,
    tz_offset_min,
    ingest_id
FROM (
    SELECT
        *,
        ROW_NUMBER() OVER (
            PARTITION BY metric_code, start_at, source_name
            ORDER BY end_at DESC, COALESCE(ingest_id, -1) DESC, value_num DESC NULLS LAST
        ) AS rn
    FROM health_samples
    WHERE metric_code IN (
        'HKQuantityTypeIdentifierRestingHeartRate',
        'HKQuantityTypeIdentifierWalkingHeartRateAverage'
    )
)
WHERE rn = 1;

DELETE FROM health_samples
WHERE metric_code IN (
    'HKQuantityTypeIdentifierRestingHeartRate',
    'HKQuantityTypeIdentifierWalkingHeartRateAverage'
);

INSERT INTO health_samples (
    metric_code,
    start_at,
    end_at,
    value_num,
    value_text,
    value_key,
    unit,
    source_name,
    device,
    tz_offset_min,
    ingest_id
)
SELECT
    metric_code,
    start_at,
    end_at,
    value_num,
    value_text,
    value_key,
    unit,
    source_name,
    device,
    tz_offset_min,
    ingest_id
FROM _cb_revised_dedup;

DROP TABLE _cb_revised_dedup;

DELETE FROM samples_daily;

INSERT INTO samples_daily (bucket, metric_code, avg_val, min_val, max_val, sum_val, sample_count)
SELECT
    CAST(
        date_trunc('day', (start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT)))
        AS TIMESTAMPTZ
    ) AS bucket,
    metric_code,
    AVG(value_num) AS avg_val,
    MIN(value_num) AS min_val,
    MAX(value_num) AS max_val,
    SUM(value_num) AS sum_val,
    COUNT(*) AS sample_count
FROM health_samples
WHERE value_num IS NOT NULL
GROUP BY 1, 2;
