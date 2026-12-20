import type { JournalEntry, JournalTag, SummaryResponse } from '../api/client'

export const STARTER_CHECKIN_TAG_IDS = [
  'early_bedtime',
  'late_bedtime',
  'alcohol',
  'sauna',
  'work_stress',
  'walk',
] as const

export function localTodayIso(now: Date = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function shiftIsoDay(iso: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return iso
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays)
  const y = dt.getFullYear()
  const mo = String(dt.getMonth() + 1).padStart(2, '0')
  const d = String(dt.getDate()).padStart(2, '0')
  return `${y}-${mo}-${d}`
}

export function extractLocalHour(isoTimestamp?: string | null): number | null {
  if (!isoTimestamp) return null
  const m = /^\d{4}-\d{2}-\d{2}[T\s](\d{2}):(\d{2})/.exec(isoTimestamp.trim())
  if (!m) return null
  const hour = Number(m[1])
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : null
}

/** Return up to `limit` most frequently logged non-private tags within the last 30 days (no starter padding). */
export function computeTopFrequentTags30d(
  entries: Record<string, JournalEntry>,
  tags: JournalTag[],
  todayIso: string,
  limit = 6,
): JournalTag[] {
  const tagMap = new Map<string, JournalTag>()
  for (const tag of tags) {
    if (!tag.private) {
      tagMap.set(tag.id, tag)
    }
  }

  const cutoffIso = shiftIsoDay(todayIso, -30)
  const counts = new Map<string, number>()

  for (const [day, entry] of Object.entries(entries)) {
    if (day < cutoffIso || day > todayIso) continue
    for (const tagId of entry.tags ?? []) {
      if (!tagMap.has(tagId)) continue
      counts.set(tagId, (counts.get(tagId) ?? 0) + 1)
    }
  }

  const sortedIds = Array.from(counts.entries())
    .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0].localeCompare(b[0])))
    .map(([id]) => id)

  const picked: JournalTag[] = []
  const seen = new Set<string>()
  for (const id of sortedIds) {
    if (picked.length >= limit || seen.has(id)) continue
    const tag = tagMap.get(id)
    if (!tag) continue
    seen.add(id)
    picked.push(tag)
  }

  return picked
}

/** Return non-private starter tags (excluding `excludeIds`) for empty-journal Suggested chips. */
export function computeStarterFallbackTags(
  tags: JournalTag[],
  excludeIds: ReadonlySet<string>,
  limit = 6,
): JournalTag[] {
  const tagMap = new Map<string, JournalTag>()
  for (const tag of tags) {
    if (!tag.private) {
      tagMap.set(tag.id, tag)
    }
  }

  const picked: JournalTag[] = []
  const seen = new Set<string>()
  for (const id of STARTER_CHECKIN_TAG_IDS) {
    if (picked.length >= limit || excludeIds.has(id) || seen.has(id)) continue
    const tag = tagMap.get(id)
    if (!tag) continue
    seen.add(id)
    picked.push(tag)
  }
  return picked
}

/** Suggest up to `maxSuggestions` context-aware non-private journal tags from already-loaded Summary telemetry. */
export function computeSuggestedTags(
  summary: SummaryResponse,
  tags: JournalTag[],
  excludeIds: ReadonlySet<string>,
  todayIso: string,
  maxSuggestions = 2,
): JournalTag[] {
  const tagMap = new Map<string, JournalTag>()
  for (const tag of tags) {
    if (!tag.private) {
      tagMap.set(tag.id, tag)
    }
  }

  const goalMin = summary.widgets?.sleep_rhythm?.goal_min ?? 480
  const sleepTotalMin = summary.kpis?.sleep?.total_min
  const sleepEff = summary.kpis?.sleep?.efficiency
  const bedtimeVarMin =
    summary.widgets?.sleep_rhythm?.bedtime_sd_min ?? summary.kpis?.sleep?.regularity_min ?? 0
  const yesterdayIso = shiftIsoDay(todayIso, -1)

  const candidates: string[] = []

  if (sleepTotalMin !== null && sleepTotalMin !== undefined && sleepTotalMin < goalMin - 45) {
    candidates.push('early_wake')
  }

  const hasLateWorkout = (summary.recent_workouts ?? []).some((w) => {
    const dayPrefix = (w.start_at ?? '').slice(0, 10)
    if (dayPrefix !== todayIso && dayPrefix !== yesterdayIso) return false
    const hour = extractLocalHour(w.start_at)
    return hour !== null && hour >= 20
  })
  if (hasLateWorkout) {
    candidates.push('late_workout')
  }

  if (
    bedtimeVarMin >= 45 &&
    sleepTotalMin !== null &&
    sleepTotalMin !== undefined &&
    sleepTotalMin < goalMin - 15
  ) {
    candidates.push('late_bedtime')
  }

  if (sleepEff !== null && sleepEff !== undefined && sleepEff < 85) {
    candidates.push('fragmented_sleep')
  }

  if (summary.kpis?.vitals?.temp_spike || summary.kpis?.vitals?.rr_spike) {
    candidates.push('fatigue')
  }

  const result: JournalTag[] = []
  const seen = new Set<string>()
  for (const id of candidates) {
    if (result.length >= maxSuggestions) break
    if (excludeIds.has(id) || seen.has(id)) continue
    const tag = tagMap.get(id)
    if (!tag) continue
    seen.add(id)
    result.push(tag)
  }

  return result
}

/**
 * Assemble up to `limit` unselected quick-add suggestions for today:
 * 1) up to 2 telemetry-based suggestions,
 * 2) most frequent non-private tags from the last 30 days,
 * 3) starter fallback tags so empty/sandbox journals stay populated.
 */
export function computeQuickCheckinSuggestions(
  summary: SummaryResponse,
  entries: Record<string, JournalEntry>,
  tags: JournalTag[],
  todaySelectedIds: ReadonlySet<string>,
  todayIso: string,
  limit = 6,
): JournalTag[] {
  const result: JournalTag[] = []
  const seen = new Set<string>(todaySelectedIds)

  const pushTag = (tag: JournalTag) => {
    if (result.length >= limit || tag.private || seen.has(tag.id)) return
    seen.add(tag.id)
    result.push(tag)
  }

  for (const tg of computeSuggestedTags(summary, tags, todaySelectedIds, todayIso, 2)) {
    pushTag(tg)
  }

  for (const tg of computeTopFrequentTags30d(entries, tags, todayIso, limit + todaySelectedIds.size)) {
    pushTag(tg)
  }

  for (const tg of computeStarterFallbackTags(tags, seen, limit)) {
    pushTag(tg)
  }

  return result
}
