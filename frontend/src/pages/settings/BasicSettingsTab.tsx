import { useState, type Dispatch, type SetStateAction } from 'react'
import {
  Activity,
  Check,
  ChevronDown,
  ChevronRight,
  Flag,
  Footprints,
  HeartPulse,
  Minus,
  Moon,
  Plus,
  Target,
} from 'lucide-react'
import type { ObservedMaxHrHint } from '../../api/client'
import { RaceGoalEditor } from '../../components/RaceGoalEditor'
import { Button, FOCUS_RING_CLS, NumericStepper, SegmentedControl, SleepGoalSlider } from '../../components/ui'
import { useI18n } from '../../i18n/context'
import { useUnits } from '../../units/context'
import {
  computeHeartRateZones,
  formatStepsWithSeparators,
  isBasicCardDirty,
  recommendedSleepStages,
  sanitizeStepsInput,
} from '../../utils/athleteSettingsHelpers'
import { tanakaMaxHr, type AthleteFormDraft } from '../../utils/athleteValidation'
import { formatDate, formatDurationHM, formatUnit } from '../../utils/format'
import {
  createEmptyRaceGoalDraft,
  formatDistanceKmLabel,
  getEffectiveDistanceKm,
  getRaceGoalKindLabel,
} from '../../utils/raceGoal'
import { SLEEP_GOAL_UI_MAX, SLEEP_GOAL_UI_MIN } from '../../utils/sleepGoalZones'
import { Field } from './SettingsPrimitives'
import { SettingsSectionCard } from './SettingsSectionCard'

interface BasicSettingsTabProps {
  original: AthleteFormDraft | null
  draft: AthleteFormDraft
  errors: Record<string, string>
  observedMaxHr?: ObservedMaxHrHint | null
  setDraft: Dispatch<SetStateAction<AthleteFormDraft | null>>
  updatePersonal: <K extends keyof AthleteFormDraft['personal']>(
    key: K,
    val: AthleteFormDraft['personal'][K],
  ) => void
  openCards: { profile: boolean; goals: boolean; race_goal: boolean }
  onToggleCard: (card: 'profile' | 'goals' | 'race_goal') => void
  onSetCardOpen: (card: 'profile' | 'goals' | 'race_goal', open: boolean) => void
}

export function BasicSettingsTab({
  original,
  draft,
  errors,
  observedMaxHr,
  setDraft,
  updatePersonal,
  openCards,
  onToggleCard,
  onSetCardOpen,
}: BasicSettingsTabProps) {
  const { lang, t } = useI18n()
  const { units } = useUnits()
  const [stagesOpen, setStagesOpen] = useState(false)

  const ageNum = Number(draft.personal.age)
  const tanakaHint = Number.isInteger(ageNum) && ageNum >= 10 && ageNum <= 110 ? tanakaMaxHr(ageNum) : null
  const maxHrNum = Number(draft.personal.max_hr)
  const effectiveMaxHr = Number.isFinite(maxHrNum) && maxHrNum >= 120 && maxHrNum <= 230 ? Math.round(maxHrNum) : 185
  const zones = computeHeartRateZones(effectiveMaxHr)

  const rawTotalSleep = draft.personal.total_sleep_goal_min.trim()
  const parsedTotalSleep = rawTotalSleep === '' ? NaN : Number(rawTotalSleep)
  const totalSleepNum = Number.isFinite(parsedTotalSleep) ? parsedTotalSleep : 480
  const deepSleepNum = Number(draft.personal.deep_sleep_goal_min) || 60
  const remSleepNum = Number(draft.personal.rem_sleep_goal_min) || 90
  const deepPct = totalSleepNum > 0 ? Math.round((deepSleepNum / totalSleepNum) * 100) : 0
  const remPct = totalSleepNum > 0 ? Math.round((remSleepNum / totalSleepNum) * 100) : 0
  const recStages = recommendedSleepStages(totalSleepNum)

  const stepsFormatted = formatStepsWithSeparators(draft.personal.daily_steps_goal, lang)
  const stepsDirty =
    original !== null &&
    sanitizeStepsInput(original.personal.daily_steps_goal) !==
      sanitizeStepsInput(draft.personal.daily_steps_goal)

  const raceGoal = draft.race_goal ?? createEmptyRaceGoalDraft('run_marathon')
  const raceDistKm = getEffectiveDistanceKm(raceGoal.kind, raceGoal.distance_km)
  const raceSummary = raceGoal.enabled
    ? [
        raceGoal.name.trim() || getRaceGoalKindLabel(raceGoal.kind, lang, raceDistKm, units.distance),
        raceDistKm ? formatDistanceKmLabel(raceDistKm, lang, units.distance) : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : t('settingsV2NoRaceSummary')

  const profileSummary = `${draft.personal.age || '-'} ${t('years')} · ${effectiveMaxHr} ${formatUnit('bpm', lang)}`
  const goalsSummary = `${formatDurationHM(totalSleepNum, lang)} · ${stepsFormatted || '-'} ${t('settingsV2StepsPrefix').toLowerCase()}`

  const stepSleepGoal = (delta: number) => {
    const next = Math.min(SLEEP_GOAL_UI_MAX, Math.max(SLEEP_GOAL_UI_MIN, totalSleepNum + delta))
    updatePersonal('total_sleep_goal_min', String(next))
  }

  const stepStepsGoal = (delta: number) => {
    const curr = Number(sanitizeStepsInput(draft.personal.daily_steps_goal)) || 10000
    const next = Math.min(50000, Math.max(1000, curr + delta))
    updatePersonal('daily_steps_goal', String(next))
  }

  const profileErrors =
    (errors['personal.age'] ? 1 : 0) + (errors['personal.max_hr'] ? 1 : 0)
  const goalsErrors =
    (errors['personal.total_sleep_goal_min'] ? 1 : 0) +
    (errors['personal.deep_sleep_goal_min'] ? 1 : 0) +
    (errors['personal.rem_sleep_goal_min'] ? 1 : 0) +
    (errors['personal.daily_steps_goal'] ? 1 : 0)
  const raceErrors = Object.keys(errors).filter(
    (k) => k.startsWith('race_goal.') || k === 'personal.marathon_goal',
  ).length

  return (
    <div className="space-y-4">
      {/* Card 1: Profile and Heart Rate */}
      <SettingsSectionCard
        icon={<HeartPulse className="h-4 w-4 text-rose-400" />}
        title={t('settingsV2ProfileTitle')}
        subtitle={t('settingsV2ProfileSub')}
        summary={profileSummary}
        open={openCards.profile}
        onToggle={() => onToggleCard('profile')}
        dirty={isBasicCardDirty(original, draft, 'profile')}
        errorCount={profileErrors}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field
              label={t('age')}
              error={errors['personal.age']}
              dirty={original !== null && original.personal.age !== draft.personal.age}
            >
              <NumericStepper
                value={draft.personal.age}
                onChange={(val) => updatePersonal('age', val)}
                min={10}
                max={110}
                fallback={35}
                suffix={t('years')}
                dirty={original !== null && original.personal.age !== draft.personal.age}
                hasError={Boolean(errors['personal.age'])}
                ariaLabel={t('age')}
              />
            </Field>
            <Field
              label={t('sex')}
              tooltip={t('tipSex')}
              dirty={original !== null && original.personal.gender !== draft.personal.gender}
            >
              <SegmentedControl<'male' | 'female'>
                ariaLabel={t('sex')}
                size="md"
                fullWidth
                value={draft.personal.gender}
                onChange={(val) => updatePersonal('gender', val)}
                dirty={original !== null && original.personal.gender !== draft.personal.gender}
                options={[
                  { value: 'male', label: t('male') },
                  { value: 'female', label: t('female') },
                ]}
              />
            </Field>
            <Field
              label={t('maxHrShort')}
              tooltip={t('tipMaxHr')}
              error={errors['personal.max_hr']}
              dirty={original !== null && original.personal.max_hr !== draft.personal.max_hr}
            >
              <NumericStepper
                value={draft.personal.max_hr}
                onChange={(val) => updatePersonal('max_hr', val)}
                min={120}
                max={230}
                fallback={tanakaHint ?? 185}
                suffix={formatUnit('bpm', lang)}
                dirty={original !== null && original.personal.max_hr !== draft.personal.max_hr}
                hasError={Boolean(errors['personal.max_hr'])}
                ariaLabel={t('maxHr')}
              />
            </Field>
          </div>

          {/* 1-click quick-fill buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {tanakaHint !== null && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => updatePersonal('max_hr', String(tanakaHint))}
              >
                {draft.personal.max_hr === String(tanakaHint) && (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                )}
                <span>
                  {t('settingsV2AutoTanakaBtn')} {tanakaHint} {formatUnit('bpm', lang)}
                  {draft.personal.max_hr === String(tanakaHint) ? ` (${t('settingsV2AppliedLabel')})` : ''}
                </span>
              </Button>
            )}
            {observedMaxHr && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => updatePersonal('max_hr', String(observedMaxHr.bpm))}
              >
                {draft.personal.max_hr === String(observedMaxHr.bpm) ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Activity className="h-3.5 w-3.5 text-rose-400" />
                )}
                <span>
                  {t('settingsV2WorkoutPeakBtn')} {observedMaxHr.bpm} {formatUnit('bpm', lang)}
                  {observedMaxHr.date ? ` (${formatDate(observedMaxHr.date, lang)})` : ''}
                </span>
              </Button>
            )}
          </div>

          {/* Live 5-zone HR bar */}
          <div className="rounded-panel border border-subtle/80 bg-surface-canvas p-3.5">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-secondary">
                {t('settingsV2HrZonesTitle')}
              </span>
              <span className="text-[11px] tabular-nums text-secondary">
                HRmax {effectiveMaxHr} {formatUnit('bpm', lang)}
              </span>
            </div>
            <div className="flex h-2 w-full overflow-hidden rounded-full bg-surface-card">
              {zones.map((z) => (
                <div key={z.zone} className={`flex-1 ${z.colorClass}`} />
              ))}
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-5">
              {zones.map((z) => (
                <div key={z.zone} className="min-w-0 text-center">
                  <div className={`text-[11px] font-semibold ${z.textClass}`}>
                    Z{z.zone} {lang === 'ru' ? z.labelRu : z.labelEn}
                  </div>
                  <div className="text-[11px] tabular-nums text-body-muted">
                    {z.rangeLabel} {formatUnit('bpm', lang)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </SettingsSectionCard>

      {/* Card 2: Daily Goals */}
      <SettingsSectionCard
        icon={<Target className="h-4 w-4 text-indigo-400" />}
        title={t('settingsV2DailyGoalsTitle')}
        subtitle={t('settingsV2DailyGoalsSub')}
        summary={goalsSummary}
        open={openCards.goals}
        onToggle={() => onToggleCard('goals')}
        dirty={isBasicCardDirty(original, draft, 'goals')}
        errorCount={goalsErrors}
      >
        <div className="space-y-4">
          {/* Nightly sleep goal */}
          <div
            className={`space-y-3 rounded-panel border bg-surface-canvas p-3.5 transition ${
              original !== null &&
              original.personal.total_sleep_goal_min !== draft.personal.total_sleep_goal_min &&
              !errors['personal.total_sleep_goal_min']
                ? 'border-amber-500/55'
                : 'border-subtle/80'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Moon className="h-4 w-4 text-indigo-400" />
                <label htmlFor="basic-sleep-goal-slider" className="text-xs font-medium text-body">
                  {t('settingsV2SleepGoalLabel')}
                </label>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  iconOnly
                  aria-label={t('settingsV2SleepDecAria')}
                  disabled={totalSleepNum <= SLEEP_GOAL_UI_MIN}
                  onClick={() => stepSleepGoal(-15)}
                >
                  <Minus className="h-3.5 w-3.5" />
                </Button>
                <span className="min-w-[72px] text-center text-sm font-semibold tabular-nums text-primary">
                  {formatDurationHM(totalSleepNum, lang)}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  iconOnly
                  aria-label={t('settingsV2SleepIncAria')}
                  disabled={totalSleepNum >= SLEEP_GOAL_UI_MAX}
                  onClick={() => stepSleepGoal(15)}
                >
                  <Plus className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            <SleepGoalSlider
              id="basic-sleep-goal-slider"
              variant="detailed"
              min={SLEEP_GOAL_UI_MIN}
              max={SLEEP_GOAL_UI_MAX}
              step={15}
              value={totalSleepNum}
              onChange={(val) => updatePersonal('total_sleep_goal_min', String(val))}
              lang={lang}
              ariaLabel={t('settingsV2SleepGoalLabel')}
              zoneLabels={{
                optimal: t('sleepGoalZoneOptimal'),
                caution: t('sleepGoalZoneCaution'),
                danger: t('sleepGoalZoneDanger'),
              }}
              recommendedLegend={t('sleepGoalRecommendedLegend')}
            />
            {errors['personal.total_sleep_goal_min'] && (
              <p role="alert" className="text-left text-[11px] leading-snug text-rose-400">
                {errors['personal.total_sleep_goal_min']}
              </p>
            )}

            {/* Collapsible sleep stages */}
            <div className="border-t border-subtle/70 pt-2.5">
              <button
                type="button"
                aria-expanded={stagesOpen}
                onClick={() => setStagesOpen((v) => !v)}
                className={`flex w-full items-center justify-between gap-2 rounded-control py-1 text-left text-xs font-medium text-body-muted transition hover:text-primary ${FOCUS_RING_CLS}`}
              >
                <span className="flex items-center gap-1.5">
                  {stagesOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 text-secondary" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-secondary" />
                  )}
                  <span>{t('settingsV2SleepStagesToggle')}</span>
                </span>
                <span className="text-[11px] tabular-nums text-secondary">
                  {t('deepLabel')} {deepSleepNum} {formatUnit('min', lang)} ({deepPct}%) · {t('remLabel')} {remSleepNum} {formatUnit('min', lang)} ({remPct}%)
                </span>
              </button>

              {stagesOpen && (
                <div className="mt-3 space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Field
                      label={t('stageDeep')}
                      hint={`${deepPct}%`}
                      error={errors['personal.deep_sleep_goal_min']}
                      dirty={
                        original !== null &&
                        original.personal.deep_sleep_goal_min !== draft.personal.deep_sleep_goal_min
                      }
                    >
                      <NumericStepper
                        value={draft.personal.deep_sleep_goal_min}
                        onChange={(val) => updatePersonal('deep_sleep_goal_min', val)}
                        min={10}
                        max={300}
                        step={5}
                        fallback={60}
                        suffix={formatUnit('min', lang)}
                        dirty={
                          original !== null &&
                          original.personal.deep_sleep_goal_min !== draft.personal.deep_sleep_goal_min
                        }
                        hasError={Boolean(errors['personal.deep_sleep_goal_min'])}
                        ariaLabel={t('sleepGoalDeepAria')}
                      />
                    </Field>
                    <Field
                      label={t('stageRem')}
                      hint={`${remPct}%`}
                      error={errors['personal.rem_sleep_goal_min']}
                      dirty={
                        original !== null &&
                        original.personal.rem_sleep_goal_min !== draft.personal.rem_sleep_goal_min
                      }
                    >
                      <NumericStepper
                        value={draft.personal.rem_sleep_goal_min}
                        onChange={(val) => updatePersonal('rem_sleep_goal_min', val)}
                        min={10}
                        max={300}
                        step={5}
                        fallback={90}
                        suffix={formatUnit('min', lang)}
                        dirty={
                          original !== null &&
                          original.personal.rem_sleep_goal_min !== draft.personal.rem_sleep_goal_min
                        }
                        hasError={Boolean(errors['personal.rem_sleep_goal_min'])}
                        ariaLabel={t('sleepGoalRemAria')}
                      />
                    </Field>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-secondary">
                    <span>{t('settingsV2SleepStagesGuide')}</span>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        updatePersonal('deep_sleep_goal_min', String(recStages.deep))
                        updatePersonal('rem_sleep_goal_min', String(recStages.rem))
                      }}
                    >
                      {t('settingsV2SleepApplyRec')} ({recStages.deep} / {recStages.rem} {formatUnit('min', lang)})
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Daily steps goal */}
          <div className="rounded-panel border border-subtle/80 bg-surface-canvas p-3.5">
            <Field
              label={
                <span className="flex items-center gap-2">
                  <Footprints className="h-4 w-4 text-emerald-400" />
                  <span>{t('settingsV2StepsGoalLabel')}</span>
                </span>
              }
              error={errors['personal.daily_steps_goal']}
              dirty={stepsDirty}
            >
              <div
                className={`flex h-9 max-w-[260px] items-center overflow-hidden rounded-control border bg-surface-card transition ${
                  errors['personal.daily_steps_goal']
                    ? 'border-rose-500/70 focus-within:border-rose-400'
                    : stepsDirty
                      ? 'border-amber-500/55 focus-within:border-focus'
                      : 'border-subtle focus-within:border-focus'
                }`}
              >
                <button
                  type="button"
                  aria-label={t('settingsV2StepsDecAria')}
                  disabled={(Number(sanitizeStepsInput(draft.personal.daily_steps_goal)) || 0) <= 1000}
                  onClick={() => stepStepsGoal(-500)}
                  className={`flex h-full w-7 shrink-0 items-center justify-center border-r border-subtle text-secondary transition hover:bg-surface-subtle hover:text-primary disabled:opacity-35 ${FOCUS_RING_CLS}`}
                >
                  <Minus className="h-3 w-3" />
                </button>
                <div className="relative flex h-full min-w-0 flex-1 items-center">
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={t('settingsV2StepsGoalLabel')}
                    value={stepsFormatted}
                    onChange={(e) => {
                      const digits = sanitizeStepsInput(e.target.value)
                      updatePersonal('daily_steps_goal', digits)
                    }}
                    className="h-full w-full bg-transparent px-2 text-center text-xs font-medium tabular-nums text-primary placeholder-muted focus:outline-none"
                  />
                  <span className="pointer-events-none absolute right-3 select-none text-[11px] text-secondary">
                    {t('settingsV2StepsUnit')}
                  </span>
                </div>
                <button
                  type="button"
                  aria-label={t('settingsV2StepsIncAria')}
                  disabled={(Number(sanitizeStepsInput(draft.personal.daily_steps_goal)) || 0) >= 50000}
                  onClick={() => stepStepsGoal(500)}
                  className={`flex h-full w-7 shrink-0 items-center justify-center border-l border-subtle text-secondary transition hover:bg-surface-subtle hover:text-primary disabled:opacity-35 ${FOCUS_RING_CLS}`}
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
              <p className="mt-1.5 text-[11px] text-secondary">{t('settingsV2StepsGoalHint')}</p>
            </Field>
          </div>
        </div>
      </SettingsSectionCard>

      {/* Card 3: Race Goal (optional) */}
      <SettingsSectionCard
        icon={<Flag className="h-4 w-4 text-orange-400" />}
        title={t('goalSectionTitle')}
        subtitle={t('settingsV2RaceGoalSub')}
        summary={raceSummary}
        open={openCards.race_goal}
        onToggle={() => onToggleCard('race_goal')}
        dirty={isBasicCardDirty(original, draft, 'race_goal')}
        errorCount={raceErrors}
        headerRight={
          <div onClick={(e) => e.stopPropagation()}>
            <SegmentedControl<'no' | 'yes'>
              ariaLabel={t('goalSectionTitle')}
              size="md"
              className="[&_button]:min-w-[68px]"
              value={raceGoal.enabled ? 'yes' : 'no'}
              onChange={(next) => {
                const nextEnabled = next === 'yes'
                const updatedGoal = { ...raceGoal, enabled: nextEnabled }
                const isMarathon = nextEnabled && updatedGoal.kind === 'run_marathon'
                setDraft((prev) =>
                  prev
                    ? {
                        ...prev,
                        race_goal: updatedGoal,
                        personal: {
                          ...prev.personal,
                          runner_enabled: isMarathon && Boolean(updatedGoal.target_time.trim()),
                          marathon_goal: isMarathon
                            ? updatedGoal.target_time
                            : prev.personal.marathon_goal,
                        },
                      }
                    : prev,
                )
                if (nextEnabled) onSetCardOpen('race_goal', true)
              }}
              options={[
                { value: 'no', label: t('settingsV2RaceOff') },
                { value: 'yes', label: t('settingsV2RaceOn') },
              ]}
            />
          </div>
        }
      >
        {raceGoal.enabled ? (
          <RaceGoalEditor
            hideToggle
            value={raceGoal}
            errors={errors}
            onChange={(nextGoal) => {
              const isMarathon = nextGoal.enabled && nextGoal.kind === 'run_marathon'
              setDraft((prev) =>
                prev
                  ? {
                      ...prev,
                      race_goal: nextGoal,
                      personal: {
                        ...prev.personal,
                        runner_enabled: isMarathon && Boolean(nextGoal.target_time.trim()),
                        marathon_goal: isMarathon
                          ? nextGoal.target_time
                          : prev.personal.marathon_goal,
                      },
                    }
                  : prev,
              )
            }}
          />
        ) : (
          <p className="text-xs text-secondary">{t('settingsV2NoRaceSummary')}</p>
        )}
      </SettingsSectionCard>
    </div>
  )
}
