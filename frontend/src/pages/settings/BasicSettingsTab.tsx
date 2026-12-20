import type { Dispatch, SetStateAction } from 'react'
import { ChevronDown } from 'lucide-react'
import { NumericStepper, TimeHMSInput } from '../../components/ui'
import { useI18n } from '../../i18n/context'
import {
  sanitizeIntInput,
  tanakaMaxHr,
  type AthleteFormDraft,
} from '../../utils/athleteValidation'
import { formatDurationHM, formatUnit } from '../../utils/format'
import { Field, InfoTooltip, settingsInputClass } from './SettingsPrimitives'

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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
            <Field label={t('sex')} hint={t('sexHint')}>
              <div className="relative">
                <select
                  className={`${settingsInputClass(false)} appearance-none pr-8`}
                  value={draft.personal.gender}
                  onChange={(e) => updatePersonal('gender', e.target.value as 'male' | 'female')}
                >
                  <option value="male">{t('male')}</option>
                  <option value="female">{t('female')}</option>
                </select>
                <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              </div>
            </Field>
            <div className="sm:col-span-2">
              <Field
                label={t('maxHr')}
                hint={formatUnit('bpm', lang)}
                tooltip={t('tipMaxHr')}
                error={errors['personal.max_hr']}
              >
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    className={settingsInputClass(Boolean(errors['personal.max_hr']))}
                    value={draft.personal.max_hr}
                    onChange={(e) => updatePersonal('max_hr', sanitizeIntInput(e.target.value))}
                  />
                  {tanakaHint !== null && (
                    <button
                      type="button"
                      onClick={() => updatePersonal('max_hr', String(tanakaHint))}
                      className="h-9 shrink-0 whitespace-nowrap rounded-control border border-zinc-700 bg-zinc-900 px-2.5 text-[11px] font-medium text-zinc-200 transition hover:bg-zinc-800"
                    >
                      {t('maxHrTanakaBtn')} ({tanakaHint})
                    </button>
                  )}
                </div>
              </Field>
            </div>
          </div>
        </section>

        {/* Optional Marathon Goal */}
        <section className="space-y-3.5 rounded-card border border-zinc-800/90 bg-surface-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                <span>
                  {t('secRunningGoal')} ({t('timeFormatHMS')})
                </span>
                <InfoTooltip text={t('tipMarathonGoal')} />
              </h2>
              <p className="mt-1 text-[11.5px] text-zinc-400">{t('runnerModeHint')}</p>
            </div>
            <label className="flex cursor-pointer items-center gap-2 rounded-control border border-zinc-700 bg-zinc-900/80 px-3 py-1.5 text-xs text-zinc-200">
              <input
                type="checkbox"
                checked={draft.personal.runner_enabled}
                onChange={(e) => {
                  const checked = e.target.checked
                  setDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          personal: {
                            ...prev.personal,
                            runner_enabled: checked,
                            marathon_goal: checked
                              ? prev.personal.marathon_goal || '3:30:00'
                              : prev.personal.marathon_goal,
                          },
                        }
                      : prev,
                  )
                }}
                className="accent-orange-500"
              />
              <span>{t('runnerModeLabel')}</span>
            </label>
          </div>

          {draft.personal.runner_enabled ? (
            <div className="max-w-xs space-y-1">
              <TimeHMSInput
                value={draft.personal.marathon_goal}
                onChange={(val) => updatePersonal('marathon_goal', val)}
                hasError={Boolean(errors['personal.marathon_goal'])}
                ariaLabel={t('marathonGoal')}
              />
              {errors['personal.marathon_goal'] && (
                <p className="text-[10.5px] leading-snug text-rose-400">
                  {errors['personal.marathon_goal']}
                </p>
              )}
            </div>
          ) : (
            <p className="rounded-panel border border-zinc-800 bg-surface-canvas px-3.5 py-2.5 text-[11.5px] text-zinc-400">
              {t('runnerModeOffNote')}
            </p>
          )}
        </section>
      </div>
      <div className="space-y-4">
        {/* Sleep Goals */}
        <section className="space-y-3.5 rounded-card border border-zinc-800/90 bg-surface-card p-5">
          <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
            <span>{t('secSleepGoals')}</span>
            <InfoTooltip text={t('tipSleepGoals')} />
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field
                label={t('totalSleepGoal')}
                hint={
                  Number.isFinite(totalSleepNum) && totalSleepNum > 0
                    ? `${formatUnit('min', lang)} (${formatDurationHM(totalSleepNum, lang)})`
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
                  hasError={Boolean(errors['personal.total_sleep_goal_min'])}
                  ariaLabel={t('totalSleepGoal')}
                />
              </Field>
            </div>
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
                hasError={Boolean(errors['personal.rem_sleep_goal_min'])}
                ariaLabel="REM sleep goal"
              />
            </Field>
          </div>
        </section>
      </div>
    </div>
  )
}
