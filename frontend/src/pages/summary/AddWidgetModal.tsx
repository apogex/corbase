import { X } from 'lucide-react'
import { Modal } from '../../components/ui'
import { useI18n } from '../../i18n/context'
import {
  ALL_SUMMARY_WIDGET_IDS,
  WIDGET_DEFAULT_GROUP,
  addWidget,
  type SummaryLayoutConfig,
  type SummaryWidgetId,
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

  return (
    <Modal
      open={open}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      ariaLabel={t('sumAddModalTitle')}
      className="p-5"
    >
      <div className="mb-4 flex items-center justify-between gap-2 border-b border-zinc-800 pb-3">
        <h3 className="text-sm font-semibold text-white">{t('sumAddModalTitle')}</h3>
        <button
          type="button"
          onClick={onClose}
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
  )
}
