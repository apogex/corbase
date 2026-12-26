import type { Dispatch, SetStateAction } from 'react'
import { RotateCcw, Timer } from 'lucide-react'
import { Button, DateInput, NumericStepper, TimeHMSInput } from '../../components/ui'
import { useI18n } from '../../i18n/context'
import { useUnits } from '../../units/context'
import {
  countExpertSectionErrors,
  distDisplayToKm,
  distKmToDisplay,
  isExpertSectionCustomized,
  isExpertSectionDirty,
} from '../../utils/athleteSettingsHelpers'
import type { AthleteFormDraft } from '../../utils/athleteValidation'
import { formatUnit } from '../../utils/format'
import { Field } from './SettingsPrimitives'
import { SettingsSectionCard } from './SettingsSectionCard'

interface ExpertRunningSectionProps {
  original: AthleteFormDraft | null
  draft: AthleteFormDraft
  errors: Record<string, string>
  open: boolean
  onToggle: () => void
  onReset: () => void
  setDraft: Dispatch<SetStateAction<AthleteFormDraft | null>>
  updatePersonal: <K extends keyof AthleteFormDraft['personal']>(
    key: K,
    val: AthleteFormDraft['personal'][K],
  ) => void
  updateRace: <K extends keyof AthleteFormDraft['reference_race']>(
    key: K,
    val: AthleteFormDraft['reference_race'][K],
  ) => void
  updateVdot: <K extends keyof AthleteFormDraft['run_vdot']>(key: K, val: string) => void
}

export function ExpertRunningSection({
  original,
  draft,
  errors,
  open,
  onToggle,
  onReset,
  setDraft,
  updatePersonal,
  updateRace,
  updateVdot,
}: ExpertRunningSectionProps) {
  const { lang, t } = useI18n()
  const { units } = useUnits()
  const distUnit = units.distance
  const distLabel = formatUnit(distUnit, lang)

  const refDistKm = Number(draft.reference_race.distance_km)
  const refDistDisplay = Number.isFinite(refDistKm)
    ? String(Number(distKmToDisplay(refDistKm, distUnit).toFixed(distUnit === 'mi' ? 2 : 3)))
    : draft.reference_race.distance_km

  const minDistKm = Number(draft.run_vdot.min_distance_km)
  const minDistDisplay = Number.isFinite(minDistKm)
    ? String(Number(distKmToDisplay(minDistKm, distUnit).toFixed(2)))
    : draft.run_vdot.min_distance_km

  const customized = isExpertSectionCustomized(draft, 'running')
  const dirty = isExpertSectionDirty(original, draft, 'running')
  const errorCount = countExpertSectionErrors(errors, 'running')

  const hasRefRace = Boolean(draft.reference_race.date || draft.reference_race.time)

  return (
    <SettingsSectionCard
      icon={<Timer className="h-4 w-4 text-orange-400" />}
      title={t('settingsV2RunTitle')}
      subtitle={t('settingsV2RunSub')}
      summary={`${draft.run_vdot.window_days} ${t('daysUnit')} · ${draft.run_vdot.min_runs} ${t('settingsV2RunsUnit')}`}
      open={open}
      onToggle={onToggle}
      dirty={dirty}
      customized={customized}
      customizedLabel={t('settingsV2ModifiedBadge')}
      errorCount={errorCount}
    >
      <div className="space-y-4">
        {/* Reference Race */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-zinc-200">{t('secRefRace')}</span>
            {hasRefRace && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  setDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          reference_race: { date: '', time: '', distance_km: '42.195' },
                        }
                      : prev,
                  )
                }
              >
                {t('clearRaceBtn')}
              </Button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field
              label={t('raceDate')}
              dirty={original !== null && original.reference_race.date !== draft.reference_race.date}
            >
              <DateInput
                value={draft.reference_race.date}
                onChange={(val) => updateRace('date', val)}
                dirty={original !== null && original.reference_race.date !== draft.reference_race.date}
                ariaLabel={t('raceDate')}
              />
            </Field>
            <Field
              label={t('finishTime')}
              hint={t('timeFormatHMS')}
              error={errors['reference_race.time']}
              dirty={original !== null && original.reference_race.time !== draft.reference_race.time}
            >
              <TimeHMSInput
                allowEmpty
                value={draft.reference_race.time}
                onChange={(val) => updateRace('time', val)}
                dirty={original !== null && original.reference_race.time !== draft.reference_race.time}
                hasError={Boolean(errors['reference_race.time'])}
                ariaLabel={t('finishTime')}
              />
            </Field>
            <Field
              label={t('raceDistance')}
              error={errors['reference_race.distance_km']}
              dirty={
                original !== null &&
                original.reference_race.distance_km !== draft.reference_race.distance_km
              }
            >
              <NumericStepper
                value={refDistDisplay}
                allowDecimal
                maxDecimals={3}
                min={Number(distKmToDisplay(1, distUnit).toFixed(2))}
                max={Number(distKmToDisplay(300, distUnit).toFixed(1))}
                suffix={distLabel}
                dirty={
                  original !== null &&
                  original.reference_race.distance_km !== draft.reference_race.distance_km
                }
                hasError={Boolean(errors['reference_race.distance_km'])}
                ariaLabel={t('raceDistance')}
                onChange={(raw) => {
                  if (!raw.trim()) {
                    updateRace('distance_km', '')
                    return
                  }
                  const n = Number(raw)
                  if (!Number.isFinite(n)) return
                  updateRace('distance_km', String(Number(distDisplayToKm(n, distUnit).toFixed(3))))
                }}
              />
            </Field>
          </div>
        </div>

        {/* Run-VDOT Filters & Calibration */}
        <div className="grid grid-cols-1 gap-3 border-t border-zinc-800/70 pt-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field
            label={t('settingsV2VdotWindowLabel')}
            error={errors['run_vdot.window_days']}
            dirty={original !== null && original.run_vdot.window_days !== draft.run_vdot.window_days}
          >
            <NumericStepper
              value={draft.run_vdot.window_days}
              onChange={(val) => updateVdot('window_days', val)}
              min={7}
              max={180}
              fallback={42}
              suffix={t('daysUnit')}
              dirty={original !== null && original.run_vdot.window_days !== draft.run_vdot.window_days}
              hasError={Boolean(errors['run_vdot.window_days'])}
              ariaLabel={t('settingsV2VdotWindowLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2VdotMinRunsLabel')}
            error={errors['run_vdot.min_runs']}
            dirty={original !== null && original.run_vdot.min_runs !== draft.run_vdot.min_runs}
          >
            <NumericStepper
              value={draft.run_vdot.min_runs}
              onChange={(val) => updateVdot('min_runs', val)}
              min={1}
              max={30}
              fallback={3}
              suffix={t('settingsV2RunsUnit')}
              dirty={original !== null && original.run_vdot.min_runs !== draft.run_vdot.min_runs}
              hasError={Boolean(errors['run_vdot.min_runs'])}
              ariaLabel={t('settingsV2VdotMinRunsLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2VdotMinDistLabel')}
            error={errors['run_vdot.min_distance_km']}
            dirty={
              original !== null &&
              original.run_vdot.min_distance_km !== draft.run_vdot.min_distance_km
            }
          >
            <NumericStepper
              value={minDistDisplay}
              allowDecimal
              min={Number(distKmToDisplay(0.5, distUnit).toFixed(2))}
              max={Number(distKmToDisplay(42.2, distUnit).toFixed(1))}
              step={0.5}
              suffix={distLabel}
              dirty={
                original !== null &&
                original.run_vdot.min_distance_km !== draft.run_vdot.min_distance_km
              }
              hasError={Boolean(errors['run_vdot.min_distance_km'])}
              ariaLabel={t('settingsV2VdotMinDistLabel')}
              onChange={(raw) => {
                if (!raw.trim()) {
                  updateVdot('min_distance_km', '')
                  return
                }
                const n = Number(raw)
                if (!Number.isFinite(n)) return
                updateVdot('min_distance_km', String(Number(distDisplayToKm(n, distUnit).toFixed(2))))
              }}
            />
          </Field>
          <Field
            label={t('settingsV2VdotMinDurLabel')}
            error={errors['run_vdot.min_duration_min']}
            dirty={
              original !== null &&
              original.run_vdot.min_duration_min !== draft.run_vdot.min_duration_min
            }
          >
            <NumericStepper
              value={draft.run_vdot.min_duration_min}
              onChange={(val) => updateVdot('min_duration_min', val)}
              allowDecimal
              min={5}
              max={240}
              step={5}
              fallback={15}
              suffix={formatUnit('min', lang)}
              dirty={
                original !== null &&
                original.run_vdot.min_duration_min !== draft.run_vdot.min_duration_min
              }
              hasError={Boolean(errors['run_vdot.min_duration_min'])}
              ariaLabel={t('settingsV2VdotMinDurLabel')}
            />
          </Field>
          <Field
            label={t('fallbackVo2Factor')}
            error={errors['personal.calibration_factor']}
            dirty={
              original !== null &&
              original.personal.calibration_factor !== draft.personal.calibration_factor
            }
          >
            <NumericStepper
              value={draft.personal.calibration_factor}
              onChange={(val) => updatePersonal('calibration_factor', val)}
              allowDecimal
              min={0.5}
              max={2}
              step={0.01}
              fallback={1}
              dirty={
                original !== null &&
                original.personal.calibration_factor !== draft.personal.calibration_factor
              }
              hasError={Boolean(errors['personal.calibration_factor'])}
              ariaLabel={t('fallbackVo2Factor')}
            />
          </Field>
          <Field
            label={t('settingsV2VdotCalLabel')}
            error={errors['run_vdot.calibration_factor']}
            dirty={
              original !== null &&
              original.run_vdot.calibration_factor !== draft.run_vdot.calibration_factor
            }
          >
            <NumericStepper
              value={draft.run_vdot.calibration_factor}
              onChange={(val) => updateVdot('calibration_factor', val)}
              allowDecimal
              min={0.5}
              max={2}
              step={0.01}
              fallback={1}
              dirty={
                original !== null &&
                original.run_vdot.calibration_factor !== draft.run_vdot.calibration_factor
              }
              hasError={Boolean(errors['run_vdot.calibration_factor'])}
              ariaLabel={t('settingsV2VdotCalLabel')}
            />
          </Field>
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
