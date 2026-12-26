import { X } from 'lucide-react'
import { Modal } from '../../components/ui'
import { useI18n } from '../../i18n/context'
import {
  PRO_WIDGET_IDS,
  WIDGET_COMPLEXITY_GROUPS,
  WIDGET_DEFAULT_GROUP,
  addWidget,
  type SummaryLayoutConfig,
  type SummaryWidgetId,
  type WidgetComplexityGroup,
} from '../../utils/summaryLayout'
import { buildWidgetMeta } from './helpers'

interface AddWidgetModalProps {
  open: boolean
  onClose: () => void
  layout: SummaryLayoutConfig
  visibleIds: Set<SummaryWidgetId>
  onSaveLayout: (next: SummaryLayoutConfig) => void
}

export function AddWidgetModal({
  open,
  onClose,
  layout,
  visibleIds,
  onSaveLayout,
}: AddWidgetModalProps) {
  const { t } = useI18n()
  const widgetMeta = buildWidgetMeta(t)

  const sections: { key: WidgetComplexityGroup; label: string; ids: SummaryWidgetId[] }[] = [
    { key: 'base', label: t('sumCatBase'), ids: WIDGET_COMPLEXITY_GROUPS.base },
    { key: 'training', label: t('sumCatTraining'), ids: WIDGET_COMPLEXITY_GROUPS.training },
    { key: 'pro', label: t('sumCatPro'), ids: WIDGET_COMPLEXITY_GROUPS.pro },
  ]

  return (
    <Modal
      open={open}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      ariaLabel={t('sumAddModalTitle')}
      className="p-5"
    >
      <div className="mb-4 flex items-start justify-between gap-2 border-b border-subtle pb-3">
        <div>
          <h3 className="text-sm font-semibold text-primary">{t('sumAddModalTitle')}</h3>
          <p className="mt-0.5 text-xs text-secondary">{t('sumAddModalSub')}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-control p-1 text-secondary hover:bg-surface-subtle hover:text-primary"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="max-h-[62vh] space-y-4 overflow-y-auto pr-1">
        {sections.map((section) => (
          <div key={section.key} className="space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-secondary">
              {section.label}
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {section.ids.map((wid) => {
                const meta = widgetMeta[wid]
                const isVisible = visibleIds.has(wid)
                const isPro = PRO_WIDGET_IDS.has(wid)
                return (
                  <div
                    key={wid}
                    className="flex flex-col justify-between gap-2 rounded-panel border border-subtle bg-surface-canvas p-3"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-primary">{meta.title}</span>
                          {isPro && (
                            <span className="shrink-0 rounded border border-orange-500/50 bg-orange-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-orange-400">
                              {t('sumProBadge')}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={isVisible}
                          onClick={() => onSaveLayout(addWidget(layout, wid, WIDGET_DEFAULT_GROUP[wid]))}
                          className={`shrink-0 rounded-control px-2.5 py-1 text-[11px] font-semibold transition ${
                            isVisible
                              ? 'border border-subtle bg-surface-panel text-muted'
                              : 'bg-orange-500 text-black hover:bg-orange-400'
                          }`}
                        >
                          {isVisible ? t('sumAddedBadge') : t('sumAddBtn')}
                        </button>
                      </div>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-secondary">{meta.desc}</p>
                    </div>
                  </div>
                )
              })}

              {section.key === 'training' && (
                <div className="flex flex-col justify-between gap-2 rounded-panel border border-subtle bg-surface-canvas p-3">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-primary">
                        {t('wTitleWorkoutsTbl')}
                      </span>
                      <button
                        type="button"
                        disabled={layout.show_workouts}
                        onClick={() => onSaveLayout({ ...layout, show_workouts: true })}
                        className={`shrink-0 rounded-control px-2.5 py-1 text-[11px] font-semibold transition ${
                          layout.show_workouts
                            ? 'border border-subtle bg-surface-panel text-muted'
                            : 'bg-orange-500 text-black hover:bg-orange-400'
                        }`}
                      >
                        {layout.show_workouts ? t('sumAddedBadge') : t('sumAddBtn')}
                      </button>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-secondary">
                      {t('wDescWorkoutsTbl')}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  )
}
