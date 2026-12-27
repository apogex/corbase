import { Plus, X } from 'lucide-react'
import { Badge, Button, Modal } from '../../components/ui'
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
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          onClick={onClose}
          aria-label={t('aboutClose')}
        >
          <X className="h-4 w-4" />
        </Button>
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
                            <Badge tone="caution">{t('sumProBadge')}</Badge>
                          )}
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={isVisible}
                          onClick={() => onSaveLayout(addWidget(layout, wid, WIDGET_DEFAULT_GROUP[wid]))}
                        >
                          {!isVisible && <Plus className="h-3 w-3 text-orange-400" />}
                          <span>{isVisible ? t('sumAddedBadge') : t('sumAddBtn')}</span>
                        </Button>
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
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={layout.show_workouts}
                        onClick={() => onSaveLayout({ ...layout, show_workouts: true })}
                      >
                        {!layout.show_workouts && <Plus className="h-3 w-3 text-orange-400" />}
                        <span>{layout.show_workouts ? t('sumAddedBadge') : t('sumAddBtn')}</span>
                      </Button>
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
