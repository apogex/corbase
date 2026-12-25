import assert from 'node:assert/strict'
import test from 'node:test'
import type { ReadinessSignal } from '../src/api/client'
import { ruFemaleOverrides, translateKey, translations } from '../src/i18n/translations'
import { configToDraft, validateAthleteDraft } from '../src/utils/athleteValidation'
import { formatDaysCount, formatSessionsCount, formatWeeksCount } from '../src/utils/format'
import {
  severityDotCls,
  severityIconTextCls,
  severityStateTextCls,
} from '../src/pages/summary/ReadinessGateBanner'
import {
  asSummaryWidgetId,
  computeGaugeLayout,
  formatReadinessGaugeTicks,
  formatReadinessSignalState,
  formatReadinessSignalValue,
  formatReadinessThresholdCaption,
  partitionReadinessSignals,
  resolveReadinessVerdictKey,
} from '../src/pages/summary/readinessHelpers'
import { IMPERIAL_PRESET_UNITS, METRIC_PRESET_UNITS } from '../src/utils/units'

function makeSig(overrides: Partial<ReadinessSignal>): ReadinessSignal {
  return {
    id: 'recovery',
    severity: 'positive',
    value: 70,
    delta: null,
    state_key: 'well_recovered',
    detail: 'OK',
    target_metric: 'recovery-score',
    widget_id: 'recovery',
    thresholds: { ok_min: 50, ok_max: 100 },
    gauge: { value: 70, min: 0, max: 100, ok_min: 50, ok_max: 100, unit_kind: 'pct' },
    ...overrides,
  }
}

test('computeGaugeLayout handles normal, low, high, clamp, and degenerate spans', () => {
  const inRange = computeGaugeLayout(
    { value: 70, min: 0, max: 100, ok_min: 50, ok_max: 100, unit_kind: 'pct' },
    'positive',
  )
  assert.equal(inRange.zoneLeft, 50)
  assert.equal(inRange.zoneWidth, 50)
  assert.equal(inRange.hasMinTick, true)
  assert.equal(inRange.hasMaxTick, false)
  assert.equal(inRange.bridgeTone, null)
  assert.equal(inRange.bridgeWidth, 0)

  const lowCaution = computeGaugeLayout(
    { value: 42.4, min: 0, max: 100, ok_min: 50, ok_max: 100, unit_kind: 'pct' },
    'caution',
  )
  assert.equal(lowCaution.bridgeTone, 'amber')
  assert.ok(Math.abs(lowCaution.bridgeLeft - 42.4) < 0.01)
  assert.ok(Math.abs(lowCaution.bridgeWidth - 7.6) < 0.01)

  const highDanger = computeGaugeLayout(
    { value: 0.92, min: -0.4, max: 1.17, ok_min: -0.35, ok_max: 0.35, unit_kind: 'delta_c' },
    'danger',
  )
  assert.equal(highDanger.bridgeTone, 'rose')
  assert.equal(highDanger.hasMinTick, true)
  assert.equal(highDanger.hasMaxTick, true)
  assert.ok(highDanger.bridgeWidth > 0)

  const clamped = computeGaugeLayout(
    { value: 200, min: 0, max: 100, ok_min: 50, ok_max: 100, unit_kind: 'pct' },
    'positive',
  )
  assert.equal(clamped.valPct, 96.5)

  const deg = computeGaugeLayout(
    { value: 10, min: 10, max: 10, ok_min: 10, ok_max: 10, unit_kind: 'pct' },
    'positive',
  )
  assert.equal(Number.isFinite(deg.valPct), true)
  assert.equal(deg.bridgeTone, null)
})

test('partitionReadinessSignals keeps all telemetry signals inline and isolates cycle in footerMeta', () => {
  const fiveSignals: ReadinessSignal[] = [
    makeSig({ id: 'temp', severity: 'caution' }),
    makeSig({ id: 'recovery', severity: 'caution' }),
    makeSig({ id: 'acwr', severity: 'caution' }),
    makeSig({ id: 'hrv', severity: 'positive' }),
    makeSig({ id: 'gait', severity: 'positive' }),
    makeSig({ id: 'cycle', severity: 'info', gauge: null, value: null, state_key: 'cycle_luteal' }),
  ]
  const p5 = partitionReadinessSignals(fiveSignals)
  assert.equal(p5.primary.length, 5)
  assert.equal(p5.footerOk.length, 0)
  assert.equal(p5.footerMeta.length, 1)
  assert.equal(p5.footerMeta[0].id, 'cycle')

  // Telemetry signals without gauge/value (e.g. ACWR building 28d baseline) stay in primary
  const withUnavailable: ReadinessSignal[] = [
    makeSig({ id: 'recovery', severity: 'positive' }),
    makeSig({ id: 'hrv', severity: 'positive' }),
    makeSig({ id: 'acwr', severity: 'neutral', gauge: null, value: null, state_key: 'unavailable' }),
    makeSig({ id: 'temp', severity: 'neutral', gauge: null, value: null, state_key: 'unavailable' }),
    makeSig({ id: 'cycle', severity: 'info', gauge: null, value: null, state_key: 'cycle_follicular' }),
  ]
  const pUnavail = partitionReadinessSignals(withUnavailable)
  assert.deepEqual(
    pUnavail.primary.map((s) => s.id),
    ['recovery', 'hrv', 'acwr', 'temp'],
  )
  assert.deepEqual(
    pUnavail.footerMeta.map((s) => s.id),
    ['cycle'],
  )
  const tEn = (k: keyof typeof translations.en) => String(translations.en[k])
  const tRu = (k: keyof typeof translations.ru) => String(translations.ru[k])
  assert.equal(formatReadinessSignalState(pUnavail.primary[2], tEn), 'No data')
  assert.equal(formatReadinessSignalState(pUnavail.primary[2], tRu), 'Нет данных')

  const sixSignals: ReadinessSignal[] = [
    makeSig({ id: 'temp', severity: 'danger' }),
    makeSig({ id: 'recovery', severity: 'danger' }),
    makeSig({ id: 'rhr', severity: 'caution' }),
    makeSig({ id: 'hrv', severity: 'caution' }),
    makeSig({ id: 'acwr', severity: 'positive' }),
    makeSig({ id: 'gait', severity: 'positive' }),
  ]
  const p6 = partitionReadinessSignals(sixSignals)
  assert.equal(p6.primary.length, 6)
  assert.equal(p6.footerOk.length, 0)
  assert.equal(p6.footerMeta.length, 0)
})

test('resolveReadinessVerdictKey chooses deterministic verdicts', () => {
  assert.equal(resolveReadinessVerdictKey('GO', []), 'readinessVerdictGo')
  assert.equal(
    resolveReadinessVerdictKey('NO-GO', [makeSig({ id: 'temp', severity: 'danger' })]),
    'readinessVerdictNoGoIllness',
  )
  assert.equal(
    resolveReadinessVerdictKey('NO-GO', [makeSig({ id: 'gait', severity: 'danger' })]),
    'readinessVerdictNoGoBiomech',
  )
  assert.equal(
    resolveReadinessVerdictKey('CAUTION', [makeSig({ id: 'temp', severity: 'caution' })]),
    'readinessVerdictCautionVitals',
  )
  assert.equal(
    resolveReadinessVerdictKey('CAUTION', [
      makeSig({ id: 'acwr', severity: 'caution', state_key: 'low_stimulus' }),
    ]),
    'readinessVerdictCautionLowLoad',
  )
  assert.equal(
    resolveReadinessVerdictKey('CAUTION', [
      makeSig({ id: 'acwr', severity: 'caution', state_key: 'elevated' }),
    ]),
    'readinessVerdictCautionHighLoad',
  )
})

test('formatReadinessSignalValue and threshold caption convert temperature delta C/F', () => {
  const tempSig = makeSig({
    id: 'temp',
    severity: 'caution',
    value: 0.41,
    state_key: 'temp_elevated',
    thresholds: { ok_min: -0.35, ok_max: 0.35 },
    gauge: { value: 0.41, min: -0.4, max: 1.0, ok_min: -0.35, ok_max: 0.35, unit_kind: 'delta_c' },
  })
  assert.equal(formatReadinessSignalValue(tempSig, 'en', METRIC_PRESET_UNITS), '+0.41°C')
  assert.equal(formatReadinessSignalValue(tempSig, 'en', IMPERIAL_PRESET_UNITS), '+0.74°F')
  assert.equal(formatReadinessThresholdCaption(tempSig, 'en', METRIC_PRESET_UNITS), '≤ +0.35°')
  assert.equal(formatReadinessThresholdCaption(tempSig, 'en', IMPERIAL_PRESET_UNITS), '≤ +0.63°')

  // Compact decimal formatting strips trailing zeros (0.80 -> 0.8, 1.30 -> 1.3)
  const acwrSig = makeSig({
    id: 'acwr',
    severity: 'caution',
    value: 0.06,
    state_key: 'low_stimulus',
    thresholds: { ok_min: 0.8, ok_max: 1.3 },
  })
  assert.equal(formatReadinessThresholdCaption(acwrSig, 'en', METRIC_PRESET_UNITS), '0.8–1.3')

  // Isolated low recovery (1/4d) renders readable label instead of cryptic fraction
  const isolatedRec = makeSig({
    id: 'recovery',
    severity: 'caution',
    value: 29.7,
    state_key: 'isolated_low',
    thresholds: { ok_min: 45, ok_max: 100, low_days: 1, window_days: 4 },
  })
  const tEn = (k: keyof typeof translations.en) => String(translations.en[k])
  assert.equal(formatReadinessSignalState(isolatedRec, tEn), 'Below base')

  assert.equal(asSummaryWidgetId('recovery'), 'recovery')
  assert.equal(asSummaryWidgetId('vitals'), 'vitals')
  assert.equal(asSummaryWidgetId('unknown_widget'), null)

  // Verify EN/RU readiness keys remain symmetric
  const enReadiness = Object.keys(translations.en).filter((k) => k.startsWith('readiness')).sort()
  const ruReadiness = Object.keys(translations.ru).filter((k) => k.startsWith('readiness')).sort()
  assert.deepEqual(enReadiness, ruReadiness)
})

test('severityIconTextCls colors evaluated signal icons symmetrically', () => {
  assert.equal(severityIconTextCls('positive'), 'text-emerald-400')
  assert.equal(severityIconTextCls('caution'), 'text-amber-400')
  assert.equal(severityIconTextCls('danger'), 'text-rose-400')
  assert.equal(severityIconTextCls('info'), 'text-sky-400')
  assert.equal(severityIconTextCls('neutral'), 'text-zinc-500')
})

test('caution severity separates bright graphic yellow from headline and subtext tokens', () => {
  assert.equal(severityDotCls('caution'), 'bg-[var(--color-caution-graphic)]')
  assert.equal(severityIconTextCls('caution'), 'text-amber-400')
  assert.equal(severityStateTextCls('caution'), 'text-[var(--color-caution-subtext)]')
})

test('formatReadinessGaugeTicks aligns threshold values under ticks and converts RHR to absolute bpm', () => {
  const recSig = makeSig({
    id: 'recovery',
    severity: 'caution',
    value: 29.7,
    gauge: { value: 29.7, min: 0, max: 100, ok_min: 45, ok_max: 100, unit_kind: 'pct' },
  })
  const recTicks = formatReadinessGaugeTicks(
    recSig,
    computeGaugeLayout(recSig.gauge!, recSig.severity),
    METRIC_PRESET_UNITS,
  )
  assert.deepEqual(
    recTicks.map(({ key, text, align }) => ({ key, text, align })),
    [{ key: 'min', text: '45%', align: 'center' }],
  )

  const hrvSig = makeSig({
    id: 'hrv',
    severity: 'positive',
    value: -0.14,
    gauge: { value: -0.14, min: -1.5, max: 1.5, ok_min: -0.5, ok_max: 1.5, unit_kind: 'z' },
  })
  const hrvTicks = formatReadinessGaugeTicks(
    hrvSig,
    computeGaugeLayout(hrvSig.gauge!, hrvSig.severity),
    METRIC_PRESET_UNITS,
  )
  assert.deepEqual(
    hrvTicks.map((x) => x.text),
    ['-0.5'],
  )

  const acwrSig = makeSig({
    id: 'acwr',
    severity: 'caution',
    value: 0.06,
    gauge: { value: 0.06, min: 0, max: 1.8, ok_min: 0.8, ok_max: 1.3, unit_kind: 'ratio' },
  })
  const acwrTicks = formatReadinessGaugeTicks(
    acwrSig,
    computeGaugeLayout(acwrSig.gauge!, acwrSig.severity),
    METRIC_PRESET_UNITS,
  )
  assert.deepEqual(
    acwrTicks.map(({ key, text, align }) => ({ key, text, align })),
    [
      { key: 'min', text: '0.8', align: 'center' },
      { key: 'max', text: '1.3', align: 'center' },
    ],
  )

  const acwrTight = makeSig({
    id: 'acwr',
    severity: 'danger',
    value: 2.3,
    gauge: { value: 2.3, min: 0, max: 2.6, ok_min: 0.8, ok_max: 1.3, unit_kind: 'ratio' },
  })
  const acwrTightTicks = formatReadinessGaugeTicks(
    acwrTight,
    computeGaugeLayout(acwrTight.gauge!, acwrTight.severity),
    METRIC_PRESET_UNITS,
  )
  assert.deepEqual(
    acwrTightTicks.map((x) => x.align),
    ['before-tick', 'after-tick'],
  )

  const tempSig = makeSig({
    id: 'temp',
    severity: 'caution',
    value: 0.41,
    gauge: { value: 0.41, min: -0.4, max: 1.0, ok_min: -0.35, ok_max: 0.35, unit_kind: 'delta_c' },
  })
  const tempLayout = computeGaugeLayout(tempSig.gauge!, tempSig.severity)
  assert.deepEqual(
    formatReadinessGaugeTicks(tempSig, tempLayout, METRIC_PRESET_UNITS).map(({ text, align }) => ({
      text,
      align,
    })),
    [
      { text: '-0.35°', align: 'edge-left' },
      { text: '+0.35°', align: 'center' },
    ],
  )
  assert.deepEqual(
    formatReadinessGaugeTicks(tempSig, tempLayout, IMPERIAL_PRESET_UNITS).map((x) => x.text),
    ['-0.63°', '+0.63°'],
  )

  const rhrSig = makeSig({
    id: 'rhr',
    severity: 'caution',
    value: 67,
    delta: 9.3,
    gauge: { value: 9.3, min: -4, max: 10.8, ok_min: -4, ok_max: 3, unit_kind: 'delta_bpm' },
  })
  const rhrTicks = formatReadinessGaugeTicks(
    rhrSig,
    computeGaugeLayout(rhrSig.gauge!, rhrSig.severity),
    METRIC_PRESET_UNITS,
  )
  assert.deepEqual(
    rhrTicks.map(({ key, text }) => ({ key, text })),
    [{ key: 'max', text: '61' }],
  )

  const gaitSig = makeSig({
    id: 'gait',
    severity: 'caution',
    value: 3.4,
    gauge: { value: 3.4, min: 0, max: 6, ok_min: 0, ok_max: 3, unit_kind: 'pct' },
  })
  assert.deepEqual(
    formatReadinessGaugeTicks(
      gaitSig,
      computeGaugeLayout(gaitSig.gauge!, gaitSig.severity),
      METRIC_PRESET_UNITS,
    ).map((x) => x.text),
    ['3%'],
  )

  const rrSig = makeSig({
    id: 'rr',
    severity: 'caution',
    value: 17.8,
    gauge: { value: 17.8, min: 11.4, max: 19.4, ok_min: 12.4, ok_max: 16.4, unit_kind: 'br_min' },
  })
  assert.deepEqual(
    formatReadinessGaugeTicks(
      rrSig,
      computeGaugeLayout(rrSig.gauge!, rrSig.severity),
      METRIC_PRESET_UNITS,
    ).map((x) => x.text),
    ['12.4', '16.4'],
  )
})

test('RU Recovery translations have no English Recovery duplicate (UI-27)', () => {
  assert.equal(translations.ru.readinessSigRecovery, 'Восстановление')
  assert.equal(translations.ru.secWeights.includes('Recovery'), false)
  assert.equal(translations.ru.tipWeights.includes('Recovery'), false)
  assert.equal(
    translations.ru.aiPlanQuickPrompts.some((p) => p.includes('Recovery')),
    false,
  )
})

test('UI-29 replaces abbreviated labels with full readable words and pluralizes counts', () => {
  assert.equal(formatDaysCount(1, 'ru'), '1 день')
  assert.equal(formatDaysCount(2, 'ru'), '2 дня')
  assert.equal(formatDaysCount(4, 'ru'), '4 дня')
  assert.equal(formatDaysCount(5, 'ru'), '5 дней')
  assert.equal(formatDaysCount(11, 'ru'), '11 дней')
  assert.equal(formatDaysCount(21, 'ru'), '21 день')
  assert.equal(formatDaysCount(22, 'ru'), '22 дня')
  assert.equal(formatDaysCount(1, 'en'), '1 day')
  assert.equal(formatDaysCount(5, 'en'), '5 days')

  assert.equal(formatWeeksCount(1, 'ru'), '1 неделя')
  assert.equal(formatWeeksCount(2, 'ru'), '2 недели')
  assert.equal(formatWeeksCount(4, 'ru'), '4 недели')
  assert.equal(formatWeeksCount(5, 'ru'), '5 недель')
  assert.equal(formatWeeksCount(11, 'ru'), '11 недель')
  assert.equal(formatWeeksCount(21, 'ru'), '21 неделя')
  assert.equal(formatWeeksCount(22, 'ru'), '22 недели')
  assert.equal(formatWeeksCount(1, 'en'), '1 week')
  assert.equal(formatWeeksCount(5, 'en'), '5 weeks')

  assert.equal(formatSessionsCount(1, 'ru'), '1 тренировка')
  assert.equal(formatSessionsCount(2, 'ru'), '2 тренировки')
  assert.equal(formatSessionsCount(4, 'ru'), '4 тренировки')
  assert.equal(formatSessionsCount(5, 'ru'), '5 тренировок')
  assert.equal(formatSessionsCount(11, 'ru'), '11 тренировок')
  assert.equal(formatSessionsCount(21, 'ru'), '21 тренировка')
  assert.equal(formatSessionsCount(22, 'ru'), '22 тренировки')
  assert.equal(formatSessionsCount(1, 'en'), '1 session')
  assert.equal(formatSessionsCount(5, 'en'), '5 sessions')

  assert.equal(translations.ru.readinessSigTemp, 'Температура')
  assert.equal(translations.en.readinessSigTemp, 'Temperature')
  assert.equal(translations.ru.readinessSigHrv, 'HRV (7 дней)')
  assert.equal(translations.en.readinessSigHrv, 'HRV (7 days)')
  assert.equal(translations.en.readinessSigGait, 'Asymmetry')
  assert.equal(translations.en.readinessSigRr, 'Respiration')
  assert.equal(translations.ru.readinessStateCycleFollicular, 'Фолликулярная')
  assert.equal(translations.ru.readinessStateCycleLuteal, 'Лютеиновая')
  assert.equal(translations.ru.budgetRemShort, 'Осталось')
  assert.equal(translations.en.budgetRemShort, 'Left')
  assert.equal(translations.ru.steps7dAvg, 'Среднее за 7 дней')
  assert.equal(translations.en.steps7dAvg, '7-day average')
  assert.equal(translations.ru.wDebtLabel, 'Долг за 14 ночей')
  assert.equal(translations.en.wDebtLabel, '14-night debt')
  assert.equal(translations.ru.wEffortRpeAvg, 'Средний RPE')
  assert.equal(translations.en.wEffortRpeAvg, 'Average RPE')
  assert.equal(translations.ru.sleepRhythmSocialJetlag, 'Социальный джетлаг')
  assert.equal(translations.ru.colHrAvgMax, 'Пульс (средний / максимум)')
  assert.equal(translations.en.colHrAvgMax, 'HR (Average / Maximum)')
  assert.equal(translations.en.planPrevDay, '← Previous Day')

  for (const [locale, dict] of [
    ['en', translations.en],
    ['ru', translations.ru],
  ] as const) {
    for (const [k, v] of Object.entries(dict)) {
      if (typeof v === 'string') {
        assert.equal(v.includes('—'), false, `${locale}.${k} contains em-dash`)
      } else if (Array.isArray(v)) {
        for (const item of v) {
          assert.equal(item.includes('—'), false, `${locale}.${k} array item contains em-dash`)
        }
      }
    }
  }
})

test('UI-28 switches RU strings between male and female forms without changing EN', () => {
  assert.equal(translateKey('ru', 'readinessGo', 'male'), 'ГОТОВ')
  assert.equal(translateKey('ru', 'readinessGo', 'female'), 'ГОТОВА')
  assert.equal(translateKey('ru', 'readinessVerdictGo', 'male'), 'Готов к ключевой тренировке')
  assert.equal(translateKey('ru', 'readinessVerdictGo', 'female'), 'Готова к ключевой тренировке')
  assert.equal(translateKey('ru', 'goCautionMin', 'female'), 'Пороги ГОТОВА / ОСТОРОЖНО')
  assert.equal(translateKey('ru', 'marathonJokerGoodLuck', 'female'), 'Да ты шутница!')
  assert.equal(translateKey('en', 'readinessGo', 'female'), 'GO')
  assert.equal(translateKey('en', 'readinessVerdictGo', 'female'), 'Ready for a key session')

  for (const [k, v] of Object.entries(ruFemaleOverrides)) {
    assert.equal(String(v).includes('—'), false, `ruFemaleOverrides.${k} contains em-dash`)
  }

  const baseDraft = configToDraft({
    personal: {
      age: 30,
      gender: 'female',
      hrv_baseline_days: 60,
      hrv_night_hours: [0, 8],
      resting_hr_baseline_days: 30,
      rr_baseline_days: 14,
      rr_spike_threshold: 1.5,
      wrist_temp_baseline_days: 14,
      wrist_temp_spike_threshold: 0.5,
      deep_sleep_goal_min: 90,
      rem_sleep_goal_min: 110,
      total_sleep_goal_min: 480,
      max_safe_asymmetry: 3.0,
      max_hard_asymmetry: 5.0,
      max_hr: 190,
      daily_steps_goal: 10000,
      marathon_goal: null,
      calibration_factor: 1.0,
    },
    reference_race: null,
    recovery_weights: { hrv: 0.45, sleep: 0.25, rhr: 0.3, stress: 0 },
    acwr: {
      acute_days: 7,
      chronic_days: 42,
      seed_days: 28,
      sweet_spot_low: 0.8,
      sweet_spot_high: 1.3,
      danger_threshold: 1.5,
      detraining_below: 0.8,
      target_acwr: 1.1,
      max_weekly_increase: 0.15,
      max_gap_fill_days: 3,
    },
    workout_intensity: {},
    readiness_gate: {
      go_recovery_min: 45,
      caution_recovery_min: 55,
      low_days_nogo: 3,
      trend_window_days: 4,
      hrv_z_caution: -0.75,
    },
    run_vdot: {
      window_days: 42,
      min_runs: 3,
      min_distance_km: 3.0,
      min_duration_min: 15.0,
      calibration_factor: 1.0,
    },
    gap_lookback_days: 30,
  })
  assert.match(validateAthleteDraft(baseDraft, 'ru')['readiness_gate.caution_recovery_min'] ?? '', /ГОТОВА/)
  baseDraft.personal.gender = 'male'
  assert.match(validateAthleteDraft(baseDraft, 'ru')['readiness_gate.caution_recovery_min'] ?? '', /«ГОТОВ»/)
})
