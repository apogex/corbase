import assert from 'node:assert/strict'
import test from 'node:test'
import { translations } from '../src/i18n/translations'
import {
  SLEEP_OPTIMAL_MAX,
  SLEEP_OPTIMAL_MIN,
  computeNextSleepSliderValue,
  computeOptimalBoundaryTicks,
  computeSleepZoneSegments,
  computeZoneBoundaryTicks,
  formatSleepGoalAriaDuration,
  formatSleepGoalTick,
  getSleepZoneTone,
} from '../src/utils/sleepGoalZones'

function assertClose(actual: number, expected: number, eps = 1e-4, msg?: string) {
  assert.ok(Math.abs(actual - expected) < eps, msg ?? `Expected ${actual} to be close to ${expected}`)
}

test('computeSleepZoneSegments returns 5 NSF/AASM zones for standard 300..660 range', () => {
  const segs = computeSleepZoneSegments(300, 660)
  assert.equal(segs.length, 5)
  assert.deepEqual(
    segs.map((s) => [s.id, s.tone]),
    [
      ['short_high', 'danger'],
      ['short_mild', 'caution'],
      ['optimal', 'optimal'],
      ['long_mild', 'caution'],
      ['long_high', 'danger'],
    ],
  )
  const totalWidth = segs.reduce((sum, s) => sum + s.widthPct, 0)
  assertClose(totalWidth, 100)
  const optimal = segs.find((s) => s.id === 'optimal')!
  assertClose(optimal.leftPct, 100 / 3)
  assertClose(optimal.widthPct, 100 / 3)
})

test('computeSleepZoneSegments clips narrow SleepRhythmPage range (390..540)', () => {
  const segs = computeSleepZoneSegments(390, 540)
  assert.equal(segs.length, 2)
  assert.equal(segs[0].id, 'short_mild')
  assertClose(segs[0].leftPct, 0)
  assertClose(segs[0].widthPct, 20)
  assert.equal(segs[1].id, 'optimal')
  assertClose(segs[1].leftPct, 20)
  assertClose(segs[1].widthPct, 80)
  for (const s of segs) {
    assert.ok(s.widthPct > 0)
  }
  assertClose(segs.reduce((sum, s) => sum + s.widthPct, 0), 100)
})

test('computeSleepZoneSegments returns single optimal segment for 420..540', () => {
  const segs = computeSleepZoneSegments(420, 540)
  assert.equal(segs.length, 1)
  assert.equal(segs[0].id, 'optimal')
  assert.equal(segs[0].tone, 'optimal')
  assertClose(segs[0].leftPct, 0)
  assertClose(segs[0].widthPct, 100)
})

test('computeSleepZoneSegments covers extended 240..720 range with no gaps', () => {
  const segs = computeSleepZoneSegments(240, 720)
  assert.equal(segs.length, 5)
  assertClose(segs[0].leftPct, 0)
  assertClose(segs[0].startMin, 240)
  assertClose(segs[4].endMin, 720)
  for (let i = 1; i < segs.length; i++) {
    assertClose(segs[i].leftPct, segs[i - 1].leftPct + segs[i - 1].widthPct)
  }
  assertClose(segs.reduce((sum, s) => sum + s.widthPct, 0), 100)
})

test('computeSleepZoneSegments handles degenerate range safely', () => {
  assert.deepEqual(computeSleepZoneSegments(480, 480), [])
  assert.deepEqual(computeSleepZoneSegments(540, 420), [])
  assert.deepEqual(computeSleepZoneSegments(NaN, 600), [])
})

test('computeOptimalBoundaryTicks returns strictly interior 7h/9h ticks', () => {
  const standard = computeOptimalBoundaryTicks(300, 660)
  assert.equal(standard.length, 2)
  assert.equal(standard[0].minutes, SLEEP_OPTIMAL_MIN)
  assertClose(standard[0].pct, 100 / 3)
  assert.equal(standard[1].minutes, SLEEP_OPTIMAL_MAX)
  assertClose(standard[1].pct, 200 / 3)

  const clipped = computeOptimalBoundaryTicks(390, 540)
  assert.equal(clipped.length, 1)
  assert.equal(clipped[0].minutes, SLEEP_OPTIMAL_MIN)
  assertClose(clipped[0].pct, 20)

  assert.deepEqual(computeOptimalBoundaryTicks(420, 540), [])
})

test('computeZoneBoundaryTicks returns 6h/7h/8h/9h/10h ticks with optimal vs zone kind', () => {
  const standard = computeZoneBoundaryTicks(300, 660)
  assert.deepEqual(
    standard.map((t) => [t.minutes, t.kind]),
    [
      [360, 'zone'],
      [420, 'optimal'],
      [480, 'zone'],
      [540, 'optimal'],
      [600, 'zone'],
    ],
  )
  assertClose(standard[0].pct, 100 / 6)
  assertClose(standard[1].pct, 100 / 3)
  assertClose(standard[2].pct, 50)
  assertClose(standard[3].pct, 200 / 3)
  assertClose(standard[4].pct, 500 / 6)

  const narrow = computeZoneBoundaryTicks(390, 540)
  assert.deepEqual(
    narrow.map((t) => [t.minutes, t.kind]),
    [
      [420, 'optimal'],
      [480, 'zone'],
    ],
  )
  assertClose(narrow[0].pct, 20)
  assertClose(narrow[1].pct, 60)

  const mid = computeZoneBoundaryTicks(360, 600)
  assert.deepEqual(
    mid.map((t) => [t.minutes, t.kind]),
    [
      [420, 'optimal'],
      [480, 'zone'],
      [540, 'optimal'],
    ],
  )
  assertClose(mid[0].pct, 25)
  assertClose(mid[1].pct, 50)
  assertClose(mid[2].pct, 75)
})

test('computeNextSleepSliderValue handles keyboard steps, jumps, clamping, and ignores other keys', () => {
  assert.equal(computeNextSleepSliderValue(480, 'ArrowLeft', 300, 660, 15), 465)
  assert.equal(computeNextSleepSliderValue(480, 'ArrowDown', 300, 660, 15), 465)
  assert.equal(computeNextSleepSliderValue(480, 'ArrowRight', 300, 660, 15), 495)
  assert.equal(computeNextSleepSliderValue(480, 'ArrowUp', 300, 660, 15), 495)
  assert.equal(computeNextSleepSliderValue(480, 'PageDown', 300, 660, 15), 420)
  assert.equal(computeNextSleepSliderValue(480, 'PageUp', 300, 660, 15), 540)
  assert.equal(computeNextSleepSliderValue(480, 'Home', 300, 660, 15), 300)
  assert.equal(computeNextSleepSliderValue(480, 'End', 300, 660, 15), 660)
  assert.equal(computeNextSleepSliderValue(300, 'ArrowLeft', 300, 660, 15), 300)
  assert.equal(computeNextSleepSliderValue(660, 'ArrowRight', 300, 660, 15), 660)
  assert.equal(computeNextSleepSliderValue(315, 'PageDown', 300, 660, 15), 300)
  assert.equal(computeNextSleepSliderValue(645, 'PageUp', 300, 660, 15), 660)
  assert.equal(computeNextSleepSliderValue(480, 'Tab', 300, 660, 15), null)
  assert.equal(computeNextSleepSliderValue(480, 'Enter', 300, 660, 15), null)
})

test('getSleepZoneTone classifies boundaries according to NSF/AASM ranges', () => {
  const expected: Array<[number, string]> = [
    [300, 'danger'],
    [359, 'danger'],
    [360, 'caution'],
    [419, 'caution'],
    [420, 'optimal'],
    [480, 'optimal'],
    [540, 'optimal'],
    [541, 'caution'],
    [600, 'caution'],
    [601, 'danger'],
    [660, 'danger'],
  ]
  for (const [min, tone] of expected) {
    assert.equal(getSleepZoneTone(min), tone, `Expected ${min} min to be ${tone}`)
  }
})

test('formatSleepGoalTick and formatSleepGoalAriaDuration format EN/RU cleanly', () => {
  assert.equal(formatSleepGoalTick(300, 'en'), '5h 00m')
  assert.equal(formatSleepGoalTick(420, 'ru'), '7ч 00м')
  assert.equal(formatSleepGoalTick(495, 'en'), '8h 15m')
  assert.equal(formatSleepGoalTick(540, 'ru'), '9ч 00м')

  assert.equal(formatSleepGoalAriaDuration(480, 'en'), '8 hours 00 minutes')
  assert.equal(formatSleepGoalAriaDuration(61, 'en'), '1 hour 01 minute')
  assert.equal(formatSleepGoalAriaDuration(480, 'ru'), '8 часов 00 минут')
  assert.equal(formatSleepGoalAriaDuration(555, 'ru'), '9 часов 15 минут')
  assert.equal(formatSleepGoalAriaDuration(61, 'ru'), '1 час 01 минута')
  assert.equal(formatSleepGoalAriaDuration(262, 'ru'), '4 часа 22 минуты')
})

test('UI-38 sleepGoal translations exist in EN/RU without em-dash or trailing period', () => {
  const keys = [
    'sleepGoalRecommendedLegend',
    'sleepGoalZoneOptimal',
    'sleepGoalZoneCaution',
    'sleepGoalZoneDanger',
  ] as const

  for (const lang of ['en', 'ru'] as const) {
    for (const key of keys) {
      const value = translations[lang][key]
      assert.ok(value && value.length > 0, `Missing translations.${lang}.${key}`)
      assert.equal(value.includes('\u2014'), false, `Unexpected em-dash in translations.${lang}.${key}`)
      assert.equal(value.endsWith('.'), false, `Unexpected trailing period in translations.${lang}.${key}`)
    }
  }
})
