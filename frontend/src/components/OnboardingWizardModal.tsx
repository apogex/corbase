import { useEffect, useRef, useState, type DragEvent } from 'react'
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Cloud,
  Dumbbell,
  ExternalLink,
  FolderOpen,
  HardDrive,
  LineChart,
  Moon,
  ShieldCheck,
  UploadCloud,
} from 'lucide-react'
import brandIcon from '../assets/brand-icon.png'
import { api, type AthleteConfig, type StorageStatusResponse } from '../api/client'
import { useI18n } from '../i18n/context'
import type { Lang } from '../i18n/translations'
import { useUnits } from '../units/context'
import {
  sanitizeIntInput,
  tanakaMaxHr,
} from '../utils/athleteValidation'
import { formatDurationHM, formatUnit } from '../utils/format'
import {
  fitWizardHeight,
  isTauri,
  openExternalUrl,
  selectDirectory,
  setWindowMode,
  subscribeFileDrop,
} from '../utils/platform'
import {
  evaluateMarathonGoalCelebration,
  type MarathonCelebrationKind,
} from '../utils/marathonCelebration'
import {
  PROFILE_PRESET_IDS,
  buildDefaultOverviewDashboard,
  buildPresetDashboards,
  type ProfilePresetId,
} from '../utils/summaryLayout'
import {
  createEmptyRaceGoalDraft,
  raceGoalConfigToDraft,
  raceGoalDraftToConfig,
  validateRaceGoalDraft,
  type RaceGoalDraft,
} from '../utils/raceGoal'
import type { TranslationKey } from '../i18n/translations'
import { RaceGoalEditor } from './RaceGoalEditor'
import { Button, FormField, Modal, NumericStepper, SegmentedControl, Select } from './ui'

interface OnboardingWizardModalProps {
  open: boolean
  onClose: () => void
  onCompleted: () => void
  standalone?: boolean
  windowReady?: boolean
  onCelebrateMarathonGoal?: (kind: MarathonCelebrationKind) => void
}

type StorageChoice = 'local' | 'sync_root' | 'custom_root'

export function OnboardingWizardModal({
  open,
  onClose,
  onCompleted,
  standalone = false,
  windowReady = true,
  onCelebrateMarathonGoal,
}: OnboardingWizardModalProps) {
  const { lang, setLang, setGender: setAppGender, t } = useI18n()
  const { units, unitsPersisted, setPreset } = useUnits()
  const [unitPresetChoice, setUnitPresetChoice] = useState<'metric' | 'imperial'>(() =>
    unitsPersisted && units.preset === 'imperial' ? 'imperial' : 'metric',
  )
  const [step, setStep] = useState(0)
  const [baseConfig, setBaseConfig] = useState<AthleteConfig | null>(null)
  const [storageStatus, setStorageStatus] = useState<StorageStatusResponse | null>(null)

  // Step 1 fields (Profile)
  const [ageStr, setAgeStr] = useState('35')
  const [gender, setGender] = useState<'male' | 'female'>('male')
  const [maxHrManual, setMaxHrManual] = useState(false)
  const [maxHrStr, setMaxHrStr] = useState('184')
  const [sleepGoalMin, setSleepGoalMin] = useState(480)
  // Step 2 fields (Dashboard preset)
  const [wizardPreset, setWizardPreset] = useState<ProfilePresetId>('wellness')
  // Step 3 fields (Race Goal)
  const [raceGoalDraft, setRaceGoalDraft] = useState<RaceGoalDraft>(() =>
    createEmptyRaceGoalDraft('run_marathon'),
  )

  // Step 4 fields (Storage)
  const [storageChoice, setStorageChoice] = useState<StorageChoice>('local')
  const [customPath, setCustomPath] = useState<string>('')

  // Step 5 upload state (Import)
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadMsg, setUploadMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  // Step 6 downloads watcher toggle (Sync)
  const [watchDownloads, setWatchDownloads] = useState(true)

const WIZARD_FIXED_HEIGHT = 760

  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const bodyScrollRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    setStep(0)
    setErrorMsg(null)
    setUploadMsg(null)
    setUnitPresetChoice(unitsPersisted && units.preset === 'imperial' ? 'imperial' : 'metric')
    let active = true

    void Promise.all([
      api.getAthleteConfig().catch(() => null),
      api.getStorageConfig().catch(() => null),
      api.getIngestStatus().catch(() => null),
    ]).then(([cfgRes, stRes, ingRes]) => {
      if (!active) return
      if (cfgRes?.config) {
        setBaseConfig(cfgRes.config)
        setAgeStr(String(cfgRes.config.personal.age))
        setGender(cfgRes.config.personal.gender)
        setAppGender(cfgRes.config.personal.gender)
        const autoHr = tanakaMaxHr(cfgRes.config.personal.age)
        const isFactoryDefaultMismatch =
          cfgRes.config.personal.age === 35 && cfgRes.config.personal.max_hr === 185
        if (standalone || isFactoryDefaultMismatch) {
          setMaxHrStr(String(autoHr))
          setMaxHrManual(false)
        } else {
          setMaxHrStr(String(cfgRes.config.personal.max_hr))
          setMaxHrManual(cfgRes.config.personal.max_hr !== autoHr)
        }
        setSleepGoalMin(cfgRes.config.personal.total_sleep_goal_min || 480)
        const initialGoalDraft = raceGoalConfigToDraft(
          cfgRes.config.race_goal,
          cfgRes.config.personal.marathon_goal,
        )
        setRaceGoalDraft(initialGoalDraft)
        const initialPreset: ProfilePresetId = initialGoalDraft.enabled ? 'endurance' : 'wellness'
        setWizardPreset(initialPreset)
      }
      if (stRes) {
        setStorageStatus(stRes)
        setStorageChoice(stRes.mode)
        if (stRes.custom_path) setCustomPath(stRes.custom_path)
      }
      if (ingRes) {
        setWatchDownloads(Boolean(ingRes.watch_downloads))
      }
    })

    return () => {
      active = false
    }
  }, [open, standalone])

  const ageNum = Number(ageStr)
  const validAge = Number.isInteger(ageNum) && ageNum >= 10 && ageNum <= 110
  const autoMaxHr = tanakaMaxHr(validAge ? ageNum : 35)
  const effectiveMaxHr = maxHrManual ? Number(maxHrStr) : autoMaxHr
  const maxHrValid =
    Number.isInteger(effectiveMaxHr) && effectiveMaxHr >= 120 && effectiveMaxHr <= 230
  const raceGoalErrors = validateRaceGoalDraft(raceGoalDraft, lang)
  const step0HasError = !validAge || !maxHrValid
  const step2HasError = Object.keys(raceGoalErrors).length > 0

  const handleUploadFile = async (file: File) => {
    setUploading(true)
    setUploadMsg(null)
    try {
      const res = await api.uploadExport(file)
      const st = String(res.ingest?.status ?? 'success')
      const ins = Number(res.ingest?.rows_inserted ?? 0)
      setUploadMsg({
        kind: 'ok',
        text:
          st === 'started'
            ? `"${file.name}" - ${t('xmlUploadStarted')}`
            : st === 'skipped'
              ? `"${file.name}" - skipped duplicate`
              : `"${file.name}" (+${ins.toLocaleString()} ${t('rowsSuffix')})`,
      })
    } catch (err) {
      setUploadMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Upload failed',
      })
    } finally {
      setUploading(false)
    }
  }

  const handleUploadPath = async (paths: string[]) => {
    const first = paths.find((p) => /\.(csv|zip|xml)$/i.test(p.trim()))
    if (!first) {
      setUploadMsg({ kind: 'err', text: t('unsupportedDropFormat') })
      return
    }
    const fname = first.split(/[\\/]/).pop() || first
    setUploading(true)
    setUploadMsg(null)
    try {
      const res = await api.uploadExportPath(first)
      const st = String(res.ingest?.status ?? 'success')
      const ins = Number(res.ingest?.rows_inserted ?? 0)
      setUploadMsg({
        kind: 'ok',
        text:
          st === 'started'
            ? `"${fname}" - ${t('xmlUploadStarted')}`
            : st === 'skipped'
              ? `"${fname}" - skipped duplicate`
              : `"${fname}" (+${ins.toLocaleString()} ${t('rowsSuffix')})`,
      })
    } catch (err) {
      setUploadMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Upload failed',
      })
    } finally {
      setUploading(false)
    }
  }

  const handleUploadPathRef = useRef(handleUploadPath)
  handleUploadPathRef.current = handleUploadPath

  useEffect(() => {
    if (!open || step !== 4 || !isTauri()) return
    let active = true
    let unlisten: (() => void) | null = null
    void subscribeFileDrop((ev) => {
      if (!active) return
      if (ev.type === 'enter' || ev.type === 'over') {
        setDragging(true)
      } else if (ev.type === 'leave') {
        setDragging(false)
      } else if (ev.type === 'drop') {
        setDragging(false)
        void handleUploadPathRef.current(ev.paths)
      }
    }).then((fn) => {
      if (active) unlisten = fn
      else fn()
    })
    return () => {
      active = false
      unlisten?.()
    }
  }, [open, step])

  const handlePickCustomFolder = async () => {
    try {
      const picked = await selectDirectory({
        title: t('onbStorageCustom'),
        fallbackPicker: () => {},
      })
      if (picked) {
        setCustomPath(picked)
        setStorageChoice('custom_root')
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to pick folder')
    }
  }

  const handleSkip = async () => {
    setSaving(true)
    try {
      const overviewTab = buildDefaultOverviewDashboard(false)
      await api.updateDashboardConfig({
        profile_preset: null,
        dashboards: [overviewTab],
        active_dashboard_id: overviewTab.id,
        onboarding_completed: true,
      })
    } catch {
      // close anyway so user is never trapped
    } finally {
      setSaving(false)
      onClose()
    }
  }

  const handleFinish = async () => {
    setErrorMsg(null)
    if (!validAge) {
      setStep(0)
      setErrorMsg(lang === 'ru' ? 'Укажите возраст от 10 до 110.' : 'Enter age between 10 and 110.')
      return
    }
    if (!Number.isInteger(effectiveMaxHr) || effectiveMaxHr < 120 || effectiveMaxHr > 230) {
      setStep(0)
      setErrorMsg(
        lang === 'ru'
          ? 'Максимальный пульс должен быть от 120 до 230.'
          : 'Maximum heart rate must be between 120 and 230.',
      )
      return
    }
    if (step2HasError) {
      setStep(2)
      setErrorMsg(Object.values(raceGoalErrors)[0] || (lang === 'ru' ? 'Проверьте поля цели старта.' : 'Check race goal fields.'))
      return
    }

    setSaving(true)
    try {
      let celebrationKind: MarathonCelebrationKind | null = null
      const nextRaceGoal = raceGoalDraftToConfig(raceGoalDraft)
      if (baseConfig) {
        const nextMarathonGoal =
          nextRaceGoal?.kind === 'run_marathon' ? (nextRaceGoal.target_time ?? null) : null
        celebrationKind = evaluateMarathonGoalCelebration(null, nextMarathonGoal)
        const nextCfg: AthleteConfig = {
          ...baseConfig,
          personal: {
            ...baseConfig.personal,
            age: ageNum,
            gender,
            max_hr: effectiveMaxHr,
            total_sleep_goal_min: sleepGoalMin,
            marathon_goal: nextMarathonGoal,
          },
          race_goal: nextRaceGoal,
        }
        await api.updateAthleteConfig(nextCfg, false)
        setAppGender(gender)
      }

      await api.updateSyncSettings({ watch_downloads: watchDownloads }).catch(() => {})
      setPreset(unitPresetChoice)

      if (storageStatus && storageChoice !== storageStatus.mode) {
        if (storageChoice === 'local') {
          await api.updateStorageConfig({ mode: 'local', strategy: 'auto' }).catch(() => {})
        } else if (storageChoice === 'sync_root' && storageStatus.sync_root_mounted) {
          await api
            .updateStorageConfig({
              mode: 'sync_root',
              configs_subfolder: storageStatus.default_configs_subfolder,
              set_sync_data_subfolder: storageStatus.default_sync_data_subfolder,
              strategy: 'auto',
            })
            .catch(() => {})
        } else if (storageChoice === 'custom_root' && customPath.trim()) {
          await api
            .updateStorageConfig({
              mode: 'custom_root',
              custom_path: customPath.trim(),
              strategy: 'auto',
            })
            .catch(() => {})
        }
      }

      const generatedDashboards = buildPresetDashboards(wizardPreset, {
        hasGoal: Boolean(nextRaceGoal),
        includeGoalHero: Boolean(nextRaceGoal),
      })
      await api.updateDashboardConfig({
        profile_preset: wizardPreset,
        dashboards: generatedDashboards,
        active_dashboard_id: generatedDashboards[0].id,
        onboarding_completed: true,
      })
      if (celebrationKind) {
        onCelebrateMarathonGoal?.(celebrationKind)
      }
      onCompleted()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save setup')
    } finally {
      setSaving(false)
    }
  }

  const steps = [
    t('onbStep1'),
    t('onbStepDashboard'),
    t('onbStepGoal'),
    t('onbStep2'),
    t('onbStep3'),
    t('onbStep4'),
  ]
  const syncMounted = Boolean(storageStatus?.sync_root_mounted)

  const cardCls = (active: boolean) =>
    `flex flex-col gap-1 rounded-panel border p-2.5 text-left transition ${
      active
        ? 'border-orange-500/75 bg-surface-elevated text-zinc-100 shadow-sm'
        : 'border-zinc-800 bg-surface-canvas text-zinc-300 hover:border-zinc-700'
    }`

  const inTauri = isTauri()
  const isFullBleed = standalone && inTauri

  useEffect(() => {
    if (!open || !isFullBleed || !windowReady) return
    void fitWizardHeight(WIZARD_FIXED_HEIGHT, true, true).catch(() => {
      void setWindowMode('wizard')
    })
  }, [open, isFullBleed, windowReady])

  useEffect(() => {
    bodyScrollRef.current?.scrollTo({ top: 0 })
  }, [step])

  const wizardContent = (
    <>
      {/* Header */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 px-5 py-3"
      >
        <div className="flex min-w-0 items-center gap-3">
          <img
            src={brandIcon}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="h-9 w-9 shrink-0 select-none corbase-brand-glow"
          />
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-white">{t('onbTitle')}</h2>
            <p className="mt-0.5 text-xs text-zinc-400">{t('onbSubtitle')}</p>
          </div>
        </div>
        <Button
          variant="ghost"
          size="sm"
          disabled={saving}
          onClick={() => void handleSkip()}
        >
          {t('onbSkip')}
        </Button>
      </div>

      {/* Stepper */}
      <div
        className="grid shrink-0 grid-cols-6 gap-1.5 border-b border-zinc-800/80 bg-surface-rail px-4 py-2.5"
      >
        {steps.map((label, idx) => {
          const active = idx === step
          const done = idx < step
          return (
            <button
              key={label}
              type="button"
              onClick={() => setStep(idx)}
              className={`flex min-w-0 items-center gap-2 text-left text-xs transition ${
                active ? 'font-semibold text-white' : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold ${
                  active
                    ? 'border-orange-500 bg-orange-500/15 text-orange-300'
                    : done
                      ? 'border-emerald-500/70 bg-emerald-500/15 text-emerald-300'
                      : 'border-zinc-700 text-zinc-500'
                }`}
              >
                {done ? <Check className="h-3.5 w-3.5" /> : idx + 1}
              </span>
              <span className="hidden truncate sm:inline">{label}</span>
            </button>
          )
        })}
      </div>

      {/* Body */}
      <div
        ref={bodyScrollRef}
        className="min-h-0 flex-1 overflow-y-auto px-5 py-3.5"
      >
        <div className="space-y-3">
        {errorMsg && (
          <div className="flex items-start gap-2 rounded-panel border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {step === 0 && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <FormField label={t('interfaceLanguage')}>
                <Select
                  aria-label={t('interfaceLanguage')}
                  value={lang}
                  onChange={(e) => setLang(e.target.value as Lang)}
                >
                  <option value="ru">Русский</option>
                  <option value="en">English</option>
                </Select>
              </FormField>
              <FormField label={t('age')}>
                <NumericStepper
                  ariaLabel={t('age')}
                  value={ageStr}
                  min={10}
                  max={110}
                  fallback={35}
                  hasError={!validAge}
                  onChange={(nextAge) => {
                    setAgeStr(nextAge)
                    const n = Number(nextAge)
                    if (!maxHrManual && Number.isInteger(n) && n >= 10 && n <= 110) {
                      setMaxHrStr(String(tanakaMaxHr(n)))
                    }
                  }}
                />
              </FormField>
              <FormField label={t('sex')}>
                <Select
                  aria-label={t('sex')}
                  value={gender}
                  onChange={(e) => setGender(e.target.value as 'male' | 'female')}
                >
                  <option value="male">{t('male')}</option>
                  <option value="female">{t('female')}</option>
                </Select>
              </FormField>
            </div>

            {/* Display Units preset (metric by default) */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-panel border border-zinc-800 bg-surface-canvas px-3.5 py-2.5">
              <div className="min-w-0 text-xs font-medium text-zinc-200">{t('unitsTitle')}</div>
              <SegmentedControl<'metric' | 'imperial'>
                ariaLabel={t('unitsTitle')}
                size="md"
                className="shrink-0"
                value={unitPresetChoice}
                onChange={(presetOpt) => {
                  setUnitPresetChoice(presetOpt)
                  setPreset(presetOpt)
                }}
                options={[
                  { value: 'metric', label: t('unitsPresetMetric') },
                  { value: 'imperial', label: t('unitsPresetImperial') },
                ]}
              />
            </div>

            {/* Auto Max HR (Tanaka) - unified editable field with bpm unit inside */}
            <div className="rounded-panel border border-zinc-800 bg-surface-canvas p-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-zinc-200">{t('onbMaxHrAutoLabel')}</div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                    {t('onbMaxHrFormulaHint')}
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                    {t('onbMaxHrFormulaHint2')}
                  </p>
                </div>
                <div className="flex w-44 shrink-0 flex-col gap-1.5">
                  <div
                    className={`flex h-9 w-full items-center justify-between gap-1.5 rounded-control border bg-surface-card px-3 transition focus-within:outline-none ${
                      maxHrValid
                        ? 'border-zinc-800 focus-within:border-zinc-500'
                        : 'border-rose-500/70 focus-within:border-rose-400'
                    }`}
                  >
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={3}
                      aria-label={t('onbMaxHrAutoLabel')}
                      value={maxHrManual ? maxHrStr : String(autoMaxHr)}
                      onChange={(e) => {
                        const clean = sanitizeIntInput(e.target.value).slice(0, 3)
                        setMaxHrManual(true)
                        setMaxHrStr(clean)
                      }}
                      className="min-w-0 flex-1 bg-transparent text-right text-xs font-bold tabular-nums text-white focus:outline-none"
                    />
                    <span className="shrink-0 select-none text-[11px] text-zinc-400">
                      {formatUnit('bpm', lang)}
                    </span>
                  </div>
                  {maxHrManual && Number(maxHrStr) !== autoMaxHr && (
                    <Button
                      variant="secondary"
                      size="sm"
                      className="w-full"
                      onClick={() => {
                        setMaxHrManual(false)
                        setMaxHrStr(String(autoMaxHr))
                      }}
                    >
                      {t('onbMaxHrResetAuto')} ({autoMaxHr})
                    </Button>
                  )}
                </div>
              </div>
              {!maxHrValid && (
                <p className="mt-1.5 text-left text-[11px] text-rose-400">
                  {lang === 'ru' ? 'Введите число от 120 до 230.' : 'Enter a value from 120 to 230.'}
                </p>
              )}
            </div>

            {/* Sleep Goal Slider */}
            <div className="rounded-panel border border-zinc-800 bg-surface-canvas p-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-zinc-200">{t('onbSleepGoalLabel')}</span>
                <span className="font-bold tabular-nums text-orange-300">
                  {formatDurationHM(sleepGoalMin, lang)}
                </span>
              </div>
              <input
                type="range"
                min={360}
                max={600}
                step={15}
                value={sleepGoalMin}
                onChange={(e) => setSleepGoalMin(Number(e.target.value))}
                className="mt-2 w-full accent-orange-500"
              />
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            <div>
              <div className="text-base font-semibold text-white">{t('onbPresetHeading')}</div>
              <p className="mt-1 text-[13px] text-zinc-400">{t('onbPresetSub')}</p>
            </div>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              {PROFILE_PRESET_IDS.map((key) => {
                const active = wizardPreset === key
                const titleKey: TranslationKey =
                  key === 'wellness'
                    ? 'presetWellnessTitle'
                    : key === 'fitness'
                      ? 'presetFitnessTitle'
                      : key === 'endurance'
                        ? 'presetEnduranceTitle'
                        : 'presetProLabTitle'
                const descKey: TranslationKey =
                  key === 'wellness'
                    ? 'presetWellnessDesc'
                    : key === 'fitness'
                      ? 'presetFitnessDesc'
                      : key === 'endurance'
                        ? 'presetEnduranceDesc'
                        : 'presetProLabDesc'
                const chipsKey: TranslationKey =
                  key === 'wellness'
                    ? 'presetWellnessChips'
                    : key === 'fitness'
                      ? 'presetFitnessChips'
                      : key === 'endurance'
                        ? 'presetEnduranceChips'
                        : 'presetProLabChips'
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setWizardPreset(key)}
                    className={`flex flex-col justify-start gap-2 rounded-panel border p-4 text-left transition ${
                      active
                        ? 'border-orange-500/75 bg-surface-elevated text-zinc-100 shadow-sm'
                        : 'border-zinc-800 bg-surface-canvas text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    <span className="flex w-full items-center justify-between gap-2 text-[15px] font-semibold text-white">
                      <span className="inline-flex items-center gap-2.5">
                        {key === 'wellness' ? (
                          <Moon className="h-5 w-5 text-emerald-400" />
                        ) : key === 'fitness' ? (
                          <Dumbbell className="h-5 w-5 text-sky-400" />
                        ) : key === 'endurance' ? (
                          <Activity className="h-5 w-5 text-orange-400" />
                        ) : (
                          <LineChart className="h-5 w-5 text-amber-400" />
                        )}
                        <span>{t(titleKey)}</span>
                      </span>
                      {active && <Check className="h-4 w-4 shrink-0 text-orange-400" />}
                    </span>
                    <span className="text-[13px] leading-relaxed text-zinc-300">{t(descKey)}</span>
                    <span className="mt-auto flex flex-wrap gap-1 pt-1">
                      {t(chipsKey)
                        .split(' · ')
                        .map((chip) => (
                          <span
                            key={chip}
                            className="rounded-md border border-zinc-800 bg-surface-canvas px-1.5 py-0.5 text-[11px] text-zinc-400"
                          >
                            {chip}
                          </span>
                        ))}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {step === 2 && (
          <RaceGoalEditor
            value={raceGoalDraft}
            onChange={setRaceGoalDraft}
            errors={raceGoalErrors}
            showPreview
            headerTitle={t('goalHeading')}
            preset={wizardPreset}
            distanceUnitOverride={unitPresetChoice === 'imperial' ? 'mi' : 'km'}
          />
        )}

        {step === 3 && (
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              {t('onbStorageTitle')}
            </h3>

            <button
              type="button"
              onClick={() => setStorageChoice('local')}
              className={`w-full ${cardCls(storageChoice === 'local')}`}
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
                  <HardDrive className="h-4 w-4 text-orange-400" />
                  <span>{t('onbStorageLocal')}</span>
                </span>
                {storageChoice === 'local' && <Check className="h-4 w-4 shrink-0 text-orange-400" />}
              </div>
              <span className="text-[11px] text-zinc-400">{t('onbStorageLocalDesc')}</span>
            </button>

            <button
              type="button"
              disabled={!syncMounted}
              onClick={() => setStorageChoice('sync_root')}
              className={`w-full disabled:opacity-50 ${cardCls(storageChoice === 'sync_root')}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
                  <Cloud className="h-4 w-4 text-sky-400" />
                  <span>{t('onbStorageSync')}</span>
                </span>
                <span className="inline-flex items-center gap-2">
                  {!syncMounted && (
                    <span className="rounded-pill border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-400">
                      {t('onbStorageSyncUnavailable')}
                    </span>
                  )}
                  {storageChoice === 'sync_root' && <Check className="h-4 w-4 shrink-0 text-orange-400" />}
                </span>
              </div>
              <span className="text-[11px] text-zinc-400">{t('onbStorageSyncDesc')}</span>
            </button>

            <div className={`w-full ${cardCls(storageChoice === 'custom_root')}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setStorageChoice('custom_root')}
                  className="inline-flex items-center gap-2 text-xs font-semibold text-white"
                >
                  <FolderOpen className="h-4 w-4 text-zinc-300" />
                  <span>{t('onbStorageCustom')}</span>
                </button>
                <div className="inline-flex items-center gap-2">
                  {isTauri() && (
                    <Button variant="secondary" size="sm" onClick={() => void handlePickCustomFolder()}>
                      {t('onbStorageChooseBtn')}
                    </Button>
                  )}
                  {storageChoice === 'custom_root' && <Check className="h-4 w-4 shrink-0 text-orange-400" />}
                </div>
              </div>
              <span className="text-[11px] text-zinc-400">
                {customPath || t('onbStorageCustomDesc')}
              </span>
            </div>

            {/* Highlighted local DB privacy callout */}
            <div className="flex items-start gap-2.5 rounded-panel border border-teal-500/45 bg-teal-500/10 p-3.5 text-xs">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-400" />
              <div>
                <div className="font-semibold text-teal-200">{t('onbStoragePrivacyTitle')}</div>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-zinc-200">
                  {t('onbStoragePrivacyBody')}
                </p>
              </div>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-3.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              {t('onbExTitle')}
            </h3>
            <ol className="space-y-2 text-xs text-zinc-300">
              {[t('onbEx1'), t('onbEx2'), t('onbEx3')].map((txt, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-2.5 rounded-panel border border-zinc-800 bg-surface-canvas px-3 py-2.5"
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-control-sm bg-orange-500/20 text-[11px] font-bold text-orange-300">
                    {idx + 1}
                  </span>
                  <span className="leading-relaxed">{txt}</span>
                </li>
              ))}
            </ol>

            <div
              onDragOver={(e: DragEvent<HTMLDivElement>) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e: DragEvent<HTMLDivElement>) => {
                e.preventDefault()
                setDragging(false)
                const f = e.dataTransfer.files?.[0]
                if (f) void handleUploadFile(f)
              }}
              className={`flex flex-col items-center gap-2 rounded-panel border-2 border-dashed px-4 py-6 text-center transition ${
                dragging
                  ? 'border-orange-500 bg-orange-500/10'
                  : 'border-zinc-700 bg-surface-canvas hover:border-zinc-600'
              }`}
            >
              <UploadCloud className="h-7 w-7 text-orange-400" />
              <strong className="text-xs text-zinc-100">{t('onbDropTitle')}</strong>
              <span className="text-[11px] text-zinc-400">{t('onbDropSub')}</span>
              <label className="mt-1 cursor-pointer rounded-control border border-zinc-700 bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-800">
                {uploading ? '...' : t('onbChooseFile')}
                <input
                  type="file"
                  accept=".csv,.zip,.xml,text/csv,application/zip,text/xml,application/xml"
                  className="hidden"
                  disabled={uploading}
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void handleUploadFile(f)
                    e.target.value = ''
                  }}
                />
              </label>
            </div>

            {uploadMsg && (
              <div
                className={`flex items-start gap-2 rounded-panel border px-3 py-2 text-xs ${
                  uploadMsg.kind === 'ok'
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                    : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                }`}
              >
                {uploadMsg.kind === 'ok' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                )}
                <span>{uploadMsg.text}</span>
              </div>
            )}
          </div>
        )}

        {step === 5 && (
          <div className="space-y-3.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              {t('onbHsTitle')}
            </h3>
            <p className="text-xs leading-relaxed text-zinc-400">{t('onbHsDesc')}</p>

            <ol className="space-y-2 text-xs text-zinc-300">
              <li className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-zinc-800 bg-surface-canvas px-3 py-2.5">
                <div className="flex items-start gap-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-control-sm bg-orange-500/20 text-[11px] font-bold text-orange-300">
                    1
                  </span>
                  <span className="leading-relaxed">{t('onbHs1')}</span>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void openExternalUrl('https://healthsave.app')}
                >
                  <ExternalLink className="h-3 w-3 text-zinc-400" />
                  <span>{t('onbHsDownloadBtn')}</span>
                </Button>
              </li>
              {[t('onbHs2'), t('onbHs3'), t('onbHs4')].map((txt, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-2.5 rounded-panel border border-zinc-800 bg-surface-canvas px-3 py-2.5"
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-control-sm bg-orange-500/20 text-[11px] font-bold text-orange-300">
                    {idx + 2}
                  </span>
                  <span className="leading-relaxed">{txt}</span>
                </li>
              ))}
            </ol>

            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-panel border border-zinc-800 bg-surface-canvas px-3.5 py-2.5 text-xs">
              <div>
                <div className="font-semibold text-zinc-200">{t('onbWatchDlTitle')}</div>
                <div className="mt-0.5 text-[11px] text-zinc-400">{t('onbWatchDlDesc')}</div>
              </div>
              <input
                type="checkbox"
                checked={watchDownloads}
                onChange={(e) => setWatchDownloads(e.target.checked)}
                className="h-4 w-4 shrink-0 accent-orange-500"
              />
            </label>

            {/* Highlighted reopen guide callout */}
            <div className="flex items-start gap-2.5 rounded-panel border border-teal-500/45 bg-teal-500/10 p-3.5 text-xs">
              <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-teal-400" />
              <div>
                <div className="font-semibold text-teal-200">{t('onbReopenTitle')}</div>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-zinc-200">
                  {t('onbReopenBody')}
                </p>
              </div>
            </div>
          </div>
        )}
        </div>
      </div>

      {/* Medical Disclaimer */}
      <div className="shrink-0 border-t border-zinc-800/60 bg-surface-canvas/50 px-5 py-1.5 text-[11px] leading-snug text-zinc-500">
        {t('medicalDisclaimerCompact')}
      </div>

      {/* Footer */}
      <div
        className="flex shrink-0 items-center justify-between gap-3 border-t border-zinc-800/80 bg-surface-rail px-5 py-3"
      >
        <Button
          variant="secondary"
          size="md"
          onClick={() => setStep((s) => Math.max(0, s - 1))}
          disabled={step === 0 || saving}
          className="disabled:invisible"
        >
          {t('onbBack')}
        </Button>
        <span className="text-xs tabular-nums text-zinc-500">{step + 1} / 6</span>
        {step < 5 ? (
          <Button
            variant="primary"
            size="md"
            disabled={saving || (step === 0 && step0HasError) || (step === 2 && step2HasError)}
            onClick={() => setStep((s) => Math.min(5, s + 1))}
          >
            {t('onbNext')}
          </Button>
        ) : (
          <Button
            variant="primary"
            size="md"
            disabled={saving}
            onClick={() => void handleFinish()}
          >
            {saving ? t('onbSaving') : t('onbFinish')}
          </Button>
        )}
      </div>
    </>
  )

  if (standalone) {
    if (!open) return null
    if (isFullBleed) {
      return (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('onbTitle')}
          className="flex h-screen w-screen flex-col overflow-hidden bg-surface-card text-zinc-100"
        >
          {wizardContent}
        </div>
      )
    }
    return (
      <div className="flex min-h-screen w-screen items-center justify-center bg-surface-canvas p-4 text-zinc-100">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('onbTitle')}
          className="flex h-[760px] max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-modal border border-zinc-800 bg-surface-card shadow-2xl"
        >
          {wizardContent}
        </div>
      </div>
    )
  }

  return (
    <Modal
      open={open}
      onClose={() => void handleSkip()}
      maxWidthClass="max-w-2xl"
      ariaLabel={t('onbTitle')}
      closeOnBackdrop={false}
      closeOnEscape={false}
      className="flex h-[760px] max-h-[90vh] flex-col overflow-hidden p-0"
    >
      {wizardContent}
    </Modal>
  )
}
