import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, PanelLeftOpen, Sparkles } from 'lucide-react'
import {
  api,
  type CategoryGroup,
  type IngestStatusResponse,
  type SummaryResponse,
  type TimeRange,
} from './api/client'
import { AiDrawer } from './components/AiDrawer'
import { Sidebar, RAIL_WIDTH } from './components/Sidebar'
import { useI18n } from './i18n/context'
import { MetricDetailPage } from './pages/MetricDetailPage'
import { JournalPage } from './pages/JournalPage'
import { SettingsPage } from './pages/SettingsPage'
import { SummaryPage } from './pages/SummaryPage'
import { SyncPage } from './pages/SyncPage'
import { TrainingPlanPage } from './pages/TrainingPlanPage'

type ActiveView =
  | { type: 'summary' }
  | { type: 'plan' }
  | { type: 'journal' }
  | { type: 'settings' }
  | { type: 'sync' }
  | { type: 'metric'; shortKey: string }

const DEFAULT_SIDEBAR_WIDTH = 256
const MIN_SIDEBAR_WIDTH = 210
const MAX_SIDEBAR_WIDTH = 440
const SIDEBAR_WIDTH_KEY = 'hm_sidebar_width'
const SIDEBAR_COLLAPSED_KEY = 'hm_sidebar_collapsed'

const DEFAULT_AI_WIDTH = 384
const MIN_AI_WIDTH = 320
const MAX_AI_WIDTH = 720
const AI_WIDTH_KEY = 'hm_ai_width'

const IS_APPLE_OS =
  typeof navigator !== 'undefined' &&
  /mac|iphone|ipad|ipod/i.test(
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
      navigator.platform ||
      navigator.userAgent,
  )

function readStoredWidth(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(key)
    const parsed = raw ? Number(raw) : NaN
    if (Number.isFinite(parsed)) {
      return Math.min(max, Math.max(min, Math.round(parsed)))
    }
  } catch {
    // ignore storage errors
  }
  return fallback
}

function isSameIngestUiState(
  prev: IngestStatusResponse | null,
  next: IngestStatusResponse,
): boolean {
  if (!prev) return false
  return (
    JSON.stringify({ ...prev, watcher_last_scan_at: null }) ===
    JSON.stringify({ ...next, watcher_last_scan_at: null })
  )
}

export default function App() {
  const { lang, setLang, t } = useI18n()
  const [categories, setCategories] = useState<CategoryGroup[]>([])
  const [summary, setSummary] = useState<SummaryResponse | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(true)
  const [ingestStatus, setIngestStatus] = useState<IngestStatusResponse | null>(null)
  const [activeView, setActiveView] = useState<ActiveView>({ type: 'summary' })
  const [range, setRange] = useState<TimeRange>('1W')
  const [aiOpen, setAiOpen] = useState(false)
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null)
  const [planRefreshKey, setPlanRefreshKey] = useState(0)
  const [planFocusWeek, setPlanFocusWeek] = useState<string | null>(null)
  const [sidebarWidth, setSidebarWidth] = useState<number>(() =>
    readStoredWidth(SIDEBAR_WIDTH_KEY, DEFAULT_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH),
  )
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true'
    } catch {
      return false
    }
  })
  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next))
      } catch {
        // ignore storage errors
      }
      return next
    })
  }, [])
  const [resizing, setResizing] = useState(false)
  const sidebarWidthRef = useRef(sidebarWidth)
  sidebarWidthRef.current = sidebarWidth
  const lastMetricKeyRef = useRef<string>('recovery-score')

  const [aiWidth, setAiWidth] = useState<number>(() =>
    readStoredWidth(AI_WIDTH_KEY, DEFAULT_AI_WIDTH, MIN_AI_WIDTH, MAX_AI_WIDTH),
  )
  const [resizingAi, setResizingAi] = useState(false)
  const aiWidthRef = useRef(aiWidth)
  aiWidthRef.current = aiWidth

  const loadGlobalData = useCallback(async () => {
    setSummaryLoading(true)
    try {
      const [catRes, sumRes, ingRes] = await Promise.all([
        api.getCategories(lang),
        api.getSummary(lang),
        api.getIngestStatus(),
      ])
      setCategories(catRes.categories)
      setSummary(sumRes)
      setIngestStatus(ingRes)
      setPlanRefreshKey((prev) => prev + 1)
    } catch (err) {
      console.error('Failed to load dashboard data:', err)
    } finally {
      setSummaryLoading(false)
    }
  }, [lang])

  const refreshSilently = useCallback(async () => {
    try {
      const [catRes, sumRes, ingRes] = await Promise.all([
        api.getCategories(lang),
        api.getSummary(lang),
        api.getIngestStatus(),
      ])
      setCategories(catRes.categories)
      setSummary(sumRes)
      setIngestStatus(ingRes)
      setPlanRefreshKey((prev) => prev + 1)
    } catch {
      // ignore transient background refresh failures
    }
  }, [lang])

  useEffect(() => {
    void loadGlobalData()
  }, [loadGlobalData])

  const syncTrackerRef = useRef<{
    wasUpdating: boolean
    lastFinishedAt: string | null
    latestDay: string | null
  }>({
    wasUpdating: false,
    lastFinishedAt: null,
    latestDay: null,
  })

  useEffect(() => {
    const timer = window.setInterval(() => {
      void api
        .getIngestStatus()
        .then((next) => {
          setIngestStatus((prev) => (isSameIngestUiState(prev, next) ? prev : next))
          const nextUpdating = Boolean(
            next.analytics_recompute?.running ||
              next.analytics_recompute?.pending ||
              next.watcher_ingesting ||
              next.xml_reimport?.running,
          )
          const nextFinished = next.analytics_recompute?.last_finished_at ?? null
          const nextLatestDay = next.latest_analytics_day ?? null
          const prev = syncTrackerRef.current

          const finishedTransition = prev.wasUpdating && !nextUpdating
          const finishedChanged =
            prev.lastFinishedAt !== null && nextFinished !== null && nextFinished !== prev.lastFinishedAt
          const latestDayChanged =
            prev.latestDay !== null && nextLatestDay !== null && nextLatestDay !== prev.latestDay

          syncTrackerRef.current = {
            wasUpdating: nextUpdating,
            lastFinishedAt: nextFinished,
            latestDay: nextLatestDay,
          }

          if (finishedTransition || finishedChanged || latestDayChanged) {
            void refreshSilently()
          }
        })
        .catch(() => {})
    }, 5000)
    return () => window.clearInterval(timer)
  }, [refreshSilently])

  const openAiWithPrompt = useCallback((prompt: string) => {
    setPendingPrompt(prompt)
    setAiOpen(true)
  }, [])

  const handleSelectMetric = useCallback((shortKey: string) => {
    lastMetricKeyRef.current = shortKey
    setRange('1W')
    setActiveView({ type: 'metric', shortKey })
  }, [])

  const handleSelectMetrics = useCallback(() => {
    if (activeView.type === 'metric') {
      toggleSidebarCollapsed()
      return
    }
    let targetKey = lastMetricKeyRef.current
    const allMetrics = categories.flatMap((c) => c.metrics)
    if (!allMetrics.some((m) => m.short_key === targetKey)) {
      const firstAvail = allMetrics.find((m) => m.has_data) ?? allMetrics[0]
      targetKey = firstAvail?.short_key || 'recovery-score'
    }
    lastMetricKeyRef.current = targetKey
    setRange('1W')
    setActiveView({ type: 'metric', shortKey: targetKey })
    setSidebarCollapsed(false)
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, 'false')
    } catch {
      // ignore storage errors
    }
  }, [activeView.type, categories, toggleSidebarCollapsed])

  // Keyboard shortcuts: Cmd/Ctrl+K toggles AI drawer, Cmd/Ctrl+B toggles Metrics panel (when in Metrics), 1-6 switch sections
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        const key = e.key.toLowerCase()
        if (e.code === 'KeyK' || key === 'k') {
          e.preventDefault()
          setAiOpen((prev) => !prev)
        } else if (e.code === 'KeyB' || key === 'b') {
          if (activeView.type === 'metric') {
            e.preventDefault()
            toggleSidebarCollapsed()
          }
        }
        return
      }

      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const target = e.target
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }

      if (e.code === 'Digit1') {
        e.preventDefault()
        setActiveView({ type: 'summary' })
      } else if (e.code === 'Digit2') {
        e.preventDefault()
        handleSelectMetrics()
      } else if (e.code === 'Digit3') {
        e.preventDefault()
        setActiveView({ type: 'plan' })
      } else if (e.code === 'Digit4') {
        e.preventDefault()
        setActiveView({ type: 'journal' })
      } else if (e.code === 'Digit5') {
        e.preventDefault()
        setActiveView({ type: 'settings' })
      } else if (e.code === 'Digit6') {
        e.preventDefault()
        setActiveView({ type: 'sync' })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activeView.type, handleSelectMetrics, toggleSidebarCollapsed])

  // Drag-resize left Metrics panel and persist width
  useEffect(() => {
    if (!resizing) return

    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const onMouseMove = (e: MouseEvent) => {
      const clamped = Math.min(
        MAX_SIDEBAR_WIDTH,
        Math.max(MIN_SIDEBAR_WIDTH, Math.round(e.clientX - RAIL_WIDTH)),
      )
      setSidebarWidth(clamped)
    }

    const onMouseUp = () => {
      setResizing(false)
      try {
        window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidthRef.current))
      } catch {
        // ignore storage errors
      }
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
    return () => {
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }
  }, [resizing])

  // Drag-resize right AI drawer and persist width
  useEffect(() => {
    if (!resizingAi) return

    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const onMouseMove = (e: MouseEvent) => {
      const clamped = Math.min(
        MAX_AI_WIDTH,
        Math.max(MIN_AI_WIDTH, Math.round(window.innerWidth - e.clientX)),
      )
      setAiWidth(clamped)
    }

    const onMouseUp = () => {
      setResizingAi(false)
      try {
        window.localStorage.setItem(AI_WIDTH_KEY, String(aiWidthRef.current))
      } catch {
        // ignore storage errors
      }
    }

    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
    return () => {
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }
  }, [resizingAi])

  let breadcrumbPrefix = ''
  let breadcrumbTitle = ''
  let breadcrumbKey: string | null = null
  let breadcrumbCode: string | null = null
  if (activeView.type === 'summary') {
    const parts = t('navOverviewSummary').split(' / ')
    breadcrumbPrefix = parts.length > 1 ? parts[0] : ''
    breadcrumbTitle = parts.length > 1 ? parts.slice(1).join(' / ') : parts[0]
  } else if (activeView.type === 'plan') {
    const parts = t('navTrainingPlan').split(' / ')
    breadcrumbPrefix = parts.length > 1 ? parts[0] : ''
    breadcrumbTitle = parts.length > 1 ? parts.slice(1).join(' / ') : parts[0]
  } else if (activeView.type === 'journal') {
    const parts = t('navJournal').split(' / ')
    breadcrumbPrefix = parts.length > 1 ? parts[0] : ''
    breadcrumbTitle = parts.length > 1 ? parts.slice(1).join(' / ') : parts[0]
  } else if (activeView.type === 'settings') {
    const parts = t('navAthleteSettings').split(' / ')
    breadcrumbPrefix = parts.length > 1 ? parts[0] : ''
    breadcrumbTitle = parts.length > 1 ? parts.slice(1).join(' / ') : parts[0]
  } else if (activeView.type === 'sync') {
    const parts = t('navImportSync').split(' / ')
    breadcrumbPrefix = parts.length > 1 ? parts[0] : ''
    breadcrumbTitle = parts.length > 1 ? parts.slice(1).join(' / ') : parts[0]
  } else {
    breadcrumbPrefix = t('navMetricPrefix')
    breadcrumbTitle = activeView.shortKey
    breadcrumbKey = activeView.shortKey
    for (const cat of categories) {
      const found = cat.metrics.find((m) => m.short_key === activeView.shortKey)
      if (found) {
        breadcrumbPrefix = cat.name
        breadcrumbTitle = found.display_name
        breadcrumbCode = found.code
        break
      }
    }
  }

  return (
    <div
      className={`flex h-screen w-screen overflow-hidden bg-[#060608] text-zinc-100 ${
        resizing || resizingAi ? 'select-none' : ''
      }`}
    >
      <Sidebar
        categories={categories}
        activeView={activeView}
        onSelectSummary={() => setActiveView({ type: 'summary' })}
        onSelectMetrics={handleSelectMetrics}
        onSelectPlan={() => setActiveView({ type: 'plan' })}
        onSelectJournal={() => setActiveView({ type: 'journal' })}
        onSelectSettings={() => setActiveView({ type: 'settings' })}
        onSelectSync={() => setActiveView({ type: 'sync' })}
        onSelectMetric={handleSelectMetric}
        ingestStatus={ingestStatus}
        width={sidebarWidth}
        collapsed={sidebarCollapsed}
        onToggleCollapse={toggleSidebarCollapsed}
        resizing={resizing}
        onResizeStart={(e) => {
          e.preventDefault()
          setResizing(true)
        }}
        onResizeReset={() => {
          setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)
          try {
            window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(DEFAULT_SIDEBAR_WIDTH))
          } catch {
            // ignore storage errors
          }
        }}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Utility Bar (exact h-14 match with Sidebar header) */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-zinc-800/80 bg-[#09090c]/80 px-6 backdrop-blur">
          <div className="flex min-w-0 items-center gap-2.5">
            {activeView.type === 'metric' && sidebarCollapsed && (
              <button
                type="button"
                onClick={toggleSidebarCollapsed}
                title={t('expandMetricsPanel')}
                aria-label={t('expandMetricsPanel')}
                className="shrink-0 rounded-lg border border-zinc-800 bg-zinc-900/70 p-1.5 text-zinc-400 transition hover:border-zinc-700 hover:text-white"
              >
                <PanelLeftOpen className="h-3.5 w-3.5" />
              </button>
            )}
            <div className="min-w-0 truncate text-sm tracking-tight">
              {breadcrumbPrefix && (
                <>
                  <span className="font-medium text-zinc-400">{breadcrumbPrefix}</span>
                  <span className="mx-1.5 text-zinc-600">/</span>
                </>
              )}
              <span className="font-semibold text-zinc-100">{breadcrumbTitle}</span>
              {breadcrumbKey && (
                <span
                  title={breadcrumbCode ?? undefined}
                  className="ml-1.5 font-mono text-xs font-normal text-zinc-500"
                >
                  ({breadcrumbKey})
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {Boolean(
              ingestStatus?.analytics_recompute?.running ||
                ingestStatus?.analytics_recompute?.pending ||
                ingestStatus?.watcher_ingesting,
            ) && (
              <div
                title={t('bgRecomputeActive')}
                className="flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-300"
              >
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>{t('updatingStatsBadge')}</span>
              </div>
            )}

            {/* Language Switcher */}
            <div className="flex items-center rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 text-[11px] font-semibold">
              <button
                onClick={() => setLang('en')}
                className={`rounded-md px-2 py-1 transition ${
                  lang === 'en' ? 'bg-zinc-700 text-white' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                EN
              </button>
              <button
                onClick={() => setLang('ru')}
                className={`rounded-md px-2 py-1 transition ${
                  lang === 'ru' ? 'bg-zinc-700 text-white' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                RU
              </button>
            </div>

            <button
              onClick={() => setAiOpen((prev) => !prev)}
              className={`flex min-w-[164px] items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                aiOpen
                  ? 'border-orange-500/80 bg-[#121218] text-orange-400'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-200 hover:border-orange-500/50 hover:text-white'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 text-orange-400" />
              <span>{activeView.type === 'plan' ? t('aiCoach') : t('aiAnalyst')}</span>
              <kbd className="ml-1 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
                {IS_APPLE_OS ? '⌘K' : 'Ctrl+K'}
              </kbd>
            </button>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 overflow-y-auto [scrollbar-gutter:stable]">
          {activeView.type === 'summary' ? (
            <SummaryPage
              data={summary}
              loading={summaryLoading}
              onSelectMetric={handleSelectMetric}
              onOpenUpload={() => setActiveView({ type: 'sync' })}
            />
          ) : activeView.type === 'plan' ? (
            <TrainingPlanPage
              refreshKey={planRefreshKey}
              focusWeekStart={planFocusWeek}
              onClearFocusWeek={() => setPlanFocusWeek(null)}
            />
          ) : activeView.type === 'journal' ? (
            <JournalPage defaultDate={summary?.as_of ?? undefined} />
          ) : activeView.type === 'settings' ? (
            <SettingsPage onConfigSaved={() => void loadGlobalData()} />
          ) : activeView.type === 'sync' ? (
            <SyncPage ingestStatus={ingestStatus} onIngested={() => void loadGlobalData()} />
          ) : (
            <MetricDetailPage
              shortKey={activeView.shortKey}
              range={range}
              onChangeRange={setRange}
              onAskAi={openAiWithPrompt}
            />
          )}
        </main>
      </div>

      <AiDrawer
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        summary={summary}
        context={{
          view: activeView.type,
          metric: activeView.type === 'metric' ? activeView.shortKey : null,
          range,
          as_of: summary?.as_of ?? null,
        }}
        pendingPrompt={pendingPrompt}
        onClearPendingPrompt={() => setPendingPrompt(null)}
        onPlanApplied={(weekStart) => {
          setPlanRefreshKey((prev) => prev + 1)
          if (weekStart) setPlanFocusWeek(weekStart)
        }}
        onOpenPlan={() => setActiveView({ type: 'plan' })}
        width={aiWidth}
        resizing={resizingAi}
        onResizeStart={(e) => {
          e.preventDefault()
          setResizingAi(true)
        }}
        onResizeReset={() => {
          setAiWidth(DEFAULT_AI_WIDTH)
          try {
            window.localStorage.setItem(AI_WIDTH_KEY, String(DEFAULT_AI_WIDTH))
          } catch {
            // ignore storage errors
          }
        }}
      />
    </div>
  )
}
