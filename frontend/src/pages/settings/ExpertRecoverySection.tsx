import { Gauge, RotateCcw } from 'lucide-react'
import { Badge, Button, NumericStepper, SegmentedControl } from '../../components/ui'
import { useI18n } from '../../i18n/context'
import {
  RECOVERY_WEIGHT_PRESETS,
  countExpertSectionErrors,
  detectRecoveryWeightPreset,
  isExpertSectionCustomized,
  isExpertSectionDirty,
  normalizeRecoveryWeights,
  type RecoveryWeightPresetId,
} from '../../utils/athleteSettingsHelpers'
import type { AthleteFormDraft } from '../../utils/athleteValidation'
import { Field } from './SettingsPrimitives'
import { SettingsSectionCard } from './SettingsSectionCard'

interface ExpertRecoverySectionProps {
  original: AthleteFormDraft | null
  draft: AthleteFormDraft
  errors: Record<string, string>
  open: boolean
  onToggle: () => void
  onReset: () => void
  updateWeights: <K extends keyof AthleteFormDraft['recovery_weights']>(key: K, val: string) => void
  updateGate: <K extends keyof AthleteFormDraft['readiness_gate']>(key: K, val: string) => void
}

export function ExpertRecoverySection({
  original,
  draft,
  errors,
  open,
  onToggle,
  onReset,
  updateWeights,
  updateGate,
}: ExpertRecoverySectionProps) {
  const { t } = useI18n()

  const hrvPct = Math.round((Number(draft.recovery_weights.hrv) || 0) * 100)
  const rhrPct = Math.round((Number(draft.recovery_weights.rhr) || 0) * 100)
  const sleepPct = Math.round((Number(draft.recovery_weights.sleep) || 0) * 100)
  const stressPct = Math.round((Number(draft.recovery_weights.stress) || 0) * 100)
  const totalPct = hrvPct + rhrPct + sleepPct + stressPct
  const sumValid = totalPct === 100

  const preset = detectRecoveryWeightPreset({
    hrv: hrvPct,
    rhr: rhrPct,
    sleep: sleepPct,
    stress: stressPct,
  })

  const applyPctWeights = (w: { hrv: number; rhr: number; sleep: number; stress: number }) => {
    updateWeights('hrv', String(Number((w.hrv / 100).toFixed(2))))
    updateWeights('rhr', String(Number((w.rhr / 100).toFixed(2))))
    updateWeights('sleep', String(Number((w.sleep / 100).toFixed(2))))
    updateWeights('stress', String(Number((w.stress / 100).toFixed(2))))
  }

  const customized = isExpertSectionCustomized(draft, 'recovery')
  const dirty = isExpertSectionDirty(original, draft, 'recovery')
  const errorCount = countExpertSectionErrors(errors, 'recovery')

  const cautionNum = Math.round(Number(draft.readiness_gate.caution_recovery_min) || 35)
  const goNum = Math.round(Number(draft.readiness_gate.go_recovery_min) || 45)
  const tooltipPreview = t('recoveryTooltipNote')
    .replaceAll('{caution}', String(cautionNum))
    .replaceAll('{go}', String(goNum))

  const barTotal = Math.max(1, totalPct)

  return (
    <SettingsSectionCard
      icon={<Gauge className="h-4 w-4 text-sky-400" />}
      title={t('settingsV2RecTitle')}
      subtitle={t('settingsV2RecSub')}
      summary={`${hrvPct}/${rhrPct}/${sleepPct}/${stressPct}%`}
      open={open}
      onToggle={onToggle}
      dirty={dirty}
      customized={customized}
      customizedLabel={t('settingsV2ModifiedBadge')}
      errorCount={errorCount}
    >
      <div className="space-y-4">
        {/* Preset switcher & status badges */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedControl<Exclude<RecoveryWeightPresetId, 'custom'>>
            ariaLabel={t('secWeights')}
            size="md"
            value={preset === 'custom' ? null : preset}
            onChange={(next) => {
              applyPctWeights(RECOVERY_WEIGHT_PRESETS[next])
            }}
            className="[&_button]:min-w-[92px] [&_button]:px-4"
            options={[
              { value: 'balanced', label: t('settingsV2WeightPresetBalanced') },
              { value: 'sleep', label: t('settingsV2WeightPresetSleep') },
              { value: 'load', label: t('settingsV2WeightPresetLoad') },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2">
            {preset === 'custom' && (
              <Badge tone="info">{t('settingsV2WeightPresetCustom')}</Badge>
            )}
            <Badge tone={sumValid ? 'positive' : 'danger'}>
              {t('sumLabel')} {totalPct}%
            </Badge>
            {!sumValid && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  applyPctWeights(
                    normalizeRecoveryWeights({
                      hrv: hrvPct,
                      rhr: rhrPct,
                      sleep: sleepPct,
                      stress: stressPct,
                    }),
                  )
                }
              >
                {t('settingsV2BalanceBtn')}
              </Button>
            )}
          </div>
        </div>

        {/* 4-color stacked bar matching HeroWidgets.tsx */}
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-surface-canvas">
          {hrvPct > 0 && (
            <div className="bg-sky-400 transition-all" style={{ width: `${(hrvPct / barTotal) * 100}%` }} />
          )}
          {rhrPct > 0 && (
            <div className="bg-rose-400 transition-all" style={{ width: `${(rhrPct / barTotal) * 100}%` }} />
          )}
          {sleepPct > 0 && (
            <div className="bg-indigo-400 transition-all" style={{ width: `${(sleepPct / barTotal) * 100}%` }} />
          )}
          {stressPct > 0 && (
            <div className="bg-emerald-400 transition-all" style={{ width: `${(stressPct / barTotal) * 100}%` }} />
          )}
        </div>

        {/* 4 integer % weight fields */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field
            label={
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-sky-400" />
                <span>{t('compHrv')}</span>
              </span>
            }
            error={errors['recovery_weights.hrv']}
            dirty={original !== null && original.recovery_weights.hrv !== draft.recovery_weights.hrv}
          >
            <NumericStepper
              value={String(hrvPct)}
              min={0}
              max={100}
              step={5}
              suffix="%"
              dirty={original !== null && original.recovery_weights.hrv !== draft.recovery_weights.hrv}
              hasError={Boolean(errors['recovery_weights.hrv'])}
              ariaLabel={t('hrvWeight')}
              onChange={(raw) => {
                const n = Math.min(100, Math.max(0, Number(raw) || 0))
                updateWeights('hrv', String(Number((n / 100).toFixed(2))))
              }}
            />
          </Field>
          <Field
            label={
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-rose-400" />
                <span>{t('compRhr')}</span>
              </span>
            }
            error={errors['recovery_weights.rhr']}
            dirty={original !== null && original.recovery_weights.rhr !== draft.recovery_weights.rhr}
          >
            <NumericStepper
              value={String(rhrPct)}
              min={0}
              max={100}
              step={5}
              suffix="%"
              dirty={original !== null && original.recovery_weights.rhr !== draft.recovery_weights.rhr}
              hasError={Boolean(errors['recovery_weights.rhr'])}
              ariaLabel={t('rhrWeight')}
              onChange={(raw) => {
                const n = Math.min(100, Math.max(0, Number(raw) || 0))
                updateWeights('rhr', String(Number((n / 100).toFixed(2))))
              }}
            />
          </Field>
          <Field
            label={
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-indigo-400" />
                <span>{t('compSleep')}</span>
              </span>
            }
            error={errors['recovery_weights.sleep']}
            dirty={original !== null && original.recovery_weights.sleep !== draft.recovery_weights.sleep}
          >
            <NumericStepper
              value={String(sleepPct)}
              min={0}
              max={100}
              step={5}
              suffix="%"
              dirty={original !== null && original.recovery_weights.sleep !== draft.recovery_weights.sleep}
              hasError={Boolean(errors['recovery_weights.sleep'])}
              ariaLabel={t('sleepWeight')}
              onChange={(raw) => {
                const n = Math.min(100, Math.max(0, Number(raw) || 0))
                updateWeights('sleep', String(Number((n / 100).toFixed(2))))
              }}
            />
          </Field>
          <Field
            label={
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span>{t('compTsb')}</span>
              </span>
            }
            error={errors['recovery_weights.stress']}
            dirty={original !== null && original.recovery_weights.stress !== draft.recovery_weights.stress}
          >
            <NumericStepper
              value={String(stressPct)}
              min={0}
              max={100}
              step={5}
              suffix="%"
              dirty={original !== null && original.recovery_weights.stress !== draft.recovery_weights.stress}
              hasError={Boolean(errors['recovery_weights.stress'])}
              ariaLabel={t('tsbWeight')}
              onChange={(raw) => {
                const n = Math.min(100, Math.max(0, Number(raw) || 0))
                updateWeights('stress', String(Number((n / 100).toFixed(2))))
              }}
            />
          </Field>
        </div>
        {errors['recovery_weights.sum'] && (
          <p role="alert" className="text-[11px] text-rose-400">
            {errors['recovery_weights.sum']}
          </p>
        )}

        {/* Live Summary tooltip sync preview */}
        <div className="rounded-panel border border-zinc-800/80 bg-surface-canvas px-3.5 py-2.5 text-[11px] text-zinc-400">
          <span className="font-medium text-zinc-300">{t('settingsV2TooltipSyncLabel')}</span>{' '}
          {tooltipPreview}
        </div>

        {/* 5 separate Readiness Gate fields */}
        <div className="grid grid-cols-1 gap-3 border-t border-zinc-800/70 pt-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field
            label={t('settingsV2GoMinLabel')}
            error={errors['readiness_gate.go_recovery_min']}
            dirty={
              original !== null &&
              original.readiness_gate.go_recovery_min !== draft.readiness_gate.go_recovery_min
            }
          >
            <NumericStepper
              value={draft.readiness_gate.go_recovery_min}
              onChange={(val) => updateGate('go_recovery_min', val)}
              allowDecimal
              min={0}
              max={100}
              step={1}
              fallback={45}
              suffix="%"
              dirty={
                original !== null &&
                original.readiness_gate.go_recovery_min !== draft.readiness_gate.go_recovery_min
              }
              hasError={Boolean(errors['readiness_gate.go_recovery_min'])}
              ariaLabel={t('settingsV2GoMinLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2CautionMinLabel')}
            error={errors['readiness_gate.caution_recovery_min']}
            dirty={
              original !== null &&
              original.readiness_gate.caution_recovery_min !== draft.readiness_gate.caution_recovery_min
            }
          >
            <NumericStepper
              value={draft.readiness_gate.caution_recovery_min}
              onChange={(val) => updateGate('caution_recovery_min', val)}
              allowDecimal
              min={0}
              max={100}
              step={1}
              fallback={35}
              suffix="%"
              dirty={
                original !== null &&
                original.readiness_gate.caution_recovery_min !== draft.readiness_gate.caution_recovery_min
              }
              hasError={Boolean(errors['readiness_gate.caution_recovery_min'])}
              ariaLabel={t('settingsV2CautionMinLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2HrvZLabel')}
            error={errors['readiness_gate.hrv_z_caution']}
            dirty={
              original !== null &&
              original.readiness_gate.hrv_z_caution !== draft.readiness_gate.hrv_z_caution
            }
          >
            <NumericStepper
              value={draft.readiness_gate.hrv_z_caution}
              onChange={(val) => updateGate('hrv_z_caution', val)}
              allowDecimal
              allowNegative
              min={-4}
              max={2}
              step={0.1}
              fallback={-0.5}
              suffix="z"
              dirty={
                original !== null &&
                original.readiness_gate.hrv_z_caution !== draft.readiness_gate.hrv_z_caution
              }
              hasError={Boolean(errors['readiness_gate.hrv_z_caution'])}
              ariaLabel={t('settingsV2HrvZLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2LowDaysLabel')}
            error={errors['readiness_gate.low_days_nogo']}
            dirty={
              original !== null &&
              original.readiness_gate.low_days_nogo !== draft.readiness_gate.low_days_nogo
            }
          >
            <NumericStepper
              value={draft.readiness_gate.low_days_nogo}
              onChange={(val) => updateGate('low_days_nogo', val)}
              min={1}
              max={14}
              fallback={3}
              suffix={t('daysUnit')}
              dirty={
                original !== null &&
                original.readiness_gate.low_days_nogo !== draft.readiness_gate.low_days_nogo
              }
              hasError={Boolean(errors['readiness_gate.low_days_nogo'])}
              ariaLabel={t('settingsV2LowDaysLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2TrendWindowLabel')}
            error={errors['readiness_gate.trend_window_days']}
            dirty={
              original !== null &&
              original.readiness_gate.trend_window_days !== draft.readiness_gate.trend_window_days
            }
          >
            <NumericStepper
              value={draft.readiness_gate.trend_window_days}
              onChange={(val) => updateGate('trend_window_days', val)}
              min={1}
              max={14}
              fallback={4}
              suffix={t('daysUnit')}
              dirty={
                original !== null &&
                original.readiness_gate.trend_window_days !== draft.readiness_gate.trend_window_days
              }
              hasError={Boolean(errors['readiness_gate.trend_window_days'])}
              ariaLabel={t('settingsV2TrendWindowLabel')}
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
