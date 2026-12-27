import assert from 'node:assert/strict'
import test from 'node:test'
import type { MetricYScale } from '../src/api/client'
import { translations } from '../src/i18n/translations'
import {
  SLEEP_DEBT_Y_SCALE,
  SPARKLINE_Y_SCALES,
  computeYAxisBounds,
  formatAxisValue,
  minMaxFinite,
  roundToStepPrecision,
} from '../src/utils/chartScale'
import { formatDate, formatMenstrualFlowLevel, formatUnit, spansMultipleYears } from '../src/utils/format'

function makeScale(overrides: Partial<MetricYScale> = {}): MetricYScale {
  return {
    hard_min: null,
    hard_max: null,
    clamp_mode: 'soft_expand',
    min_span: null,
    soft_min: null,
    soft_max: null,
    start_at_zero: false,
    integer_ticks: false,
    nice_steps: [],
    outlier_policy: 'expand',
    ...overrides,
  }
}

test('computeYAxisBounds handles strict percentage metrics and outliers', () => {
  const spo2 = makeScale({
    hard_min: 0,
    hard_max: 100,
    clamp_mode: 'strict',
    min_span: 4,
    soft_max: 100,
    outlier_policy: 'clip_and_badge',
  })
  assert.deepEqual(computeYAxisBounds(99, 99, spo2), { min: 96, max: 100, interval: 1 })
  const spo2Outlier = computeYAxisBounds(95, 105, spo2)
  assert.equal(spo2Outlier.max, 100)
  assert.ok(spo2Outlier.min >= 0)

  const steadiness = makeScale({
    hard_min: 0,
    hard_max: 100,
    clamp_mode: 'strict',
    min_span: 10,
    soft_max: 100,
    outlier_policy: 'clip_and_badge',
  })
  assert.deepEqual(computeYAxisBounds(99.7, 99.7, steadiness), { min: 90, max: 100, interval: 2 })

  const recovery = makeScale({
    hard_min: 0,
    hard_max: 100,
    clamp_mode: 'strict',
    min_span: 30,
    soft_min: 25,
    soft_max: 65,
    outlier_policy: 'clip_and_badge',
  })
  const recBounds = computeYAxisBounds(40, 48, recovery, [25, 65])
  assert.ok(recBounds.min >= 0 && recBounds.min <= 25)
  assert.ok(recBounds.max <= 100 && recBounds.max >= 65)
})

test('computeYAxisBounds handles strict temperatures and flat sensor readings', () => {
  const bodyTemp = makeScale({
    hard_min: 32,
    hard_max: 45,
    clamp_mode: 'strict',
    min_span: 1.2,
    nice_steps: [0.2, 0.5, 1, 2],
    outlier_policy: 'clip_and_badge',
  })
  const flat = computeYAxisBounds(36.6, 36.6, bodyTemp)
  assert.equal(flat.min, 36)
  assert.equal(flat.max, 37.2)
  assert.equal(flat.interval, 0.2)

  const outlier = computeYAxisBounds(36.5, 50, bodyTemp)
  assert.equal(outlier.max, 45)
  assert.ok(outlier.min >= 32)
})

test('computeYAxisBounds enforces integer ticks for ratings and counters', () => {
  const rpe = makeScale({
    hard_min: 0,
    hard_max: 10,
    clamp_mode: 'strict',
    start_at_zero: true,
    integer_ticks: true,
    min_span: 10,
    outlier_policy: 'clip_and_badge',
  })
  const rpeBounds = computeYAxisBounds(4, 8, rpe)
  assert.equal(rpeBounds.min, 0)
  assert.equal(rpeBounds.max, 10)
  assert.ok(Number.isInteger(rpeBounds.interval))

  const flow = makeScale({
    hard_min: 0,
    hard_max: 3,
    clamp_mode: 'strict',
    start_at_zero: true,
    integer_ticks: true,
    min_span: 3,
    outlier_policy: 'clip_and_badge',
  })
  const flowBounds = computeYAxisBounds(1, 2, flow)
  assert.equal(flowBounds.min, 0)
  assert.equal(flowBounds.max, 3)
  assert.equal(flowBounds.interval, 1)

  const fallen = makeScale({
    hard_min: 0,
    clamp_mode: 'strict',
    start_at_zero: true,
    integer_ticks: true,
    min_span: 2,
    outlier_policy: 'clip_and_badge',
  })
  const fallenBounds = computeYAxisBounds(0, 1, fallen)
  assert.equal(fallenBounds.min, 0)
  assert.ok(fallenBounds.interval >= 1 && Number.isInteger(fallenBounds.interval))
})

test('computeYAxisBounds preserves non-negative floors and signed vitals deltas', () => {
  const hrv = makeScale({ hard_min: 0, min_span: 15, integer_ticks: true })
  const hrvBounds = computeYAxisBounds(5, 6, hrv)
  assert.ok(hrvBounds.min >= 0)
  assert.ok(hrvBounds.max - hrvBounds.min >= 15)

  const steps = makeScale({
    hard_min: 0,
    clamp_mode: 'strict',
    start_at_zero: true,
    integer_ticks: true,
    min_span: 1000,
    outlier_policy: 'clip_and_badge',
  })
  const stepsBounds = computeYAxisBounds(0, 100, steps)
  assert.equal(stepsBounds.min, 0)
  assert.ok(stepsBounds.max >= 1000)

  const vitals = makeScale({
    hard_min: -3,
    hard_max: 4,
    soft_min: -0.4,
    soft_max: 0.6,
    min_span: 1.0,
    nice_steps: [0.1, 0.2, 0.5, 1],
  })
  const vitalsBounds = computeYAxisBounds(-0.1, 0.2, vitals, [0, 0.35, 0.5])
  assert.ok(vitalsBounds.min <= -0.4)
  assert.ok(vitalsBounds.max >= 0.6)
})

test('computeYAxisBounds allows soft_expand metrics to grow beyond physiological hints', () => {
  const vo2 = makeScale({ hard_min: 10, min_span: 5 })
  const vo2Bounds = computeYAxisBounds(52, 92, vo2)
  assert.ok(vo2Bounds.max >= 92)
  assert.ok(vo2Bounds.min >= 10)

  const weight = makeScale({ hard_min: 20, min_span: 2 })
  const weightBounds = computeYAxisBounds(70, 185, weight)
  assert.ok(weightBounds.max >= 185)
  assert.ok(weightBounds.min >= 20)
})

test('formatAxisValue and roundToStepPrecision prevent floating-point tails', () => {
  assert.equal(roundToStepPrecision(0.1 + 0.2, 0.1), 0.3)
  assert.equal(formatAxisValue(0.1 + 0.2, 0.1), '0.3')
  assert.equal(formatAxisValue(0.05 + 0.1, 0.05), '0.15')
  assert.equal(formatAxisValue(-0, 0.1), '0')
  assert.equal(formatAxisValue(12.0000000002), '12')
})

test('Phase 2 sleep debt and sparkline scales produce sane bounds', () => {
  const flatDebt = computeYAxisBounds(0, 0, SLEEP_DEBT_Y_SCALE, [0])
  assert.ok(flatDebt.min <= -60)
  assert.ok(flatDebt.max >= 60)
  assert.equal(flatDebt.interval % 30, 0)

  const negDebt = computeYAxisBounds(-300, -10, SLEEP_DEBT_Y_SCALE, [0])
  assert.ok(negDebt.min <= -300)
  assert.ok(negDebt.max >= 60)

  const hrvSpark = computeYAxisBounds(42, 42, SPARKLINE_Y_SCALES.hrv)
  assert.ok(hrvSpark.min >= 0)
  assert.ok(hrvSpark.max > hrvSpark.min)

  const stepsSpark = computeYAxisBounds(0, 50, SPARKLINE_Y_SCALES.steps)
  assert.equal(stepsSpark.min, 0)
  assert.ok(stepsSpark.max >= 1000)
})

test('EN and RU translations remain symmetric including outside-scale badge keys', () => {
  const enKeys = Object.keys(translations.en).sort()
  const ruKeys = Object.keys(translations.ru).sort()
  assert.deepEqual(enKeys, ruKeys)
  assert.ok('chartOutsideScale' in translations.en)
  assert.ok('chartOutsideScaleTip' in translations.en)
})

test('spansMultipleYears detects year boundaries and formatDate keeps years consistent', () => {
  assert.equal(spansMultipleYears([]), false)
  assert.equal(spansMultipleYears([null, '', 'bad']), false)
  assert.equal(spansMultipleYears(['2026-01-01', '2026-06-15', '2026-12-31']), false)
  assert.equal(spansMultipleYears(['2025-08-09', '2026-08-08']), true)
  assert.equal(spansMultipleYears([null, '2025-12-31', '2026-01-01']), true)

  const curYear = new Date().getFullYear()
  const prevYear = curYear - 1
  assert.equal(formatDate(`${prevYear}-08-09`, 'ru', { alwaysShowYear: true }), `9\u00A0Авг\u00A0${prevYear}`)
  assert.equal(formatDate(`${curYear}-01-01`, 'ru', { alwaysShowYear: true }), `1\u00A0Янв\u00A0${curYear}`)
  assert.equal(formatDate(`${prevYear}-08-09`, 'en', { alwaysShowYear: true }), `Aug\u00A09,\u00A0${prevYear}`)
  assert.equal(formatDate(`${curYear}-01-01`, 'en', { alwaysShowYear: true }), `Jan\u00A01,\u00A0${curYear}`)
})

test('Cycle Tracking units and Menstrual Flow severity labels are localized in RU and EN', () => {
  assert.equal(formatUnit('flow', 'ru'), 'ур.')
  assert.equal(formatUnit('result', 'ru'), 'зап.')
  assert.equal(formatUnit('type', 'ru'), 'тип')
  assert.equal(formatUnit('status', 'ru'), 'статус')

  assert.equal(formatMenstrualFlowLevel(0, 'ru'), '')
  assert.equal(formatMenstrualFlowLevel(1, 'ru'), 'Лёгкие')
  assert.equal(formatMenstrualFlowLevel(2, 'ru'), 'Умеренные')
  assert.equal(formatMenstrualFlowLevel(3, 'ru'), 'Обильные')
  assert.equal(formatMenstrualFlowLevel(1, 'en'), 'Light')
  assert.equal(formatMenstrualFlowLevel(2, 'en'), 'Medium')
  assert.equal(formatMenstrualFlowLevel(3, 'en'), 'Heavy')
})

test('minMaxFinite computes bounds in O(n) without call-stack overflow', () => {
  assert.equal(minMaxFinite([]), null)
  assert.equal(minMaxFinite([Number.NaN, Infinity, -Infinity]), null)
  assert.deepEqual(minMaxFinite([42]), [42, 42])
  assert.deepEqual(minMaxFinite([Number.NaN, -10.5, 0, Infinity, 7.25, -Infinity]), [-10.5, 7.25])

  // Large array that would throw RangeError with Math.min(...arr)
  const big = Array.from({ length: 200_000 }, (_, i) => i - 50_000)
  assert.deepEqual(minMaxFinite(big), [-50_000, 149_999])
})
