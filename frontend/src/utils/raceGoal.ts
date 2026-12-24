import type { Lang } from '../i18n/translations'
import { validateTimeHMS } from './athleteValidation'
import { KM_TO_MI, type DistanceUnit } from './units'

export type RaceGoalKind =
  | 'run_5k'
  | 'run_10k'
  | 'run_half'
  | 'run_marathon'
  | 'run_custom'
  | 'ironman_70_3'
  | 'ironman'
  | 'custom_event'

export interface RaceGoalConfig {
  kind: RaceGoalKind
  name?: string | null
  distance_km?: number | null
  target_time?: string | null
  race_date?: string | null
  weekly_hours_target?: number | null
}

export interface ResolvedRaceGoal {
  kind: RaceGoalKind
  name: string | null
  distance_km: number | null
  target_time: string | null
  race_date: string | null
  weekly_hours_target: number | null
  mode: 'run_vdot' | 'event_readiness'
  is_triathlon: boolean
  is_ultra: boolean
}

export interface EventReadinessSummary {
  days_until_race: number | null
  weekly_hours_target: number | null
  avg_weekly_hours: number
  avg_weekly_run_km: number
  avg_weekly_run_hours: number
  avg_weekly_bike_hours: number
  avg_weekly_swim_hours: number
  avg_weekly_other_hours: number
  acwr: number | null
  acwr_risk: string | null
}

export interface RaceGoalDraft {
  enabled: boolean
  kind: RaceGoalKind
  name: string
  distance_km: string
  target_time: string
  race_date: string
  weekly_hours_target: string
}

export const RUN_GOAL_KINDS: RaceGoalKind[] = [
  'run_5k',
  'run_10k',
  'run_half',
  'run_marathon',
  'custom_event',
]

export const MULTI_GOAL_KINDS: RaceGoalKind[] = [
  'ironman_70_3',
  'ironman',
]

export const STANDARD_DISTANCE_KM: Partial<Record<RaceGoalKind, number>> = {
  run_5k: 5.0,
  run_10k: 10.0,
  run_half: 21.0975,
  run_marathon: 42.195,
}

export const DEFAULT_TARGET_TIME: Record<RaceGoalKind, string> = {
  run_5k: '0:22:00',
  run_10k: '0:45:00',
  run_half: '1:40:00',
  run_marathon: '3:30:00',
  run_custom: '1:10:00',
  ironman_70_3: '',
  ironman: '',
  custom_event: '',
}

export const DEFAULT_WEEKLY_HOURS: Record<RaceGoalKind, number> = {
  run_5k: 4,
  run_10k: 5,
  run_half: 6,
  run_marathon: 7,
  run_custom: 8,
  ironman_70_3: 10,
  ironman: 14,
  custom_event: 8,
}

export function isTriathlonKind(kind: RaceGoalKind): boolean {
  return kind === 'ironman_70_3' || kind === 'ironman'
}

export function isCustomDistanceKind(kind: RaceGoalKind): boolean {
  return kind === 'custom_event' || kind === 'run_custom'
}

export function getEffectiveDistanceKm(kind: RaceGoalKind, customDistanceRaw?: string | number | null): number | null {
  if (kind in STANDARD_DISTANCE_KM) {
    return STANDARD_DISTANCE_KM[kind] ?? null
  }
  if (kind === 'run_custom' || kind === 'custom_event') {
    if (customDistanceRaw === null || customDistanceRaw === undefined || String(customDistanceRaw).trim() === '') {
      return kind === 'run_custom' ? 50 : null
    }
    const n = Number(customDistanceRaw)
    if (Number.isFinite(n) && n >= 1) return Math.min(300, n)
    return null
  }
  return null
}

export function isUltraRunGoal(kind: RaceGoalKind, customDistanceRaw?: string | number | null): boolean {
  if (kind !== 'run_custom' && kind !== 'custom_event') return false
  if (customDistanceRaw === null || customDistanceRaw === undefined || String(customDistanceRaw).trim() === '') {
    return false
  }
  const km = Number(customDistanceRaw)
  return Number.isFinite(km) && km > 42.2
}

export function isRunVdotKind(kind: RaceGoalKind, customDistanceRaw?: string | number | null): boolean {
  if (kind in STANDARD_DISTANCE_KM) return true
  if (kind === 'run_custom') {
    const km = Number(customDistanceRaw)
    return Number.isFinite(km) && km >= 1 && km <= 42.2
  }
  if (kind === 'custom_event') {
    if (customDistanceRaw === null || customDistanceRaw === undefined || String(customDistanceRaw).trim() === '') {
      return false
    }
    const km = Number(customDistanceRaw)
    return Number.isFinite(km) && km >= 1 && km <= 42.2
  }
  return false
}

export function parseHmsToMinutes(raw?: string | null): number | null {
  if (!raw) return null
  const parts = raw.trim().split(':').map((p) => Number(p))
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null
  if (parts.length === 3) {
    const total = parts[0] * 60 + parts[1] + parts[2] / 60
    return total > 0 ? total : null
  }
  if (parts.length === 2) {
    const total = parts[0] + parts[1] / 60
    return total > 0 ? total : null
  }
  return null
}

export function formatPaceMinPerKm(totalMinutes: number | null, distanceKm: number | null): string {
  if (totalMinutes === null || !Number.isFinite(totalMinutes) || totalMinutes <= 0) return '--:--'
  if (distanceKm === null || !Number.isFinite(distanceKm) || distanceKm <= 0) return '--:--'
  const secPerKm = Math.round((totalMinutes * 60) / distanceKm)
  const mm = Math.floor(secPerKm / 60)
  const ss = secPerKm % 60
  return `${mm}:${String(ss).padStart(2, '0')}`
}

export function formatPaceForUnit(
  totalMinutes: number | null,
  distanceKm: number | null,
  distUnit: DistanceUnit = 'km',
): string {
  if (totalMinutes === null || !Number.isFinite(totalMinutes) || totalMinutes <= 0) return '--:--'
  if (distanceKm === null || !Number.isFinite(distanceKm) || distanceKm <= 0) return '--:--'
  const distDisplay = distUnit === 'mi' ? distanceKm * KM_TO_MI : distanceKm
  if (distDisplay <= 0) return '--:--'
  const secPerUnit = Math.round((totalMinutes * 60) / distDisplay)
  const mm = Math.floor(secPerUnit / 60)
  const ss = secPerUnit % 60
  return `${mm}:${String(ss).padStart(2, '0')}`
}

export function computeDaysUntil(isoDate?: string | null, todayRef?: Date): number | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate.trim())) return null
  const [y, m, d] = isoDate.trim().slice(0, 10).split('-').map(Number)
  const target = new Date(y, m - 1, d)
  if (Number.isNaN(target.getTime())) return null
  const now = todayRef ? new Date(todayRef) : new Date()
  now.setHours(0, 0, 0, 0)
  target.setHours(0, 0, 0, 0)
  return Math.round((target.getTime() - now.getTime()) / 86400000)
}

export function formatDistanceKmLabel(
  distanceKm: number,
  lang: Lang,
  distUnit: DistanceUnit = 'km',
): string {
  if (distUnit === 'mi') {
    const mi = distanceKm * KM_TO_MI
    return lang === 'ru' ? `${mi.toFixed(1)} миль` : `${mi.toFixed(1)} mi`
  }
  const numStr = Number.isInteger(distanceKm)
    ? String(distanceKm)
    : distanceKm === 21.0975
      ? '21.1'
      : distanceKm === 42.195
        ? '42.2'
        : distanceKm.toFixed(1)
  return lang === 'ru' ? `${numStr} км` : `${numStr} km`
}

export function getRaceGoalKindLabel(
  kind: RaceGoalKind,
  lang: Lang,
  distanceKm?: number | null,
  distUnit: DistanceUnit = 'km',
): string {
  const ru = lang === 'ru'
  switch (kind) {
    case 'run_5k':
      return ru ? '5 км' : '5K'
    case 'run_10k':
      return ru ? '10 км' : '10K'
    case 'run_half':
      return ru ? '21.1 км' : '21.1K'
    case 'run_marathon':
      return ru ? '42.2 км' : '42.2K'
    case 'run_custom':
      if (distanceKm && Number.isFinite(distanceKm)) {
        return formatDistanceKmLabel(distanceKm, lang, distUnit)
      }
      return ru ? 'Своя дистанция' : 'Custom distance'
    case 'ironman_70_3':
      return 'Ironman 70.3'
    case 'ironman':
      return 'Ironman'
    case 'custom_event':
      if (distanceKm && Number.isFinite(distanceKm)) {
        return formatDistanceKmLabel(distanceKm, lang)
      }
      return ru ? 'Свой старт' : 'Custom event'
  }
}

export function createEmptyRaceGoalDraft(defaultKind: RaceGoalKind = 'run_marathon'): RaceGoalDraft {
  return {
    enabled: false,
    kind: defaultKind,
    name: '',
    distance_km: '50',
    target_time: DEFAULT_TARGET_TIME[defaultKind] || '3:30:00',
    race_date: '',
    weekly_hours_target: String(DEFAULT_WEEKLY_HOURS[defaultKind] || 10),
  }
}

export function raceGoalConfigToDraft(
  cfg: RaceGoalConfig | null | undefined,
  legacyMarathonGoal?: string | null,
): RaceGoalDraft {
  if (cfg && cfg.kind) {
    const normalizedKind: RaceGoalKind = cfg.kind === 'run_custom' ? 'custom_event' : cfg.kind
    const isCustom = isCustomDistanceKind(normalizedKind)
    return {
      enabled: true,
      kind: normalizedKind,
      name: cfg.name ? String(cfg.name).trim() : '',
      distance_km: isCustom
        ? cfg.distance_km != null && Number.isFinite(cfg.distance_km)
          ? String(cfg.distance_km)
          : ''
        : String(STANDARD_DISTANCE_KM[normalizedKind] ?? ''),
      target_time: cfg.target_time ? String(cfg.target_time).trim() : (DEFAULT_TARGET_TIME[normalizedKind] || ''),
      race_date: cfg.race_date ? String(cfg.race_date).slice(0, 10) : '',
      weekly_hours_target:
        cfg.weekly_hours_target != null && Number.isFinite(cfg.weekly_hours_target)
          ? String(cfg.weekly_hours_target)
          : '',
    }
  }
  const mg = legacyMarathonGoal ? legacyMarathonGoal.trim() : ''
  if (mg) {
    return {
      enabled: true,
      kind: 'run_marathon',
      name: '',
      distance_km: '42.195',
      target_time: mg,
      race_date: '',
      weekly_hours_target: '',
    }
  }
  return createEmptyRaceGoalDraft('run_marathon')
}

export function raceGoalDraftToConfig(draft: RaceGoalDraft): RaceGoalConfig | null {
  if (!draft.enabled) return null
  const name = draft.name.trim().slice(0, 60) || null
  const raceDate = draft.race_date.trim() ? draft.race_date.trim().slice(0, 10) : null
  const isCustom = isCustomDistanceKind(draft.kind)
  const rawDistStr = draft.distance_km.trim()
  const parsedDist = isCustom
    ? rawDistStr
      ? Number(rawDistStr)
      : null
    : STANDARD_DISTANCE_KM[draft.kind] ?? null
  const distanceKm =
    parsedDist !== null && Number.isFinite(parsedDist) ? Math.min(300, Math.max(1, parsedDist)) : null

  const runVdot = isRunVdotKind(draft.kind, isCustom ? rawDistStr : null)
  const targetTime = runVdot && draft.target_time.trim() ? draft.target_time.trim() : null
  const hrsRaw = draft.weekly_hours_target.trim()
  const parsedHrs = hrsRaw ? Number(hrsRaw) : NaN
  const weeklyHoursTarget =
    !runVdot && Number.isFinite(parsedHrs) && parsedHrs >= 1
      ? Math.min(50, Math.round(parsedHrs * 10) / 10)
      : null

  return {
    kind: draft.kind,
    name,
    distance_km: draft.kind in STANDARD_DISTANCE_KM || isCustom ? distanceKm : null,
    target_time: targetTime,
    race_date: raceDate,
    weekly_hours_target: weeklyHoursTarget,
  }
}

export function validateRaceGoalDraft(
  draft: RaceGoalDraft,
  lang: Lang,
): Record<string, string> {
  const errors: Record<string, string> = {}
  if (!draft.enabled) return errors
  const ru = lang === 'ru'

  const isCustom = isCustomDistanceKind(draft.kind)
  if (isCustom && draft.distance_km.trim()) {
    const d = Number(draft.distance_km)
    if (!Number.isFinite(d) || d < 1 || d > 300) {
      errors['race_goal.distance_km'] = ru
        ? 'Укажите дистанцию от 1 до 300 км'
        : 'Enter a distance between 1 and 300 km'
    }
  }

  const runVdot = isRunVdotKind(draft.kind, isCustom ? draft.distance_km : null)
  if (runVdot) {
    const t = draft.target_time.trim()
    if (t && !validateTimeHMS(t)) {
      errors['race_goal.target_time'] = ru
        ? 'Неверный формат. Используйте Ч:ММ:СС (минуты и секунды < 60)'
        : 'Invalid format. Use H:MM:SS with minutes and seconds under 60'
    }
  } else {
    const hrsRaw = draft.weekly_hours_target.trim()
    if (hrsRaw) {
      const h = Number(hrsRaw)
      if (!Number.isFinite(h) || h < 1 || h > 50) {
        errors['race_goal.weekly_hours_target'] = ru
          ? 'Укажите объём от 1 до 50 ч/нед'
          : 'Enter volume between 1 and 50 h/wk'
      }
    }
  }

  const rd = draft.race_date.trim()
  if (rd && !/^\d{4}-\d{2}-\d{2}$/.test(rd)) {
    errors['race_goal.race_date'] = ru ? 'Формат даты: ГГГГ-ММ-ДД' : 'Date format: YYYY-MM-DD'
  }

  return errors
}
