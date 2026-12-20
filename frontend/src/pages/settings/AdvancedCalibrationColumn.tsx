import type { Dispatch, SetStateAction } from 'react'
import { DateInput, NumericStepper, TimeHMSInput } from '../../components/ui'
import { useI18n } from '../../i18n/context'
import type { AthleteFormDraft } from '../../utils/athleteValidation'
import { formatUnit } from '../../utils/format'
import { Field, InfoTooltip } from './SettingsPrimitives'

interface AdvancedCalibrationColumnProps {
  draft: AthleteFormDraft
  errors: Record<string, string>
  setDraft: Dispatch<SetStateAction<AthleteFormDraft | null>>
  updatePersonal: <K extends keyof AthleteFormDraft['personal']>(
    key: K,
    val: AthleteFormDraft['personal'][K],
  ) => void
  updateRace: <K extends keyof AthleteFormDraft['reference_race']>(
    key: K,
    val: AthleteFormDraft['reference_race'][K],
  ) => void
  updateGate: <K extends keyof AthleteFormDraft['readiness_gate']>(key: K, val: string) => void
  updateVdot: <K extends keyof AthleteFormDraft['run_vdot']>(key: K, val: string) => void
}

export function AdvancedCalibrationColumn({
  draft,
  errors,
  setDraft,
  updatePersonal,
  updateRace,
  updateGate,
  updateVdot,
}: AdvancedCalibrationColumnProps) {
  const { lang, t } = useI18n()

  return (
    <div className="space-y-4">
      {/* Reference Race Calibration */}
      <section className="space-y-3.5 rounded-card border border-zinc-800/90 bg-surface-card p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
            <span>{t('secRefRace')}</span>
            <InfoTooltip text={t('tipRefRace')} />
          </h2>
          {(draft.reference_race.date || draft.reference_race.time) && (
            <button
              type="button"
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
              className="rounded-control border border-zinc-700 bg-zinc-900 px-2 py-1 text-[10.5px] text-zinc-300 hover:bg-zinc-800"
            >
              {t('clearRaceBtn')}
            </button>
          )}
        </div>
        <p className="text-[11.5px] text-zinc-400">{t('refRaceDesc')}</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('raceDate')}>
            <DateInput
              value={draft.reference_race.date}
              onChange={(val) => updateRace('date', val)}
              ariaLabel={t('raceDate')}
            />
          </Field>
          <Field
            label={t('finishTime')}
            hint={t('timeFormatHMS')}
            error={errors['reference_race.time']}
          >
            <TimeHMSInput
              allowEmpty
              value={draft.reference_race.time}
              onChange={(val) => updateRace('time', val)}
              hasError={Boolean(errors['reference_race.time'])}
              ariaLabel={t('finishTime')}
            />
          </Field>
          <Field
            label={t('raceDistance')}
            hint={formatUnit('km', lang)}
            error={errors['reference_race.distance_km']}
          >
            <NumericStepper
              value={draft.reference_race.distance_km}
              onChange={(val) => updateRace('distance_km', val)}
              allowDecimal
              maxDecimals={3}
              min={1}
              max={300}
              hasError={Boolean(errors['reference_race.distance_km'])}
              ariaLabel={t('raceDistance')}
            />
          </Field>
          <Field
            label={t('fallbackVo2Factor')}
            hint={t('whenNoRace')}
            tooltip={t('tipFallbackVo2Factor')}
            error={errors['personal.calibration_factor']}
          >
            <NumericStepper
              value={draft.personal.calibration_factor}
              onChange={(val) => updatePersonal('calibration_factor', val)}
              allowDecimal
              min={0.5}
              max={2}
              fallback={1}
              hasError={Boolean(errors['personal.calibration_factor'])}
              ariaLabel={t('fallbackVo2Factor')}
            />
          </Field>
        </div>
      </section>

      {/* Baselines & Apple Vitals */}
      <section className="space-y-3.5 rounded-card border border-zinc-800/90 bg-surface-card p-5">
        <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
          <span>{t('secBaselines')}</span>
          <InfoTooltip text={t('tipBaselines')} />
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field
            label={t('hrvBaselineWin')}
            hint={t('daysUnit')}
            error={errors['personal.hrv_baseline_days']}
          >
            <NumericStepper
              value={draft.personal.hrv_baseline_days}
              onChange={(val) => updatePersonal('hrv_baseline_days', val)}
              min={7}
              max={365}
              fallback={60}
              hasError={Boolean(errors['personal.hrv_baseline_days'])}
              ariaLabel={t('hrvBaselineWin')}
            />
          </Field>
          <Field
            label={t('overnightHrvWin')}
            hint={t('hoursRangeHint')}
            tooltip={t('tipHrvNightWin')}
            error={errors['personal.hrv_night_start'] || errors['personal.hrv_night_end']}
          >
            <div className="grid grid-cols-2 gap-2">
              <NumericStepper
                compact
                value={draft.personal.hrv_night_start}
                onChange={(val) => updatePersonal('hrv_night_start', val)}
                min={0}
                max={23}
                fallback={22}
                hasError={Boolean(errors['personal.hrv_night_start'])}
                ariaLabel={`${t('overnightHrvWin')} start`}
              />
              <NumericStepper
                compact
                value={draft.personal.hrv_night_end}
                onChange={(val) => updatePersonal('hrv_night_end', val)}
                min={0}
                max={23}
                fallback={9}
                hasError={Boolean(errors['personal.hrv_night_end'])}
                ariaLabel={`${t('overnightHrvWin')} end`}
              />
            </div>
          </Field>
          <Field
            label={t('rhrBaseline')}
            hint={t('daysUnit')}
            error={errors['personal.resting_hr_baseline_days']}
          >
            <NumericStepper
              value={draft.personal.resting_hr_baseline_days}
              onChange={(val) => updatePersonal('resting_hr_baseline_days', val)}
              min={7}
              max={365}
              fallback={30}
              hasError={Boolean(errors['personal.resting_hr_baseline_days'])}
              ariaLabel={t('rhrBaseline')}
            />
          </Field>
          <Field
            label={t('gapLookback')}
            hint={t('daysUnit')}
            tooltip={t('tipGapLookback')}
            error={errors['gap_lookback_days']}
          >
            <NumericStepper
              value={draft.gap_lookback_days}
              onChange={(val) =>
                setDraft((prev) => (prev ? { ...prev, gap_lookback_days: val } : prev))
              }
              min={7}
              max={365}
              fallback={90}
              hasError={Boolean(errors['gap_lookback_days'])}
              ariaLabel={t('gapLookback')}
            />
          </Field>
          <Field
            label={t('rrBaselineSpike')}
            hint={t('rrUnitHint')}
            error={errors['personal.rr_baseline_days'] || errors['personal.rr_spike_threshold']}
          >
            <div className="grid grid-cols-2 gap-2">
              <NumericStepper
                compact
                value={draft.personal.rr_baseline_days}
                onChange={(val) => updatePersonal('rr_baseline_days', val)}
                min={3}
                max={180}
                fallback={14}
                hasError={Boolean(errors['personal.rr_baseline_days'])}
                ariaLabel={`${t('rrBaselineSpike')} days`}
              />
              <NumericStepper
                compact
                allowDecimal
                value={draft.personal.rr_spike_threshold}
                onChange={(val) => updatePersonal('rr_spike_threshold', val)}
                min={0.1}
                max={10}
                fallback={1.5}
                hasError={Boolean(errors['personal.rr_spike_threshold'])}
                ariaLabel={`${t('rrBaselineSpike')} threshold`}
              />
            </div>
          </Field>
          <Field
            label={t('wristBaselineSpike')}
            hint={t('wristUnitHint')}
            error={
              errors['personal.wrist_temp_baseline_days'] ||
              errors['personal.wrist_temp_spike_threshold']
            }
          >
            <div className="grid grid-cols-2 gap-2">
              <NumericStepper
                compact
                value={draft.personal.wrist_temp_baseline_days}
                onChange={(val) => updatePersonal('wrist_temp_baseline_days', val)}
                min={7}
                max={180}
                fallback={30}
                hasError={Boolean(errors['personal.wrist_temp_baseline_days'])}
                ariaLabel={`${t('wristBaselineSpike')} days`}
              />
              <NumericStepper
                compact
                allowDecimal
                value={draft.personal.wrist_temp_spike_threshold}
                onChange={(val) => updatePersonal('wrist_temp_spike_threshold', val)}
                min={0.05}
                max={5}
                fallback={0.5}
                hasError={Boolean(errors['personal.wrist_temp_spike_threshold'])}
                ariaLabel={`${t('wristBaselineSpike')} threshold`}
              />
            </div>
          </Field>
          <Field
            label={t('asymCaution')}
            hint="%"
            tooltip={t('tipAsymmetry')}
            error={errors['personal.max_safe_asymmetry']}
          >
            <NumericStepper
              allowDecimal
              value={draft.personal.max_safe_asymmetry}
              onChange={(val) => updatePersonal('max_safe_asymmetry', val)}
              min={0.1}
              max={50}
              fallback={3}
              hasError={Boolean(errors['personal.max_safe_asymmetry'])}
              ariaLabel={t('asymCaution')}
            />
          </Field>
          <Field
            label={t('asymNogo')}
            hint="%"
            error={errors['personal.max_hard_asymmetry']}
          >
            <NumericStepper
              allowDecimal
              value={draft.personal.max_hard_asymmetry}
              onChange={(val) => updatePersonal('max_hard_asymmetry', val)}
              min={0.1}
              max={50}
              fallback={5}
              hasError={Boolean(errors['personal.max_hard_asymmetry'])}
              ariaLabel={t('asymNogo')}
            />
          </Field>
        </div>
      </section>

      {/* Readiness Gate & Run-VDOT */}
      <section className="space-y-3.5 rounded-card border border-zinc-800/90 bg-surface-card p-5">
        <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
          <span>{t('secGateVdot')}</span>
          <InfoTooltip text={t('tipGateVdot')} />
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field
            label={t('goCautionMin')}
            hint="%"
            error={
              errors['readiness_gate.go_recovery_min'] ||
              errors['readiness_gate.caution_recovery_min']
            }
          >
            <div className="grid grid-cols-2 gap-2">
              <NumericStepper
                compact
                allowDecimal
                value={draft.readiness_gate.go_recovery_min}
                onChange={(val) => updateGate('go_recovery_min', val)}
                min={0}
                max={100}
                fallback={45}
                hasError={Boolean(errors['readiness_gate.go_recovery_min'])}
                ariaLabel={`${t('goCautionMin')} GO`}
              />
              <NumericStepper
                compact
                allowDecimal
                value={draft.readiness_gate.caution_recovery_min}
                onChange={(val) => updateGate('caution_recovery_min', val)}
                min={0}
                max={100}
                fallback={35}
                hasError={Boolean(errors['readiness_gate.caution_recovery_min'])}
                ariaLabel={`${t('goCautionMin')} CAUTION`}
              />
            </div>
          </Field>
          <Field
            label={t('nogoWindow')}
            hint={t('nOfMDays')}
            error={
              errors['readiness_gate.low_days_nogo'] ||
              errors['readiness_gate.trend_window_days']
            }
          >
            <div className="grid grid-cols-2 gap-2">
              <NumericStepper
                compact
                value={draft.readiness_gate.low_days_nogo}
                onChange={(val) => updateGate('low_days_nogo', val)}
                min={1}
                max={30}
                fallback={3}
                hasError={Boolean(errors['readiness_gate.low_days_nogo'])}
                ariaLabel={`${t('nogoWindow')} N`}
              />
              <NumericStepper
                compact
                value={draft.readiness_gate.trend_window_days}
                onChange={(val) => updateGate('trend_window_days', val)}
                min={1}
                max={30}
                fallback={4}
                hasError={Boolean(errors['readiness_gate.trend_window_days'])}
                ariaLabel={`${t('nogoWindow')} M`}
              />
            </div>
          </Field>
          <Field
            label={t('hrv7dCautionZ')}
            error={errors['readiness_gate.hrv_z_caution']}
          >
            <NumericStepper
              allowDecimal
              allowNegative
              value={draft.readiness_gate.hrv_z_caution}
              onChange={(val) => updateGate('hrv_z_caution', val)}
              min={-5}
              max={5}
              fallback={-0.5}
              hasError={Boolean(errors['readiness_gate.hrv_z_caution'])}
              ariaLabel={t('hrv7dCautionZ')}
            />
          </Field>
          <Field
            label={t('vdotWindowRuns')}
            hint={t('daysCountHint')}
            error={errors['run_vdot.window_days'] || errors['run_vdot.min_runs']}
          >
            <div className="grid grid-cols-2 gap-2">
              <NumericStepper
                compact
                value={draft.run_vdot.window_days}
                onChange={(val) => updateVdot('window_days', val)}
                min={7}
                max={365}
                fallback={42}
                hasError={Boolean(errors['run_vdot.window_days'])}
                ariaLabel={`${t('vdotWindowRuns')} window`}
              />
              <NumericStepper
                compact
                value={draft.run_vdot.min_runs}
                onChange={(val) => updateVdot('min_runs', val)}
                min={1}
                max={100}
                fallback={3}
                hasError={Boolean(errors['run_vdot.min_runs'])}
                ariaLabel={`${t('vdotWindowRuns')} min`}
              />
            </div>
          </Field>
          <Field
            label={t('vdotDistDur')}
            hint={`${formatUnit('km', lang)} | ${formatUnit('min', lang)}`}
            error={errors['run_vdot.min_distance_km'] || errors['run_vdot.min_duration_min']}
          >
            <div className="grid grid-cols-2 gap-2">
              <NumericStepper
                compact
                allowDecimal
                value={draft.run_vdot.min_distance_km}
                onChange={(val) => updateVdot('min_distance_km', val)}
                min={0.1}
                max={300}
                fallback={3}
                hasError={Boolean(errors['run_vdot.min_distance_km'])}
                ariaLabel={`${t('vdotDistDur')} km`}
              />
              <NumericStepper
                compact
                allowDecimal
                value={draft.run_vdot.min_duration_min}
                onChange={(val) => updateVdot('min_duration_min', val)}
                min={1}
                max={300}
                fallback={15}
                hasError={Boolean(errors['run_vdot.min_duration_min'])}
                ariaLabel={`${t('vdotDistDur')} min`}
              />
            </div>
          </Field>
          <Field
            label={t('vdotFallback')}
            tooltip={t('tipVdotFallback')}
            error={errors['run_vdot.calibration_factor']}
          >
            <NumericStepper
              allowDecimal
              value={draft.run_vdot.calibration_factor}
              onChange={(val) => updateVdot('calibration_factor', val)}
              min={0.5}
              max={2}
              fallback={1}
              hasError={Boolean(errors['run_vdot.calibration_factor'])}
              ariaLabel={t('vdotFallback')}
            />
          </Field>
        </div>
      </section>
    </div>
  )
}
