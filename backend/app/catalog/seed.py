"""Seed and auto-register Apple Health and derived Training & Readiness metrics (English only)."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Optional


GLOBAL_CATEGORIES: list[str] = [
    "Training & Readiness",
    "Activity",
    "Body Measurements",
    "Cycle Tracking",
    "Hearing",
    "Heart",
    "Medications",
    "Mental Wellbeing",
    "Mobility",
    "Nutrition",
    "Respiratory",
    "Sleep",
    "Symptoms",
    "Vitals",
    "Other Data",
]

HIDDEN_METRIC_CODES: set[str] = {
    "HKDataTypeSleepDurationGoal",
    "HKQuantityTypeIdentifierBloodPressureSystolic",
    "HKQuantityTypeIdentifierBloodPressureDiastolic",
}


@dataclass(frozen=True)
class MetricDef:
    code: str
    short_key: str
    category: str
    display_name: str
    unit: str
    aggregation: str
    chart_type: str
    description: str
    methodology: Optional[str] = None
    extractor_type: Optional[str] = None
    healthsave_key: Optional[str] = None
    is_derived: bool = False
    sort_order: int = 100


METRICS_CATALOG: list[MetricDef] = [
    # ── Training & Readiness (Derived physiological & load metrics) ───────────
    MetricDef(
        code="derived:recovery_score",
        short_key="recovery-score",
        category="Training & Readiness",
        display_name="Recovery Score",
        unit="%",
        aggregation="derived",
        chart_type="line_baseline",
        description=(
            "Pure physiological readiness score on a 0–100% scale centered at 50% (your personal baseline). "
            "Combines rolling z-scores for overnight HRV (45%), Resting Heart Rate (30%), and goal-referenced "
            "Sleep Score (25%). Training load / TSB is tracked separately in Fitness & Fatigue and Readiness Gate."
        ),
        methodology=(
            "Computed using rolling personal baselines excluding the scored day. "
            "Values ≥45% indicate GO readiness; 35–45% indicates CAUTION; sustained <35% (≥3 of 4 days) or "
            "vital spikes trigger NO-GO. Elevated Resting HR (+3 bpm), mild wrist temp rise (+0.35°C), or "
            "respiratory rate spikes add physiological strain warnings (RR spikes also apply a 20% recovery penalty)."
        ),
        is_derived=True,
        sort_order=10,
    ),
    MetricDef(
        code="derived:trimp",
        short_key="training-load-trimp",
        category="Training & Readiness",
        display_name="Training Load (TRIMP)",
        unit="TRIMP",
        aggregation="derived",
        chart_type="bar_goal",
        description=(
            "Banister Training Impulse quantifies total daily cardiovascular training stress by weighting "
            "session duration exponentially against heart-rate reserve."
        ),
        methodology=(
            "TRIMP = duration_min × ΔHR × 0.64 × exp(1.92 × ΔHR), using your rolling Resting HR and "
            "configured max HR. Sessions without HR data fall back to calibrated duration factors."
        ),
        is_derived=True,
        sort_order=20,
    ),
    MetricDef(
        code="derived:fitness_fatigue",
        short_key="fitness-fatigue",
        category="Training & Readiness",
        display_name="Fitness & Fatigue (CTL / ATL / TSB)",
        unit="TRIMP/d",
        aggregation="derived",
        chart_type="composite",
        description=(
            "Banister Fitness-Fatigue impulse-response model tracking Chronic Training Load (Fitness, 42-day EWMA), "
            "Acute Training Load (Fatigue, 7-day EWMA), and Training Stress Balance (Form = CTL − ATL)."
        ),
        methodology=(
            "Seeded with the first 28 days of mean load to prevent cold-start bias. Positive TSB indicates "
            "freshness/taper; negative TSB reflects productive overload or accumulated fatigue."
        ),
        is_derived=True,
        sort_order=30,
    ),
    MetricDef(
        code="derived:acwr",
        short_key="workload-ratio-acwr",
        category="Training & Readiness",
        display_name="Workload Ratio (EWMA ACWR)",
        unit="ratio",
        aggregation="derived",
        chart_type="composite",
        description=(
            "Exponentially Weighted Acute-to-Chronic Workload Ratio (ATL / CTL) used to monitor injury "
            "and overreaching risk during training progression."
        ),
        methodology=(
            "Sweet spot: 0.80–1.30. Elevated zone: 1.30–1.50 (prioritize easy aerobic volume). "
            "Danger threshold: >1.50 (triggers NO-GO). Below 0.80 indicates low acute training stimulus."
        ),
        is_derived=True,
        sort_order=40,
    ),
    MetricDef(
        code="derived:monotony_strain",
        short_key="monotony-strain",
        category="Training & Readiness",
        display_name="Training Monotony & Strain",
        unit="index",
        aggregation="derived",
        chart_type="composite",
        description=(
            "Foster's 7-day Training Monotony (daily mean load / SD) and Strain (weekly TRIMP × Monotony) "
            "capturing lack of easy/hard day contrast and overreaching risk."
        ),
        methodology=(
            "High monotony (>2.0) combined with high weekly load elevates Strain and signals the need for "
            "polarized easy recovery days."
        ),
        is_derived=True,
        sort_order=50,
    ),
    MetricDef(
        code="derived:sleep_score",
        short_key="sleep-score",
        category="Training & Readiness",
        display_name="Sleep Score & Regularity",
        unit="%",
        aggregation="derived",
        chart_type="line_baseline",
        description=(
            "Goal-referenced nightly sleep architecture score combining total asleep duration, Deep sleep, "
            "and REM sleep, paired with 7-day sleep/wake regularity."
        ),
        methodology=(
            "60% × min(total/480m, 1) + 20% × min(deep/60m, 1) + 20% × min(rem/90m, 1). "
            "Overlapping Apple Watch & iPhone segments are deduplicated prior to scoring."
        ),
        is_derived=True,
        sort_order=60,
    ),
    MetricDef(
        code="derived:marathon_forecast",
        short_key="marathon-prediction",
        category="Training & Readiness",
        display_name="Marathon Prediction (VO2Max & Run-VDOT)",
        unit="min",
        aggregation="derived",
        chart_type="line_baseline",
        description=(
            "Dual marathon finish-time projection comparing Apple Watch Cardio Fitness (VO2Max) and "
            "independent Run-VDOT derived from outdoor running pace-to-HR reserve."
        ),
        methodology=(
            "Both models use Daniels & Gilbert's race formula automatically calibrated against your "
            "configured reference race and benchmarked against your marathon goal in Athlete Settings."
        ),
        is_derived=True,
        sort_order=70,
    ),
    MetricDef(
        code="derived:workouts_efficiency",
        short_key="workouts-efficiency",
        category="Training & Readiness",
        display_name="Workouts & Cardio Efficiency",
        unit="EF",
        aggregation="derived",
        chart_type="workouts_table",
        description=(
            "Per-session endurance telemetry including Efficiency Factor (EF), Aerobic Decoupling (HR drift %), "
            "1-minute Heart Rate Recovery (HRR1), HR Zone distribution (Z1–Z5), and Session RPE."
        ),
        methodology=(
            "EF = output (W or m/min) / avg HR. Decoupling compares 1st vs 2nd half EF after a 5-min warm-up. "
            "Values <5% decoupling indicate strong aerobic endurance."
        ),
        is_derived=True,
        sort_order=80,
    ),

    # ── Heart ──────────────────────────────────────────────────────────────────
    MetricDef(
        code="HKQuantityTypeIdentifierHeartRate",
        short_key="heart-rate",
        category="Heart",
        display_name="Heart Rate",
        unit="bpm",
        aggregation="range",
        chart_type="range_bar",
        description=(
            "Continuous and workout heart rate beats per minute recorded by Apple Watch and connected sensors."
        ),
        methodology="Displayed as min–max range bars per hour (1D) or per day (1W–1Y) with period average.",
        extractor_type="HeartRate",
        healthsave_key="heart_rate",
        sort_order=10,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierHeartRateVariabilitySDNN",
        short_key="hrv",
        category="Heart",
        display_name="Heart Rate Variability (SDNN)",
        unit="ms",
        aggregation="mean",
        chart_type="line_baseline",
        description=(
            "Standard deviation of normal-to-normal heartbeat intervals (SDNN). Higher overnight HRV "
            "generally reflects stronger parasympathetic recovery and readiness."
        ),
        methodology=(
            "Prioritizes overnight samples (22:00–09:00) using a 7-day rolling mean of ln(SDNN) "
            "compared against your 60-day personal baseline."
        ),
        extractor_type="HRV",
        healthsave_key="heart_rate_variability",
        sort_order=20,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierRestingHeartRate",
        short_key="resting-heart-rate",
        category="Heart",
        display_name="Resting Heart Rate",
        unit="bpm",
        aggregation="mean",
        chart_type="line_baseline",
        description=(
            "Lowest sustained heart rate measured during rest/sleep. Acute elevations above baseline often "
            "signal accumulated fatigue, dehydration, or elevated physiological strain."
        ),
        methodology="Compared against your 30-day rolling baseline and used as HRrest in Banister TRIMP.",
        extractor_type="RestingHR",
        healthsave_key="resting_heart_rate",
        sort_order=30,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierWalkingHeartRateAverage",
        short_key="walking-heart-rate",
        category="Heart",
        display_name="Walking Heart Rate Average",
        unit="bpm",
        aggregation="mean",
        chart_type="line_baseline",
        description="Average heart rate observed during steady low-intensity walking periods throughout the day.",
        extractor_type="WalkingHR",
        healthsave_key="walking_heart_rate_average",
        sort_order=40,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierVO2Max",
        short_key="vo2-max",
        category="Heart",
        display_name="Cardio Fitness (VO2 Max)",
        unit="mL/kg·min",
        aggregation="mean",
        chart_type="line_baseline",
        description=(
            "Estimated maximal oxygen consumption during outdoor running, walking, or hiking workouts."
        ),
        methodology="Used alongside Run-VDOT in Daniels & Gilbert's marathon finish-time forecast.",
        extractor_type="VO2Max",
        healthsave_key="vo2_max",
        sort_order=50,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierHeartRateRecoveryOneMinute",
        short_key="heart-rate-recovery",
        category="Heart",
        display_name="Heart Rate Recovery (1-Min)",
        unit="bpm",
        aggregation="mean",
        chart_type="line_baseline",
        description=(
            "Drop in heart rate during the first 60 seconds after stopping a workout. Faster recovery "
            "indicates stronger cardiovascular fitness and autonomic balance."
        ),
        healthsave_key="heart_rate_recovery",
        sort_order=60,
    ),
    MetricDef(
        code="derived:blood_pressure",
        short_key="blood-pressure",
        category="Heart",
        display_name="Blood Pressure",
        unit="mmHg",
        aggregation="blood_pressure",
        chart_type="blood_pressure",
        description=(
            "Combined systolic (top) and diastolic (bottom) arterial blood pressure readings shown together "
            "in Apple Health style, including multi-reading daily ranges and pulse pressure."
        ),
        methodology=(
            "Normal resting blood pressure reference is <120 mmHg systolic and <80 mmHg diastolic. "
            "Pulse pressure (Systolic − Diastolic) typically falls around 40 mmHg."
        ),
        is_derived=True,
        sort_order=70,
    ),

    # ── Sleep ──────────────────────────────────────────────────────────────────
    MetricDef(
        code="HKCategoryTypeIdentifierSleepAnalysis",
        short_key="sleep",
        category="Sleep",
        display_name="Sleep Analysis",
        unit="min",
        aggregation="sleep_stages",
        chart_type="sleep_stages",
        description=(
            "Overnight sleep duration broken down into Deep, Core, REM, and Awake stages, attributed to "
            "your morning wake-up date."
        ),
        methodology=(
            "1D view displays the exact hypnogram timeline; 1W–1Y views show nightly stacked stage durations "
            "against your 8-hour (480 min) sleep goal."
        ),
        extractor_type="Sleep",
        healthsave_key="sleep_analysis",
        sort_order=10,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierAppleSleepingWristTemperature",
        short_key="wrist-temperature",
        category="Sleep",
        display_name="Sleeping Wrist Temperature",
        unit="°C",
        aggregation="mean",
        chart_type="line_baseline",
        description=(
            "Overnight wrist skin temperature captured by Apple Watch during sleep. Sustained spikes "
            "≥ +0.5 °C above your 30-day baseline signal elevated physiological strain."
        ),
        methodology="Aligned to morning wake-up date; ≥ +0.5 °C delta triggers NO-GO in Readiness Gate.",
        extractor_type="WristTemp",
        healthsave_key="apple_sleeping_wrist_temperature",
        sort_order=20,
    ),

    # ── Respiratory ────────────────────────────────────────────────────────────
    MetricDef(
        code="HKQuantityTypeIdentifierRespiratoryRate",
        short_key="respiratory-rate",
        category="Respiratory",
        display_name="Respiratory Rate",
        unit="br/min",
        aggregation="mean",
        chart_type="line_baseline",
        description=(
            "Overnight breathing rate in breaths per minute. Elevations ≥ +1.5 br/min above your 14-day "
            "baseline trigger a CAUTION flag and recovery penalty."
        ),
        extractor_type="RespiratoryRate",
        healthsave_key="respiratory_rate",
        sort_order=10,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierOxygenSaturation",
        short_key="blood-oxygen",
        category="Respiratory",
        display_name="Blood Oxygen (SpO2)",
        unit="%",
        aggregation="mean",
        chart_type="line_baseline",
        description="Percentage of oxygen-saturated hemoglobin measured passively and during sleep.",
        extractor_type="SpO2",
        healthsave_key="blood_oxygen",
        sort_order=20,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierAppleSleepingBreathingDisturbances",
        short_key="breathing-disturbances",
        category="Respiratory",
        display_name="Breathing Disturbances",
        unit="count/hr",
        aggregation="mean",
        chart_type="line_baseline",
        description="Overnight elevated breathing disturbance events per hour detected during sleep.",
        extractor_type="BreathingDisturbances",
        healthsave_key="breathing_disturbances",
        sort_order=30,
    ),

    # ── Vitals ─────────────────────────────────────────────────────────────────
    MetricDef(
        code="derived:vitals_overview",
        short_key="vitals-overview",
        category="Vitals",
        display_name="Overnight Vitals Overview",
        unit="status",
        aggregation="derived",
        chart_type="line_baseline",
        description=(
            "Consolidated overnight Apple Vitals panel tracking Wrist Temperature deviation and "
            "Respiratory Rate baseline spikes for elevated physiological strain awareness."
        ),
        is_derived=True,
        sort_order=10,
    ),

    # ── Activity ───────────────────────────────────────────────────────────────
    MetricDef(
        code="HKQuantityTypeIdentifierStepCount",
        short_key="steps",
        category="Activity",
        display_name="Steps",
        unit="steps",
        aggregation="dedup_sum",
        chart_type="bar_goal",
        description=(
            "Daily step count deduplicated across overlapping iPhone and Apple Watch sources using "
            "10-second bucket reconciliation."
        ),
        methodology="Overlapping multi-device step intervals (iPhone + Apple Watch) are reconciled in 10-second buckets to avoid double counting.",
        extractor_type="Steps",
        healthsave_key="step_count",
        sort_order=10,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierActiveEnergyBurned",
        short_key="active-energy",
        category="Activity",
        display_name="Active Energy",
        unit="kcal",
        aggregation="sum",
        chart_type="bar_goal",
        description="Calories burned through movement and exercise above resting metabolic expenditure.",
        healthsave_key="active_energy",
        sort_order=20,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierBasalEnergyBurned",
        short_key="resting-energy",
        category="Activity",
        display_name="Resting Energy",
        unit="kcal",
        aggregation="sum",
        chart_type="bar",
        description="Estimated basal metabolic energy burned at rest.",
        extractor_type="BasalMetabolism",
        healthsave_key="resting_energy",
        sort_order=30,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierAppleExerciseTime",
        short_key="exercise-minutes",
        category="Activity",
        display_name="Exercise Minutes",
        unit="min",
        aggregation="sum",
        chart_type="bar_goal",
        description="Minutes of brisk activity meeting Apple Watch Exercise ring intensity thresholds.",
        healthsave_key="apple_exercise_time",
        sort_order=40,
    ),
    MetricDef(
        code="HKCategoryTypeIdentifierAppleStandHour",
        short_key="apple-stand-hour",
        category="Activity",
        display_name="Stand Hours",
        unit="hr",
        aggregation="count",
        chart_type="bar_goal",
        description="Hours per day with at least one minute of standing and moving (Apple Stand Ring).",
        sort_order=49,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierAppleStandTime",
        short_key="stand-minutes",
        category="Activity",
        display_name="Stand Time",
        unit="min",
        aggregation="sum",
        chart_type="bar",
        description="Total minutes spent standing and moving throughout each day.",
        healthsave_key="apple_stand_time",
        sort_order=50,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierDistanceWalkingRunning",
        short_key="walking-running-distance",
        category="Activity",
        display_name="Walking + Running Distance",
        unit="km",
        aggregation="sum",
        chart_type="bar",
        description="Daily distance covered on foot across walking and running activities.",
        healthsave_key="walking_running_distance",
        sort_order=60,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierDistanceCycling",
        short_key="cycling-distance",
        category="Activity",
        display_name="Cycling Distance",
        unit="km",
        aggregation="sum",
        chart_type="bar",
        description="Total cycling distance logged from outdoor rides and indoor smart trainers.",
        healthsave_key="cycling_distance",
        sort_order=70,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierDistanceSwimming",
        short_key="swimming-distance",
        category="Activity",
        display_name="Swimming Distance",
        unit="km",
        aggregation="sum",
        chart_type="bar",
        description="Pool and open-water swimming distance.",
        healthsave_key="swimming_distance",
        sort_order=80,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierFlightsClimbed",
        short_key="flights-climbed",
        category="Activity",
        display_name="Flights Climbed",
        unit="flights",
        aggregation="sum",
        chart_type="bar",
        description="Equivalent flights of stairs (~3 meters vertical gain per flight) climbed.",
        healthsave_key="flights_climbed",
        sort_order=90,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierCyclingFunctionalThresholdPower",
        short_key="cycling-ftp",
        category="Activity",
        display_name="Cycling FTP",
        unit="W",
        aggregation="mean",
        chart_type="line_baseline",
        description="Functional Threshold Power estimated by Apple Watch / power meter (watts).",
        extractor_type="CyclingFTP",
        healthsave_key="cycling_functional_threshold_power",
        sort_order=100,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierCyclingPower",
        short_key="cycling-power",
        category="Activity",
        display_name="Cycling Power",
        unit="W",
        aggregation="mean",
        chart_type="line",
        description="Instantaneous cycling power output in watts recorded during rides.",
        healthsave_key="cycling_power",
        sort_order=105,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierRunningPower",
        short_key="running-power",
        category="Activity",
        display_name="Running Power",
        unit="W",
        aggregation="mean",
        chart_type="line",
        description="Estimated mechanical power output during running workouts (watts).",
        extractor_type="RunningPower",
        healthsave_key="running_power",
        sort_order=110,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierRunningSpeed",
        short_key="running-speed",
        category="Activity",
        display_name="Running Speed",
        unit="km/h",
        aggregation="mean",
        chart_type="line",
        description="Running speed sampled across outdoor and treadmill runs.",
        healthsave_key="running_speed",
        sort_order=115,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierRunningStrideLength",
        short_key="running-stride-length",
        category="Activity",
        display_name="Running Stride Length",
        unit="m",
        aggregation="mean",
        chart_type="line",
        description="Average distance covered between consecutive foot strikes while running.",
        extractor_type="RunningStride",
        healthsave_key="running_stride_length",
        sort_order=120,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierRunningVerticalOscillation",
        short_key="vertical-oscillation",
        category="Activity",
        display_name="Running Vertical Oscillation",
        unit="cm",
        aggregation="mean",
        chart_type="line",
        description="Vertical bounce of your torso during running; lower values often reflect better economy.",
        extractor_type="VerticalOscillation",
        healthsave_key="running_vertical_oscillation",
        sort_order=130,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierRunningGroundContactTime",
        short_key="ground-contact-time",
        category="Activity",
        display_name="Ground Contact Time",
        unit="ms",
        aggregation="mean",
        chart_type="line",
        description="Duration in milliseconds your foot stays in contact with the ground per running step.",
        extractor_type="GroundContact",
        healthsave_key="running_ground_contact_time",
        sort_order=140,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierWorkoutEffortScore",
        short_key="workout-effort",
        category="Activity",
        display_name="Workout Effort Score",
        unit="RPE",
        aggregation="mean",
        chart_type="bar",
        description="Subjective 1–10 workout effort score logged on Apple Watch after training sessions.",
        extractor_type="WorkoutEffort",
        healthsave_key="workout_effort_score",
        sort_order=150,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierEstimatedWorkoutEffortScore",
        short_key="estimated-workout-effort",
        category="Activity",
        display_name="Estimated Workout Effort",
        unit="RPE",
        aggregation="mean",
        chart_type="bar",
        description="Algorithmically estimated 1–10 effort score when manual rating was not entered.",
        extractor_type="EstWorkoutEffort",
        healthsave_key="estimated_workout_effort_score",
        sort_order=160,
    ),

    # ── Body Measurements ──────────────────────────────────────────────────────
    MetricDef(
        code="HKQuantityTypeIdentifierBodyMass",
        short_key="weight",
        category="Body Measurements",
        display_name="Weight",
        unit="kg",
        aggregation="mean",
        chart_type="line_baseline",
        description="Body weight recorded from smart scales or manual entries.",
        extractor_type="Weight",
        healthsave_key="weight_body_mass",
        sort_order=10,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierBodyFatPercentage",
        short_key="body-fat",
        category="Body Measurements",
        display_name="Body Fat Percentage",
        unit="%",
        aggregation="mean",
        chart_type="line_baseline",
        description="Estimated percentage of total body mass composed of adipose tissue.",
        extractor_type="BodyFat",
        healthsave_key="body_fat_percentage",
        sort_order=20,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierLeanBodyMass",
        short_key="lean-body-mass",
        category="Body Measurements",
        display_name="Lean Body Mass",
        unit="kg",
        aggregation="mean",
        chart_type="line_baseline",
        description="Total body weight minus estimated fat mass.",
        extractor_type="LeanMass",
        healthsave_key="lean_body_mass",
        sort_order=30,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierBodyMassIndex",
        short_key="bmi",
        category="Body Measurements",
        display_name="Body Mass Index (BMI)",
        unit="kg/m²",
        aggregation="mean",
        chart_type="line",
        description="Weight in kilograms divided by height in meters squared.",
        extractor_type="BMI",
        healthsave_key="body_mass_index",
        sort_order=40,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierHeight",
        short_key="height",
        category="Body Measurements",
        display_name="Height",
        unit="cm",
        aggregation="latest",
        chart_type="line",
        description="Recorded stature.",
        healthsave_key="height",
        sort_order=50,
    ),

    # ── Mobility ───────────────────────────────────────────────────────────────
    MetricDef(
        code="HKQuantityTypeIdentifierWalkingAsymmetryPercentage",
        short_key="walking-asymmetry",
        category="Mobility",
        display_name="Walking Asymmetry",
        unit="%",
        aggregation="mean",
        chart_type="line_baseline",
        description=(
            "Percentage of steps where one leg spends longer in stance than the other. "
            "Thresholds: ≥3.0% CAUTION, ≥5.0% NO-GO for biomechanical injury risk."
        ),
        extractor_type="Asymmetry",
        healthsave_key="walking_asymmetry_percentage",
        sort_order=10,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierWalkingSpeed",
        short_key="walking-speed",
        category="Mobility",
        display_name="Walking Speed",
        unit="km/h",
        aggregation="mean",
        chart_type="line",
        description="Average flat-ground walking pace estimated by iPhone.",
        extractor_type="WalkingSpeed",
        healthsave_key="walking_speed",
        sort_order=20,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierWalkingDoubleSupportPercentage",
        short_key="walking-double-support",
        category="Mobility",
        display_name="Walking Double Support",
        unit="%",
        aggregation="mean",
        chart_type="line",
        description="Percentage of the gait cycle during which both feet are simultaneously on the ground.",
        extractor_type="DoubleSupport",
        healthsave_key="walking_double_support_percentage",
        sort_order=30,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierAppleWalkingSteadiness",
        short_key="walking-steadiness",
        category="Mobility",
        display_name="Walking Steadiness",
        unit="%",
        aggregation="mean",
        chart_type="line",
        description="iPhone gait stability score reflecting balance and symmetry.",
        extractor_type="WalkingSteadiness",
        healthsave_key="walking_steadiness",
        sort_order=40,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierWalkingStepLength",
        short_key="walking-step-length",
        category="Mobility",
        display_name="Walking Step Length",
        unit="cm",
        aggregation="mean",
        chart_type="line",
        description="Average stride length while walking.",
        healthsave_key="walking_step_length",
        sort_order=50,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierStairAscentSpeed",
        short_key="stair-ascent-speed",
        category="Mobility",
        display_name="Stair Ascent Speed",
        unit="m/s",
        aggregation="mean",
        chart_type="line",
        description="Vertical climbing speed measured while walking up stairs.",
        healthsave_key="stair_ascent_speed",
        sort_order=60,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierStairDescentSpeed",
        short_key="stair-descent-speed",
        category="Mobility",
        display_name="Stair Descent Speed",
        unit="m/s",
        aggregation="mean",
        chart_type="line",
        description="Vertical speed measured while walking down stairs.",
        healthsave_key="stair_descent_speed",
        sort_order=70,
    ),

    # ── Mental Wellbeing ───────────────────────────────────────────────────────
    MetricDef(
        code="HKQuantityTypeIdentifierTimeInDaylight",
        short_key="time-in-daylight",
        category="Mental Wellbeing",
        display_name="Time in Daylight",
        unit="min",
        aggregation="sum",
        chart_type="bar_goal",
        description="Minutes spent outdoors in natural daylight measured by the Apple Watch ambient light sensor.",
        extractor_type="DaylightMin",
        healthsave_key="time_in_daylight",
        sort_order=10,
    ),
    MetricDef(
        code="HKCategoryTypeIdentifierMindfulSession",
        short_key="mindful-minutes",
        category="Mental Wellbeing",
        display_name="Mindful Minutes",
        unit="min",
        aggregation="sum",
        chart_type="bar",
        description="Duration of breathwork and meditation sessions.",
        healthsave_key="mindful_minutes",
        sort_order=20,
    ),

    # ── Hearing ────────────────────────────────────────────────────────────────
    MetricDef(
        code="HKQuantityTypeIdentifierHeadphoneAudioExposure",
        short_key="headphone-audio",
        category="Hearing",
        display_name="Headphone Audio Levels",
        unit="dBASPL",
        aggregation="mean",
        chart_type="line",
        description="Sound level exposure (dBA) through connected headphones.",
        healthsave_key="headphone_audio_exposure",
        sort_order=10,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierEnvironmentalAudioExposure",
        short_key="environmental-sound",
        category="Hearing",
        display_name="Environmental Sound Levels",
        unit="dBASPL",
        aggregation="mean",
        chart_type="line",
        description="Ambient environmental sound pressure levels sampled by Apple Watch.",
        healthsave_key="environmental_audio_exposure",
        sort_order=20,
    ),

    # ── Nutrition ──────────────────────────────────────────────────────────────
    MetricDef(
        code="HKQuantityTypeIdentifierDietaryEnergyConsumed",
        short_key="dietary-energy",
        category="Nutrition",
        display_name="Dietary Energy",
        unit="kcal",
        aggregation="sum",
        chart_type="bar",
        description="Total daily calorie intake logged in Apple Health.",
        healthsave_key="dietary_energy",
        sort_order=10,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierDietaryProtein",
        short_key="protein",
        category="Nutrition",
        display_name="Protein",
        unit="g",
        aggregation="sum",
        chart_type="bar",
        description="Daily dietary protein intake in grams.",
        healthsave_key="protein",
        sort_order=20,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierDietaryCarbohydrates",
        short_key="carbohydrates",
        category="Nutrition",
        display_name="Carbohydrates",
        unit="g",
        aggregation="sum",
        chart_type="bar",
        description="Daily carbohydrate intake in grams.",
        healthsave_key="carbohydrates",
        sort_order=30,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierDietaryFatTotal",
        short_key="total-fat",
        category="Nutrition",
        display_name="Total Fat",
        unit="g",
        aggregation="sum",
        chart_type="bar",
        description="Daily dietary fat intake in grams.",
        healthsave_key="total_fat",
        sort_order=40,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierDietaryWater",
        short_key="water",
        category="Nutrition",
        display_name="Water",
        unit="mL",
        aggregation="sum",
        chart_type="bar",
        description="Daily water and fluid intake.",
        healthsave_key="water",
        sort_order=50,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierDietaryCaffeine",
        short_key="caffeine",
        category="Nutrition",
        display_name="Caffeine",
        unit="mg",
        aggregation="sum",
        chart_type="bar",
        description="Daily caffeine consumption in milligrams.",
        healthsave_key="caffeine",
        sort_order=60,
    ),

    # ── Additional Apple Health Metrics (curated from export.xml) ─────────────
    MetricDef(
        code="HKQuantityTypeIdentifierPhysicalEffort",
        short_key="physical-effort",
        category="Activity",
        display_name="Physical Effort",
        unit="kcal/hr·kg",
        aggregation="mean",
        chart_type="line",
        description="Estimated metabolic rate during physical activity relative to body weight (kcal/hr·kg).",
        sort_order=170,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierCyclingCadence",
        short_key="cycling-cadence",
        category="Activity",
        display_name="Cycling Cadence",
        unit="rpm",
        aggregation="mean",
        chart_type="line",
        description="Pedal revolution cadence in revolutions per minute recorded during cycling workouts.",
        sort_order=106,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierCyclingSpeed",
        short_key="cycling-speed",
        category="Activity",
        display_name="Cycling Speed",
        unit="km/h",
        aggregation="mean",
        chart_type="line",
        description="Instantaneous cycling speed sampled during indoor and outdoor rides.",
        sort_order=107,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierSwimmingStrokeCount",
        short_key="swimming-stroke-count",
        category="Activity",
        display_name="Swimming Stroke Count",
        unit="strokes",
        aggregation="sum",
        chart_type="bar",
        description="Total swim strokes logged during pool and open-water swimming sessions.",
        sort_order=85,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierEnvironmentalSoundReduction",
        short_key="environmental-sound-reduction",
        category="Hearing",
        display_name="Environmental Sound Reduction",
        unit="dBASPL",
        aggregation="mean",
        chart_type="line",
        description="Noise attenuation (dBA) provided by active noise cancellation headphones against ambient sound.",
        sort_order=30,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierBloodPressureSystolic",
        short_key="blood-pressure-systolic",
        category="Heart",
        display_name="Blood Pressure (Systolic)",
        unit="mmHg",
        aggregation="mean",
        chart_type="line",
        description="Upper arterial blood pressure reading during ventricular contraction (mmHg).",
        sort_order=70,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierBloodPressureDiastolic",
        short_key="blood-pressure-diastolic",
        category="Heart",
        display_name="Blood Pressure (Diastolic)",
        unit="mmHg",
        aggregation="mean",
        chart_type="line",
        description="Lower arterial blood pressure reading between heartbeats (mmHg).",
        sort_order=75,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierBodyTemperature",
        short_key="body-temperature",
        category="Body Measurements",
        display_name="Body Temperature",
        unit="°C",
        aggregation="mean",
        chart_type="line",
        description="Core or oral body temperature readings logged in Apple Health.",
        sort_order=60,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierSixMinuteWalkTestDistance",
        short_key="six-minute-walk-test-distance",
        category="Mobility",
        display_name="Six-Minute Walk Distance",
        unit="km",
        aggregation="mean",
        chart_type="line",
        description="Estimated distance walkable in six minutes as an indicator of functional mobility and aerobic capacity.",
        sort_order=80,
    ),
    MetricDef(
        code="HKQuantityTypeIdentifierNumberOfTimesFallen",
        short_key="number-of-times-fallen",
        category="Other Data",
        display_name="Number of Times Fallen",
        unit="count",
        aggregation="sum",
        chart_type="bar",
        description="Fall events detected by Apple Watch or logged in Apple Health.",
        sort_order=90,
    ),
    # ── Cycle Tracking ────────────────────────────────────────────────────────
    MetricDef(
        code="HKCategoryTypeIdentifierMenstrualFlow",
        short_key="menstrual-flow",
        extractor_type="MenstrualFlow",
        healthsave_key="menstrual_flow",
        category="Cycle Tracking",
        display_name="Menstrual Flow",
        unit="flow",
        aggregation="count",
        chart_type="bar",
        description="Logged menstrual flow events used for cycle-aware wrist temperature, HRV, and RHR baselines.",
        sort_order=10,
    ),
    MetricDef(
        code="HKCategoryTypeIdentifierOvulationTestResult",
        short_key="ovulation-test-result",
        extractor_type="OvulationTestResult",
        healthsave_key="ovulation_test_result",
        category="Cycle Tracking",
        display_name="Ovulation Test Result",
        unit="result",
        aggregation="count",
        chart_type="bar",
        description="Ovulation / LH surge test results used to refine the follicular-to-luteal phase transition.",
        sort_order=20,
    ),
    MetricDef(
        code="HKCategoryTypeIdentifierContraceptive",
        short_key="contraceptive",
        extractor_type="Contraceptive",
        healthsave_key="contraceptive",
        category="Cycle Tracking",
        display_name="Contraceptive",
        unit="type",
        aggregation="count",
        chart_type="bar",
        description="Hormonal contraceptive logs used to suppress natural ovulatory phase shifts in baseline calculations.",
        sort_order=30,
    ),
    MetricDef(
        code="HKCategoryTypeIdentifierPregnancy",
        short_key="pregnancy",
        extractor_type="Pregnancy",
        healthsave_key="pregnancy",
        category="Cycle Tracking",
        display_name="Pregnancy",
        unit="status",
        aggregation="count",
        chart_type="bar",
        description="Pregnancy logs used to fall back to standard rolling baselines instead of cycle phase baselines.",
        sort_order=40,
    ),
    MetricDef(
        code="HKCategoryTypeIdentifierLactation",
        short_key="lactation",
        extractor_type="Lactation",
        healthsave_key="lactation",
        category="Cycle Tracking",
        display_name="Lactation",
        unit="status",
        aggregation="count",
        chart_type="bar",
        description="Lactation logs used to fall back to standard rolling baselines instead of cycle phase baselines.",
        sort_order=50,
    ),
]


def _humanize_hk_code(code: str) -> str:
    clean = re.sub(r"^HK(Quantity|Category|Characteristic|Correlation|Data)Type(Identifier)?", "", code)
    clean = re.sub(r"^Apple", "Apple ", clean)
    words = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", clean)
    return re.sub(r"\s+", " ", words).strip() or code


def _slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug or "metric"


def infer_category(code: str) -> str:
    c = code.lower()
    if any(k in c for k in ("menstrual", "ovulation", "cervical", "basalbody", "pregnancy", "intermenstrual", "contraceptive", "lactation")):
        return "Cycle Tracking"
    if "medication" in c or "dose" in c:
        return "Medications"
    if any(k in c for k in ("symptom", "headache", "fatigue", "fever", "cough", "nausea", "chills")):
        return "Symptoms"
    if any(k in c for k in ("dietary", "water", "caffeine", "vitamin", "mineral")):
        return "Nutrition"
    if any(k in c for k in ("audio", "hearing", "sound")):
        return "Hearing"
    if any(k in c for k in ("heart", "vo2", "atrial", "electrocardiogram", "bloodpressure")):
        return "Heart"
    if any(k in c for k in ("respiratory", "oxygen", "inhaler", "forced", "peakexpiratory")):
        return "Respiratory"
    if "sleep" in c or "wristtemperature" in c:
        return "Sleep"
    if any(k in c for k in ("walking", "stair", "sixminute")):
        return "Mobility"
    if any(k in c for k in ("body", "weight", "height", "waist")):
        return "Body Measurements"
    if any(k in c for k in ("mindful", "daylight", "mood", "stateofmind")):
        return "Mental Wellbeing"
    if any(k in c for k in ("step", "energy", "distance", "exercise", "stand", "flight", "running", "cycling", "swimming", "workout", "effort")):
        return "Activity"
    return "Other Data"


def seed_catalog(conn: Any) -> None:
    """Idempotently upsert all curated catalog metrics."""
    sql = """
        INSERT INTO metric_catalog (
            code, short_key, extractor_type, healthsave_key, category,
            display_name, unit, aggregation, chart_type, description,
            methodology, is_derived, sort_order
        ) VALUES (
            $code, $short_key, $extractor_type, $healthsave_key, $category,
            $display_name, $unit, $aggregation, $chart_type, $description,
            $methodology, $is_derived, $sort_order
        )
        ON CONFLICT (code) DO UPDATE SET
            short_key = EXCLUDED.short_key,
            extractor_type = EXCLUDED.extractor_type,
            healthsave_key = EXCLUDED.healthsave_key,
            category = EXCLUDED.category,
            display_name = EXCLUDED.display_name,
            unit = EXCLUDED.unit,
            aggregation = EXCLUDED.aggregation,
            chart_type = EXCLUDED.chart_type,
            description = EXCLUDED.description,
            methodology = EXCLUDED.methodology,
            is_derived = EXCLUDED.is_derived,
            sort_order = EXCLUDED.sort_order
    """
    with conn.cursor() as cur:
        for m in METRICS_CATALOG:
            cur.execute(
                sql,
                {
                    "code": m.code,
                    "short_key": m.short_key,
                    "extractor_type": m.extractor_type,
                    "healthsave_key": m.healthsave_key,
                    "category": m.category,
                    "display_name": m.display_name,
                    "unit": m.unit,
                    "aggregation": m.aggregation,
                    "chart_type": m.chart_type,
                    "description": m.description,
                    "methodology": m.methodology,
                    "is_derived": m.is_derived,
                    "sort_order": m.sort_order,
                },
            )
    conn.commit()


def ensure_metrics_registered(
    conn: Any,
    discovered: dict[str, tuple[str, bool]],
) -> None:
    """
    Register any unseen HealthKit record types discovered during XML/JSON ingestion.
    `discovered` maps metric_code -> (unit, is_cumulative).
    """
    if not discovered:
        return

    existing_codes = {
        row["code"] if isinstance(row, dict) else row[0]
        for row in conn.execute("SELECT code FROM metric_catalog").fetchall()
    }
    existing_slugs = {
        row["short_key"] if isinstance(row, dict) else row[0]
        for row in conn.execute("SELECT short_key FROM metric_catalog").fetchall()
    }

    missing = {k: v for k, v in discovered.items() if k not in existing_codes}
    if not missing:
        return

    with conn.cursor() as cur:
        for code, (unit, is_cumulative) in missing.items():
            title = _humanize_hk_code(code)
            base_slug = _slugify(title)
            slug = base_slug
            suffix = 2
            while slug in existing_slugs:
                slug = f"{base_slug}-{suffix}"
                suffix += 1
            existing_slugs.add(slug)

            category = infer_category(code)
            if (
                code.startswith("HKCategoryTypeIdentifier")
                and code not in ("HKCategoryTypeIdentifierMindfulSession", "HKCategoryTypeIdentifierSleepAnalysis")
            ):
                agg = "count"
                chart_type = "bar"
            else:
                agg = "sum" if is_cumulative else "mean"
                chart_type = "bar" if is_cumulative else "line"
            resolved_unit = unit or ("events" if agg == "count" else "")
            cur.execute(
                """
                INSERT INTO metric_catalog (
                    code, short_key, category, display_name, unit,
                    aggregation, chart_type, description, is_derived, sort_order
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, FALSE, 500)
                ON CONFLICT (code) DO NOTHING
                """,
                (
                    code,
                    slug,
                    category,
                    title,
                    resolved_unit,
                    agg,
                    chart_type,
                    f"Apple HealthKit metric ({code}) imported from health records.",
                ),
            )
    conn.commit()
