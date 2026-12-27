-- Ensure sleep_nap_min column exists on daily_analytics for existing databases.
ALTER TABLE daily_analytics ADD COLUMN IF NOT EXISTS sleep_nap_min DOUBLE;
