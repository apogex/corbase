import { RotateCcw, TrendingUp } from 'lucide-react'
import { Button, NumericStepper } from '../../components/ui'
import { useI18n } from '../../i18n/context'
import {
  countExpertSectionErrors,
  isExpertSectionCustomized,
  isExpertSectionDirty,
} from '../../utils/athleteSettingsHelpers'
import type { AthleteFormDraft } from '../../utils/athleteValidation'
import { Field } from './SettingsPrimitives'
import { SettingsSectionCard } from './SettingsSectionCard'

interface ExpertLoadSectionProps {
  original: AthleteFormDraft | null
  draft: AthleteFormDraft
  errors: Record<string, string>
  open: boolean
  onToggle: () => void
  onReset: () => void
  updateAcwr: <K extends keyof AthleteFormDraft['acwr']>(key: K, val: string) => void
}

export function ExpertLoadSection({
  original,
  draft,
  errors,
  open,
  onToggle,
  onReset,
  updateAcwr,
}: ExpertLoadSectionProps) {
  const { t } = useI18n()

  const detrain = Math.min(2, Math.max(0, Number(draft.acwr.detraining_below) || 0.5))
  const sweetLow = Math.min(2, Math.max(detrain, Number(draft.acwr.sweet_spot_low) || 0.8))
  const sweetHigh = Math.min(2, Math.max(sweetLow, Number(draft.acwr.sweet_spot_high) || 1.3))
  const danger = Math.min(2, Math.max(sweetHigh, Number(draft.acwr.danger_threshold) || 1.5))
  const target = Math.min(2, Math.max(0, Number(draft.acwr.target_acwr) || 1.1))
  const rampPct = Math.round((Number(draft.acwr.max_weekly_increase) || 0.15) * 100)

  const customized = isExpertSectionCustomized(draft, 'load')
  const dirty = isExpertSectionDirty(original, draft, 'load')
  const errorCount = countExpertSectionErrors(errors, 'load')

  const segPct = (a: number, b: number) => `${Math.max(0, ((b - a) / 2) * 100)}%`
  const pinLeft = `${Math.min(96, Math.max(4, (target / 2) * 100))}%`

  return (
    <SettingsSectionCard
      icon={<TrendingUp className="h-4 w-4 text-emerald-400" />}
      title={t('settingsV2LoadTitle')}
      subtitle={t('settingsV2LoadSub')}
      summary={`${draft.acwr.acute_days}/${draft.acwr.chronic_days} ${t('daysUnit')} · ${sweetLow.toFixed(1)}-${sweetHigh.toFixed(1)}`}
      open={open}
      onToggle={onToggle}
      dirty={dirty}
      customized={customized}
      customizedLabel={t('settingsV2ModifiedBadge')}
      errorCount={errorCount}
    >
      <div className="space-y-4">
        {/* Live ACWR spectrum bar (0.0-2.0) with labeled target pin and 5-color legend */}
        <div className="rounded-panel border border-zinc-800/80 bg-surface-canvas p-3.5">
          <div className="relative h-6">
            <div
              className="absolute top-0 -translate-x-1/2 whitespace-nowrap rounded-control-sm border border-zinc-700 bg-surface-card px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-zinc-100"
              style={{ left: pinLeft }}
            >
              {t('settingsV2AcwrTargetPin')} {target.toFixed(2)}
            </div>
          </div>
          <div className="relative mt-1">
            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-surface-card">
              <div className="bg-zinc-500/80" style={{ width: segPct(0, detrain) }} />
              <div className="bg-sky-400/85" style={{ width: segPct(detrain, sweetLow) }} />
              <div className="bg-emerald-400/90" style={{ width: segPct(sweetLow, sweetHigh) }} />
              <div className="bg-amber-400/90" style={{ width: segPct(sweetHigh, danger) }} />
              <div className="bg-rose-400/90" style={{ width: segPct(danger, 2) }} />
            </div>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 h-4 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-zinc-100 shadow-[0_0_0_1px_var(--color-surface-canvas)]"
              style={{ left: pinLeft }}
            />
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-zinc-400 tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-zinc-500" />
              {t('settingsV2AcwrZoneDetrain')} &lt;{detrain.toFixed(1)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-sky-400" />
              {t('settingsV2AcwrZoneLow')} {detrain.toFixed(1)}-{sweetLow.toFixed(1)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              {t('settingsV2AcwrZoneOpt')} {sweetLow.toFixed(1)}-{sweetHigh.toFixed(1)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              {t('settingsV2AcwrZoneHigh')} {sweetHigh.toFixed(1)}-{danger.toFixed(1)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-rose-400" />
              {t('settingsV2AcwrZoneDanger')} &gt;{danger.toFixed(1)}
            </span>
          </div>
        </div>

        {/* Separate labeled ACWR fields */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field
            label={t('settingsV2AcuteDaysLabel')}
            error={errors['acwr.acute_days']}
            dirty={original !== null && original.acwr.acute_days !== draft.acwr.acute_days}
          >
            <NumericStepper
              value={draft.acwr.acute_days}
              onChange={(val) => updateAcwr('acute_days', val)}
              min={2}
              max={30}
              fallback={7}
              suffix={t('daysUnit')}
              dirty={original !== null && original.acwr.acute_days !== draft.acwr.acute_days}
              hasError={Boolean(errors['acwr.acute_days'])}
              ariaLabel={t('settingsV2AcuteDaysLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2ChronicDaysLabel')}
            error={errors['acwr.chronic_days']}
            dirty={original !== null && original.acwr.chronic_days !== draft.acwr.chronic_days}
          >
            <NumericStepper
              value={draft.acwr.chronic_days}
              onChange={(val) => updateAcwr('chronic_days', val)}
              min={14}
              max={120}
              fallback={42}
              suffix={t('daysUnit')}
              dirty={original !== null && original.acwr.chronic_days !== draft.acwr.chronic_days}
              hasError={Boolean(errors['acwr.chronic_days'])}
              ariaLabel={t('settingsV2ChronicDaysLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2SeedDaysLabel')}
            error={errors['acwr.seed_days']}
            dirty={original !== null && original.acwr.seed_days !== draft.acwr.seed_days}
          >
            <NumericStepper
              value={draft.acwr.seed_days}
              onChange={(val) => updateAcwr('seed_days', val)}
              min={7}
              max={90}
              fallback={28}
              suffix={t('daysUnit')}
              dirty={original !== null && original.acwr.seed_days !== draft.acwr.seed_days}
              hasError={Boolean(errors['acwr.seed_days'])}
              ariaLabel={t('settingsV2SeedDaysLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2DetrainLabel')}
            error={errors['acwr.detraining_below']}
            dirty={original !== null && original.acwr.detraining_below !== draft.acwr.detraining_below}
          >
            <NumericStepper
              value={draft.acwr.detraining_below}
              onChange={(val) => updateAcwr('detraining_below', val)}
              allowDecimal
              min={0}
              max={1.49}
              step={0.05}
              fallback={0.5}
              dirty={original !== null && original.acwr.detraining_below !== draft.acwr.detraining_below}
              hasError={Boolean(errors['acwr.detraining_below'])}
              ariaLabel={t('settingsV2DetrainLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2SweetLowLabel')}
            error={errors['acwr.sweet_spot_low']}
            dirty={original !== null && original.acwr.sweet_spot_low !== draft.acwr.sweet_spot_low}
          >
            <NumericStepper
              value={draft.acwr.sweet_spot_low}
              onChange={(val) => updateAcwr('sweet_spot_low', val)}
              allowDecimal
              min={0.1}
              max={1.99}
              step={0.05}
              fallback={0.8}
              dirty={original !== null && original.acwr.sweet_spot_low !== draft.acwr.sweet_spot_low}
              hasError={Boolean(errors['acwr.sweet_spot_low'])}
              ariaLabel={t('settingsV2SweetLowLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2SweetHighLabel')}
            error={errors['acwr.sweet_spot_high']}
            dirty={original !== null && original.acwr.sweet_spot_high !== draft.acwr.sweet_spot_high}
          >
            <NumericStepper
              value={draft.acwr.sweet_spot_high}
              onChange={(val) => updateAcwr('sweet_spot_high', val)}
              allowDecimal
              min={0.5}
              max={2.99}
              step={0.05}
              fallback={1.3}
              dirty={original !== null && original.acwr.sweet_spot_high !== draft.acwr.sweet_spot_high}
              hasError={Boolean(errors['acwr.sweet_spot_high'])}
              ariaLabel={t('settingsV2SweetHighLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2DangerLabel')}
            error={errors['acwr.danger_threshold']}
            dirty={original !== null && original.acwr.danger_threshold !== draft.acwr.danger_threshold}
          >
            <NumericStepper
              value={draft.acwr.danger_threshold}
              onChange={(val) => updateAcwr('danger_threshold', val)}
              allowDecimal
              min={0.8}
              max={3.99}
              step={0.05}
              fallback={1.5}
              dirty={original !== null && original.acwr.danger_threshold !== draft.acwr.danger_threshold}
              hasError={Boolean(errors['acwr.danger_threshold'])}
              ariaLabel={t('settingsV2DangerLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2TargetAcwrLabel')}
            error={errors['acwr.target_acwr']}
            dirty={original !== null && original.acwr.target_acwr !== draft.acwr.target_acwr}
          >
            <NumericStepper
              value={draft.acwr.target_acwr}
              onChange={(val) => updateAcwr('target_acwr', val)}
              allowDecimal
              min={0.5}
              max={1.99}
              step={0.05}
              fallback={1.1}
              dirty={original !== null && original.acwr.target_acwr !== draft.acwr.target_acwr}
              hasError={Boolean(errors['acwr.target_acwr'])}
              ariaLabel={t('settingsV2TargetAcwrLabel')}
            />
          </Field>
          <Field
            label={t('settingsV2MaxRampPctLabel')}
            error={errors['acwr.max_weekly_increase']}
            dirty={
              original !== null &&
              original.acwr.max_weekly_increase !== draft.acwr.max_weekly_increase
            }
          >
            <NumericStepper
              value={String(rampPct)}
              min={1}
              max={100}
              step={1}
              suffix="%"
              fallback={15}
              dirty={
                original !== null &&
                original.acwr.max_weekly_increase !== draft.acwr.max_weekly_increase
              }
              hasError={Boolean(errors['acwr.max_weekly_increase'])}
              ariaLabel={t('settingsV2MaxRampPctLabel')}
              onChange={(raw) => {
                const n = Math.min(100, Math.max(1, Number(raw) || 0))
                updateAcwr('max_weekly_increase', String(Number((n / 100).toFixed(2))))
              }}
            />
          </Field>
          <Field
            label={t('settingsV2GapFillLabel')}
            error={errors['acwr.max_gap_fill_days']}
            dirty={original !== null && original.acwr.max_gap_fill_days !== draft.acwr.max_gap_fill_days}
          >
            <NumericStepper
              value={draft.acwr.max_gap_fill_days}
              onChange={(val) => updateAcwr('max_gap_fill_days', val)}
              min={0}
              max={60}
              fallback={14}
              suffix={t('daysUnit')}
              dirty={original !== null && original.acwr.max_gap_fill_days !== draft.acwr.max_gap_fill_days}
              hasError={Boolean(errors['acwr.max_gap_fill_days'])}
              ariaLabel={t('settingsV2GapFillLabel')}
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
