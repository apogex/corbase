import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Info,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
} from 'lucide-react'
import { api, type AthleteConfig } from '../api/client'
import { DateInput, NumericStepper, SegmentedControl, TimeHMSInput } from '../components/ui'
import { useI18n } from '../i18n/context'
import {
  configToDraft,
  countTabErrors,
  draftToConfig,
  formatBackendValidationError,
  sanitizeIntInput,
  tanakaMaxHr,
  validateAthleteDraft,
  type AthleteFormDraft,
} from '../utils/athleteValidation'
import { formatDurationHM, formatUnit } from '../utils/format'
import {
  evaluateMarathonGoalCelebration,
  type MarathonCelebrationKind,
} from '../utils/marathonCelebration'

interface SettingsPageProps {
  onConfigSaved: () => void
  onDirtyChange?: (dirty: boolean) => void
  saveHandlerRef?: MutableRefObject<((recompute: boolean) => Promise<boolean>) | null>
  onCelebrateMarathonGoal?: (kind: MarathonCelebrationKind) => void
}

type SettingsTab = 'basic' | 'advanced'

function InfoTooltip({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!open) return
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <span
      ref={wrapRef}
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setOpen((v) => !v)
        }}
        aria-label={text}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200 focus:outline-none"
      >
        <Info className="h-3.5 w-3.5" />
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute bottom-full left-1/2 z-30 mb-1.5 w-60 -translate-x-1/2 rounded-panel border border-zinc-700/80 bg-surface-elevated p-2.5 text-left text-[11px] font-normal normal-case leading-relaxed tracking-normal text-zinc-300 shadow-xl"
        >
          {text}
        </span>
      )}
    </span>
  )
}

function Field({
  label,
  hint,
  tooltip,
  error,
  children,
}: {
  label: string
  hint?: string
  tooltip?: string
  error?: string
  children: React.ReactNode
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300">
          <span>{label}</span>
          {tooltip && <InfoTooltip text={tooltip} />}
        </span>
        {hint && <span className="text-[10.5px] text-zinc-500">{hint}</span>}
      </div>
      {children}
      {error && <p className="text-[10.5px] leading-snug text-rose-400">{error}</p>}
    </div>
  )
}

function inputClass(hasError?: boolean): string {
  return `h-9 w-full rounded-control border bg-zinc-900/80 px-3 text-xs tabular-nums text-zinc-100 placeholder-zinc-500 focus:outline-none ${
    hasError
      ? 'border-rose-500/70 focus:border-rose-400'
      : 'border-zinc-800 focus:border-sky-500/60'
  }`
}

export function SettingsPage({
  onConfigSaved,
  onDirtyChange,
  saveHandlerRef,
  onCelebrateMarathonGoal,
}: SettingsPageProps) {
  const { lang, t } = useI18n()
  const [activeTab, setActiveTab] = useState<SettingsTab>('basic')
  const [original, setOriginal] = useState<AthleteFormDraft | null>(null)
  const [draft, setDraft] = useState<AthleteFormDraft | null>(null)
  const [configPath, setConfigPath] = useState('')
  const [loading, setLoading] = useState(true)
  const [savingMode, setSavingMode] = useState<'save' | 'recompute' | null>(null)
  const [status, setStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    api
      .getAthleteConfig()
      .then((res) => {
        if (cancelled) return
        const nextDraft = configToDraft(res.config)
        setOriginal(structuredClone(nextDraft))
        setDraft(structuredClone(nextDraft))
        setConfigPath(res.path)
      })
      .catch((err) => {
        if (!cancelled) {
          setStatus({
            kind: 'err',
            text: formatBackendValidationError(err, lang),
          })
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [lang])

  const errors = useMemo(
    () => (draft ? validateAthleteDraft(draft, lang) : {}),
    [draft, lang],
  )
  const tabErrorCounts = useMemo(() => countTabErrors(errors), [errors])
  const hasErrors = Object.keys(errors).length > 0

  const isDirty = useMemo(
    () => Boolean(original && draft && JSON.stringify(original) !== JSON.stringify(draft)),
    [original, draft],
  )

  useEffect(() => {
    onDirtyChange?.(isDirty)
  }, [isDirty, onDirtyChange])

  useEffect(() => {
    return () => {
      onDirtyChange?.(false)
    }
  }, [onDirtyChange])

  useEffect(() => {
    if (!isDirty) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isDirty])

  const handleSave = useCallback(
    async (recompute: boolean): Promise<boolean> => {
      if (!draft) return false
      if (hasErrors) {
        setStatus({ kind: 'err', text: t('fixErrorsBanner') })
        if (tabErrorCounts.basic > 0 && activeTab !== 'basic') {
          setActiveTab('basic')
        } else if (tabErrorCounts.basic === 0 && tabErrorCounts.advanced > 0 && activeTab !== 'advanced') {
          setActiveTab('advanced')
        }
        return false
      }
      setSavingMode(recompute ? 'recompute' : 'save')
      setStatus(null)
      try {
        const prevGoal = original?.personal.runner_enabled
          ? original.personal.marathon_goal
          : null
        const payload: AthleteConfig = draftToConfig(draft)
        const res = await api.updateAthleteConfig(payload, recompute)
        const savedDraft = configToDraft(res.config)
        const nextGoal = savedDraft.personal.runner_enabled
          ? savedDraft.personal.marathon_goal
          : null
        setOriginal(structuredClone(savedDraft))
        setDraft(structuredClone(savedDraft))
        setStatus({
          kind: 'ok',
          text: recompute ? t('savedAndRecomputed') : t('savedOnly'),
        })
        const celebrationKind = evaluateMarathonGoalCelebration(prevGoal, nextGoal)
        if (celebrationKind) {
          onCelebrateMarathonGoal?.(celebrationKind)
        }
        onConfigSaved()
        return true
      } catch (err) {
        setStatus({
          kind: 'err',
          text: formatBackendValidationError(err, lang),
        })
        return false
      } finally {
        setSavingMode(null)
      }
    },
    [
      draft,
      original,
      hasErrors,
      t,
      tabErrorCounts.basic,
      tabErrorCounts.advanced,
      activeTab,
      onConfigSaved,
      onCelebrateMarathonGoal,
      lang,
    ],
  )

  useEffect(() => {
    if (!saveHandlerRef) return
    saveHandlerRef.current = handleSave
    return () => {
      if (saveHandlerRef.current === handleSave) {
        saveHandlerRef.current = null
      }
    }
  }, [saveHandlerRef, handleSave])

  if (loading || !draft) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-zinc-400">
        {t('loadingConfig')}
      </div>
    )
  }

  const wHrv = Number(draft.recovery_weights.hrv) || 0
  const wSleep = Number(draft.recovery_weights.sleep) || 0
  const wRhr = Number(draft.recovery_weights.rhr) || 0
  const wStress = Number(draft.recovery_weights.stress) || 0
  const weightsSum = wHrv + wSleep + wRhr + wStress
  const weightsValid = !errors['recovery_weights.sum'] && Math.abs(weightsSum - 1.0) <= 0.01

  const ageNum = Number(draft.personal.age)
  const tanakaHint = Number.isInteger(ageNum) && ageNum >= 10 && ageNum <= 110 ? tanakaMaxHr(ageNum) : null
  const totalSleepNum = Number(draft.personal.total_sleep_goal_min)
  const deepSleepNum = Number(draft.personal.deep_sleep_goal_min)
  const remSleepNum = Number(draft.personal.rem_sleep_goal_min)

  const updatePersonal = <K extends keyof AthleteFormDraft['personal']>(
    key: K,
    val: AthleteFormDraft['personal'][K],
  ) => {
    setDraft((prev) => (prev ? { ...prev, personal: { ...prev.personal, [key]: val } } : prev))
  }

  const updateRace = <K extends keyof AthleteFormDraft['reference_race']>(
    key: K,
    val: AthleteFormDraft['reference_race'][K],
  ) => {
    setDraft((prev) =>
      prev ? { ...prev, reference_race: { ...prev.reference_race, [key]: val } } : prev,
    )
  }

  const updateWeights = <K extends keyof AthleteFormDraft['recovery_weights']>(
    key: K,
    val: string,
  ) => {
    setDraft((prev) =>
      prev ? { ...prev, recovery_weights: { ...prev.recovery_weights, [key]: val } } : prev,
    )
  }

  const updateAcwr = <K extends keyof AthleteFormDraft['acwr']>(key: K, val: string) => {
    setDraft((prev) => (prev ? { ...prev, acwr: { ...prev.acwr, [key]: val } } : prev))
  }

  const updateGate = <K extends keyof AthleteFormDraft['readiness_gate']>(
    key: K,
    val: string,
  ) => {
    setDraft((prev) =>
      prev ? { ...prev, readiness_gate: { ...prev.readiness_gate, [key]: val } } : prev,
    )
  }

  const updateVdot = <K extends keyof AthleteFormDraft['run_vdot']>(key: K, val: string) => {
    setDraft((prev) => (prev ? { ...prev, run_vdot: { ...prev.run_vdot, [key]: val } } : prev))
  }

  const tabOptions = [
    {
      value: 'basic' as SettingsTab,
      label: (
        <span className="inline-flex items-center gap-1.5">
          <span>{t('settingsTabBasic')}</span>
          {tabErrorCounts.basic > 0 && (
            <span className="rounded-pill bg-rose-500/20 px-1.5 py-0.5 text-[9.5px] font-semibold tabular-nums text-rose-300">
              {tabErrorCounts.basic}
            </span>
          )}
        </span>
      ),
    },
    {
      value: 'advanced' as SettingsTab,
      label: (
        <span className="inline-flex items-center gap-1.5">
          <span>{t('settingsTabAdvanced')}</span>
          {tabErrorCounts.advanced > 0 && (
            <span className="rounded-pill bg-rose-500/20 px-1.5 py-0.5 text-[9.5px] font-semibold tabular-nums text-rose-300">
              {tabErrorCounts.advanced}
            </span>
          )}
        </span>
      ),
    },
  ]

  return (
    <div className="space-y-5 p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-zinc-800/90 bg-surface-card p-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <SlidersHorizontal className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              {t('athleteSettings')}
            </h1>
            <p className="mt-0.5 text-xs text-zinc-400">
              {t('sourceFile')} <code className="text-zinc-200">{configPath || 'config/athlete.yaml'}</code>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (original) {
                setDraft(structuredClone(original))
                setStatus(null)
              }
            }}
            disabled={savingMode !== null}
            className="flex items-center gap-1.5 rounded-control border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t('resetBtn')}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleSave(false)}
            disabled={savingMode !== null || hasErrors}
            className="flex items-center gap-1.5 rounded-control border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{savingMode === 'save' ? t('savingBtn') : t('saveBtn')}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleSave(true)}
            disabled={savingMode !== null || hasErrors}
            className="flex items-center gap-1.5 rounded-control bg-orange-500 px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-orange-400 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${savingMode === 'recompute' ? 'animate-spin' : ''}`} />
            <span>
              {savingMode === 'recompute' ? t('recomputingBtn') : t('saveRecomputeBtn')}
            </span>
          </button>
        </div>
      </div>

      {/* Category Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          ariaLabel={t('athleteSettings')}
          value={activeTab}
          onChange={setActiveTab}
          options={tabOptions}
          accent="orange"
        />
        <div className="flex flex-wrap items-center gap-2">
          {isDirty && !hasErrors && (
            <span className="inline-flex items-center gap-1.5 rounded-pill border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300">
              <span>{t('unsavedChangesBadge')}</span>
            </span>
          )}
          {hasErrors && (
            <span className="inline-flex items-center gap-1.5 rounded-pill border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{t('fixErrorsBanner')}</span>
            </span>
          )}
        </div>
      </div>

      {status && (
        <div
          className={`flex items-start gap-2 rounded-panel border px-4 py-3 text-xs ${
            status.kind === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
          }`}
        >
          {status.kind === 'ok' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{status.text}</span>
        </div>
      )}

      {activeTab === 'basic' ? (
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
                      className={`${inputClass(false)} appearance-none pr-8`}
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
                        className={inputClass(Boolean(errors['personal.max_hr']))}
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
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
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
        </div>
      )}
    </div>
  )
}
