import type { Dispatch, SetStateAction } from 'react'
import { Activity, RotateCcw } from 'lucide-react'
import { SportIcon } from '../../components/SportIcon'
import { Button, NumericStepper } from '../../components/ui'
import { useI18n } from '../../i18n/context'
import {
  countExpertSectionErrors,
  formatWorkoutIntensityLabel,
  isExpertSectionCustomized,
  isExpertSectionDirty,
} from '../../utils/athleteSettingsHelpers'
import type { AthleteFormDraft } from '../../utils/athleteValidation'
import { Field } from './SettingsPrimitives'
import { SettingsSectionCard } from './SettingsSectionCard'

interface ExpertIntensitySectionProps {
  original: AthleteFormDraft | null
  draft: AthleteFormDraft
  errors: Record<string, string>
  open: boolean
  onToggle: () => void
  onReset: () => void
  setDraft: Dispatch<SetStateAction<AthleteFormDraft | null>>
}

export function ExpertIntensitySection({
  original,
  draft,
  errors,
  open,
  onToggle,
  onReset,
  setDraft,
}: ExpertIntensitySectionProps) {
  const { lang, t } = useI18n()

  const entries = Object.entries(draft.workout_intensity)
  const customized = isExpertSectionCustomized(draft, 'intensity')
  const dirty = isExpertSectionDirty(original, draft, 'intensity')
  const errorCount = countExpertSectionErrors(errors, 'intensity')

  return (
    <SettingsSectionCard
      icon={<Activity className="h-4 w-4 text-violet-400" />}
      title={t('settingsV2IntTitle')}
      subtitle={t('settingsV2IntSub')}
      summary={`${entries.length}`}
      open={open}
      onToggle={onToggle}
      dirty={dirty}
      customized={customized}
      customizedLabel={t('settingsV2ModifiedBadge')}
      errorCount={errorCount}
    >
      <div className="space-y-4">
        <div className="rounded-panel border border-zinc-800/80 bg-surface-canvas px-3.5 py-2 text-[11px] text-zinc-400">
          {t('settingsV2IntLegend')}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {entries.map(([k, v]) => {
            const label = formatWorkoutIntensityLabel(k, lang)
            const fieldDirty = original !== null && original.workout_intensity[k] !== v
            return (
              <Field
                key={k}
                label={
                  <span className="flex items-center gap-1.5">
                    <SportIcon sport={k} className="h-3.5 w-3.5 shrink-0" />
                    <span>{label}</span>
                  </span>
                }
                error={errors[`workout_intensity.${k}`]}
                dirty={fieldDirty}
              >
                <NumericStepper
                  allowDecimal
                  value={v}
                  step={0.1}
                  min={0.1}
                  max={5}
                  fallback={1}
                  dirty={fieldDirty}
                  hasError={Boolean(errors[`workout_intensity.${k}`])}
                  ariaLabel={label}
                  onChange={(val) =>
                    setDraft((prev) =>
                      prev
                        ? {
                            ...prev,
                            workout_intensity: {
                              ...prev.workout_intensity,
                              [k]: val,
                            },
                          }
                        : prev,
                    )
                  }
                />
              </Field>
            )
          })}
        </div>

        {customized && (
          <div className="flex justify-end border-t border-zinc-800/70 pt-3">
            <Button variant="ghost" size="sm" onClick={onReset}>
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{t('settingsV2ResetSection')}</span>
            </Button>
          </div>
        )}
      </div>
    </SettingsSectionCard>
  )
}
