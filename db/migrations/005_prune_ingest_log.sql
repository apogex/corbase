DELETE FROM ingest_log
WHERE id NOT IN (
    SELECT id FROM ingest_log
    ORDER BY ingested_at DESC, id DESC
    LIMIT 7
);
