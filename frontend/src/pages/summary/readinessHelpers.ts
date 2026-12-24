import type {
  ReadinessSignal,
  ReadinessSignalGauge,
  ReadinessSignalId,
  ReadinessSignalSeverity,
} from '../../api/client'
import type { Lang, TranslationKey } from '../../i18n/translations'
import { formatUnit } from '../../utils/format'
import type { SummaryWidgetId } from '../../utils/summaryLayout'
import { convertDelta, getConversionSpec, type UnitPreferences } from '../../utils/units'

export interface GaugeLayout {
  zoneLeft: number
  zoneWidth: number
  valPct: number
  hasMinTick: boolean
  hasMaxTick: boolean
  bridgeLeft: number
  bridgeWidth: number
  bridgeTone: 'amber' | 'rose' | null
}

function clampPct(v: number): number {
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(100, v))
}

export function computeGaugeLayout(
  gauge: ReadinessSignalGauge,
  severity: ReadinessSignalSeverity,
): GaugeLayout {
  const span = gauge.max - gauge.min
  if (!Number.isFinite(span) || span <= 0) {
    return {
      zoneLeft: 0,
      zoneWidth: 100,
      valPct: 50,
      hasMinTick: false,
      hasMaxTick: false,
      bridgeLeft: 0,
      bridgeWidth: 0,
      bridgeTone: null,
    }
  }

  const pct = (v: number) => clampPct(((v - gauge.min) / span) * 100)
  const zoneLeft = pct(gauge.ok_min)
  const zoneRight = pct(gauge.ok_max)
  const zoneWidth = Math.max(4, Math.min(100 - zoneLeft, zoneRight - zoneLeft))
  const valPct = Math.max(3.5, Math.min(96.5, pct(gauge.value)))
  const eps = span * 0.002

  const hasMinTick = gauge.ok_min > gauge.min + eps
  const hasMaxTick = gauge.ok_max < gauge.max - eps

  let bridgeLeft = 0
  let bridgeWidth = 0
  let bridgeTone: 'amber' | 'rose' | null = null

  if (severity === 'caution' || severity === 'danger') {
    if (gauge.value < gauge.ok_min) {
      bridgeLeft = valPct
      bridgeWidth = Math.max(0, zoneLeft - valPct)
      bridgeTone = severity === 'danger' ? 'rose' : 'amber'
    } else if (gauge.value > gauge.ok_max) {
      bridgeLeft = zoneRight
      bridgeWidth = Math.max(0, valPct - zoneRight)
      bridgeTone = severity === 'danger' ? 'rose' : 'amber'
    }
  }

  return {
    zoneLeft,
    zoneWidth,
    valPct,
    hasMinTick,
    hasMaxTick,
    bridgeLeft,
    bridgeWidth,
    bridgeTone,
  }
}

export interface PartitionedSignals {
  primary: ReadinessSignal[]
  footerOk: ReadinessSignal[]
  footerMeta: ReadinessSignal[]
}

export function partitionReadinessSignals(signals: ReadinessSignal[]): PartitionedSignals {
  const withGauge = signals.filter((s) => s.gauge !== null && s.gauge !== undefined)
  const withoutGauge = signals.filter((s) => s.gauge === null || s.gauge === undefined)
  return {
    primary: withGauge,
    footerOk: [],
    footerMeta: withoutGauge,
  }
}

export function resolveReadinessVerdictKey(
  status: string,
  signals: ReadinessSignal[],
): TranslationKey {
  if (status === 'GO') return 'readinessVerdictGo'

  if (status === 'NO-GO') {
    const dangerIds = new Set(
      signals.filter((s) => s.severity === 'danger').map((s) => s.id),
    )
    if (dangerIds.has('temp') || dangerIds.has('rr')) return 'readinessVerdictNoGoIllness'
    if (dangerIds.has('gait')) return 'readinessVerdictNoGoBiomech'
    if (dangerIds.has('acwr')) return 'readinessVerdictNoGoLoad'
    return 'readinessVerdictNoGoRest'
  }

  if (status === 'CAUTION') {
    const cautionIds = new Set(
      signals.filter((s) => s.severity === 'caution' || s.severity === 'danger').map((s) => s.id),
    )
    if (cautionIds.has('temp') || cautionIds.has('rr') || cautionIds.has('rhr')) {
      return 'readinessVerdictCautionVitals'
    }
    const acwrSig = signals.find((s) => s.id === 'acwr')
    if (acwrSig?.state_key === 'elevated') return 'readinessVerdictCautionHighLoad'
    if (acwrSig?.state_key === 'low_stimulus' && cautionIds.size === 1) {
      return 'readinessVerdictCautionLowLoad'
    }
    return 'readinessVerdictCautionEasy'
  }

  return 'readinessVerdictCautionEasy'
}

export function getSignalLabelKey(id: ReadinessSignalId): TranslationKey {
  switch (id) {
    case 'recovery':
      return 'readinessSigRecovery'
    case 'hrv':
      return 'readinessSigHrv'
    case 'acwr':
      return 'readinessSigAcwr'
    case 'gait':
      return 'readinessSigGait'
    case 'rhr':
      return 'readinessSigRhr'
    case 'temp':
      return 'readinessSigTemp'
    case 'rr':
      return 'readinessSigRr'
    case 'cycle':
      return 'readinessSigCycle'
  }
}

export function getSignalStateKey(stateKey: string): TranslationKey {
  switch (stateKey) {
    case 'well_recovered':
      return 'readinessStateWellRecovered'
    case 'below_baseline':
      return 'readinessStateBelowBaseline'
    case 'sustained_low':
      return 'readinessStateSustainedLow'
    case 'isolated_low':
      return 'readinessStateIsolatedLow'
    case 'normal':
      return 'readinessStateNormal'
    case 'below_norm':
      return 'readinessStateBelowNorm'
    case 'optimal':
      return 'readinessStateOptimal'
    case 'elevated':
      return 'readinessStateElevated'
    case 'low_stimulus':
      return 'readinessStateLowStimulus'
    case 'load_spike':
      return 'readinessStateLoadSpike'
    case 'monitor':
      return 'readinessStateMonitor'
    case 'high_risk':
      return 'readinessStateHighRisk'
    case 'temp_elevated':
      return 'readinessStateTempElevated'
    case 'temp_spike':
      return 'readinessStateTempSpike'
    case 'rr_spike':
      return 'readinessStateRrSpike'
    case 'cycle_follicular':
      return 'readinessStateCycleFollicular'
    case 'cycle_luteal':
      return 'readinessStateCycleLuteal'
    default:
      return 'readinessStateUnavailable'
  }
}

function fmtCompact(v: number, decimals = 1): string {
  if (Number.isInteger(v)) return String(v)
  return v.toFixed(decimals).replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '')
}

function formatTempDelta(deltaC: number, lang: Lang, units: UnitPreferences): string {
  const spec = getConversionSpec('vitals-overview', '°C', units.temperature)
  const converted = convertDelta(deltaC, spec) ?? deltaC
  const sign = converted >= 0 ? '+' : ''
  return `${sign}${converted.toFixed(2)}${formatUnit(units.temperature, lang)}`
}

export function formatReadinessSignalValue(
  sig: ReadinessSignal,
  lang: Lang,
  units: UnitPreferences,
): string {
  if (sig.value === null || sig.value === undefined || !Number.isFinite(sig.value)) {
    return '-'
  }
  switch (sig.id) {
    case 'recovery':
      return `${sig.value.toFixed(1)}%`
    case 'hrv':
      return `z ${sig.value >= 0 ? '+' : ''}${sig.value.toFixed(2)}`
    case 'acwr':
      return sig.value.toFixed(2)
    case 'gait':
      return `${sig.value.toFixed(2)}%`
    case 'rhr':
      return `${Math.round(sig.value)} ${formatUnit('bpm', lang)}`
    case 'temp':
      return formatTempDelta(sig.value, lang, units)
    case 'rr':
      return `${sig.value.toFixed(1)} ${formatUnit('br/min', lang)}`
    default:
      return '-'
  }
}

export function formatReadinessSignalShortValue(
  sig: ReadinessSignal,
  units: UnitPreferences,
): string {
  if (sig.value === null || sig.value === undefined || !Number.isFinite(sig.value)) {
    return '-'
  }
  switch (sig.id) {
    case 'recovery':
      return `${sig.value.toFixed(1)}%`
    case 'hrv':
      return `${sig.value >= 0 ? '+' : ''}${sig.value.toFixed(2)}`
    case 'acwr':
      return sig.value.toFixed(2)
    case 'gait':
      return `${sig.value.toFixed(2)}%`
    case 'rhr':
      return `${Math.round(sig.value)}`
    case 'temp': {
      const spec = getConversionSpec('vitals-overview', '°C', units.temperature)
      const converted = convertDelta(sig.value, spec) ?? sig.value
      return `${converted >= 0 ? '+' : ''}${converted.toFixed(2)}°`
    }
    case 'rr':
      return `${sig.value.toFixed(1)}`
    default:
      return '-'
  }
}

export function formatReadinessSignalState(sig: ReadinessSignal, t: (k: TranslationKey) => string): string {
  if (sig.id === 'rhr' && sig.delta !== null && sig.delta !== undefined && Number.isFinite(sig.delta)) {
    return `${sig.delta >= 0 ? '+' : ''}${sig.delta.toFixed(1)}`
  }
  if (
    sig.id === 'recovery' &&
    sig.state_key === 'sustained_low' &&
    sig.thresholds?.low_days !== null &&
    sig.thresholds?.low_days !== undefined &&
    sig.thresholds?.window_days !== null &&
    sig.thresholds?.window_days !== undefined &&
    sig.thresholds.window_days > 0
  ) {
    return `${sig.thresholds.low_days}/${sig.thresholds.window_days}d`
  }
  if (sig.id === 'recovery' && sig.state_key === 'isolated_low') {
    if (
      sig.thresholds?.low_days !== null &&
      sig.thresholds?.low_days !== undefined &&
      sig.thresholds.low_days >= 2 &&
      sig.thresholds?.window_days !== null &&
      sig.thresholds?.window_days !== undefined &&
      sig.thresholds.window_days > 0
    ) {
      return `${sig.thresholds.low_days}/${sig.thresholds.window_days}d`
    }
    return t('readinessStateBelowBaseline')
  }
  return t(getSignalStateKey(sig.state_key))
}

export function formatReadinessThresholdCaption(
  sig: ReadinessSignal,
  lang: Lang,
  units: UnitPreferences,
): string {
  const okMin = sig.thresholds?.ok_min
  const okMax = sig.thresholds?.ok_max
  switch (sig.id) {
    case 'recovery':
      return okMin !== null && okMin !== undefined ? `≥ ${fmtCompact(okMin)}%` : ''
    case 'hrv':
      return okMin !== null && okMin !== undefined ? `≥ ${fmtCompact(okMin, 2)}` : ''
    case 'acwr':
      if (okMin !== null && okMin !== undefined && okMax !== null && okMax !== undefined) {
        return `${fmtCompact(okMin, 2)}–${fmtCompact(okMax, 2)}`
      }
      return ''
    case 'gait':
      return okMax !== null && okMax !== undefined ? `< ${fmtCompact(okMax, 1)}%` : ''
    case 'rhr':
      return okMax !== null && okMax !== undefined ? `≤ +${fmtCompact(okMax, 1)} ${formatUnit('bpm', lang)}` : ''
    case 'temp':
      if (okMax !== null && okMax !== undefined) {
        const spec = getConversionSpec('vitals-overview', '°C', units.temperature)
        const converted = convertDelta(okMax, spec) ?? okMax
        return `≤ +${converted.toFixed(2)}°`
      }
      return ''
    case 'rr':
      if (okMin !== null && okMin !== undefined && okMax !== null && okMax !== undefined) {
        return `${fmtCompact(okMin, 1)}–${fmtCompact(okMax, 1)}`
      }
      return ''
    default:
      return ''
  }
}

export type GaugeTickAlign = 'edge-left' | 'center' | 'edge-right' | 'before-tick' | 'after-tick'

export interface GaugeTickLabel {
  key: 'min' | 'max'
  pct: number
  text: string
  align: GaugeTickAlign
}

function formatGaugeTickValue(
  sig: ReadinessSignal,
  boundValue: number,
  units: UnitPreferences,
): string {
  switch (sig.id) {
    case 'recovery':
      return `${fmtCompact(boundValue, 1)}%`
    case 'hrv':
      return fmtCompact(boundValue, 2)
    case 'acwr':
      return fmtCompact(boundValue, 2)
    case 'gait':
      return `${fmtCompact(boundValue, 1)}%`
    case 'rhr': {
      if (
        sig.value !== null &&
        sig.value !== undefined &&
        Number.isFinite(sig.value) &&
        sig.delta !== null &&
        sig.delta !== undefined &&
        Number.isFinite(sig.delta)
      ) {
        const baseline = sig.value - sig.delta
        return `${Math.round(baseline + boundValue)}`
      }
      return `${boundValue > 0 ? '+' : ''}${fmtCompact(boundValue, 1)}`
    }
    case 'temp': {
      const spec = getConversionSpec('vitals-overview', '°C', units.temperature)
      const converted = convertDelta(boundValue, spec) ?? boundValue
      const sign = converted > 0 ? '+' : ''
      return `${sign}${converted.toFixed(2)}°`
    }
    case 'rr':
      return fmtCompact(boundValue, 1)
    default:
      return fmtCompact(boundValue, 1)
  }
}

export function formatReadinessGaugeTicks(
  sig: ReadinessSignal,
  layout: GaugeLayout,
  units: UnitPreferences,
): GaugeTickLabel[] {
  const gauge = sig.gauge
  if (!gauge) return []

  const minPct = layout.zoneLeft
  const maxPct = layout.zoneLeft + layout.zoneWidth
  const minText = layout.hasMinTick ? formatGaugeTickValue(sig, gauge.ok_min, units) : ''
  const maxText = layout.hasMaxTick ? formatGaugeTickValue(sig, gauge.ok_max, units) : ''
  const minGap = Math.max(24, (minText.length + maxText.length) * 3.2)
  const tightPair = Boolean(layout.hasMinTick && layout.hasMaxTick && maxPct - minPct < minGap)

  const resolveAlign = (pct: number, side: 'min' | 'max'): GaugeTickAlign => {
    if (pct <= 14) return 'edge-left'
    if (pct >= 86) return 'edge-right'
    if (tightPair) return side === 'min' ? 'before-tick' : 'after-tick'
    return 'center'
  }

  const ticks: GaugeTickLabel[] = []
  if (layout.hasMinTick) {
    ticks.push({
      key: 'min',
      pct: minPct,
      text: minText,
      align: resolveAlign(minPct, 'min'),
    })
  }
  if (layout.hasMaxTick) {
    ticks.push({
      key: 'max',
      pct: maxPct,
      text: maxText,
      align: resolveAlign(maxPct, 'max'),
    })
  }
  return ticks
}

const VALID_WIDGET_IDS = new Set<string>([
  'recovery',
  'budget',
  'marathon',
  'hrv',
  'rhr',
  'sleep',
  'acwr',
  'vitals',
  'steps',
  'sleep_rhythm',
  'vo2max',
  'blood_pressure',
  'body_weight',
  'recent_journal',
  'training_plan',
  'effort_cost',
])

export function asSummaryWidgetId(raw?: string | null): SummaryWidgetId | null {
  if (!raw || !VALID_WIDGET_IDS.has(raw)) return null
  return raw as SummaryWidgetId
}
