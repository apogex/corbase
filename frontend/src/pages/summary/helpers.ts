import type { TimeRange } from '../../api/client'
import type { Lang, TranslationKey } from '../../i18n/translations'
import { formatDaysCount, formatDurationHM, formatUnit } from '../../utils/format'
import type { SummaryWidgetId } from '../../utils/summaryLayout'
import type { SummaryBadgeTone } from './widgets/SummaryBadge'

export type SummaryKpiId = 'hrv' | 'rhr' | 'sleep' | 'acwr' | 'vitals' | 'steps'
export type SummaryExtraMetricId = 'vo2max' | 'blood_pressure' | 'body_weight' | 'effort_cost'
export type { SummaryBadgeTone }

export const SUMMARY_KPI_METRIC_TARGETS: Record<
  SummaryKpiId,
  { shortKey: string; initialRange?: TimeRange }
> = {
  hrv: { shortKey: 'hrv' },
  rhr: { shortKey: 'resting-heart-rate' },
  sleep: { shortKey: 'sleep', initialRange: '1D' },
  acwr: { shortKey: 'workload-ratio-acwr' },
  vitals: { shortKey: 'vitals-overview' },
  steps: { shortKey: 'steps' },
}

export const SUMMARY_EXTRA_METRIC_TARGETS: Record<SummaryExtraMetricId, string> = {
  vo2max: 'vo2-max',
  blood_pressure: 'blood-pressure',
  body_weight: 'weight',
  effort_cost: 'workouts-efficiency',
}

export function openSummaryKpiMetric(
  id: SummaryKpiId,
  onSelectMetric: (shortKey: string, initialRange?: TimeRange) => void,
): void {
  const target = SUMMARY_KPI_METRIC_TARGETS[id]
  if (target.initialRange) {
    onSelectMetric(target.shortKey, target.initialRange)
  } else {
    onSelectMetric(target.shortKey)
  }
}

export function openSummaryExtraMetric(
  id: SummaryExtraMetricId,
  onSelectMetric: (shortKey: string, initialRange?: TimeRange) => void,
): void {
  onSelectMetric(SUMMARY_EXTRA_METRIC_TARGETS[id])
}

export function semanticTextCls(tone: SummaryBadgeTone): string {
  if (tone === 'positive') return 'text-emerald-400'
  if (tone === 'caution') return 'text-amber-400'
  if (tone === 'danger') return 'text-rose-400'
  if (tone === 'info') return 'text-sky-400'
  return 'text-secondary'
}

export function computeHrvDelta(
  value: number | null | undefined,
  baseline: number | null | undefined,
): { deltaMs: number; pct: number; tone: SummaryBadgeTone } | null {
  if (value === null || value === undefined || baseline === null || baseline === undefined) return null
  if (!Number.isFinite(value) || !Number.isFinite(baseline) || baseline <= 0) return null
  const deltaMs = value - baseline
  const pct = (deltaMs / baseline) * 100
  let tone: SummaryBadgeTone = 'neutral'
  if (pct >= 5) tone = 'positive'
  else if (pct < -10) tone = 'danger'
  else if (pct < -5) tone = 'caution'
  return { deltaMs, pct, tone }
}

export function formatHrvDeltaBadge(deltaMs: number, lang: Lang = 'en'): string {
  const rounded = Math.round(deltaMs * 10) / 10
  const safe = Object.is(rounded, -0) || rounded === 0 ? 0 : rounded
  const sign = safe > 0 ? '+' : ''
  return `${sign}${safe.toFixed(1)} ${formatUnit('ms', lang)}`
}

export function formatBaselineWindowLabel(days: number, lang: Lang = 'en'): string {
  const n = Math.max(1, Math.round(days))
  if (lang === 'ru') return `База ${formatDaysCount(n, 'ru')}`
  return `${n}-day baseline`
}

export function formatVsDaysLabel(days: number, lang: Lang = 'en'): string {
  const n = Math.max(1, Math.round(days))
  if (lang === 'ru') {
    const abs = Math.abs(n)
    const mod100 = abs % 100
    const mod10 = abs % 10
    const unit = mod10 === 1 && mod100 !== 11 ? 'дню' : 'дням'
    return `к ${n} ${unit}`
  }
  return `vs ${formatDaysCount(n, 'en')}`
}

export function computeRhrDelta(
  value: number | null | undefined,
  baseline: number | null | undefined,
  cautionDelta = 3,
): { deltaBpm: number; tone: SummaryBadgeTone } | null {
  if (value === null || value === undefined || baseline === null || baseline === undefined) return null
  if (!Number.isFinite(value) || !Number.isFinite(baseline)) return null
  const raw = Math.round(value - baseline)
  const deltaBpm = Object.is(raw, -0) ? 0 : raw
  const dangerAt =
    typeof cautionDelta === 'number' && Number.isFinite(cautionDelta) && cautionDelta > 0
      ? cautionDelta
      : 3
  const cautionAt = Math.max(1, dangerAt - 1)
  let tone: SummaryBadgeTone = 'neutral'
  if (deltaBpm <= -1) tone = 'positive'
  else if (deltaBpm >= dangerAt) tone = 'danger'
  else if (deltaBpm >= cautionAt) tone = 'caution'
  return { deltaBpm, tone }
}

export function formatRhrDeltaBadge(deltaBpm: number, lang: Lang = 'en'): string {
  const safe = Object.is(deltaBpm, -0) ? 0 : Math.round(deltaBpm)
  const sign = safe > 0 ? '+' : ''
  return `${sign}${safe} ${formatUnit('bpm', lang)}`
}

export function computeSleepGoalDelta(
  totalMin: number | null | undefined,
  goalMin: number | null | undefined,
): { deltaMin: number; tone: SummaryBadgeTone } | null {
  if (totalMin === null || totalMin === undefined || goalMin === null || goalMin === undefined) return null
  if (!Number.isFinite(totalMin) || !Number.isFinite(goalMin) || goalMin <= 0) return null
  const deltaMin = Math.round(totalMin - goalMin)
  let tone: SummaryBadgeTone = 'positive'
  if (deltaMin < -60) tone = 'danger'
  else if (deltaMin <= -16) tone = 'caution'
  return { deltaMin, tone }
}

export function filterCompletedStepsSparkline(
  sparkline: { day: string; value: number }[],
  asOf: string | undefined,
  todayIso: string,
): { day: string; value: number }[] {
  const isTodaySnapshot = Boolean(asOf && asOf.slice(0, 10) === todayIso)
  const filtered = isTodaySnapshot
    ? sparkline.filter((pt) => pt.day.slice(0, 10) !== todayIso)
    : sparkline
  return filtered.slice(-14)
}

export function formatCompactGoal(goal: number, lang: Lang = 'en'): string {
  if (!Number.isFinite(goal) || goal <= 0) return ''
  const suffix = lang === 'ru' ? 'к' : 'k'
  if (goal >= 1000) {
    const k = goal / 1000
    return `${Number.isInteger(k) ? k.toFixed(0) : k.toFixed(1)}${suffix}`
  }
  return goal.toLocaleString()
}

export function classifyBudgetStatus(
  completed: number | null | undefined,
  safeMin: number | null | undefined,
  safeMax: number | null | undefined,
  recommended: number | null | undefined,
): { status: 'over_cap' | 'near_cap' | 'on_track' | 'room'; key: TranslationKey; tone: SummaryBadgeTone } | null {
  if (completed === null || completed === undefined || !Number.isFinite(completed)) return null
  if (safeMax !== null && safeMax !== undefined && safeMax > 0) {
    if (completed > safeMax) {
      return { status: 'over_cap', key: 'budgetStatusOverCap', tone: 'danger' }
    }
    if (completed >= safeMax * 0.9) {
      return { status: 'near_cap', key: 'budgetStatusNearCap', tone: 'caution' }
    }
  }
  if (
    (safeMin !== null && safeMin !== undefined && safeMin > 0 && completed >= safeMin) ||
    (recommended !== null && recommended !== undefined && recommended > 0 && completed >= recommended * 0.75)
  ) {
    return { status: 'on_track', key: 'budgetStatusOnTrack', tone: 'positive' }
  }
  return { status: 'room', key: 'budgetStatusRoom', tone: 'neutral' }
}

export function classifyVitalsStatus(vitals: {
  wrist_temp_delta?: number | null
  temp_spike?: boolean | null
  temp_caution?: number
  rr_avg?: number | null
  rr_spike?: boolean | null
  asymmetry_7d?: number | null
  asymmetry_caution?: number
  asymmetry_nogo?: number
}): { status: 'spike' | 'watch' | 'normal'; key: TranslationKey; tone: SummaryBadgeTone } | null {
  const hasAny =
    (vitals.wrist_temp_delta !== null && vitals.wrist_temp_delta !== undefined) ||
    (vitals.rr_avg !== null && vitals.rr_avg !== undefined) ||
    (vitals.asymmetry_7d !== null && vitals.asymmetry_7d !== undefined)
  if (!hasAny) return null

  const tempCaution = vitals.temp_caution ?? 0.35
  const asymCaution = vitals.asymmetry_caution ?? 3.0
  const asymNogo = vitals.asymmetry_nogo ?? 5.0
  const hasAsymSpike =
    vitals.asymmetry_7d !== null && vitals.asymmetry_7d !== undefined && vitals.asymmetry_7d >= asymNogo
  if (vitals.temp_spike || hasAsymSpike) {
    return { status: 'spike', key: 'vitalsStatusSpike', tone: 'danger' }
  }

  const hasTempWatch =
    vitals.wrist_temp_delta !== null && vitals.wrist_temp_delta !== undefined && vitals.wrist_temp_delta >= tempCaution
  const hasAsymWatch =
    vitals.asymmetry_7d !== null && vitals.asymmetry_7d !== undefined && vitals.asymmetry_7d >= asymCaution
  if (vitals.rr_spike || hasTempWatch || hasAsymWatch) {
    return { status: 'watch', key: 'vitalsStatusWatch', tone: 'caution' }
  }

  return { status: 'normal', key: 'vitalsStatusNormal', tone: 'positive' }
}

export function classifyBloodPressure(
  sys: number | null | undefined,
  dia: number | null | undefined,
): { category: 'normal' | 'elevated' | 'stage1' | 'high'; key: TranslationKey; tone: SummaryBadgeTone } | null {
  if (sys === null || sys === undefined || dia === null || dia === undefined) return null
  if (!Number.isFinite(sys) || !Number.isFinite(dia)) return null
  if (sys >= 140 || dia >= 90) return { category: 'high', key: 'bpHigh', tone: 'danger' }
  if (sys >= 130 || dia >= 80) return { category: 'stage1', key: 'bpStage1', tone: 'danger' }
  if (sys >= 120 && dia < 80) return { category: 'elevated', key: 'bpElevated', tone: 'caution' }
  return { category: 'normal', key: 'bpNormal', tone: 'positive' }
}

export function formatMinutesClock(minutesFromMidnight: number | null | undefined): string | null {
  if (minutesFromMidnight === null || minutesFromMidnight === undefined || !Number.isFinite(minutesFromMidnight)) {
    return null
  }
  const wrapped = ((Math.round(minutesFromMidnight) % 1440) + 1440) % 1440
  const hh = Math.floor(wrapped / 60)
  const mm = wrapped % 60
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

export function parseStatusDot(raw: string): {
  dotClass: string
  tone: SummaryBadgeTone
  text: string
} {
  const s = raw.trim()
  const match = /^(✅|🟡|🔴|⚠️?|🔵|⬇️?|⬜)\s*(.*)$/u.exec(s)
  if (!match) {
    return { dotClass: 'bg-ink-muted', tone: 'neutral', text: s }
  }
  const [, icon, rest] = match
  let dotClass = 'bg-ink-muted'
  let tone: SummaryBadgeTone = 'neutral'
  if (icon === '✅') {
    dotClass = 'bg-emerald-400'
    tone = 'positive'
  } else if (icon === '🟡') {
    dotClass = 'bg-amber-400'
    tone = 'caution'
  } else if (icon === '🔴' || icon === '⚠️' || icon === '⚠') {
    dotClass = 'bg-rose-500'
    tone = 'danger'
  } else if (icon === '🔵' || icon === '⬇️' || icon === '⬇') {
    dotClass = 'bg-sky-400'
    tone = 'info'
  }
  return { dotClass, tone, text: rest }
}

export function formatDebtHM(debtMin: number, lang: 'en' | 'ru'): string {
  const sign = debtMin > 0 ? '-' : debtMin < 0 ? '+' : ''
  const abs = Math.round(Math.abs(debtMin))
  if (abs === 0) return lang === 'ru' ? '0м' : '0m'
  return `${sign}${formatDurationHM(abs, lang)}`
}

export type RgbTuple = readonly [number, number, number]

export interface RecoveryColorPalette {
  rose: RgbTuple
  amber: RgbTuple
  emerald: RgbTuple
  solidFormat?: 'hex' | 'rgb'
}

function rgbToHex(rgb: RgbTuple): string {
  return `#${rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('')}`
}

function lerpRgb(a: RgbTuple, b: RgbTuple, t: number): string {
  const clamped = Math.max(0, Math.min(1, t))
  const r = Math.round(a[0] + (b[0] - a[0]) * clamped)
  const g = Math.round(a[1] + (b[1] - a[1]) * clamped)
  const bl = Math.round(a[2] + (b[2] - a[2]) * clamped)
  return `rgb(${r},${g},${bl})`
}

export interface RecoveryThresholds {
  cautionMin?: number
  goMin?: number
}

export interface RecoveryColorKnots {
  caution: number
  go: number
  roseEnd: number
  amberStart: number
  amberEnd: number
  emeraldStart: number
}

export function resolveRecoveryColorKnots(thresholds?: RecoveryThresholds): RecoveryColorKnots {
  const rawCaution =
    thresholds?.cautionMin !== undefined && Number.isFinite(thresholds.cautionMin)
      ? thresholds.cautionMin
      : 35
  const rawGo =
    thresholds?.goMin !== undefined && Number.isFinite(thresholds.goMin)
      ? thresholds.goMin
      : 45
  const caution = Math.max(0, Math.min(99, rawCaution))
  const go = Math.max(caution + 1, Math.min(100, rawGo))
  const halfRamp = Math.min(5, (go - caution) / 2)
  return {
    caution,
    go,
    roseEnd: Math.max(0, caution - halfRamp),
    amberStart: Math.min(go, caution + halfRamp),
    amberEnd: go,
    emeraldStart: Math.min(100, go + 10),
  }
}

export function interpolateRecoveryColor(
  pct: number,
  knots: RecoveryColorKnots,
  palette: RecoveryColorPalette,
): string {
  const fmt = (rgb: RgbTuple) =>
    palette.solidFormat === 'hex' ? rgbToHex(rgb) : lerpRgb(rgb, rgb, 0)
  const { roseEnd, amberStart, amberEnd, emeraldStart } = knots
  if (pct <= roseEnd) return fmt(palette.rose)
  if (pct < amberStart) {
    const span = amberStart - roseEnd
    return span > 0 ? lerpRgb(palette.rose, palette.amber, (pct - roseEnd) / span) : fmt(palette.amber)
  }
  if (pct < amberEnd) return fmt(palette.amber)
  if (pct < emeraldStart) {
    const span = emeraldStart - amberEnd
    return span > 0
      ? lerpRgb(palette.amber, palette.emerald, Math.pow((pct - amberEnd) / span, 0.6))
      : fmt(palette.emerald)
  }
  return fmt(palette.emerald)
}

const RECOVERY_ARC_PALETTE: RecoveryColorPalette = {
  rose: [239, 68, 68],
  amber: [245, 158, 11],
  emerald: [16, 185, 129],
  solidFormat: 'hex',
}

export function getRecoveryArcColor(
  score: number | null | undefined,
  thresholds?: RecoveryThresholds,
): string {
  if (score === null || score === undefined || !Number.isFinite(score)) return '#7c7c8b'
  return interpolateRecoveryColor(score, resolveRecoveryColorKnots(thresholds), RECOVERY_ARC_PALETTE)
}

export function getRecoveryTrackColor(
  pct: number,
  isLight: boolean,
  knots: RecoveryColorKnots,
): string {
  const palette: RecoveryColorPalette = {
    rose: isLight ? [225, 29, 72] : [244, 63, 94],
    amber: isLight ? [217, 119, 6] : [245, 158, 11],
    emerald: isLight ? [5, 150, 105] : [52, 211, 153],
    solidFormat: 'rgb',
  }
  return interpolateRecoveryColor(pct, knots, palette)
}

export function classifyRecoveryStatus(
  score: number | null | undefined,
  thresholds?: RecoveryThresholds,
): { tone: SummaryBadgeTone; labelKey: TranslationKey } | null {
  if (score === null || score === undefined || !Number.isFinite(score)) return null
  const { caution, go } = resolveRecoveryColorKnots(thresholds)
  if (score < caution) return { tone: 'danger', labelKey: 'recoveryStatusLow' }
  if (score < go) return { tone: 'caution', labelKey: 'recoveryStatusBelow' }
  if (score < Math.min(100, go + 5)) return { tone: 'caution', labelKey: 'recoveryStatusNear' }
  return { tone: 'positive', labelKey: 'recoveryStatusRecovered' }
}

export function buildWidgetMeta(
  t: (key: TranslationKey) => string,
): Record<SummaryWidgetId, { title: string; desc: string }> {
  return {
    recovery: { title: t('recoveryScore'), desc: t('wDescRecovery') },
    budget: { title: t('nextWeekBudget'), desc: t('wDescBudget') },
    marathon: { title: t('marathonForecast'), desc: t('wDescMarathon') },
    hrv: { title: t('overnightHrv'), desc: t('wDescHrv') },
    rhr: { title: t('restingHeartRate'), desc: t('wDescRhr') },
    sleep: { title: t('sleepArchitecture'), desc: t('wDescSleep') },
    acwr: { title: t('fitnessFatigueAcwr'), desc: t('wDescAcwr') },
    vitals: { title: t('appleVitalsGait'), desc: t('wDescVitals') },
    steps: { title: t('dailyStepsDedup'), desc: t('wDescSteps') },
    sleep_rhythm: { title: t('wTitleSleepRhythm'), desc: t('wDescSleepRhythm') },
    vo2max: { title: t('wTitleVo2max'), desc: t('wDescVo2max') },
    blood_pressure: { title: t('wTitleBp'), desc: t('wDescBp') },
    body_weight: { title: t('wTitleWeight'), desc: t('wDescWeight') },
    recent_journal: { title: t('wTitleJournal'), desc: t('wDescJournal') },
    training_plan: { title: t('wTitlePlan'), desc: t('wDescPlan') },
    effort_cost: { title: t('wTitleEffortCost'), desc: t('wDescEffortCost') },
  }
}
