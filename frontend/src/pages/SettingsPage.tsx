import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Globe, Moon, RefreshCw, RotateCcw, Save, SlidersHorizontal, Sun } from 'lucide-react'
import { api, type AthleteConfig } from '../api/client'
import { SUPPORTED_LANGUAGES, useI18n } from '../i18n/context'
import { type Lang } from '../i18n/translations'
import { useTheme } from '../theme/context'
import { formatDurationHM, formatUnit } from '../utils/format'
import { IS_APPLE_OS, MOD_KEY } from '../utils/platform'

interface SettingsPageProps {
  onConfigSaved: () => void
}

function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <label className="block space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-zinc-300">{label}</span>
        {hint && <span className="text-[10.5px] text-zinc-500">{hint}</span>}
      </div>
      {children}
    </label>
  )
}

const inputCls =
  'w-full rounded-lg border border-zinc-800 bg-zinc-900/80 px-3 py-1.5 text-xs tabular-nums text-zinc-100 focus:border-sky-500/60 focus:outline-none'

export function SettingsPage({ onConfigSaved }: SettingsPageProps) {
  const { lang, setLang, t } = useI18n()
  const { theme, setTheme } = useTheme()
  const [original, setOriginal] = useState<AthleteConfig | null>(null)
  const [form, setForm] = useState<AthleteConfig | null>(null)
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
        const normalized: AthleteConfig = {
          ...res.config,
          reference_race: res.config.reference_race ?? { date: '', time: '', distance_km: 42.195 },
        }
        setOriginal(structuredClone(normalized))
        setForm(structuredClone(normalized))
        setConfigPath(res.path)
      })
      .catch((err) => {
        if (!cancelled) setStatus({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to load config' })
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (loading || !form) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-zinc-400">
        {t('loadingConfig')}
      </div>
    )
  }

  const weightsSum =
    form.recovery_weights.hrv +
    form.recovery_weights.sleep +
    form.recovery_weights.rhr +
    form.recovery_weights.stress
  const weightsValid = Math.abs(weightsSum - 1.0) <= 0.01

  const updatePersonal = <K extends keyof AthleteConfig['personal']>(
    key: K,
    val: AthleteConfig['personal'][K],
  ) => {
    setForm((prev) => (prev ? { ...prev, personal: { ...prev.personal, [key]: val } } : prev))
  }

  const updateWeights = <K extends keyof AthleteConfig['recovery_weights']>(key: K, val: number) => {
    setForm((prev) =>
      prev ? { ...prev, recovery_weights: { ...prev.recovery_weights, [key]: val } } : prev,
    )
  }

  const updateAcwr = <K extends keyof AthleteConfig['acwr']>(key: K, val: number) => {
    setForm((prev) => (prev ? { ...prev, acwr: { ...prev.acwr, [key]: val } } : prev))
  }

  const updateGate = <K extends keyof AthleteConfig['readiness_gate']>(key: K, val: number) => {
    setForm((prev) =>
      prev ? { ...prev, readiness_gate: { ...prev.readiness_gate, [key]: val } } : prev,
    )
  }

  const updateVdot = <K extends keyof AthleteConfig['run_vdot']>(key: K, val: number) => {
    setForm((prev) => (prev ? { ...prev, run_vdot: { ...prev.run_vdot, [key]: val } } : prev))
  }

  const handleSave = async (recompute: boolean) => {
    if (!form) return
    setSavingMode(recompute ? 'recompute' : 'save')
    setStatus(null)
    try {
      const payload: AthleteConfig = {
        ...form,
        reference_race:
          form.reference_race && form.reference_race.date
            ? {
                date: form.reference_race.date,
                time: form.reference_race.time || null,
                distance_km: form.reference_race.distance_km || 42.195,
              }
            : null,
      }
      const res = await api.updateAthleteConfig(payload, recompute)
      const savedCopy: AthleteConfig = {
        ...res.config,
        reference_race: res.config.reference_race ?? { date: '', time: '', distance_km: 42.195 },
      }
      setOriginal(structuredClone(savedCopy))
      setForm(structuredClone(savedCopy))
      setStatus({
        kind: 'ok',
        text: recompute ? t('savedAndRecomputed') : t('savedOnly'),
      })
      onConfigSaved()
    } catch (err) {
      setStatus({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to save configuration',
      })
    } finally {
      setSavingMode(null)
    }
  }

  return (
    <div className="space-y-5 p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-800/90 bg-surface-card p-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <SlidersHorizontal className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold text-white">{t('athleteSettings')}</h1>
            <p className="mt-0.5 text-xs text-zinc-400">
              {t('sourceFile')} <code className="text-zinc-200">{configPath || 'config/athlete.yaml'}</code>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              if (original) {
                setForm(structuredClone(original))
                setStatus(null)
              }
            }}
            disabled={savingMode !== null}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t('resetBtn')}</span>
          </button>

          <button
            onClick={() => void handleSave(false)}
            disabled={savingMode !== null || !weightsValid}
            className="flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{savingMode === 'save' ? t('savingBtn') : t('saveBtn')}</span>
          </button>

          <button
            onClick={() => void handleSave(true)}
            disabled={savingMode !== null || !weightsValid}
            className="flex items-center gap-1.5 rounded-lg bg-orange-500 px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-orange-400 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${savingMode === 'recompute' ? 'animate-spin' : ''}`} />
            <span>
              {savingMode === 'recompute' ? t('recomputingBtn') : t('saveRecomputeBtn')}
            </span>
          </button>
        </div>
      </div>

      {status && (
        <div
          className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-xs ${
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

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-800/90 bg-surface-card px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
            <Globe className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              {t('secInterface')}
            </h2>
            <p className="mt-0.5 text-[11.5px] text-zinc-400">
              {t('interfaceAppearanceDesc')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-zinc-400">{t('interfaceTheme')}</span>
            <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900/80 p-0.5">
              <button
                type="button"
                onClick={() => setTheme('dark')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  theme === 'dark'
                    ? 'bg-surface-active text-white shadow-sm ring-1 ring-zinc-700/80'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Moon className="h-3 w-3 text-indigo-400" />
                <span>{t('themeDark')}</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme('light')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  theme === 'light'
                    ? 'bg-surface-active text-white shadow-sm ring-1 ring-zinc-700/80'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Sun className="h-3 w-3 text-amber-400" />
                <span>{t('themeLight')}</span>
              </button>
            </div>
            <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
              {IS_APPLE_OS ? '⌘⇧L' : 'Ctrl+Shift+L'}
            </kbd>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-zinc-400">{t('interfaceLanguage')}</span>
            <select
              aria-label={t('interfaceLanguage')}
              className="rounded-lg border border-zinc-800 bg-zinc-900/80 px-3 py-1.5 text-xs font-medium text-zinc-100 focus:border-sky-500/60 focus:outline-none"
              value={lang}
              onChange={(e) => setLang(e.target.value as Lang)}
            >
              {SUPPORTED_LANGUAGES.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.label}
                </option>
              ))}
            </select>
            <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
              {MOD_KEY}T
            </kbd>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* Personal & Sleep Goals */}
        <section className="space-y-3.5 rounded-2xl border border-zinc-800/90 bg-surface-card p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
            {t('secPersonal')}
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('age')} hint={t('years')}>
              <input
                type="number"
                className={inputCls}
                value={form.personal.age}
                onChange={(e) => updatePersonal('age', Number(e.target.value))}
              />
            </Field>
            <Field label={t('sex')} hint={t('sexHint')}>
              <select
                className={inputCls}
                value={form.personal.gender}
                onChange={(e) => updatePersonal('gender', e.target.value as 'male' | 'female')}
              >
                <option value="male">{t('male')}</option>
                <option value="female">{t('female')}</option>
              </select>
            </Field>
            <Field label={t('maxHr')} hint={formatUnit('bpm', lang)}>
              <input
                type="number"
                className={inputCls}
                value={form.personal.max_hr}
                onChange={(e) => updatePersonal('max_hr', Number(e.target.value))}
              />
            </Field>
            <Field label={t('marathonGoal')} hint="H:MM:SS">
              <input
                type="text"
                className={inputCls}
                value={form.personal.marathon_goal}
                onChange={(e) => updatePersonal('marathon_goal', e.target.value)}
              />
            </Field>
            <Field
              label={t('totalSleepGoal')}
              hint={`${formatUnit('min', lang)} (${formatDurationHM(form.personal.total_sleep_goal_min, lang)})`}
            >
              <input
                type="number"
                className={inputCls}
                value={form.personal.total_sleep_goal_min}
                onChange={(e) => updatePersonal('total_sleep_goal_min', Number(e.target.value))}
              />
            </Field>
            <Field
              label={t('deepRemGoals')}
              hint={`${formatDurationHM(form.personal.deep_sleep_goal_min, lang)} / ${formatDurationHM(form.personal.rem_sleep_goal_min, lang)}`}
            >
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  className={inputCls}
                  value={form.personal.deep_sleep_goal_min}
                  onChange={(e) => updatePersonal('deep_sleep_goal_min', Number(e.target.value))}
                />
                <input
                  type="number"
                  className={inputCls}
                  value={form.personal.rem_sleep_goal_min}
                  onChange={(e) => updatePersonal('rem_sleep_goal_min', Number(e.target.value))}
                />
              </div>
            </Field>
            <Field label={t('asymCaution')} hint="%">
              <input
                type="number"
                step="0.1"
                className={inputCls}
                value={form.personal.max_safe_asymmetry}
                onChange={(e) => updatePersonal('max_safe_asymmetry', Number(e.target.value))}
              />
            </Field>
            <Field label={t('asymNogo')} hint="%">
              <input
                type="number"
                step="0.1"
                className={inputCls}
                value={form.personal.max_hard_asymmetry}
                onChange={(e) => updatePersonal('max_hard_asymmetry', Number(e.target.value))}
              />
            </Field>
          </div>
        </section>

        {/* Reference Race Calibration */}
        <section className="space-y-3.5 rounded-2xl border border-zinc-800/90 bg-surface-card p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
            {t('secRefRace')}
          </h2>
          <p className="text-[11.5px] text-zinc-400">{t('refRaceDesc')}</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('raceDate')} hint="YYYY-MM-DD">
              <input
                type="date"
                className={inputCls}
                value={form.reference_race?.date ?? ''}
                onChange={(e) =>
                  setForm((prev) =>
                    prev
                      ? {
                          ...prev,
                          reference_race: {
                            date: e.target.value,
                            time: prev.reference_race?.time ?? '',
                            distance_km: prev.reference_race?.distance_km ?? 42.195,
                          },
                        }
                      : prev,
                  )
                }
              />
            </Field>
            <Field label={t('finishTime')} hint="H:MM:SS">
              <input
                type="text"
                className={inputCls}
                value={form.reference_race?.time ?? ''}
                onChange={(e) =>
                  setForm((prev) =>
                    prev
                      ? {
                          ...prev,
                          reference_race: {
                            date: prev.reference_race?.date ?? '',
                            time: e.target.value,
                            distance_km: prev.reference_race?.distance_km ?? 42.195,
                          },
                        }
                      : prev,
                  )
                }
              />
            </Field>
            <Field label={t('raceDistance')} hint={formatUnit('km', lang)}>
              <input
                type="number"
                step="0.005"
                className={inputCls}
                value={form.reference_race?.distance_km ?? 42.195}
                onChange={(e) =>
                  setForm((prev) =>
                    prev
                      ? {
                          ...prev,
                          reference_race: {
                            date: prev.reference_race?.date ?? '',
                            time: prev.reference_race?.time ?? '',
                            distance_km: Number(e.target.value),
                          },
                        }
                      : prev,
                  )
                }
              />
            </Field>
            <Field label={t('fallbackVo2Factor')} hint={t('whenNoRace')}>
              <input
                type="number"
                step="0.01"
                className={inputCls}
                value={form.personal.calibration_factor}
                onChange={(e) => updatePersonal('calibration_factor', Number(e.target.value))}
              />
            </Field>
          </div>
        </section>

        {/* Recovery Score Weights */}
        <section className="space-y-3.5 rounded-2xl border border-zinc-800/90 bg-surface-card p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              {t('secWeights')}
            </h2>
            <span
              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                weightsValid
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-rose-500/20 text-rose-300'
              }`}
            >
              {t('sumLabel')} {weightsSum.toFixed(2)} {weightsValid ? '✓' : t('mustEqual1')}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('hrvWeight')}>
              <input
                type="number"
                step="0.05"
                className={inputCls}
                value={form.recovery_weights.hrv}
                onChange={(e) => updateWeights('hrv', Number(e.target.value))}
              />
            </Field>
            <Field label={t('sleepWeight')}>
              <input
                type="number"
                step="0.05"
                className={inputCls}
                value={form.recovery_weights.sleep}
                onChange={(e) => updateWeights('sleep', Number(e.target.value))}
              />
            </Field>
            <Field label={t('rhrWeight')}>
              <input
                type="number"
                step="0.05"
                className={inputCls}
                value={form.recovery_weights.rhr}
                onChange={(e) => updateWeights('rhr', Number(e.target.value))}
              />
            </Field>
            <Field label={t('tsbWeight')}>
              <input
                type="number"
                step="0.05"
                className={inputCls}
                value={form.recovery_weights.stress}
                onChange={(e) => updateWeights('stress', Number(e.target.value))}
              />
            </Field>
          </div>
        </section>

        {/* Baselines & Apple Vitals */}
        <section className="space-y-3.5 rounded-2xl border border-zinc-800/90 bg-surface-card p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
            {t('secBaselines')}
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('hrvBaselineWin')} hint={t('daysUnit')}>
              <input
                type="number"
                className={inputCls}
                value={form.personal.hrv_baseline_days}
                onChange={(e) => updatePersonal('hrv_baseline_days', Number(e.target.value))}
              />
            </Field>
            <Field label={t('overnightHrvWin')} hint={t('hoursRangeHint')}>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  className={inputCls}
                  value={form.personal.hrv_night_hours[0]}
                  onChange={(e) =>
                    updatePersonal('hrv_night_hours', [
                      Number(e.target.value),
                      form.personal.hrv_night_hours[1],
                    ])
                  }
                />
                <input
                  type="number"
                  className={inputCls}
                  value={form.personal.hrv_night_hours[1]}
                  onChange={(e) =>
                    updatePersonal('hrv_night_hours', [
                      form.personal.hrv_night_hours[0],
                      Number(e.target.value),
                    ])
                  }
                />
              </div>
            </Field>
            <Field label={t('rhrBaseline')} hint={t('daysUnit')}>
              <input
                type="number"
                className={inputCls}
                value={form.personal.resting_hr_baseline_days}
                onChange={(e) => updatePersonal('resting_hr_baseline_days', Number(e.target.value))}
              />
            </Field>
            <Field label={t('gapLookback')} hint={t('daysUnit')}>
              <input
                type="number"
                className={inputCls}
                value={form.gap_lookback_days}
                onChange={(e) =>
                  setForm((prev) =>
                    prev ? { ...prev, gap_lookback_days: Number(e.target.value) } : prev,
                  )
                }
              />
            </Field>
            <Field label={t('rrBaselineSpike')} hint={t('rrUnitHint')}>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  className={inputCls}
                  value={form.personal.rr_baseline_days}
                  onChange={(e) => updatePersonal('rr_baseline_days', Number(e.target.value))}
                />
                <input
                  type="number"
                  step="0.1"
                  className={inputCls}
                  value={form.personal.rr_spike_threshold}
                  onChange={(e) => updatePersonal('rr_spike_threshold', Number(e.target.value))}
                />
              </div>
            </Field>
            <Field label={t('wristBaselineSpike')} hint={t('wristUnitHint')}>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  className={inputCls}
                  value={form.personal.wrist_temp_baseline_days}
                  onChange={(e) =>
                    updatePersonal('wrist_temp_baseline_days', Number(e.target.value))
                  }
                />
                <input
                  type="number"
                  step="0.05"
                  className={inputCls}
                  value={form.personal.wrist_temp_spike_threshold}
                  onChange={(e) =>
                    updatePersonal('wrist_temp_spike_threshold', Number(e.target.value))
                  }
                />
              </div>
            </Field>
          </div>
        </section>

        {/* ACWR & Banister Training Load */}
        <section className="space-y-3.5 rounded-2xl border border-zinc-800/90 bg-surface-card p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
            {t('secLoad')}
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('acuteChronicSeed')} hint={t('daysUnit')}>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="number"
                  className={inputCls}
                  value={form.acwr.acute_days}
                  onChange={(e) => updateAcwr('acute_days', Number(e.target.value))}
                />
                <input
                  type="number"
                  className={inputCls}
                  value={form.acwr.chronic_days}
                  onChange={(e) => updateAcwr('chronic_days', Number(e.target.value))}
                />
                <input
                  type="number"
                  className={inputCls}
                  value={form.acwr.seed_days}
                  onChange={(e) => updateAcwr('seed_days', Number(e.target.value))}
                />
              </div>
            </Field>
            <Field label={t('sweetSpotBand')} hint={t('lowHighHint')}>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.05"
                  className={inputCls}
                  value={form.acwr.sweet_spot_low}
                  onChange={(e) => updateAcwr('sweet_spot_low', Number(e.target.value))}
                />
                <input
                  type="number"
                  step="0.05"
                  className={inputCls}
                  value={form.acwr.sweet_spot_high}
                  onChange={(e) => updateAcwr('sweet_spot_high', Number(e.target.value))}
                />
              </div>
            </Field>
            <Field label={t('dangerDetraining')} hint={t('highLowHint')}>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.05"
                  className={inputCls}
                  value={form.acwr.danger_threshold}
                  onChange={(e) => updateAcwr('danger_threshold', Number(e.target.value))}
                />
                <input
                  type="number"
                  step="0.05"
                  className={inputCls}
                  value={form.acwr.detraining_below}
                  onChange={(e) => updateAcwr('detraining_below', Number(e.target.value))}
                />
              </div>
            </Field>
            <Field label={t('targetAcwrRamp')} hint={t('ratioFracHint')}>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.05"
                  className={inputCls}
                  value={form.acwr.target_acwr}
                  onChange={(e) => updateAcwr('target_acwr', Number(e.target.value))}
                />
                <input
                  type="number"
                  step="0.01"
                  className={inputCls}
                  value={form.acwr.max_weekly_increase}
                  onChange={(e) => updateAcwr('max_weekly_increase', Number(e.target.value))}
                />
              </div>
            </Field>
            <Field label={t('maxGapImpute')} hint={t('daysUnit')}>
              <input
                type="number"
                className={inputCls}
                value={form.acwr.max_gap_fill_days}
                onChange={(e) => updateAcwr('max_gap_fill_days', Number(e.target.value))}
              />
            </Field>
          </div>
        </section>

        {/* Readiness Gate & Run-VDOT */}
        <section className="space-y-3.5 rounded-2xl border border-zinc-800/90 bg-surface-card p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
            {t('secGateVdot')}
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('goCautionMin')} hint="%">
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  className={inputCls}
                  value={form.readiness_gate.go_recovery_min}
                  onChange={(e) => updateGate('go_recovery_min', Number(e.target.value))}
                />
                <input
                  type="number"
                  className={inputCls}
                  value={form.readiness_gate.caution_recovery_min}
                  onChange={(e) => updateGate('caution_recovery_min', Number(e.target.value))}
                />
              </div>
            </Field>
            <Field label={t('nogoWindow')} hint={t('nOfMDays')}>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  className={inputCls}
                  value={form.readiness_gate.low_days_nogo}
                  onChange={(e) => updateGate('low_days_nogo', Number(e.target.value))}
                />
                <input
                  type="number"
                  className={inputCls}
                  value={form.readiness_gate.trend_window_days}
                  onChange={(e) => updateGate('trend_window_days', Number(e.target.value))}
                />
              </div>
            </Field>
            <Field label={t('hrv7dCautionZ')}>
              <input
                type="number"
                step="0.1"
                className={inputCls}
                value={form.readiness_gate.hrv_z_caution}
                onChange={(e) => updateGate('hrv_z_caution', Number(e.target.value))}
              />
            </Field>
            <Field label={t('vdotWindowRuns')} hint={t('daysCountHint')}>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  className={inputCls}
                  value={form.run_vdot.window_days}
                  onChange={(e) => updateVdot('window_days', Number(e.target.value))}
                />
                <input
                  type="number"
                  className={inputCls}
                  value={form.run_vdot.min_runs}
                  onChange={(e) => updateVdot('min_runs', Number(e.target.value))}
                />
              </div>
            </Field>
            <Field label={t('vdotDistDur')} hint={`${formatUnit('km', lang)} | ${formatUnit('min', lang)}`}>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="0.5"
                  className={inputCls}
                  value={form.run_vdot.min_distance_km}
                  onChange={(e) => updateVdot('min_distance_km', Number(e.target.value))}
                />
                <input
                  type="number"
                  className={inputCls}
                  value={form.run_vdot.min_duration_min}
                  onChange={(e) => updateVdot('min_duration_min', Number(e.target.value))}
                />
              </div>
            </Field>
            <Field label={t('vdotFallback')}>
              <input
                type="number"
                step="0.01"
                className={inputCls}
                value={form.run_vdot.calibration_factor}
                onChange={(e) => updateVdot('calibration_factor', Number(e.target.value))}
              />
            </Field>
          </div>
        </section>
      </div>

      {/* Workout Intensity Fallbacks */}
      <section className="space-y-3 rounded-2xl border border-zinc-800/90 bg-surface-card p-5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
          {t('secIntensity')}
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Object.entries(form.workout_intensity).map(([k, v]) => (
            <Field key={k} label={k.replace('HKWorkoutActivityType', '')}>
              <input
                type="number"
                step="0.1"
                className={inputCls}
                value={v}
                onChange={(e) =>
                  setForm((prev) =>
                    prev
                      ? {
                          ...prev,
                          workout_intensity: {
                            ...prev.workout_intensity,
                            [k]: Number(e.target.value),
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
  )
}
