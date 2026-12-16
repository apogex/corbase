DELETE FROM health_samples
WHERE metric_code IN (
    'HKQuantityTypeIdentifierWorkoutDuration',
    'HKQuantityTypeIdentifierWorkoutCalories',
    'HKQuantityTypeIdentifierWorkoutDistance'
);

DELETE FROM metric_catalog
WHERE code IN (
    'HKQuantityTypeIdentifierWorkoutDuration',
    'HKQuantityTypeIdentifierWorkoutCalories',
    'HKQuantityTypeIdentifierWorkoutDistance'
);

CALL refresh_continuous_aggregate('samples_daily', NOW() - INTERVAL '90 days', NOW() + INTERVAL '1 day');
CALL refresh_continuous_aggregate('samples_hourly', NOW() - INTERVAL '90 days', NOW() + INTERVAL '1 day');
