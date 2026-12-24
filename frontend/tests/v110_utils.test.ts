import test from 'node:test'
import assert from 'node:assert/strict'
import {
  configToDraft,
  countTabErrors,
  draftToConfig,
  formatBackendValidationError,
  formatHMSParts,
  parseHMSParts,
  sanitizeDecimalInput,
  sanitizeIntInput,
  sanitizeTimeInput,
  stepNumericString,
  tanakaMaxHr,
  validateAthleteDraft,
  validateTimeHMS,
} from '../src/utils/athleteValidation'
import type { AthleteConfig } from '../src/api/client'
import {
  addWidget,
  getDefaultSummaryLayout,
  hideWidget,
  moveWidgetInGroup,
  moveWidgetToGroupEnd,
  reorderWidgets,
  sanitizeSummaryLayout,
} from '../src/utils/summaryLayout'
import {
  evaluateMarathonGoalCelebration,
  parseDurationToSeconds,
} from '../src/utils/marathonCelebration'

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
  assert.equal(sanitizeDecimalInput('2.256', false, 2), '2.25')
  assert.equal(stepNumericString('2.25', 1, { allowDecimal: true }), '2.26')
  assert.equal(stepNumericString('2.25', -1, { allowDecimal: true }), '2.24')
  assert.equal(stepNumericString('2.2', 1, { allowDecimal: true }), '2.3')
  assert.equal(stepNumericString('2.2', -1, { allowDecimal: true }), '2.1')
  assert.equal(stepNumericString('3', 1, { allowDecimal: true }), '4')
  assert.equal(stepNumericString('3', -1, { allowDecimal: true }), '2')
  assert.equal(stepNumericString('-0.5', 1, { allowDecimal: true, allowNegative: true }), '-0.4')
  assert.equal(stepNumericString('-0.5', -1, { allowDecimal: true, allowNegative: true }), '-0.6')
  assert.equal(stepNumericString('10', -1, { min: 10, max: 110 }), '10')
  assert.equal(stepNumericString('110', 1, { min: 10, max: 110 }), '110')
  assert.equal(sanitizeTimeInput('3a:30:00xyz'), '3:30:00')
  assert.equal(sanitizeTimeInput('31231231'), '31:23:12')
  assert.equal(sanitizeTimeInput('3:99:88'), '3:59:59')
  assert.deepEqual(parseHMSParts('3:30:00'), { h: '3', m: '30', s: '00' })
  assert.deepEqual(parseHMSParts('45:10'), { h: '0', m: '45', s: '10' })
  assert.equal(formatHMSParts('3', '30', '00'), '3:30:00')
  assert.equal(formatHMSParts('', '', ''), '')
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

test('summary layout defaults preserve TRIMP budget for non-runners and swap marathon for sleep_rhythm', () => {
  const runner = getDefaultSummaryLayout(true)
  assert.deepEqual(runner.hero, ['recovery', 'budget', 'marathon'])
  assert.equal(runner.show_workouts, true)

  const health = getDefaultSummaryLayout(false)
  assert.deepEqual(health.hero, ['recovery', 'budget', 'sleep_rhythm'])
  assert.equal(health.show_workouts, true)
})

test('summary layout reorder, move, hide, add, and sanitize work cleanly', () => {
  const base = getDefaultSummaryLayout(true)

  const moved = moveWidgetInGroup(base, 'hero', 'marathon', -1)
  assert.deepEqual(moved.hero, ['recovery', 'marathon', 'budget'])

  const reordered = reorderWidgets(base, 'hero', 'marathon', 'kpi', 'hrv')
  assert.deepEqual(reordered.hero, ['recovery', 'budget'])
  assert.equal(reordered.kpi[0], 'marathon')

  const hidden = hideWidget(base, 'marathon')
  assert.ok(!hidden.hero.includes('marathon'))

  const added = addWidget(hidden, 'blood_pressure')
  assert.deepEqual(added.extra, ['blood_pressure'])
  // Adding an already-visible widget is a no-op
  assert.deepEqual(addWidget(added, 'blood_pressure').extra, ['blood_pressure'])

  const sanitized = sanitizeSummaryLayout({
    hero: ['recovery', 'recovery', 'bogus' as never],
    kpi: ['hrv'],
    extra: ['sleep_rhythm'],
    show_workouts: false,
  })
  assert.deepEqual(sanitized, {
    hero: ['recovery'],
    kpi: ['hrv'],
    extra: ['sleep_rhythm'],
    show_workouts: false,
  })

  // Adding or dragging a 4th widget into hero bumps the overflow card to the front of kpi
  const fourthAdded = addWidget(base, 'blood_pressure', 'hero')
  assert.equal(fourthAdded.hero.length, 3)
  assert.deepEqual(fourthAdded.hero, ['recovery', 'budget', 'marathon'])
  assert.equal(fourthAdded.kpi[0], 'blood_pressure')

  const draggedIntoFullHero = reorderWidgets(base, 'kpi', 'hrv', 'hero', 'budget')
  assert.equal(draggedIntoFullHero.hero.length, 3)
  assert.deepEqual(draggedIntoFullHero.hero, ['recovery', 'hrv', 'budget'])
  assert.equal(draggedIntoFullHero.kpi[0], 'marathon')

  // moveWidgetToGroupEnd appends to end of own or target group and enforces hero cap
  const movedEndSame = moveWidgetToGroupEnd(base, 'kpi', 'hrv', 'kpi')
  assert.equal(movedEndSame.kpi[movedEndSame.kpi.length - 1], 'hrv')
  assert.equal(moveWidgetToGroupEnd(movedEndSame, 'kpi', 'hrv', 'kpi'), movedEndSame)

  const movedEndExtra = moveWidgetToGroupEnd(base, 'kpi', 'vo2max', 'extra')
  assert.deepEqual(movedEndExtra.extra, ['vo2max'])
  assert.ok(!movedEndExtra.kpi.includes('vo2max'))

  const movedEndFullHero = moveWidgetToGroupEnd(base, 'kpi', 'sleep', 'hero')
  assert.equal(movedEndFullHero.hero.length, 3)
  assert.equal(movedEndFullHero.kpi[0], 'sleep')
})

test('parseDurationToSeconds and evaluateMarathonGoalCelebration handle ambitious and sub-2h goals', () => {
  assert.equal(parseDurationToSeconds('3:30:00'), 12600)
  assert.equal(parseDurationToSeconds('1:59:59'), 7199)
  assert.equal(parseDurationToSeconds('45:10'), 2710)
  assert.equal(parseDurationToSeconds('0:00:00'), null)
  assert.equal(parseDurationToSeconds('3:60:00'), null)
  assert.equal(parseDurationToSeconds(''), null)
  assert.equal(parseDurationToSeconds(null), null)

  assert.equal(evaluateMarathonGoalCelebration('3:30:00', '3:15:00'), 'ambitious')
  assert.equal(evaluateMarathonGoalCelebration('3:30:00', '3:30:00'), null)
  assert.equal(evaluateMarathonGoalCelebration('3:30:00', '3:45:00'), null)
  assert.equal(evaluateMarathonGoalCelebration('3:30:00', null), null)
  assert.equal(evaluateMarathonGoalCelebration(null, '3:30:00'), null)
  assert.equal(evaluateMarathonGoalCelebration('3:30:00', '1:59:59'), 'joker')
  assert.equal(evaluateMarathonGoalCelebration(null, '1:45:00'), 'joker')
  assert.equal(evaluateMarathonGoalCelebration('1:55:00', '1:55:00'), null)
  assert.equal(evaluateMarathonGoalCelebration('2:00:00', '2:00:00'), null)
  assert.equal(evaluateMarathonGoalCelebration('2:30:00', '2:00:00'), 'ambitious')
})
