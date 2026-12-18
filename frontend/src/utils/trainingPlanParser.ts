import type { PlannedSessionInput } from '../api/client'

export interface ParsedTrainingPlan {
  week_start: string
  week_end: string
  sessions: PlannedSessionInput[]
}

export interface ExtractedPlanResult {
  displayMarkdown: string
  planDraft: ParsedTrainingPlan | null
  isStreamingPlan: boolean
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const CLOSED_PLAN_FENCE_RE = /```(training-plan|json)[ \t]*\r?\n([\s\S]*?)```/gi
const UNCLOSED_PLAN_FENCE_RE = /\r?\n?```training-plan[\s\S]*$/i

function parsePlanPayload(rawJson: string): ParsedTrainingPlan | null {
  let obj: unknown
  try {
    obj = JSON.parse(rawJson.trim())
  } catch {
    return null
  }
  if (!obj || typeof obj !== 'object') return null
  const rec = obj as Record<string, unknown>
  if (!Array.isArray(rec.sessions)) return null

  const cleanSessions: PlannedSessionInput[] = []
  for (const item of rec.sessions) {
    if (!item || typeof item !== 'object') continue
    const s = item as Record<string, unknown>
    const day = typeof s.day === 'string' ? s.day.trim() : ''
    const sport = typeof s.sport === 'string' ? s.sport.trim() : ''
    const titleRaw = typeof s.title === 'string' ? s.title.trim() : ''
    if (!ISO_DATE_RE.test(day) || !sport) continue
    const durRaw = Number(s.duration_min ?? 45)
    const trimpRaw = Number(s.trimp ?? 0)
    cleanSessions.push({
      day,
      sport: sport.slice(0, 60),
      title: (titleRaw || sport).slice(0, 120),
      duration_min: Number.isFinite(durRaw) ? Math.max(5, Math.min(600, Math.round(durRaw))) : 45,
      trimp: Number.isFinite(trimpRaw) ? Math.max(0, Math.min(600, Math.round(trimpRaw))) : 0,
      detail: typeof s.detail === 'string' ? s.detail.trim().slice(0, 160) : '',
      note: typeof s.note === 'string' ? s.note.trim().slice(0, 1000) : '',
      source: 'ai',
    })
  }

  const rawStart = typeof rec.week_start === 'string' ? rec.week_start.trim() : ''
  const rawEnd = typeof rec.week_end === 'string' ? rec.week_end.trim() : ''
  const sortedDays = cleanSessions.map((s) => s.day).sort()

  const week_start = ISO_DATE_RE.test(rawStart)
    ? rawStart
    : sortedDays[0] ?? ''
  const week_end = ISO_DATE_RE.test(rawEnd)
    ? rawEnd
    : sortedDays[sortedDays.length - 1] ?? ''

  if (!week_start || !week_end || (cleanSessions.length === 0 && !ISO_DATE_RE.test(rawStart))) {
    return null
  }

  return {
    week_start,
    week_end: week_end >= week_start ? week_end : week_start,
    sessions: cleanSessions,
  }
}

export function extractTrainingPlanBlock(
  markdown: string,
  isStreaming = false,
): ExtractedPlanResult {
  if (!markdown) {
    return { displayMarkdown: '', planDraft: null, isStreamingPlan: false }
  }

  let planDraft: ParsedTrainingPlan | null = null
  const stripped = markdown.replace(CLOSED_PLAN_FENCE_RE, (fullMatch, langTag, body) => {
    const parsed = parsePlanPayload(String(body))
    if (parsed && (String(langTag).toLowerCase() === 'training-plan' || parsed.sessions.length > 0)) {
      planDraft = parsed
      return ''
    }
    return fullMatch
  })

  if (isStreaming && !planDraft && UNCLOSED_PLAN_FENCE_RE.test(stripped)) {
    return {
      displayMarkdown: stripped.replace(UNCLOSED_PLAN_FENCE_RE, '').trimEnd(),
      planDraft: null,
      isStreamingPlan: true,
    }
  }

  return {
    displayMarkdown: stripped.trim(),
    planDraft,
    isStreamingPlan: false,
  }
}

export function enumeratePlanDays(weekStart: string, weekEnd: string): string[] {
  if (!ISO_DATE_RE.test(weekStart) || !ISO_DATE_RE.test(weekEnd) || weekEnd < weekStart) {
    return []
  }
  const [sy, sm, sd] = weekStart.split('-').map(Number)
  const [ey, em, ed] = weekEnd.split('-').map(Number)
  const startDt = new Date(Date.UTC(sy, sm - 1, sd))
  const endDt = new Date(Date.UTC(ey, em - 1, ed))
  const days: string[] = []
  for (let i = 0; i < 21 && startDt <= endDt; i++) {
    days.push(startDt.toISOString().slice(0, 10))
    startDt.setUTCDate(startDt.getUTCDate() + 1)
  }
  return days
}

export function formatTrainingPlanAsMarkdownTable(
  plan: ParsedTrainingPlan,
  isRu: boolean,
): string {
  const days = enumeratePlanDays(plan.week_start, plan.week_end)
  const byDay = new Map<string, PlannedSessionInput[]>()
  for (const s of plan.sessions) {
    const arr = byDay.get(s.day) ?? []
    arr.push(s)
    byDay.set(s.day, arr)
  }
  const allDays = days.length > 0 ? days : Array.from(byDay.keys()).sort()
  if (allDays.length === 0) return ''

  const hdr = isRu
    ? '| Дата | Спорт | Тренировка | Мин | TRIMP | Заметка |\n| --- | --- | --- | ---: | ---: | --- |'
    : '| Date | Sport | Workout | Min | TRIMP | Note |\n| --- | --- | --- | ---: | ---: | --- |'
  const rows: string[] = []
  const esc = (txt: string) => txt.replace(/\|/g, '\\|').replace(/\n/g, ' ')

  for (const d of allDays) {
    const items = byDay.get(d)
    if (!items || items.length === 0) {
      rows.push(`| ${d} | ${isRu ? 'Отдых' : 'Rest'} | - | 0 | 0 | |`)
      continue
    }
    for (const s of items) {
      const note = [s.detail, s.note].filter(Boolean).join(' · ')
      rows.push(`| ${d} | ${esc(s.sport)} | ${esc(s.title)} | ${s.duration_min} | ${s.trimp} | ${esc(note)} |`)
    }
  }

  return `${hdr}\n${rows.join('\n')}`
}
