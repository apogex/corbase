import type { AthleteConfig } from '../api/client'
import type { Lang } from '../i18n/translations'
import {
  raceGoalConfigToDraft,
  raceGoalDraftToConfig,
  validateRaceGoalDraft,
  type RaceGoalDraft,
} from './raceGoal'

export interface AthleteFormDraft {
  personal: {
    age: string
    gender: 'male' | 'female'
    hrv_baseline_days: string
    hrv_night_start: string
    hrv_night_end: string
    resting_hr_baseline_days: string
    rr_baseline_days: string
    rr_spike_threshold: string
    wrist_temp_baseline_days: string
    wrist_temp_spike_threshold: string
    deep_sleep_goal_min: string
    rem_sleep_goal_min: string
    total_sleep_goal_min: string
    max_safe_asymmetry: string
    max_hard_asymmetry: string
    max_hr: string
    daily_steps_goal: string
    runner_enabled: boolean
    marathon_goal: string
    calibration_factor: string
  }
  race_goal?: RaceGoalDraft
  reference_race: {
    date: string
    time: string
    distance_km: string
  }
  recovery_weights: {
    hrv: string
    sleep: string
    rhr: string
    stress: string
  }
  acwr: {
    acute_days: string
    chronic_days: string
    seed_days: string
    sweet_spot_low: string
    sweet_spot_high: string
    danger_threshold: string
    detraining_below: string
    target_acwr: string
    max_weekly_increase: string
    max_gap_fill_days: string
  }
  workout_intensity: Record<string, string>
  readiness_gate: {
    go_recovery_min: string
    caution_recovery_min: string
    low_days_nogo: string
    trend_window_days: string
    hrv_z_caution: string
  }
  run_vdot: {
    window_days: string
    min_runs: string
    min_distance_km: string
    min_duration_min: string
    calibration_factor: string
  }
  gap_lookback_days: string
}

/** Allow digits only while editing integer fields. */
export function sanitizeIntInput(raw: string): string {
  return raw.replace(/\D+/g, '')
}

/** Allow decimal numbers (converting comma to dot, single decimal separator). */
export function sanitizeDecimalInput(
  raw: string,
  allowNegative = false,
  maxDecimals?: number,
): string {
  let cleaned = raw.replace(/,/g, '.')
  cleaned = cleaned.replace(allowNegative ? /[^0-9.-]/g : /[^0-9.]/g, '')
  if (allowNegative) {
    const isNeg = cleaned.startsWith('-')
    cleaned = cleaned.replace(/-/g, '')
    if (isNeg) cleaned = `-${cleaned}`
  }
  const firstDot = cleaned.indexOf('.')
  if (firstDot !== -1) {
    let frac = cleaned.slice(firstDot + 1).replace(/\./g, '')
    if (maxDecimals !== undefined) {
      frac = frac.slice(0, Math.max(0, maxDecimals))
    }
    cleaned = `${cleaned.slice(0, firstDot + 1)}${frac}`
  }
  return cleaned
}

export interface StepNumericOptions {
  allowDecimal?: boolean
  allowNegative?: boolean
  min?: number
  max?: number
  maxDecimals?: number
  fallback?: number
  step?: number
}

/**
 * Increment or decrement a numeric string using either an explicit step
 * or an adaptive step derived from its precision:
 * - "2.25" -> step 0.01 ("2.26" / "2.24")
 * - "2.2"  -> step 0.1  ("2.3" / "2.1")
 * - "3"    -> step 1    ("4" / "2")
 */
export function stepNumericString(
  raw: string,
  delta: -1 | 1,
  options: StepNumericOptions = {},
): string {
  const {
    allowDecimal = false,
    allowNegative = false,
    min,
    max,
    maxDecimals = 2,
    fallback = 0,
    step: explicitStep,
  } = options

  const normalized = (raw || '').trim().replace(/,/g, '.')
  let decimals = 0
  if (allowDecimal) {
    const dotIdx = normalized.indexOf('.')
    if (dotIdx !== -1) {
      decimals = Math.min(maxDecimals, normalized.length - dotIdx - 1)
    }
    if (explicitStep !== undefined) {
      const stepStr = String(explicitStep)
      const stepDot = stepStr.indexOf('.')
      if (stepDot !== -1) {
        decimals = Math.max(decimals, Math.min(maxDecimals, stepStr.length - stepDot - 1))
      }
    }
  }
  const factor = 10 ** decimals
  const step = explicitStep !== undefined ? explicitStep : 1 / factor

  const parsed = Number(normalized)
  const base = normalized !== '' && Number.isFinite(parsed) ? parsed : fallback
  let next = base + delta * step
  if (!allowNegative && next < 0) next = 0
  if (min !== undefined && next < min) next = min
  if (max !== undefined && next > max) next = max

  const rounded = Math.round(next * factor) / factor
  const clean = Object.is(rounded, -0) ? 0 : rounded
  return decimals > 0 ? clean.toFixed(decimals) : String(Math.round(clean))
}

/** Parse H:MM:SS or MM:SS into string segments for TimeHMSInput. */
export function parseHMSParts(value: string): { h: string; m: string; s: string } {
  const cleaned = (value || '').trim()
  if (!cleaned) return { h: '', m: '', s: '' }
  const parts = cleaned.split(':')
  if (parts.length === 3) {
    return {
      h: parts[0].replace(/\D+/g, '').slice(0, 2),
      m: parts[1].replace(/\D+/g, '').slice(0, 2),
      s: parts[2].replace(/\D+/g, '').slice(0, 2),
    }
  }
  if (parts.length === 2) {
    return {
      h: '0',
      m: parts[0].replace(/\D+/g, '').slice(0, 2),
      s: parts[1].replace(/\D+/g, '').slice(0, 2),
    }
  }
  const digits = cleaned.replace(/\D+/g, '').slice(0, 6)
  if (digits.length === 0) return { h: '', m: '', s: '' }
  if (digits.length <= 2) return { h: digits, m: '', s: '' }
  if (digits.length <= 4) return { h: digits.slice(0, digits.length - 2), m: digits.slice(-2), s: '' }
  return {
    h: digits.slice(0, digits.length - 4),
    m: digits.slice(-4, -2),
    s: digits.slice(-2),
  }
}

/** Combine H, MM, SS segments back into a compact H:MM:SS string (or '' when empty). */
export function formatHMSParts(h: string, m: string, s: string): string {
  const hh = h.replace(/\D+/g, '').slice(0, 2)
  const mm = m.replace(/\D+/g, '').slice(0, 2)
  const ss = s.replace(/\D+/g, '').slice(0, 2)
  if (!hh && !mm && !ss) return ''
  return `${hh}:${mm}:${ss}`
}

/** Strictly constrain raw input to H:MM:SS structure (hours <= 2 digits, mm/ss <= 2 digits). */
export function sanitizeTimeInput(raw: string): string {
  const stripped = raw.replace(/[^0-9:]/g, '')
  if (!stripped) return ''
  if (stripped.includes(':')) {
    const segs = stripped.split(':').slice(0, 3)
    const clean = segs.map((seg, idx) => {
      const d = seg.replace(/\D+/g, '').slice(0, 2)
      if (idx > 0 && d.length === 2 && Number(d) > 59) return '59'
      return d
    })
    return clean.join(':')
  }
  const digits = stripped.replace(/\D+/g, '').slice(0, 6)
  if (digits.length <= 2) return digits
  if (digits.length <= 4) {
    const h = digits.slice(0, digits.length - 2)
    const m = digits.slice(-2)
    return `${h}:${Number(m) > 59 ? '59' : m}`
  }
  const h = digits.slice(0, digits.length - 4)
  const m = digits.slice(-4, -2)
  const s = digits.slice(-2)
  return `${h}:${Number(m) > 59 ? '59' : m}:${Number(s) > 59 ? '59' : s}`
}

/** Tanaka formula: max HR = 208 - 0.7 * age. */
export function tanakaMaxHr(age: number): number {
  return Math.round(208 - 0.7 * age)
}

/** Validate H:MM:SS or MM:SS (minutes/seconds under 60, total > 0). */
export function validateTimeHMS(raw: string): boolean {
  const s = raw.trim()
  if (!/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) return false
  const parts = s.split(':').map((p) => Number(p))
  if (parts.some((p) => !Number.isFinite(p))) return false
  if (parts.length === 3) {
    const [h, m, sec] = parts
    return m < 60 && sec < 60 && h * 3600 + m * 60 + sec > 0
  }
  const [m, sec] = parts
  return sec < 60 && m * 60 + sec > 0
}

export function configToDraft(cfg: AthleteConfig): AthleteFormDraft {
  const intensity: Record<string, string> = {}
  for (const [k, v] of Object.entries(cfg.workout_intensity)) {
    intensity[k] = String(v)
  }
  const goal = cfg.personal.marathon_goal ? cfg.personal.marathon_goal.trim() : ''
  const raceGoalDraft = raceGoalConfigToDraft(cfg.race_goal, goal || null)
  return {
    personal: {
      age: String(cfg.personal.age),
      gender: cfg.personal.gender,
      hrv_baseline_days: String(cfg.personal.hrv_baseline_days),
      hrv_night_start: String(cfg.personal.hrv_night_hours[0]),
      hrv_night_end: String(cfg.personal.hrv_night_hours[1]),
      resting_hr_baseline_days: String(cfg.personal.resting_hr_baseline_days),
      rr_baseline_days: String(cfg.personal.rr_baseline_days),
      rr_spike_threshold: String(cfg.personal.rr_spike_threshold),
      wrist_temp_baseline_days: String(cfg.personal.wrist_temp_baseline_days),
      wrist_temp_spike_threshold: String(cfg.personal.wrist_temp_spike_threshold),
      deep_sleep_goal_min: String(cfg.personal.deep_sleep_goal_min),
      rem_sleep_goal_min: String(cfg.personal.rem_sleep_goal_min),
      total_sleep_goal_min: String(cfg.personal.total_sleep_goal_min),
      max_safe_asymmetry: String(cfg.personal.max_safe_asymmetry),
      max_hard_asymmetry: String(cfg.personal.max_hard_asymmetry),
      max_hr: String(cfg.personal.max_hr),
      daily_steps_goal: String(cfg.personal.daily_steps_goal ?? 10000),
      runner_enabled: Boolean(goal),
      marathon_goal: goal,
      calibration_factor: String(cfg.personal.calibration_factor),
    },
    race_goal: raceGoalDraft,
    reference_race: {
      date: cfg.reference_race?.date ?? '',
      time: cfg.reference_race?.time ?? '',
      distance_km: String(cfg.reference_race?.distance_km ?? 42.195),
    },
    recovery_weights: {
      hrv: String(cfg.recovery_weights.hrv),
      sleep: String(cfg.recovery_weights.sleep),
      rhr: String(cfg.recovery_weights.rhr),
      stress: String(cfg.recovery_weights.stress),
    },
    acwr: {
      acute_days: String(cfg.acwr.acute_days),
      chronic_days: String(cfg.acwr.chronic_days),
      seed_days: String(cfg.acwr.seed_days),
      sweet_spot_low: String(cfg.acwr.sweet_spot_low),
      sweet_spot_high: String(cfg.acwr.sweet_spot_high),
      danger_threshold: String(cfg.acwr.danger_threshold),
      detraining_below: String(cfg.acwr.detraining_below),
      target_acwr: String(cfg.acwr.target_acwr),
      max_weekly_increase: String(cfg.acwr.max_weekly_increase),
      max_gap_fill_days: String(cfg.acwr.max_gap_fill_days),
    },
    workout_intensity: intensity,
    readiness_gate: {
      go_recovery_min: String(cfg.readiness_gate.go_recovery_min),
      caution_recovery_min: String(cfg.readiness_gate.caution_recovery_min),
      low_days_nogo: String(cfg.readiness_gate.low_days_nogo),
      trend_window_days: String(cfg.readiness_gate.trend_window_days),
      hrv_z_caution: String(cfg.readiness_gate.hrv_z_caution),
    },
    run_vdot: {
      window_days: String(cfg.run_vdot.window_days),
      min_runs: String(cfg.run_vdot.min_runs),
      min_distance_km: String(cfg.run_vdot.min_distance_km),
      min_duration_min: String(cfg.run_vdot.min_duration_min),
      calibration_factor: String(cfg.run_vdot.calibration_factor),
    },
    gap_lookback_days: String(cfg.gap_lookback_days),
  }
}

export function draftToConfig(draft: AthleteFormDraft): AthleteConfig {
  const intensity: Record<string, number> = {}
  for (const [k, v] of Object.entries(draft.workout_intensity)) {
    intensity[k] = Number(v)
  }
  const hasRaceDate = Boolean(draft.reference_race.date.trim())
  const raceTime = draft.reference_race.time.trim()
  const hasStructuredGoal = draft.race_goal !== undefined
  const raceGoalCfg = hasStructuredGoal ? raceGoalDraftToConfig(draft.race_goal!) : undefined
  const marathonGoal = hasStructuredGoal
    ? raceGoalCfg?.kind === 'run_marathon'
      ? raceGoalCfg.target_time ?? null
      : null
    : draft.personal.runner_enabled
      ? draft.personal.marathon_goal.trim() || null
      : null
  return {
    personal: {
      age: Number(draft.personal.age),
      gender: draft.personal.gender,
      hrv_baseline_days: Number(draft.personal.hrv_baseline_days),
      hrv_night_hours: [Number(draft.personal.hrv_night_start), Number(draft.personal.hrv_night_end)],
      resting_hr_baseline_days: Number(draft.personal.resting_hr_baseline_days),
      rr_baseline_days: Number(draft.personal.rr_baseline_days),
      rr_spike_threshold: Number(draft.personal.rr_spike_threshold),
      wrist_temp_baseline_days: Number(draft.personal.wrist_temp_baseline_days),
      wrist_temp_spike_threshold: Number(draft.personal.wrist_temp_spike_threshold),
      deep_sleep_goal_min: Number(draft.personal.deep_sleep_goal_min),
      rem_sleep_goal_min: Number(draft.personal.rem_sleep_goal_min),
      total_sleep_goal_min: Number(draft.personal.total_sleep_goal_min),
      max_safe_asymmetry: Number(draft.personal.max_safe_asymmetry),
      max_hard_asymmetry: Number(draft.personal.max_hard_asymmetry),
      max_hr: Number(draft.personal.max_hr),
      daily_steps_goal: Number(String(draft.personal.daily_steps_goal ?? '10000').replace(/[\s,]+/g, '')) || 10000,
      marathon_goal: marathonGoal,
      calibration_factor: Number(draft.personal.calibration_factor),
    },
    ...(hasStructuredGoal ? { race_goal: raceGoalCfg } : {}),
    reference_race: hasRaceDate
      ? {
          date: draft.reference_race.date.trim(),
          time: raceTime || null,
          distance_km: Number(draft.reference_race.distance_km) || 42.195,
        }
      : null,
    recovery_weights: {
      hrv: Number(draft.recovery_weights.hrv),
      sleep: Number(draft.recovery_weights.sleep),
      rhr: Number(draft.recovery_weights.rhr),
      stress: Number(draft.recovery_weights.stress),
    },
    acwr: {
      acute_days: Number(draft.acwr.acute_days),
      chronic_days: Number(draft.acwr.chronic_days),
      seed_days: Number(draft.acwr.seed_days),
      sweet_spot_low: Number(draft.acwr.sweet_spot_low),
      sweet_spot_high: Number(draft.acwr.sweet_spot_high),
      danger_threshold: Number(draft.acwr.danger_threshold),
      detraining_below: Number(draft.acwr.detraining_below),
      target_acwr: Number(draft.acwr.target_acwr),
      max_weekly_increase: Number(draft.acwr.max_weekly_increase),
      max_gap_fill_days: Number(draft.acwr.max_gap_fill_days),
    },
    workout_intensity: intensity,
    readiness_gate: {
      go_recovery_min: Number(draft.readiness_gate.go_recovery_min),
      caution_recovery_min: Number(draft.readiness_gate.caution_recovery_min),
      low_days_nogo: Number(draft.readiness_gate.low_days_nogo),
      trend_window_days: Number(draft.readiness_gate.trend_window_days),
      hrv_z_caution: Number(draft.readiness_gate.hrv_z_caution),
    },
    run_vdot: {
      window_days: Number(draft.run_vdot.window_days),
      min_runs: Number(draft.run_vdot.min_runs),
      min_distance_km: Number(draft.run_vdot.min_distance_km),
      min_duration_min: Number(draft.run_vdot.min_duration_min),
      calibration_factor: Number(draft.run_vdot.calibration_factor),
    },
    gap_lookback_days: Number(draft.gap_lookback_days),
  }
}

function parseFinite(raw: string): number | null {
  const s = raw.trim()
  if (s === '' || s === '-' || s === '.' || s === '-.') return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/** Validate athlete draft fields and return human-friendly errors keyed by field id. */
export function validateAthleteDraft(draft: AthleteFormDraft, lang: Lang): Record<string, string> {
  const errors: Record<string, string> = {}
  const ru = lang === 'ru'

  const checkInt = (key: string, raw: string, min: number, max: number) => {
    const n = parseFinite(raw)
    if (n === null || !Number.isInteger(n) || n < min || n > max) {
      errors[key] = ru ? `Целое число от ${min} до ${max}` : `Whole number from ${min} to ${max}`
    }
  }

  const checkFloat = (
    key: string,
    raw: string,
    min: number,
    max: number,
    minExclusive = false,
  ) => {
    const n = parseFinite(raw)
    const badMin = n === null || (minExclusive ? n <= min : n < min)
    if (n === null || badMin || n > max) {
      const bound = minExclusive ? `> ${min}` : `${min}`
      errors[key] = ru ? `Число от ${bound} до ${max}` : `Number from ${bound} to ${max}`
    }
  }

  // Basic tab
  checkInt('personal.age', draft.personal.age, 10, 110)
  checkInt('personal.max_hr', draft.personal.max_hr, 120, 230)
  checkInt('personal.total_sleep_goal_min', draft.personal.total_sleep_goal_min, 180, 720)
  checkInt('personal.deep_sleep_goal_min', draft.personal.deep_sleep_goal_min, 10, 300)
  checkInt('personal.rem_sleep_goal_min', draft.personal.rem_sleep_goal_min, 10, 300)
  checkInt(
    'personal.daily_steps_goal',
    String(draft.personal.daily_steps_goal ?? '').replace(/[\s,]+/g, ''),
    1000,
    50000,
  )

  if (draft.race_goal?.enabled) {
    Object.assign(errors, validateRaceGoalDraft(draft.race_goal, lang))
  } else if (draft.personal.runner_enabled) {
    const mg = draft.personal.marathon_goal.trim()
    if (!mg) {
      errors['personal.marathon_goal'] = ru
        ? 'Укажите время в формате Ч:ММ:СС (например, 3:30:00) или выключите цель'
        : 'Enter H:MM:SS (e.g. 3:30:00) or turn off the marathon goal'
    } else if (!validateTimeHMS(mg)) {
      errors['personal.marathon_goal'] = ru
        ? 'Неверный формат. Используйте Ч:ММ:СС (минуты и секунды меньше 60)'
        : 'Invalid format. Use H:MM:SS with minutes and seconds under 60'
    }
  }

  // Advanced tab - Reference Race & Calibration
  const raceTime = draft.reference_race.time.trim()
  if (raceTime && !validateTimeHMS(raceTime)) {
    errors['reference_race.time'] = ru
      ? 'Используйте Ч:ММ:СС (минуты и секунды меньше 60)'
      : 'Use H:MM:SS with minutes and seconds under 60'
  }
  if (draft.reference_race.date.trim() || raceTime) {
    checkFloat('reference_race.distance_km', draft.reference_race.distance_km, 1.0, 300.0, true)
  }
  checkFloat('personal.calibration_factor', draft.personal.calibration_factor, 0.5, 2.0, true)

  // Advanced tab - Recovery Weights
  checkFloat('recovery_weights.hrv', draft.recovery_weights.hrv, 0, 1)
  checkFloat('recovery_weights.sleep', draft.recovery_weights.sleep, 0, 1)
  checkFloat('recovery_weights.rhr', draft.recovery_weights.rhr, 0, 1)
  checkFloat('recovery_weights.stress', draft.recovery_weights.stress, 0, 1)
  const wSum =
    (parseFinite(draft.recovery_weights.hrv) ?? NaN) +
    (parseFinite(draft.recovery_weights.sleep) ?? NaN) +
    (parseFinite(draft.recovery_weights.rhr) ?? NaN) +
    (parseFinite(draft.recovery_weights.stress) ?? NaN)
  if (Number.isFinite(wSum) && Math.abs(wSum - 1.0) > 0.01) {
    errors['recovery_weights.sum'] = ru
      ? `Сумма весов должна быть 1.00 (сейчас ${wSum.toFixed(2)})`
      : `Weights must sum to 1.00 (currently ${wSum.toFixed(2)})`
  }

  // Advanced tab - Baselines & Vitals
  checkInt('personal.hrv_baseline_days', draft.personal.hrv_baseline_days, 7, 365)
  checkInt('personal.hrv_night_start', draft.personal.hrv_night_start, 0, 23)
  checkInt('personal.hrv_night_end', draft.personal.hrv_night_end, 0, 23)
  checkInt('personal.resting_hr_baseline_days', draft.personal.resting_hr_baseline_days, 7, 365)
  checkInt('gap_lookback_days', draft.gap_lookback_days, 7, 365)
  checkInt('personal.rr_baseline_days', draft.personal.rr_baseline_days, 3, 180)
  checkFloat('personal.rr_spike_threshold', draft.personal.rr_spike_threshold, 0.1, 10.0, true)
  checkInt('personal.wrist_temp_baseline_days', draft.personal.wrist_temp_baseline_days, 7, 365)
  checkFloat('personal.wrist_temp_spike_threshold', draft.personal.wrist_temp_spike_threshold, 0.05, 5.0, true)
  checkFloat('personal.max_safe_asymmetry', draft.personal.max_safe_asymmetry, 0.1, 25.0, true)
  checkFloat('personal.max_hard_asymmetry', draft.personal.max_hard_asymmetry, 0.1, 35.0, true)
  const asymSafe = parseFinite(draft.personal.max_safe_asymmetry)
  const asymHard = parseFinite(draft.personal.max_hard_asymmetry)
  if (asymSafe !== null && asymHard !== null && asymSafe >= asymHard) {
    errors['personal.max_safe_asymmetry'] = ru
      ? 'Порог внимания должен быть ниже порога «СТОП»'
      : 'Caution threshold must be lower than NO-GO threshold'
  }

  // Advanced tab - ACWR
  checkInt('acwr.acute_days', draft.acwr.acute_days, 2, 30)
  checkInt('acwr.chronic_days', draft.acwr.chronic_days, 14, 120)
  checkInt('acwr.seed_days', draft.acwr.seed_days, 7, 90)
  checkFloat('acwr.sweet_spot_low', draft.acwr.sweet_spot_low, 0.1, 1.99, true)
  checkFloat('acwr.sweet_spot_high', draft.acwr.sweet_spot_high, 0.5, 2.99, true)
  checkFloat('acwr.danger_threshold', draft.acwr.danger_threshold, 0.8, 3.99, true)
  checkFloat('acwr.detraining_below', draft.acwr.detraining_below, 0.0, 1.49)
  checkFloat('acwr.target_acwr', draft.acwr.target_acwr, 0.5, 1.99, true)
  checkFloat('acwr.max_weekly_increase', draft.acwr.max_weekly_increase, 0.0, 1.0, true)
  checkInt('acwr.max_gap_fill_days', draft.acwr.max_gap_fill_days, 0, 60)
  const ssLow = parseFinite(draft.acwr.sweet_spot_low)
  const ssHigh = parseFinite(draft.acwr.sweet_spot_high)
  const danger = parseFinite(draft.acwr.danger_threshold)
  if (ssLow !== null && ssHigh !== null && danger !== null && !(ssLow < ssHigh && ssHigh < danger)) {
    errors['acwr.sweet_spot_low'] = ru
      ? 'Должно выполняться: низ < верх < опасный порог'
      : 'Must satisfy: low < high < danger threshold'
  }

  // Advanced tab - Readiness Gate & Run-VDOT
  checkFloat('readiness_gate.go_recovery_min', draft.readiness_gate.go_recovery_min, 0, 100)
  checkFloat('readiness_gate.caution_recovery_min', draft.readiness_gate.caution_recovery_min, 0, 100)
  const goMin = parseFinite(draft.readiness_gate.go_recovery_min)
  const cautMin = parseFinite(draft.readiness_gate.caution_recovery_min)
  if (goMin !== null && cautMin !== null && cautMin >= goMin) {
    const goWord = draft.personal.gender === 'female' ? 'ГОТОВА' : 'ГОТОВ'
    errors['readiness_gate.caution_recovery_min'] = ru
      ? `Порог «ОСТОРОЖНО» должен быть ниже порога «${goWord}»`
      : 'CAUTION threshold must be lower than GO'
  }
  checkInt('readiness_gate.low_days_nogo', draft.readiness_gate.low_days_nogo, 1, 14)
  checkInt('readiness_gate.trend_window_days', draft.readiness_gate.trend_window_days, 1, 14)
  checkFloat('readiness_gate.hrv_z_caution', draft.readiness_gate.hrv_z_caution, -4.0, 2.0)

  checkInt('run_vdot.window_days', draft.run_vdot.window_days, 7, 180)
  checkInt('run_vdot.min_runs', draft.run_vdot.min_runs, 1, 30)
  checkFloat('run_vdot.min_distance_km', draft.run_vdot.min_distance_km, 0.5, 42.2)
  checkFloat('run_vdot.min_duration_min', draft.run_vdot.min_duration_min, 5.0, 240.0)
  checkFloat('run_vdot.calibration_factor', draft.run_vdot.calibration_factor, 0.5, 2.0, true)

  for (const [k, v] of Object.entries(draft.workout_intensity)) {
    checkFloat(`workout_intensity.${k}`, v, 0.1, 5.0)
  }

  return errors
}

export const BASIC_FIELD_PREFIXES = [
  'personal.age',
  'personal.max_hr',
  'personal.total_sleep_goal_min',
  'personal.deep_sleep_goal_min',
  'personal.rem_sleep_goal_min',
  'personal.daily_steps_goal',
  'personal.marathon_goal',
  'race_goal.distance_km',
  'race_goal.target_time',
  'race_goal.weekly_hours_target',
  'race_goal.race_date',
]

export function countTabErrors(errors: Record<string, string>): { basic: number; advanced: number } {
  let basic = 0
  let advanced = 0
  for (const key of Object.keys(errors)) {
    if (BASIC_FIELD_PREFIXES.includes(key)) {
      basic += 1
    } else {
      advanced += 1
    }
  }
  return { basic, advanced }
}

/** Convert FastAPI 422 JSON validation errors into a short, readable message. */
export function formatBackendValidationError(err: unknown, lang: Lang): string {
  const ru = lang === 'ru'
  const raw = err instanceof Error ? err.message : String(err)
  try {
    const parsed = JSON.parse(raw) as { detail?: unknown }
    if (typeof parsed.detail === 'string') {
      return parsed.detail
    }
    if (Array.isArray(parsed.detail) && parsed.detail.length > 0) {
      const messages = parsed.detail.slice(0, 3).map((item) => {
        const entry = item as { loc?: (string | number)[]; msg?: string }
        const field = entry.loc
          ? entry.loc.filter((part) => part !== 'body' && part !== 'config').join('.')
          : ''
        const msg = (entry.msg ?? '').replace(/^Value error,\s*/i, '')
        if (field.includes('marathon_goal')) {
          return ru
            ? 'Цель марафона: используйте формат Ч:ММ:СС (например, 3:30:00) или оставьте поле пустым.'
            : 'Marathon goal: use H:MM:SS (e.g. 3:30:00) or leave it empty.'
        }
        return field ? `${field}: ${msg}` : msg
      })
      return messages.join(' ')
    }
  } catch {
    // Plain text error - fall through
  }
  return raw || (ru ? 'Не удалось сохранить настройки.' : 'Failed to save configuration.')
}
