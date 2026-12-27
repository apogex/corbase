import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import {
  AlertCircle,
  Brain,
  CalendarRange,
  ChevronDown,
  ChevronRight,
  Download,
  Droplet,
  Ear,
  Flame,
  FolderOpen,
  Footprints,
  Heart,
  LayoutDashboard,
  LineChart,
  Loader2,
  Moon,
  NotebookPen,
  PanelLeftClose,
  Pill,
  Scale,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Thermometer,
  Utensils,
  Wind,
  X,
} from 'lucide-react'
import type { CategoryGroup, IngestStatusResponse } from '../api/client'
import brandIcon from '../assets/brand-icon.png'
import { useI18n } from '../i18n/context'
import { formatDate } from '../utils/format'
import { hasOpenModal, isEditableTarget } from '../utils/hotkeys'
import {
  buildMetricsTree,
  categoryNodeId,
  metricNodeId,
  resolveFallbackNodeId,
  stepMetricsTreeNav,
  type MetricsTreeKey,
} from '../utils/metricsTreeNav'
import { MOD_KEY } from '../utils/platform'
import { computeAutoFitSidebarWidth } from '../utils/sidebarWidth'
import { FOCUS_RING_CLS } from './ui'

export const RAIL_WIDTH = 58

interface SidebarProps {
  categories: CategoryGroup[]
  activeView:
    | { type: 'summary' }
    | { type: 'plan' }
    | { type: 'journal' }
    | { type: 'sleep' }
    | { type: 'settings' }
    | { type: 'sync' }
    | { type: 'metric'; shortKey: string }
  onSelectSummary: () => void
  onSelectMetrics: () => void
  onSelectPlan: () => void
  onSelectJournal: () => void
  onSelectSleep: () => void
  onSelectSettings: () => void
  onSelectSync: () => void
  onSelectMetric: (shortKey: string) => void
  ingestStatus: IngestStatusResponse | null
  width: number
  collapsed: boolean
  onToggleCollapse: () => void
  keyboardNavDisabled?: boolean
  appSettingsOpen: boolean
  onOpenAppSettings: () => void
  onOpenAbout: () => void
  resizing: boolean
  onResizeStart: (e: MouseEvent<HTMLDivElement>) => void
  onResizeAutoFit: (nextWidth: number) => void
}

const CATEGORY_ICONS: Record<string, typeof Heart> = {
  'Training & Readiness': Sparkles,
  Activity: Flame,
  'Body Measurements': Scale,
  'Cycle Tracking': Droplet,
  Hearing: Ear,
  Heart: Heart,
  Medications: Pill,
  'Mental Wellbeing': Brain,
  Mobility: Footprints,
  Nutrition: Utensils,
  Respiratory: Wind,
  Sleep: Moon,
  Symptoms: AlertCircle,
  Vitals: Thermometer,
  'Other Data': FolderOpen,
}

const CATEGORY_COLORS: Record<string, string> = {
  'Training & Readiness': 'text-emerald-400',
  Activity: 'text-orange-400',
  'Body Measurements': 'text-violet-400',
  'Cycle Tracking': 'text-pink-400',
  Hearing: 'text-sky-400',
  Heart: 'text-rose-400',
  Medications: 'text-teal-400',
  'Mental Wellbeing': 'text-cyan-400',
  Mobility: 'text-amber-400',
  Nutrition: 'text-lime-400',
  Respiratory: 'text-blue-400',
  Sleep: 'text-indigo-400',
  Symptoms: 'text-red-400',
  Vitals: 'text-emerald-300',
  'Other Data': 'text-secondary',
}

const RAIL_TOOLTIP_CLASS =
  'pointer-events-none invisible opacity-0 group-hover:visible group-hover:opacity-100 absolute left-full ml-[18px] z-50 inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-strong/80 bg-surface-elevated px-2.5 py-1 text-xs font-medium text-primary shadow-xl transition-opacity duration-100'

export function Sidebar({
  categories,
  activeView,
  onSelectSummary,
  onSelectMetrics,
  onSelectPlan,
  onSelectJournal,
  onSelectSleep,
  onSelectSettings,
  onSelectSync,
  onSelectMetric,
  ingestStatus,
  width,
  collapsed,
  onToggleCollapse,
  keyboardNavDisabled = false,
  appSettingsOpen,
  onOpenAppSettings,
  onOpenAbout,
  resizing,
  onResizeStart,
  onResizeAutoFit,
}: SidebarProps) {
  const { lang, t } = useI18n()
  const [query, setQuery] = useState('')
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const treeNavRef = useRef<HTMLElement | null>(null)
  const nodeRefs = useRef<Map<string, HTMLButtonElement>>(new Map())
  const [showEmpty, setShowEmpty] = useState(false)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [keyboardFocusId, setKeyboardFocusId] = useState<string | null>(null)
  const pendingSearchFocusRef = useRef(false)

  const activeMetricShortKey = activeView.type === 'metric' ? activeView.shortKey : null

  useEffect(() => {
    if (!activeMetricShortKey) return
    for (const cat of categories) {
      if (cat.metrics.some((m) => m.short_key === activeMetricShortKey)) {
        const catKey = cat.key ?? cat.name
        setExpanded((prev) => (prev[catKey] ? prev : { ...prev, [catKey]: true }))
        break
      }
    }
  }, [activeMetricShortKey, categories])

  const toggleCat = (catKey: string) => {
    setExpanded((prev) => ({ ...prev, [catKey]: !prev[catKey] }))
  }

  const { groups: treeGroups, nodes: treeNodes } = useMemo(
    () => buildMetricsTree(categories, { query, showEmpty, expanded }),
    [categories, query, showEmpty, expanded],
  )

  const totalAvailable = categories.reduce((sum, cat) => sum + (cat.available_count || 0), 0)

  const stubCount = ingestStatus?.icloud_stubs?.length ?? 0
  const isImporting = Boolean(
    ingestStatus?.watcher_ingesting || ingestStatus?.xml_reimport?.running,
  )
  const isUpdating = Boolean(
    isImporting ||
      ingestStatus?.analytics_recompute?.running ||
      ingestStatus?.analytics_recompute?.pending,
  )

  const syncTooltip = isImporting
    ? t('bgImportActive')
    : isUpdating
      ? t('bgRecomputeActive')
      : stubCount > 0
        ? `${t('importSync')} · ${stubCount} ${t('iCloudSuffix')}`
        : ingestStatus?.latest_analytics_day
          ? `${t('importSync')} · ${formatDate(ingestStatus.latest_analytics_day, lang)}`
          : `${t('importSync')} · ${t('noData')}`

  const showMetricsDrawer = activeView.type === 'metric' && !collapsed

  const setTreeNodeRef = useCallback((id: string) => {
    return (el: HTMLButtonElement | null) => {
      if (el) nodeRefs.current.set(id, el)
      else nodeRefs.current.delete(id)
    }
  }, [])

  const focusTreeNode = useCallback((id: string, viaKeyboard = true) => {
    const el = nodeRefs.current.get(id)
    if (el) {
      el.focus({ preventScroll: true })
      el.scrollIntoView({ block: 'nearest' })
    }
    setKeyboardFocusId(viaKeyboard ? id : null)
  }, [])

  useEffect(() => {
    if (!showMetricsDrawer) {
      setKeyboardFocusId(null)
      return
    }
    if (pendingSearchFocusRef.current) {
      pendingSearchFocusRef.current = false
      window.requestAnimationFrame(() => {
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      })
    }
  }, [showMetricsDrawer])

  useEffect(() => {
    if (activeView.type !== 'metric' || keyboardNavDisabled) return

    const onSlashSearch = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      if (e.code !== 'Slash') return
      if (isEditableTarget(e.target) || hasOpenModal()) return

      e.preventDefault()
      if (collapsed) {
        pendingSearchFocusRef.current = true
        onToggleCollapse()
      } else {
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      }
    }

    window.addEventListener('keydown', onSlashSearch)
    return () => window.removeEventListener('keydown', onSlashSearch)
  }, [activeView.type, collapsed, keyboardNavDisabled, onToggleCollapse])

  useEffect(() => {
    if (!showMetricsDrawer || keyboardNavDisabled) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      if (
        e.key !== 'ArrowDown' &&
        e.key !== 'ArrowUp' &&
        e.key !== 'ArrowLeft' &&
        e.key !== 'ArrowRight' &&
        e.key !== 'Enter'
      ) {
        return
      }

      const target = e.target
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          Boolean(target.closest('[role="dialog"]')))
      ) {
        return
      }

      const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const focusedTreeId =
        activeEl && treeNavRef.current?.contains(activeEl)
          ? (activeEl.dataset.treeId ?? null)
          : null

      const key = e.key as MetricsTreeKey
      if (key === 'Enter' && focusedTreeId === null) {
        return
      }

      const currentId =
        focusedTreeId ?? resolveFallbackNodeId(treeNodes, categories, activeMetricShortKey)
      if (!currentId) return

      e.preventDefault()

      const action = stepMetricsTreeNav(treeNodes, currentId, key)
      if (action.type === 'focus') {
        focusTreeNode(action.id, true)
      } else if (action.type === 'set-expanded') {
        setExpanded((prev) => ({ ...prev, [action.catKey]: action.expanded }))
        focusTreeNode(action.focusId, true)
      } else if (action.type === 'select-metric') {
        onSelectMetric(action.shortKey)
        focusTreeNode(action.focusId, true)
      } else if (focusedTreeId === null) {
        focusTreeNode(currentId, true)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    showMetricsDrawer,
    keyboardNavDisabled,
    treeNodes,
    categories,
    activeMetricShortKey,
    focusTreeNode,
    onSelectMetric,
  ])

  const primaryItems = [
    {
      id: 'summary',
      label: t('summary'),
      hotkey: '1',
      icon: LayoutDashboard,
      active: activeView.type === 'summary',
      onClick: onSelectSummary,
      iconColor: 'text-orange-400',
      activeBox: 'bg-surface-active text-orange-400 ring-1 ring-inset ring-orange-500/70 shadow-sm shadow-orange-500/15',
      barColor: 'bg-orange-400',
    },
    {
      id: 'metric',
      label: t('metrics'),
      hotkey: '2',
      icon: LineChart,
      active: activeView.type === 'metric',
      onClick: onSelectMetrics,
      iconColor: 'text-violet-400',
      activeBox: 'bg-surface-active text-violet-400 ring-1 ring-inset ring-violet-500/70 shadow-sm shadow-violet-500/15',
      barColor: 'bg-violet-400',
    },
    {
      id: 'plan',
      label: t('trainingPlan'),
      hotkey: '3',
      icon: CalendarRange,
      active: activeView.type === 'plan',
      onClick: onSelectPlan,
      iconColor: 'text-sky-400',
      activeBox: 'bg-surface-active text-sky-400 ring-1 ring-inset ring-sky-500/70 shadow-sm shadow-sky-500/15',
      barColor: 'bg-sky-400',
    },
    {
      id: 'journal',
      label: t('journal'),
      hotkey: '4',
      icon: NotebookPen,
      active: activeView.type === 'journal',
      onClick: onSelectJournal,
      iconColor: 'text-emerald-400',
      activeBox: 'bg-surface-active text-emerald-400 ring-1 ring-inset ring-emerald-500/70 shadow-sm shadow-emerald-500/15',
      barColor: 'bg-emerald-400',
    },
    {
      id: 'sleep',
      label: t('sleepRhythm'),
      hotkey: '5',
      icon: Moon,
      active: activeView.type === 'sleep',
      onClick: onSelectSleep,
      iconColor: 'text-indigo-400',
      activeBox: 'bg-surface-active text-indigo-400 ring-1 ring-inset ring-indigo-500/70 shadow-sm shadow-indigo-500/15',
      barColor: 'bg-indigo-400',
    },
    // Athlete Settings always stays as the final item of the upper navigation list
    {
      id: 'settings',
      label: t('athleteSettings'),
      hotkey: '6',
      icon: SlidersHorizontal,
      active: activeView.type === 'settings',
      onClick: onSelectSettings,
      iconColor: 'text-amber-400',
      activeBox: 'bg-surface-active text-amber-300 ring-1 ring-inset ring-amber-500/70 shadow-sm shadow-amber-500/15',
      barColor: 'bg-amber-400',
    },
  ]

  return (
    <div className="relative flex h-full shrink-0">
      {/* Part 1: Fixed 58px Icon Rail */}
      <aside
        style={{ width: RAIL_WIDTH }}
        className="relative z-30 flex h-full shrink-0 flex-col items-center border-r border-subtle/80 bg-surface-rail"
      >
        {/* Brand Squircle (exact h-14 match with main utility header) */}
        <div className="flex h-14 w-full shrink-0 items-center justify-center border-b border-subtle/80">
          <div className="group relative flex h-9 w-9 items-center justify-center">
            <button
              type="button"
              onClick={onOpenAbout}
              aria-label={t('aboutApp')}
              className="hm-brand-heartbeat flex h-9 w-9 items-center justify-center rounded-panel"
            >
              <img
                src={brandIcon}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="h-8 w-8 shrink-0 select-none corbase-brand-glow"
              />
            </button>
            <span className={RAIL_TOOLTIP_CLASS}>
              <span>{t('aboutApp')}</span>
            </span>
          </div>
        </div>

        {/* Primary Sections */}
        <nav className="flex flex-1 flex-col items-center gap-1.5 pt-6 pb-3">
          {primaryItems.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                aria-label={item.label}
                className={`group relative flex h-10 w-10 items-center justify-center rounded-panel transition ${
                  item.active
                    ? item.activeBox
                    : 'text-secondary hover:bg-surface-subtle/70 hover:text-primary'
                }`}
              >
                {item.active && (
                  <span
                    className={`absolute -left-[9px] h-5 w-1 rounded-r ${item.barColor}`}
                  />
                )}
                <Icon className={`h-4 w-4 shrink-0 ${item.iconColor}`} />
                <span className={RAIL_TOOLTIP_CLASS}>
                  <span>{item.label}</span>
                  <kbd className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-secondary">
                    {item.hotkey}
                  </kbd>
                </span>
              </button>
            )
          })}
          {/* Import & Sync (6th colored item in upper rail) */}
          <button
            type="button"
            onClick={onSelectSync}
            aria-label={t('importSync')}
            className={`group relative flex h-10 w-10 items-center justify-center rounded-panel transition ${
              activeView.type === 'sync'
                ? 'bg-surface-active text-cyan-400 ring-1 ring-inset ring-cyan-500/70 shadow-sm shadow-cyan-500/15'
                : 'text-secondary hover:bg-surface-subtle/70 hover:text-primary'
            }`}
          >
            {activeView.type === 'sync' && (
              <span className="absolute -left-[9px] h-5 w-1 rounded-r bg-cyan-400" />
            )}
            <Download
              className={`h-4 w-4 shrink-0 ${
                isUpdating
                  ? 'text-sky-400'
                  : stubCount > 0
                    ? 'text-amber-400'
                    : 'text-cyan-400'
              }`}
            />
            {isUpdating ? (
              <Loader2 className="absolute top-1.5 right-1.5 h-2.5 w-2.5 animate-spin text-sky-400" />
            ) : stubCount > 0 ? (
              <span className="absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-amber-400" />
            ) : null}
            <span className={RAIL_TOOLTIP_CLASS}>
              <span>{syncTooltip}</span>
              <kbd className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-secondary">
                7
              </kbd>
            </span>
          </button>
        </nav>

        {/* Bottom System Utilities (App Settings gear aligned with Metrics footer divider) */}
        <div className="flex h-12 w-full shrink-0 items-center justify-center border-t border-subtle/80">
          <button
            type="button"
            onClick={onOpenAppSettings}
            aria-label={t('appSettings')}
            className={`group relative flex h-10 w-10 items-center justify-center rounded-panel transition ${
              appSettingsOpen
                ? 'bg-surface-active text-primary ring-1 ring-inset ring-strong/80 shadow-sm'
                : 'text-secondary hover:bg-surface-subtle/70 hover:text-primary'
            }`}
          >
            <Settings className="h-4 w-4 shrink-0" />
            <span className={RAIL_TOOLTIP_CLASS}>
              <span>{t('appSettings')}</span>
              <kbd className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-secondary">
                {MOD_KEY},
              </kbd>
            </span>
          </button>
        </div>
      </aside>

      {/* Part 2: Contextual Metrics Drawer Panel (only when in Metrics mode and not collapsed) */}
      {showMetricsDrawer && (
        <aside
          style={{ width }}
          className="relative flex h-full shrink-0 flex-col border-r border-subtle/80 bg-surface-panel"
        >
          {/* Metrics Panel Header (exact h-14 match) */}
          <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-subtle/80 px-3.5">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold uppercase tracking-wider text-primary">
                {t('metrics')}
              </div>
              <div className="truncate text-[11px] text-secondary">
                {totalAvailable} · {t('metricsCatalogSubtitle')}
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleCollapse}
              title={`${t('collapseMetricsPanel')} (${MOD_KEY}B)`}
              aria-label={t('collapseMetricsPanel')}
              className={`shrink-0 rounded-control p-1.5 text-secondary transition hover:bg-surface-subtle hover:text-primary ${FOCUS_RING_CLS}`}
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          </div>

          {/* Search Input */}
          <div className="shrink-0 px-3 pt-6 pb-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-muted" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    if (query) {
                      setQuery('')
                    } else {
                      e.currentTarget.blur()
                    }
                  } else if (e.key === 'ArrowDown' && treeNodes.length > 0) {
                    e.preventDefault()
                    focusTreeNode(treeNodes[0].id, true)
                  }
                }}
                placeholder={t('filterMetrics')}
                title={`${t('filterMetrics')} (/)`}
                className="w-full rounded-control border border-subtle bg-surface-canvas py-1.5 pr-7 pl-8 text-xs text-body placeholder-muted focus:border-focus focus:outline-none"
              />
              {query.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('')
                    searchInputRef.current?.focus()
                  }}
                  aria-label={lang === 'ru' ? 'Очистить поиск' : 'Clear filter'}
                  title={lang === 'ru' ? 'Очистить' : 'Clear'}
                  className={`absolute inset-y-0 right-1.5 flex items-center rounded-control-sm p-0.5 text-secondary transition hover:text-primary ${FOCUS_RING_CLS}`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded bg-surface-subtle/90 px-1.5 py-0.5 font-mono text-[10px] text-secondary">
                  /
                </kbd>
              )}
            </div>
          </div>

          {/* Scrollable Category Tree */}
          <nav
            ref={treeNavRef}
            role="tree"
            aria-label={t('metrics')}
            onBlur={(e) => {
              const next = e.relatedTarget
              if (!(next instanceof Node) || !treeNavRef.current?.contains(next)) {
                setKeyboardFocusId(null)
              }
            }}
            className="flex-1 space-y-1 overflow-y-auto px-2.5 py-1"
          >
            {treeGroups.map(({ cat, catKey, filteredMetrics, isOpen }) => {
              const Icon = CATEGORY_ICONS[catKey] ?? FolderOpen
              const color = CATEGORY_COLORS[catKey] ?? 'text-secondary'
              const catId = categoryNodeId(catKey)
              const isCatKbFocused = keyboardFocusId === catId

              return (
                <div key={catKey} className="space-y-0.5">
                  <button
                    ref={setTreeNodeRef(catId)}
                    type="button"
                    role="treeitem"
                    aria-expanded={isOpen}
                    data-tree-id={catId}
                    onClick={() => {
                      setKeyboardFocusId(null)
                      toggleCat(catKey)
                    }}
                    className={`flex w-full items-center justify-between rounded-control px-2.5 py-1.5 text-left text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/70 focus-visible:ring-offset-1 focus-visible:ring-offset-surface-panel ${
                      isCatKbFocused
                        ? 'bg-surface-subtle/70 text-primary ring-1 ring-focus/80'
                        : 'text-body-muted hover:bg-surface-subtle/50 hover:text-primary'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Icon className={`h-3.5 w-3.5 shrink-0 ${color}`} />
                      <span className="truncate">{cat.name}</span>
                    </span>
                    <span className="flex items-center gap-1.5 text-[11px] text-muted">
                      <span
                        className={`rounded-control-sm px-1.5 py-0.5 tabular-nums ${
                          cat.available_count > 0
                            ? 'bg-surface-subtle/80 text-secondary'
                            : 'bg-surface-canvas/70 text-muted'
                        }`}
                      >
                        {cat.available_count}
                      </span>
                      {isOpen ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="ml-3 space-y-0.5 border-l border-subtle/70 pl-2">
                      {filteredMetrics.length === 0 ? (
                        <div className="px-2 py-1 text-[11px] text-faint">
                          {t('noMetricsRecorded')}
                        </div>
                      ) : (
                        filteredMetrics.map((m) => {
                          const isActive =
                            activeView.type === 'metric' && activeView.shortKey === m.short_key
                          const metricId = metricNodeId(m.short_key)
                          const isMetricKbFocused = keyboardFocusId === metricId
                          return (
                            <button
                              key={m.code}
                              ref={setTreeNodeRef(metricId)}
                              type="button"
                              role="treeitem"
                              aria-selected={isActive}
                              data-tree-id={metricId}
                              onClick={() => {
                                setKeyboardFocusId(null)
                                onSelectMetric(m.short_key)
                              }}
                              title={m.display_name}
                              className={`flex w-full items-center justify-between gap-2 rounded-control-sm px-2 py-1.5 text-left text-[11px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/70 focus-visible:ring-offset-1 focus-visible:ring-offset-surface-panel ${
                                isMetricKbFocused
                                  ? isActive
                                    ? 'bg-surface-active font-medium text-orange-300 ring-1 ring-orange-500/70'
                                    : 'bg-surface-subtle/70 text-primary ring-1 ring-focus/80'
                                  : isActive
                                    ? 'bg-surface-active font-medium text-orange-300 ring-1 ring-orange-500/50'
                                    : m.has_data
                                      ? 'text-body-muted hover:bg-surface-subtle/40 hover:text-primary'
                                      : 'text-faint hover:bg-surface-subtle/30 hover:text-secondary'
                              }`}
                            >
                              <span className="truncate">{m.display_name}</span>
                            </button>
                          )
                        })
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </nav>

          {/* Pinned Footer inside Metrics Panel (exact h-12 match with Icon Rail footer) */}
          <div className="flex h-12 shrink-0 items-center border-t border-subtle/80 px-2.5">
            <label className="flex w-full cursor-pointer items-center justify-between rounded-control px-2.5 py-1.5 text-[11px] text-secondary hover:bg-surface-subtle/40 hover:text-body">
              <span>{t('showEmptyCategories')}</span>
              <input
                type="checkbox"
                checked={showEmpty}
                onChange={(e) => setShowEmpty(e.target.checked)}
                className="accent-orange-500"
              />
            </label>
          </div>

          {/* Right-edge separator: single border at rest, double line on hover/resize */}
          <div
            role="separator"
            aria-orientation="vertical"
            title={t('sidebarAutoFitHint')}
            onMouseDown={onResizeStart}
            onDoubleClick={() => {
              const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1280
              const nextWidth = computeAutoFitSidebarWidth(treeGroups, {
                viewportWidth,
              })
              onResizeAutoFit(nextWidth)
            }}
            className={`group absolute top-0 right-0 z-20 flex h-full w-[5px] translate-x-1/2 cursor-col-resize justify-between transition-colors before:absolute before:-inset-x-1 before:inset-y-0 before:content-[''] ${
              resizing ? 'bg-surface-canvas' : 'bg-transparent hover:bg-surface-canvas'
            }`}
          >
            <div
              className={`h-full w-px transition-colors ${
                resizing ? 'bg-orange-500/80' : 'bg-transparent group-hover:bg-orange-500/80'
              }`}
            />
            <div
              className={`h-full w-px transition-colors ${
                resizing ? 'bg-orange-500/80' : 'bg-transparent group-hover:bg-orange-500/80'
              }`}
            />
          </div>
        </aside>
      )}
    </div>
  )
}
