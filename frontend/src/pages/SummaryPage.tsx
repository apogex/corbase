import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Activity,
  Award,
  BookOpen,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Flame,
  Footprints,
  GripVertical,
  Heart,
  HeartPulse,
  Loader2,
  Moon,
  Plus,
  RotateCcw,
  Scale,
  Thermometer,
  TrendingUp,
  Wind,
  X,
} from 'lucide-react'
import type { IngestStatusResponse, SummaryResponse, WorkoutRow } from '../api/client'
import { RecoveryGauge, Sparkline } from '../components/MetricChart'
import { Modal } from '../components/ui'
import { useI18n } from '../i18n/context'
import { useTheme } from '../theme/context'
import {
  formatDate,
  formatDurationHM,
  formatDurationHMS,
  formatUnit,
  formatWeekRange,
  normalizeHMS,
} from '../utils/format'
import { formatNightsCount } from '../utils/sleepRhythm'
import {
  ALL_SUMMARY_WIDGET_IDS,
  MAX_HERO_WIDGETS,
  WIDGET_DEFAULT_GROUP,
  addWidget,
  hideWidget,
  listVisibleWidgetIds,
  moveWidgetInGroup,
  moveWidgetToGroupEnd,
  reorderWidgets,
  type SummaryLayoutConfig,
  type SummaryWidgetGroup,
  type SummaryWidgetId,
} from '../utils/summaryLayout'

interface SummaryPageProps {
  data: SummaryResponse | null
  loading: boolean
  ingestStatus?: IngestStatusResponse | null
  editing: boolean
  onSetEditing: (next: boolean) => void
  layout: SummaryLayoutConfig
  isCustomized: boolean
  onSaveLayout: (next: SummaryLayoutConfig | null) => void
  onSelectMetric: (shortKey: string) => void
  onOpenSleepRhythm: () => void
  onOpenJournal: () => void
  onOpenPlan: () => void
  onOpenUpload: () => void
}

function parseStatusDot(raw: string): { dotClass: string; text: string } {
  const s = raw.trim()
  const match = /^(✅|🟡|🔴|⚠️?|🔵|⬇️?|⬜)\s*(.*)$/u.exec(s)
  if (!match) {
    return { dotClass: 'bg-zinc-500', text: s }
  }
  const [, icon, rest] = match
  let dotClass = 'bg-zinc-500'
  if (icon === '✅') dotClass = 'bg-emerald-400'
  else if (icon === '🟡') dotClass = 'bg-amber-400'
  else if (icon === '🔴' || icon === '⚠️' || icon === '⚠') dotClass = 'bg-rose-500'
  else if (icon === '🔵' || icon === '⬇️' || icon === '⬇') dotClass = 'bg-sky-400'
  return { dotClass, text: rest }
}

function ZoneBar({ w }: { w: WorkoutRow }) {
  const z1 = w.z1_min ?? 0
  const z2 = w.z2_min ?? 0
  const z3 = w.z3_min ?? 0
  const z4 = w.z4_min ?? 0
  const z5 = w.z5_min ?? 0
  const tot = z1 + z2 + z3 + z4 + z5
  if (tot <= 0) return <span className="text-zinc-600">-</span>
  const segs = [
    { v: z1, c: 'bg-zinc-400', lbl: 'Z1' },
    { v: z2, c: 'bg-sky-400', lbl: 'Z2' },
    { v: z3, c: 'bg-emerald-400', lbl: 'Z3' },
    { v: z4, c: 'bg-amber-400', lbl: 'Z4' },
    { v: z5, c: 'bg-rose-500', lbl: 'Z5' },
  ]
  return (
    <div
      className="flex h-2 w-24 overflow-hidden rounded-full bg-zinc-800"
      title={`Z1:${z1}m Z2:${z2}m Z3:${z3}m Z4:${z4}m Z5:${z5}m`}
    >
      {segs.map((s) =>
        s.v > 0 ? (
          <div key={s.lbl} className={s.c} style={{ width: `${(s.v / tot) * 100}%` }} />
        ) : null,
      )}
    </div>
  )
}

function formatDebtHM(debtMin: number, lang: 'en' | 'ru'): string {
  const sign = debtMin > 0 ? '-' : debtMin < 0 ? '+' : ''
  const abs = Math.round(Math.abs(debtMin))
  if (abs === 0) return lang === 'ru' ? '0м' : '0m'
  return `${sign}${formatDurationHM(abs, lang)}`
}

export function SummaryPage({
  data,
  loading,
  ingestStatus,
  editing,
  onSetEditing,
  layout,
  isCustomized,
  onSaveLayout,
  onSelectMetric,
  onOpenSleepRhythm,
  onOpenJournal,
  onOpenPlan,
  onOpenUpload,
}: SummaryPageProps) {
  const { lang, t } = useI18n()
  const { theme } = useTheme()
  const isLight = theme === 'light'
  const [addModalOpen, setAddModalOpen] = useState(false)
  const [draftLayout, setDraftLayout] = useState<SummaryLayoutConfig>(layout)
  const latestDraftRef = useRef<SummaryLayoutConfig>(layout)
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const endSlotRefs = useRef<Partial<Record<SummaryWidgetGroup, HTMLDivElement | null>>>({})
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map())
  const lastHoverSwapRef = useRef<{ key: string; at: number } | null>(null)
  const [hoverEndGroup, setHoverEndGroup] = useState<SummaryWidgetGroup | null>(null)
  const [pointerDrag, setPointerDrag] = useState<{
    id: SummaryWidgetId
    group: SummaryWidgetGroup
    startX: number
    startY: number
    offsetX: number
    offsetY: number
    width: number
    height: number
    x: number
    y: number
    active: boolean
  } | null>(null)
  const pointerDragRef = useRef(pointerDrag)
  pointerDragRef.current = pointerDrag
  const onSaveLayoutRef = useRef(onSaveLayout)
  onSaveLayoutRef.current = onSaveLayout
  const layoutPropRef = useRef(layout)
  layoutPropRef.current = layout

  const captureCardRects = useCallback(() => {
    const map = new Map<string, DOMRect>()
    for (const [wid, el] of Object.entries(cardRefs.current)) {
      if (el) map.set(wid, el.getBoundingClientRect())
    }
    prevRectsRef.current = map
  }, [])

  useEffect(() => {
    if (!pointerDragRef.current) {
      setDraftLayout(layout)
      latestDraftRef.current = layout
    }
  }, [layout])

  useLayoutEffect(() => {
    const prevMap = prevRectsRef.current
    if (prevMap.size === 0) return
    prevRectsRef.current = new Map()
    const draggedId = pointerDragRef.current?.active ? pointerDragRef.current.id : null
    for (const [wid, prev] of prevMap.entries()) {
      if (wid === draggedId) continue
      const el = cardRefs.current[wid]
      if (!el) continue
      const curr = el.getBoundingClientRect()
      const dx = prev.left - curr.left
      const dy = prev.top - curr.top
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        el.style.transition = 'none'
        el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`
        void el.getBoundingClientRect()
        requestAnimationFrame(() => {
          el.style.transition = 'transform 220ms cubic-bezier(0.2, 0.85, 0.25, 1)'
          el.style.transform = ''
          window.setTimeout(() => {
            if (el.style.transform === '') {
              el.style.transition = ''
            }
          }, 240)
        })
      }
    }
  }, [draftLayout])

  const isDraggingAny = pointerDrag !== null

  useEffect(() => {
    if (!isDraggingAny) return

    const handleMove = (e: PointerEvent) => {
      const cur = pointerDragRef.current
      if (!cur) return

      const dist = Math.hypot(e.clientX - cur.startX, e.clientY - cur.startY)
      const nowActive = cur.active || dist > 4
      if (nowActive && !cur.active) {
        document.body.style.userSelect = 'none'
        document.body.style.cursor = 'grabbing'
      }

      const nextX = e.clientX - cur.offsetX
      const nextY = e.clientY - cur.offsetY
      let nextGroup = cur.group

      if (nowActive) {
        const now = Date.now()
        let hit: { id: SummaryWidgetId; group: SummaryWidgetGroup } | null = null
        for (const [wid, el] of Object.entries(cardRefs.current)) {
          if (!el || wid === cur.id) continue
          const rect = el.getBoundingClientRect()
          if (
            e.clientX >= rect.left &&
            e.clientX <= rect.right &&
            e.clientY >= rect.top &&
            e.clientY <= rect.bottom
          ) {
            const targetGroup = el.dataset.widgetGroup as SummaryWidgetGroup | undefined
            if (targetGroup) {
              hit = { id: wid as SummaryWidgetId, group: targetGroup }
            }
            break
          }
        }

        const findGroupOf = (cfg: SummaryLayoutConfig, wid: SummaryWidgetId): SummaryWidgetGroup => {
          if (cfg.hero.includes(wid)) return 'hero'
          if (cfg.kpi.includes(wid)) return 'kpi'
          return 'extra'
        }

        if (hit) {
          setHoverEndGroup(null)
          const swapKey = `card:${hit.id}`
          const prevSwap = lastHoverSwapRef.current
          const cooledDown = !prevSwap || prevSwap.key !== swapKey || now - prevSwap.at > 90
          if (cooledDown) {
            const updated = reorderWidgets(
              latestDraftRef.current,
              cur.group,
              cur.id,
              hit.group,
              hit.id,
            )
            if (updated !== latestDraftRef.current) {
              captureCardRects()
              latestDraftRef.current = updated
              setDraftLayout(updated)
              nextGroup = findGroupOf(updated, cur.id)
              lastHoverSwapRef.current = { key: swapKey, at: now }
            }
          }
        } else {
          let endHit: SummaryWidgetGroup | null = null
          for (const grp of ['hero', 'kpi', 'extra'] as SummaryWidgetGroup[]) {
            const el = endSlotRefs.current[grp]
            if (!el) continue
            const rect = el.getBoundingClientRect()
            if (
              e.clientX >= rect.left &&
              e.clientX <= rect.right &&
              e.clientY >= rect.top &&
              e.clientY <= rect.bottom
            ) {
              endHit = grp
              break
            }
          }
          setHoverEndGroup(endHit)
          if (endHit) {
            const swapKey = `end:${endHit}`
            const prevSwap = lastHoverSwapRef.current
            const cooledDown = !prevSwap || prevSwap.key !== swapKey || now - prevSwap.at > 90
            if (cooledDown) {
              const updated = moveWidgetToGroupEnd(
                latestDraftRef.current,
                cur.group,
                cur.id,
                endHit,
              )
              if (updated !== latestDraftRef.current) {
                captureCardRects()
                latestDraftRef.current = updated
                setDraftLayout(updated)
                nextGroup = findGroupOf(updated, cur.id)
                lastHoverSwapRef.current = { key: swapKey, at: now }
              }
            }
          }
        }
      }

      setPointerDrag((prev) =>
        prev
          ? {
              ...prev,
              group: nextGroup,
              x: nextX,
              y: nextY,
              active: nowActive,
            }
          : null,
      )
    }

    const handleUp = () => {
      const cur = pointerDragRef.current
      document.body.style.userSelect = ''
      document.body.style.cursor = ''
      lastHoverSwapRef.current = null
      setHoverEndGroup(null)
      setPointerDrag(null)
      if (cur?.active && latestDraftRef.current !== layoutPropRef.current) {
        onSaveLayoutRef.current(latestDraftRef.current)
      }
    }

    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
    window.addEventListener('pointercancel', handleUp)
    return () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
      window.removeEventListener('pointercancel', handleUp)
      document.body.style.userSelect = ''
      document.body.style.cursor = ''
    }
  }, [isDraggingAny, captureCardRects])

  const handleCardPointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    group: SummaryWidgetGroup,
    id: SummaryWidgetId,
  ) => {
    if (!editing || e.button !== 0) return
    if ((e.target as HTMLElement | null)?.closest('button')) return
    const rect = e.currentTarget.getBoundingClientRect()
    lastHoverSwapRef.current = null
    setPointerDrag({
      id,
      group,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      x: rect.left,
      y: rect.top,
      active: false,
    })
  }

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-zinc-400">
        {t('loadingTelemetry')}
      </div>
    )
  }

  if (!data || !data.has_data || !data.readiness || !data.kpis) {
    const isXmlImporting = Boolean(ingestStatus?.xml_reimport?.running)
    const isRecomputing = Boolean(
      ingestStatus?.analytics_recompute?.running || ingestStatus?.analytics_recompute?.pending,
    )
    const isWatching = Boolean(ingestStatus?.watcher_ingesting)
    if (isXmlImporting || isRecomputing || isWatching) {
      const title = isXmlImporting
        ? t('summaryImportingXmlTitle')
        : isRecomputing
          ? t('summaryComputingTitle')
          : t('summaryWatchingTitle')
      const desc = isRecomputing ? t('summaryComputingDesc') : t('summaryImportingXmlDesc')
      const filename = ingestStatus?.xml_reimport?.filename
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
          <Loader2 className="h-10 w-10 animate-spin text-orange-400" />
          <h2 className="text-lg font-semibold text-white">{title}</h2>
          {isXmlImporting && filename && (
            <span className="rounded-pill border border-orange-500/35 bg-orange-500/10 px-2.5 py-0.5 font-mono text-[11px] text-orange-300">
              {filename}
            </span>
          )}
          <p className="max-w-md text-xs leading-relaxed text-zinc-400">{desc}</p>
          <button
            type="button"
            onClick={onOpenUpload}
            className="rounded-control border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800"
          >
            {t('summaryOpenImportStatus')}
          </button>
        </div>
      )
    }

    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <Activity className="h-10 w-10 text-orange-400" />
        <h2 className="text-lg font-semibold text-white">{t('noHealthDataTitle')}</h2>
        <p className="max-w-md text-xs text-zinc-400">{t('noHealthDataDesc')}</p>
        <button
          type="button"
          onClick={onOpenUpload}
          className="rounded-control bg-orange-500 px-4 py-2 text-xs font-semibold text-black hover:bg-orange-400"
        >
          {t('importHealthSaveCsv')}
        </button>
      </div>
    )
  }

  const { readiness, kpis, forecast, marathon, recent_workouts, widgets } = data

  const gateStyles =
    readiness.status === 'GO'
      ? {
          wrap: 'border-emerald-500/55 bg-surface-card',
          badge: 'border border-emerald-500/55 bg-surface-canvas text-emerald-300',
        }
      : readiness.status === 'CAUTION'
        ? {
            wrap: 'border-amber-500/65 bg-surface-card',
            badge: 'border border-amber-500/60 bg-surface-canvas text-amber-300',
          }
        : {
            wrap: 'border-rose-500/65 bg-surface-card',
            badge: 'border border-rose-500/60 bg-surface-canvas text-rose-300',
          }

  const weights = readiness.weights ?? { hrv: 0.45, rhr: 0.30, sleep: 0.25, stress: 0.0 }
  const comps = [
    { label: t('compHrv'), weight: weights.hrv ?? 0, val: readiness.components.hrv_comp, color: 'bg-sky-400' },
    { label: t('compRhr'), weight: weights.rhr ?? 0, val: readiness.components.rhr_comp, color: 'bg-rose-400' },
    { label: t('compSleep'), weight: weights.sleep ?? 0, val: readiness.components.sleep_comp, color: 'bg-indigo-400' },
    { label: t('compTsb'), weight: weights.stress ?? 0, val: readiness.components.tsb_comp, color: 'bg-emerald-400' },
  ]
    .filter((c) => c.weight > 0)
    .map((c) => ({
      ...c,
      label: `${c.label} (${Math.round(c.weight * 100)}%)`,
    }))

  const trimp7d = forecast?.trimp_7d ?? []
  const maxTrimpBar = Math.max(1, ...trimp7d.map((d) => d.trimp))
  const mUnit = lang === 'ru' ? 'м' : 'm'
  const weekdayLabels = lang === 'ru' ? ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'] : ['M', 'T', 'W', 'T', 'F', 'S', 'S']
  const completedTrimp = forecast?.completed_trimp ?? forecast?.trimp_summary?.week_total
  const weekRangeShort = formatWeekRange(forecast?.week_start, forecast?.week_end, lang)

  const widgetMeta: Record<SummaryWidgetId, { title: string; desc: string }> = {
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
  }

  const renderWidgetBody = (id: SummaryWidgetId): { onClick: () => void; hoverCls: string; body: ReactNode } => {
    switch (id) {
      case 'recovery':
        return {
          onClick: () => onSelectMetric('recovery-score'),
          hoverCls: 'hover:border-zinc-700',
          body: (
            <>
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                <span className="text-xs font-semibold text-zinc-200">{t('recoveryScore')}</span>
                <span className="text-[11px] text-zinc-400">
                  {readiness.recovery_inputs ?? comps.length}/{comps.length} {t('inputsBaseline')}
                </span>
              </div>
              <div className="grid grid-cols-1 items-center gap-2 @[280px]/card:grid-cols-2">
                <RecoveryGauge score={readiness.recovery_score} />
                <div className="min-w-0 space-y-2.5">
                  {comps.map((c) => (
                    <div key={c.label}>
                      <div className="mb-0.5 flex items-center justify-between gap-2 text-[10.5px] text-zinc-400">
                        <span className="truncate">{c.label}</span>
                        <span className="shrink-0 tabular-nums text-zinc-200">
                          {c.val !== null && c.val !== undefined ? `${c.val.toFixed(0)}%` : '-'}
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-zinc-800">
                        <div
                          className={`h-full rounded-full ${c.color}`}
                          style={{ width: `${Math.min(100, Math.max(0, c.val ?? 0))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          ),
        }
      case 'budget':
        return {
          onClick: () => onSelectMetric('training-load-trimp'),
          hoverCls: 'hover:border-zinc-700',
          body: (
            <>
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <Flame className="h-4 w-4 shrink-0 text-orange-400" />
                  <span>{t('nextWeekBudget')}</span>
                </span>
                <span className="text-[11px] text-zinc-400">
                  {weekRangeShort ? `${weekRangeShort} · ` : ''}
                  {t('doneLabel')}:{' '}
                  <span className="font-medium text-zinc-200">
                    {completedTrimp !== undefined ? completedTrimp.toFixed(0) : '-'}
                  </span>{' '}
                  TRIMP
                </span>
              </div>
              <div className="my-2">
                <div className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                  {forecast?.safe_budget_min?.toFixed(0) ?? '-'} -{' '}
                  {forecast?.safe_budget_max?.toFixed(0) ?? '-'}{' '}
                  <span className="text-xs font-normal text-zinc-400">TRIMP</span>
                </div>
                <div className="mt-1 text-[11px] text-zinc-400">
                  {t('recommended')}:{' '}
                  <span className="font-semibold text-emerald-400">
                    {forecast?.recommended_budget?.toFixed(0) ?? '-'}
                  </span>{' '}
                  · {t('remainingLabel')}:{' '}
                  <span className="font-semibold text-sky-300">
                    {forecast?.remaining_recommended?.toFixed(0) ?? '-'}
                  </span>{' '}
                  · {t('repeatAcwr')}:{' '}
                  <span className="text-zinc-200">
                    {forecast?.scenario_repeat_acwr?.toFixed(2) ?? '-'}
                  </span>{' '}
                  · {t('optimalTsb')}:{' '}
                  <span className="text-zinc-200">
                    {forecast?.scenario_optimal_tsb !== undefined
                      ? `${forecast.scenario_optimal_tsb >= 0 ? '+' : ''}${forecast.scenario_optimal_tsb.toFixed(1)}`
                      : '-'}
                  </span>
                </div>
              </div>
              <div className="flex h-16 items-end gap-1.5 pt-2">
                {trimp7d.map((d, idx) => {
                  const label = weekdayLabels[d.weekday ?? idx] ?? d.day.slice(8)
                  return (
                    <div key={d.day} className="flex flex-1 flex-col items-center gap-1">
                      <div
                        className={`flex h-10 w-full items-end rounded ${
                          d.is_future
                            ? 'border border-dashed border-zinc-700/70 bg-transparent'
                            : 'bg-zinc-800/70'
                        }`}
                        title={`${d.day}: ${d.trimp} TRIMP`}
                      >
                        {!d.is_future && (
                          <div
                            className={`w-full rounded ${
                              d.trimp > 0 ? 'bg-orange-500/85' : 'bg-zinc-600/60'
                            }`}
                            style={{
                              height: d.trimp > 0 ? `${Math.max(10, (d.trimp / maxTrimpBar) * 100)}%` : '3px',
                            }}
                          />
                        )}
                      </div>
                      <span
                        className={`text-[9.5px] ${
                          d.is_today
                            ? 'font-semibold text-orange-300'
                            : d.is_future
                              ? 'text-zinc-600'
                              : 'text-zinc-500'
                        }`}
                      >
                        {label}
                      </span>
                    </div>
                  )
                })}
              </div>
            </>
          ),
        }
      case 'marathon':
        return {
          onClick: () => onSelectMetric('marathon-prediction'),
          hoverCls: 'hover:border-zinc-700',
          body: (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <Award className="h-4 w-4 shrink-0 text-amber-400" />
                  <span>{t('marathonForecast')}</span>
                </span>
                {marathon?.goal && (
                  <span className="whitespace-nowrap rounded border border-orange-500/50 bg-surface-canvas px-2 py-0.5 text-[10.5px] font-medium text-orange-400">
                    {t('goalPrefix')} {normalizeHMS(marathon.goal)}
                  </span>
                )}
              </div>
              <div className="my-2 grid grid-cols-1 gap-2.5 @[280px]/card:grid-cols-2">
                <div className="min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-surface-canvas p-3">
                  <div className="text-[10.5px] text-zinc-400">{t('runBasedVdot')}</div>
                  <div
                    title={marathon?.run_vdot_pred_str ?? undefined}
                    className="mt-1 text-[clamp(1.05rem,5.5cqi,1.25rem)] font-bold leading-tight tabular-nums text-emerald-400"
                  >
                    {marathon?.run_vdot_pred_str
                      ? normalizeHMS(marathon.run_vdot_pred_str)
                      : formatDurationHMS(marathon?.run_vdot_pred_min)}
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-zinc-500">
                    VDOT {marathon?.run_vdot?.toFixed(1) ?? '-'} ({marathon?.run_vdot_runs ?? 0} {t('runsCount')})
                  </div>
                </div>
                <div className="min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-surface-canvas p-3">
                  <div className="text-[10.5px] text-zinc-400">{t('appleVo2Max')}</div>
                  <div
                    title={marathon?.vo2max_pred_str ?? undefined}
                    className="mt-1 text-[clamp(1.05rem,5.5cqi,1.25rem)] font-bold leading-tight tabular-nums text-sky-400"
                  >
                    {marathon?.vo2max_pred_str
                      ? normalizeHMS(marathon.vo2max_pred_str)
                      : formatDurationHMS(marathon?.vo2max_pred_min)}
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-zinc-500">
                    VO2 {marathon?.vo2max?.toFixed(1) ?? '-'} ({formatDate(marathon?.vo2max_day, lang)})
                  </div>
                </div>
              </div>
              <div className="text-[11px] text-zinc-400">
                {marathon?.reference_race?.time && marathon?.reference_race?.date
                  ? `${t('calibratedNotePrefix')} (${normalizeHMS(marathon.reference_race.time)}, ${formatDate(marathon.reference_race.date, lang, { alwaysShowYear: true })}).`
                  : t('calibratedNoteDefault')}
              </div>
            </>
          ),
        }
      case 'hrv':
        return {
          onClick: () => onSelectMetric('hrv'),
          hoverCls: 'hover:border-sky-500/40',
          body: (
            <>
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                  <Heart className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                  <span>{t('overnightHrv')}</span>
                </span>
                <span className="text-right text-[11px] text-zinc-400">
                  {t('base60d')}: {kpis.hrv.baseline?.toFixed(1) ?? '-'} {formatUnit('ms', lang)}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                  {kpis.hrv.value?.toFixed(1) ?? '-'}{' '}
                  <span className="text-xs font-normal text-zinc-400">{formatUnit('ms', lang)}</span>
                </span>
                {kpis.hrv.z_score !== null && kpis.hrv.z_score !== undefined && (
                  <span className="text-[11px] text-sky-300">
                    7d z {kpis.hrv.z_score >= 0 ? '+' : ''}
                    {kpis.hrv.z_score.toFixed(2)} · CV {kpis.hrv.cv_7d?.toFixed(1) ?? '-'}%
                  </span>
                )}
              </div>
              <div className="mt-2">
                <Sparkline data={kpis.hrv.sparkline} color={isLight ? '#0284c7' : '#38bdf8'} />
              </div>
            </>
          ),
        }
      case 'rhr':
        return {
          onClick: () => onSelectMetric('resting-heart-rate'),
          hoverCls: 'hover:border-rose-500/40',
          body: (
            <>
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                  <Heart className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                  <span>{t('restingHeartRate')}</span>
                </span>
                <span className="text-right text-[11px] text-zinc-400">
                  {t('base30d')}: {kpis.rhr.baseline?.toFixed(1) ?? '-'} {formatUnit('bpm', lang)}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                  {kpis.rhr.value?.toFixed(0) ?? '-'}{' '}
                  <span className="text-xs font-normal text-zinc-400">{formatUnit('bpm', lang)}</span>
                </span>
              </div>
              <div className="mt-2">
                <Sparkline data={kpis.rhr.sparkline} color={isLight ? '#e11d48' : '#fb7185'} />
              </div>
            </>
          ),
        }
      case 'sleep':
        return {
          onClick: () => onSelectMetric('sleep'),
          hoverCls: 'hover:border-indigo-500/40',
          body: (
            <>
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                  <Moon className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                  <span>{t('sleepArchitecture')}</span>
                </span>
                <span className="text-right text-[11px] text-indigo-300">
                  {t('scoreLabel')} {kpis.sleep.score?.toFixed(0) ?? '-'}% · {t('effLabel')}{' '}
                  {kpis.sleep.efficiency?.toFixed(0) ?? '-'}%
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                  {formatDurationHM(kpis.sleep.total_min, lang)}
                </span>
                <span className="text-[11px] text-zinc-400">
                  {t('deepLabel')} {formatDurationHM(kpis.sleep.deep_min, lang)} · {t('remLabel')}{' '}
                  {formatDurationHM(kpis.sleep.rem_min, lang)}
                </span>
              </div>
              <div className="mt-2">
                <Sparkline data={kpis.sleep.sparkline} color={isLight ? '#4f46e5' : '#818cf8'} />
              </div>
            </>
          ),
        }
      case 'acwr':
        return {
          onClick: () => onSelectMetric('workload-ratio-acwr'),
          hoverCls: 'hover:border-violet-500/40',
          body: (
            <>
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                  <TrendingUp className="h-3.5 w-3.5 shrink-0 text-violet-400" />
                  <span>{t('fitnessFatigueAcwr')}</span>
                </span>
                {kpis.load.acwr_risk ? (
                  (() => {
                    const { dotClass, text } = parseStatusDot(kpis.load.acwr_risk)
                    return (
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                        <span>{text}</span>
                      </span>
                    )
                  })()
                ) : (
                  <span className="text-[11px] text-zinc-300">-</span>
                )}
              </div>
              <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                  {kpis.load.acwr?.toFixed(2) ?? '-'}{' '}
                  <span className="text-xs font-normal text-zinc-400">ACWR</span>
                </span>
                <span className="text-[11px] tabular-nums text-zinc-400">
                  CTL {kpis.load.ctl?.toFixed(1) ?? '-'} · ATL {kpis.load.atl?.toFixed(1) ?? '-'} · TSB{' '}
                  {kpis.load.tsb !== null && kpis.load.tsb !== undefined
                    ? `${kpis.load.tsb >= 0 ? '+' : ''}${kpis.load.tsb.toFixed(1)}`
                    : '-'}
                </span>
              </div>
              <div className="mt-2">
                <Sparkline data={kpis.load.sparkline} color={isLight ? '#7c3aed' : '#a78bfa'} />
              </div>
            </>
          ),
        }
      case 'vitals':
        return {
          onClick: () => onSelectMetric('wrist-temperature'),
          hoverCls: 'hover:border-emerald-500/40',
          body: (
            <>
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                  <Thermometer className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>{t('appleVitalsGait')}</span>
                </span>
                <span className="text-[11px] text-zinc-400">{t('illnessBiomech')}</span>
              </div>
              <div className="mt-3 grid flex-1 grid-cols-1 gap-2 text-center @[240px]/card:grid-cols-3">
                <div className="flex min-w-0 flex-col justify-center gap-1 rounded-lg bg-zinc-900/70 p-2">
                  <div className="text-[10px] text-zinc-400">{t('wristTemp')}</div>
                  <div
                    className={`text-[clamp(0.75rem,3.6cqi,0.875rem)] font-bold tabular-nums ${
                      kpis.vitals.temp_spike ? 'text-rose-400' : 'text-white'
                    }`}
                  >
                    {kpis.vitals.wrist_temp_delta !== null && kpis.vitals.wrist_temp_delta !== undefined
                      ? `${kpis.vitals.wrist_temp_delta >= 0 ? '+' : ''}${kpis.vitals.wrist_temp_delta.toFixed(2)}°C`
                      : '-'}
                  </div>
                </div>
                <div className="flex min-w-0 flex-col justify-center gap-1 rounded-lg bg-zinc-900/70 p-2">
                  <div className="text-[10px] text-zinc-400">{t('respRate')}</div>
                  <div
                    className={`text-[clamp(0.75rem,3.6cqi,0.875rem)] font-bold tabular-nums ${
                      kpis.vitals.rr_spike ? 'text-amber-400' : 'text-white'
                    }`}
                  >
                    {kpis.vitals.rr_avg?.toFixed(1) ?? '-'}
                  </div>
                </div>
                <div className="flex min-w-0 flex-col justify-center gap-1 rounded-lg bg-zinc-900/70 p-2">
                  <div className="text-[10px] text-zinc-400">{t('asymmetry7d')}</div>
                  <div className="text-[clamp(0.75rem,3.6cqi,0.875rem)] font-bold tabular-nums text-white">
                    {kpis.vitals.asymmetry_7d !== null && kpis.vitals.asymmetry_7d !== undefined
                      ? `${kpis.vitals.asymmetry_7d.toFixed(2)}%`
                      : '-'}
                  </div>
                </div>
              </div>
            </>
          ),
        }
      case 'steps':
        return {
          onClick: () => onSelectMetric('steps'),
          hoverCls: 'hover:border-amber-500/40',
          body: (
            <>
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                  <Footprints className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span>{t('dailyStepsDedup')}</span>
                </span>
                <span className="text-[11px] text-zinc-400">
                  {t('activeLabel')}: {kpis.activity.active_energy?.toFixed(0) ?? '-'} {formatUnit('kcal', lang)}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                  {kpis.activity.steps !== null && kpis.activity.steps !== undefined
                    ? kpis.activity.steps.toLocaleString()
                    : '-'}
                </span>
              </div>
              <div className="mt-2">
                <Sparkline data={kpis.activity.sparkline} color={isLight ? '#d97706' : '#f59e0b'} />
              </div>
            </>
          ),
        }
      case 'sleep_rhythm': {
        const sr = widgets?.sleep_rhythm
        const debtColor =
          sr && sr.debt_min > 120
            ? 'border-rose-500/50 text-rose-300'
            : sr && sr.debt_min > 60
              ? 'border-amber-500/50 text-amber-300'
              : 'border-emerald-500/50 text-emerald-300'
        return {
          onClick: onOpenSleepRhythm,
          hoverCls: 'hover:border-indigo-500/40',
          body: (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <Moon className="h-4 w-4 shrink-0 text-indigo-400" />
                  <span>{t('wTitleSleepRhythm')}</span>
                </span>
                {sr && (
                  <span className={`whitespace-nowrap rounded border bg-surface-canvas px-2 py-0.5 text-[10.5px] font-medium tabular-nums ${debtColor}`}>
                    {t('wDebtLabel')}: {formatDebtHM(sr.debt_min, lang)}
                  </span>
                )}
              </div>
              {sr ? (
                <>
                  <div className="my-2 grid grid-cols-1 gap-2.5 @[280px]/card:grid-cols-2">
                    <div className="min-w-0 rounded-xl border border-zinc-800 bg-surface-canvas p-3">
                      <div className="text-[10.5px] text-zinc-400">
                        {t('wAvgLabel')} ({lang === 'ru' ? '14 дней' : '14d'})
                      </div>
                      <div className="mt-1 text-[clamp(1.05rem,5.5cqi,1.25rem)] font-bold tabular-nums text-white">
                        {formatDurationHM(sr.avg_duration_min, lang)}
                      </div>
                      <div className="mt-0.5 text-[10.5px] text-zinc-500">
                        {t('goalPrefix')} {formatDurationHM(sr.goal_min, lang)}
                      </div>
                    </div>
                    <div className="min-w-0 rounded-xl border border-zinc-800 bg-surface-canvas p-3">
                      <div className="text-[10.5px] text-zinc-400">{t('wBedtimeSdLabel')}</div>
                      <div className="mt-1 text-[clamp(1.05rem,5.5cqi,1.25rem)] font-bold tabular-nums text-indigo-300">
                        {sr.bedtime_sd_min !== null ? `±${sr.bedtime_sd_min.toFixed(0)}${mUnit}` : '-'}
                      </div>
                      <div className="mt-0.5 text-[10.5px] text-zinc-500">
                        {formatNightsCount(sr.nights, lang)}
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    {t('wDescSleepRhythm')}
                  </div>
                </>
              ) : (
                <div className="py-6 text-xs text-zinc-500">{t('sumNoDataShort')}</div>
              )}
            </>
          ),
        }
      }
      case 'vo2max': {
        const v = widgets?.vo2max
        return {
          onClick: () => onSelectMetric('vo2-max'),
          hoverCls: 'hover:border-sky-500/40',
          body: (
            <div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                  <Wind className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <span>{t('wTitleVo2max')}</span>
                </span>
                {v?.delta_90d !== null && v?.delta_90d !== undefined && (
                  <span className={`text-[11px] tabular-nums ${v.delta_90d >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {v.delta_90d >= 0 ? '+' : ''}
                    {v.delta_90d.toFixed(1)} (90d)
                  </span>
                )}
              </div>
              {v ? (
                <>
                  <div className="mt-2 text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                    {v.value.toFixed(1)}{' '}
                    <span className="text-xs font-normal text-zinc-400">ml/kg/min</span>
                  </div>
                  <div className="mt-2">
                    <Sparkline data={v.sparkline} color={isLight ? '#0284c7' : '#38bdf8'} />
                  </div>
                </>
              ) : (
                <div className="py-4 text-xs text-zinc-500">{t('sumNoDataShort')}</div>
              )}
            </div>
          ),
        }
      }
      case 'blood_pressure': {
        const bp = widgets?.blood_pressure
        return {
          onClick: () => onSelectMetric('blood-pressure'),
          hoverCls: 'hover:border-rose-500/40',
          body: (
            <div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                  <HeartPulse className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                  <span>{t('wTitleBp')}</span>
                </span>
                {bp && (
                  <span className="text-[11px] text-zinc-400">{formatDate(bp.day, lang)}</span>
                )}
              </div>
              {bp ? (
                <>
                  <div className="mt-2 text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                    {bp.sys.toFixed(0)} / {bp.dia.toFixed(0)}{' '}
                    <span className="text-xs font-normal text-zinc-400">{lang === 'ru' ? 'мм' : 'mmHg'}</span>
                  </div>
                  <div className="mt-1 text-[11px] tabular-nums text-zinc-400">
                    {t('wAvgLabel')} 30d: {bp.avg_sys_30d.toFixed(0)} / {bp.avg_dia_30d.toFixed(0)}
                  </div>
                </>
              ) : (
                <div className="py-4 text-xs text-zinc-500">{t('sumNoDataShort')}</div>
              )}
            </div>
          ),
        }
      }
      case 'body_weight': {
        const bw = widgets?.body_weight
        return {
          onClick: () => onSelectMetric('body-mass'),
          hoverCls: 'hover:border-emerald-500/40',
          body: (
            <div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                  <Scale className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>{t('wTitleWeight')}</span>
                </span>
                {bw?.delta_30d !== null && bw?.delta_30d !== undefined && (
                  <span className="text-[11px] tabular-nums text-zinc-400">
                    {bw.delta_30d >= 0 ? '+' : ''}
                    {bw.delta_30d.toFixed(1)} kg (30d)
                  </span>
                )}
              </div>
              {bw ? (
                <>
                  <div className="mt-2 text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                    {bw.value.toFixed(1)}{' '}
                    <span className="text-xs font-normal text-zinc-400">kg</span>
                  </div>
                  <div className="mt-2">
                    <Sparkline data={bw.sparkline} color={isLight ? '#059669' : '#34d399'} />
                  </div>
                </>
              ) : (
                <div className="py-4 text-xs text-zinc-500">{t('sumNoDataShort')}</div>
              )}
            </div>
          ),
        }
      }
      case 'recent_journal': {
        const j = widgets?.recent_journal
        return {
          onClick: onOpenJournal,
          hoverCls: 'hover:border-orange-500/40',
          body: (
            <>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                    <BookOpen className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                    <span>{t('wTitleJournal')}</span>
                  </span>
                  {j && <span className="text-[11px] text-zinc-400">{formatDate(j.day, lang)}</span>}
                </div>
                {j ? (
                  <>
                    {j.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {j.tags.map((lbl) => (
                          <span
                            key={lbl}
                            className="rounded-pill border border-zinc-700 bg-surface-canvas px-2 py-0.5 text-[10.5px] text-zinc-200"
                          >
                            {lbl}
                          </span>
                        ))}
                      </div>
                    )}
                    {j.note_preview && (
                      <div className="max-h-28 overflow-hidden text-[11.5px] leading-relaxed text-zinc-300 [&_a]:text-orange-400 [&_a]:underline [&_code]:rounded [&_code]:bg-zinc-800 [&_code]:px-1 [&_code]:text-[10.5px] [&_em]:italic [&_h1]:mb-1 [&_h1]:text-xs [&_h1]:font-semibold [&_h1]:text-zinc-100 [&_h2]:mb-1 [&_h2]:text-xs [&_h2]:font-semibold [&_h2]:text-zinc-100 [&_h3]:mb-0.5 [&_h3]:text-[11.5px] [&_h3]:font-semibold [&_h3]:text-zinc-200 [&_ol]:list-decimal [&_ol]:pl-4 [&_p]:mb-1 [&_p:last-child]:mb-0 [&_strong]:font-semibold [&_strong]:text-zinc-100 [&_ul]:list-disc [&_ul]:pl-4">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>
                          {j.note_preview}
                        </ReactMarkdown>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="py-4 text-xs text-zinc-500">{t('sumNoDataShort')}</div>
                )}
              </div>
            </>
          ),
        }
      }
      case 'training_plan': {
        const p = widgets?.training_plan
        return {
          onClick: onOpenPlan,
          hoverCls: 'hover:border-orange-500/40',
          body: (
            <div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                  <CalendarRange className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                  <span>{t('wTitlePlan')}</span>
                </span>
                {p && (
                  <span className="text-[11px] tabular-nums text-orange-300">
                    {p.planned_count} {t('wPlannedCount')}
                  </span>
                )}
              </div>
              {p && p.upcoming.length > 0 ? (
                <div className="mt-2.5 space-y-1.5">
                  {p.upcoming.map((s, idx) => (
                    <div
                      key={`${s.day}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-surface-canvas px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0 truncate font-medium text-zinc-200">
                        {formatDate(s.day, lang)} · {s.title || s.sport}
                      </div>
                      {s.duration_min ? (
                        <span className="shrink-0 tabular-nums text-zinc-400">
                          {s.duration_min}{mUnit}
                        </span>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-4 text-xs text-zinc-500">{t('wUpcomingEmpty')}</div>
              )}
            </div>
          ),
        }
      }
    }
  }

  const activeLayout = draftLayout

  const renderEditHeader = (group: SummaryWidgetGroup, id: SummaryWidgetId, idx: number, total: number) => (
    <div className="mb-2.5 flex items-center justify-between gap-2 rounded-control border border-zinc-800 bg-surface-canvas px-2 py-1 text-[10.5px] text-zinc-400">
      <span className="inline-flex items-center gap-1 font-medium">
        <GripVertical className="h-3.5 w-3.5 text-zinc-500" />
        <span>{t('sumDragLabel')}</span>
      </span>
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          disabled={idx === 0}
          title={t('sumMoveLeft')}
          onClick={() => {
            captureCardRects()
            const next = moveWidgetInGroup(activeLayout, group, id, -1)
            latestDraftRef.current = next
            setDraftLayout(next)
            onSaveLayout(next)
          }}
          className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-white disabled:opacity-30"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={idx === total - 1}
          title={t('sumMoveRight')}
          onClick={() => {
            captureCardRects()
            const next = moveWidgetInGroup(activeLayout, group, id, 1)
            latestDraftRef.current = next
            setDraftLayout(next)
            onSaveLayout(next)
          }}
          className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-white disabled:opacity-30"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title={t('sumHideBtn')}
          onClick={() => {
            captureCardRects()
            const next = hideWidget(activeLayout, id)
            latestDraftRef.current = next
            setDraftLayout(next)
            onSaveLayout(next)
          }}
          className="ml-0.5 rounded p-0.5 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )

  const renderGroup = (group: SummaryWidgetGroup) => {
    const ids = activeLayout[group]
    const showEndSlot = Boolean(
      pointerDrag?.active &&
        (group !== 'hero' || activeLayout.hero.length < MAX_HERO_WIDGETS),
    )
    if (ids.length === 0 && !showEndSlot) return null
    const gridCls =
      group === 'hero'
        ? 'grid grid-cols-1 gap-4 @[680px]/page:grid-cols-2 @[1020px]/page:grid-cols-3'
        : 'grid grid-cols-1 gap-3.5 @[560px]/page:grid-cols-2 @[920px]/page:grid-cols-3'

    return (
      <div className={gridCls}>
        {ids.map((id, idx) => {
          const isPlaceholder = Boolean(pointerDrag?.active && pointerDrag.id === id)
          if (isPlaceholder && pointerDrag) {
            return (
              <div
                key={id}
                ref={(el) => {
                  cardRefs.current[id] = el
                }}
                data-widget-id={id}
                data-widget-group={group}
                style={{ minHeight: pointerDrag.height }}
                className="rounded-card border-2 border-dashed border-orange-500/70 bg-orange-500/5 opacity-60 transition"
              />
            )
          }

          const { onClick, hoverCls, body } = renderWidgetBody(id)
          return (
            <div
              key={id}
              ref={(el) => {
                cardRefs.current[id] = el
              }}
              data-widget-id={id}
              data-widget-group={group}
              onPointerDown={(e) => handleCardPointerDown(e, group, id)}
              className={`@container/card flex min-w-0 flex-col justify-between overflow-hidden rounded-card border bg-surface-card p-4 text-left ${
                group !== 'hero' ? 'min-h-[140px]' : ''
              } ${
                editing
                  ? 'select-none touch-none border-dashed border-orange-500/45 cursor-grab hover:border-orange-500/70'
                  : `border-zinc-800/90 transition ${hoverCls}`
              }`}
            >
              {editing && renderEditHeader(group, id, idx, ids.length)}

              {editing ? (
                <div className="flex flex-1 flex-col justify-between">{body}</div>
              ) : (
                <button
                  type="button"
                  onClick={onClick}
                  className="flex flex-1 flex-col justify-between text-left focus:outline-none"
                >
                  {body}
                </button>
              )}
            </div>
          )
        })}

        {showEndSlot && (
          <div
            ref={(el) => {
              endSlotRefs.current[group] = el
            }}
            className={`flex min-h-[140px] flex-col items-center justify-center gap-1.5 rounded-card border-2 border-dashed px-4 py-6 text-center text-[11px] font-medium transition ${
              hoverEndGroup === group
                ? 'border-orange-500 bg-orange-500/10 text-orange-300'
                : 'border-zinc-700/90 bg-zinc-900/35 text-zinc-400'
            }`}
          >
            <Plus className="h-4 w-4" />
            <span>{t('sumDropEndHint')}</span>
          </div>
        )}
      </div>
    )
  }

  const visibleIds = listVisibleWidgetIds(activeLayout)
  const floatingPreview =
    pointerDrag?.active ? renderWidgetBody(pointerDrag.id) : null

  return (
    <div className="@container/page space-y-5 p-6">
      {/* Edit Mode Toolbar */}
      {editing && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-orange-500/40 bg-orange-500/10 px-4 py-3">
          <p className="text-xs text-zinc-200">{t('sumEditHint')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAddModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-control border border-zinc-700 bg-surface-card px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t('sumAddWidgetBtn')}</span>
            </button>
            <button
              type="button"
              disabled={!isCustomized}
              onClick={() => onSaveLayout(null)}
              className="inline-flex items-center gap-1.5 rounded-control border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-45"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t('sumResetDefaultBtn')}</span>
            </button>
            <button
              type="button"
              onClick={() => onSetEditing(false)}
              className="rounded-control bg-orange-500 px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-orange-400"
            >
              {t('sumDoneBtn')}
            </button>
          </div>
        </div>
      )}

      {/* Readiness Gate Banner */}
      <div className={`rounded-card border p-4 ${gateStyles.wrap}`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium uppercase tracking-wider text-zinc-300">
            {t('readinessGate')}
          </span>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${gateStyles.badge}`}>
            {readiness.status === 'GO'
              ? t('readinessGo')
              : readiness.status === 'CAUTION'
                ? t('readinessCaution')
                : readiness.status === 'NO-GO'
                  ? t('readinessNoGo')
                  : readiness.status}
          </span>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-zinc-200">
          {readiness.reasons.map((r, idx) => {
            const { dotClass, text } = parseStatusDot(r)
            return (
              <span key={idx} className="inline-flex items-center gap-1.5">
                <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                <span>{text}</span>
              </span>
            )
          })}
        </div>
      </div>

      {/* Hero Row */}
      {(activeLayout.hero.length > 0 || (pointerDrag?.active && activeLayout.hero.length < MAX_HERO_WIDGETS)) &&
        renderGroup('hero')}

      {/* Key Physiological Metrics Grid */}
      {(activeLayout.kpi.length > 0 || pointerDrag?.active) && (
        <div>
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-zinc-400">
            {t('keyTelemetryHeading')}
          </h2>
          {renderGroup('kpi')}
        </div>
      )}

      {/* Extra Added Widgets */}
      {(activeLayout.extra.length > 0 || pointerDrag?.active) && (
        <div>
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-zinc-400">
            {t('sumExtraHeading')}
          </h2>
          {renderGroup('extra')}
        </div>
      )}

      {/* Recent Workouts Table */}
      {activeLayout.show_workouts && (
        <div className={`rounded-card border bg-surface-card p-4 ${editing ? 'border-dashed border-orange-500/45' : 'border-zinc-800/90'}`}>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              {t('recentWorkouts14d')}
            </h2>
            <div className="flex items-center gap-2">
              {!editing && (
                <button
                  type="button"
                  onClick={() => onSelectMetric('workouts-efficiency')}
                  className="text-xs text-rose-400 hover:text-rose-300"
                >
                  {t('openFullTelemetry')}
                </button>
              )}
              {editing && (
                <button
                  type="button"
                  onClick={() => onSaveLayout({ ...layout, show_workouts: false })}
                  className="inline-flex items-center gap-1 rounded-control px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/15"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>{t('sumHideBtn')}</span>
                </button>
              )}
            </div>
          </div>
          {!recent_workouts || recent_workouts.length === 0 ? (
            <div className="py-6 text-center text-xs text-zinc-500">{t('noWorkouts14d')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-800 text-[11px] text-zinc-400">
                  <tr>
                    <th className="py-2 pr-3 font-medium">{t('colDate')}</th>
                    <th className="py-2 pr-3 font-medium">{t('colActivity')}</th>
                    <th className="py-2 pr-3 font-medium">{t('colDuration')}</th>
                    <th className="py-2 pr-3 font-medium">{t('colDistance')}</th>
                    <th className="py-2 pr-3 font-medium">{t('colHrAvgMax')}</th>
                    <th className="py-2 pr-3 font-medium">{t('colHrZones')}</th>
                    <th className="py-2 pr-3 font-medium">{t('colTrimp')}</th>
                    <th className="py-2 pr-3 font-medium">{t('colEf')}</th>
                    <th className="py-2 pr-3 font-medium">{t('colDrift')}</th>
                    <th className="py-2 font-medium">{t('colHrr1')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60 text-zinc-200">
                  {recent_workouts.map((w) => (
                    <tr key={w.id} className="hover:bg-zinc-800/30">
                      <td className="py-2 pr-3 tabular-nums text-zinc-400">
                        {formatDate(w.start_at, lang)}
                      </td>
                      <td className="py-2 pr-3 font-medium text-white">{w.display_type}</td>
                      <td className="py-2 pr-3 tabular-nums">
                        {w.duration_min ? `${w.duration_min.toFixed(0)}${mUnit}` : '-'}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">
                        {w.distance_km ? `${w.distance_km.toFixed(2)} ${formatUnit('km', lang)}` : '-'}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">
                        {w.hr_avg ? `${w.hr_avg.toFixed(0)} / ${w.hr_max?.toFixed(0) ?? '-'}` : '-'}
                      </td>
                      <td className="py-2 pr-3">
                        <ZoneBar w={w} />
                      </td>
                      <td className="py-2 pr-3 font-semibold tabular-nums text-orange-300">
                        {w.trimp?.toFixed(1) ?? '-'}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">{w.ef?.toFixed(2) ?? '-'}</td>
                      <td className="py-2 pr-3 tabular-nums">
                        {w.decoupling_pct !== null && w.decoupling_pct !== undefined
                          ? `${w.decoupling_pct.toFixed(1)}%`
                          : '-'}
                      </td>
                      <td className="py-2 tabular-nums">
                        {w.hrr1_bpm !== null && w.hrr1_bpm !== undefined
                          ? `${w.hrr1_bpm.toFixed(0)} ${formatUnit('bpm', lang)}`
                          : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Bottom Add Widget Dashed Tile */}
      {editing && (
        <button
          type="button"
          onClick={() => setAddModalOpen(true)}
          className="flex w-full items-center justify-center gap-2 rounded-card border-2 border-dashed border-zinc-700 bg-transparent px-4 py-4 text-xs font-semibold text-zinc-400 transition hover:border-orange-500/70 hover:text-orange-300"
        >
          <Plus className="h-4 w-4" />
          <span>{t('sumAddWidgetTile')}</span>
        </button>
      )}

      {/* Floating Card Preview during pointer drag */}
      {pointerDrag?.active && floatingPreview && (
        <div
          style={{
            left: pointerDrag.x,
            top: pointerDrag.y,
            width: pointerDrag.width,
            minHeight: pointerDrag.height,
          }}
          className="@container/card pointer-events-none fixed z-50 flex flex-col justify-between overflow-hidden rounded-card border border-orange-500 bg-surface-card p-4 text-left shadow-[0_24px_60px_rgba(0,0,0,0.65)] ring-2 ring-orange-500/35 scale-[1.03]"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2 rounded-control border border-orange-500/35 bg-surface-canvas px-2 py-1 text-[10.5px] text-orange-300">
            <span className="inline-flex items-center gap-1 font-medium">
              <GripVertical className="h-3.5 w-3.5 text-orange-400" />
              <span>{t('sumDragLabel')}</span>
            </span>
          </div>
          <div className="flex flex-1 flex-col justify-between">{floatingPreview.body}</div>
        </div>
      )}

      {/* Add Widget Modal */}
      <Modal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        maxWidthClass="max-w-2xl"
        ariaLabel={t('sumAddModalTitle')}
        className="p-5"
      >
        <div className="mb-4 flex items-center justify-between gap-2 border-b border-zinc-800 pb-3">
          <h3 className="text-sm font-semibold text-white">{t('sumAddModalTitle')}</h3>
          <button
            type="button"
            onClick={() => setAddModalOpen(false)}
            className="rounded-control p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid max-h-[60vh] grid-cols-1 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2">
          {ALL_SUMMARY_WIDGET_IDS.map((wid) => {
            const meta = widgetMeta[wid]
            const isVisible = visibleIds.has(wid)
            return (
              <div
                key={wid}
                className="flex flex-col justify-between gap-2 rounded-panel border border-zinc-800 bg-surface-canvas p-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-100">{meta.title}</span>
                    <button
                      type="button"
                      disabled={isVisible}
                      onClick={() => onSaveLayout(addWidget(layout, wid, WIDGET_DEFAULT_GROUP[wid]))}
                      className={`shrink-0 rounded-control px-2.5 py-1 text-[11px] font-semibold transition ${
                        isVisible
                          ? 'border border-zinc-800 bg-zinc-900 text-zinc-500'
                          : 'bg-orange-500 text-black hover:bg-orange-400'
                      }`}
                    >
                      {isVisible ? t('sumAddedBadge') : t('sumAddBtn')}
                    </button>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-400">{meta.desc}</p>
                </div>
              </div>
            )
          })}

          <div className="flex flex-col justify-between gap-2 rounded-panel border border-zinc-800 bg-surface-canvas p-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-100">{t('wTitleWorkoutsTbl')}</span>
                <button
                  type="button"
                  disabled={layout.show_workouts}
                  onClick={() => onSaveLayout({ ...layout, show_workouts: true })}
                  className={`shrink-0 rounded-control px-2.5 py-1 text-[11px] font-semibold transition ${
                    layout.show_workouts
                      ? 'border border-zinc-800 bg-zinc-900 text-zinc-500'
                      : 'bg-orange-500 text-black hover:bg-orange-400'
                  }`}
                >
                  {layout.show_workouts ? t('sumAddedBadge') : t('sumAddBtn')}
                </button>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-400">{t('wDescWorkoutsTbl')}</p>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  )
}
