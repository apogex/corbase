import assert from 'node:assert/strict'
import test from 'node:test'
import {
  computeHeartRateZones,
  detectRecoveryWeightPreset,
  formatStepsWithSeparators,
  isExpertSectionCustomized,
  normalizeRecoveryWeights,
  recommendedSleepStages,
  requiresAnalyticsRecompute,
  resetExpertSection,
  sanitizeStepsInput,
  tempDeltaCtoDisplay,
  tempDeltaDisplayToC,
} from '../src/utils/athleteSettingsHelpers'
import {
  configToDraft,
  draftToConfig,
  stepNumericString,
  validateAthleteDraft,
} from '../src/utils/athleteValidation'
import type { AthleteConfig } from '../src/api/client'

function makeSampleConfig(): AthleteConfig {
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
      max_safe_asymmetry: 3,
      max_hard_asymmetry: 5,
      max_hr: 190,
      daily_steps_goal: 10000,
      marathon_goal: null,
      calibration_factor: 1,
    },
    race_goal: null,
    reference_race: null,
    recovery_weights: { hrv: 0.45, rhr: 0.3, sleep: 0.25, stress: 0 },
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
    workout_intensity: {
      HKWorkoutActivityTypeRunning: 2,
      default: 1,
    },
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
      min_distance_km: 3,
      min_duration_min: 15,
      calibration_factor: 1,
    },
    gap_lookback_days: 90,
  }
}

test('computeHeartRateZones matches backend 5-zone model (zones.py)', () => {
  const zones = computeHeartRateZones(190)
  assert.equal(zones.length, 5)
  assert.equal(zones[0].rangeLabel, '< 115') // floor(190*0.6)=114 -> < 115
  assert.equal(zones[1].rangeLabel, '115-133') // floor(190*0.7)=133
  assert.equal(zones[2].rangeLabel, '134-152') // floor(190*0.8)=152
  assert.equal(zones[3].rangeLabel, '153-171') // floor(190*0.9)=171
  assert.equal(zones[4].rangeLabel, '172+')
})

test('requiresAnalyticsRecompute returns false only when daily_steps_goal changes', () => {
  const base = configToDraft(makeSampleConfig())
  const stepsOnly = {
    ...base,
    personal: { ...base.personal, daily_steps_goal: '12000' },
  }
  assert.equal(requiresAnalyticsRecompute(base, stepsOnly), false)

  const hrChanged = {
    ...base,
    personal: { ...base.personal, max_hr: '188' },
  }
  assert.equal(requiresAnalyticsRecompute(base, hrChanged), true)

  const sleepChanged = {
    ...base,
    personal: { ...base.personal, total_sleep_goal_min: '450' },
  }
  assert.equal(requiresAnalyticsRecompute(base, sleepChanged), true)
})

test('isExpertSectionCustomized and resetExpertSection work accurately', () => {
  const base = configToDraft(makeSampleConfig())
  assert.equal(isExpertSectionCustomized(base, 'recovery'), false)
  assert.equal(isExpertSectionCustomized(base, 'load'), false)
  assert.equal(isExpertSectionCustomized(base, 'baselines'), false)
  assert.equal(isExpertSectionCustomized(base, 'running'), false)
  assert.equal(isExpertSectionCustomized(base, 'intensity'), false)

  const customLoad = {
    ...base,
    acwr: { ...base.acwr, target_acwr: '1.2' },
  }
  assert.equal(isExpertSectionCustomized(customLoad, 'load'), true)
  const resetLoad = resetExpertSection(customLoad, 'load')
  assert.equal(isExpertSectionCustomized(resetLoad, 'load'), false)
  assert.equal(resetLoad.acwr.target_acwr, '1.1')
})

test('recovery weight presets and normalization sum to exactly 100%', () => {
  assert.equal(
    detectRecoveryWeightPreset({ hrv: 45, rhr: 30, sleep: 25, stress: 0 }),
    'balanced',
  )
  assert.equal(
    detectRecoveryWeightPreset({ hrv: 30, rhr: 25, sleep: 45, stress: 0 }),
    'sleep',
  )
  assert.equal(
    detectRecoveryWeightPreset({ hrv: 40, rhr: 25, sleep: 20, stress: 15 }),
    'load',
  )
  assert.equal(
    detectRecoveryWeightPreset({ hrv: 50, rhr: 20, sleep: 20, stress: 10 }),
    'custom',
  )

  const norm = normalizeRecoveryWeights({ hrv: 33, rhr: 33, sleep: 33, stress: 0 })
  assert.equal(norm.hrv + norm.rhr + norm.sleep + norm.stress, 100)
})

test('temperature delta conversion is strictly linear (no +32 offset)', () => {
  assert.ok(Math.abs(tempDeltaCtoDisplay(0.5, '°F') - 0.9) < 1e-6)
  assert.ok(Math.abs(tempDeltaDisplayToC(0.9, '°F') - 0.5) < 1e-6)
  assert.equal(tempDeltaCtoDisplay(0.5, '°C'), 0.5)
  assert.equal(tempDeltaDisplayToC(0.5, '°C'), 0.5)
})

test('daily_steps_goal formatting, sanitization, round-trip, and validation', () => {
  assert.equal(formatStepsWithSeparators('10000', 'ru'), '10 000')
  assert.equal(formatStepsWithSeparators('10000', 'en'), '10,000')
  assert.equal(sanitizeStepsInput('12 500'), '12500')
  assert.equal(sanitizeStepsInput('12,500'), '12500')

  const base = configToDraft(makeSampleConfig())
  assert.equal(draftToConfig(base).personal.daily_steps_goal, 10000)

  const lowSteps = { ...base, personal: { ...base.personal, daily_steps_goal: '500' } }
  assert.ok(validateAthleteDraft(lowSteps, 'en')['personal.daily_steps_goal'])

  const highSteps = { ...base, personal: { ...base.personal, daily_steps_goal: '60000' } }
  assert.ok(validateAthleteDraft(highSteps, 'ru')['personal.daily_steps_goal'])

  const validSteps = { ...base, personal: { ...base.personal, daily_steps_goal: '12500' } }
  assert.equal(validateAthleteDraft(validSteps, 'en')['personal.daily_steps_goal'], undefined)
})

test('stepNumericString honors explicit step and recommendedSleepStages rounds to 5 min', () => {
  assert.equal(stepNumericString('45', 1, { step: 5, min: 0, max: 100 }), '50')
  assert.equal(stepNumericString('10000', -1, { step: 500, min: 1000, max: 50000 }), '9500')
  assert.equal(
    stepNumericString('0.8', 1, { allowDecimal: true, step: 0.05, min: 0.1, max: 2 }),
    '0.85',
  )

  const stages = recommendedSleepStages(450)
  assert.equal(stages.deep % 5, 0)
  assert.equal(stages.rem % 5, 0)
  assert.equal(stages.deep, 70) // 450 * 0.15 = 67.5 -> 70
  assert.equal(stages.rem, 90) // 450 * 0.20 = 90
})

test('recoveryTooltipNote interpolation replaces all placeholders and reference_race does not mark running customized', async () => {
  const { translations } = await import('../src/i18n/translations')
  for (const lang of ['en', 'ru'] as const) {
    const rendered = translations[lang].recoveryTooltipNote
      .replaceAll('{caution}', '35')
      .replaceAll('{go}', '45')
    assert.ok(!rendered.includes('{') && !rendered.includes('}'), `Unreplaced placeholder in ${lang}: ${rendered}`)
    assert.ok(rendered.includes('35') && rendered.includes('45'))
  }

  const withRace = configToDraft(makeSampleConfig())
  withRace.reference_race = { date: '2026-09-27', time: '3:14:40', distance_km: '42.195' }
  assert.equal(isExpertSectionCustomized(withRace, 'running'), false)

  const withCustomVdot = {
    ...withRace,
    run_vdot: { ...withRace.run_vdot, min_runs: '5' },
  }
  assert.equal(isExpertSectionCustomized(withCustomVdot, 'running'), true)
  const reset = resetExpertSection(withCustomVdot, 'running')
  assert.equal(isExpertSectionCustomized(reset, 'running'), false)
  assert.equal(reset.reference_race.date, '2026-09-27')
})
