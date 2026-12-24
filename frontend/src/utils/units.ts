import type { MetricYScale } from '../api/client'
import type { Lang } from '../i18n/translations'
import { formatUnit } from './format'

export type UnitPreset = 'metric' | 'imperial' | 'custom'
export type TempUnit = '°C' | '°F'
export type DistanceUnit = 'km' | 'mi'
export type WeightUnit = 'kg' | 'lb' | 'st'
export type LengthSystem = 'metric' | 'imperial'
export type SpeedUnit = 'km/h' | 'mph' | 'min/km' | 'min/mi' | 'm/s' | 'ft/s'
export type EnergyUnit = 'kcal' | 'kJ'
export type VolumeUnit = 'mL' | 'L' | 'fl_oz'
export type UnitDimension = 'temperature' | 'distance' | 'weight' | 'length' | 'energy' | 'volume'

export type DisplayUnitId =
  | '°C'
  | '°F'
  | 'km'
  | 'mi'
  | 'm'
  | 'yd'
  | 'kg'
  | 'lb'
  | 'st'
  | 'cm'
  | 'in'
  | 'ft'
  | 'ft_in'
  | 'km/h'
  | 'mph'
  | 'min/km'
  | 'min/mi'
  | 'm/s'
  | 'ft/s'
  | 'kcal'
  | 'kJ'
  | 'mL'
  | 'L'
  | 'fl_oz'
  | 'g'
  | 'oz'

export interface UnitPreferences {
  preset: UnitPreset
  temperature: TempUnit
  distance: DistanceUnit
  weight: WeightUnit
  length: LengthSystem
  energy: EnergyUnit
  volume: VolumeUnit
  metric_overrides: Record<string, DisplayUnitId>
}

export type ConversionKind = 'identity' | 'linear' | 'affine' | 'inverse_pace' | 'compound_display'

export interface UnitConversionSpec {
  dimension: UnitDimension
  canonicalUnit: string
  targetUnit: DisplayUnitId
  kind: ConversionKind
  factor: number
  decimals: number
  convert: (x: number) => number | null
  invert: (y: number) => number | null
  convertDelta: (dx: number) => number
  formatValue: (canonical: number, lang: Lang, opts?: { signed?: boolean; decimals?: number }) => string
  formatConverted: (converted: number, lang: Lang, opts?: { signed?: boolean; decimals?: number }) => string
  inverseAxis?: boolean
}

export const METRIC_PRESET_UNITS: UnitPreferences = {
  preset: 'metric',
  temperature: '°C',
  distance: 'km',
  weight: 'kg',
  length: 'metric',
  energy: 'kcal',
  volume: 'mL',
  metric_overrides: {},
}

export const IMPERIAL_PRESET_UNITS: UnitPreferences = {
  preset: 'imperial',
  temperature: '°F',
  distance: 'mi',
  weight: 'lb',
  length: 'imperial',
  energy: 'kcal',
  volume: 'fl_oz',
  metric_overrides: {},
}

export const DEFAULT_UNIT_PREFERENCES: UnitPreferences = {
  ...METRIC_PRESET_UNITS,
  metric_overrides: {},
}

export const KM_TO_MI = 1 / 1.609344
export const MI_TO_KM = 1.609344
export const KG_TO_LB = 1 / 0.45359237
export const LB_TO_KG = 0.45359237
export const KG_TO_ST = 1 / 6.35029318
export const ST_TO_KG = 6.35029318
export const CM_TO_IN = 1 / 2.54
export const IN_TO_CM = 2.54
export const M_TO_FT = 1 / 0.3048
export const FT_TO_M = 0.3048
export const KCAL_TO_KJ = 4.184
export const ML_TO_FL_OZ = 1 / 29.5735295625
export const G_TO_OZ = 1 / 28.349523125
export const KM_TO_YD = 1000 / 0.9144
export const PACE_MI_FACTOR = 60 * 1.609344 // 96.56064

const VALID_PRESETS = new Set<UnitPreset>(['metric', 'imperial', 'custom'])
const VALID_TEMPS = new Set<TempUnit>(['°C', '°F'])
const VALID_DISTS = new Set<DistanceUnit>(['km', 'mi'])
const VALID_WEIGHTS = new Set<WeightUnit>(['kg', 'lb', 'st'])
const VALID_LENGTHS = new Set<LengthSystem>(['metric', 'imperial'])
const VALID_ENERGIES = new Set<EnergyUnit>(['kcal', 'kJ'])
const VALID_VOLUMES = new Set<VolumeUnit>(['mL', 'L', 'fl_oz'])
const VALID_DISPLAY_UNITS = new Set<DisplayUnitId>([
  '°C', '°F',
  'km', 'mi', 'm', 'yd',
  'kg', 'lb', 'st',
  'cm', 'in', 'ft', 'ft_in',
  'km/h', 'mph', 'min/km', 'min/mi', 'm/s', 'ft/s',
  'kcal', 'kJ',
  'mL', 'L', 'fl_oz',
  'g', 'oz',
])

export const IMPERIAL_REGION_CODES = new Set(['US', 'LR', 'MM'])

const DIMENSIONS: readonly UnitDimension[] = [
  'temperature',
  'distance',
  'weight',
  'length',
  'energy',
  'volume',
]

export function computeUnitPreset(
  units: Pick<UnitPreferences, 'temperature' | 'distance' | 'weight' | 'length' | 'energy' | 'volume'>,
): UnitPreset {
  if (DIMENSIONS.every((d) => units[d] === METRIC_PRESET_UNITS[d])) return 'metric'
  if (DIMENSIONS.every((d) => units[d] === IMPERIAL_PRESET_UNITS[d])) return 'imperial'
  return 'custom'
}

export function buildPresetUnitPreferences(preset: 'metric' | 'imperial'): UnitPreferences {
  const base = preset === 'imperial' ? IMPERIAL_PRESET_UNITS : METRIC_PRESET_UNITS
  return { ...base, metric_overrides: {} }
}

export function sanitizeUnitPreferences(raw: unknown): UnitPreferences {
  if (!raw || typeof raw !== 'object') {
    return { ...METRIC_PRESET_UNITS, metric_overrides: {} }
  }
  const obj = raw as Record<string, unknown>
  const temperature = VALID_TEMPS.has(obj.temperature as TempUnit)
    ? (obj.temperature as TempUnit)
    : METRIC_PRESET_UNITS.temperature
  const distance = VALID_DISTS.has(obj.distance as DistanceUnit)
    ? (obj.distance as DistanceUnit)
    : METRIC_PRESET_UNITS.distance
  const weight = VALID_WEIGHTS.has(obj.weight as WeightUnit)
    ? (obj.weight as WeightUnit)
    : METRIC_PRESET_UNITS.weight
  const length = VALID_LENGTHS.has(obj.length as LengthSystem)
    ? (obj.length as LengthSystem)
    : METRIC_PRESET_UNITS.length
  const energy = VALID_ENERGIES.has(obj.energy as EnergyUnit)
    ? (obj.energy as EnergyUnit)
    : METRIC_PRESET_UNITS.energy
  const volume = VALID_VOLUMES.has(obj.volume as VolumeUnit)
    ? (obj.volume as VolumeUnit)
    : METRIC_PRESET_UNITS.volume

  const metric_overrides: Record<string, DisplayUnitId> = {}
  if (obj.metric_overrides && typeof obj.metric_overrides === 'object') {
    for (const [k, v] of Object.entries(obj.metric_overrides as Record<string, unknown>)) {
      if (k.trim() && k.length <= 80 && VALID_DISPLAY_UNITS.has(v as DisplayUnitId)) {
        metric_overrides[k.trim()] = v as DisplayUnitId
      }
    }
  }

  const base = { temperature, distance, weight, length, energy, volume }
  const computed = computeUnitPreset(base)
  return {
    ...base,
    preset: VALID_PRESETS.has(computed) ? computed : 'metric',
    metric_overrides,
  }
}

export function extractLocaleRegion(locale?: string | null): string | null {
  if (!locale) return null
  const normalized = locale.replace(/_/g, '-').trim()
  const parts = normalized.split('-')
  for (let i = 1; i < parts.length; i++) {
    if (/^[A-Za-z]{2}$/.test(parts[i])) {
      return parts[i].toUpperCase()
    }
  }
  return null
}

export function detectDefaultUnitPreset(locale?: string | null): 'metric' | 'imperial' {
  let candidate = locale ?? ''
  if (!candidate) {
    try {
      candidate = Intl.DateTimeFormat().resolvedOptions().locale
    } catch {
      candidate = ''
    }
  }
  if (!candidate && typeof navigator !== 'undefined') {
    candidate = navigator.languages?.[0] || navigator.language || ''
  }
  const region = extractLocaleRegion(candidate)
  if (region && IMPERIAL_REGION_CODES.has(region)) return 'imperial'
  return 'metric'
}

interface MetricUnitEntry {
  dimension: UnitDimension
  canonicalUnit: string
  options: DisplayUnitId[]
  isDelta?: boolean
  decimalsByUnit?: Partial<Record<DisplayUnitId, number>>
  resolveGlobal: (prefs: UnitPreferences) => DisplayUnitId
}

// All 25 convertible metrics + workouts-efficiency (distance column) = 26 entries.
const METRIC_UNIT_REGISTRY: Record<string, MetricUnitEntry> = {
  // Temperature (3)
  'wrist-temperature': {
    dimension: 'temperature',
    canonicalUnit: '°C',
    options: ['°C', '°F'],
    decimalsByUnit: { '°C': 2, '°F': 1 },
    resolveGlobal: (p) => p.temperature,
  },
  'body-temperature': {
    dimension: 'temperature',
    canonicalUnit: '°C',
    options: ['°C', '°F'],
    decimalsByUnit: { '°C': 2, '°F': 1 },
    resolveGlobal: (p) => p.temperature,
  },
  'vitals-overview': {
    dimension: 'temperature',
    canonicalUnit: '°C',
    options: ['°C', '°F'],
    isDelta: true,
    decimalsByUnit: { '°C': 2, '°F': 2 },
    resolveGlobal: (p) => p.temperature,
  },
  // Distance (4)
  'walking-running-distance': {
    dimension: 'distance',
    canonicalUnit: 'km',
    options: ['km', 'mi'],
    decimalsByUnit: { km: 2, mi: 2 },
    resolveGlobal: (p) => p.distance,
  },
  'cycling-distance': {
    dimension: 'distance',
    canonicalUnit: 'km',
    options: ['km', 'mi'],
    decimalsByUnit: { km: 2, mi: 2 },
    resolveGlobal: (p) => p.distance,
  },
  'swimming-distance': {
    dimension: 'distance',
    canonicalUnit: 'km',
    options: ['m', 'yd', 'km', 'mi'],
    decimalsByUnit: { m: 0, yd: 0, km: 2, mi: 2 },
    resolveGlobal: (p) => (p.distance === 'mi' ? 'yd' : 'm'),
  },
  'six-minute-walk-test-distance': {
    dimension: 'distance',
    canonicalUnit: 'km',
    options: ['m', 'ft', 'km', 'mi'],
    decimalsByUnit: { m: 0, ft: 0, km: 2, mi: 2 },
    resolveGlobal: (p) => (p.distance === 'mi' ? 'ft' : 'm'),
  },
  // Weight (2)
  weight: {
    dimension: 'weight',
    canonicalUnit: 'kg',
    options: ['kg', 'lb', 'st'],
    decimalsByUnit: { kg: 1, lb: 1, st: 1 },
    resolveGlobal: (p) => p.weight,
  },
  'lean-body-mass': {
    dimension: 'weight',
    canonicalUnit: 'kg',
    options: ['kg', 'lb', 'st'],
    decimalsByUnit: { kg: 1, lb: 1, st: 1 },
    resolveGlobal: (p) => p.weight,
  },
  // Length & Height (4)
  height: {
    dimension: 'length',
    canonicalUnit: 'cm',
    options: ['cm', 'ft_in', 'in'],
    decimalsByUnit: { cm: 0, in: 1, ft_in: 0 },
    resolveGlobal: (p) => (p.length === 'imperial' ? 'ft_in' : 'cm'),
  },
  'vertical-oscillation': {
    dimension: 'length',
    canonicalUnit: 'cm',
    options: ['cm', 'in'],
    decimalsByUnit: { cm: 1, in: 2 },
    resolveGlobal: (p) => (p.length === 'imperial' ? 'in' : 'cm'),
  },
  'walking-step-length': {
    dimension: 'length',
    canonicalUnit: 'cm',
    options: ['cm', 'in'],
    decimalsByUnit: { cm: 0, in: 1 },
    resolveGlobal: (p) => (p.length === 'imperial' ? 'in' : 'cm'),
  },
  'running-stride-length': {
    dimension: 'length',
    canonicalUnit: 'm',
    options: ['m', 'cm', 'ft'],
    decimalsByUnit: { m: 2, cm: 0, ft: 2 },
    resolveGlobal: (p) => (p.length === 'imperial' ? 'ft' : 'm'),
  },
  // Speed & Pace (5)
  'running-speed': {
    dimension: 'distance',
    canonicalUnit: 'km/h',
    options: ['km/h', 'mph', 'min/km', 'min/mi'],
    decimalsByUnit: { 'km/h': 1, mph: 1 },
    resolveGlobal: (p) => (p.distance === 'mi' ? 'mph' : 'km/h'),
  },
  'walking-speed': {
    dimension: 'distance',
    canonicalUnit: 'km/h',
    options: ['km/h', 'mph', 'min/km', 'min/mi'],
    decimalsByUnit: { 'km/h': 1, mph: 1 },
    resolveGlobal: (p) => (p.distance === 'mi' ? 'mph' : 'km/h'),
  },
  'cycling-speed': {
    dimension: 'distance',
    canonicalUnit: 'km/h',
    options: ['km/h', 'mph'],
    decimalsByUnit: { 'km/h': 1, mph: 1 },
    resolveGlobal: (p) => (p.distance === 'mi' ? 'mph' : 'km/h'),
  },
  'stair-ascent-speed': {
    dimension: 'length',
    canonicalUnit: 'm/s',
    options: ['m/s', 'ft/s'],
    decimalsByUnit: { 'm/s': 2, 'ft/s': 2 },
    resolveGlobal: (p) => (p.length === 'imperial' ? 'ft/s' : 'm/s'),
  },
  'stair-descent-speed': {
    dimension: 'length',
    canonicalUnit: 'm/s',
    options: ['m/s', 'ft/s'],
    decimalsByUnit: { 'm/s': 2, 'ft/s': 2 },
    resolveGlobal: (p) => (p.length === 'imperial' ? 'ft/s' : 'm/s'),
  },
  // Energy (3)
  'active-energy': {
    dimension: 'energy',
    canonicalUnit: 'kcal',
    options: ['kcal', 'kJ'],
    decimalsByUnit: { kcal: 0, kJ: 0 },
    resolveGlobal: (p) => p.energy,
  },
  'resting-energy': {
    dimension: 'energy',
    canonicalUnit: 'kcal',
    options: ['kcal', 'kJ'],
    decimalsByUnit: { kcal: 0, kJ: 0 },
    resolveGlobal: (p) => p.energy,
  },
  'dietary-energy': {
    dimension: 'energy',
    canonicalUnit: 'kcal',
    options: ['kcal', 'kJ'],
    decimalsByUnit: { kcal: 0, kJ: 0 },
    resolveGlobal: (p) => p.energy,
  },
  // Volume (1)
  water: {
    dimension: 'volume',
    canonicalUnit: 'mL',
    options: ['mL', 'L', 'fl_oz'],
    decimalsByUnit: { mL: 0, L: 2, fl_oz: 1 },
    resolveGlobal: (p) => p.volume,
  },
  // Nutrition Mass (3)
  protein: {
    dimension: 'weight',
    canonicalUnit: 'g',
    options: ['g', 'oz'],
    decimalsByUnit: { g: 1, oz: 1 },
    resolveGlobal: (p) => (p.weight === 'kg' ? 'g' : 'oz'),
  },
  carbohydrates: {
    dimension: 'weight',
    canonicalUnit: 'g',
    options: ['g', 'oz'],
    decimalsByUnit: { g: 1, oz: 1 },
    resolveGlobal: (p) => (p.weight === 'kg' ? 'g' : 'oz'),
  },
  'total-fat': {
    dimension: 'weight',
    canonicalUnit: 'g',
    options: ['g', 'oz'],
    decimalsByUnit: { g: 1, oz: 1 },
    resolveGlobal: (p) => (p.weight === 'kg' ? 'g' : 'oz'),
  },
  // Derived Table (1)
  'workouts-efficiency': {
    dimension: 'distance',
    canonicalUnit: 'km',
    options: ['km', 'mi'],
    decimalsByUnit: { km: 2, mi: 2 },
    resolveGlobal: (p) => p.distance,
  },
}

function getFallbackEntryByUnit(canonicalUnit?: string | null): MetricUnitEntry | null {
  switch (canonicalUnit) {
    case '°C':
    case 'degC':
      return {
        dimension: 'temperature',
        canonicalUnit: '°C',
        options: ['°C', '°F'],
        decimalsByUnit: { '°C': 1, '°F': 1 },
        resolveGlobal: (p) => p.temperature,
      }
    case 'km':
      return {
        dimension: 'distance',
        canonicalUnit: 'km',
        options: ['km', 'mi'],
        decimalsByUnit: { km: 2, mi: 2 },
        resolveGlobal: (p) => p.distance,
      }
    case 'kg':
      return {
        dimension: 'weight',
        canonicalUnit: 'kg',
        options: ['kg', 'lb', 'st'],
        decimalsByUnit: { kg: 1, lb: 1, st: 1 },
        resolveGlobal: (p) => p.weight,
      }
    case 'cm':
      return {
        dimension: 'length',
        canonicalUnit: 'cm',
        options: ['cm', 'in'],
        decimalsByUnit: { cm: 1, in: 1 },
        resolveGlobal: (p) => (p.length === 'imperial' ? 'in' : 'cm'),
      }
    case 'm':
      return {
        dimension: 'length',
        canonicalUnit: 'm',
        options: ['m', 'ft'],
        decimalsByUnit: { m: 2, ft: 2 },
        resolveGlobal: (p) => (p.length === 'imperial' ? 'ft' : 'm'),
      }
    case 'km/h':
      return {
        dimension: 'distance',
        canonicalUnit: 'km/h',
        options: ['km/h', 'mph'],
        decimalsByUnit: { 'km/h': 1, mph: 1 },
        resolveGlobal: (p) => (p.distance === 'mi' ? 'mph' : 'km/h'),
      }
    case 'm/s':
      return {
        dimension: 'length',
        canonicalUnit: 'm/s',
        options: ['m/s', 'ft/s'],
        decimalsByUnit: { 'm/s': 2, 'ft/s': 2 },
        resolveGlobal: (p) => (p.length === 'imperial' ? 'ft/s' : 'm/s'),
      }
    case 'kcal':
      return {
        dimension: 'energy',
        canonicalUnit: 'kcal',
        options: ['kcal', 'kJ'],
        decimalsByUnit: { kcal: 0, kJ: 0 },
        resolveGlobal: (p) => p.energy,
      }
    case 'mL':
      return {
        dimension: 'volume',
        canonicalUnit: 'mL',
        options: ['mL', 'L', 'fl_oz'],
        decimalsByUnit: { mL: 0, L: 2, fl_oz: 1 },
        resolveGlobal: (p) => p.volume,
      }
    case 'g':
      return {
        dimension: 'weight',
        canonicalUnit: 'g',
        options: ['g', 'oz'],
        decimalsByUnit: { g: 1, oz: 1 },
        resolveGlobal: (p) => (p.weight === 'kg' ? 'g' : 'oz'),
      }
    default:
      return null
  }
}

function resolveEntry(shortKey: string, canonicalUnit?: string | null): MetricUnitEntry | null {
  return METRIC_UNIT_REGISTRY[shortKey] ?? getFallbackEntryByUnit(canonicalUnit)
}

export function getMetricDimension(
  shortKey: string,
  canonicalUnit?: string | null,
): UnitDimension | null {
  return resolveEntry(shortKey, canonicalUnit)?.dimension ?? null
}

export function getMetricUnitOptions(
  shortKey: string,
  canonicalUnit?: string | null,
): DisplayUnitId[] {
  return resolveEntry(shortKey, canonicalUnit)?.options ?? []
}

export function getMetricGlobalUnit(
  shortKey: string,
  canonicalUnit: string | null | undefined,
  prefs: UnitPreferences,
): DisplayUnitId | null {
  const entry = resolveEntry(shortKey, canonicalUnit)
  return entry ? entry.resolveGlobal(prefs) : null
}

export function resolveMetricUnit(
  shortKey: string,
  canonicalUnit: string | null | undefined,
  prefs: UnitPreferences,
): DisplayUnitId | null {
  const entry = resolveEntry(shortKey, canonicalUnit)
  if (!entry) return null
  const override = prefs.metric_overrides[shortKey]
  if (override && entry.options.includes(override)) {
    return override
  }
  return entry.resolveGlobal(prefs)
}

export function formatPaceMMSS(paceMinutes: number | null | undefined): string {
  if (paceMinutes === null || paceMinutes === undefined || !Number.isFinite(paceMinutes) || paceMinutes <= 0) {
    return '--:--'
  }
  const totalSec = Math.round(paceMinutes * 60)
  const mm = Math.floor(totalSec / 60)
  const ss = totalSec % 60
  return `${mm}:${String(ss).padStart(2, '0')}`
}

export function formatCompoundFtIn(cm: number): string {
  if (!Number.isFinite(cm)) return '-'
  const totalIn = Math.round(cm * CM_TO_IN)
  const ft = Math.floor(totalIn / 12)
  const inch = totalIn % 12
  return `${ft}'${inch}"`
}

export function formatCompoundFtInFromInches(inches: number): string {
  if (!Number.isFinite(inches)) return '-'
  const totalIn = Math.round(inches)
  const ft = Math.floor(totalIn / 12)
  const inch = totalIn % 12
  return `${ft}'${inch}"`
}

export function formatCompoundStone(kg: number, lang: Lang = 'en'): string {
  if (!Number.isFinite(kg)) return '-'
  const totalLb = Math.round(kg * KG_TO_LB)
  const st = Math.floor(totalLb / 14)
  const lb = totalLb % 14
  const stUnit = formatUnit('st', lang)
  const lbUnit = formatUnit('lb', lang)
  return `${st} ${stUnit} ${lb} ${lbUnit}`
}

export function formatCompoundStoneFromStones(stones: number, lang: Lang = 'en'): string {
  return formatCompoundStone(stones * ST_TO_KG, lang)
}

function fmtNum(val: number, decimals: number, signed = false): string {
  const fixed = decimals === 0 ? String(Math.round(val)) : val.toFixed(decimals)
  const num = Number(fixed)
  const clean = Object.is(num, -0) || Math.abs(num) < 1e-12 ? (decimals === 0 ? '0' : (0).toFixed(decimals)) : fixed
  if (signed && Number(clean) > 0) return `+${clean}`
  return clean
}

export function getConversionSpec(
  shortKey: string,
  canonicalUnit: string | null | undefined,
  targetUnit: DisplayUnitId | null | undefined,
): UnitConversionSpec | null {
  const entry = resolveEntry(shortKey, canonicalUnit)
  if (!entry || !targetUnit) return null
  const decimals = entry.decimalsByUnit?.[targetUnit] ?? 1
  const cUnit = entry.canonicalUnit

  const makeLinear = (factor: number): UnitConversionSpec => ({
    dimension: entry.dimension,
    canonicalUnit: cUnit,
    targetUnit,
    kind: factor === 1 ? 'identity' : 'linear',
    factor,
    decimals,
    convert: (x) => (Number.isFinite(x) ? x * factor : null),
    invert: (y) => (Number.isFinite(y) ? y / factor : null),
    convertDelta: (dx) => dx * factor,
    formatValue: (canonical, lang, opts) => {
      const v = canonical * factor
      const u = formatUnit(targetUnit, lang)
      return `${fmtNum(v, opts?.decimals ?? decimals, opts?.signed)} ${u}`.trim()
    },
    formatConverted: (converted, lang, opts) => {
      const u = formatUnit(targetUnit, lang)
      return `${fmtNum(converted, opts?.decimals ?? decimals, opts?.signed)} ${u}`.trim()
    },
  })

  // Temperature (absolute vs delta)
  if (entry.dimension === 'temperature') {
    if (targetUnit === '°C') return makeLinear(1)
    if (entry.isDelta) return makeLinear(9 / 5)
    return {
      dimension: 'temperature',
      canonicalUnit: cUnit,
      targetUnit: '°F',
      kind: 'affine',
      factor: 9 / 5,
      decimals,
      convert: (x) => (Number.isFinite(x) ? (x * 9) / 5 + 32 : null),
      invert: (y) => (Number.isFinite(y) ? ((y - 32) * 5) / 9 : null),
      convertDelta: (dx) => (dx * 9) / 5,
      formatValue: (canonical, lang, opts) => {
        const v = (canonical * 9) / 5 + 32
        return `${fmtNum(v, opts?.decimals ?? decimals, opts?.signed)} ${formatUnit('°F', lang)}`
      },
      formatConverted: (converted, lang, opts) =>
        `${fmtNum(converted, opts?.decimals ?? decimals, opts?.signed)} ${formatUnit('°F', lang)}`,
    }
  }

  // Distance (canonical km)
  if (cUnit === 'km') {
    if (targetUnit === 'km') return makeLinear(1)
    if (targetUnit === 'mi') return makeLinear(KM_TO_MI)
    if (targetUnit === 'm') return makeLinear(1000)
    if (targetUnit === 'yd') return makeLinear(KM_TO_YD)
    if (targetUnit === 'ft') return makeLinear(1000 * M_TO_FT)
  }

  // Weight (canonical kg)
  if (cUnit === 'kg') {
    if (targetUnit === 'kg') return makeLinear(1)
    if (targetUnit === 'lb') return makeLinear(KG_TO_LB)
    if (targetUnit === 'st') {
      return {
        dimension: 'weight',
        canonicalUnit: 'kg',
        targetUnit: 'st',
        kind: 'compound_display',
        factor: KG_TO_ST,
        decimals: 1,
        convert: (x) => (Number.isFinite(x) ? x * KG_TO_ST : null),
        invert: (y) => (Number.isFinite(y) ? y * ST_TO_KG : null),
        convertDelta: (dx) => dx * KG_TO_ST,
        formatValue: (canonical, lang, opts) => {
          if (opts?.signed) {
            const lb = canonical * KG_TO_LB
            return `${fmtNum(lb, 1, true)} ${formatUnit('lb', lang)}`
          }
          return formatCompoundStone(canonical, lang)
        },
        formatConverted: (converted, lang, opts) => {
          if (opts?.signed) {
            const lb = converted * 14
            return `${fmtNum(lb, 1, true)} ${formatUnit('lb', lang)}`
          }
          return formatCompoundStoneFromStones(converted, lang)
        },
      }
    }
  }

  // Length (canonical cm)
  if (cUnit === 'cm') {
    if (targetUnit === 'cm') return makeLinear(1)
    if (targetUnit === 'in') return makeLinear(CM_TO_IN)
    if (targetUnit === 'ft_in') {
      return {
        dimension: 'length',
        canonicalUnit: 'cm',
        targetUnit: 'ft_in',
        kind: 'compound_display',
        factor: CM_TO_IN,
        decimals: 0,
        convert: (x) => (Number.isFinite(x) ? x * CM_TO_IN : null),
        invert: (y) => (Number.isFinite(y) ? y * IN_TO_CM : null),
        convertDelta: (dx) => dx * CM_TO_IN,
        formatValue: (canonical) => formatCompoundFtIn(canonical),
        formatConverted: (converted) => formatCompoundFtInFromInches(converted),
      }
    }
  }

  // Stride length (canonical m)
  if (cUnit === 'm') {
    if (targetUnit === 'm') return makeLinear(1)
    if (targetUnit === 'cm') return makeLinear(100)
    if (targetUnit === 'ft') return makeLinear(M_TO_FT)
  }

  // Speed & Pace (canonical km/h)
  if (cUnit === 'km/h') {
    if (targetUnit === 'km/h') return makeLinear(1)
    if (targetUnit === 'mph') return makeLinear(KM_TO_MI)
    if (targetUnit === 'min/km' || targetUnit === 'min/mi') {
      const paceFactor = targetUnit === 'min/mi' ? PACE_MI_FACTOR : 60
      return {
        dimension: 'distance',
        canonicalUnit: 'km/h',
        targetUnit,
        kind: 'inverse_pace',
        factor: paceFactor,
        decimals: 2,
        inverseAxis: true,
        convert: (x) => (Number.isFinite(x) && x > 0.1 ? paceFactor / x : null),
        invert: (y) => (Number.isFinite(y) && y > 0.01 ? paceFactor / y : null),
        convertDelta: (dx) => dx,
        formatValue: (canonical, lang) => {
          if (!Number.isFinite(canonical) || canonical <= 0.1) return '-'
          return `${formatPaceMMSS(paceFactor / canonical)} ${formatUnit(targetUnit, lang)}`
        },
        formatConverted: (converted, lang) => {
          if (!Number.isFinite(converted) || converted <= 0) return '-'
          return `${formatPaceMMSS(converted)} ${formatUnit(targetUnit, lang)}`
        },
      }
    }
  }

  // Stair speed (canonical m/s)
  if (cUnit === 'm/s') {
    if (targetUnit === 'm/s') return makeLinear(1)
    if (targetUnit === 'ft/s') return makeLinear(M_TO_FT)
  }

  // Energy (canonical kcal)
  if (cUnit === 'kcal') {
    if (targetUnit === 'kcal') return makeLinear(1)
    if (targetUnit === 'kJ') return makeLinear(KCAL_TO_KJ)
  }

  // Water volume (canonical mL)
  if (cUnit === 'mL') {
    if (targetUnit === 'mL') return makeLinear(1)
    if (targetUnit === 'L') return makeLinear(0.001)
    if (targetUnit === 'fl_oz') return makeLinear(ML_TO_FL_OZ)
  }

  // Nutrition mass (canonical g)
  if (cUnit === 'g') {
    if (targetUnit === 'g') return makeLinear(1)
    if (targetUnit === 'oz') return makeLinear(G_TO_OZ)
  }

  return makeLinear(1)
}

export function convertValue(
  canonical: number | null | undefined,
  spec: UnitConversionSpec | null,
): number | null {
  if (canonical === null || canonical === undefined || !Number.isFinite(canonical)) return null
  if (!spec) return canonical
  return spec.convert(canonical)
}

export function invertValue(
  displayVal: number | null | undefined,
  spec: UnitConversionSpec | null,
): number | null {
  if (displayVal === null || displayVal === undefined || !Number.isFinite(displayVal)) return null
  if (!spec) return displayVal
  return spec.invert(displayVal)
}

export function convertDelta(
  canonicalDelta: number | null | undefined,
  spec: UnitConversionSpec | null,
): number | null {
  if (canonicalDelta === null || canonicalDelta === undefined || !Number.isFinite(canonicalDelta)) return null
  if (!spec) return canonicalDelta
  return spec.convertDelta(canonicalDelta)
}

export function formatMetricValue(
  canonical: number | null | undefined,
  spec: UnitConversionSpec | null,
  lang: Lang = 'en',
  opts?: { signed?: boolean; decimals?: number },
): string {
  if (canonical === null || canonical === undefined || !Number.isFinite(canonical)) return '-'
  if (!spec) return String(canonical)
  return spec.formatValue(canonical, lang, opts)
}

const FRACTIONAL_UNITS = new Set<DisplayUnitId>(['L', 'mi', 'ft', 'in', 'fl_oz', 'st', 'oz', 'km'])

export function transformYScale(
  scale: MetricYScale | null | undefined,
  spec: UnitConversionSpec | null,
): MetricYScale | null {
  if (!scale) return null
  if (!spec || spec.kind === 'identity') return scale

  if (spec.kind === 'inverse_pace') {
    return {
      hard_min: 1.5,
      hard_max: null,
      clamp_mode: 'soft_expand',
      min_span: spec.targetUnit === 'min/mi' ? 1.5 : 1.0,
      soft_min: null,
      soft_max: null,
      start_at_zero: false,
      integer_ticks: false,
      nice_steps: [0.25, 0.5, 1.0, 2.0],
      outlier_policy: 'expand',
    }
  }

  if (spec.kind === 'affine') {
    return {
      ...scale,
      hard_min: scale.hard_min !== null ? spec.convert(scale.hard_min) : null,
      hard_max: scale.hard_max !== null ? spec.convert(scale.hard_max) : null,
      soft_min: scale.soft_min !== null ? spec.convert(scale.soft_min) : null,
      soft_max: scale.soft_max !== null ? spec.convert(scale.soft_max) : null,
      min_span: scale.min_span !== null ? spec.convertDelta(scale.min_span) : null,
      nice_steps: [0.5, 1.0, 2.0, 5.0],
    }
  }

  // linear or compound_display
  const k = spec.factor
  return {
    ...scale,
    hard_min: scale.hard_min !== null ? scale.hard_min * k : null,
    hard_max: scale.hard_max !== null ? scale.hard_max * k : null,
    soft_min: scale.soft_min !== null ? scale.soft_min * k : null,
    soft_max: scale.soft_max !== null ? scale.soft_max * k : null,
    min_span: scale.min_span !== null ? scale.min_span * k : null,
    nice_steps: [],
    integer_ticks: FRACTIONAL_UNITS.has(spec.targetUnit) ? false : scale.integer_ticks,
  }
}

export function applyGlobalPresetChange(preset: 'metric' | 'imperial'): UnitPreferences {
  return buildPresetUnitPreferences(preset)
}

export function applyGlobalDimensionChange<K extends UnitDimension>(
  prefs: UnitPreferences,
  dimension: K,
  value: UnitPreferences[K],
): UnitPreferences {
  const nextOverrides: Record<string, DisplayUnitId> = {}
  for (const [shortKey, overrideUnit] of Object.entries(prefs.metric_overrides)) {
    const dim = getMetricDimension(shortKey)
    if (dim !== dimension) {
      nextOverrides[shortKey] = overrideUnit
    }
  }
  const nextBase = {
    temperature: prefs.temperature,
    distance: prefs.distance,
    weight: prefs.weight,
    length: prefs.length,
    energy: prefs.energy,
    volume: prefs.volume,
    [dimension]: value,
  }
  return {
    ...nextBase,
    preset: computeUnitPreset(nextBase),
    metric_overrides: nextOverrides,
  }
}

export function applyMetricOverride(
  prefs: UnitPreferences,
  shortKey: string,
  canonicalUnit: string | null | undefined,
  nextUnit: DisplayUnitId | null,
): UnitPreferences {
  const globalUnit = getMetricGlobalUnit(shortKey, canonicalUnit, prefs)
  const nextOverrides = { ...prefs.metric_overrides }
  if (!nextUnit || nextUnit === globalUnit) {
    delete nextOverrides[shortKey]
  } else {
    nextOverrides[shortKey] = nextUnit
  }
  return {
    ...prefs,
    metric_overrides: nextOverrides,
  }
}

export function resetAllMetricOverrides(prefs: UnitPreferences): UnitPreferences {
  return {
    ...prefs,
    metric_overrides: {},
  }
}

export function getDisplayUnitOptionLabel(unit: DisplayUnitId, lang: Lang): string {
  if (unit === 'ft_in') return lang === 'ru' ? 'фт/дюйм' : 'ft / in'
  return formatUnit(unit, lang)
}
