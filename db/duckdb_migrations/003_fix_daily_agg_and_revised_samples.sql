-- Deduplicate intraday Apple Watch revisions for daily summary metrics
-- (only touching groups with duplicates) and rebuild samples_daily using
-- each sample's local calendar day, invariant to session TimeZone.

CREATE TEMP TABLE _cb_revised_dup_keys AS
SELECT metric_code, start_at, source_name
FROM health_samples
WHERE metric_code IN (
    'HKQuantityTypeIdentifierRestingHeartRate',
    'HKQuantityTypeIdentifierWalkingHeartRateAverage'
)
GROUP BY metric_code, start_at, source_name
HAVING COUNT(*) > 1;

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
        h.*,
        ROW_NUMBER() OVER (
            PARTITION BY h.metric_code, h.start_at, h.source_name
            ORDER BY h.end_at DESC, COALESCE(h.ingest_id, -1) DESC, h.value_num DESC NULLS LAST
        ) AS rn
    FROM health_samples AS h
    JOIN _cb_revised_dup_keys AS k
      ON h.metric_code = k.metric_code
     AND h.start_at = k.start_at
     AND h.source_name = k.source_name
)
WHERE rn = 1;

DELETE FROM health_samples AS h
USING _cb_revised_dup_keys AS k
WHERE h.metric_code = k.metric_code
  AND h.start_at = k.start_at
  AND h.source_name = k.source_name;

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
DROP TABLE _cb_revised_dup_keys;

TRUNCATE TABLE samples_daily;

INSERT INTO samples_daily (bucket, metric_code, avg_val, min_val, max_val, sum_val, sample_count)
SELECT
    date_trunc('day', (start_at AT TIME ZONE 'UTC') + to_minutes(CAST(tz_offset_min AS BIGINT))) AT TIME ZONE 'UTC' AS bucket,
    metric_code,
    AVG(value_num) AS avg_val,
    MIN(value_num) AS min_val,
    MAX(value_num) AS max_val,
    SUM(value_num) AS sum_val,
    COUNT(*) AS sample_count
FROM health_samples
WHERE value_num IS NOT NULL
GROUP BY 1, 2;
