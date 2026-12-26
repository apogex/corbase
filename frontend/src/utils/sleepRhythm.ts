import type {
  SleepRhythmBucketAvg,
  SleepRhythmDebtPoint,
  SleepRhythmNight,
} from '../api/client'
import type { Lang } from '../i18n/translations'

export type SleepDebtLevel = 'balanced' | 'moderate' | 'high'
export type SleepConsistencyLevel = 'consistent' | 'variable' | 'irregular'
export type SleepJetlagLevel = 'aligned' | 'shifted'
export type NightDeltaLevel = 'met' | 'mild' | 'severe'

export function getNightDeltaLevel(deltaMin: number): NightDeltaLevel {
  if (deltaMin >= 0) return 'met'
  if (deltaMin >= -60) return 'mild'
  return 'severe'
}

export interface ComputedSleepRhythmStats {
  windowDays: number
  recordedNights: number
  cumulativeDebtMin: number
  totalNapMin: number
  napDays: number
  debtLevel: SleepDebtLevel
  avgAsleepMin: number | null
  avgEfficiencyPct: number | null
  avgBedH: number | null
  avgWakeH: number | null
  avgMidpointH: number | null
  bedtimeSdMin: number | null
  wakeSdMin: number | null
  consistencyScore: number | null
  consistencyLevel: SleepConsistencyLevel | null
  socialJetlagMin: number | null
  jetlagLevel: SleepJetlagLevel | null
  weekdayAvg: SleepRhythmBucketAvg | null
  weekendAvg: SleepRhythmBucketAvg | null
  debtSeries: SleepRhythmDebtPoint[]
}

export interface GanttAxisBounds {
  minH: number
  maxH: number
  gridHours: number[]
  labelHours: number[]
}

const WEEKDAYS_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const WEEKDAYS_RU = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const WEEKDAYS_FULL_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const WEEKDAYS_FULL_RU = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье']

export function getWeekdayLabel(weekday: number, lang: Lang = 'en'): string {
  const list = lang === 'ru' ? WEEKDAYS_RU : WEEKDAYS_EN
  return list[weekday] ?? ''
}

export function getFullWeekdayLabel(weekday: number, lang: Lang = 'en'): string {
  const list = lang === 'ru' ? WEEKDAYS_FULL_RU : WEEKDAYS_FULL_EN
  return list[weekday] ?? ''
}

export function formatDaysCount(count: number, lang: Lang = 'en'): string {
  const abs = Math.abs(Math.trunc(count))
  if (lang !== 'ru') {
    return `${count} ${abs === 1 ? 'day' : 'days'}`
  }
  const mod100 = abs % 100
  const mod10 = abs % 10
  if (mod100 >= 11 && mod100 <= 14) {
    return `${count} дней`
  }
  if (mod10 === 1) {
    return `${count} день`
  }
  if (mod10 >= 2 && mod10 <= 4) {
    return `${count} дня`
  }
  return `${count} дней`
}

export function formatNightsCount(count: number, lang: Lang = 'en'): string {
  const abs = Math.abs(Math.trunc(count))
  if (lang !== 'ru') {
    return `${count} ${abs === 1 ? 'night' : 'nights'}`
  }
  const mod100 = abs % 100
  const mod10 = abs % 10
  if (mod100 >= 11 && mod100 <= 14) {
    return `${count} ночей`
  }
  if (mod10 === 1) {
    return `${count} ночь`
  }
  if (mod10 >= 2 && mod10 <= 4) {
    return `${count} ночи`
  }
  return `${count} ночей`
}

export function formatClockH(h24: number | null | undefined): string {
  if (h24 === null || h24 === undefined || Number.isNaN(h24)) return '—'
  const totalMin = Math.round(h24 * 60)
  const wrapped = ((totalMin % 1440) + 1440) % 1440
  const hh = Math.floor(wrapped / 60)
  const mm = wrapped % 60
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

export function formatSignedDurationMin(
  minutes: number | null | undefined,
  lang: Lang = 'en',
  opts?: { signed?: boolean; alwaysShowHours?: boolean },
): string {
  if (minutes === null || minutes === undefined || Number.isNaN(minutes)) return '—'
  const rounded = Math.round(minutes)
  const sign = rounded < 0 ? '-' : opts?.signed && rounded > 0 ? '+' : ''
  const absMin = Math.abs(rounded)
  const h = Math.floor(absMin / 60)
  const m = absMin % 60
  const hUnit = lang === 'ru' ? 'ч' : 'h'
  const mUnit = lang === 'ru' ? 'м' : 'm'
  if (h === 0 && !opts?.alwaysShowHours) {
    return `${sign}${m}${mUnit}`
  }
  return `${sign}${h}${hUnit} ${String(m).padStart(2, '0')}${mUnit}`
}

export function formatDeltaMinShort(minutes: number | null | undefined, lang: Lang = 'en'): string {
  if (minutes === null || minutes === undefined || Number.isNaN(minutes)) return '—'
  const rounded = Math.round(minutes)
  const sign = rounded > 0 ? '+' : rounded < 0 ? '-' : ''
  const absMin = Math.abs(rounded)
  const hUnit = lang === 'ru' ? 'ч' : 'h'
  const mUnit = lang === 'ru' ? 'м' : 'm'
  if (absMin >= 60) {
    const h = Math.floor(absMin / 60)
    const m = absMin % 60
    return `${sign}${h}${hUnit} ${String(m).padStart(2, '0')}${mUnit}`
  }
  return `${sign}${absMin}${mUnit}`
}

export function formatShiftDurationMin(
  minutes: number | null | undefined,
  lang: Lang = 'en',
  opts?: { signed?: boolean; plusMinus?: boolean },
): string {
  if (minutes === null || minutes === undefined || Number.isNaN(minutes)) return '—'
  const rounded = Math.round(minutes)
  const absMin = Math.abs(rounded)
  const prefix = opts?.plusMinus
    ? '±'
    : rounded < 0
      ? '-'
      : opts?.signed && rounded > 0
        ? '+'
        : ''
  const hUnit = lang === 'ru' ? 'ч' : 'h'
  const mUnit = lang === 'ru' ? 'м' : 'm'
  if (absMin >= 60) {
    const h = Math.floor(absMin / 60)
    const m = absMin % 60
    return `${prefix}${h}${hUnit} ${String(m).padStart(2, '0')}${mUnit}`
  }
  const minWord = lang === 'ru' ? 'мин' : 'min'
  return `${prefix}${absMin} ${minWord}`
}

function mean(vals: number[]): number | null {
  if (vals.length === 0) return null
  return vals.reduce((s, v) => s + v, 0) / vals.length
}

function computeBucketAvg(items: SleepRhythmNight[]): SleepRhythmBucketAvg | null {
  if (items.length === 0) return null
  const beds = items.map((n) => n.bed_h).filter((v): v is number => v !== null && v !== undefined)
  const wakes = items.map((n) => n.wake_h).filter((v): v is number => v !== null && v !== undefined)
  const mids = items.map((n) => n.midpoint_h).filter((v): v is number => v !== null && v !== undefined)
  const durs = items.map((n) => n.asleep_min).filter((v): v is number => v !== null && v !== undefined)
  return {
    count: items.length,
    bed_h: mean(beds),
    wake_h: mean(wakes),
    midpoint_h: mean(mids),
    asleep_min: mean(durs),
  }
}

/**
 * Compute Sleep Debt, Consistency, and Social Jetlag over recorded nights only.
 * Gap nights (has_data === false) are excluded from debt, averages, SD, and jetlag.
 */
export function computeSleepRhythmStats(
  nights: SleepRhythmNight[],
  goalMin: number,
): ComputedSleepRhythmStats {
  const recorded = nights.filter((n) => n.has_data)
  const chron = [...recorded].reverse()

  let bal = 0
  let totalNapMin = 0
  let napDays = 0
  const debtSeries: SleepRhythmDebtPoint[] = chron.map((n) => {
    const asleep = Number(n.asleep_min ?? 0)
    const napMin = Number(n.nap_min ?? 0)
    const effectiveAsleep = asleep + napMin
    const delta = effectiveAsleep - goalMin
    bal += delta
    totalNapMin += napMin
    if (napMin > 0) napDays += 1
    return {
      day: n.day,
      asleep_min: Math.round(asleep * 10) / 10,
      nap_min: Math.round(napMin * 10) / 10,
      total_asleep_min: Math.round(effectiveAsleep * 10) / 10,
      delta_min: Math.round(delta * 10) / 10,
      cumulative_min: Math.round(bal * 10) / 10,
    }
  })

  const beds = recorded.map((n) => n.bed_h).filter((v): v is number => v !== null && v !== undefined)
  const wakes = recorded.map((n) => n.wake_h).filter((v): v is number => v !== null && v !== undefined)
  const mids = recorded.map((n) => n.midpoint_h).filter((v): v is number => v !== null && v !== undefined)
  const durs = recorded.map((n) => n.asleep_min).filter((v): v is number => v !== null && v !== undefined)
  const effs = recorded
    .map((n) => n.efficiency_pct)
    .filter((v): v is number => v !== null && v !== undefined)

  const avgBedH = mean(beds)
  const avgWakeH = mean(wakes)
  const avgMidpointH = mean(mids)
  const avgAsleepMin = mean(durs)
  const avgEfficiencyPct = mean(effs)

  let bedtimeSdMin: number | null = null
  if (beds.length > 0 && avgBedH !== null) {
    const variance = beds.reduce((s, b) => s + (b - avgBedH) ** 2, 0) / beds.length
    bedtimeSdMin = Math.round(Math.sqrt(variance) * 60)
  }

  let wakeSdMin: number | null = null
  if (wakes.length > 0 && avgWakeH !== null) {
    const variance = wakes.reduce((s, w) => s + (w - avgWakeH) ** 2, 0) / wakes.length
    wakeSdMin = Math.round(Math.sqrt(variance) * 60)
  }

  const consistencyScore =
    bedtimeSdMin !== null ? Math.max(0, Math.min(100, Math.round(100 - bedtimeSdMin * 0.7))) : null

  const consistencyLevel: SleepConsistencyLevel | null =
    bedtimeSdMin === null
      ? null
      : bedtimeSdMin <= 30
        ? 'consistent'
        : bedtimeSdMin <= 60
          ? 'variable'
          : 'irregular'

  const weekdayAvg = computeBucketAvg(
    recorded.filter((n) => !n.is_weekend && n.midpoint_h !== null && n.midpoint_h !== undefined),
  )
  const weekendAvg = computeBucketAvg(
    recorded.filter((n) => n.is_weekend && n.midpoint_h !== null && n.midpoint_h !== undefined),
  )

  const socialJetlagMin =
    weekdayAvg?.midpoint_h !== null &&
    weekdayAvg?.midpoint_h !== undefined &&
    weekendAvg?.midpoint_h !== null &&
    weekendAvg?.midpoint_h !== undefined
      ? Math.round((weekendAvg.midpoint_h - weekdayAvg.midpoint_h) * 60)
      : null

  const jetlagLevel: SleepJetlagLevel | null =
    socialJetlagMin === null
      ? null
      : Math.abs(socialJetlagMin) <= 45
        ? 'aligned'
        : 'shifted'

  const cumulativeDebtMin = Math.round(bal * 10) / 10
  const debtLevel: SleepDebtLevel =
    cumulativeDebtMin >= -60 ? 'balanced' : cumulativeDebtMin >= -240 ? 'moderate' : 'high'

  return {
    windowDays: nights.length,
    recordedNights: recorded.length,
    cumulativeDebtMin,
    totalNapMin: Math.round(totalNapMin * 10) / 10,
    napDays,
    debtLevel,
    avgAsleepMin,
    avgEfficiencyPct,
    avgBedH,
    avgWakeH,
    avgMidpointH,
    bedtimeSdMin,
    wakeSdMin,
    consistencyScore,
    consistencyLevel,
    socialJetlagMin,
    jetlagLevel,
    weekdayAvg,
    weekendAvg,
    debtSeries,
  }
}

export function computeGanttAxisBounds(nights: SleepRhythmNight[]): GanttAxisBounds {
  let minH = 21.5
  let maxH = 33.5

  for (const n of nights) {
    if (!n.has_data) continue
    if (n.bed_h !== null && n.bed_h !== undefined) {
      minH = Math.min(minH, Math.floor(n.bed_h * 2) / 2 - 0.5)
    }
    if (n.wake_h !== null && n.wake_h !== undefined) {
      maxH = Math.max(maxH, Math.ceil(n.wake_h * 2) / 2 + 0.5)
    }
    for (const seg of n.segments) {
      minH = Math.min(minH, Math.floor(seg.start_h * 2) / 2 - 0.5)
      maxH = Math.max(maxH, Math.ceil(seg.end_h * 2) / 2 + 0.5)
    }
  }

  minH = Math.max(12, minH)
  maxH = Math.min(42, maxH)
  if (maxH - minH < 6) {
    maxH = minH + 6
  }

  const firstGrid = Math.ceil(minH)
  const lastGrid = Math.floor(maxH)
  const gridHours: number[] = []
  for (let h = firstGrid; h <= lastGrid; h += 1) {
    gridHours.push(h)
  }

  const step = maxH - minH > 18 ? 3 : 2
  const labelHours = gridHours.filter((h) => ((h % step) + step) % step === 0)

  return { minH, maxH, gridHours, labelHours }
}

export function computeAlignedMarkerPositions(
  bedPct: number | null,
  midPct: number | null,
  wakePct: number | null,
  minGapPct = 22,
): { bed: number | null; mid: number | null; wake: number | null } {
  const clamp = (v: number) => Math.max(4, Math.min(96, v))
  let bed = bedPct !== null ? clamp(bedPct) : null
  let mid = midPct !== null ? clamp(midPct) : null
  let wake = wakePct !== null ? clamp(wakePct) : null

  if (bed !== null && mid !== null && wake !== null) {
    if (mid - bed < minGapPct) {
      bed = Math.max(4, mid - minGapPct)
    }
    if (wake - mid < minGapPct) {
      wake = Math.min(96, mid + minGapPct)
    }
    if (mid - bed < minGapPct) {
      mid = Math.min(96 - minGapPct, bed + minGapPct)
      wake = Math.max(wake, Math.min(96, mid + minGapPct))
    }
    if (wake - mid < minGapPct) {
      mid = Math.max(4 + minGapPct, wake - minGapPct)
      bed = Math.min(bed, Math.max(4, mid - minGapPct))
    }
  }

  return { bed, mid, wake }
}

export function shiftIsoDate(iso: string, deltaDays: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + deltaDays)
  return d.toISOString().slice(0, 10)
}
