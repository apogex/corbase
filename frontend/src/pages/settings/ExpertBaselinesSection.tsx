import type { Dispatch, SetStateAction } from 'react'
import { ChevronDown, RotateCcw, Thermometer } from 'lucide-react'
import { Button, FOCUS_RING_CLS, NumericStepper } from '../../components/ui'
import { useI18n } from '../../i18n/context'
import { useUnits } from '../../units/context'
import {
  countExpertSectionErrors,
  isExpertSectionCustomized,
  isExpertSectionDirty,
  tempDeltaCtoDisplay,
  tempDeltaDisplayToC,
} from '../../utils/athleteSettingsHelpers'
import type { AthleteFormDraft } from '../../utils/athleteValidation'
import { Field } from './SettingsPrimitives'
import { SettingsSectionCard } from './SettingsSectionCard'

interface HourSelectProps {
  ariaLabel: string
  value: string
  onChange: (next: string) => void
  dirty?: boolean
  hasError?: boolean
}

function HourSelect({ ariaLabel, value, onChange, dirty = false, hasError = false }: HourSelectProps) {
  const borderCls = hasError
    ? 'border-rose-500/70 focus-within:border-rose-400'
    : dirty
      ? 'border-amber-500/55 focus-within:border-focus'
      : 'border-subtle focus-within:border-focus'
  const label = `${String(Number(value) || 0).padStart(2, '0')}:00`
  return (
    <div
      className={`relative flex h-9 w-full items-center justify-center rounded-control border bg-surface-canvas transition ${borderCls}`}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none text-xs font-medium tabular-nums text-primary"
      >
        {label}
      </span>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-secondary"
      />
      <select
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`absolute inset-0 h-full w-full cursor-pointer rounded-control opacity-0 ${FOCUS_RING_CLS}`}
      >
        {Array.from({ length: 24 }, (_, h) => (
          <option key={h} value={String(h)}>
            {String(h).padStart(2, '0')}:00
          </option>
        ))}
      </select>
    </div>
  )
}

interface ExpertBaselinesSectionProps {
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
}

export function ExpertBaselinesSection({
  original,
  draft,
  errors,
  open,
  onToggle,
  onReset,
  setDraft,
  updatePersonal,
}: ExpertBaselinesSectionProps) {
  const { t } = useI18n()
  const { units } = useUnits()
  const tempUnit = units.temperature

  const wristRawC = Number(draft.personal.wrist_temp_spike_threshold)
  const wristDisplayStr = Number.isFinite(wristRawC)
    ? String(Number(tempDeltaCtoDisplay(wristRawC, tempUnit).toFixed(2)))
    : draft.personal.wrist_temp_spike_threshold

  const customized = isExpertSectionCustomized(draft, 'baselines')
  const dirty = isExpertSectionDirty(original, draft, 'baselines')
  const errorCount = countExpertSectionErrors(errors, 'baselines')

  return (
    <SettingsSectionCard
      icon={<Thermometer className="h-4 w-4 text-amber-400" />}
      title={t('settingsV2BaseTitle')}
      subtitle={t('settingsV2BaseSub')}
      summary={`HRV ${draft.personal.hrv_baseline_days} ${t('daysUnit')} · RHR ${draft.personal.resting_hr_baseline_days} ${t('daysUnit')}`}
      open={open}
      onToggle={onToggle}
      dirty={dirty}
      customized={customized}
      customizedLabel={t('settingsV2ModifiedBadge')}
      errorCount={errorCount}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field
            label={t('hrvBaselineWin')}
            error={errors['personal.hrv_baseline_days']}
            dirty={
              original !== null &&
              original.personal.hrv_baseline_days !== draft.personal.hrv_baseline_days
            }
          >
            <NumericStepper
              value={draft.personal.hrv_baseline_days}
              onChange={(val) => updatePersonal('hrv_baseline_days', val)}
              min={7}
              max={365}
              fallback={60}
              suffix={t('daysUnit')}
              dirty={
                original !== null &&
                original.personal.hrv_baseline_days !== draft.personal.hrv_baseline_days
              }
              hasError={Boolean(errors['personal.hrv_baseline_days'])}
              ariaLabel={t('hrvBaselineWin')}
            />
          </Field>
          <Field
            label={t('rhrBaseline')}
            error={errors['personal.resting_hr_baseline_days']}
            dirty={
              original !== null &&
              original.personal.resting_hr_baseline_days !== draft.personal.resting_hr_baseline_days
            }
          >
            <NumericStepper
              value={draft.personal.resting_hr_baseline_days}
              onChange={(val) => updatePersonal('resting_hr_baseline_days', val)}
              min={7}
              max={365}
              fallback={30}
              suffix={t('daysUnit')}
              dirty={
                original !== null &&
                original.personal.resting_hr_baseline_days !== draft.personal.resting_hr_baseline_days
              }
              hasError={Boolean(errors['personal.resting_hr_baseline_days'])}
              ariaLabel={t('rhrBaseline')}
            />
          </Field>
          <Field
            label={t('gapLookback')}
            error={errors['gap_lookback_days']}
            dirty={original !== null && original.gap_lookback_days !== draft.gap_lookback_days}
          >
            <NumericStepper
              value={draft.gap_lookback_days}
              onChange={(val) =>
                setDraft((prev) => (prev ? { ...prev, gap_lookback_days: val } : prev))
              }
              min={7}
              max={365}
              fallback={90}
              suffix={t('daysUnit')}
              dirty={original !== null && original.gap_lookback_days !== draft.gap_lookback_days}
              hasError={Boolean(errors['gap_lookback_days'])}
              ariaLabel={t('gapLookback')}
            />
          </Field>
          <Field
            label={t('settingsV2NightStartLabel')}
            error={errors['personal.hrv_night_start']}
            dirty={
              original !== null &&
              original.personal.hrv_night_start !== draft.personal.hrv_night_start
            }
          >
            <HourSelect
              ariaLabel={t('settingsV2NightStartLabel')}
              value={draft.personal.hrv_night_start}
              onChange={(val) => updatePersonal('hrv_night_start', val)}
              dirty={
                original !== null &&
                original.personal.hrv_night_start !== draft.personal.hrv_night_start
              }
              hasError={Boolean(errors['personal.hrv_night_start'])}
            />
          </Field>
          <Field
            label={t('settingsV2NightEndLabel')}
            error={errors['personal.hrv_night_end']}
            dirty={
              original !== null &&
              original.personal.hrv_night_end !== draft.personal.hrv_night_end
            }
          >
            <HourSelect
              ariaLabel={t('settingsV2NightEndLabel')}
              value={draft.personal.hrv_night_end}
              onChange={(val) => updatePersonal('hrv_night_end', val)}
              dirty={
                original !== null &&
                original.personal.hrv_night_end !== draft.personal.hrv_night_end
              }
              hasError={Boolean(errors['personal.hrv_night_end'])}
            />
          </Field>
          <Field
            label={t('settingsV2RrBaseLabel')}
            error={errors['personal.rr_baseline_days']}
            dirty={
              original !== null &&
              original.personal.rr_baseline_days !== draft.personal.rr_baseline_days
            }
          >
            <NumericStepper
              value={draft.personal.rr_baseline_days}
              onChange={(val) => updatePersonal('rr_baseline_days', val)}
              min={3}
              max={180}
              fallback={14}
              suffix={t('daysUnit')}
              dirty={
                original !== null &&
                original.personal.rr_baseline_days !== draft.personal.rr_baseline_days
              }
              hasError={Boolean(errors['personal.rr_baseline_days'])}
              ariaLabel={t('settingsV2RrBaseLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2RrSpikeLabel')}
            error={errors['personal.rr_spike_threshold']}
            dirty={
              original !== null &&
              original.personal.rr_spike_threshold !== draft.personal.rr_spike_threshold
            }
          >
            <NumericStepper
              value={draft.personal.rr_spike_threshold}
              onChange={(val) => updatePersonal('rr_spike_threshold', val)}
              allowDecimal
              min={0.1}
              max={10}
              step={0.1}
              fallback={1.5}
              suffix={t('settingsV2RrUnit')}
              dirty={
                original !== null &&
                original.personal.rr_spike_threshold !== draft.personal.rr_spike_threshold
              }
              hasError={Boolean(errors['personal.rr_spike_threshold'])}
              ariaLabel={t('settingsV2RrSpikeLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2WristBaseLabel')}
            error={errors['personal.wrist_temp_baseline_days']}
            dirty={
              original !== null &&
              original.personal.wrist_temp_baseline_days !== draft.personal.wrist_temp_baseline_days
            }
          >
            <NumericStepper
              value={draft.personal.wrist_temp_baseline_days}
              onChange={(val) => updatePersonal('wrist_temp_baseline_days', val)}
              min={7}
              max={365}
              fallback={30}
              suffix={t('daysUnit')}
              dirty={
                original !== null &&
                original.personal.wrist_temp_baseline_days !== draft.personal.wrist_temp_baseline_days
              }
              hasError={Boolean(errors['personal.wrist_temp_baseline_days'])}
              ariaLabel={t('settingsV2WristBaseLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2WristSpikeLabel')}
            error={errors['personal.wrist_temp_spike_threshold']}
            dirty={
              original !== null &&
              original.personal.wrist_temp_spike_threshold !==
                draft.personal.wrist_temp_spike_threshold
            }
          >
            <NumericStepper
              value={wristDisplayStr}
              allowDecimal
              min={Number(tempDeltaCtoDisplay(0.05, tempUnit).toFixed(2))}
              max={Number(tempDeltaCtoDisplay(5, tempUnit).toFixed(2))}
              step={tempUnit === '°F' ? 0.1 : 0.05}
              fallback={Number(tempDeltaCtoDisplay(0.5, tempUnit).toFixed(2))}
              suffix={`Δ${tempUnit}`}
              dirty={
                original !== null &&
                original.personal.wrist_temp_spike_threshold !==
                  draft.personal.wrist_temp_spike_threshold
              }
              hasError={Boolean(errors['personal.wrist_temp_spike_threshold'])}
              ariaLabel={t('settingsV2WristSpikeLabel')}
              onChange={(raw) => {
                if (!raw.trim()) {
                  updatePersonal('wrist_temp_spike_threshold', '')
                  return
                }
                const n = Number(raw)
                if (!Number.isFinite(n)) return
                const c = tempDeltaDisplayToC(n, tempUnit)
                updatePersonal('wrist_temp_spike_threshold', String(Number(c.toFixed(3))))
              }}
            />
          </Field>
          <Field
            label={t('asymCaution')}
            error={errors['personal.max_safe_asymmetry']}
            dirty={
              original !== null &&
              original.personal.max_safe_asymmetry !== draft.personal.max_safe_asymmetry
            }
          >
            <NumericStepper
              value={draft.personal.max_safe_asymmetry}
              onChange={(val) => updatePersonal('max_safe_asymmetry', val)}
              allowDecimal
              min={0.1}
              max={25}
              step={0.5}
              fallback={3}
              suffix="%"
              dirty={
                original !== null &&
                original.personal.max_safe_asymmetry !== draft.personal.max_safe_asymmetry
              }
              hasError={Boolean(errors['personal.max_safe_asymmetry'])}
              ariaLabel={t('asymCaution')}
            />
          </Field>
          <Field
            label={t('asymNogo')}
            error={errors['personal.max_hard_asymmetry']}
            dirty={
              original !== null &&
              original.personal.max_hard_asymmetry !== draft.personal.max_hard_asymmetry
            }
          >
            <NumericStepper
              value={draft.personal.max_hard_asymmetry}
              onChange={(val) => updatePersonal('max_hard_asymmetry', val)}
              allowDecimal
              min={0.1}
              max={35}
              step={0.5}
              fallback={5}
              suffix="%"
              dirty={
                original !== null &&
                original.personal.max_hard_asymmetry !== draft.personal.max_hard_asymmetry
              }
              hasError={Boolean(errors['personal.max_hard_asymmetry'])}
              ariaLabel={t('asymNogo')}
            />
          </Field>
        </div>

        {customized && (
          <div className="flex justify-end border-t border-subtle/70 pt-3">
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
