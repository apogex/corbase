import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, GripVertical, Plus, RotateCcw, X } from 'lucide-react'
import type {
  IngestStatusResponse,
  ReadinessSignalSeverity,
  SummaryResponse,
  TimeRange,
} from '../api/client'
import { useI18n } from '../i18n/context'
import { useTheme } from '../theme/context'
import { useUnits } from '../units/context'
import {
  MAX_HERO_WIDGETS,
  hideWidget,
  listVisibleWidgetIds,
  moveWidgetInGroup,
  type DashboardTabConfig,
  type ProfilePresetId,
  type SummaryLayoutConfig,
  type SummaryWidgetGroup,
  type SummaryWidgetId,
} from '../utils/summaryLayout'
import { AddWidgetModal } from './summary/AddWidgetModal'
import { DashboardTabsBar } from './summary/DashboardTabsBar'
import { PresetPickerModal } from './summary/PresetPickerModal'
import { ReadinessGateBanner, type ReadinessHighlightTarget } from './summary/ReadinessGateBanner'
import { RecentWorkoutsTable } from './summary/RecentWorkoutsTable'
import { SummaryEmptyState } from './summary/SummaryEmptyState'
import { useSummaryDrag } from './summary/useSummaryDrag'
import { renderSummaryWidget, type SummaryWidgetContext } from './summary/widgets'

interface SummaryPageProps {
  data: SummaryResponse | null
  loading: boolean
  ingestStatus?: IngestStatusResponse | null
  editing: boolean
  onSetEditing: (next: boolean) => void
  dashboards: DashboardTabConfig[]
  activeDashboardId: string
  layout: SummaryLayoutConfig
  isCustomized: boolean
  onSaveLayout: (next: SummaryLayoutConfig | null) => void
  onSelectTab: (id: string) => void
  onAddNewTab: () => string | null
  onRenameTab: (id: string, name: string | null) => void
  onDeleteTab: (id: string) => void
  onApplyPresetAddTab: (preset: ProfilePresetId) => void
  onApplyPresetRemoveTab: (preset: ProfilePresetId) => void
  onSelectMetric: (shortKey: string, initialRange?: TimeRange) => void
  onOpenSleepRhythm: () => void
  onOpenJournal: () => void
  onOpenPlan: () => void
  onOpenUpload: () => void
  onAskAi?: (prompt: string) => void
}

export function SummaryPage({
  data,
  loading,
  ingestStatus,
  editing,
  onSetEditing,
  dashboards,
  activeDashboardId,
  layout,
  isCustomized,
  onSaveLayout,
  onSelectTab,
  onAddNewTab,
  onRenameTab,
  onDeleteTab,
  onApplyPresetAddTab,
  onApplyPresetRemoveTab,
  onSelectMetric,
  onOpenSleepRhythm,
  onOpenJournal,
  onOpenPlan,
  onOpenUpload,
  onAskAi,
}: SummaryPageProps) {
  const { lang, t } = useI18n()
  const { theme } = useTheme()
  const { units } = useUnits()
  const isLight = theme === 'light'
  const [addModalOpen, setAddModalOpen] = useState(false)
  const [presetModalOpen, setPresetModalOpen] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [linkedHighlight, setLinkedHighlight] = useState<ReadinessHighlightTarget | null>(null)

  useEffect(() => {
    if (!editing) {
      setRenamingId(null)
    } else {
      setLinkedHighlight(null)
    }
  }, [editing])

  useEffect(() => {
    setLinkedHighlight(null)
  }, [activeDashboardId])

  const {
    draftLayout,
    cardRefs,
    endSlotRefs,
    hoverEndGroup,
    pointerDrag,
    commitLayout,
    handleCardPointerDown,
  } = useSummaryDrag(layout, editing, onSaveLayout)

  if (loading || !data || !data.has_data || !data.readiness || !data.kpis) {
    return (
      <SummaryEmptyState
        loading={loading}
        ingestStatus={ingestStatus}
        onOpenUpload={onOpenUpload}
      />
    )
  }

  const widgetCtx: SummaryWidgetContext = {
    data,
    lang,
    t,
    isLight,
    units,
    editing,
    onSelectMetric,
    onOpenSleepRhythm,
    onOpenJournal,
    onOpenPlan,
  }

  const activeLayout = draftLayout
  const visibleIds = listVisibleWidgetIds(activeLayout)
  const activeLinked =
    !editing && linkedHighlight && visibleIds.has(linkedHighlight.widgetId)
      ? linkedHighlight
      : null

  const linkedStyles = (severity: ReadinessSignalSeverity): string => {
    if (severity === 'danger') {
      return 'border-rose-500/60 ring-1 ring-rose-500/35 shadow-[0_0_24px_var(--readiness-glow-rose)]'
    }
    if (severity === 'caution') {
      return 'border-amber-500/60 ring-1 ring-amber-500/35 shadow-[0_0_24px_var(--readiness-glow-amber)]'
    }
    if (severity === 'info') {
      return 'border-sky-500/55 ring-1 ring-sky-500/30'
    }
    return 'border-emerald-500/55 ring-1 ring-emerald-500/30 shadow-[0_0_24px_var(--readiness-glow-emerald)]'
  }

  const renderEditHeader = (group: SummaryWidgetGroup, id: SummaryWidgetId, idx: number, total: number) => (
    <div className="mb-2.5 flex items-center justify-between gap-2 rounded-control border border-subtle bg-surface-canvas px-2 py-1 text-[11px] text-secondary">
      <span className="inline-flex items-center gap-1 font-medium">
        <GripVertical className="h-3.5 w-3.5 text-muted" />
        <span>{t('sumDragLabel')}</span>
      </span>
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          disabled={idx === 0}
          title={t('sumMoveLeft')}
          onClick={() => commitLayout(moveWidgetInGroup(activeLayout, group, id, -1))}
          className="rounded p-0.5 text-secondary hover:bg-surface-subtle hover:text-primary disabled:opacity-30"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={idx === total - 1}
          title={t('sumMoveRight')}
          onClick={() => commitLayout(moveWidgetInGroup(activeLayout, group, id, 1))}
          className="rounded p-0.5 text-secondary hover:bg-surface-subtle hover:text-primary disabled:opacity-30"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title={t('sumHideBtn')}
          onClick={() => commitLayout(hideWidget(activeLayout, id))}
          className="ml-0.5 rounded p-0.5 text-secondary hover:bg-rose-500/15 hover:text-rose-300"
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
        : 'grid grid-cols-1 gap-4 @[560px]/page:grid-cols-2 @[920px]/page:grid-cols-3'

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

          const { onClick, hoverCls, body, interactive } = renderSummaryWidget(id, widgetCtx)
          const isLinked = activeLinked?.widgetId === id
          const isDimmed = Boolean(activeLinked && !isLinked)
          const linkBorderCls = isLinked && activeLinked ? linkedStyles(activeLinked.severity) : null

          return (
            <div
              key={id}
              ref={(el) => {
                cardRefs.current[id] = el
              }}
              data-widget-id={id}
              data-widget-group={group}
              onPointerDown={(e) => handleCardPointerDown(e, group, id)}
              className={`relative min-w-0 rounded-card transition duration-150 ${
                isLinked ? 'z-20 -translate-y-0.5' : ''
              } ${isDimmed ? 'opacity-60' : ''}`}
            >
              <div
                className={`@container/card flex h-full min-w-0 flex-col justify-between overflow-hidden rounded-card border bg-surface-card p-4 text-left ${
                  group !== 'hero' ? 'min-h-[140px]' : ''
                } ${
                  editing
                    ? 'select-none touch-none border-dashed border-orange-500/45 cursor-grab hover:border-orange-500/70'
                    : isLinked && linkBorderCls
                      ? linkBorderCls
                      : `border-subtle/90 transition ${hoverCls}`
                }`}
              >
                {editing && renderEditHeader(group, id, idx, ids.length)}

                {editing ? (
                  <div className="flex flex-1 flex-col justify-between">{body}</div>
                ) : interactive ? (
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={onClick}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault()
                        onClick()
                      }
                    }}
                    className="flex flex-1 cursor-pointer flex-col justify-between text-left focus:outline-none"
                  >
                    {body}
                  </div>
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
                : 'border-strong/90 bg-surface-panel/35 text-secondary'
            }`}
          >
            <Plus className="h-4 w-4" />
            <span>{t('sumDropEndHint')}</span>
          </div>
        )}
      </div>
    )
  }

  const floatingPreview =
    pointerDrag?.active ? renderSummaryWidget(pointerDrag.id, widgetCtx) : null

  return (
    <div className="@container/page space-y-5 p-6">
      {/* Multi-Dashboard Tabs Bar (auto-hidden when 1 tab outside edit mode) */}
      <DashboardTabsBar
        dashboards={dashboards}
        activeDashboardId={activeDashboardId}
        editing={editing}
        renamingId={renamingId}
        onSetRenamingId={setRenamingId}
        onSelectTab={onSelectTab}
        onRenameTab={onRenameTab}
        onDeleteTab={onDeleteTab}
        onAddNewTab={() => {
          const createdId = onAddNewTab()
          if (createdId) setRenamingId(createdId)
        }}
        onOpenPresets={() => setPresetModalOpen(true)}
      />

      {/* Edit Mode Toolbar */}
      {editing && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-orange-500/40 bg-orange-500/10 px-4 py-3">
          <div className="space-y-1.5">
            <p className="text-xs text-body">{t('sumEditHint')}</p>
            <label className="inline-flex cursor-pointer select-none items-center gap-2 text-[11px] text-body-muted">
              <input
                type="checkbox"
                checked={Boolean(activeLayout.show_workouts)}
                onChange={(e) => commitLayout({ ...activeLayout, show_workouts: e.target.checked })}
                className="accent-orange-500"
              />
              <span>{t('sumShowWorkoutsToggle')}</span>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAddModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-control border border-strong bg-surface-card px-3 py-1.5 text-xs font-medium text-body hover:bg-surface-subtle"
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
      <ReadinessGateBanner
        readiness={data.readiness}
        onSelectMetric={onSelectMetric}
        onAskAi={onAskAi}
        onHighlightWidget={editing ? undefined : setLinkedHighlight}
      />

      {/* Hero Row */}
      {(activeLayout.hero.length > 0 || (pointerDrag?.active && activeLayout.hero.length < MAX_HERO_WIDGETS)) &&
        renderGroup('hero')}

      {/* Key Physiological Metrics Grid */}
      {(activeLayout.kpi.length > 0 || pointerDrag?.active) && (
        <div>
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-secondary">
            {t('keyTelemetryHeading')}
          </h2>
          {renderGroup('kpi')}
        </div>
      )}

      {/* Extra Added Widgets */}
      {(activeLayout.extra.length > 0 || pointerDrag?.active) && (
        <div>
          <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-secondary">
            {t('sumExtraHeading')}
          </h2>
          {renderGroup('extra')}
        </div>
      )}

      {/* Recent Workouts Table */}
      {activeLayout.show_workouts && (
        <RecentWorkoutsTable
          recentWorkouts={data.recent_workouts}
          editing={editing}
          onSelectMetric={onSelectMetric}
          onHide={() => onSaveLayout({ ...layout, show_workouts: false })}
        />
      )}

      {/* Bottom Add Widget Dashed Tile */}
      {editing && (
        <button
          type="button"
          onClick={() => setAddModalOpen(true)}
          className="flex w-full items-center justify-center gap-2 rounded-card border-2 border-dashed border-strong bg-transparent px-4 py-4 text-xs font-semibold text-secondary transition hover:border-orange-500/70 hover:text-orange-300"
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
      <AddWidgetModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        layout={layout}
        visibleIds={visibleIds}
        onSaveLayout={onSaveLayout}
      />

      {/* Preset Picker Modal */}
      <PresetPickerModal
        open={presetModalOpen}
        onClose={() => setPresetModalOpen(false)}
        dashboards={dashboards}
        onAddPreset={onApplyPresetAddTab}
        onRemovePreset={onApplyPresetRemoveTab}
      />
    </div>
  )
}
