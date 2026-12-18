import test from 'node:test'
import assert from 'node:assert/strict'
import {
  configToDraft,
  countTabErrors,
  draftToConfig,
  formatBackendValidationError,
  sanitizeDecimalInput,
  sanitizeIntInput,
  sanitizeTimeInput,
  tanakaMaxHr,
  validateAthleteDraft,
  validateTimeHMS,
} from '../src/utils/athleteValidation'
import type { AthleteConfig } from '../src/api/client'

function makeBaseConfig(overrides?: Partial<AthleteConfig['personal']>): AthleteConfig {
  return {
    personal: {
      age: 35,
      gender: 'male',
      hrv_baseline_days: 60,
      hrv_night_hours: [22, 9],
      resting_hr_baseline_days: 30,
      rr_baseline_days: 14,
      rr_spike_threshold: 1.5,
      wrist_temp_baseline_days: 30,
      wrist_temp_spike_threshold: 0.5,
      deep_sleep_goal_min: 60,
      rem_sleep_goal_min: 90,
      total_sleep_goal_min: 480,
      max_safe_asymmetry: 3.0,
      max_hard_asymmetry: 5.0,
      max_hr: 185,
      marathon_goal: '3:30:00',
      calibration_factor: 1.0,
      ...overrides,
    },
    reference_race: null,
    recovery_weights: { hrv: 0.45, rhr: 0.3, sleep: 0.25, stress: 0.0 },
    acwr: {
      acute_days: 7,
      chronic_days: 42,
      seed_days: 28,
      sweet_spot_low: 0.8,
      sweet_spot_high: 1.3,
      danger_threshold: 1.5,
      detraining_below: 0.5,
      target_acwr: 1.1,
      max_weekly_increase: 0.15,
      max_gap_fill_days: 14,
    },
    workout_intensity: { default: 1.0 },
    readiness_gate: {
      go_recovery_min: 45,
      caution_recovery_min: 35,
      low_days_nogo: 3,
      trend_window_days: 4,
      hrv_z_caution: -0.5,
    },
    run_vdot: {
      window_days: 42,
      min_runs: 3,
      min_distance_km: 3.0,
      min_duration_min: 15,
      calibration_factor: 1.0,
    },
    gap_lookback_days: 90,
  }
}

test('input sanitizers strip invalid characters cleanly', () => {
  assert.equal(sanitizeIntInput('18a5b'), '185')
  assert.equal(sanitizeDecimalInput('1,25.5x'), '1.255')
  assert.equal(sanitizeDecimalInput('-0.5', true), '-0.5')
  assert.equal(sanitizeDecimalInput('-0.5', false), '0.5')
  assert.equal(sanitizeTimeInput('3a:30:00xyz'), '3:30:00')
  assert.equal(tanakaMaxHr(35), 184)
})

test('validateTimeHMS checks format and minute/second bounds', () => {
  assert.equal(validateTimeHMS('3:30:00'), true)
  assert.equal(validateTimeHMS('45:10'), true)
  assert.equal(validateTimeHMS('3:60:00'), false)
  assert.equal(validateTimeHMS('0:00:00'), false)
  assert.equal(validateTimeHMS('abc'), false)
})

test('non-runner draft serializes marathon_goal as null and passes validation', () => {
  const draft = configToDraft(makeBaseConfig({ marathon_goal: null }))
  assert.equal(draft.personal.runner_enabled, false)
  assert.deepEqual(validateAthleteDraft(draft, 'ru'), {})
  assert.equal(draftToConfig(draft).personal.marathon_goal, null)

  draft.personal.runner_enabled = true
  draft.personal.marathon_goal = '3:75:00'
  const errs = validateAthleteDraft(draft, 'en')
  assert.ok(errs['personal.marathon_goal'])
  assert.deepEqual(countTabErrors(errs), { basic: 1, advanced: 0 })
})

test('formatBackendValidationError formats FastAPI 422 payload into readable text', () => {
  const raw = JSON.stringify({
    detail: [
      {
        loc: ['body', 'config', 'personal', 'marathon_goal'],
        msg: 'Value error, invalid format',
      },
    ],
  })
  const msgRu = formatBackendValidationError(new Error(raw), 'ru')
  assert.ok(msgRu.includes('Ч:ММ:СС'))
  const msgEn = formatBackendValidationError(new Error(raw), 'en')
  assert.ok(msgEn.includes('H:MM:SS'))
})
