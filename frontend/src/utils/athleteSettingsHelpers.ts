import type { Lang } from '../i18n/translations'
import { KM_TO_MI, MI_TO_KM, type DistanceUnit, type TempUnit } from './units'
import type { AthleteFormDraft } from './athleteValidation'

export type ExpertSectionKey = 'recovery' | 'load' | 'baselines' | 'running' | 'intensity'
export type BasicCardKey = 'profile' | 'goals' | 'race_goal'
export type RecoveryWeightPresetId = 'balanced' | 'sleep' | 'load' | 'custom'

export const EXPERT_SECTION_KEYS: ExpertSectionKey[] = [
  'recovery',
  'load',
  'baselines',
  'running',
  'intensity',
]

export const DEFAULT_ATHLETE_VALUES = {
  personal: {
    hrv_baseline_days: '60',
    hrv_night_start: '22',
    hrv_night_end: '9',
    resting_hr_baseline_days: '30',
    rr_baseline_days: '14',
    rr_spike_threshold: '1.5',
    wrist_temp_baseline_days: '30',
    wrist_temp_spike_threshold: '0.5',
    max_safe_asymmetry: '3',
    max_hard_asymmetry: '5',
    calibration_factor: '1',
    daily_steps_goal: '10000',
  },
  gap_lookback_days: '90',
  recovery_weights: {
    hrv: '0.45',
    rhr: '0.3',
    sleep: '0.25',
    stress: '0',
  },
  readiness_gate: {
    go_recovery_min: '45',
    caution_recovery_min: '35',
    low_days_nogo: '3',
    trend_window_days: '4',
    hrv_z_caution: '-0.5',
  },
  acwr: {
    acute_days: '7',
    chronic_days: '42',
    seed_days: '28',
    sweet_spot_low: '0.8',
    sweet_spot_high: '1.3',
    danger_threshold: '1.5',
    detraining_below: '0.5',
    target_acwr: '1.1',
    max_weekly_increase: '0.15',
    max_gap_fill_days: '14',
  },
  run_vdot: {
    window_days: '42',
    min_runs: '3',
    min_distance_km: '3',
    min_duration_min: '15',
    calibration_factor: '1',
  },
  workout_intensity: {
    HKWorkoutActivityTypeRunning: '2',
    HKWorkoutActivityTypeCycling: '1.3',
    HKWorkoutActivityTypeWalking: '0.7',
    HKWorkoutActivityTypeTraditionalStrengthTraining: '1.2',
    HKWorkoutActivityTypeFunctionalStrengthTraining: '1.3',
    HKWorkoutActivityTypeHighIntensityIntervalTraining: '2.5',
    HKWorkoutActivityTypeYoga: '0.5',
    HKWorkoutActivityTypeSwimming: '1.5',
    HKWorkoutActivityTypeOther: '1',
    default: '1',
  } as Record<string, string>,
}

export interface HeartRateZone {
  zone: 1 | 2 | 3 | 4 | 5
  labelEn: string
  labelRu: string
  rangeLabel: string
  minBpm: number | null
  maxBpm: number | null
  colorClass: string
  textClass: string
}

/**
 * 5-zone HR model matching backend/app/analytics/engine/zones.py:
 * _ZONE_UPPER = [0.60, 0.70, 0.80, 0.90]
 */
export function computeHeartRateZones(maxHr: number): HeartRateZone[] {
  const safeMax = Number.isFinite(maxHr) ? Math.round(maxHr) : 185
  const z1Max = Math.floor(safeMax * 0.6)
  const z2Min = z1Max + 1
  const z2Max = Math.floor(safeMax * 0.7)
  const z3Min = z2Max + 1
  const z3Max = Math.floor(safeMax * 0.8)
  const z4Min = z3Max + 1
  const z4Max = Math.floor(safeMax * 0.9)
  const z5Min = z4Max + 1

  return [
    {
      zone: 1,
      labelEn: 'Recovery',
      labelRu: 'Восстановление',
      rangeLabel: `< ${z2Min}`,
      minBpm: null,
      maxBpm: z1Max,
      colorClass: 'bg-ink-muted/80',
      textClass: 'text-secondary',
    },
    {
      zone: 2,
      labelEn: 'Aerobic',
      labelRu: 'Аэробная',
      rangeLabel: `${z2Min}-${z2Max}`,
      minBpm: z2Min,
      maxBpm: z2Max,
      colorClass: 'bg-sky-400/90',
      textClass: 'text-sky-400',
    },
    {
      zone: 3,
      labelEn: 'Tempo',
      labelRu: 'Темповая',
      rangeLabel: `${z3Min}-${z3Max}`,
      minBpm: z3Min,
      maxBpm: z3Max,
      colorClass: 'bg-emerald-400/90',
      textClass: 'text-emerald-400',
    },
    {
      zone: 4,
      labelEn: 'Threshold',
      labelRu: 'Пороговая',
      rangeLabel: `${z4Min}-${z4Max}`,
      minBpm: z4Min,
      maxBpm: z4Max,
      colorClass: 'bg-amber-400/90',
      textClass: 'text-amber-400',
    },
    {
      zone: 5,
      labelEn: 'Maximum',
      labelRu: 'Максимум',
      rangeLabel: `${z5Min}+`,
      minBpm: z5Min,
      maxBpm: safeMax,
      colorClass: 'bg-rose-400/90',
      textClass: 'text-rose-400',
    },
  ]
}

export interface RecoveryWeightsPct {
  hrv: number
  rhr: number
  sleep: number
  stress: number
}

export const RECOVERY_WEIGHT_PRESETS: Record<Exclude<RecoveryWeightPresetId, 'custom'>, RecoveryWeightsPct> = {
  balanced: { hrv: 45, rhr: 30, sleep: 25, stress: 0 },
  sleep: { hrv: 30, rhr: 25, sleep: 45, stress: 0 },
  load: { hrv: 40, rhr: 25, sleep: 20, stress: 15 },
}

export function detectRecoveryWeightPreset(weights: RecoveryWeightsPct): RecoveryWeightPresetId {
  for (const [id, preset] of Object.entries(RECOVERY_WEIGHT_PRESETS) as [
    Exclude<RecoveryWeightPresetId, 'custom'>,
    RecoveryWeightsPct,
  ][]) {
    if (
      Math.round(weights.hrv) === preset.hrv &&
      Math.round(weights.rhr) === preset.rhr &&
      Math.round(weights.sleep) === preset.sleep &&
      Math.round(weights.stress) === preset.stress
    ) {
      return id
    }
  }
  return 'custom'
}

/** Normalize integer percentages so they sum to exactly 100. */
export function normalizeRecoveryWeights(weights: RecoveryWeightsPct): RecoveryWeightsPct {
  const keys: (keyof RecoveryWeightsPct)[] = ['hrv', 'rhr', 'sleep', 'stress']
  const clamped = keys.map((k) => Math.max(0, Number.isFinite(weights[k]) ? weights[k] : 0))
  const total = clamped.reduce((a, b) => a + b, 0)
  if (total <= 0) {
    return { ...RECOVERY_WEIGHT_PRESETS.balanced }
  }
  const exact = clamped.map((v) => (v / total) * 100)
  const floored = exact.map((v) => Math.floor(v))
  let remainder = 100 - floored.reduce((a, b) => a + b, 0)
  const order = exact
    .map((v, i) => ({ i, frac: v - floored[i] }))
    .sort((a, b) => b.frac - a.frac)
  for (let k = 0; k < remainder; k++) {
    floored[order[k % order.length].i] += 1
  }
  return {
    hrv: floored[0],
    rhr: floored[1],
    sleep: floored[2],
    stress: floored[3],
  }
}

export function recommendedSleepStages(totalMin: number): { deep: number; rem: number } {
  const safe = Number.isFinite(totalMin) && totalMin > 0 ? totalMin : 480
  const deep = Math.min(300, Math.max(10, Math.round((safe * 0.15) / 5) * 5))
  const rem = Math.min(300, Math.max(10, Math.round((safe * 0.20) / 5) * 5))
  return { deep, rem }
}

/** Format integer step goal string with locale-appropriate thousands separators. */
export function formatStepsWithSeparators(raw: string, lang: Lang): string {
  const digits = String(raw ?? '').replace(/\D+/g, '')
  if (!digits) return ''
  const sep = lang === 'ru' ? ' ' : ','
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, sep)
}

export function sanitizeStepsInput(raw: string): string {
  return String(raw ?? '').replace(/\D+/g, '')
}

/** Linear temperature DELTA conversion (strictly NO +32 offset). */
export function tempDeltaCtoDisplay(deltaC: number, unit: TempUnit): number {
  return unit === '°F' ? deltaC * (9 / 5) : deltaC
}

export function tempDeltaDisplayToC(deltaDisplay: number, unit: TempUnit): number {
  return unit === '°F' ? deltaDisplay * (5 / 9) : deltaDisplay
}

export function distKmToDisplay(km: number, unit: DistanceUnit): number {
  return unit === 'mi' ? km * KM_TO_MI : km
}

export function distDisplayToKm(val: number, unit: DistanceUnit): number {
  return unit === 'mi' ? val * MI_TO_KM : val
}

function sameNumStr(a: string | undefined, b: string | undefined): boolean {
  const sa = String(a ?? '').trim()
  const sb = String(b ?? '').trim()
  if (sa === sb) return true
  if (sa === '' || sb === '') return false
  const na = Number(sa)
  const nb = Number(sb)
  if (Number.isFinite(na) && Number.isFinite(nb)) {
    return Math.abs(na - nb) < 1e-6
  }
  return false
}

/**
 * Determine whether saving the draft requires running the ~75s analytics recompute.
 * Changing ONLY personal.daily_steps_goal applies immediately without history recompute.
 */
export function requiresAnalyticsRecompute(
  original: AthleteFormDraft,
  draft: AthleteFormDraft,
): boolean {
  const origNorm = {
    ...original,
    personal: { ...original.personal, daily_steps_goal: draft.personal.daily_steps_goal },
  }
  return JSON.stringify(origNorm) !== JSON.stringify(draft)
}

export function isBasicCardDirty(
  original: AthleteFormDraft | null,
  draft: AthleteFormDraft,
  card: BasicCardKey,
): boolean {
  if (!original) return false
  if (card === 'profile') {
    return (
      !sameNumStr(original.personal.age, draft.personal.age) ||
      original.personal.gender !== draft.personal.gender ||
      !sameNumStr(original.personal.max_hr, draft.personal.max_hr)
    )
  }
  if (card === 'goals') {
    return (
      !sameNumStr(original.personal.total_sleep_goal_min, draft.personal.total_sleep_goal_min) ||
      !sameNumStr(original.personal.deep_sleep_goal_min, draft.personal.deep_sleep_goal_min) ||
      !sameNumStr(original.personal.rem_sleep_goal_min, draft.personal.rem_sleep_goal_min) ||
      sanitizeStepsInput(original.personal.daily_steps_goal) !==
        sanitizeStepsInput(draft.personal.daily_steps_goal)
    )
  }
  return JSON.stringify(original.race_goal ?? null) !== JSON.stringify(draft.race_goal ?? null)
}

export function isExpertSectionCustomized(
  draft: AthleteFormDraft,
  section: ExpertSectionKey,
): boolean {
  const d = DEFAULT_ATHLETE_VALUES
  switch (section) {
    case 'recovery':
      return (
        !sameNumStr(draft.recovery_weights.hrv, d.recovery_weights.hrv) ||
        !sameNumStr(draft.recovery_weights.rhr, d.recovery_weights.rhr) ||
        !sameNumStr(draft.recovery_weights.sleep, d.recovery_weights.sleep) ||
        !sameNumStr(draft.recovery_weights.stress, d.recovery_weights.stress) ||
        !sameNumStr(draft.readiness_gate.go_recovery_min, d.readiness_gate.go_recovery_min) ||
        !sameNumStr(draft.readiness_gate.caution_recovery_min, d.readiness_gate.caution_recovery_min) ||
        !sameNumStr(draft.readiness_gate.low_days_nogo, d.readiness_gate.low_days_nogo) ||
        !sameNumStr(draft.readiness_gate.trend_window_days, d.readiness_gate.trend_window_days) ||
        !sameNumStr(draft.readiness_gate.hrv_z_caution, d.readiness_gate.hrv_z_caution)
      )
    case 'load':
      return (
        !sameNumStr(draft.acwr.acute_days, d.acwr.acute_days) ||
        !sameNumStr(draft.acwr.chronic_days, d.acwr.chronic_days) ||
        !sameNumStr(draft.acwr.seed_days, d.acwr.seed_days) ||
        !sameNumStr(draft.acwr.sweet_spot_low, d.acwr.sweet_spot_low) ||
        !sameNumStr(draft.acwr.sweet_spot_high, d.acwr.sweet_spot_high) ||
        !sameNumStr(draft.acwr.danger_threshold, d.acwr.danger_threshold) ||
        !sameNumStr(draft.acwr.detraining_below, d.acwr.detraining_below) ||
        !sameNumStr(draft.acwr.target_acwr, d.acwr.target_acwr) ||
        !sameNumStr(draft.acwr.max_weekly_increase, d.acwr.max_weekly_increase) ||
        !sameNumStr(draft.acwr.max_gap_fill_days, d.acwr.max_gap_fill_days)
      )
    case 'baselines':
      return (
        !sameNumStr(draft.personal.hrv_baseline_days, d.personal.hrv_baseline_days) ||
        !sameNumStr(draft.personal.hrv_night_start, d.personal.hrv_night_start) ||
        !sameNumStr(draft.personal.hrv_night_end, d.personal.hrv_night_end) ||
        !sameNumStr(draft.personal.resting_hr_baseline_days, d.personal.resting_hr_baseline_days) ||
        !sameNumStr(draft.gap_lookback_days, d.gap_lookback_days) ||
        !sameNumStr(draft.personal.rr_baseline_days, d.personal.rr_baseline_days) ||
        !sameNumStr(draft.personal.rr_spike_threshold, d.personal.rr_spike_threshold) ||
        !sameNumStr(draft.personal.wrist_temp_baseline_days, d.personal.wrist_temp_baseline_days) ||
        !sameNumStr(draft.personal.wrist_temp_spike_threshold, d.personal.wrist_temp_spike_threshold) ||
        !sameNumStr(draft.personal.max_safe_asymmetry, d.personal.max_safe_asymmetry) ||
        !sameNumStr(draft.personal.max_hard_asymmetry, d.personal.max_hard_asymmetry)
      )
    case 'running':
      return (
        !sameNumStr(draft.personal.calibration_factor, d.personal.calibration_factor) ||
        !sameNumStr(draft.run_vdot.window_days, d.run_vdot.window_days) ||
        !sameNumStr(draft.run_vdot.min_runs, d.run_vdot.min_runs) ||
        !sameNumStr(draft.run_vdot.min_distance_km, d.run_vdot.min_distance_km) ||
        !sameNumStr(draft.run_vdot.min_duration_min, d.run_vdot.min_duration_min) ||
        !sameNumStr(draft.run_vdot.calibration_factor, d.run_vdot.calibration_factor)
      )
    case 'intensity':
      return Object.entries(draft.workout_intensity).some(
        ([k, v]) => !sameNumStr(v, d.workout_intensity[k] ?? '1'),
      )
  }
}

export function isExpertSectionDirty(
  original: AthleteFormDraft | null,
  draft: AthleteFormDraft,
  section: ExpertSectionKey,
): boolean {
  if (!original) return false
  switch (section) {
    case 'recovery':
      return (
        JSON.stringify(original.recovery_weights) !== JSON.stringify(draft.recovery_weights) ||
        JSON.stringify(original.readiness_gate) !== JSON.stringify(draft.readiness_gate)
      )
    case 'load':
      return JSON.stringify(original.acwr) !== JSON.stringify(draft.acwr)
    case 'baselines':
      return (
        original.personal.hrv_baseline_days !== draft.personal.hrv_baseline_days ||
        original.personal.hrv_night_start !== draft.personal.hrv_night_start ||
        original.personal.hrv_night_end !== draft.personal.hrv_night_end ||
        original.personal.resting_hr_baseline_days !== draft.personal.resting_hr_baseline_days ||
        original.gap_lookback_days !== draft.gap_lookback_days ||
        original.personal.rr_baseline_days !== draft.personal.rr_baseline_days ||
        original.personal.rr_spike_threshold !== draft.personal.rr_spike_threshold ||
        original.personal.wrist_temp_baseline_days !== draft.personal.wrist_temp_baseline_days ||
        original.personal.wrist_temp_spike_threshold !== draft.personal.wrist_temp_spike_threshold ||
        original.personal.max_safe_asymmetry !== draft.personal.max_safe_asymmetry ||
        original.personal.max_hard_asymmetry !== draft.personal.max_hard_asymmetry
      )
    case 'running':
      return (
        JSON.stringify(original.reference_race) !== JSON.stringify(draft.reference_race) ||
        original.personal.calibration_factor !== draft.personal.calibration_factor ||
        JSON.stringify(original.run_vdot) !== JSON.stringify(draft.run_vdot)
      )
    case 'intensity':
      return JSON.stringify(original.workout_intensity) !== JSON.stringify(draft.workout_intensity)
  }
}

export function resetExpertSection(
  draft: AthleteFormDraft,
  section: ExpertSectionKey,
): AthleteFormDraft {
  const d = DEFAULT_ATHLETE_VALUES
  switch (section) {
    case 'recovery':
      return {
        ...draft,
        recovery_weights: { ...d.recovery_weights },
        readiness_gate: { ...d.readiness_gate },
      }
    case 'load':
      return {
        ...draft,
        acwr: { ...d.acwr },
      }
    case 'baselines':
      return {
        ...draft,
        gap_lookback_days: d.gap_lookback_days,
        personal: {
          ...draft.personal,
          hrv_baseline_days: d.personal.hrv_baseline_days,
          hrv_night_start: d.personal.hrv_night_start,
          hrv_night_end: d.personal.hrv_night_end,
          resting_hr_baseline_days: d.personal.resting_hr_baseline_days,
          rr_baseline_days: d.personal.rr_baseline_days,
          rr_spike_threshold: d.personal.rr_spike_threshold,
          wrist_temp_baseline_days: d.personal.wrist_temp_baseline_days,
          wrist_temp_spike_threshold: d.personal.wrist_temp_spike_threshold,
          max_safe_asymmetry: d.personal.max_safe_asymmetry,
          max_hard_asymmetry: d.personal.max_hard_asymmetry,
        },
      }
    case 'running':
      return {
        ...draft,
        personal: { ...draft.personal, calibration_factor: d.personal.calibration_factor },
        run_vdot: { ...d.run_vdot },
      }
    case 'intensity': {
      const nextIntensity: Record<string, string> = {}
      for (const k of Object.keys(draft.workout_intensity)) {
        nextIntensity[k] = d.workout_intensity[k] ?? '1'
      }
      return { ...draft, workout_intensity: nextIntensity }
    }
  }
}

export function countExpertSectionErrors(
  errors: Record<string, string>,
  section: ExpertSectionKey,
): number {
  const keys = Object.keys(errors)
  switch (section) {
    case 'recovery':
      return keys.filter((k) => k.startsWith('recovery_weights.') || k.startsWith('readiness_gate.')).length
    case 'load':
      return keys.filter((k) => k.startsWith('acwr.')).length
    case 'baselines':
      return keys.filter(
        (k) =>
          k === 'gap_lookback_days' ||
          k === 'personal.hrv_baseline_days' ||
          k === 'personal.hrv_night_start' ||
          k === 'personal.hrv_night_end' ||
          k === 'personal.resting_hr_baseline_days' ||
          k === 'personal.rr_baseline_days' ||
          k === 'personal.rr_spike_threshold' ||
          k === 'personal.wrist_temp_baseline_days' ||
          k === 'personal.wrist_temp_spike_threshold' ||
          k === 'personal.max_safe_asymmetry' ||
          k === 'personal.max_hard_asymmetry',
      ).length
    case 'running':
      return keys.filter(
        (k) =>
          k.startsWith('reference_race.') ||
          k.startsWith('run_vdot.') ||
          k === 'personal.calibration_factor',
      ).length
    case 'intensity':
      return keys.filter((k) => k.startsWith('workout_intensity.')).length
  }
}

const WORKOUT_INTENSITY_LABELS: Record<string, { en: string; ru: string }> = {
  HKWorkoutActivityTypeRunning: { en: 'Running', ru: 'Бег' },
  HKWorkoutActivityTypeCycling: { en: 'Cycling', ru: 'Велоспорт' },
  HKWorkoutActivityTypeWalking: { en: 'Walking', ru: 'Ходьба' },
  HKWorkoutActivityTypeTraditionalStrengthTraining: { en: 'Strength training', ru: 'Силовая тренировка' },
  HKWorkoutActivityTypeFunctionalStrengthTraining: { en: 'Functional strength', ru: 'Функциональная тренировка' },
  HKWorkoutActivityTypeHighIntensityIntervalTraining: { en: 'High-intensity intervals', ru: 'Интервальная тренировка' },
  HKWorkoutActivityTypeYoga: { en: 'Yoga', ru: 'Йога' },
  HKWorkoutActivityTypeSwimming: { en: 'Swimming', ru: 'Плавание' },
  HKWorkoutActivityTypeHiking: { en: 'Hiking', ru: 'Хайкинг' },
  HKWorkoutActivityTypeRowing: { en: 'Rowing', ru: 'Гребля' },
  HKWorkoutActivityTypeOther: { en: 'Other workout', ru: 'Другая тренировка' },
  default: { en: 'Default fallback', ru: 'По умолчанию' },
}

export function formatWorkoutIntensityLabel(key: string, lang: Lang): string {
  const mapped = WORKOUT_INTENSITY_LABELS[key]
  if (mapped) return mapped[lang]
  return key
    .replace(/^HKWorkoutActivityType/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
}
