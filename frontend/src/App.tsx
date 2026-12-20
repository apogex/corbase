import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Moon, PanelLeftOpen, Pencil, Save, Sparkles, Sun } from 'lucide-react'
import {
  api,
  type CategoryGroup,
  type DashboardConfigResponse,
  type IngestStatusResponse,
  type SummaryResponse,
  type TimeRange,
} from './api/client'
import { AiDrawer } from './components/AiDrawer'
import { AppSettingsModal, type AppSettingsTab } from './components/AppSettingsModal'
import { MarathonCelebrationOverlay } from './components/MarathonCelebrationOverlay'
import { OnboardingWizardModal } from './components/OnboardingWizardModal'
import { Sidebar, RAIL_WIDTH } from './components/Sidebar'
import { Modal } from './components/ui'
import { SUPPORTED_LANGUAGES, useI18n } from './i18n/context'
import { useTheme } from './theme/context'
import { MetricDetailPage } from './pages/MetricDetailPage'
import { JournalPage } from './pages/JournalPage'
import { SettingsPage } from './pages/SettingsPage'
import { SleepRhythmPage } from './pages/SleepRhythmPage'
import { SummaryPage } from './pages/SummaryPage'
import { SyncPage } from './pages/SyncPage'
import { TrainingPlanPage } from './pages/TrainingPlanPage'
import { hasOpenModal, isEditableTarget } from './utils/hotkeys'
import type { MarathonCelebrationKind } from './utils/marathonCelebration'
import {
  IS_APPLE_OS,
  MOD_KEY,
  isTauri,
  setWindowMode,
  subscribeAboutMenu,
  subscribeCheckUpdatesMenu,
  subscribeSettingsMenu,
  subscribeZoomChanged,
  zoomIn,
  zoomOut,
  zoomReset,
} from './utils/platform'
import {
  DEFAULT_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  computeMaxSidebarWidth,
} from './utils/sidebarWidth'
import {
  getDefaultSummaryLayout,
  sanitizeSummaryLayout,
  type SummaryLayoutConfig,
} from './utils/summaryLayout'

type ActiveView =
  | { type: 'summary' }
  | { type: 'plan' }
  | { type: 'journal' }
  | { type: 'sleep' }
  | { type: 'settings' }
  | { type: 'sync' }
  | { type: 'metric'; shortKey: string }

const SIDEBAR_WIDTH_KEY = 'hm_sidebar_width'
const SIDEBAR_COLLAPSED_KEY = 'hm_sidebar_collapsed'

const DEFAULT_AI_WIDTH = 384
const MIN_AI_WIDTH = 320
const MAX_AI_WIDTH = 720
const AI_WIDTH_KEY = 'hm_ai_width'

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
  const { theme, setTheme, toggleTheme } = useTheme()
  const [categories, setCategories] = useState<CategoryGroup[]>([])
  const [summary, setSummary] = useState<SummaryResponse | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(true)
  const [summaryEditing, setSummaryEditing] = useState(false)
  const summaryEnteredOnceRef = useRef(false)
  const [settingsDirty, setSettingsDirty] = useState(false)
  const settingsSaveRef = useRef<((recompute: boolean) => Promise<boolean>) | null>(null)
  const [pendingNavAction, setPendingNavAction] = useState<(() => void) | null>(null)
  const [savingPendingNav, setSavingPendingNav] = useState(false)
  const [dashboardCfg, setDashboardCfg] = useState<DashboardConfigResponse | null>(null)
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const [onboardingStandalone, setOnboardingStandalone] = useState(false)
  const [wizardWindowReady, setWizardWindowReady] = useState(false)
  const [initialBootResolved, setInitialBootResolved] = useState(false)
  const [marathonCelebration, setMarathonCelebration] = useState<{
    id: number
    kind: MarathonCelebrationKind
  } | null>(null)
  const triggerMarathonCelebration = useCallback((kind: MarathonCelebrationKind) => {
    setMarathonCelebration({ id: Date.now(), kind })
  }, [])
  const onboardingCheckedRef = useRef(false)
  const initialWindowShownRef = useRef(false)
  const [ingestStatus, setIngestStatus] = useState<IngestStatusResponse | null>(null)
  const [activeView, setActiveView] = useState<ActiveView>({ type: 'summary' })
  const [range, setRange] = useState<TimeRange>('1W')
  const [aiOpen, setAiOpen] = useState(false)
  const [appSettingsOpen, setAppSettingsOpen] = useState(false)
  const [appSettingsTab, setAppSettingsTab] = useState<AppSettingsTab>('interface')
  const [updateCheckTrigger, setUpdateCheckTrigger] = useState(0)
  const openAppSettings = useCallback((tab: AppSettingsTab = 'interface') => {
    setAppSettingsTab(tab)
    setAppSettingsOpen(true)
  }, [])
  const [zoomBadgePct, setZoomBadgePct] = useState<number | null>(null)
  const zoomToastTimerRef = useRef<number | null>(null)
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
      const [catRes, sumRes, ingRes, dashRes] = await Promise.all([
        api.getCategories(lang),
        api.getSummary(lang),
        api.getIngestStatus(),
        api.getDashboardConfig().catch(() => null),
      ])
      setCategories(catRes.categories)
      setSummary(sumRes)
      setIngestStatus(ingRes)
      if (dashRes) {
        setDashboardCfg(dashRes)
      }
      if (!onboardingCheckedRef.current) {
        onboardingCheckedRef.current = true
        if (dashRes && !dashRes.onboarding_completed && sumRes.has_data === false) {
          setOnboardingStandalone(true)
          setOnboardingOpen(true)
        }
        setInitialBootResolved(true)
      }
      setPlanRefreshKey((prev) => prev + 1)
    } catch (err) {
      console.error('Failed to load dashboard data:', err)
      if (!onboardingCheckedRef.current) {
        onboardingCheckedRef.current = true
        setInitialBootResolved(true)
      }
    } finally {
      setSummaryLoading(false)
    }
  }, [lang])

  const refreshSilently = useCallback(async () => {
    try {
      const [catRes, sumRes, ingRes, dashRes] = await Promise.all([
        api.getCategories(lang),
        api.getSummary(lang),
        api.getIngestStatus(),
        api.getDashboardConfig().catch(() => null),
      ])
      setCategories(catRes.categories)
      setSummary(sumRes)
      setIngestStatus(ingRes)
      if (dashRes) {
        setDashboardCfg(dashRes)
        if (!onboardingCheckedRef.current) {
          onboardingCheckedRef.current = true
          if (!dashRes.onboarding_completed && sumRes.has_data === false) {
            setOnboardingOpen(true)
          }
        }
      }
      setPlanRefreshKey((prev) => prev + 1)
    } catch {
      // ignore transient background refresh failures
    }
  }, [lang])

  useEffect(() => {
    void loadGlobalData()
  }, [loadGlobalData])

  useEffect(() => {
    if (!initialBootResolved || initialWindowShownRef.current) return
    initialWindowShownRef.current = true
    if (onboardingStandalone) {
      void setWindowMode('wizard-prepare').finally(() => setWizardWindowReady(true))
      return
    }
    const rafId = window.requestAnimationFrame(() => {
      void setWindowMode('main-maximized')
    })
    return () => window.cancelAnimationFrame(rafId)
  }, [initialBootResolved, onboardingStandalone])

  const handleOnboardingClose = useCallback(() => {
    const wasStandalone = onboardingStandalone
    setOnboardingOpen(false)
    setOnboardingStandalone(false)
    setDashboardCfg((prev) => ({
      summary_layout: prev?.summary_layout ?? null,
      customized: prev?.customized ?? false,
      onboarding_completed: true,
    }))
    if (wasStandalone) {
      void setWindowMode('main-maximized')
    }
  }, [onboardingStandalone])

  const handleOnboardingCompleted = useCallback(() => {
    const wasStandalone = onboardingStandalone
    setOnboardingOpen(false)
    setOnboardingStandalone(false)
    if (wasStandalone) {
      void setWindowMode('main-maximized')
    }
    void loadGlobalData()
  }, [onboardingStandalone, loadGlobalData])

  useEffect(() => {
    if (activeView.type !== 'summary') {
      setSummaryEditing(false)
      return
    }
    if (!summaryEnteredOnceRef.current) {
      summaryEnteredOnceRef.current = true
      return
    }
    void api.getSummary(lang).then(setSummary).catch(() => {})
  }, [activeView.type, lang])

  useEffect(() => {
    let cleanup: (() => void) | null = null
    let mounted = true
    void subscribeAboutMenu(() => openAppSettings('about')).then((unlisten) => {
      if (mounted) cleanup = unlisten
      else unlisten()
    })
    return () => {
      mounted = false
      cleanup?.()
    }
  }, [openAppSettings])

  useEffect(() => {
    let cleanup: (() => void) | null = null
    let mounted = true
    void subscribeSettingsMenu(() => openAppSettings('interface')).then((unlisten) => {
      if (mounted) cleanup = unlisten
      else unlisten()
    })
    return () => {
      mounted = false
      cleanup?.()
    }
  }, [openAppSettings])

  useEffect(() => {
    let cleanup: (() => void) | null = null
    let mounted = true
    void subscribeCheckUpdatesMenu(() => {
      openAppSettings('about')
      setUpdateCheckTrigger((n) => n + 1)
    }).then((unlisten) => {
      if (mounted) cleanup = unlisten
      else unlisten()
    })
    return () => {
      mounted = false
      cleanup?.()
    }
  }, [openAppSettings])

  useEffect(() => {
    let cleanup: (() => void) | null = null
    let mounted = true
    void subscribeZoomChanged((zoom) => {
      setZoomBadgePct(Math.round(zoom * 100))
      if (zoomToastTimerRef.current !== null) {
        window.clearTimeout(zoomToastTimerRef.current)
      }
      zoomToastTimerRef.current = window.setTimeout(() => {
        setZoomBadgePct(null)
        zoomToastTimerRef.current = null
      }, 1200)
      window.requestAnimationFrame(() => {
        window.dispatchEvent(new Event('resize'))
      })
    }).then((unlisten) => {
      if (mounted) cleanup = unlisten
      else unlisten()
    })
    return () => {
      mounted = false
      cleanup?.()
      if (zoomToastTimerRef.current !== null) {
        window.clearTimeout(zoomToastTimerRef.current)
      }
    }
  }, [])

  const syncTrackerRef = useRef<{
    wasUpdating: boolean
    lastFinishedAt: string | null
    latestDay: string | null
    xmlRunning: boolean
    xmlRows: number | null
  }>({
    wasUpdating: false,
    lastFinishedAt: null,
    latestDay: null,
    xmlRunning: false,
    xmlRows: null,
  })

  const isBackgroundBusy = Boolean(
    ingestStatus?.analytics_recompute?.running ||
      ingestStatus?.analytics_recompute?.pending ||
      ingestStatus?.watcher_ingesting ||
      ingestStatus?.xml_reimport?.running,
  )
  const pollIntervalMs = isBackgroundBusy || !summary?.has_data ? 2000 : 5000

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
          const nextXmlRunning = Boolean(next.xml_reimport?.running)
          const nextXmlRows =
            next.xml_reimport?.last_result?.rows_inserted !== undefined
              ? Number(next.xml_reimport.last_result.rows_inserted)
              : null
          const prev = syncTrackerRef.current

          const finishedTransition = prev.wasUpdating && !nextUpdating
          const xmlFinishedTransition = prev.xmlRunning && !nextXmlRunning
          const xmlRowsChanged = prev.xmlRows !== nextXmlRows && nextXmlRows !== null
          const finishedChanged =
            prev.lastFinishedAt !== null && nextFinished !== null && nextFinished !== prev.lastFinishedAt
          const latestDayChanged =
            prev.latestDay !== null && nextLatestDay !== null && nextLatestDay !== prev.latestDay

          syncTrackerRef.current = {
            wasUpdating: nextUpdating,
            lastFinishedAt: nextFinished,
            latestDay: nextLatestDay,
            xmlRunning: nextXmlRunning,
            xmlRows: nextXmlRows,
          }

          if (
            finishedTransition ||
            xmlFinishedTransition ||
            xmlRowsChanged ||
            finishedChanged ||
            latestDayChanged
          ) {
            void refreshSilently()
          }
        })
        .catch(() => {})
    }, pollIntervalMs)
    return () => window.clearInterval(timer)
  }, [pollIntervalMs, refreshSilently])

  const handleSaveSummaryLayout = useCallback(async (next: SummaryLayoutConfig | null) => {
    setDashboardCfg((prev) => ({
      summary_layout: next,
      customized: next !== null,
      onboarding_completed: prev?.onboarding_completed ?? false,
    }))
    try {
      const saved = await api.updateDashboardConfig(
        next === null ? { reset_layout: true } : { summary_layout: next },
      )
      setDashboardCfg(saved)
    } catch (err) {
      console.error('Failed to save dashboard layout:', err)
    }
  }, [])

  const activeSummaryLayout =
    dashboardCfg?.customized && dashboardCfg.summary_layout
      ? sanitizeSummaryLayout(dashboardCfg.summary_layout, Boolean(summary?.marathon?.goal))
      : getDefaultSummaryLayout(Boolean(summary?.marathon?.goal))

  const openAiWithPrompt = useCallback((prompt: string) => {
    setPendingPrompt(prompt)
    setAiOpen(true)
  }, [])

  const navigateWithGuard = useCallback(
    (action: () => void) => {
      if (activeView.type === 'settings' && settingsDirty) {
        setPendingNavAction(() => action)
        return
      }
      action()
    },
    [activeView.type, settingsDirty],
  )

  const handleSelectMetric = useCallback(
    (shortKey: string) => {
      navigateWithGuard(() => {
        lastMetricKeyRef.current = shortKey
        setRange('1W')
        setActiveView({ type: 'metric', shortKey })
      })
    },
    [navigateWithGuard],
  )

  const handleSelectMetrics = useCallback(() => {
    if (activeView.type === 'metric') {
      toggleSidebarCollapsed()
      return
    }
    navigateWithGuard(() => {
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
    })
  }, [activeView.type, categories, navigateWithGuard, toggleSidebarCollapsed])

  // Keyboard shortcuts: Cmd/Ctrl+K toggles AI drawer, Cmd/Ctrl+B toggles Metrics panel, Cmd/Ctrl+, opens App Settings, ? opens Shortcuts, zoom in Tauri, 1-6 switch sections
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return

      if (isTauri() && !e.altKey) {
        const modActive = IS_APPLE_OS ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
        if (modActive) {
          if (IS_APPLE_OS) {
            // Unshifted Cmd+=, Cmd+-, Cmd+0 are handled by macOS View menu accelerators;
            // handle Shift+Cmd+= and Numpad keys here without double-firing.
            if (e.shiftKey && (e.code === 'Equal' || e.key === '+')) {
              e.preventDefault()
              void zoomIn()
              return
            }
            if (e.code === 'NumpadAdd') {
              e.preventDefault()
              void zoomIn()
              return
            }
            if (e.code === 'NumpadSubtract') {
              e.preventDefault()
              void zoomOut()
              return
            }
            if (e.code === 'Numpad0') {
              e.preventDefault()
              void zoomReset()
              return
            }
          } else {
            if (e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '+' || e.key === '=') {
              e.preventDefault()
              void zoomIn()
              return
            }
            if (e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === '-' || e.key === '_') {
              e.preventDefault()
              void zoomOut()
              return
            }
            if (e.code === 'Digit0' || e.code === 'Numpad0' || e.key === '0') {
              e.preventDefault()
              void zoomReset()
              return
            }
          }
        }
      }

      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey) {
        if (e.code === 'KeyL' || e.key.toLowerCase() === 'l') {
          e.preventDefault()
          toggleTheme()
        }
        return
      }

      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        const key = e.key.toLowerCase()
        if (e.code === 'KeyK' || key === 'k') {
          e.preventDefault()
          setAiOpen((prev) => !prev)
        } else if (e.code === 'KeyB' || key === 'b') {
          e.preventDefault()
          handleSelectMetrics()
        } else if (e.code === 'KeyT' || key === 't') {
          e.preventDefault()
          const idx = SUPPORTED_LANGUAGES.findIndex((item) => item.code === lang)
          const next = SUPPORTED_LANGUAGES[(idx + 1) % SUPPORTED_LANGUAGES.length]
          setLang(next.code)
        } else if (e.code === 'Comma' || e.key === ',') {
          e.preventDefault()
          openAppSettings('interface')
        }
        return
      }

      const editable = isEditableTarget(e.target)
      const modalOpen = onboardingOpen || appSettingsOpen || hasOpenModal()

      if (
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !editable &&
        !modalOpen &&
        (e.key === '?' || (e.code === 'Slash' && e.shiftKey))
      ) {
        e.preventDefault()
        openAppSettings('shortcuts')
        return
      }

      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      if (editable || modalOpen) return

      if (e.code === 'Digit1') {
        e.preventDefault()
        navigateWithGuard(() => setActiveView({ type: 'summary' }))
      } else if (e.code === 'Digit2') {
        e.preventDefault()
        handleSelectMetrics()
      } else if (e.code === 'Digit3') {
        e.preventDefault()
        navigateWithGuard(() => setActiveView({ type: 'plan' }))
      } else if (e.code === 'Digit4') {
        e.preventDefault()
        navigateWithGuard(() => setActiveView({ type: 'journal' }))
      } else if (e.code === 'Digit5') {
        e.preventDefault()
        navigateWithGuard(() => setActiveView({ type: 'sleep' }))
      } else if (e.code === 'Digit6') {
        e.preventDefault()
        setActiveView({ type: 'settings' })
      } else if (e.code === 'Digit7') {
        e.preventDefault()
        navigateWithGuard(() => setActiveView({ type: 'sync' }))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [appSettingsOpen, handleSelectMetrics, lang, navigateWithGuard, onboardingOpen, openAppSettings, setLang, toggleTheme])

  // Drag-resize left Metrics panel and persist width
  useEffect(() => {
    if (!resizing) return

    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const onMouseMove = (e: MouseEvent) => {
      const maxAllowed = computeMaxSidebarWidth(window.innerWidth)
      const clamped = Math.min(
        maxAllowed,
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
  } else if (activeView.type === 'sleep') {
    const parts = t('navSleepRhythm').split(' / ')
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

  if (!initialBootResolved) {
    return (
      <div className="flex min-h-screen w-screen items-center justify-center bg-surface-canvas">
        <Loader2 className="h-6 w-6 animate-spin text-orange-400" />
      </div>
    )
  }

  if (onboardingStandalone && onboardingOpen) {
    return (
      <OnboardingWizardModal
        open
        standalone
        windowReady={wizardWindowReady}
        onClose={handleOnboardingClose}
        onCompleted={handleOnboardingCompleted}
        onCelebrateMarathonGoal={triggerMarathonCelebration}
      />
    )
  }

  return (
    <div
      className={`flex h-screen w-screen overflow-hidden bg-surface-canvas text-zinc-100 ${
        resizing || resizingAi ? 'select-none' : ''
      }`}
    >
      <Sidebar
        categories={categories}
        activeView={activeView}
        onSelectSummary={() => navigateWithGuard(() => setActiveView({ type: 'summary' }))}
        onSelectMetrics={handleSelectMetrics}
        onSelectPlan={() => navigateWithGuard(() => setActiveView({ type: 'plan' }))}
        onSelectJournal={() => navigateWithGuard(() => setActiveView({ type: 'journal' }))}
        onSelectSleep={() => navigateWithGuard(() => setActiveView({ type: 'sleep' }))}
        onSelectSettings={() => setActiveView({ type: 'settings' })}
        onSelectSync={() => navigateWithGuard(() => setActiveView({ type: 'sync' }))}
        onSelectMetric={handleSelectMetric}
        ingestStatus={ingestStatus}
        width={sidebarWidth}
        collapsed={sidebarCollapsed}
        onToggleCollapse={toggleSidebarCollapsed}
        keyboardNavDisabled={aiOpen || appSettingsOpen}
        appSettingsOpen={appSettingsOpen}
        onOpenAppSettings={() => openAppSettings('interface')}
        onOpenAbout={() => openAppSettings('about')}
        resizing={resizing}
        onResizeStart={(e) => {
          e.preventDefault()
          setResizing(true)
        }}
        onResizeAutoFit={(nextWidth) => {
          setSidebarWidth(nextWidth)
          try {
            window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(nextWidth))
          } catch {
            // ignore storage errors
          }
        }}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Utility Bar (exact h-14 match with Sidebar header) */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-zinc-800/80 bg-surface-rail/80 px-6 backdrop-blur">
          <div className="flex min-w-0 items-center gap-2.5">
            {activeView.type === 'metric' && sidebarCollapsed && (
              <button
                type="button"
                onClick={toggleSidebarCollapsed}
                title={`${t('expandMetricsPanel')} (${MOD_KEY}B)`}
                aria-label={t('expandMetricsPanel')}
                className="shrink-0 rounded-lg border border-zinc-800 bg-zinc-900/70 p-1.5 text-zinc-400 transition hover:border-zinc-700 hover:text-white"
              >
                <PanelLeftOpen className="h-3.5 w-3.5" />
              </button>
            )}
            <div className="min-w-0 truncate text-xs tracking-wider">
              {breadcrumbPrefix && (
                <>
                  <span className="font-medium uppercase text-zinc-400">{breadcrumbPrefix}</span>
                  <span className="mx-1.5 text-zinc-600">/</span>
                </>
              )}
              <span className="font-semibold uppercase text-zinc-100">{breadcrumbTitle}</span>
              {breadcrumbKey && (
                <span
                  title={breadcrumbCode ?? undefined}
                  className="ml-1.5 font-mono text-xs font-normal tracking-normal text-zinc-500"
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
                className="flex h-8 items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 text-[11px] font-medium text-sky-300"
              >
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>{t('updatingStatsBadge')}</span>
              </div>
            )}

            {activeView.type === 'summary' && summary?.has_data && (
              <button
                type="button"
                onClick={() => setSummaryEditing((v) => !v)}
                title={summaryEditing ? t('sumDoneBtn') : t('sumCustomizeBtn')}
                aria-label={summaryEditing ? t('sumDoneBtn') : t('sumCustomizeBtn')}
                aria-pressed={summaryEditing}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition ${
                  summaryEditing
                    ? 'border-orange-500 bg-orange-500 text-black'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-200 hover:border-zinc-700 hover:text-white'
                }`}
              >
                {summaryEditing ? (
                  <Save className="h-3.5 w-3.5" />
                ) : (
                  <Pencil className="h-3.5 w-3.5" />
                )}
              </button>
            )}

            <div
              role="group"
              aria-label={t('interfaceTheme')}
              className="inline-flex h-8 items-center rounded-lg border border-zinc-800 bg-zinc-900/80 p-0.5"
            >
              <button
                type="button"
                onClick={() => setTheme('dark')}
                aria-pressed={theme === 'dark'}
                title={`${t('themeDark')} (${IS_APPLE_OS ? '⌘⇧L' : 'Ctrl+Shift+L'})`}
                aria-label={t('themeDark')}
                className={`flex h-full w-7 items-center justify-center rounded-md transition ${
                  theme === 'dark'
                    ? 'bg-surface-active text-orange-400 shadow-sm ring-1 ring-orange-500/50'
                    : 'text-zinc-400 hover:text-orange-400'
                }`}
              >
                <Moon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setTheme('light')}
                aria-pressed={theme === 'light'}
                title={`${t('themeLight')} (${IS_APPLE_OS ? '⌘⇧L' : 'Ctrl+Shift+L'})`}
                aria-label={t('themeLight')}
                className={`flex h-full w-7 items-center justify-center rounded-md transition ${
                  theme === 'light'
                    ? 'bg-surface-active text-amber-400 shadow-sm ring-1 ring-amber-500/50'
                    : 'text-zinc-400 hover:text-amber-400'
                }`}
              >
                <Sun className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              onClick={() => setAiOpen((prev) => !prev)}
              className={`flex h-8 min-w-[164px] items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
                aiOpen
                  ? 'border-orange-500/80 bg-surface-elevated text-orange-400'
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
              ingestStatus={ingestStatus}
              editing={summaryEditing}
              onSetEditing={setSummaryEditing}
              layout={activeSummaryLayout}
              isCustomized={Boolean(dashboardCfg?.customized)}
              onSaveLayout={(next) => void handleSaveSummaryLayout(next)}
              onSelectMetric={handleSelectMetric}
              onOpenSleepRhythm={() => setActiveView({ type: 'sleep' })}
              onOpenJournal={() => setActiveView({ type: 'journal' })}
              onOpenPlan={() => navigateWithGuard(() => setActiveView({ type: 'plan' }))}
              onOpenUpload={() => setActiveView({ type: 'sync' })}
            />
          ) : activeView.type === 'plan' ? (
            <TrainingPlanPage
              refreshKey={planRefreshKey}
              focusWeekStart={planFocusWeek}
              onClearFocusWeek={() => setPlanFocusWeek(null)}
            />
          ) : activeView.type === 'journal' ? (
            <JournalPage
              defaultDate={summary?.as_of ?? undefined}
              keyboardDisabled={aiOpen || appSettingsOpen || onboardingOpen}
            />
          ) : activeView.type === 'sleep' ? (
            <SleepRhythmPage onConfigSaved={() => void loadGlobalData()} />
          ) : activeView.type === 'settings' ? (
            <SettingsPage
              onConfigSaved={() => void loadGlobalData()}
              onDirtyChange={setSettingsDirty}
              saveHandlerRef={settingsSaveRef}
              onCelebrateMarathonGoal={triggerMarathonCelebration}
            />
          ) : activeView.type === 'sync' ? (
            <SyncPage
              ingestStatus={ingestStatus}
              onIngested={() => void loadGlobalData()}
              onOpenOnboarding={() => setOnboardingOpen(true)}
            />
          ) : (
            <MetricDetailPage
              shortKey={activeView.shortKey}
              range={range}
              onChangeRange={setRange}
              onAskAi={openAiWithPrompt}
              onOpenSleepRhythm={() => setActiveView({ type: 'sleep' })}
              keyboardDisabled={aiOpen || appSettingsOpen || onboardingOpen}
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
        onOpenPlan={() => navigateWithGuard(() => setActiveView({ type: 'plan' }))}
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

      <AppSettingsModal
        open={appSettingsOpen}
        activeTab={appSettingsTab}
        onTabChange={setAppSettingsTab}
        isAppleOs={IS_APPLE_OS}
        onClose={() => setAppSettingsOpen(false)}
        onDataRestored={() => void loadGlobalData()}
        updateCheckTrigger={updateCheckTrigger}
      />

      <OnboardingWizardModal
        open={onboardingOpen}
        onClose={handleOnboardingClose}
        onCompleted={handleOnboardingCompleted}
        onCelebrateMarathonGoal={triggerMarathonCelebration}
      />

      <MarathonCelebrationOverlay
        celebration={marathonCelebration}
        onDone={() => setMarathonCelebration(null)}
      />

      <Modal
        open={pendingNavAction !== null}
        onClose={() => setPendingNavAction(null)}
        maxWidthClass="max-w-md"
        ariaLabel={t('unsavedSettingsTitle')}
        className="p-5"
      >
        <h3 className="text-sm font-semibold text-white">{t('unsavedSettingsTitle')}</h3>
        <p className="mt-2 text-xs leading-relaxed text-zinc-400">{t('unsavedSettingsBody')}</p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            disabled={savingPendingNav}
            onClick={() => setPendingNavAction(null)}
            className="rounded-control border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
          >
            {t('unsavedSettingsStay')}
          </button>
          <button
            type="button"
            disabled={savingPendingNav}
            onClick={() => {
              const fn = pendingNavAction
              setSettingsDirty(false)
              setPendingNavAction(null)
              fn?.()
            }}
            className="rounded-control border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
          >
            {t('unsavedSettingsDiscard')}
          </button>
          <button
            type="button"
            disabled={savingPendingNav}
            onClick={() => {
              void (async () => {
                setSavingPendingNav(true)
                const ok = await settingsSaveRef.current?.(false)
                setSavingPendingNav(false)
                if (ok) {
                  const fn = pendingNavAction
                  setSettingsDirty(false)
                  setPendingNavAction(null)
                  fn?.()
                } else {
                  setPendingNavAction(null)
                }
              })()
            }}
            className="rounded-control bg-orange-500 px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-orange-400 disabled:opacity-50"
          >
            {savingPendingNav ? t('savingBtn') : t('unsavedSettingsSave')}
          </button>
        </div>
      </Modal>

      {zoomBadgePct !== null && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed right-5 bottom-5 z-50 rounded-lg border border-zinc-700/80 bg-surface-elevated/95 px-2.5 py-1 font-mono text-xs font-medium text-zinc-100 shadow-xl backdrop-blur"
        >
          {zoomBadgePct}%
        </div>
      )}
    </div>
  )
}
