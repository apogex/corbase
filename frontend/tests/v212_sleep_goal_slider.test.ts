import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { translations } from '../src/i18n/translations'
import {
  DEFAULT_DOCS_URL,
  DEFAULT_DOCS_URL_RU,
  DEFAULT_METHODOLOGY_URL,
  DEFAULT_METHODOLOGY_URL_RU,
} from '../src/utils/platform'
import {
  SLEEP_GOAL_UI_MAX,
  SLEEP_GOAL_UI_MIN,
  computeNextSleepSliderValue,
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
  assert.equal(computeNextSleepSliderValue(480, 'ArrowRight', 300, 660, 0), null)
  // Unaligned persisted values snap to the step grid
  assert.equal(computeNextSleepSliderValue(485, 'ArrowRight', 300, 660, 15), 495)
  assert.equal(computeNextSleepSliderValue(485, 'ArrowUp', 300, 660, 15), 495)
  assert.equal(computeNextSleepSliderValue(485, 'ArrowLeft', 300, 660, 15), 480)
  assert.equal(computeNextSleepSliderValue(485, 'ArrowDown', 300, 660, 15), 480)
  assert.equal(computeNextSleepSliderValue(485, 'PageUp', 300, 660, 15), 540)
  assert.equal(computeNextSleepSliderValue(485, 'PageDown', 300, 660, 15), 435)
})

test('SleepGoalSlider guards modifier keys, clamps ARIA values, supports disabled, and shares bounds', () => {
  assert.equal(SLEEP_GOAL_UI_MIN, 300)
  assert.equal(SLEEP_GOAL_UI_MAX, 660)

  const sliderSrc = readFileSync(
    new URL('../frontend/src/components/ui/SleepGoalSlider.tsx', `file://${process.cwd()}/`),
    'utf8',
  )
  assert.match(sliderSrc, /if \(disabled \|\| e\.metaKey \|\| e\.ctrlKey \|\| e\.altKey\) return/)
  assert.match(sliderSrc, /getSleepZoneTone\(clampedValue\)/)
  assert.match(sliderSrc, /formatSleepGoalAriaDuration\(clampedValue, lang\)/)
  assert.match(sliderSrc, /SLEEP_ZONE_BOUNDARIES/)
  assert.doesNotMatch(sliderSrc, /INTERIOR_LABEL_MINUTES/)
  assert.match(sliderSrc, /useMemo\(\(\) => computeSleepZoneSegments\(min, max\), \[min, max\]\)/)
  assert.match(sliderSrc, /useMemo\(\(\) => computeZoneBoundaryTicks\(min, max\), \[min, max\]\)/)
  assert.match(sliderSrc, /var\(--sleep-thumb-ring\)/)

  const basicTabSrc = readFileSync(
    new URL('../frontend/src/pages/settings/BasicSettingsTab.tsx', `file://${process.cwd()}/`),
    'utf8',
  )
  assert.match(basicTabSrc, /SLEEP_GOAL_UI_MIN/)
  assert.match(basicTabSrc, /SLEEP_GOAL_UI_MAX/)
  assert.match(basicTabSrc, /htmlFor="basic-sleep-goal-slider"/)
  assert.match(basicTabSrc, /id="basic-sleep-goal-slider"/)
  assert.match(basicTabSrc, /role="alert" className="text-left text-\[11px\] leading-snug text-rose-400"/)
  assert.doesNotMatch(basicTabSrc, /Number\(draft\.personal\.total_sleep_goal_min\) \|\| 480/)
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

test('UI-39 unifies RU sleep stage terminology to Russian labels', () => {
  assert.equal(translations.ru.deepLabel, 'Глубокий')
  assert.equal(translations.ru.remLabel, 'Быстрый')
  assert.equal(translations.ru.stageDeep, 'Глубокий сон')
  assert.equal(translations.ru.stageCore, 'Базовый сон')
  assert.equal(translations.ru.stageRem, 'Быстрый сон')
  assert.equal(translations.ru.stageAwake, 'Бодрствование')
  assert.equal(translations.ru.deepSleep, 'Глубокий сон')
  assert.equal(translations.ru.coreSleep, 'Базовый сон')
  assert.equal(translations.ru.remSleep, 'Быстрый сон')
  assert.equal(translations.ru.awakeTime, 'Бодрствование')
  assert.equal(translations.ru.avgDeepSleep, 'Средний глубокий')
  assert.equal(translations.ru.avgCoreSleep, 'Средний базовый')
  assert.equal(translations.ru.avgRemSleep, 'Средний быстрый')
  assert.equal(translations.ru.avgAwakeTime, 'Среднее бодрствование')
  assert.equal(translations.ru.settingsV2SleepStagesToggle, 'Фазы сна (глубокий и быстрый)')
  assert.equal(
    translations.ru.settingsV2SleepStagesGuide,
    'Обычный ориентир: глубокий 15-20%, быстрый 20-25% от общего сна',
  )
  assert.equal(translations.ru.wDescSleep.endsWith('.'), false)
  assert.equal(translations.en.sleepGoalDeepAria, 'Deep sleep goal')
  assert.equal(translations.en.sleepGoalRemAria, 'REM sleep goal')
  assert.equal(translations.ru.sleepGoalDeepAria, 'Цель глубокого сна')
  assert.equal(translations.ru.sleepGoalRemAria, 'Цель быстрого сна')

  assert.equal(translations.en.deepLabel, 'Deep')
  assert.equal(translations.en.remLabel, 'REM')
  assert.equal(translations.en.stageDeep, 'Deep')
  assert.equal(translations.en.stageCore, 'Core')
  assert.equal(translations.en.stageRem, 'REM')
  assert.equal(translations.en.stageAwake, 'Awake')

  const cyrillicRe = /[А-Яа-яЁё]/
  for (const [key, val] of Object.entries(translations.en)) {
    if (typeof val !== 'string') continue
    assert.equal(cyrillicRe.test(val), false, `Unexpected Cyrillic text in translations.en.${key}: ${val}`)
  }

  const ruSleepKeys: Array<keyof typeof translations.ru> = [
    'deepLabel',
    'remLabel',
    'stageDeep',
    'stageCore',
    'stageRem',
    'stageAwake',
    'deepSleep',
    'coreSleep',
    'remSleep',
    'awakeTime',
    'avgDeepSleep',
    'avgCoreSleep',
    'avgRemSleep',
    'avgAwakeTime',
    'settingsV2SleepStagesToggle',
    'settingsV2SleepStagesGuide',
    'sleepGoalDeepAria',
    'sleepGoalRemAria',
    'wDescSleep',
  ]
  const latinStageRe = /\b(Deep|Core|REM|Awake)\b/
  for (const key of ruSleepKeys) {
    const val = String(translations.ru[key])
    assert.equal(latinStageRe.test(val), false, `Unexpected Latin stage term in translations.ru.${key}: ${val}`)
  }
})

test('Sync QR code uses enlarged sizes, wider quiet zones, and click-to-enlarge modal', () => {
  assert.equal(translations.en.corbaseSyncQrEnlargeHint, 'Click to enlarge')
  assert.equal(translations.ru.corbaseSyncQrEnlargeHint, 'Нажмите, чтобы увеличить')

  const qrComponent = readFileSync(new URL('../frontend/src/components/CorbaseSyncQr.tsx', `file://${process.cwd()}/`), 'utf8')
  assert.match(qrComponent, /size=\{228\}/)
  assert.match(qrComponent, /quietZone === 'lg' \? 'p-3' : 'p-2\.5'/)

  const syncPage = readFileSync(new URL('../frontend/src/pages/SyncPage.tsx', `file://${process.cwd()}/`), 'utf8')
  assert.match(syncPage, /size=\{140\}/)
  assert.match(syncPage, /onClick=\{\(\) => setQrModalOpen\(true\)\}[\s\S]*?<CorbaseSyncQrImage/)
})

test('UI-41 adds Methodology link in Athlete Settings and Docs button in About', () => {
  assert.equal(DEFAULT_DOCS_URL, 'https://corbase.app/docs/')
  assert.equal(DEFAULT_DOCS_URL_RU, 'https://corbase.app/ru/docs/')
  assert.equal(DEFAULT_METHODOLOGY_URL, 'https://corbase.app/docs/methodology/')
  assert.equal(DEFAULT_METHODOLOGY_URL_RU, 'https://corbase.app/ru/docs/methodology/')

  assert.equal(translations.en.settingsV2MethodologyLink, 'Methodology')
  assert.equal(translations.ru.settingsV2MethodologyLink, 'Методология')
  assert.equal(translations.en.aboutDocs, 'Docs')
  assert.equal(translations.ru.aboutDocs, 'Документация')

  const settingsPage = readFileSync(new URL('../frontend/src/pages/SettingsPage.tsx', `file://${process.cwd()}/`), 'utf8')
  assert.match(settingsPage, /openExternalUrl\(\s*lang === 'ru' \? DEFAULT_METHODOLOGY_URL_RU : DEFAULT_METHODOLOGY_URL/)

  const aboutTab = readFileSync(new URL('../frontend/src/components/settings/AboutUpdatesTab.tsx', `file://${process.cwd()}/`), 'utf8')
  assert.match(aboutTab, /openExternalUrl\(lang === 'ru' \? DEFAULT_DOCS_URL_RU : DEFAULT_DOCS_URL\)/)
})
