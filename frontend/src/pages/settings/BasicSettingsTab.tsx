import type { Dispatch, SetStateAction } from 'react'
import { NumericStepper, Select } from '../../components/ui'
import { RaceGoalEditor } from '../../components/RaceGoalEditor'
import { createEmptyRaceGoalDraft } from '../../utils/raceGoal'
import { useI18n } from '../../i18n/context'
import {
  tanakaMaxHr,
  type AthleteFormDraft,
} from '../../utils/athleteValidation'
import { formatDurationHM, formatUnit } from '../../utils/format'
import { Field, InfoTooltip } from './SettingsPrimitives'

interface BasicSettingsTabProps {
  draft: AthleteFormDraft
  errors: Record<string, string>
  setDraft: Dispatch<SetStateAction<AthleteFormDraft | null>>
  updatePersonal: <K extends keyof AthleteFormDraft['personal']>(
    key: K,
    val: AthleteFormDraft['personal'][K],
  ) => void
}

export function BasicSettingsTab({
  draft,
  errors,
  setDraft,
  updatePersonal,
}: BasicSettingsTabProps) {
  const { lang, t } = useI18n()

  const ageNum = Number(draft.personal.age)
  const tanakaHint = Number.isInteger(ageNum) && ageNum >= 10 && ageNum <= 110 ? tanakaMaxHr(ageNum) : null
  const totalSleepNum = Number(draft.personal.total_sleep_goal_min)
  const deepSleepNum = Number(draft.personal.deep_sleep_goal_min)
  const remSleepNum = Number(draft.personal.rem_sleep_goal_min)

  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
      <div className="space-y-4">
        {/* Basic Profile */}
        <section className="space-y-3.5 rounded-card border border-zinc-800/90 bg-surface-card p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
            {t('secPersonal')}
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label={t('age')} hint={t('years')} error={errors['personal.age']}>
              <NumericStepper
                value={draft.personal.age}
                onChange={(val) => updatePersonal('age', val)}
                min={10}
                max={110}
                fallback={35}
                hasError={Boolean(errors['personal.age'])}
                ariaLabel={t('age')}
              />
            </Field>
            <Field label={t('sex')} tooltip={t('tipSex')}>
              <Select
                aria-label={t('sex')}
                value={draft.personal.gender}
                onChange={(e) => updatePersonal('gender', e.target.value as 'male' | 'female')}
              >
                <option value="male">{t('male')}</option>
                <option value="female">{t('female')}</option>
              </Select>
            </Field>
            <Field
              label={t('maxHrShort')}
              tooltip={t('tipMaxHr')}
              hint={
                tanakaHint !== null ? (
                  <button
                    type="button"
                    onClick={() => updatePersonal('max_hr', String(tanakaHint))}
                    className={`whitespace-nowrap text-[10.5px] font-medium transition ${
                      draft.personal.max_hr !== String(tanakaHint)
                        ? 'text-orange-400/90 hover:text-orange-300'
                        : 'text-zinc-500'
                    }`}
                  >
                    {t('tanakaShort')}: {tanakaHint}
                  </button>
                ) : undefined
              }
              error={errors['personal.max_hr']}
            >
              <NumericStepper
                value={draft.personal.max_hr}
                onChange={(val) => updatePersonal('max_hr', val)}
                min={120}
                max={230}
                fallback={tanakaHint ?? 185}
                suffix={formatUnit('bpm', lang)}
                hasError={Boolean(errors['personal.max_hr'])}
                ariaLabel={t('maxHr')}
              />
            </Field>
          </div>
        </section>

        {/* Sleep Goals */}
        <section className="space-y-3.5 rounded-card border border-zinc-800/90 bg-surface-card p-5">
          <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
            <span>{t('secSleepGoals')}</span>
            <InfoTooltip text={t('tipSleepGoals')} />
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field
              label={t('totalSleepShort')}
              hint={
                Number.isFinite(totalSleepNum) && totalSleepNum > 0
                  ? formatDurationHM(totalSleepNum, lang)
                  : formatUnit('min', lang)
              }
              error={errors['personal.total_sleep_goal_min']}
            >
              <NumericStepper
                value={draft.personal.total_sleep_goal_min}
                onChange={(val) => updatePersonal('total_sleep_goal_min', val)}
                min={180}
                max={720}
                fallback={480}
                suffix={formatUnit('min', lang)}
                hasError={Boolean(errors['personal.total_sleep_goal_min'])}
                ariaLabel={t('totalSleepGoal')}
              />
            </Field>
            <Field
              label="Deep"
              hint={
                Number.isFinite(deepSleepNum) && deepSleepNum > 0
                  ? formatDurationHM(deepSleepNum, lang)
                  : formatUnit('min', lang)
              }
              error={errors['personal.deep_sleep_goal_min']}
            >
              <NumericStepper
                value={draft.personal.deep_sleep_goal_min}
                onChange={(val) => updatePersonal('deep_sleep_goal_min', val)}
                min={10}
                max={300}
                fallback={60}
                suffix={formatUnit('min', lang)}
                hasError={Boolean(errors['personal.deep_sleep_goal_min'])}
                ariaLabel="Deep sleep goal"
              />
            </Field>
            <Field
              label="REM"
              hint={
                Number.isFinite(remSleepNum) && remSleepNum > 0
                  ? formatDurationHM(remSleepNum, lang)
                  : formatUnit('min', lang)
              }
              error={errors['personal.rem_sleep_goal_min']}
            >
              <NumericStepper
                value={draft.personal.rem_sleep_goal_min}
                onChange={(val) => updatePersonal('rem_sleep_goal_min', val)}
                min={10}
                max={300}
                fallback={90}
                suffix={formatUnit('min', lang)}
                hasError={Boolean(errors['personal.rem_sleep_goal_min'])}
                ariaLabel="REM sleep goal"
              />
            </Field>
          </div>
        </section>
      </div>
      <div className="space-y-4">
        {/* Race Goal (FEAT-11) */}
        <section className="space-y-3.5 rounded-card border border-zinc-800/90 bg-surface-card p-5">
          <div>
            <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
              <span>{t('goalSectionTitle')}</span>
              <InfoTooltip text={t('goalSub')} />
            </h2>
            <p className="mt-1 text-[11.5px] text-zinc-400">{t('goalSub')}</p>
          </div>
          <RaceGoalEditor
            value={draft.race_goal ?? createEmptyRaceGoalDraft('run_marathon')}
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
                        marathon_goal: isMarathon ? nextGoal.target_time : prev.personal.marathon_goal,
                      },
                    }
                  : prev,
              )
            }}
          />
        </section>
      </div>
    </div>
  )
}
