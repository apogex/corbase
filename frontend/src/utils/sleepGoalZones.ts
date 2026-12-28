import type { Lang } from '../i18n/translations'

export type SleepZoneTone = 'danger' | 'caution' | 'optimal'

export type SleepZoneId =
  | 'short_high'
  | 'short_mild'
  | 'optimal'
  | 'long_mild'
  | 'long_high'

export interface SleepZoneSegment {
  id: SleepZoneId
  startMin: number
  endMin: number
  leftPct: number
  widthPct: number
  tone: SleepZoneTone
}

export interface SleepBoundaryTick {
  minutes: number
  pct: number
  kind: 'optimal' | 'zone'
}

export const SLEEP_GOAL_UI_MIN = 300
export const SLEEP_GOAL_UI_MAX = 660
export const SLEEP_OPTIMAL_MIN = 420
export const SLEEP_OPTIMAL_MAX = 540
export const SLEEP_ZONE_BOUNDARIES = [360, SLEEP_OPTIMAL_MIN, 480, SLEEP_OPTIMAL_MAX, 600] as const

const CANONICAL_SLEEP_ZONES: ReadonlyArray<{
  id: SleepZoneId
  startMin: number
  endMin: number
  tone: SleepZoneTone
}> = [
  { id: 'short_high', startMin: -Infinity, endMin: 360, tone: 'danger' },
  { id: 'short_mild', startMin: 360, endMin: 420, tone: 'caution' },
  { id: 'optimal', startMin: SLEEP_OPTIMAL_MIN, endMin: SLEEP_OPTIMAL_MAX, tone: 'optimal' },
  { id: 'long_mild', startMin: 540, endMin: 600, tone: 'caution' },
  { id: 'long_high', startMin: 600, endMin: Infinity, tone: 'danger' },
]

export function computeSleepZoneSegments(minMin: number, maxMin: number): SleepZoneSegment[] {
  if (!Number.isFinite(minMin) || !Number.isFinite(maxMin) || maxMin <= minMin) {
    return []
  }

  const span = maxMin - minMin
  const segments: SleepZoneSegment[] = []

  for (const zone of CANONICAL_SLEEP_ZONES) {
    const start = Math.max(minMin, zone.startMin)
    const end = Math.min(maxMin, zone.endMin)
    if (end <= start) continue

    segments.push({
      id: zone.id,
      startMin: start,
      endMin: end,
      leftPct: ((start - minMin) / span) * 100,
      widthPct: ((end - start) / span) * 100,
      tone: zone.tone,
    })
  }

  return segments
}

export function computeZoneBoundaryTicks(minMin: number, maxMin: number): SleepBoundaryTick[] {
  if (!Number.isFinite(minMin) || !Number.isFinite(maxMin) || maxMin <= minMin) {
    return []
  }

  const span = maxMin - minMin
  const ticks: SleepBoundaryTick[] = []

  for (const minutes of SLEEP_ZONE_BOUNDARIES) {
    if (minutes > minMin && minutes < maxMin) {
      ticks.push({
        minutes,
        pct: ((minutes - minMin) / span) * 100,
        kind: minutes === SLEEP_OPTIMAL_MIN || minutes === SLEEP_OPTIMAL_MAX ? 'optimal' : 'zone',
      })
    }
  }

  return ticks
}

export function computeNextSleepSliderValue(
  current: number,
  key: string,
  min: number,
  max: number,
  step: number,
): number | null {
  if (!Number.isFinite(step) || step <= 0) {
    return null
  }
  const offset = (current - min) / step
  const eps = 1e-9
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return Math.max(min, min + (Math.ceil(offset - eps) - 1) * step)
    case 'ArrowRight':
    case 'ArrowUp':
      return Math.min(max, min + (Math.floor(offset + eps) + 1) * step)
    case 'PageDown':
      return Math.max(min, min + (Math.ceil(offset - eps) - 4) * step)
    case 'PageUp':
      return Math.min(max, min + (Math.floor(offset + eps) + 4) * step)
    case 'Home':
      return min
    case 'End':
      return max
    default:
      return null
  }
}

export function getSleepZoneTone(minutes: number): SleepZoneTone {
  if (minutes >= SLEEP_OPTIMAL_MIN && minutes <= SLEEP_OPTIMAL_MAX) {
    return 'optimal'
  }
  if ((minutes >= 360 && minutes < SLEEP_OPTIMAL_MIN) || (minutes > SLEEP_OPTIMAL_MAX && minutes <= 600)) {
    return 'caution'
  }
  return 'danger'
}

export function formatSleepGoalTick(minutes: number, lang: Lang): string {
  const total = Math.max(0, Math.round(minutes))
  const h = Math.floor(total / 60)
  const m = String(total % 60).padStart(2, '0')
  return lang === 'ru' ? `${h}ч ${m}м` : `${h}h ${m}m`
}

function pluralRu(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(n) % 100
  const mod10 = abs % 10
  if (abs >= 11 && abs <= 19) return many
  if (mod10 === 1) return one
  if (mod10 >= 2 && mod10 <= 4) return few
  return many
}

export function formatSleepGoalAriaDuration(minutes: number, lang: Lang): string {
  const total = Math.max(0, Math.round(minutes))
  const h = Math.floor(total / 60)
  const m = total % 60
  const mPadded = String(m).padStart(2, '0')

  if (lang === 'ru') {
    const hWord = pluralRu(h, 'час', 'часа', 'часов')
    const mWord = pluralRu(m, 'минута', 'минуты', 'минут')
    return `${h} ${hWord} ${mPadded} ${mWord}`
  }

  const hWord = h === 1 ? 'hour' : 'hours'
  const mWord = m === 1 ? 'minute' : 'minutes'
  return `${h} ${hWord} ${mPadded} ${mWord}`
}
