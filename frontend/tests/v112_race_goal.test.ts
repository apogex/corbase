import assert from 'node:assert/strict'
import test from 'node:test'
import {
  formatPaceMinPerKm,
  getRaceGoalKindLabel,
  isRunVdotKind,
  isUltraRunGoal,
  raceGoalConfigToDraft,
  raceGoalDraftToConfig,
  validateRaceGoalDraft,
} from '../src/utils/raceGoal'
import { buildPresetDashboards } from '../src/utils/summaryLayout'

test('unified custom_event toggles cleanly between run_vdot and event_readiness', () => {
  assert.equal(isRunVdotKind('custom_event', '15'), true)
  assert.equal(isUltraRunGoal('custom_event', '15'), false)

  assert.equal(isRunVdotKind('custom_event', '42.2'), true)
  assert.equal(isUltraRunGoal('custom_event', '42.2'), false)

  assert.equal(isRunVdotKind('custom_event', '50'), false)
  assert.equal(isUltraRunGoal('custom_event', '50'), true)

  assert.equal(isRunVdotKind('custom_event', ''), false)
  assert.equal(isUltraRunGoal('custom_event', ''), false)
})

test('raceGoalConfigToDraft and raceGoalDraftToConfig round-trip all goal modes', () => {
  // 5K
  const d5 = raceGoalConfigToDraft({
    kind: 'run_5k',
    name: 'Parkrun',
    distance_km: 5,
    target_time: '0:21:00',
    race_date: '2027-05-01',
  })
  assert.equal(d5.enabled, true)
  const c5 = raceGoalDraftToConfig(d5)
  assert.deepEqual(c5, {
    kind: 'run_5k',
    name: 'Parkrun',
    distance_km: 5,
    target_time: '0:21:00',
    race_date: '2027-05-01',
    weekly_hours_target: null,
  })

  // Custom event with empty distance (e.g. Gran Fondo)
  const dBike = raceGoalConfigToDraft({
    kind: 'custom_event',
    name: 'Gran Fondo',
    weekly_hours_target: 9,
  })
  assert.equal(dBike.distance_km, '')
  const cBike = raceGoalDraftToConfig(dBike)
  assert.equal(cBike?.distance_km, null)
  assert.equal(cBike?.target_time, null)
  assert.equal(cBike?.weekly_hours_target, 9)

  // Legacy run_custom auto-normalizes into custom_event
  const dUltra = raceGoalConfigToDraft({
    kind: 'run_custom',
    name: 'Alpine 60K',
    distance_km: 60,
    weekly_hours_target: 12,
  })
  assert.equal(dUltra.kind, 'custom_event')
  assert.equal(dUltra.distance_km, '60')

  // Running labels
  assert.equal(getRaceGoalKindLabel('run_half', 'en'), '21.1K')
  assert.equal(getRaceGoalKindLabel('run_marathon', 'en'), '42.2K')
  assert.equal(getRaceGoalKindLabel('custom_event', 'en', 50, 'km'), '50 km')
  assert.equal(getRaceGoalKindLabel('custom_event', 'en', 50, 'mi'), '31.1 mi')
  assert.equal(getRaceGoalKindLabel('custom_event', 'ru', 50, 'mi'), '31.1 миль')

  // Legacy removed Ironman kinds safely degrade to custom_event
  const dLegacyIm = raceGoalConfigToDraft({
    kind: 'ironman' as never,
    name: 'Legacy Endurance',
    race_date: '2027-06-27',
    weekly_hours_target: 14,
  })
  assert.equal(dLegacyIm.kind, 'custom_event')
  assert.equal(dLegacyIm.distance_km, '')
  assert.equal(dLegacyIm.target_time, '')
  assert.equal(dLegacyIm.name, 'Legacy Endurance')
  assert.equal(dLegacyIm.weekly_hours_target, '14')

  const dLegacyIm70 = raceGoalConfigToDraft({
    kind: 'ironman_70_3' as never,
    name: 'Legacy 70.3',
    weekly_hours_target: 10,
  })
  assert.equal(dLegacyIm70.kind, 'custom_event')
  assert.equal(dLegacyIm70.distance_km, '')
})

test('formatPaceMinPerKm and validateRaceGoalDraft work cleanly', () => {
  assert.equal(formatPaceMinPerKm(210, 42.195), '4:59')
  assert.equal(formatPaceMinPerKm(45, 10), '4:30')
  assert.equal(formatPaceMinPerKm(null, 10), '--:--')

  const badDraft = raceGoalConfigToDraft({
    kind: 'custom_event',
    distance_km: 500,
    weekly_hours_target: 99,
  })
  const errs = validateRaceGoalDraft(badDraft, 'en')
  assert.ok(errs['race_goal.distance_km'])
  assert.ok(errs['race_goal.weekly_hours_target'])
})

test('buildPresetDashboards includes marathon hero slot when includeGoalHero is true', () => {
  const wellnessGoal = buildPresetDashboards('wellness', { hasGoal: true, includeGoalHero: true })[0]
  assert.ok(wellnessGoal.layout.hero.includes('marathon'))
  assert.ok(wellnessGoal.layout.extra.includes('recent_journal'))

  const fitnessGoal = buildPresetDashboards('fitness', { hasGoal: true, includeGoalHero: true })[0]
  assert.ok(fitnessGoal.layout.hero.includes('marathon'))
  assert.ok(fitnessGoal.layout.extra.includes('training_plan'))
  assert.ok(fitnessGoal.layout.extra.includes('sleep_rhythm'))

  const fitnessNoGoal = buildPresetDashboards('fitness', { hasGoal: false })[0]
  assert.equal(fitnessNoGoal.layout.hero.includes('marathon'), false)
  assert.deepEqual(fitnessNoGoal.layout.extra, ['training_plan', 'vo2max'])
})
