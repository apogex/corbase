import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Info,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
} from 'lucide-react'
import { api, type AthleteConfig } from '../api/client'
import { DateInput, SegmentedControl, TimeHMSInput } from '../components/ui'
import { useI18n } from '../i18n/context'
import {
  configToDraft,
  countTabErrors,
  draftToConfig,
  formatBackendValidationError,
  sanitizeDecimalInput,
  sanitizeIntInput,
  tanakaMaxHr,
  validateAthleteDraft,
  type AthleteFormDraft,
} from '../utils/athleteValidation'
import { formatDurationHM, formatUnit } from '../utils/format'

interface SettingsPageProps {
  onConfigSaved: () => void
  onDirtyChange?: (dirty: boolean) => void
  saveHandlerRef?: MutableRefObject<((recompute: boolean) => Promise<boolean>) | null>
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

export function SettingsPage({ onConfigSaved, onDirtyChange, saveHandlerRef }: SettingsPageProps) {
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
        const payload: AthleteConfig = draftToConfig(draft)
        const res = await api.updateAthleteConfig(payload, recompute)
        const savedDraft = configToDraft(res.config)
        setOriginal(structuredClone(savedDraft))
        setDraft(structuredClone(savedDraft))
        setStatus({
          kind: 'ok',
          text: recompute ? t('savedAndRecomputed') : t('savedOnly'),
        })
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
    [draft, hasErrors, t, tabErrorCounts.basic, tabErrorCounts.advanced, activeTab, onConfigSaved, lang],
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
                  <div
                    className={`flex h-9 w-full items-center overflow-hidden rounded-control border bg-zinc-900/80 ${
                      errors['personal.age']
                        ? 'border-rose-500/70 focus-within:border-rose-400'
                        : 'border-zinc-800 focus-within:border-sky-500/60'
                    }`}
                  >
                    <button
                      type="button"
                      aria-label="Decrease age"
                      disabled={Number.isInteger(ageNum) && ageNum <= 10}
                      onClick={() => {
                        const base = Number.isInteger(ageNum) && ageNum >= 10 && ageNum <= 110 ? ageNum : 35
                        updatePersonal('age', String(Math.max(10, Math.min(110, base - 1))))
                      }}
                      className="flex h-full w-8 shrink-0 items-center justify-center border-r border-zinc-800 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-35"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label={t('age')}
                      className="min-w-0 flex-1 bg-transparent px-1 text-center text-xs tabular-nums text-zinc-100 focus:outline-none"
                      value={draft.personal.age}
                      onChange={(e) => updatePersonal('age', sanitizeIntInput(e.target.value))}
                    />
                    <button
                      type="button"
                      aria-label="Increase age"
                      disabled={Number.isInteger(ageNum) && ageNum >= 110}
                      onClick={() => {
                        const base = Number.isInteger(ageNum) && ageNum >= 10 && ageNum <= 110 ? ageNum : 35
                        updatePersonal('age', String(Math.max(10, Math.min(110, base + 1))))
                      }}
                      className="flex h-full w-8 shrink-0 items-center justify-center border-l border-zinc-800 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-35"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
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

            {/* Optional Running / Marathon Goal */}
            <section className="space-y-3.5 rounded-card border border-zinc-800/90 bg-surface-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                    <span>{t('secRunningGoal')}</span>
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
                <div className="max-w-xs">
                  <Field
                    label={t('marathonGoal')}
                    error={errors['personal.marathon_goal']}
                  >
                    <TimeHMSInput
                      value={draft.personal.marathon_goal}
                      onChange={(val) => updatePersonal('marathon_goal', val)}
                      hasError={Boolean(errors['personal.marathon_goal'])}
                      ariaLabel={t('marathonGoal')}
                    />
                  </Field>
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
                    <input
                      type="text"
                      inputMode="numeric"
                      className={inputClass(Boolean(errors['personal.total_sleep_goal_min']))}
                      value={draft.personal.total_sleep_goal_min}
                      onChange={(e) =>
                        updatePersonal('total_sleep_goal_min', sanitizeIntInput(e.target.value))
                      }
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
                  <input
                    type="text"
                    inputMode="numeric"
                    className={inputClass(Boolean(errors['personal.deep_sleep_goal_min']))}
                    value={draft.personal.deep_sleep_goal_min}
                    onChange={(e) =>
                      updatePersonal('deep_sleep_goal_min', sanitizeIntInput(e.target.value))
                    }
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
                  <input
                    type="text"
                    inputMode="numeric"
                    className={inputClass(Boolean(errors['personal.rem_sleep_goal_min']))}
                    value={draft.personal.rem_sleep_goal_min}
                    onChange={(e) =>
                      updatePersonal('rem_sleep_goal_min', sanitizeIntInput(e.target.value))
                    }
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
                  <input
                    type="text"
                    inputMode="decimal"
                    className={inputClass(Boolean(errors['reference_race.distance_km']))}
                    value={draft.reference_race.distance_km}
                    onChange={(e) => updateRace('distance_km', sanitizeDecimalInput(e.target.value))}
                  />
                </Field>
                <Field
                  label={t('fallbackVo2Factor')}
                  hint={t('whenNoRace')}
                  tooltip={t('tipFallbackVo2Factor')}
                  error={errors['personal.calibration_factor']}
                >
                  <input
                    type="text"
                    inputMode="decimal"
                    className={inputClass(Boolean(errors['personal.calibration_factor']))}
                    value={draft.personal.calibration_factor}
                    onChange={(e) =>
                      updatePersonal('calibration_factor', sanitizeDecimalInput(e.target.value))
                    }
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
                  <input
                    type="text"
                    inputMode="numeric"
                    className={inputClass(Boolean(errors['personal.hrv_baseline_days']))}
                    value={draft.personal.hrv_baseline_days}
                    onChange={(e) =>
                      updatePersonal('hrv_baseline_days', sanitizeIntInput(e.target.value))
                    }
                  />
                </Field>
                <Field
                  label={t('overnightHrvWin')}
                  hint={t('hoursRangeHint')}
                  tooltip={t('tipHrvNightWin')}
                  error={errors['personal.hrv_night_start'] || errors['personal.hrv_night_end']}
                >
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      className={inputClass(Boolean(errors['personal.hrv_night_start']))}
                      value={draft.personal.hrv_night_start}
                      onChange={(e) =>
                        updatePersonal('hrv_night_start', sanitizeIntInput(e.target.value))
                      }
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      className={inputClass(Boolean(errors['personal.hrv_night_end']))}
                      value={draft.personal.hrv_night_end}
                      onChange={(e) =>
                        updatePersonal('hrv_night_end', sanitizeIntInput(e.target.value))
                      }
                    />
                  </div>
                </Field>
                <Field
                  label={t('rhrBaseline')}
                  hint={t('daysUnit')}
                  error={errors['personal.resting_hr_baseline_days']}
                >
                  <input
                    type="text"
                    inputMode="numeric"
                    className={inputClass(Boolean(errors['personal.resting_hr_baseline_days']))}
                    value={draft.personal.resting_hr_baseline_days}
                    onChange={(e) =>
                      updatePersonal('resting_hr_baseline_days', sanitizeIntInput(e.target.value))
                    }
                  />
                </Field>
                <Field
                  label={t('gapLookback')}
                  hint={t('daysUnit')}
                  tooltip={t('tipGapLookback')}
                  error={errors['gap_lookback_days']}
                >
                  <input
                    type="text"
                    inputMode="numeric"
                    className={inputClass(Boolean(errors['gap_lookback_days']))}
                    value={draft.gap_lookback_days}
                    onChange={(e) =>
                      setDraft((prev) =>
                        prev ? { ...prev, gap_lookback_days: sanitizeIntInput(e.target.value) } : prev,
                      )
                    }
                  />
                </Field>
                <Field
                  label={t('rrBaselineSpike')}
                  hint={t('rrUnitHint')}
                  error={errors['personal.rr_baseline_days'] || errors['personal.rr_spike_threshold']}
                >
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      className={inputClass(Boolean(errors['personal.rr_baseline_days']))}
                      value={draft.personal.rr_baseline_days}
                      onChange={(e) =>
                        updatePersonal('rr_baseline_days', sanitizeIntInput(e.target.value))
                      }
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      className={inputClass(Boolean(errors['personal.rr_spike_threshold']))}
                      value={draft.personal.rr_spike_threshold}
                      onChange={(e) =>
                        updatePersonal('rr_spike_threshold', sanitizeDecimalInput(e.target.value))
                      }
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
                    <input
                      type="text"
                      inputMode="numeric"
                      className={inputClass(Boolean(errors['personal.wrist_temp_baseline_days']))}
                      value={draft.personal.wrist_temp_baseline_days}
                      onChange={(e) =>
                        updatePersonal('wrist_temp_baseline_days', sanitizeIntInput(e.target.value))
                      }
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      className={inputClass(Boolean(errors['personal.wrist_temp_spike_threshold']))}
                      value={draft.personal.wrist_temp_spike_threshold}
                      onChange={(e) =>
                        updatePersonal(
                          'wrist_temp_spike_threshold',
                          sanitizeDecimalInput(e.target.value),
                        )
                      }
                    />
                  </div>
                </Field>
                <Field
                  label={t('asymCaution')}
                  hint="%"
                  tooltip={t('tipAsymmetry')}
                  error={errors['personal.max_safe_asymmetry']}
                >
                  <input
                    type="text"
                    inputMode="decimal"
                    className={inputClass(Boolean(errors['personal.max_safe_asymmetry']))}
                    value={draft.personal.max_safe_asymmetry}
                    onChange={(e) =>
                      updatePersonal('max_safe_asymmetry', sanitizeDecimalInput(e.target.value))
                    }
                  />
                </Field>
                <Field
                  label={t('asymNogo')}
                  hint="%"
                  error={errors['personal.max_hard_asymmetry']}
                >
                  <input
                    type="text"
                    inputMode="decimal"
                    className={inputClass(Boolean(errors['personal.max_hard_asymmetry']))}
                    value={draft.personal.max_hard_asymmetry}
                    onChange={(e) =>
                      updatePersonal('max_hard_asymmetry', sanitizeDecimalInput(e.target.value))
                    }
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
                    <input
                      type="text"
                      inputMode="decimal"
                      className={inputClass(Boolean(errors['readiness_gate.go_recovery_min']))}
                      value={draft.readiness_gate.go_recovery_min}
                      onChange={(e) =>
                        updateGate('go_recovery_min', sanitizeDecimalInput(e.target.value))
                      }
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      className={inputClass(Boolean(errors['readiness_gate.caution_recovery_min']))}
                      value={draft.readiness_gate.caution_recovery_min}
                      onChange={(e) =>
                        updateGate('caution_recovery_min', sanitizeDecimalInput(e.target.value))
                      }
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
                    <input
                      type="text"
                      inputMode="numeric"
                      className={inputClass(Boolean(errors['readiness_gate.low_days_nogo']))}
                      value={draft.readiness_gate.low_days_nogo}
                      onChange={(e) =>
                        updateGate('low_days_nogo', sanitizeIntInput(e.target.value))
                      }
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      className={inputClass(Boolean(errors['readiness_gate.trend_window_days']))}
                      value={draft.readiness_gate.trend_window_days}
                      onChange={(e) =>
                        updateGate('trend_window_days', sanitizeIntInput(e.target.value))
                      }
                    />
                  </div>
                </Field>
                <Field
                  label={t('hrv7dCautionZ')}
                  error={errors['readiness_gate.hrv_z_caution']}
                >
                  <input
                    type="text"
                    inputMode="decimal"
                    className={inputClass(Boolean(errors['readiness_gate.hrv_z_caution']))}
                    value={draft.readiness_gate.hrv_z_caution}
                    onChange={(e) =>
                      updateGate('hrv_z_caution', sanitizeDecimalInput(e.target.value, true))
                    }
                  />
                </Field>
                <Field
                  label={t('vdotWindowRuns')}
                  hint={t('daysCountHint')}
                  error={errors['run_vdot.window_days'] || errors['run_vdot.min_runs']}
                >
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      className={inputClass(Boolean(errors['run_vdot.window_days']))}
                      value={draft.run_vdot.window_days}
                      onChange={(e) => updateVdot('window_days', sanitizeIntInput(e.target.value))}
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      className={inputClass(Boolean(errors['run_vdot.min_runs']))}
                      value={draft.run_vdot.min_runs}
                      onChange={(e) => updateVdot('min_runs', sanitizeIntInput(e.target.value))}
                    />
                  </div>
                </Field>
                <Field
                  label={t('vdotDistDur')}
                  hint={`${formatUnit('km', lang)} | ${formatUnit('min', lang)}`}
                  error={errors['run_vdot.min_distance_km'] || errors['run_vdot.min_duration_min']}
                >
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      inputMode="decimal"
                      className={inputClass(Boolean(errors['run_vdot.min_distance_km']))}
                      value={draft.run_vdot.min_distance_km}
                      onChange={(e) =>
                        updateVdot('min_distance_km', sanitizeDecimalInput(e.target.value))
                      }
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      className={inputClass(Boolean(errors['run_vdot.min_duration_min']))}
                      value={draft.run_vdot.min_duration_min}
                      onChange={(e) =>
                        updateVdot('min_duration_min', sanitizeDecimalInput(e.target.value))
                      }
                    />
                  </div>
                </Field>
                <Field
                  label={t('vdotFallback')}
                  tooltip={t('tipVdotFallback')}
                  error={errors['run_vdot.calibration_factor']}
                >
                  <input
                    type="text"
                    inputMode="decimal"
                    className={inputClass(Boolean(errors['run_vdot.calibration_factor']))}
                    value={draft.run_vdot.calibration_factor}
                    onChange={(e) =>
                      updateVdot('calibration_factor', sanitizeDecimalInput(e.target.value))
                    }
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
                  <input
                    type="text"
                    inputMode="decimal"
                    className={inputClass(Boolean(errors['recovery_weights.hrv']))}
                    value={draft.recovery_weights.hrv}
                    onChange={(e) => updateWeights('hrv', sanitizeDecimalInput(e.target.value))}
                  />
                </Field>
                <Field label={t('sleepWeight')} error={errors['recovery_weights.sleep']}>
                  <input
                    type="text"
                    inputMode="decimal"
                    className={inputClass(Boolean(errors['recovery_weights.sleep']))}
                    value={draft.recovery_weights.sleep}
                    onChange={(e) => updateWeights('sleep', sanitizeDecimalInput(e.target.value))}
                  />
                </Field>
                <Field label={t('rhrWeight')} error={errors['recovery_weights.rhr']}>
                  <input
                    type="text"
                    inputMode="decimal"
                    className={inputClass(Boolean(errors['recovery_weights.rhr']))}
                    value={draft.recovery_weights.rhr}
                    onChange={(e) => updateWeights('rhr', sanitizeDecimalInput(e.target.value))}
                  />
                </Field>
                <Field label={t('tsbWeight')} error={errors['recovery_weights.stress']}>
                  <input
                    type="text"
                    inputMode="decimal"
                    className={inputClass(Boolean(errors['recovery_weights.stress']))}
                    value={draft.recovery_weights.stress}
                    onChange={(e) => updateWeights('stress', sanitizeDecimalInput(e.target.value))}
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
                <Field
                  label={t('acuteChronicSeed')}
                  hint={t('daysUnit')}
                  error={errors['acwr.acute_days'] || errors['acwr.chronic_days'] || errors['acwr.seed_days']}
                >
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      className={inputClass(Boolean(errors['acwr.acute_days']))}
                      value={draft.acwr.acute_days}
                      onChange={(e) => updateAcwr('acute_days', sanitizeIntInput(e.target.value))}
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      className={inputClass(Boolean(errors['acwr.chronic_days']))}
                      value={draft.acwr.chronic_days}
                      onChange={(e) => updateAcwr('chronic_days', sanitizeIntInput(e.target.value))}
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      className={inputClass(Boolean(errors['acwr.seed_days']))}
                      value={draft.acwr.seed_days}
                      onChange={(e) => updateAcwr('seed_days', sanitizeIntInput(e.target.value))}
                    />
                  </div>
                </Field>
                <Field
                  label={t('sweetSpotBand')}
                  hint={t('lowHighHint')}
                  tooltip={t('tipAcwrBand')}
                  error={errors['acwr.sweet_spot_low'] || errors['acwr.sweet_spot_high']}
                >
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      inputMode="decimal"
                      className={inputClass(Boolean(errors['acwr.sweet_spot_low']))}
                      value={draft.acwr.sweet_spot_low}
                      onChange={(e) =>
                        updateAcwr('sweet_spot_low', sanitizeDecimalInput(e.target.value))
                      }
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      className={inputClass(Boolean(errors['acwr.sweet_spot_high']))}
                      value={draft.acwr.sweet_spot_high}
                      onChange={(e) =>
                        updateAcwr('sweet_spot_high', sanitizeDecimalInput(e.target.value))
                      }
                    />
                  </div>
                </Field>
                <Field
                  label={t('dangerDetraining')}
                  hint={t('highLowHint')}
                  error={errors['acwr.danger_threshold'] || errors['acwr.detraining_below']}
                >
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      inputMode="decimal"
                      className={inputClass(Boolean(errors['acwr.danger_threshold']))}
                      value={draft.acwr.danger_threshold}
                      onChange={(e) =>
                        updateAcwr('danger_threshold', sanitizeDecimalInput(e.target.value))
                      }
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      className={inputClass(Boolean(errors['acwr.detraining_below']))}
                      value={draft.acwr.detraining_below}
                      onChange={(e) =>
                        updateAcwr('detraining_below', sanitizeDecimalInput(e.target.value))
                      }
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
                    <input
                      type="text"
                      inputMode="decimal"
                      className={inputClass(Boolean(errors['acwr.target_acwr']))}
                      value={draft.acwr.target_acwr}
                      onChange={(e) =>
                        updateAcwr('target_acwr', sanitizeDecimalInput(e.target.value))
                      }
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      className={inputClass(Boolean(errors['acwr.max_weekly_increase']))}
                      value={draft.acwr.max_weekly_increase}
                      onChange={(e) =>
                        updateAcwr('max_weekly_increase', sanitizeDecimalInput(e.target.value))
                      }
                    />
                  </div>
                </Field>
                <Field
                  label={t('maxGapImpute')}
                  hint={t('daysUnit')}
                  error={errors['acwr.max_gap_fill_days']}
                >
                  <input
                    type="text"
                    inputMode="numeric"
                    className={inputClass(Boolean(errors['acwr.max_gap_fill_days']))}
                    value={draft.acwr.max_gap_fill_days}
                    onChange={(e) =>
                      updateAcwr('max_gap_fill_days', sanitizeIntInput(e.target.value))
                    }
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
                    <input
                      type="text"
                      inputMode="decimal"
                      className={inputClass(Boolean(errors[`workout_intensity.${k}`]))}
                      value={v}
                      onChange={(e) =>
                        setDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                workout_intensity: {
                                  ...prev.workout_intensity,
                                  [k]: sanitizeDecimalInput(e.target.value),
                                },
                              }
                            : prev,
                        )
                      }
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
