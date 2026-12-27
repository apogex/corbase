import assert from 'node:assert/strict'
import test from 'node:test'
import type { MetricYScale } from '../src/api/client'
import { translations } from '../src/i18n/translations'
import { formatEventsCount } from '../src/utils/format'
import {
  IMPERIAL_PRESET_UNITS,
  METRIC_PRESET_UNITS,
  applyGlobalDimensionChange,
  applyGlobalPresetChange,
  applyMetricOverride,
  convertDelta,
  convertValue,
  detectDefaultUnitPreset,
  formatCompoundFtIn,
  formatCompoundStone,
  getConversionSpec,
  invertValue,
  resolveMetricUnit,
  transformYScale,
} from '../src/utils/units'

test('temperature absolute vs delta conversion accuracy', () => {
  const absF = getConversionSpec('body-temperature', '°C', '°F')
  assert.ok(absF)
  assert.ok(Math.abs((convertValue(37, absF) ?? 0) - 98.6) < 0.01)
  assert.ok(Math.abs((convertValue(0, absF) ?? 0) - 32.0) < 0.01)
  assert.ok(Math.abs((invertValue(98.6, absF) ?? 0) - 37.0) < 0.01)

  const deltaF = getConversionSpec('vitals-overview', '°C', '°F')
  assert.ok(deltaF)
  assert.ok(Math.abs((convertDelta(0.5, deltaF) ?? 0) - 0.9) < 0.001)
  assert.ok(Math.abs((convertDelta(0.35, deltaF) ?? 0) - 0.63) < 0.001)
  assert.ok(Math.abs((convertValue(0.35, deltaF) ?? 0) - 0.63) < 0.001)
})

test('distance, weight, compound rollover, and pace conversions', () => {
  const miSpec = getConversionSpec('walking-running-distance', 'km', 'mi')
  assert.ok(Math.abs((convertValue(10, miSpec) ?? 0) - 6.2137119) < 0.001)

  const swimM = getConversionSpec('swimming-distance', 'km', 'm')
  const swimYd = getConversionSpec('swimming-distance', 'km', 'yd')
  assert.equal(Math.round(convertValue(1.5, swimM) ?? 0), 1500)
  assert.equal(Math.round(convertValue(1.5, swimYd) ?? 0), 1640)

  const lbSpec = getConversionSpec('weight', 'kg', 'lb')
  assert.equal((convertValue(75, lbSpec) ?? 0).toFixed(1), '165.3')

  // Stone rollover: 75 kg = ~165.35 lb -> 165 lb = 11 st 11 lb; 14 lb -> +1 st 0 lb
  assert.equal(formatCompoundStone(75, 'en'), '11 st 11 lb')
  assert.equal(formatCompoundStone(14 * 0.45359237, 'en'), '1 st 0 lb')

  // Height ft/in rollover: 182.88 cm = 72 in -> 6'0" (never 5'12")
  assert.equal(formatCompoundFtIn(182.88), `6'0"`)
  assert.equal(formatCompoundFtIn(71.9 * 2.54), `6'0"`)

  // Inverse pace
  const paceKm = getConversionSpec('running-speed', 'km/h', 'min/km')
  const paceMi = getConversionSpec('running-speed', 'km/h', 'min/mi')
  assert.equal(paceKm?.formatValue(12, 'en'), '5:00 min/km')
  assert.equal(paceMi?.formatValue(12, 'en'), '8:03 min/mi')
  assert.equal(convertValue(0.05, paceKm), null)
  assert.equal(convertValue(0, paceMi), null)
})

test('transformYScale integrates cleanly with FEAT-12 MetricYScale', () => {
  const bodyTempScale: MetricYScale = {
    hard_min: 32,
    hard_max: 45,
    clamp_mode: 'strict',
    min_span: 1.2,
    soft_min: null,
    soft_max: null,
    start_at_zero: false,
    integer_ticks: false,
    nice_steps: [0.2, 0.5, 1, 2],
    outlier_policy: 'clip_and_badge',
  }
  const absF = getConversionSpec('body-temperature', '°C', '°F')
  const transformedTemp = transformYScale(bodyTempScale, absF)
  assert.ok(transformedTemp)
  assert.ok(Math.abs((transformedTemp.hard_min ?? 0) - 89.6) < 0.01)
  assert.ok(Math.abs((transformedTemp.hard_max ?? 0) - 113.0) < 0.01)
  assert.ok(Math.abs((transformedTemp.min_span ?? 0) - 2.16) < 0.01)
  assert.deepEqual(transformedTemp.nice_steps, [0.5, 1, 2, 5])

  const waterScale: MetricYScale = {
    hard_min: 0,
    hard_max: null,
    clamp_mode: 'strict',
    min_span: 500,
    soft_min: null,
    soft_max: null,
    start_at_zero: true,
    integer_ticks: true,
    nice_steps: [],
    outlier_policy: 'clip_and_badge',
  }
  const waterL = transformYScale(waterScale, getConversionSpec('water', 'mL', 'L'))
  assert.ok(waterL)
  assert.equal(waterL.integer_ticks, false)
  assert.ok(Math.abs((waterL.min_span ?? 0) - 0.5) < 0.001)

  const waterOz = transformYScale(waterScale, getConversionSpec('water', 'mL', 'fl_oz'))
  assert.ok(waterOz)
  assert.equal(waterOz.integer_ticks, false)

  const paceScale = transformYScale(waterScale, getConversionSpec('running-speed', 'km/h', 'min/mi'))
  assert.ok(paceScale)
  assert.equal(paceScale.hard_min, 1.5)
  assert.equal(paceScale.min_span, 1.5)
  assert.equal(paceScale.clamp_mode, 'soft_expand')
})

test('override priority, partial clearing, preset clearing, and locale detection', () => {
  let prefs = { ...METRIC_PRESET_UNITS, metric_overrides: {} }
  prefs = applyMetricOverride(prefs, 'running-speed', 'km/h', 'min/km')
  prefs = applyMetricOverride(prefs, 'body-temperature', '°C', '°F')
  assert.equal(resolveMetricUnit('running-speed', 'km/h', prefs), 'min/km')
  assert.equal(resolveMetricUnit('body-temperature', '°C', prefs), '°F')

  // Changing global temperature clears only temperature overrides
  prefs = applyGlobalDimensionChange(prefs, 'temperature', '°F')
  assert.equal(prefs.preset, 'custom')
  assert.equal(prefs.metric_overrides['body-temperature'], undefined)
  assert.equal(prefs.metric_overrides['running-speed'], 'min/km')

  // Selecting global default deletes override key
  prefs = applyMetricOverride(prefs, 'running-speed', 'km/h', 'km/h')
  assert.equal(prefs.metric_overrides['running-speed'], undefined)

  // Switching global preset clears ALL overrides
  prefs = applyMetricOverride(prefs, 'weight', 'kg', 'st')
  const reset = applyGlobalPresetChange('imperial')
  assert.deepEqual(reset, IMPERIAL_PRESET_UNITS)

  // Locale auto-defaults
  assert.equal(detectDefaultUnitPreset('en-US'), 'imperial')
  assert.equal(detectDefaultUnitPreset('en-LR'), 'imperial')
  assert.equal(detectDefaultUnitPreset('my-MM'), 'imperial')
  assert.equal(detectDefaultUnitPreset('en-GB'), 'metric')
  assert.equal(detectDefaultUnitPreset('ru-RU'), 'metric')
  assert.equal(detectDefaultUnitPreset('de-DE'), 'metric')
})

test('EN and RU translations remain symmetric including Display Units keys', () => {
  const enKeys = Object.keys(translations.en).sort()
  const ruKeys = Object.keys(translations.ru).sort()
  assert.deepEqual(enKeys, ruKeys)
  assert.ok('unitsTitle' in translations.en)
  assert.ok('unitsResetOverrides' in translations.en)
  assert.ok('unitsPaceFastest' in translations.en)
})

test('formatEventsCount pluralizes EN/RU and 6MWT resolves to m/ft by default', () => {
  assert.equal(formatEventsCount(1, 'ru'), '1 событие')
  assert.equal(formatEventsCount(2, 'ru'), '2 события')
  assert.equal(formatEventsCount(5, 'ru'), '5 событий')
  assert.equal(formatEventsCount(11, 'ru'), '11 событий')
  assert.equal(formatEventsCount(21, 'ru'), '21 событие')
  assert.equal(formatEventsCount(1.5, 'ru'), '1.5 события')

  assert.equal(formatEventsCount(1, 'en'), '1 event')
  assert.equal(formatEventsCount(2, 'en'), '2 events')
  assert.equal(formatEventsCount(1.5, 'en'), '1.5 events')

  assert.equal(resolveMetricUnit('six-minute-walk-test-distance', 'km', METRIC_PRESET_UNITS), 'm')
  assert.equal(resolveMetricUnit('six-minute-walk-test-distance', 'km', IMPERIAL_PRESET_UNITS), 'ft')
})
