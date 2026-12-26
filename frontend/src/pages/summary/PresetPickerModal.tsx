import { Activity, Dumbbell, LineChart, Moon, X } from 'lucide-react'
import { Badge, Button, Modal } from '../../components/ui'
import { useI18n } from '../../i18n/context'
import {
  MAX_DASHBOARD_TABS,
  PRIMARY_PRESET_KEY,
  PROFILE_PRESET_IDS,
  type DashboardTabConfig,
  type ProfilePresetId,
} from '../../utils/summaryLayout'

interface PresetPickerModalProps {
  open: boolean
  onClose: () => void
  dashboards: DashboardTabConfig[]
  onAddPreset: (preset: ProfilePresetId) => void
  onRemovePreset: (preset: ProfilePresetId) => void
}

function PresetIcon({ preset }: { preset: ProfilePresetId }) {
  if (preset === 'wellness') return <Moon className="h-4 w-4 text-emerald-400" />
  if (preset === 'fitness') return <Dumbbell className="h-4 w-4 text-sky-400" />
  if (preset === 'endurance') return <Activity className="h-4 w-4 text-orange-400" />
  return <LineChart className="h-4 w-4 text-amber-400" />
}

export function PresetPickerModal({
  open,
  onClose,
  dashboards,
  onAddPreset,
  onRemovePreset,
}: PresetPickerModalProps) {
  const { t } = useI18n()
  const maxReached = dashboards.length >= MAX_DASHBOARD_TABS
  const isLastRemaining = dashboards.length <= 1

  const meta: Record<ProfilePresetId, { title: string; desc: string; chips: string }> = {
    wellness: {
      title: t('presetWellnessTitle'),
      desc: t('presetWellnessDesc'),
      chips: t('presetWellnessChips'),
    },
    fitness: {
      title: t('presetFitnessTitle'),
      desc: t('presetFitnessDesc'),
      chips: t('presetFitnessChips'),
    },
    endurance: {
      title: t('presetEnduranceTitle'),
      desc: t('presetEnduranceDesc'),
      chips: t('presetEnduranceChips'),
    },
    pro_lab: {
      title: t('presetProLabTitle'),
      desc: t('presetProLabDesc'),
      chips: t('presetProLabChips'),
    },
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      ariaLabel={t('sumPresetModalTitle')}
      className="p-5"
    >
      <div className="mb-4 flex items-start justify-between gap-3 border-b border-subtle pb-3">
        <div>
          <h3 className="text-sm font-semibold text-primary">{t('sumPresetModalTitle')}</h3>
          <p className="mt-0.5 text-xs text-secondary">{t('sumPresetModalSub')}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-control p-1 text-secondary hover:bg-surface-subtle hover:text-primary"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {PROFILE_PRESET_IDS.map((preset) => {
          const primaryKey = PRIMARY_PRESET_KEY[preset]
          const isAdded = dashboards.some((d) => d.preset_key === primaryKey)
          const canAdd = !isAdded && !maxReached
          const canRemove = isAdded && !isLastRemaining
          const addTitle = !isAdded && maxReached ? t('sumPresetMaxTooltip') : undefined
          const removeTitle = isAdded && isLastRemaining ? t('sumPresetLastTooltip') : undefined

          return (
            <div
              key={preset}
              className={`flex flex-col gap-2.5 rounded-panel border p-3.5 transition ${
                isAdded
                  ? 'border-orange-500/75 bg-surface-elevated shadow-sm'
                  : 'border-subtle bg-surface-canvas'
              }`}
            >
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-primary">
                <PresetIcon preset={preset} />
                <span>{meta[preset].title}</span>
              </div>
              <p className="text-[11px] leading-relaxed text-secondary">{meta[preset].desc}</p>
              <div className="flex flex-wrap gap-1">
                {meta[preset].chips.split(' · ').map((chip) => (
                  <span
                    key={chip}
                    className="rounded-md border border-subtle bg-surface-canvas px-1.5 py-0.5 text-[11px] text-secondary"
                  >
                    {chip}
                  </span>
                ))}
              </div>
              <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
                {isAdded ? (
                  <>
                    <Badge tone="positive">{t('sumAddedBadge')}</Badge>
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={!canRemove}
                      title={removeTitle}
                      onClick={() => onRemovePreset(preset)}
                    >
                      {t('sumPresetRemoveBtn')}
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!canAdd}
                    title={addTitle}
                    onClick={() => onAddPreset(preset)}
                  >
                    {t('sumPresetAddBtn')}
                  </Button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </Modal>
  )
}
