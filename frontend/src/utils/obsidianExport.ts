import type { ChatMessage, SummaryResponse } from '../api/client'
import type { Lang } from '../i18n/translations'
import { extractTrainingPlanBlock, formatTrainingPlanAsMarkdownTable } from './trainingPlanParser'
import { convertDelta, convertValue, getConversionSpec, type UnitPreferences } from './units'
import { formatUnit } from './format'

export interface BuildObsidianNoteOptions {
  mode: 'message' | 'chat'
  messages: ChatMessage[]
  targetIndex?: number
  summary?: SummaryResponse | null
  model?: string
  lang: Lang
  units?: UnitPreferences
}

function getLocalIsoDate(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function getIsoWeek(dateStr: string): string {
  const parts = dateStr.split('-').map(Number)
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return ''
  }
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]))
  const dayNum = dt.getUTCDay() || 7
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1))
  const weekNo = Math.ceil(((dt.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`
}

function findPrecedingUserMessage(messages: ChatMessage[], idx: number): string {
  for (let i = idx - 1; i >= 0; i--) {
    if (messages[i]?.role === 'user' && messages[i].content.trim()) {
      return messages[i].content.trim()
    }
  }
  return ''
}

interface NoteKindInfo {
  slug: string
  extraTag: string | null
  titleEn: string
  titleRu: string
}

function inferNoteKind(promptText: string, mode: 'message' | 'chat'): NoteKindInfo {
  if (/weekly|недел/i.test(promptText)) {
    return {
      slug: 'weekly-review',
      extraTag: 'weekly-review',
      titleEn: 'Weekly Training Review',
      titleRu: 'Недельный разбор',
    }
  }
  if (/morning|утрен|брифинг|readiness brief/i.test(promptText)) {
    return {
      slug: 'morning-brief',
      extraTag: 'morning-brief',
      titleEn: 'Morning Readiness Brief',
      titleRu: 'Утренний брифинг',
    }
  }
  if (/illness|болезн|усталост|asymmetry|асимметр/i.test(promptText)) {
    return {
      slug: 'health-check',
      extraTag: 'health-check',
      titleEn: 'Health & Fatigue Check',
      titleRu: 'Проверка самочувствия',
    }
  }
  return {
    slug: mode === 'chat' ? 'health-ai-chat' : 'health-ai-note',
    extraTag: null,
    titleEn: mode === 'chat' ? 'Corbase AI Chat' : 'Corbase AI Note',
    titleRu: mode === 'chat' ? 'Чат с ИИ-аналитиком' : 'Заметка ИИ-аналитика',
  }
}

function fmtRound(val: number | null | undefined, digits = 1): string | null {
  if (val === null || val === undefined || !Number.isFinite(val)) return null
  return digits === 0 ? String(Math.round(val)) : val.toFixed(digits)
}

function buildSnapshotCallout(
  summary: SummaryResponse | null | undefined,
  isRu: boolean,
  units?: UnitPreferences,
): string | null {
  if (!summary || !summary.has_data) return null

  const parts: string[] = []
  const gate = summary.readiness?.status
  const rec = fmtRound(summary.readiness?.recovery_score, 0)
  const hrv = fmtRound(summary.kpis?.hrv?.value, 1)
  const rhr = fmtRound(summary.kpis?.rhr?.value, 0)
  const sleepMin = summary.kpis?.sleep?.total_min
  const tsb = fmtRound(summary.kpis?.load?.tsb, 1)
  const acwr = fmtRound(summary.kpis?.load?.acwr, 2)
  const trimpWeek = fmtRound(summary.forecast?.completed_trimp ?? summary.forecast?.trimp_summary?.week_total, 0)

  if (gate) parts.push(`**Readiness:** ${gate}`)
  if (rec !== null) parts.push(`**Recovery:** ${rec}%`)
  if (hrv !== null) parts.push(`**HRV:** ${hrv} ms`)
  if (rhr !== null) parts.push(`**RHR:** ${rhr} bpm`)
  if (sleepMin !== null && sleepMin !== undefined && Number.isFinite(sleepMin)) {
    const h = Math.floor(sleepMin / 60)
    const m = Math.round(sleepMin % 60)
    parts.push(`**${isRu ? 'Сон' : 'Sleep'}:** ${h}h ${String(m).padStart(2, '0')}m`)
  }
  const wristDelta = summary.kpis?.vitals?.wrist_temp_delta
  if (units && wristDelta !== null && wristDelta !== undefined && Number.isFinite(wristDelta)) {
    const tSpec = getConversionSpec('vitals-overview', '°C', units.temperature)
    const tv = convertDelta(wristDelta, tSpec) ?? wristDelta
    const uLbl = formatUnit(units.temperature, isRu ? 'ru' : 'en')
    parts.push(`**${isRu ? 'Темп. запястья' : 'Wrist Temp'}:** ${tv >= 0 ? '+' : ''}${tv.toFixed(2)}${uLbl}`)
  }
  const bodyW = summary.widgets?.body_weight?.value
  if (units && bodyW !== null && bodyW !== undefined && Number.isFinite(bodyW)) {
    const wSpec = getConversionSpec('weight', 'kg', units.weight)
    const wv = wSpec ? wSpec.formatValue(bodyW, isRu ? 'ru' : 'en') : `${bodyW.toFixed(1)} kg`
    parts.push(`**${isRu ? 'Вес' : 'Weight'}:** ${wv}`)
  }
  if (units && summary.kpis?.activity?.active_energy !== null && summary.kpis?.activity?.active_energy !== undefined) {
    const eVal = summary.kpis.activity.active_energy
    const eSpec = getConversionSpec('active-energy', 'kcal', units.energy)
    const ev = convertValue(eVal, eSpec) ?? eVal
    parts.push(`**${isRu ? 'Актив. энергия' : 'Active Energy'}:** ${ev.toFixed(0)} ${formatUnit(units.energy, isRu ? 'ru' : 'en')}`)
  }
  if (tsb !== null) parts.push(`**TSB:** ${Number(tsb) > 0 ? `+${tsb}` : tsb}`)
  if (acwr !== null) parts.push(`**ACWR:** ${acwr}`)
  if (trimpWeek !== null) parts.push(`**Week TRIMP:** ${trimpWeek}`)

  if (parts.length === 0) return null
  const label = isRu ? `Снимок телеметрии (на ${summary.as_of ?? ''})` : `Telemetry Snapshot (as of ${summary.as_of ?? ''})`
  return `> [!info] ${label}\n> ${parts.join(' · ')}`
}

function formatMessageMarkdown(content: string, isRu: boolean): string {
  const { displayMarkdown, planDraft } = extractTrainingPlanBlock(content, false)
  if (!planDraft) return content.trim()
  const table = formatTrainingPlanAsMarkdownTable(planDraft, isRu)
  return [displayMarkdown, table].filter(Boolean).join('\n\n')
}

export function buildObsidianNote({
  mode,
  messages,
  targetIndex,
  summary,
  model,
  lang,
  units,
}: BuildObsidianNoteOptions): { filename: string; content: string } {
  const exportDate = getLocalIsoDate()
  const asOfDate = summary?.as_of || exportDate
  const isoWeek = getIsoWeek(asOfDate)

  const idx = targetIndex ?? messages.length - 1
  const targetMsg = mode === 'message' ? messages[idx] : undefined
  const firstUserMsg = messages.find((m) => m.role === 'user' && m.content.trim())?.content.trim() ?? ''
  const precedingPrompt = mode === 'message' ? findPrecedingUserMessage(messages, idx) : firstUserMsg

  const combinedText =
    mode === 'message'
      ? `${precedingPrompt}\n${targetMsg?.content ?? ''}`
      : messages.map((m) => m.content).join('\n')
  const isRu = /[а-яА-ЯёЁ]/.test(combinedText) ? true : lang === 'ru' && !/[a-zA-Z]{10,}/.test(combinedText)

  const kind = inferNoteKind(precedingPrompt, mode)
  const filename = `${asOfDate}_${kind.slug}.md`

  const fmLines: string[] = [
    '---',
    'type: health-review',
    `date: ${exportDate}`,
    `as_of: ${asOfDate}`,
  ]
  if (isoWeek) fmLines.push(`week: ${isoWeek}`)

  if (summary?.has_data) {
    if (summary.readiness?.status) fmLines.push(`readiness: ${summary.readiness.status}`)
    const rec = fmtRound(summary.readiness?.recovery_score, 0)
    if (rec !== null) fmLines.push(`recovery_score: ${rec}`)
    const hrv = fmtRound(summary.kpis?.hrv?.value, 1)
    if (hrv !== null) fmLines.push(`hrv_ms: ${hrv}`)
    const rhr = fmtRound(summary.kpis?.rhr?.value, 0)
    if (rhr !== null) fmLines.push(`rhr_bpm: ${rhr}`)
    const sleepMin = summary.kpis?.sleep?.total_min
    if (sleepMin !== null && sleepMin !== undefined && Number.isFinite(sleepMin)) {
      fmLines.push(`sleep_hours: ${(sleepMin / 60).toFixed(2)}`)
    }
    const ctl = fmtRound(summary.kpis?.load?.ctl, 1)
    const atl = fmtRound(summary.kpis?.load?.atl, 1)
    const tsb = fmtRound(summary.kpis?.load?.tsb, 1)
    const acwr = fmtRound(summary.kpis?.load?.acwr, 2)
    if (ctl !== null) fmLines.push(`ctl: ${ctl}`)
    if (atl !== null) fmLines.push(`atl: ${atl}`)
    if (tsb !== null) fmLines.push(`tsb: ${tsb}`)
    if (acwr !== null) fmLines.push(`acwr: ${acwr}`)
    const trimpWeek = fmtRound(summary.forecast?.completed_trimp ?? summary.forecast?.trimp_summary?.week_total, 0)
    if (trimpWeek !== null) fmLines.push(`trimp_week: ${trimpWeek}`)
    const marathonStr = summary.marathon?.run_vdot_pred_str || summary.marathon?.vo2max_pred_str
    if (marathonStr) fmLines.push(`marathon_forecast: "${marathonStr}"`)
  }
  if (model) fmLines.push(`ai_model: ${model}`)

  const tags = ['corbase', 'ai-review']
  if (kind.extraTag) tags.push(kind.extraTag)
  fmLines.push('tags:')
  for (const tag of tags) {
    fmLines.push(`  - ${tag}`)
  }
  fmLines.push('---')

  const headingTitle = isRu ? kind.titleRu : kind.titleEn
  const bodyBlocks: string[] = [`# ${headingTitle} - ${asOfDate}`]

  const snapshotCallout = buildSnapshotCallout(summary, isRu, units)
  if (snapshotCallout) bodyBlocks.push(snapshotCallout)

  if (mode === 'message') {
    if (precedingPrompt) {
      const qLabel = isRu ? 'Запрос' : 'Prompt'
      const qLines = precedingPrompt
        .split('\n')
        .map((ln) => `> ${ln}`)
        .join('\n')
      bodyBlocks.push(`> [!question] ${qLabel}\n${qLines}`)
    }
    if (targetMsg?.content.trim()) {
      bodyBlocks.push(formatMessageMarkdown(targetMsg.content, isRu))
    }
  } else {
    const validMsgs = messages.filter((m) => m.content.trim())
    const promptHeading = isRu ? 'Запрос' : 'Prompt'
    const answerHeading = isRu ? 'Ответ ИИ' : 'AI Analysis'
    let turnNum = 0
    for (const msg of validMsgs) {
      if (msg.role === 'user') {
        turnNum += 1
        const suffix = validMsgs.filter((m) => m.role === 'user').length > 1 ? ` ${turnNum}` : ''
        bodyBlocks.push(`## ${promptHeading}${suffix}\n\n${msg.content.trim()}`)
      } else {
        const suffix = validMsgs.filter((m) => m.role === 'assistant').length > 1 && turnNum > 0 ? ` ${turnNum}` : ''
        bodyBlocks.push(`## ${answerHeading}${suffix}\n\n${formatMessageMarkdown(msg.content, isRu)}`)
      }
    }
  }

  return {
    filename,
    content: `${fmLines.join('\n')}\n\n${bodyBlocks.join('\n\n')}\n`,
  }
}

export function downloadMarkdownFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
