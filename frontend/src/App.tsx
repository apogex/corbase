import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, PanelLeftOpen, Pencil, Save, Sparkles } from 'lucide-react'
import {
  api,
  type CategoryGroup,
  type DashboardConfigResponse,
  type IngestStatusResponse,
  type SummaryResponse,
  type TimeRange,
} from './api/client'
import type { AppSettingsTab } from './components/AppSettingsModal'
import { MarathonCelebrationOverlay } from './components/MarathonCelebrationOverlay'
import { Sidebar, RAIL_WIDTH } from './components/Sidebar'
import { Badge, Button, FOCUS_RING_CLS, Modal } from './components/ui'
import { SUPPORTED_LANGUAGES, useI18n } from './i18n/context'
import { useTheme, isThemePreference } from './theme/context'
import { useUnits } from './units/context'
import { sanitizeUnitPreferences } from './utils/units'
import { SummaryPage } from './pages/SummaryPage'

const AiDrawer = lazy(() => import('./components/AiDrawer').then((m) => ({ default: m.AiDrawer })))
const AppSettingsModal = lazy(() =>
  import('./components/AppSettingsModal').then((m) => ({ default: m.AppSettingsModal })),
)
const OnboardingWizardModal = lazy(() =>
  import('./components/OnboardingWizardModal').then((m) => ({ default: m.OnboardingWizardModal })),
)
const MetricDetailPage = lazy(() =>
  import('./pages/MetricDetailPage').then((m) => ({ default: m.MetricDetailPage })),
)
const JournalPage = lazy(() =>
  import('./pages/JournalPage').then((m) => ({ default: m.JournalPage })),
)
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
)
const SleepRhythmPage = lazy(() =>
  import('./pages/SleepRhythmPage').then((m) => ({ default: m.SleepRhythmPage })),
)
const SyncPage = lazy(() => import('./pages/SyncPage').then((m) => ({ default: m.SyncPage })))
const TrainingPlanPage = lazy(() =>
  import('./pages/TrainingPlanPage').then((m) => ({ default: m.TrainingPlanPage })),
)
import { hasOpenModal, isEditableTarget } from './utils/hotkeys'
import type { MarathonCelebrationKind } from './utils/marathonCelebration'
import {
  IS_APPLE_OS,
  MOD_KEY,
  isMacDesktop,
  isTauri,
  setWindowMode,
  subscribeAboutMenu,
  subscribeCheckUpdatesMenu,
  subscribeSettingsMenu,
  subscribeWindowFullscreen,
  subscribeZoomChanged,
  zoomIn,
  zoomOut,
  zoomReset,
} from './utils/platform'
import {
  DEFAULT_AI_WIDTH,
  MAX_AI_WIDTH,
  MIN_AI_WIDTH,
  clampAiDrawerWidth,
} from './utils/aiDrawerWidth'
import {
  DEFAULT_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  computeMaxSidebarWidth,
} from './utils/sidebarWidth'
import {
  MAX_DASHBOARD_TABS,
  MAX_TAB_NAME_LEN,
  PRIMARY_PRESET_KEY,
  buildPresetDashboards,
  generateUniquePresetName,
  isDuplicatePresetName,
  resolveDashboardsState,
  resolveEffectiveProfilePreset,
  type DashboardTabConfig,
  type ProfilePresetId,
  type SummaryLayoutConfig,
} from './utils/summaryLayout'
import { getTabDisplayName } from './pages/summary/DashboardTabsBar'

type ActiveView =
  | { type: 'summary' }
  | { type: 'plan' }
  | { type: 'journal' }
  | { type: 'sleep' }
  | { type: 'settings' }
  | { type: 'sync' }
  | { type: 'metric'; shortKey: string }

const SIDEBAR_WIDTH_KEY = 'corbase_sidebar_width'
const SIDEBAR_COLLAPSED_KEY = 'corbase_sidebar_collapsed'
const AI_WIDTH_KEY = 'corbase_ai_width'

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
  const { lang, setLang, setGender, t } = useI18n()
  const { setThemePreference, toggleTheme } = useTheme()
  const { replaceUnits } = useUnits()
  const [categories, setCategories] = useState<CategoryGroup[]>([])
  const [summary, setSummary] = useState<SummaryResponse | null>(null)
  const [summaryLoading, setSummaryLoading] = useState(true)
  const [summaryEditing, setSummaryEditing] = useState(false)
  const summaryEnteredOnceRef = useRef(false)
  const [settingsDirty, setSettingsDirty] = useState(false)
  const [configVersion, setConfigVersion] = useState(0)
  const settingsSaveRef = useRef<((recompute?: boolean) => Promise<boolean>) | null>(null)
  const [pendingNavAction, setPendingNavAction] = useState<(() => void) | null>(null)
  const [savingPendingNav, setSavingPendingNav] = useState(false)
  const [dashboardCfg, setDashboardCfg] = useState<DashboardConfigResponse | null>(null)
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const [onboardingStandalone, setOnboardingStandalone] = useState(false)
  const [wizardWindowReady, setWizardWindowReady] = useState(false)
  const [initialBootResolved, setInitialBootResolved] = useState(false)
  const [isMacFullscreen, setIsMacFullscreen] = useState(false)
  const showMacTitlebar = isMacDesktop() && !isMacFullscreen
  useEffect(() => {
    if (!isMacDesktop()) return
    let active = true
    let unlisten: (() => void) | null = null
    void subscribeWindowFullscreen((fs) => {
      if (active) setIsMacFullscreen(fs)
    })
      .then((fn) => {
        if (active) unlisten = fn
        else fn()
      })
      .catch(() => {})
    return () => {
      active = false
      unlisten?.()
    }
  }, [])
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
  const [aiMounted, setAiMounted] = useState(false)
  useEffect(() => {
    if (aiOpen) setAiMounted(true)
  }, [aiOpen])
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
  const [pendingAction, setPendingAction] = useState<'morning_briefing' | null>(null)
  const [planRefreshKey, setPlanRefreshKey] = useState(0)
  const [planFocusWeek, setPlanFocusWeek] = useState<string | null>(null)
  const [sleepFocusDay, setSleepFocusDay] = useState<string | null>(null)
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

  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1360,
  )

  const [aiWidth, setAiWidth] = useState<number>(() =>
    readStoredWidth(AI_WIDTH_KEY, DEFAULT_AI_WIDTH, MIN_AI_WIDTH, MAX_AI_WIDTH),
  )
  const [resizingAi, setResizingAi] = useState(false)
  const aiWidthRef = useRef(aiWidth)
  aiWidthRef.current = aiWidth

  const sidebarVisible = activeView.type === 'metric' && !sidebarCollapsed
  const sidebarVisibleRef = useRef(sidebarVisible)
  sidebarVisibleRef.current = sidebarVisible
  const aiOpenRef = useRef(aiOpen)
  aiOpenRef.current = aiOpen

  const effectiveSidebarWidth = useMemo(() => {
    const maxSidebar = computeMaxSidebarWidth(viewportWidth)
    return Math.min(maxSidebar, Math.max(MIN_SIDEBAR_WIDTH, sidebarWidth))
  }, [sidebarWidth, viewportWidth])
  const effectiveSidebarWidthRef = useRef(effectiveSidebarWidth)
  effectiveSidebarWidthRef.current = effectiveSidebarWidth

  const leftOccupiedWidth = sidebarVisible
    ? RAIL_WIDTH + effectiveSidebarWidth
    : RAIL_WIDTH
  const leftOccupiedWidthRef = useRef(leftOccupiedWidth)
  leftOccupiedWidthRef.current = leftOccupiedWidth

  const effectiveAiWidth = useMemo(
    () => clampAiDrawerWidth(aiWidth, viewportWidth, leftOccupiedWidth),
    [aiWidth, viewportWidth, leftOccupiedWidth],
  )
  const effectiveAiWidthRef = useRef(effectiveAiWidth)
  effectiveAiWidthRef.current = effectiveAiWidth

  useEffect(() => {
    if ((!sidebarVisible && !aiOpen) || typeof window === 'undefined') return
    const currentVw = window.innerWidth
    setViewportWidth((prev) => (prev === currentVw ? prev : currentVw))
  }, [sidebarVisible, aiOpen])

  useEffect(() => {
    let rafId: number | null = null
    const onResize = () => {
      if (rafId !== null) return
      rafId = window.requestAnimationFrame(() => {
        rafId = null
        const nextVw = window.innerWidth
        const isSidebarVisible = sidebarVisibleRef.current
        const isAiOpen = aiOpenRef.current
        if (!isSidebarVisible && !isAiOpen) return

        const nextMaxSidebar = computeMaxSidebarWidth(nextVw)
        const nextEffSidebar = Math.min(
          nextMaxSidebar,
          Math.max(MIN_SIDEBAR_WIDTH, sidebarWidthRef.current),
        )
        const nextLeftOccupied = isSidebarVisible
          ? RAIL_WIDTH + nextEffSidebar
          : RAIL_WIDTH
        const nextEffAi = clampAiDrawerWidth(
          aiWidthRef.current,
          nextVw,
          nextLeftOccupied,
        )

        const sidebarChanged =
          isSidebarVisible && nextEffSidebar !== effectiveSidebarWidthRef.current
        const aiChanged = isAiOpen && nextEffAi !== effectiveAiWidthRef.current
        if (sidebarChanged || aiChanged) {
          setViewportWidth(nextVw)
        }
      })
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [])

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
      if (sumRes.gender === 'male' || sumRes.gender === 'female') {
        setGender(sumRes.gender)
      }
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
  }, [lang, setGender])

  const handleConfigSaved = useCallback(() => {
    setConfigVersion((v) => v + 1)
    void loadGlobalData()
  }, [loadGlobalData])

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
      if (sumRes.gender === 'male' || sumRes.gender === 'female') {
        setGender(sumRes.gender)
      }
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
      version: 2,
      profile_preset: prev?.profile_preset ?? null,
      active_dashboard_id: prev?.active_dashboard_id ?? null,
      dashboards: prev?.dashboards ?? [],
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

  const isImportingData = Boolean(
    ingestStatus?.xml_reimport?.running || ingestStatus?.watcher_ingesting,
  )
  const isRecomputingStats = Boolean(
    ingestStatus?.analytics_recompute?.running ||
      ingestStatus?.analytics_recompute?.pending,
  )
  const isBackgroundBusy = isImportingData || isRecomputingStats
  const pollIntervalMs = isBackgroundBusy || !summary?.has_data ? 2000 : 5000

  useEffect(() => {
    const pollOnce = () => {
      if (document.visibilityState === 'hidden') return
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
    }
    const onVisChange = () => {
      if (document.visibilityState === 'visible') pollOnce()
    }
    const timer = window.setInterval(pollOnce, pollIntervalMs)
    document.addEventListener('visibilitychange', onVisChange)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisChange)
    }
  }, [pollIntervalMs, refreshSilently])

  const hasMarathonGoal = Boolean(summary?.marathon?.race_goal || summary?.marathon?.goal)
  const { dashboards: activeDashboards, activeDashboardId } = resolveDashboardsState(
    dashboardCfg,
    hasMarathonGoal,
  )
  const activeDashboardTab =
    activeDashboards.find((d) => d.id === activeDashboardId) ?? activeDashboards[0]
  const activeSummaryLayout = activeDashboardTab.layout
  const effectiveProfilePreset = useMemo(
    () =>
      resolveEffectiveProfilePreset({
        profilePreset: dashboardCfg?.profile_preset,
        activeDashboardPresetKey: activeDashboardTab?.preset_key,
        hasRaceGoal: hasMarathonGoal,
      }),
    [dashboardCfg?.profile_preset, activeDashboardTab?.preset_key, hasMarathonGoal],
  )

  const persistDashboards = useCallback(
    async (
      nextDashboards: DashboardTabConfig[],
      nextActiveId: string,
      nextProfilePreset?: ProfilePresetId | null,
    ) => {
      const nextActive =
        nextDashboards.find((d) => d.id === nextActiveId) ?? nextDashboards[0]
      setDashboardCfg((prev) => ({
        version: 2,
        profile_preset:
          nextProfilePreset !== undefined ? nextProfilePreset : (prev?.profile_preset ?? null),
        active_dashboard_id: nextActive.id,
        dashboards: nextDashboards,
        summary_layout: nextActive.layout,
        customized: true,
        onboarding_completed: prev?.onboarding_completed ?? false,
      }))
      try {
        const saved = await api.updateDashboardConfig({
          dashboards: nextDashboards,
          active_dashboard_id: nextActive.id,
          ...(nextProfilePreset !== undefined ? { profile_preset: nextProfilePreset } : {}),
        })
        setDashboardCfg(saved)
      } catch (err) {
        console.error('Failed to save dashboards:', err)
      }
    },
    [],
  )

  const handleSaveSummaryLayout = useCallback(
    async (next: SummaryLayoutConfig | null) => {
      if (next === null) {
        setDashboardCfg((prev) => ({
          version: 2,
          profile_preset: null,
          active_dashboard_id: null,
          dashboards: [],
          summary_layout: null,
          customized: false,
          onboarding_completed: prev?.onboarding_completed ?? false,
        }))
        try {
          const saved = await api.updateDashboardConfig({
            reset_layout: true,
            clear_profile_preset: true,
          })
          setDashboardCfg(saved)
        } catch (err) {
          console.error('Failed to reset dashboard layout:', err)
        }
        return
      }
      const nextDashboards = activeDashboards.map((tab) =>
        tab.id === activeDashboardId ? { ...tab, layout: next } : tab,
      )
      await persistDashboards(nextDashboards, activeDashboardId)
    },
    [activeDashboardId, activeDashboards, persistDashboards],
  )

  const handleSelectDashboardTab = useCallback(
    (id: string) => {
      if (id === activeDashboardId) return
      const target = activeDashboards.find((d) => d.id === id)
      if (!target) return
      setDashboardCfg((prev) => ({
        version: 2,
        profile_preset: prev?.profile_preset ?? null,
        active_dashboard_id: id,
        dashboards: activeDashboards,
        summary_layout: target.layout,
        customized: Boolean(prev?.customized),
        onboarding_completed: prev?.onboarding_completed ?? false,
      }))
      if (dashboardCfg?.customized) {
        void api
          .updateDashboardConfig({ active_dashboard_id: id })
          .then((saved) => setDashboardCfg(saved))
          .catch(() => {})
      }
    },
    [activeDashboardId, activeDashboards, dashboardCfg?.customized],
  )

  const handleAddNewTab = useCallback((): string | null => {
    if (activeDashboards.length >= MAX_DASHBOARD_TABS) return null
    const existingNames = activeDashboards.map((d) => getTabDisplayName(d, t))
    const newId = `tab_${Date.now().toString(36).slice(-5)}`
    const newTab: DashboardTabConfig = {
      id: newId,
      preset_key: null,
      name: generateUniquePresetName(t('tabCustomNew'), existingNames),
      layout: {
        hero: ['recovery'],
        kpi: ['sleep', 'hrv'],
        extra: [],
        show_workouts: false,
      },
    }
    void persistDashboards([...activeDashboards, newTab], newId)
    return newId
  }, [activeDashboards, persistDashboards, t])

  const handleRenameTab = useCallback(
    (id: string, name: string | null) => {
      const cleanName = name && name.trim() ? name.trim().slice(0, MAX_TAB_NAME_LEN) : null
      const nextDashboards = activeDashboards.map((tab) =>
        tab.id === id ? { ...tab, name: cleanName } : tab,
      )
      void persistDashboards(nextDashboards, activeDashboardId)
    },
    [activeDashboardId, activeDashboards, persistDashboards],
  )

  const handleDeleteTab = useCallback(
    (id: string) => {
      if (activeDashboards.length <= 1) return
      const nextDashboards = activeDashboards.filter((tab) => tab.id !== id)
      const nextActive =
        id === activeDashboardId ? nextDashboards[0].id : activeDashboardId
      void persistDashboards(nextDashboards, nextActive)
    },
    [activeDashboardId, activeDashboards, persistDashboards],
  )

  const handleApplyPresetAddTab = useCallback(
    (preset: ProfilePresetId) => {
      if (activeDashboards.length >= MAX_DASHBOARD_TABS) return
      const primaryKey = PRIMARY_PRESET_KEY[preset]
      if (activeDashboards.some((d) => d.preset_key === primaryKey)) return
      const generated = buildPresetDashboards(preset, { hasMarathonGoal })[0]
      const existingNames = activeDashboards.map((d) => getTabDisplayName(d, t))
      const defaultLabel = getTabDisplayName(generated, t)
      const safeName = isDuplicatePresetName(defaultLabel, existingNames)
        ? generateUniquePresetName(defaultLabel, existingNames)
        : null
      const idTaken = activeDashboards.some((d) => d.id === primaryKey)
      const newId = idTaken ? `${primaryKey}_${Date.now().toString(36).slice(-4)}` : primaryKey
      void persistDashboards(
        [...activeDashboards, { ...generated, id: newId, name: safeName }],
        newId,
      )
    },
    [activeDashboards, hasMarathonGoal, persistDashboards, t],
  )

  const handleApplyPresetRemoveTab = useCallback(
    (preset: ProfilePresetId) => {
      if (activeDashboards.length <= 1) return
      const primaryKey = PRIMARY_PRESET_KEY[preset]
      const nextDashboards = activeDashboards.filter((d) => d.preset_key !== primaryKey)
      if (nextDashboards.length === activeDashboards.length || nextDashboards.length === 0) return
      const nextActive = nextDashboards.some((d) => d.id === activeDashboardId)
        ? activeDashboardId
        : nextDashboards[0].id
      void persistDashboards(nextDashboards, nextActive)
    },
    [activeDashboardId, activeDashboards, persistDashboards],
  )

  const openAiWithPrompt = useCallback((prompt: string) => {
    setPendingAction(null)
    setPendingPrompt(prompt)
    setAiOpen(true)
  }, [])

  const openAiMorningBriefing = useCallback(() => {
    setPendingPrompt(null)
    setPendingAction('morning_briefing')
    setAiOpen(true)
  }, [])

  const handleCloseAi = useCallback(() => {
    setPendingPrompt(null)
    setPendingAction(null)
    setAiOpen(false)
  }, [])
  const handleToggleAi = useCallback(() => {
    if (aiOpen) {
      handleCloseAi()
    } else {
      setAiOpen(true)
    }
  }, [aiOpen, handleCloseAi])
  const handleClearPendingPrompt = useCallback(() => setPendingPrompt(null), [])
  const handleClearPendingAction = useCallback(() => setPendingAction(null), [])
  const handleOpenSleepRhythm = useCallback(() => {
    setSleepFocusDay(null)
    setActiveView({ type: 'sleep' })
  }, [])
  const handleOpenJournal = useCallback(() => setActiveView({ type: 'journal' }), [])
  const handleOpenUpload = useCallback(() => setActiveView({ type: 'sync' }), [])
  const handleToggleSummaryEditing = useCallback(() => setSummaryEditing((v) => !v), [])
  const handleSaveLayoutCb = useCallback(
    (next: Parameters<typeof handleSaveSummaryLayout>[0]) => {
      void handleSaveSummaryLayout(next)
    },
    [handleSaveSummaryLayout],
  )
  const handlePlanApplied = useCallback((weekStart?: string | null) => {
    setPlanRefreshKey((prev) => prev + 1)
    if (weekStart) setPlanFocusWeek(weekStart)
  }, [])
  const handleAiResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    setResizingAi(true)
  }, [])
  const handleAiResizeReset = useCallback(() => {
    if (typeof window !== 'undefined') {
      const currentVw = window.innerWidth
      setViewportWidth((prev) => (prev === currentVw ? prev : currentVw))
    }
    setAiWidth(DEFAULT_AI_WIDTH)
    try {
      window.localStorage.setItem(AI_WIDTH_KEY, String(DEFAULT_AI_WIDTH))
    } catch {
      // ignore storage errors
    }
  }, [])
  const handleSidebarResizeAutoFit = useCallback((nextWidth: number) => {
    if (typeof window !== 'undefined') {
      const currentVw = window.innerWidth
      setViewportWidth((prev) => (prev === currentVw ? prev : currentVw))
    }
    setSidebarWidth(nextWidth)
    try {
      window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(nextWidth))
    } catch {
      // ignore storage errors
    }
  }, [])
  const aiContext = useMemo(
    () => ({
      view: activeView.type,
      metric: activeView.type === 'metric' ? activeView.shortKey : null,
      range,
      as_of: summary?.as_of ?? null,
    }),
    [activeView, range, summary?.as_of],
  )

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
    (shortKey: string, initialRange: TimeRange = '1W') => {
      navigateWithGuard(() => {
        lastMetricKeyRef.current = shortKey
        setRange(initialRange)
        setActiveView({ type: 'metric', shortKey })
      })
    },
    [navigateWithGuard],
  )

  const handleOpenPlan = useCallback(() => {
    navigateWithGuard(() => setActiveView({ type: 'plan' }))
  }, [navigateWithGuard])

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
          if (!isEditableTarget(document.activeElement) && document.activeElement instanceof HTMLElement) {
            document.activeElement.blur()
          }
          toggleTheme()
        }
        return
      }

      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
        const key = e.key.toLowerCase()
        if (e.code === 'KeyK' || key === 'k') {
          e.preventDefault()
          handleToggleAi()
        } else if (e.code === 'KeyB' || key === 'b') {
          e.preventDefault()
          handleSelectMetrics()
        } else if (e.code === 'KeyE' || key === 'e') {
          if (
            activeView.type === 'summary' &&
            Boolean(summary?.has_data) &&
            !onboardingOpen &&
            !appSettingsOpen &&
            !aiOpen &&
            !hasOpenModal()
          ) {
            e.preventDefault()
            if (summaryEditing && document.activeElement instanceof HTMLInputElement) {
              document.activeElement.blur()
            }
            setSummaryEditing((prev) => !prev)
          }
        } else if (e.code === 'KeyT' || key === 't') {
          e.preventDefault()
          if (!isEditableTarget(document.activeElement) && document.activeElement instanceof HTMLElement) {
            document.activeElement.blur()
          }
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

      if (e.code === 'BracketLeft' && activeView.type === 'summary' && activeDashboards.length > 1) {
        e.preventDefault()
        const idx = activeDashboards.findIndex((d) => d.id === activeDashboardId)
        const prevIdx = (idx - 1 + activeDashboards.length) % activeDashboards.length
        handleSelectDashboardTab(activeDashboards[prevIdx].id)
      } else if (e.code === 'BracketRight' && activeView.type === 'summary' && activeDashboards.length > 1) {
        e.preventDefault()
        const idx = activeDashboards.findIndex((d) => d.id === activeDashboardId)
        const nextIdx = (idx + 1) % activeDashboards.length
        handleSelectDashboardTab(activeDashboards[nextIdx].id)
      } else if (e.code === 'Digit1') {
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
  }, [activeDashboardId, activeDashboards, activeView.type, aiOpen, appSettingsOpen, handleSelectDashboardTab, handleSelectMetrics, handleToggleAi, lang, navigateWithGuard, onboardingOpen, openAppSettings, setLang, summary?.has_data, summaryEditing, toggleTheme])

  // Drag-resize left Metrics panel and persist width
  useEffect(() => {
    if (!resizing) return

    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const currentVw = window.innerWidth
    setViewportWidth((prev) => (prev === currentVw ? prev : currentVw))

    let rafId: number | null = null
    let latestClientX: number | null = null

    const flushResize = () => {
      rafId = null
      if (latestClientX === null) return
      const clientX = latestClientX
      latestClientX = null
      const maxAllowed = computeMaxSidebarWidth(window.innerWidth)
      const clamped = Math.min(
        maxAllowed,
        Math.max(MIN_SIDEBAR_WIDTH, Math.round(clientX - RAIL_WIDTH)),
      )
      sidebarWidthRef.current = clamped
      setSidebarWidth(clamped)
    }

    const onMouseMove = (e: MouseEvent) => {
      latestClientX = e.clientX
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushResize)
      }
    }

    const onMouseUp = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
        rafId = null
      }
      if (latestClientX !== null) {
        flushResize()
      }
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
      if (rafId !== null) window.cancelAnimationFrame(rafId)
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
    const currentVw = window.innerWidth
    setViewportWidth((prev) => (prev === currentVw ? prev : currentVw))

    let rafId: number | null = null
    let latestClientX: number | null = null

    const flushResize = () => {
      rafId = null
      if (latestClientX === null) return
      const clientX = latestClientX
      latestClientX = null
      const clamped = clampAiDrawerWidth(
        window.innerWidth - clientX,
        window.innerWidth,
        leftOccupiedWidthRef.current,
      )
      aiWidthRef.current = clamped
      setAiWidth(clamped)
    }

    const onMouseMove = (e: MouseEvent) => {
      latestClientX = e.clientX
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushResize)
      }
    }

    const onMouseUp = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
        rafId = null
      }
      if (latestClientX !== null) {
        flushResize()
      }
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
      if (rafId !== null) window.cancelAnimationFrame(rafId)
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
      <Suspense
        fallback={
          <div className="flex min-h-screen w-screen items-center justify-center bg-surface-canvas">
            <Loader2 className="h-6 w-6 animate-spin text-orange-400" />
          </div>
        }
      >
        <OnboardingWizardModal
          open
          standalone
          windowReady={wizardWindowReady}
          showMacTitlebar={showMacTitlebar}
          preserveExistingDashboards={Boolean(
            dashboardCfg?.onboarding_completed || (dashboardCfg?.dashboards?.length ?? 0) > 0,
          )}
          onClose={handleOnboardingClose}
          onCompleted={handleOnboardingCompleted}
          onCelebrateMarathonGoal={triggerMarathonCelebration}
        />
      </Suspense>
    )
  }

  return (
    <div
      className={`flex h-screen w-screen flex-col overflow-hidden bg-surface-canvas text-primary ${
        resizing || resizingAi ? 'select-none' : ''
      }`}
    >
      {/* Unified Top Bar (full width, integrates macOS traffic lights) */}
      <header
        data-tauri-drag-region
        className={`flex h-12 shrink-0 items-center justify-between gap-4 border-b border-subtle/80 bg-surface-rail pr-[30px] ${
          showMacTitlebar ? 'pl-[92px]' : 'pl-6'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {activeView.type === 'metric' && sidebarCollapsed && (
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              title={`${t('expandMetricsPanel')} (${MOD_KEY}B)`}
              aria-label={t('expandMetricsPanel')}
              className={`shrink-0 rounded-control border border-subtle bg-surface-panel/70 p-1.5 text-secondary transition hover:border-strong hover:text-primary ${FOCUS_RING_CLS}`}
            >
              <PanelLeftOpen className="h-3.5 w-3.5" />
            </button>
          )}
          <div className="pointer-events-none min-w-0 truncate text-xs tracking-wider">
            {breadcrumbPrefix && (
              <>
                <span className="font-medium uppercase text-secondary">{breadcrumbPrefix}</span>
                <span className="mx-1.5 text-faint">/</span>
              </>
            )}
            <span className="font-semibold uppercase text-primary">{breadcrumbTitle}</span>
            {breadcrumbKey && (
              <span
                title={breadcrumbCode ?? undefined}
                className="ml-1.5 font-mono text-xs font-normal tracking-normal text-muted"
              >
                ({breadcrumbKey})
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {(isImportingData || isRecomputingStats) && (
            <span
              role="status"
              title={
                isImportingData
                  ? ingestStatus?.xml_reimport?.running && ingestStatus.xml_reimport.filename
                    ? `${t('bgImportActive')} (${ingestStatus.xml_reimport.filename})`
                    : t('bgImportActive')
                  : t('bgRecomputeActive')
              }
            >
              <Badge tone="info" className="h-7 gap-1.5 px-2.5">
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>{isImportingData ? t('importingDataBadge') : t('updatingStatsBadge')}</span>
              </Badge>
            </span>
          )}

          {activeView.type === 'summary' && summary?.has_data && (
            <Button
              variant={summaryEditing ? 'primary' : 'secondary'}
              size="md"
              iconOnly
              onClick={handleToggleSummaryEditing}
              title={`${summaryEditing ? t('sumDoneBtn') : t('sumCustomizeBtn')} (${MOD_KEY}E)`}
              aria-label={summaryEditing ? t('sumDoneBtn') : t('sumCustomizeBtn')}
              aria-pressed={summaryEditing}
            >
              {summaryEditing ? (
                <Save className="h-3.5 w-3.5" />
              ) : (
                <Pencil className="h-3.5 w-3.5" />
              )}
            </Button>
          )}

          <button
            type="button"
            onClick={handleToggleAi}
            title={`${activeView.type === 'plan' ? t('aiCoach') : t('aiAnalyst')} (${MOD_KEY}K)`}
            aria-pressed={aiOpen}
            className={`flex h-8 min-w-[124px] items-center justify-center gap-1.5 whitespace-nowrap rounded-control border px-3 text-xs font-medium transition ${FOCUS_RING_CLS} ${
              aiOpen
                ? 'border-orange-500/80 bg-surface-elevated text-orange-400'
                : 'border-subtle bg-surface-panel text-body hover:border-strong hover:text-primary'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 text-orange-400" />
            <span>{activeView.type === 'plan' ? t('aiCoach') : t('aiAnalyst')}</span>
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          categories={categories}
          activeView={activeView}
          onSelectSummary={() => navigateWithGuard(() => setActiveView({ type: 'summary' }))}
          onSelectMetrics={handleSelectMetrics}
          onSelectPlan={() => navigateWithGuard(() => setActiveView({ type: 'plan' }))}
          onSelectJournal={() => navigateWithGuard(() => setActiveView({ type: 'journal' }))}
          onSelectSleep={() => navigateWithGuard(() => { setSleepFocusDay(null); setActiveView({ type: 'sleep' }) })}
          onSelectSettings={() => setActiveView({ type: 'settings' })}
          onSelectSync={() => navigateWithGuard(() => setActiveView({ type: 'sync' }))}
          onSelectMetric={handleSelectMetric}
          ingestStatus={ingestStatus}
          width={effectiveSidebarWidth}
          collapsed={sidebarCollapsed}
          onToggleCollapse={toggleSidebarCollapsed}
          keyboardNavDisabled={aiOpen || appSettingsOpen}
          appSettingsOpen={appSettingsOpen}
          onOpenAppSettings={() => openAppSettings('interface')}
          resizing={resizing}
          onResizeStart={(e) => {
            e.preventDefault()
            setResizing(true)
          }}
          onResizeAutoFit={handleSidebarResizeAutoFit}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Main Content */}
          <main className="flex-1 overflow-y-scroll">
            {activeView.type === 'summary' ? (
              <SummaryPage
                data={summary}
                loading={summaryLoading}
                ingestStatus={ingestStatus}
                editing={summaryEditing}
                onSetEditing={setSummaryEditing}
                dashboards={activeDashboards}
                activeDashboardId={activeDashboardId}
                layout={activeSummaryLayout}
                isCustomized={Boolean(dashboardCfg?.customized)}
                onSaveLayout={handleSaveLayoutCb}
                onSelectTab={handleSelectDashboardTab}
                onAddNewTab={handleAddNewTab}
                onRenameTab={handleRenameTab}
                onDeleteTab={handleDeleteTab}
                onApplyPresetAddTab={handleApplyPresetAddTab}
                onApplyPresetRemoveTab={handleApplyPresetRemoveTab}
                onSelectMetric={handleSelectMetric}
                onOpenSleepRhythm={handleOpenSleepRhythm}
                onOpenJournal={handleOpenJournal}
                onOpenPlan={handleOpenPlan}
                onOpenUpload={handleOpenUpload}
                onAskMorningBriefing={openAiMorningBriefing}
                onAskAi={openAiWithPrompt}
              />
            ) : (
              <Suspense
                fallback={
                  <div className="flex h-64 items-center justify-center">
                    <Loader2 className="h-5 w-5 animate-spin text-muted" />
                  </div>
                }
              >
                {activeView.type === 'plan' ? (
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
                  <SleepRhythmPage
                    onConfigSaved={handleConfigSaved}
                    configVersion={configVersion}
                    focusDay={sleepFocusDay}
                    onClearFocusDay={() => setSleepFocusDay(null)}
                  />
                ) : activeView.type === 'settings' ? (
                  <SettingsPage
                    onConfigSaved={handleConfigSaved}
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
                    onOpenSleepRhythm={(focusDay) => {
                      setSleepFocusDay(focusDay ?? null)
                      setActiveView({ type: 'sleep' })
                    }}
                    keyboardDisabled={aiOpen || appSettingsOpen || onboardingOpen}
                  />
                )}
              </Suspense>
            )}
          </main>
        </div>

        {aiMounted && (
          <Suspense fallback={null}>
            <AiDrawer
              open={aiOpen}
              onClose={handleCloseAi}
              summary={summary}
              context={aiContext}
              profilePreset={effectiveProfilePreset}
              pendingPrompt={pendingPrompt}
              onClearPendingPrompt={handleClearPendingPrompt}
              pendingAction={pendingAction}
              onClearPendingAction={handleClearPendingAction}
              onPlanApplied={handlePlanApplied}
              onOpenPlan={handleOpenPlan}
              width={effectiveAiWidth}
              resizing={resizingAi}
              onResizeStart={handleAiResizeStart}
              onResizeReset={handleAiResizeReset}
            />
          </Suspense>
        )}
      </div>

      {appSettingsOpen && (
        <Suspense fallback={null}>
          <AppSettingsModal
            open={appSettingsOpen}
            activeTab={appSettingsTab}
            onTabChange={setAppSettingsTab}
            isAppleOs={IS_APPLE_OS}
            onClose={() => setAppSettingsOpen(false)}
            onDataRestored={() => {
              void loadGlobalData()
              void api
                .getUiPreferences()
                .then((prefs) => {
                  if (prefs.persisted && (prefs.lang === 'ru' || prefs.lang === 'en')) {
                    setLang(prefs.lang)
                  }
                  if (prefs.theme_persisted && isThemePreference(prefs.theme)) {
                    setThemePreference(prefs.theme)
                  }
                  if (prefs.units_persisted && prefs.units) {
                    replaceUnits(sanitizeUnitPreferences(prefs.units))
                  }
                })
                .catch(() => {})
            }}
            updateCheckTrigger={updateCheckTrigger}
          />
        </Suspense>
      )}

      {onboardingOpen && (
        <Suspense fallback={null}>
          <OnboardingWizardModal
            open={onboardingOpen}
            preserveExistingDashboards={Boolean(
              dashboardCfg?.onboarding_completed || (dashboardCfg?.dashboards?.length ?? 0) > 0,
            )}
            onClose={handleOnboardingClose}
            onCompleted={handleOnboardingCompleted}
            onCelebrateMarathonGoal={triggerMarathonCelebration}
          />
        </Suspense>
      )}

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
        <h3 className="text-sm font-semibold text-primary">{t('unsavedSettingsTitle')}</h3>
        <p className="mt-2 text-xs leading-relaxed text-secondary">{t('unsavedSettingsBody')}</p>
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <Button
            variant="secondary"
            size="md"
            disabled={savingPendingNav}
            onClick={() => setPendingNavAction(null)}
          >
            {t('unsavedSettingsStay')}
          </Button>
          <Button
            variant="danger"
            size="md"
            disabled={savingPendingNav}
            onClick={() => {
              const fn = pendingNavAction
              setSettingsDirty(false)
              setPendingNavAction(null)
              fn?.()
            }}
          >
            {t('unsavedSettingsDiscard')}
          </Button>
          <Button
            variant="primary"
            size="md"
            disabled={savingPendingNav}
            onClick={() => {
              void (async () => {
                setSavingPendingNav(true)
                const ok = await settingsSaveRef.current?.()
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
          >
            {savingPendingNav ? t('savingBtn') : t('unsavedSettingsSave')}
          </Button>
        </div>
      </Modal>

      {zoomBadgePct !== null && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed right-5 bottom-5 z-50 rounded-control border border-strong/80 bg-surface-elevated/95 px-2.5 py-1 font-mono text-xs font-medium text-primary shadow-xl backdrop-blur"
        >
          {zoomBadgePct}%
        </div>
      )}
    </div>
  )
}
