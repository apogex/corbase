import assert from 'node:assert/strict'
import test from 'node:test'
import { translations } from '../src/i18n/translations'
import {
  classifyBloodPressure,
  classifyBudgetStatus,
  classifyRecoveryStatus,
  classifyVitalsStatus,
  computeHrvDelta,
  computeRhrDelta,
  computeSleepGoalDelta,
  filterCompletedStepsSparkline,
  formatBaselineWindowLabel,
  formatCompactGoal,
  formatHrvDeltaBadge,
  formatMinutesClock,
  formatRhrDeltaBadge,
  formatVsDaysLabel,
  getRecoveryArcColor,
  getRecoveryTrackColor,
  interpolateRecoveryColor,
  openSummaryExtraMetric,
  parseStatusDot,
  resolveRecoveryColorKnots,
} from '../src/pages/summary/helpers'

test('filterCompletedStepsSparkline hides incomplete today only on today snapshot', () => {
  const days = Array.from({ length: 15 }, (_, idx) => {
    const d = String(idx + 1).padStart(2, '0')
    return { day: `2026-12-${d}`, value: (idx + 1) * 1000 }
  })

  const todayView = filterCompletedStepsSparkline(days, '2026-12-15', '2026-12-15')
  assert.equal(todayView.length, 14)
  assert.equal(todayView[0].day, '2026-12-01')
  assert.equal(todayView[todayView.length - 1].day, '2026-12-14')

  const histView = filterCompletedStepsSparkline(days, '2026-12-14', '2026-12-15')
  assert.equal(histView.length, 14)
  assert.equal(histView[histView.length - 1].day, '2026-12-15')
})

test('HRV badge formats ms delta with relative % tone; RHR badge formats integer bpm', () => {
  const hrvSmallDrop = computeHrvDelta(43.7, 45.5)
  assert.ok(hrvSmallDrop)
  assert.equal(formatHrvDeltaBadge(hrvSmallDrop.deltaMs, 'en'), '-1.8 ms')
  assert.equal(hrvSmallDrop.tone, 'neutral')

  // Same -6 ms absolute drop: danger on 30 ms base (-20%), neutral on 120 ms base (-5.0%)
  const hrvLowBase = computeHrvDelta(24, 30)
  assert.ok(hrvLowBase)
  assert.equal(formatHrvDeltaBadge(hrvLowBase.deltaMs, 'en'), '-6.0 ms')
  assert.equal(hrvLowBase.tone, 'danger')

  const hrvHighBase = computeHrvDelta(114, 120)
  assert.ok(hrvHighBase)
  assert.equal(formatHrvDeltaBadge(hrvHighBase.deltaMs, 'en'), '-6.0 ms')
  assert.equal(hrvHighBase.tone, 'neutral')

  assert.equal(computeHrvDelta(92, 100)?.tone, 'caution')
  assert.equal(computeHrvDelta(105, 100)?.tone, 'positive')
  assert.equal(formatHrvDeltaBadge(0, 'en'), '0.0 ms')
  assert.equal(formatHrvDeltaBadge(-0.04, 'en'), '0.0 ms')
  assert.equal(computeHrvDelta(50, 0), null)

  const rhrUp = computeRhrDelta(62.8, 57.2)
  assert.ok(rhrUp)
  assert.equal(formatRhrDeltaBadge(rhrUp.deltaBpm, 'en'), '+6 bpm')
  assert.equal(rhrUp.tone, 'danger')

  const rhrDown = computeRhrDelta(53.2, 55.1)
  assert.ok(rhrDown)
  assert.equal(formatRhrDeltaBadge(rhrDown.deltaBpm, 'en'), '-2 bpm')
  assert.equal(rhrDown.tone, 'positive')

  const rhrFlat = computeRhrDelta(55.1, 55.4)
  assert.ok(rhrFlat)
  assert.equal(formatRhrDeltaBadge(rhrFlat.deltaBpm, 'en'), '0 bpm')
  assert.equal(rhrFlat.tone, 'neutral')

  assert.equal(computeRhrDelta(57, 55)?.tone, 'caution')
  assert.equal(computeRhrDelta(58, 55, 5)?.tone, 'neutral')
  assert.equal(computeRhrDelta(59, 55, 5)?.tone, 'caution')
  assert.equal(computeRhrDelta(60, 55, 5)?.tone, 'danger')

  assert.equal(computeSleepGoalDelta(465, 480)?.tone, 'positive')
  assert.equal(computeSleepGoalDelta(464, 480)?.tone, 'caution')
  assert.equal(computeSleepGoalDelta(420, 480)?.tone, 'caution')
  assert.equal(computeSleepGoalDelta(419, 480)?.tone, 'danger')
})

test('blood pressure AHA/ESC classification, ACWR parseStatusDot, budget, and vitals status', () => {
  assert.equal(classifyBloodPressure(118, 76)?.category, 'normal')
  assert.equal(classifyBloodPressure(118, 76)?.tone, 'positive')
  assert.equal(classifyBloodPressure(125, 76)?.category, 'elevated')
  assert.equal(classifyBloodPressure(125, 76)?.tone, 'caution')
  assert.equal(classifyBloodPressure(134, 78)?.category, 'stage1')
  assert.equal(classifyBloodPressure(122, 82)?.category, 'stage1')
  assert.equal(classifyBloodPressure(145, 92)?.category, 'high')
  assert.equal(classifyBloodPressure(118, 92)?.category, 'high')
  assert.equal(classifyBloodPressure(145, 92)?.tone, 'danger')

  assert.deepEqual(parseStatusDot('✅ Optimal'), { dotClass: 'bg-emerald-400', tone: 'positive', text: 'Optimal' })
  assert.deepEqual(parseStatusDot('🟡 Caution'), { dotClass: 'bg-amber-400', tone: 'caution', text: 'Caution' })
  assert.deepEqual(parseStatusDot('🔴 High Risk'), { dotClass: 'bg-rose-500', tone: 'danger', text: 'High Risk' })
  assert.deepEqual(parseStatusDot('🔵 Detraining'), { dotClass: 'bg-sky-400', tone: 'info', text: 'Detraining' })
  assert.deepEqual(parseStatusDot('Unknown'), { dotClass: 'bg-ink-muted', tone: 'neutral', text: 'Unknown' })

  assert.equal(classifyBudgetStatus(520, 350, 500, 420)?.tone, 'danger')
  assert.equal(classifyBudgetStatus(460, 350, 500, 420)?.tone, 'caution')
  assert.equal(classifyBudgetStatus(360, 350, 500, 420)?.tone, 'positive')
  assert.equal(classifyBudgetStatus(120, 350, 500, 420)?.tone, 'neutral')

  assert.equal(classifyVitalsStatus({}), null)
  assert.equal(classifyVitalsStatus({ wrist_temp_delta: 0.1, rr_avg: 15.0, asymmetry_7d: 1.2 })?.tone, 'positive')
  assert.equal(classifyVitalsStatus({ wrist_temp_delta: 0.36, rr_avg: 15.0 })?.tone, 'caution')
  assert.equal(classifyVitalsStatus({ wrist_temp_delta: 0.28, temp_caution: 0.25 })?.tone, 'caution')
  assert.equal(classifyVitalsStatus({ wrist_temp_delta: 0.40, temp_caution: 0.50 })?.tone, 'positive')
  assert.equal(classifyVitalsStatus({ rr_spike: true, rr_avg: 18.0 })?.tone, 'caution')
  assert.equal(classifyVitalsStatus({ asymmetry_7d: 3.5, asymmetry_caution: 3.0, asymmetry_nogo: 5.0 })?.tone, 'caution')
  assert.equal(classifyVitalsStatus({ temp_spike: true, wrist_temp_delta: 0.7 })?.tone, 'danger')
  assert.equal(classifyVitalsStatus({ asymmetry_7d: 5.5, asymmetry_caution: 3.0, asymmetry_nogo: 5.0 })?.tone, 'danger')
})

test('formatMinutesClock, formatCompactGoal, and body_weight click target bugfix', () => {
  assert.equal(formatMinutesClock(23 * 60 + 15), '23:15')
  assert.equal(formatMinutesClock(24 * 60 + 6 * 60 + 55), '06:55')
  assert.equal(formatMinutesClock(null), null)

  assert.equal(formatCompactGoal(10000, 'en'), '10k')
  assert.equal(formatCompactGoal(8500, 'ru'), '8.5к')

  assert.equal(formatBaselineWindowLabel(60, 'en'), '60-day baseline')
  assert.equal(formatBaselineWindowLabel(60, 'ru'), 'База 60 дней')
  assert.equal(formatBaselineWindowLabel(21, 'ru'), 'База 21 день')
  assert.equal(formatBaselineWindowLabel(14, 'ru'), 'База 14 дней')
  assert.equal(formatVsDaysLabel(14, 'en'), 'vs 14 days')
  assert.equal(formatVsDaysLabel(14, 'ru'), 'к 14 дням')
  assert.equal(formatVsDaysLabel(21, 'ru'), 'к 21 дню')
  assert.equal(formatVsDaysLabel(1, 'ru'), 'к 1 дню')
  assert.equal(formatVsDaysLabel(11, 'ru'), 'к 11 дням')

  const calls: string[] = []
  openSummaryExtraMetric('body_weight', (key) => calls.push(key))
  openSummaryExtraMetric('vo2max', (key) => calls.push(key))
  openSummaryExtraMetric('blood_pressure', (key) => calls.push(key))
  openSummaryExtraMetric('effort_cost', (key) => calls.push(key))
  assert.deepEqual(calls, ['weight', 'vo2-max', 'blood-pressure', 'workouts-efficiency'])
})

test('Summary translations remain symmetric EN/RU and vendor-neutral', () => {
  const enKeys = Object.keys(translations.en).sort()
  const ruKeys = Object.keys(translations.ru).sort()
  assert.deepEqual(enKeys, ruKeys)

  const summaryKeys = [
    'readinessGate',
    'recoveryScore',
    'nextWeekBudget',
    'overnightHrv',
    'restingHeartRate',
    'sleepArchitecture',
    'fitnessFatigueAcwr',
    'appleVitalsGait',
    'dailyStepsDedup',
    'wTitleVo2max',
    'wTitleJournal',
    'wDescEffortCost',
    'wEffortEmptyHint',
    'wDescSteps',
  ] as const

  for (const key of summaryKeys) {
    for (const lang of ['en', 'ru'] as const) {
      const val = String(translations[lang][key])
      assert.equal(/Apple Vitals|watchOS 11\+/i.test(val), false, `Vendor lock-in leaked in ${lang}.${key}: ${val}`)
    }
  }
})

test('classifyRecoveryStatus and getRecoveryArcColor handle smooth red-amber and aggressive amber-green ramps', () => {
  assert.equal(classifyRecoveryStatus(null), null)
  assert.deepEqual(classifyRecoveryStatus(24), { tone: 'danger', labelKey: 'recoveryStatusLow' })
  assert.deepEqual(classifyRecoveryStatus(34.9), { tone: 'danger', labelKey: 'recoveryStatusLow' })
  assert.deepEqual(classifyRecoveryStatus(35), { tone: 'caution', labelKey: 'recoveryStatusBelow' })
  assert.deepEqual(classifyRecoveryStatus(37), { tone: 'caution', labelKey: 'recoveryStatusBelow' })
  assert.deepEqual(classifyRecoveryStatus(44.9), { tone: 'caution', labelKey: 'recoveryStatusBelow' })
  assert.deepEqual(classifyRecoveryStatus(45), { tone: 'caution', labelKey: 'recoveryStatusNear' })
  assert.deepEqual(classifyRecoveryStatus(49.9), { tone: 'caution', labelKey: 'recoveryStatusNear' })
  assert.deepEqual(classifyRecoveryStatus(50), { tone: 'positive', labelKey: 'recoveryStatusRecovered' })
  assert.deepEqual(classifyRecoveryStatus(68.4), { tone: 'positive', labelKey: 'recoveryStatusRecovered' })

  assert.equal(getRecoveryArcColor(null), '#7c7c8b')
  assert.equal(getRecoveryArcColor(24), '#ef4444')
  assert.equal(getRecoveryArcColor(30), '#ef4444')
  assert.equal(getRecoveryArcColor(35), 'rgb(242,113,40)')
  assert.equal(getRecoveryArcColor(42), '#f59e0b')
  assert.equal(getRecoveryArcColor(55), '#10b981')
  assert.equal(getRecoveryArcColor(68.4), '#10b981')

  // Aggressive ease-out curve at 50% (t = 0.5^0.6 ≈ 0.66) is greener than linear midpoint (g=172)
  const m50 = getRecoveryArcColor(50).match(/^rgb\((\d+),(\d+),(\d+)\)$/)
  assert.ok(m50)
  assert.ok(Number(m50[2]) > 172, `Expected aggressive green shift at 50%, got ${m50[0]}`)
})

test('resolveRecoveryColorKnots, classifyRecoveryStatus, and getRecoveryArcColor respect custom thresholds', () => {
  // Default 35/45 matches legacy knots exactly
  assert.deepEqual(resolveRecoveryColorKnots(), {
    caution: 35,
    go: 45,
    roseEnd: 30,
    amberStart: 40,
    amberEnd: 45,
    emeraldStart: 55,
  })

  // Raised custom thresholds 50/60
  const high = { cautionMin: 50, goMin: 60 }
  assert.deepEqual(resolveRecoveryColorKnots(high), {
    caution: 50,
    go: 60,
    roseEnd: 45,
    amberStart: 55,
    amberEnd: 60,
    emeraldStart: 70,
  })
  assert.deepEqual(classifyRecoveryStatus(49.9, high), { tone: 'danger', labelKey: 'recoveryStatusLow' })
  assert.deepEqual(classifyRecoveryStatus(50, high), { tone: 'caution', labelKey: 'recoveryStatusBelow' })
  assert.deepEqual(classifyRecoveryStatus(59.9, high), { tone: 'caution', labelKey: 'recoveryStatusBelow' })
  assert.deepEqual(classifyRecoveryStatus(60, high), { tone: 'caution', labelKey: 'recoveryStatusNear' })
  assert.deepEqual(classifyRecoveryStatus(65, high), { tone: 'positive', labelKey: 'recoveryStatusRecovered' })
  assert.equal(getRecoveryArcColor(45, high), '#ef4444')
  assert.equal(getRecoveryArcColor(58, high), '#f59e0b')
  assert.equal(getRecoveryArcColor(70, high), '#10b981')

  // Tight gap 40/44 narrows transition cleanly without inverting knots
  const tight = { cautionMin: 40, goMin: 44 }
  assert.deepEqual(resolveRecoveryColorKnots(tight), {
    caution: 40,
    go: 44,
    roseEnd: 38,
    amberStart: 42,
    amberEnd: 44,
    emeraldStart: 54,
  })
  assert.deepEqual(classifyRecoveryStatus(39.9, tight), { tone: 'danger', labelKey: 'recoveryStatusLow' })
  assert.deepEqual(classifyRecoveryStatus(40, tight), { tone: 'caution', labelKey: 'recoveryStatusBelow' })
  assert.deepEqual(classifyRecoveryStatus(44, tight), { tone: 'caution', labelKey: 'recoveryStatusNear' })
  assert.deepEqual(classifyRecoveryStatus(49, tight), { tone: 'positive', labelKey: 'recoveryStatusRecovered' })
  assert.equal(getRecoveryArcColor(38, tight), '#ef4444')
  assert.equal(getRecoveryArcColor(43, tight), '#f59e0b')
  assert.equal(getRecoveryArcColor(54, tight), '#10b981')
})

test('getRecoveryTrackColor shares interpolateRecoveryColor curve across Dark and Light themes', () => {
  const custom = resolveRecoveryColorKnots({ cautionMin: 40, goMin: 50 })
  assert.equal(getRecoveryTrackColor(0, false, custom), 'rgb(244,63,94)')
  assert.equal(getRecoveryTrackColor(100, false, custom), 'rgb(52,211,153)')
  assert.equal(getRecoveryTrackColor(0, true, custom), 'rgb(225,29,72)')
  assert.equal(getRecoveryTrackColor(100, true, custom), 'rgb(5,150,105)')
  assert.equal(getRecoveryTrackColor(47, false, custom), 'rgb(245,158,11)')
  assert.equal(
    getRecoveryTrackColor(55, true, custom),
    interpolateRecoveryColor(55, custom, {
      rose: [225, 29, 72],
      amber: [217, 119, 6],
      emerald: [5, 150, 105],
      solidFormat: 'rgb',
    }),
  )
})
