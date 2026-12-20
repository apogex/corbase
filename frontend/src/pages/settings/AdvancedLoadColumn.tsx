import type { Dispatch, SetStateAction } from 'react'
import { NumericStepper } from '../../components/ui'
import { useI18n } from '../../i18n/context'
import type { AthleteFormDraft } from '../../utils/athleteValidation'
import { Field, InfoTooltip } from './SettingsPrimitives'

interface AdvancedLoadColumnProps {
  draft: AthleteFormDraft
  errors: Record<string, string>
  setDraft: Dispatch<SetStateAction<AthleteFormDraft | null>>
  updateWeights: <K extends keyof AthleteFormDraft['recovery_weights']>(
    key: K,
    val: string,
  ) => void
  updateAcwr: <K extends keyof AthleteFormDraft['acwr']>(key: K, val: string) => void
}

export function AdvancedLoadColumn({
  draft,
  errors,
  setDraft,
  updateWeights,
  updateAcwr,
}: AdvancedLoadColumnProps) {
  const { t } = useI18n()

  const wHrv = Number(draft.recovery_weights.hrv) || 0
  const wSleep = Number(draft.recovery_weights.sleep) || 0
  const wRhr = Number(draft.recovery_weights.rhr) || 0
  const wStress = Number(draft.recovery_weights.stress) || 0
  const weightsSum = wHrv + wSleep + wRhr + wStress
  const weightsValid = !errors['recovery_weights.sum'] && Math.abs(weightsSum - 1.0) <= 0.01

  return (
    <div className="space-y-4">
      {/* Recovery Score Weights */}
      <section className="space-y-3.5 rounded-card border border-zinc-800/90 bg-surface-card p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
            <span>{t('secWeights')}</span>
            <InfoTooltip text={t('tipWeights')} />
          </h2>
          <span
            className={`rounded-control px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
              weightsValid
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'bg-rose-500/20 text-rose-300'
            }`}
          >
            {t('sumLabel')} {weightsSum.toFixed(2)} {weightsValid ? '✓' : t('mustEqual1')}
          </span>
        </div>
        {errors['recovery_weights.sum'] && (
          <p className="text-[11px] text-rose-400">{errors['recovery_weights.sum']}</p>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('hrvWeight')} error={errors['recovery_weights.hrv']}>
            <NumericStepper
              allowDecimal
              value={draft.recovery_weights.hrv}
              onChange={(val) => updateWeights('hrv', val)}
              min={0}
              max={1}
              hasError={Boolean(errors['recovery_weights.hrv'])}
              ariaLabel={t('hrvWeight')}
            />
          </Field>
          <Field label={t('sleepWeight')} error={errors['recovery_weights.sleep']}>
            <NumericStepper
              allowDecimal
              value={draft.recovery_weights.sleep}
              onChange={(val) => updateWeights('sleep', val)}
              min={0}
              max={1}
              hasError={Boolean(errors['recovery_weights.sleep'])}
              ariaLabel={t('sleepWeight')}
            />
          </Field>
          <Field label={t('rhrWeight')} error={errors['recovery_weights.rhr']}>
            <NumericStepper
              allowDecimal
              value={draft.recovery_weights.rhr}
              onChange={(val) => updateWeights('rhr', val)}
              min={0}
              max={1}
              hasError={Boolean(errors['recovery_weights.rhr'])}
              ariaLabel={t('rhrWeight')}
            />
          </Field>
          <Field label={t('tsbWeight')} error={errors['recovery_weights.stress']}>
            <NumericStepper
              allowDecimal
              value={draft.recovery_weights.stress}
              onChange={(val) => updateWeights('stress', val)}
              min={0}
              max={1}
              hasError={Boolean(errors['recovery_weights.stress'])}
              ariaLabel={t('tsbWeight')}
            />
          </Field>
        </div>
      </section>

      {/* ACWR & Banister Training Load */}
      <section className="space-y-3.5 rounded-card border border-zinc-800/90 bg-surface-card p-5">
        <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
          <span>{t('secLoad')}</span>
          <InfoTooltip text={t('tipLoad')} />
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field
              label={t('acuteChronicSeed')}
              hint={t('daysUnit')}
              error={errors['acwr.acute_days'] || errors['acwr.chronic_days'] || errors['acwr.seed_days']}
            >
              <div className="grid grid-cols-3 gap-2">
                <NumericStepper
                  compact
                  value={draft.acwr.acute_days}
                  onChange={(val) => updateAcwr('acute_days', val)}
                  min={2}
                  max={30}
                  fallback={7}
                  hasError={Boolean(errors['acwr.acute_days'])}
                  ariaLabel="Acute days"
                />
                <NumericStepper
                  compact
                  value={draft.acwr.chronic_days}
                  onChange={(val) => updateAcwr('chronic_days', val)}
                  min={14}
                  max={120}
                  fallback={42}
                  hasError={Boolean(errors['acwr.chronic_days'])}
                  ariaLabel="Chronic days"
                />
                <NumericStepper
                  compact
                  value={draft.acwr.seed_days}
                  onChange={(val) => updateAcwr('seed_days', val)}
                  min={7}
                  max={90}
                  fallback={28}
                  hasError={Boolean(errors['acwr.seed_days'])}
                  ariaLabel="Seed days"
                />
              </div>
            </Field>
          </div>
          <Field
            label={t('sweetSpotBand')}
            hint={t('lowHighHint')}
            tooltip={t('tipAcwrBand')}
            error={errors['acwr.sweet_spot_low'] || errors['acwr.sweet_spot_high']}
          >
            <div className="grid grid-cols-2 gap-2">
              <NumericStepper
                compact
                allowDecimal
                value={draft.acwr.sweet_spot_low}
                onChange={(val) => updateAcwr('sweet_spot_low', val)}
                min={0.1}
                max={2}
                fallback={0.8}
                hasError={Boolean(errors['acwr.sweet_spot_low'])}
                ariaLabel={`${t('sweetSpotBand')} low`}
              />
              <NumericStepper
                compact
                allowDecimal
                value={draft.acwr.sweet_spot_high}
                onChange={(val) => updateAcwr('sweet_spot_high', val)}
                min={0.5}
                max={3}
                fallback={1.3}
                hasError={Boolean(errors['acwr.sweet_spot_high'])}
                ariaLabel={`${t('sweetSpotBand')} high`}
              />
            </div>
          </Field>
          <Field
            label={t('dangerDetraining')}
            hint={t('highLowHint')}
            error={errors['acwr.danger_threshold'] || errors['acwr.detraining_below']}
          >
            <div className="grid grid-cols-2 gap-2">
              <NumericStepper
                compact
                allowDecimal
                value={draft.acwr.danger_threshold}
                onChange={(val) => updateAcwr('danger_threshold', val)}
                min={0.8}
                max={4}
                fallback={1.5}
                hasError={Boolean(errors['acwr.danger_threshold'])}
                ariaLabel={`${t('dangerDetraining')} danger`}
              />
              <NumericStepper
                compact
                allowDecimal
                value={draft.acwr.detraining_below}
                onChange={(val) => updateAcwr('detraining_below', val)}
                min={0}
                max={1.5}
                fallback={0.5}
                hasError={Boolean(errors['acwr.detraining_below'])}
                ariaLabel={`${t('dangerDetraining')} detraining`}
              />
            </div>
          </Field>
          <Field
            label={t('targetAcwrRamp')}
            hint={t('ratioFracHint')}
            tooltip={t('tipRampCap')}
            error={errors['acwr.target_acwr'] || errors['acwr.max_weekly_increase']}
          >
            <div className="grid grid-cols-2 gap-2">
              <NumericStepper
                compact
                allowDecimal
                value={draft.acwr.target_acwr}
                onChange={(val) => updateAcwr('target_acwr', val)}
                min={0.5}
                max={2}
                fallback={1.1}
                hasError={Boolean(errors['acwr.target_acwr'])}
                ariaLabel={`${t('targetAcwrRamp')} target`}
              />
              <NumericStepper
                compact
                allowDecimal
                value={draft.acwr.max_weekly_increase}
                onChange={(val) => updateAcwr('max_weekly_increase', val)}
                min={0.01}
                max={1}
                fallback={0.15}
                hasError={Boolean(errors['acwr.max_weekly_increase'])}
                ariaLabel={`${t('targetAcwrRamp')} ramp`}
              />
            </div>
          </Field>
          <Field
            label={t('maxGapImpute')}
            hint={t('daysUnit')}
            error={errors['acwr.max_gap_fill_days']}
          >
            <NumericStepper
              value={draft.acwr.max_gap_fill_days}
              onChange={(val) => updateAcwr('max_gap_fill_days', val)}
              min={0}
              max={60}
              fallback={14}
              hasError={Boolean(errors['acwr.max_gap_fill_days'])}
              ariaLabel={t('maxGapImpute')}
            />
          </Field>
        </div>
      </section>

      {/* Workout Intensity Fallbacks */}
      <section className="space-y-3 rounded-card border border-zinc-800/90 bg-surface-card p-5">
        <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
          <span>{t('secIntensity')}</span>
          <InfoTooltip text={t('tipIntensity')} />
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {Object.entries(draft.workout_intensity).map(([k, v]) => (
            <Field
              key={k}
              label={k.replace('HKWorkoutActivityType', '')}
              error={errors[`workout_intensity.${k}`]}
            >
              <NumericStepper
                allowDecimal
                value={v}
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
                min={0.1}
                max={5}
                fallback={1}
                hasError={Boolean(errors[`workout_intensity.${k}`])}
                ariaLabel={k.replace('HKWorkoutActivityType', '')}
              />
            </Field>
          ))}
        </div>
      </section>
    </div>
  )
}
