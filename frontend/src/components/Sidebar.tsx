import { useEffect, useRef, useState, type MouseEvent } from 'react'
import {
  Activity,
  AlertCircle,
  Brain,
  CalendarDays,
  CalendarRange,
  ChevronDown,
  ChevronRight,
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
  PanelLeftClose,
  Pill,
  Scale,
  Search,
  SlidersHorizontal,
  Sparkles,
  Thermometer,
  Upload,
  Utensils,
  Wind,
  X,
} from 'lucide-react'
import type { CategoryGroup, IngestStatusResponse } from '../api/client'
import { useI18n } from '../i18n/context'
import { formatDate } from '../utils/format'

export const RAIL_WIDTH = 58

interface SidebarProps {
  categories: CategoryGroup[]
  activeView:
    | { type: 'summary' }
    | { type: 'plan' }
    | { type: 'journal' }
    | { type: 'settings' }
    | { type: 'sync' }
    | { type: 'metric'; shortKey: string }
  onSelectSummary: () => void
  onSelectMetrics: () => void
  onSelectPlan: () => void
  onSelectJournal: () => void
  onSelectSettings: () => void
  onSelectSync: () => void
  onSelectMetric: (shortKey: string) => void
  ingestStatus: IngestStatusResponse | null
  width: number
  collapsed: boolean
  onToggleCollapse: () => void
  resizing: boolean
  onResizeStart: (e: MouseEvent<HTMLDivElement>) => void
  onResizeReset: () => void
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
  'Other Data': 'text-zinc-400',
}

const RAIL_TOOLTIP_CLASS =
  'pointer-events-none invisible opacity-0 group-hover:visible group-hover:opacity-100 absolute left-full ml-[18px] z-50 inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-zinc-700/80 bg-[#14141c] px-2.5 py-1 text-xs font-medium text-zinc-100 shadow-xl transition-opacity duration-100'

export function Sidebar({
  categories,
  activeView,
  onSelectSummary,
  onSelectMetrics,
  onSelectPlan,
  onSelectJournal,
  onSelectSettings,
  onSelectSync,
  onSelectMetric,
  ingestStatus,
  width,
  collapsed,
  onToggleCollapse,
  resizing,
  onResizeStart,
  onResizeReset,
}: SidebarProps) {
  const { lang, t } = useI18n()
  const [query, setQuery] = useState('')
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const [showEmpty, setShowEmpty] = useState(false)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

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

  const q = query.trim().toLowerCase()

  const toggleCat = (catKey: string) => {
    setExpanded((prev) => ({ ...prev, [catKey]: !prev[catKey] }))
  }

  const visibleCategories = categories.filter((c) => {
    const catKey = c.key ?? c.name
    if (q) {
      return (
        c.name.toLowerCase().includes(q) ||
        catKey.toLowerCase().includes(q) ||
        c.metrics.some((m) => m.display_name.toLowerCase().includes(q))
      )
    }
    return showEmpty || c.has_data
  })

  const totalAvailable = categories.reduce((sum, cat) => sum + (cat.available_count || 0), 0)

  const stubCount = ingestStatus?.icloud_stubs?.length ?? 0
  const isUpdating = Boolean(
    ingestStatus?.analytics_recompute?.running ||
      ingestStatus?.analytics_recompute?.pending ||
      ingestStatus?.watcher_ingesting ||
      ingestStatus?.xml_reimport?.running,
  )

  const syncTooltip = isUpdating
    ? t('bgRecomputeActive')
    : stubCount > 0
      ? `${t('importSync')} · ${stubCount} ${t('iCloudSuffix')}`
      : ingestStatus?.latest_analytics_day
        ? `${t('importSync')} · ${formatDate(ingestStatus.latest_analytics_day, lang)}`
        : `${t('importSync')} · ${t('noData')}`

  const showMetricsDrawer = activeView.type === 'metric' && !collapsed

  const primaryItems = [
    {
      id: 'summary',
      label: t('summary'),
      hotkey: '1',
      icon: LayoutDashboard,
      active: activeView.type === 'summary',
      onClick: onSelectSummary,
      iconColor: 'text-orange-400',
      activeBox: 'bg-[#16161f] text-orange-400 ring-1 ring-inset ring-orange-500/70 shadow-sm shadow-orange-500/15',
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
      activeBox: 'bg-[#16161f] text-violet-400 ring-1 ring-inset ring-violet-500/70 shadow-sm shadow-violet-500/15',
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
      activeBox: 'bg-[#16161f] text-sky-400 ring-1 ring-inset ring-sky-500/70 shadow-sm shadow-sky-500/15',
      barColor: 'bg-sky-400',
    },
    {
      id: 'journal',
      label: t('journal'),
      hotkey: '4',
      icon: CalendarDays,
      active: activeView.type === 'journal',
      onClick: onSelectJournal,
      iconColor: 'text-emerald-400',
      activeBox: 'bg-[#16161f] text-emerald-400 ring-1 ring-inset ring-emerald-500/70 shadow-sm shadow-emerald-500/15',
      barColor: 'bg-emerald-400',
    },
    // Athlete Settings always stays as the final item of the upper navigation list
    {
      id: 'settings',
      label: t('athleteSettings'),
      hotkey: '5',
      icon: SlidersHorizontal,
      active: activeView.type === 'settings',
      onClick: onSelectSettings,
      iconColor: 'text-amber-400',
      activeBox: 'bg-[#16161f] text-amber-300 ring-1 ring-inset ring-amber-500/70 shadow-sm shadow-amber-500/15',
      barColor: 'bg-amber-400',
    },
  ]

  return (
    <div className="relative flex h-full shrink-0">
      {/* Part 1: Fixed 58px Icon Rail */}
      <aside
        style={{ width: RAIL_WIDTH }}
        className="relative z-30 flex h-full shrink-0 flex-col items-center border-r border-zinc-800/80 bg-[#09090c]"
      >
        {/* Brand Squircle (exact h-14 match with main utility header) */}
        <div className="flex h-14 w-full shrink-0 items-center justify-center border-b border-zinc-800/80">
          <button
            type="button"
            onClick={onSelectSummary}
            aria-label="Health Monitor"
            className="group relative flex h-9 w-9 items-center justify-center rounded-xl transition hover:scale-105"
          >
            <div className="relative flex h-8 w-8 shrink-0 items-center justify-center">
              <svg
                viewBox="0 0 100 100"
                aria-hidden="true"
                className="absolute inset-0 h-full w-full drop-shadow-[0_4px_10px_rgba(255,159,10,0.32)]"
              >
                <defs>
                  <linearGradient id="hm-apple-squircle-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#ffb340" />
                    <stop offset="100%" stopColor="#ff9f0a" />
                  </linearGradient>
                </defs>
                <path
                  d="M 27,0 H 73 C 91.5,0 100,8.5 100,27 V 73 C 100,91.5 91.5,100 73,100 H 27 C 8.5,100 0,91.5 0,73 V 27 C 0,8.5 8.5,0 27,0 Z"
                  fill="url(#hm-apple-squircle-grad)"
                />
                <path
                  d="M 27.5,1.5 H 72.5 C 90,1.5 98.5,10 98.5,27.5 V 72.5 C 98.5,90 90,98.5 72.5,98.5 H 27.5 C 10,98.5 1.5,90 1.5,72.5 V 27.5 C 1.5,10 10,1.5 27.5,1.5 Z"
                  fill="none"
                  stroke="rgba(255,255,255,0.18)"
                  strokeWidth="2.5"
                />
              </svg>
              <Activity className="relative h-4 w-4 text-black" strokeWidth={2.5} />
            </div>
          </button>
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
                className={`group relative flex h-10 w-10 items-center justify-center rounded-xl transition ${
                  item.active
                    ? item.activeBox
                    : 'text-zinc-400 hover:bg-zinc-800/70 hover:text-white'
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
                  <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                    {item.hotkey}
                  </kbd>
                </span>
              </button>
            )
          })}
        </nav>

        {/* Bottom System Utilities (Sync only, aligned with Metrics footer divider) */}
        <div className="flex h-12 w-full shrink-0 items-center justify-center border-t border-zinc-800/80">
          <button
            type="button"
            onClick={onSelectSync}
            aria-label={t('importSync')}
            className={`group relative flex h-10 w-10 items-center justify-center rounded-xl transition ${
              activeView.type === 'sync'
                ? 'bg-[#16161f] text-cyan-400 ring-1 ring-inset ring-cyan-500/70 shadow-sm shadow-cyan-500/15'
                : 'text-zinc-400 hover:bg-zinc-800/70 hover:text-white'
            }`}
          >
            {activeView.type === 'sync' && (
              <span className="absolute -left-[9px] h-5 w-1 rounded-r bg-cyan-400" />
            )}
            <Upload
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
            ) : (
              <span
                className={`absolute top-2 right-2 h-1.5 w-1.5 rounded-full ${
                  stubCount > 0
                    ? 'bg-amber-400'
                    : ingestStatus?.latest_analytics_day
                      ? 'bg-emerald-400'
                      : 'bg-zinc-500'
                }`}
              />
            )}
            <span className={RAIL_TOOLTIP_CLASS}>
              <span>{syncTooltip}</span>
              <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                6
              </kbd>
            </span>
          </button>
        </div>
      </aside>

      {/* Part 2: Contextual Metrics Drawer Panel (only when in Metrics mode and not collapsed) */}
      {showMetricsDrawer && (
        <aside
          style={{ width }}
          className="relative flex h-full shrink-0 flex-col border-r border-zinc-800/80 bg-[#0b0b0f]"
        >
          {/* Metrics Panel Header (exact h-14 match) */}
          <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-zinc-800/80 px-3.5">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold tracking-tight text-white">
                {t('metrics')}
              </div>
              <div className="truncate text-[11px] text-zinc-400">
                {totalAvailable} · {t('metricsCatalogSubtitle')}
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleCollapse}
              title={t('collapseMetricsPanel')}
              aria-label={t('collapseMetricsPanel')}
              className="shrink-0 rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-white"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          </div>

          {/* Search Input */}
          <div className="shrink-0 px-3 pt-6 pb-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-zinc-500" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && query) setQuery('')
                }}
                placeholder={t('filterMetrics')}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900/70 py-1.5 pr-7 pl-8 text-xs text-zinc-200 placeholder-zinc-500 focus:border-orange-500/60 focus:outline-none"
              />
              {query.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('')
                    searchInputRef.current?.focus()
                  }}
                  aria-label={lang === 'ru' ? 'Очистить поиск' : 'Clear filter'}
                  title={lang === 'ru' ? 'Очистить' : 'Clear'}
                  className="absolute inset-y-0 right-1.5 flex items-center rounded p-0.5 text-zinc-400 transition hover:text-zinc-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Scrollable Category Tree */}
          <nav className="flex-1 space-y-1 overflow-y-auto px-2.5 py-1">
            {visibleCategories.map((cat) => {
              const catKey = cat.key ?? cat.name
              const Icon = CATEGORY_ICONS[catKey] ?? FolderOpen
              const color = CATEGORY_COLORS[catKey] ?? 'text-zinc-400'

              const filteredMetrics = cat.metrics.filter((m) => {
                if (q) {
                  return (
                    m.display_name.toLowerCase().includes(q) ||
                    cat.name.toLowerCase().includes(q) ||
                    catKey.toLowerCase().includes(q)
                  )
                }
                return showEmpty || m.has_data
              })

              const isOpen = q ? true : Boolean(expanded[catKey])

              return (
                <div key={catKey} className="space-y-0.5">
                  <button
                    onClick={() => toggleCat(catKey)}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-zinc-300 transition hover:bg-zinc-800/50 hover:text-white"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Icon className={`h-3.5 w-3.5 shrink-0 ${color}`} />
                      <span className="truncate">{cat.name}</span>
                    </span>
                    <span className="flex items-center gap-1.5 text-[10px] text-zinc-500">
                      <span
                        className={`rounded px-1.5 py-0.5 tabular-nums ${
                          cat.available_count > 0
                            ? 'bg-zinc-800/80 text-zinc-400'
                            : 'bg-zinc-900/80 text-zinc-600'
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
                    <div className="ml-3 space-y-0.5 border-l border-zinc-800/70 pl-2">
                      {filteredMetrics.length === 0 ? (
                        <div className="px-2 py-1 text-[11px] text-zinc-600">
                          {t('noMetricsRecorded')}
                        </div>
                      ) : (
                        filteredMetrics.map((m) => {
                          const isActive =
                            activeView.type === 'metric' && activeView.shortKey === m.short_key
                          return (
                            <button
                              key={m.code}
                              onClick={() => onSelectMetric(m.short_key)}
                              title={m.display_name}
                              className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] transition ${
                                isActive
                                  ? 'bg-[#15151e] font-medium text-orange-300 ring-1 ring-orange-500/50'
                                  : m.has_data
                                    ? 'text-zinc-300 hover:bg-zinc-800/40 hover:text-white'
                                    : 'text-zinc-600 hover:bg-zinc-800/30 hover:text-zinc-400'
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
          <div className="flex h-12 shrink-0 items-center border-t border-zinc-800/80 px-2.5">
            <label className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-[11px] text-zinc-400 hover:bg-zinc-800/40 hover:text-zinc-300">
              <span>{t('showEmptyCategories')}</span>
              <input
                type="checkbox"
                checked={showEmpty}
                onChange={(e) => setShowEmpty(e.target.checked)}
                className="accent-orange-500"
              />
            </label>
          </div>

          {/* Right-edge resize handle */}
          <div
            role="separator"
            aria-orientation="vertical"
            onMouseDown={onResizeStart}
            onDoubleClick={onResizeReset}
            className="group absolute top-0 right-0 z-20 h-full w-1.5 translate-x-1/2 cursor-col-resize"
          >
            <div
              className={`mx-auto h-full w-px transition-colors ${
                resizing ? 'bg-orange-500/70' : 'bg-transparent group-hover:bg-orange-500/70'
              }`}
            />
          </div>
        </aside>
      )}
    </div>
  )
}
