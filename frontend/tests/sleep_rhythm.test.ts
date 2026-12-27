import assert from 'node:assert/strict'
import test from 'node:test'

import type { SleepRhythmNight } from '../src/api/client'
import { formatDateRange } from '../src/utils/format'
import {
  computeAlignedMarkerPositions,
  computeGanttAxisBounds,
  computeSleepRhythmStats,
  formatClockH,
  formatDaysCount,
  formatDeltaMinShort,
  formatNightsCount,
  formatShiftDurationMin,
  formatSignedDurationMin,
  getNightDeltaLevel,
} from '../src/utils/sleepRhythm'

function makeNight(overrides: Partial<SleepRhythmNight> & { day: string }): SleepRhythmNight {
  return {
    weekday: 0,
    is_weekend: false,
    has_data: true,
    bed_h: 23.0,
    wake_h: 31.0,
    midpoint_h: 27.0,
    asleep_min: 450,
    deep_min: 80,
    core_min: 270,
    rem_min: 100,
    awake_min: 20,
    efficiency_pct: 95,
    sleep_score: 88,
    hrv_ms: 55,
    rhr_bpm: 52,
    recovery_score: 72,
    segments: [],
    ...overrides,
  }
}

test('formatClockH wraps hours past midnight and handles 60-minute rounding rollover', () => {
  assert.equal(formatClockH(23.5), '23:30')
  assert.equal(formatClockH(24.0), '00:00')
  assert.equal(formatClockH(31.25), '07:15')
  assert.equal(formatClockH(23.999), '00:00')
  assert.equal(formatClockH(null), '—')
})

test('formatSignedDurationMin formats signed hours/minutes in EN and RU', () => {
  assert.equal(formatSignedDurationMin(450, 'en'), '7h 30m')
  assert.equal(formatSignedDurationMin(-90, 'en', { signed: true }), '-1h 30m')
  assert.equal(formatSignedDurationMin(45, 'en', { signed: true, alwaysShowHours: true }), '+0h 45m')
  assert.equal(formatSignedDurationMin(-30, 'ru', { signed: true }), '-30м')
  assert.equal(formatSignedDurationMin(480, 'ru'), '8ч 00м')
})

test('computeSleepRhythmStats excludes gap nights and reacts to goalMin slider', () => {
  const nights: SleepRhythmNight[] = [
    makeNight({
      day: '2026-12-06',
      weekday: 6,
      is_weekend: true,
      bed_h: 24.0,
      wake_h: 32.0,
      midpoint_h: 28.0,
      asleep_min: 480,
    }),
    makeNight({
      day: '2026-12-05',
      weekday: 5,
      is_weekend: true,
      has_data: false,
      bed_h: null,
      wake_h: null,
      midpoint_h: null,
      asleep_min: null,
      efficiency_pct: null,
    }),
    makeNight({
      day: '2026-12-04',
      weekday: 4,
      is_weekend: false,
      bed_h: 23.0,
      wake_h: 31.0,
      midpoint_h: 27.0,
      asleep_min: 420,
    }),
  ]

  const stats450 = computeSleepRhythmStats(nights, 450)
  assert.equal(stats450.windowDays, 3)
  assert.equal(stats450.recordedNights, 2)
  assert.equal(stats450.cumulativeDebtMin, 0)
  assert.equal(stats450.debtLevel, 'balanced')
  assert.equal(stats450.bedtimeSdMin, 30)
  assert.equal(stats450.consistencyLevel, 'consistent')
  assert.equal(stats450.socialJetlagMin, 60)
  assert.equal(stats450.jetlagLevel, 'shifted')
  assert.equal(stats450.debtSeries.length, 2)
  assert.equal(stats450.debtSeries[0].day, '2026-12-04')
  assert.equal(stats450.debtSeries[0].cumulative_min, -30)
  assert.equal(stats450.debtSeries[1].cumulative_min, 0)

  // Raising goal to 540 min creates -180m moderate debt over the 2 recorded nights
  const stats540 = computeSleepRhythmStats(nights, 540)
  assert.equal(stats540.cumulativeDebtMin, -180)
  assert.equal(stats540.debtLevel, 'moderate')
})

test('computeGanttAxisBounds expands dynamically for early bedtimes and late wakes', () => {
  const defaultBounds = computeGanttAxisBounds([makeNight({ day: '2026-12-01' })])
  assert.equal(defaultBounds.minH, 21.5)
  assert.equal(defaultBounds.maxH, 33.5)

  const wideBounds = computeGanttAxisBounds([
    makeNight({
      day: '2026-12-01',
      bed_h: 20.25,
      wake_h: 35.25,
    }),
  ])
  assert.ok(wideBounds.minH <= 20.0)
  assert.ok(wideBounds.maxH >= 35.5)
})

test('formatNightsCount handles Russian and English plural forms', () => {
  assert.equal(formatNightsCount(1, 'ru'), '1 ночь')
  assert.equal(formatNightsCount(2, 'ru'), '2 ночи')
  assert.equal(formatNightsCount(4, 'ru'), '4 ночи')
  assert.equal(formatNightsCount(5, 'ru'), '5 ночей')
  assert.equal(formatNightsCount(11, 'ru'), '11 ночей')
  assert.equal(formatNightsCount(14, 'ru'), '14 ночей')
  assert.equal(formatNightsCount(21, 'ru'), '21 ночь')
  assert.equal(formatNightsCount(22, 'ru'), '22 ночи')
  assert.equal(formatNightsCount(25, 'ru'), '25 ночей')
  assert.equal(formatNightsCount(30, 'ru'), '30 ночей')

  assert.equal(formatNightsCount(1, 'en'), '1 night')
  assert.equal(formatNightsCount(14, 'en'), '14 nights')
})

test('formatDeltaMinShort and formatShiftDurationMin switch to Xh YYm above 59 minutes', () => {
  assert.equal(formatDeltaMinShort(-59, 'en'), '-59m')
  assert.equal(formatDeltaMinShort(-60, 'en'), '-1h 00m')
  assert.equal(formatDeltaMinShort(-85, 'en'), '-1h 25m')
  assert.equal(formatDeltaMinShort(125, 'en'), '+2h 05m')
  assert.equal(formatDeltaMinShort(-85, 'ru'), '-1ч 25м')

  assert.equal(formatShiftDurationMin(30, 'en', { plusMinus: true }), '±30 min')
  assert.equal(formatShiftDurationMin(75, 'en', { plusMinus: true }), '±1h 15m')
  assert.equal(formatShiftDurationMin(45, 'ru', { signed: true }), '+45 мин')
  assert.equal(formatShiftDurationMin(-75, 'ru', { signed: true }), '-1ч 15м')
})

test('getNightDeltaLevel classifies met, mild (<= 1h), and severe (> 1h) deficits', () => {
  assert.equal(getNightDeltaLevel(15), 'met')
  assert.equal(getNightDeltaLevel(0), 'met')
  assert.equal(getNightDeltaLevel(-1), 'mild')
  assert.equal(getNightDeltaLevel(-60), 'mild')
  assert.equal(getNightDeltaLevel(-61), 'severe')
  assert.equal(getNightDeltaLevel(-191), 'severe')
})

test('computeAlignedMarkerPositions keeps well-spaced markers exact and separates tight ones', () => {
  const spaced = computeAlignedMarkerPositions(20, 50, 80, 22)
  assert.deepEqual(spaced, { bed: 20, mid: 50, wake: 80 })

  const tight = computeAlignedMarkerPositions(45, 50, 55, 22)
  assert.ok(tight.bed !== null && tight.mid !== null && tight.wake !== null)
  assert.ok(tight.mid - tight.bed >= 22)
  assert.ok(tight.wake - tight.mid >= 22)
  assert.ok(tight.bed >= 4 && tight.wake <= 96)
})

test('formatDaysCount handles Russian and English plural forms', () => {
  assert.equal(formatDaysCount(1, 'ru'), '1 день')
  assert.equal(formatDaysCount(2, 'ru'), '2 дня')
  assert.equal(formatDaysCount(4, 'ru'), '4 дня')
  assert.equal(formatDaysCount(5, 'ru'), '5 дней')
  assert.equal(formatDaysCount(11, 'ru'), '11 дней')
  assert.equal(formatDaysCount(21, 'ru'), '21 день')
  assert.equal(formatDaysCount(22, 'ru'), '22 дня')

  assert.equal(formatDaysCount(1, 'en'), '1 day')
  assert.equal(formatDaysCount(2, 'en'), '2 days')
})

test('computeSleepRhythmStats credits daytime naps to sleep debt while preserving main sleep KPIs', () => {
  const nights: SleepRhythmNight[] = [
    makeNight({
      day: '2026-12-26',
      weekday: 5,
      is_weekend: true,
      has_data: false,
      has_nap: true,
      nap_min: 70,
      bed_h: null,
      wake_h: null,
      midpoint_h: null,
      asleep_min: null,
      efficiency_pct: null,
    }),
    makeNight({
      day: '2026-12-25',
      weekday: 4,
      is_weekend: false,
      bed_h: 22.7,
      wake_h: 29.98,
      midpoint_h: 26.34,
      asleep_min: 437,
      nap_min: 67.7,
      has_nap: true,
    }),
  ]

  const stats480 = computeSleepRhythmStats(nights, 480)
  assert.equal(stats480.recordedNights, 1)
  assert.equal(stats480.avgAsleepMin, 437)
  assert.equal(stats480.totalNapMin, 67.7)
  assert.equal(stats480.napDays, 1)
  assert.equal(stats480.cumulativeDebtMin, 24.7)
  assert.equal(stats480.debtSeries.length, 1)
  assert.equal(stats480.debtSeries[0].nap_min, 67.7)
  assert.equal(stats480.debtSeries[0].total_asleep_min, 504.7)

  const stats510 = computeSleepRhythmStats(nights, 510)
  assert.equal(stats510.cumulativeDebtMin, -5.3)
})

test('formatDateRange alwaysShowBothMonths keeps consistent range format', () => {
  const curY = new Date().getFullYear()
  const prevY = curY - 1

  // Same month in current year
  assert.equal(formatDateRange(`${curY}-04-06`, `${curY}-04-19`, 'ru'), '6–19 Апр')
  assert.equal(
    formatDateRange(`${curY}-04-06`, `${curY}-04-19`, 'ru', { alwaysShowBothMonths: true }),
    '6 Апр – 19 Апр',
  )
  assert.equal(formatDateRange(`${curY}-04-06`, `${curY}-04-19`, 'en'), 'Apr 6–19')
  assert.equal(
    formatDateRange(`${curY}-04-06`, `${curY}-04-19`, 'en', { alwaysShowBothMonths: true }),
    'Apr 6 – Apr 19',
  )

  // Cross-month in current year
  assert.equal(
    formatDateRange(`${curY}-03-23`, `${curY}-04-05`, 'ru', { alwaysShowBothMonths: true }),
    '23 Мар – 5 Апр',
  )
  assert.equal(
    formatDateRange(`${curY}-03-23`, `${curY}-04-05`, 'en', { alwaysShowBothMonths: true }),
    'Mar 23 – Apr 5',
  )

  // Same month in past year
  assert.equal(
    formatDateRange(`${prevY}-04-06`, `${prevY}-04-19`, 'ru', { alwaysShowBothMonths: true }),
    `6 Апр – 19 Апр ${prevY}`,
  )
  assert.equal(
    formatDateRange(`${prevY}-04-06`, `${prevY}-04-19`, 'en', { alwaysShowBothMonths: true }),
    `Apr 6 – Apr 19, ${prevY}`,
  )

  // Cross-year
  assert.equal(
    formatDateRange(`${prevY}-12-29`, `${curY}-01-11`, 'ru', { alwaysShowBothMonths: true }),
    `29 Дек ${prevY} – 11 Янв ${curY}`,
  )
  assert.equal(
    formatDateRange(`${prevY}-12-29`, `${curY}-01-11`, 'en', { alwaysShowBothMonths: true }),
    `Dec 29, ${prevY} – Jan 11, ${curY}`,
  )

  // Always show year (even in current year)
  assert.equal(
    formatDateRange(`${curY}-01-12`, `${curY}-01-25`, 'ru', {
      alwaysShowBothMonths: true,
      alwaysShowYear: true,
    }),
    `12 Янв – 25 Янв ${curY}`,
  )
  assert.equal(
    formatDateRange(`${curY}-01-12`, `${curY}-01-25`, 'en', {
      alwaysShowBothMonths: true,
      alwaysShowYear: true,
    }),
    `Jan 12 – Jan 25, ${curY}`,
  )
  assert.equal(
    formatDateRange(`${curY}-03-23`, `${curY}-04-05`, 'ru', {
      alwaysShowBothMonths: true,
      alwaysShowYear: true,
    }),
    `23 Мар – 5 Апр ${curY}`,
  )
})
