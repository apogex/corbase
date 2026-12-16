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
  Loader2,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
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

interface SidebarProps {
  categories: CategoryGroup[]
  activeView:
    | { type: 'summary' }
    | { type: 'plan' }
    | { type: 'journal' }
    | { type: 'settings' }
    | { type: 'metric'; shortKey: string }
  onSelectSummary: () => void
  onSelectPlan: () => void
  onSelectJournal: () => void
  onSelectSettings: () => void
  onSelectMetric: (shortKey: string) => void
  ingestStatus: IngestStatusResponse | null
  onOpenUpload: () => void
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

export function Sidebar({
  categories,
  activeView,
  onSelectSummary,
  onSelectPlan,
  onSelectJournal,
  onSelectSettings,
  onSelectMetric,
  ingestStatus,
  onOpenUpload,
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
  const asideRef = useRef<HTMLElement | null>(null)
  const [showEmpty, setShowEmpty] = useState(false)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [hovered, setHovered] = useState(false)

  useEffect(() => {
    setHovered(false)
  }, [collapsed])

  const q = query.trim().toLowerCase()
  const showFull = !collapsed || hovered

  const handleSelectSummary = () => {
    onSelectSummary()
    if (collapsed) setHovered(false)
  }

  const handleSelectPlan = () => {
    onSelectPlan()
    if (collapsed) setHovered(false)
  }

  const handleSelectJournal = () => {
    onSelectJournal()
    if (collapsed) setHovered(false)
  }

  const handleSelectSettings = () => {
    onSelectSettings()
    if (collapsed) setHovered(false)
  }

  const handleSelectMetric = (shortKey: string) => {
    onSelectMetric(shortKey)
    if (collapsed) setHovered(false)
  }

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

  const stubCount = ingestStatus?.icloud_stubs?.length ?? 0
  const isUpdating = Boolean(
    ingestStatus?.analytics_recompute?.running ||
      ingestStatus?.analytics_recompute?.pending ||
      ingestStatus?.watcher_ingesting ||
      ingestStatus?.xml_reimport?.running,
  )

  const RAIL_WIDTH = 56

  return (
    <div
      style={{ width: collapsed ? RAIL_WIDTH : width }}
      className="relative h-full shrink-0"
    >
      <aside
        ref={asideRef}
        onMouseEnter={() => {
          if (collapsed) setHovered(true)
        }}
        onMouseLeave={() => {
          if (collapsed && document.activeElement !== searchInputRef.current) {
            setHovered(false)
          }
        }}
        style={{ width: showFull ? width : RAIL_WIDTH }}
        className={`flex h-full flex-col border-r border-zinc-800/80 bg-[#09090c] transition-[width] duration-150 ease-out ${
          collapsed && hovered
            ? 'absolute inset-y-0 left-0 z-30 shadow-2xl shadow-black/70'
            : 'relative w-full'
        }`}
      >
        {/* Brand (exact h-14 match with main utility header) */}
        <div
          className={`flex h-14 shrink-0 items-center border-b border-zinc-800/80 ${
            showFull ? 'justify-between gap-2 px-3.5' : 'justify-center px-2'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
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
            {showFull && (
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold tracking-tight text-white">
                  Health Monitor
                </div>
                <div className="truncate text-[11px] text-zinc-400">{t('brandSubtitle')}</div>
              </div>
            )}
          </div>
          {showFull && (
            <button
              type="button"
              onClick={onToggleCollapse}
              title={collapsed ? t('expandSidebar') : t('collapseSidebar')}
              aria-label={collapsed ? t('expandSidebar') : t('collapseSidebar')}
              className="shrink-0 rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-white"
            >
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
          )}
        </div>

        {/* Search (icon-only rail vs full input) */}
        {showFull ? (
          <div className="px-3 pt-3 pb-2">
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
                onBlur={() => {
                  if (collapsed && asideRef.current && !asideRef.current.matches(':hover')) {
                    setHovered(false)
                  }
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
        ) : (
          <div className="flex justify-center pt-3 pb-2">
            <div
              title={t('filterMetrics')}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-800/80 bg-zinc-900/70 text-zinc-500"
            >
              <Search className="h-3.5 w-3.5" />
            </div>
          </div>
        )}

        {/* Scrollable Navigation */}
        <nav className={`flex-1 space-y-1 overflow-y-auto py-1 ${showFull ? 'px-2.5' : 'px-1.5'}`}>
          {/* Pinned Summary */}
          <button
            onClick={handleSelectSummary}
            title={showFull ? undefined : t('summary')}
            className={`flex w-full items-center rounded-lg py-2 text-xs font-medium transition ${
              showFull ? 'gap-2.5 px-2.5 text-left' : 'justify-center px-0'
            } ${
              activeView.type === 'summary'
                ? 'bg-[#121218] text-orange-400 ring-1 ring-orange-500/70'
                : 'text-zinc-300 hover:bg-zinc-800/60 hover:text-white'
            }`}
          >
            <LayoutDashboard className="h-4 w-4 shrink-0 text-orange-400" />
            {showFull && <span>{t('summary')}</span>}
          </button>

          <div className="my-2 border-t border-zinc-800/60" />

          {/* Global Categories */}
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

            const hasActiveMetric =
              activeView.type === 'metric' &&
              cat.metrics.some((m) => m.short_key === activeView.shortKey)

            if (!showFull) {
              return (
                <button
                  key={catKey}
                  type="button"
                  title={cat.name}
                  onClick={() => {
                    setExpanded((prev) => ({ ...prev, [catKey]: true }))
                    setHovered(true)
                  }}
                  className={`flex w-full items-center justify-center rounded-lg py-2 transition ${
                    hasActiveMetric
                      ? 'bg-zinc-800 text-white ring-1 ring-zinc-700'
                      : 'text-zinc-300 hover:bg-zinc-800/60 hover:text-white'
                  }`}
                >
                  <Icon className={`h-4 w-4 shrink-0 ${color}`} />
                </button>
              )
            }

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
                            onClick={() => handleSelectMetric(m.short_key)}
                            title={m.display_name}
                            className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] transition ${
                              isActive
                                ? 'bg-zinc-800 font-medium text-white ring-1 ring-zinc-700'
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

          {showFull && (
            <div className="mt-2 border-t border-zinc-800/60 pt-2">
              <label className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-[11px] text-zinc-400 hover:bg-zinc-800/40 hover:text-zinc-300">
                <span>{t('showEmptyCategories')}</span>
                <input
                  type="checkbox"
                  checked={showEmpty}
                  onChange={(e) => setShowEmpty(e.target.checked)}
                  className="accent-orange-500"
                />
              </label>
            </div>
          )}
        </nav>

        {/* Footer Actions (Unified Row Style / Icon Rail) */}
        <div className={`space-y-1 border-t border-zinc-800/80 ${showFull ? 'p-2.5' : 'p-1.5'}`}>
          <button
            onClick={handleSelectPlan}
            title={showFull ? undefined : t('trainingPlan')}
            className={`flex w-full items-center rounded-lg py-2 text-xs font-medium transition ${
              showFull ? 'gap-2.5 px-2.5 text-left' : 'justify-center px-0'
            } ${
              activeView.type === 'plan'
                ? 'bg-[#121218] text-orange-400 ring-1 ring-orange-500/70'
                : 'text-zinc-300 hover:bg-zinc-800/60 hover:text-white'
            }`}
          >
            <CalendarRange className="h-4 w-4 shrink-0 text-orange-400" />
            {showFull && <span>{t('trainingPlan')}</span>}
          </button>

          <button
            onClick={handleSelectJournal}
            title={showFull ? undefined : t('journal')}
            className={`flex w-full items-center rounded-lg py-2 text-xs font-medium transition ${
              showFull ? 'gap-2.5 px-2.5 text-left' : 'justify-center px-0'
            } ${
              activeView.type === 'journal'
                ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                : 'text-zinc-300 hover:bg-zinc-800/60 hover:text-white'
            }`}
          >
            <CalendarDays className="h-4 w-4 shrink-0 text-emerald-400" />
            {showFull && <span>{t('journal')}</span>}
          </button>

          <button
            onClick={handleSelectSettings}
            title={showFull ? undefined : t('athleteSettings')}
            className={`flex w-full items-center rounded-lg py-2 text-xs font-medium transition ${
              showFull ? 'gap-2.5 px-2.5 text-left' : 'justify-center px-0'
            } ${
              activeView.type === 'settings'
                ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30'
                : 'text-zinc-300 hover:bg-zinc-800/60 hover:text-white'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4 shrink-0 text-sky-400" />
            {showFull && <span>{t('athleteSettings')}</span>}
          </button>

          <button
            onClick={onOpenUpload}
            title={
              showFull
                ? isUpdating
                  ? t('bgRecomputeActive')
                  : undefined
                : t('importSync')
            }
            className={`relative flex w-full items-center rounded-lg py-2 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800/60 hover:text-white ${
              showFull ? 'justify-between gap-2 px-2.5 text-left' : 'justify-center px-0'
            }`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Upload
                className={`h-4 w-4 shrink-0 ${
                  isUpdating
                    ? 'text-sky-400'
                    : stubCount > 0
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                }`}
              />
              {showFull && <span className="leading-tight">{t('importSync')}</span>}
            </span>
            {showFull ? (
              <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[10.5px] font-normal tabular-nums text-zinc-400">
                {isUpdating ? (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin text-sky-400" />
                ) : (
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      stubCount > 0
                        ? 'bg-amber-400'
                        : ingestStatus?.latest_analytics_day
                          ? 'bg-emerald-400'
                          : 'bg-zinc-500'
                    }`}
                  />
                )}
                <span>
                  {stubCount > 0
                    ? `${stubCount} ${t('iCloudSuffix')}`
                    : ingestStatus?.latest_analytics_day
                      ? formatDate(ingestStatus.latest_analytics_day, lang)
                      : t('noData')}
                </span>
              </span>
            ) : isUpdating ? (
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
          </button>
        </div>

        {/* Right-edge resize handle (only when docked open) */}
        {!collapsed && (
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
        )}
      </aside>
    </div>
  )
}
