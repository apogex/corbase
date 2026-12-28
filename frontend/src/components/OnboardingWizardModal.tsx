import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Activity,
  AlertTriangle,
  Dumbbell,
  ExternalLink,
  LineChart,
  Monitor,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
} from 'lucide-react'
import { api, type AthleteConfig, type StorageStatusResponse, type ThemePreference } from '../api/client'
import { useI18n } from '../i18n/context'
import type { Lang, TranslationKey } from '../i18n/translations'
import { useTheme } from '../theme/context'
import { useUnits } from '../units/context'
import { sanitizeDecimalInput, sanitizeIntInput, tanakaMaxHr } from '../utils/athleteValidation'
import { formatUnit } from '../utils/format'
import { KM_TO_MI, MI_TO_KM } from '../utils/units'
import {
  CORBASE_SYNC_APP_STORE_URL,
  fitWizardHeight,
  isTauri,
  openExternalUrl,
  selectDirectory,
  setWindowMode,
} from '../utils/platform'
import {
  evaluateMarathonGoalCelebration,
  type MarathonCelebrationKind,
} from '../utils/marathonCelebration'
import {
  PROFILE_PRESET_IDS,
  buildOnboardingSkipPayload,
  buildPresetDashboards,
  type ProfilePresetId,
} from '../utils/summaryLayout'
import {
  DEFAULT_TARGET_TIME,
  createEmptyRaceGoalDraft,
  raceGoalConfigToDraft,
  raceGoalDraftToConfig,
  validateRaceGoalDraft,
  type RaceGoalDraft,
  type RaceGoalKind,
} from '../utils/raceGoal'
import { CorbaseSyncQrImage } from './CorbaseSyncQr'
import {
  Alert,
  Button,
  DateInput,
  FormField,
  Modal,
  NumericStepper,
  SegmentedControl,
  TimeHMSInput,
} from './ui'

interface OnboardingWizardModalProps {
  open: boolean
  onClose: () => void
  onCompleted: () => void
  standalone?: boolean
  windowReady?: boolean
  showMacTitlebar?: boolean
  preserveExistingDashboards?: boolean
  onCelebrateMarathonGoal?: (kind: MarathonCelebrationKind) => void
}

type StorageChoice = 'local' | 'sync_root' | 'custom_root'
type WizardRaceChoice = 'none' | 'run_5k' | 'run_10k' | 'run_half' | 'run_marathon' | 'custom_event'

const TOTAL_STEPS = 5
const WIZARD_FIXED_HEIGHT = 660

export function OnboardingWizardModal({
  open,
  onClose,
  onCompleted,
  standalone = false,
  windowReady = true,
  showMacTitlebar = false,
  preserveExistingDashboards = false,
  onCelebrateMarathonGoal,
}: OnboardingWizardModalProps) {
  const { lang, setLang, setGender: setAppGender, t } = useI18n()
  const { themePreference, setThemePreference } = useTheme()
  const { units, unitsPersisted, setPreset } = useUnits()
  const [unitPresetChoice, setUnitPresetChoice] = useState<'metric' | 'imperial'>(() =>
    unitsPersisted && units.preset === 'imperial' ? 'imperial' : 'metric',
  )
  const [step, setStep] = useState(0)
  const [baseConfig, setBaseConfig] = useState<AthleteConfig | null>(null)
  const [storageStatus, setStorageStatus] = useState<StorageStatusResponse | null>(null)

  // Step 0: Profile
  const [ageStr, setAgeStr] = useState('35')
  const [gender, setGender] = useState<'male' | 'female'>('male')
  const [maxHrManual, setMaxHrManual] = useState(false)
  const [maxHrStr, setMaxHrStr] = useState('184')
  const [sleepGoalMin, setSleepGoalMin] = useState(480)

  // Step 1: Dashboard preset
  const [wizardPreset, setWizardPreset] = useState<ProfilePresetId>('wellness')

  // Step 2: Optional race goal
  const [raceGoalDraft, setRaceGoalDraft] = useState<RaceGoalDraft>(() =>
    createEmptyRaceGoalDraft('run_marathon'),
  )

  // Step 3: Storage
  const [storageChoice, setStorageChoice] = useState<StorageChoice>('local')
  const [customPath, setCustomPath] = useState<string>('')

  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setStep(0)
    setErrorMsg(null)
    setUnitPresetChoice(unitsPersisted && units.preset === 'imperial' ? 'imperial' : 'metric')
    let active = true

    void Promise.all([
      api.getAthleteConfig().catch(() => null),
      api.getStorageConfig().catch(() => null),
    ]).then(([cfgRes, stRes]) => {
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
        setWizardPreset(initialGoalDraft.enabled ? 'endurance' : 'wellness')
      }
      if (stRes) {
        setStorageStatus(stRes)
        setStorageChoice(stRes.mode)
        if (stRes.custom_path) setCustomPath(stRes.custom_path)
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
  const raceGoalErrors = raceGoalDraft.enabled ? validateRaceGoalDraft(raceGoalDraft, lang) : {}
  const step0HasError = !validAge || !maxHrValid
  const step2HasError = Object.keys(raceGoalErrors).length > 0

  const handleRaceChoiceChange = (choice: WizardRaceChoice) => {
    if (choice === 'none') {
      setRaceGoalDraft((prev) => ({
        ...prev,
        enabled: false,
        name: '',
        race_date: '',
        target_time: '',
      }))
      return
    }
    const kind = choice as RaceGoalKind
    setRaceGoalDraft((prev) => ({
      ...prev,
      enabled: true,
      kind,
      distance_km:
        kind === 'custom_event'
          ? prev.kind === 'custom_event' && prev.distance_km
            ? prev.distance_km
            : '50'
          : prev.distance_km,
      target_time:
        kind === 'custom_event'
          ? prev.kind === 'custom_event' && prev.target_time
            ? prev.target_time
            : '4:00:00'
          : prev.kind === kind && prev.target_time
            ? prev.target_time
            : DEFAULT_TARGET_TIME[kind] || '3:30:00',
    }))
  }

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
    const payload = buildOnboardingSkipPayload(preserveExistingDashboards)
    if (!payload) {
      onClose()
      return
    }
    setSaving(true)
    try {
      await api.updateDashboardConfig(payload)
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
    if (!maxHrValid) {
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
      setErrorMsg(
        Object.values(raceGoalErrors)[0] ||
          (lang === 'ru' ? 'Проверьте поля цели старта.' : 'Check race goal fields.'),
      )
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

      setPreset(unitPresetChoice)

      if (storageStatus && storageChoice !== storageStatus.mode) {
        if (storageChoice === 'local') {
          await api.updateStorageConfig({ mode: 'local', strategy: 'auto' }).catch(() => {})
        } else if (storageChoice === 'sync_root' && storageStatus.sync_root_mounted) {
          await api
            .updateStorageConfig({
              mode: 'sync_root',
              configs_subfolder: storageStatus.default_configs_subfolder,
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

  const syncMounted = Boolean(storageStatus?.sync_root_mounted)
  const inTauri = isTauri()
  const isFullBleed = standalone && inTauri

  const wizardRevealedRef = useRef(false)

  useEffect(() => {
    if (!open || !isFullBleed || !windowReady) return
    const shouldReveal = !wizardRevealedRef.current
    wizardRevealedRef.current = true
    void fitWizardHeight(
      WIZARD_FIXED_HEIGHT + (showMacTitlebar ? 48 : 0),
      shouldReveal,
      shouldReveal,
    ).catch(() => {
      void setWindowMode('wizard')
    })
  }, [open, isFullBleed, windowReady, showMacTitlebar])

  const stepMeta: Array<{ title: string; lead: ReactNode }> = [
    { title: t('onbTitle'), lead: t('onbV2ProfileLead') },
    { title: t('onbV2DashTitle'), lead: t('onbV2DashLead') },
    { title: t('onbV2GoalTitle'), lead: t('onbV2GoalLead') },
    { title: t('onbV2StorageTitle'), lead: t('onbV2StorageLead') },
    {
      title: t('onbHsTitle'),
      lead: (
        <>
          {t('onbHsDescPrefix')}
          <span className="font-medium text-orange-400">{t('onbHsDescHighlight')}</span>
          {t('onbHsDescSuffix')}
        </>
      ),
    },
  ]
  const currentMeta = stepMeta[step] ?? stepMeta[0]
  const raceChoice: WizardRaceChoice = raceGoalDraft.enabled
    ? (raceGoalDraft.kind as WizardRaceChoice)
    : 'none'
  const step0ControlBoxCls = 'w-[160px] shrink-0'
  const step0UnitsBoxCls = lang === 'en' ? 'w-[160px] shrink-0' : 'min-w-[160px] shrink-0'

  const wizardContent = (
    <>
      {/* Top 3px progress hairline */}
      <div className="h-[3px] shrink-0 bg-surface-subtle/70">
        <div
          className="h-full bg-orange-500 transition-[width] duration-300 ease-out"
          style={{ width: `${((step + 1) / TOTAL_STEPS) * 100}%` }}
        />
      </div>

      {/* Content */}
      <div className="min-h-0 flex-1 overflow-y-auto px-9 pt-6 pb-2">
        <div className="mb-5">
          <div className="flex items-start justify-between gap-4">
            <h1 className="text-[26px] font-bold leading-[1.15] tracking-[-0.025em] text-primary">
              {currentMeta.title}
            </h1>
            <Button
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={() => void handleSkip()}
              className="shrink-0"
            >
              {t('onbSkip')}
            </Button>
          </div>
          <p className="mt-1.5 text-sm text-secondary">{currentMeta.lead}</p>
        </div>

        {errorMsg && (
          <Alert
            tone="danger"
            icon={<AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />}
            className="mb-3.5"
          >
            {errorMsg}
          </Alert>
        )}

        {step === 0 && (
          <div className="space-y-3.5">
            <div className="divide-y divide-subtle/70 overflow-hidden rounded-panel border border-subtle bg-surface-canvas">
              {/* Age */}
              <div className="flex min-h-[54px] items-center justify-between gap-4 px-4 py-2.5">
                <div className="shrink-0">
                  <div className="text-[13px] font-medium text-primary">{t('age')}</div>
                  <div className="text-[11px] text-muted">{t('onbV2AgeHint')}</div>
                </div>
                <div className={step0ControlBoxCls}>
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
                </div>
              </div>

              {/* Sex */}
              <div className="flex min-h-[54px] items-center justify-between gap-4 px-4 py-2.5">
                <div className="text-[13px] font-medium text-primary">{t('sex')}</div>
                <div className={step0ControlBoxCls}>
                  <SegmentedControl<'male' | 'female'>
                    ariaLabel={t('sex')}
                    size="sm"
                    fullWidth
                    value={gender}
                    onChange={(next) => {
                      setGender(next)
                      setAppGender(next)
                    }}
                    options={[
                      { value: 'male', label: t('male') },
                      { value: 'female', label: t('female') },
                    ]}
                  />
                </div>
              </div>

              {/* Max HR */}
              <div className="flex min-h-[58px] items-center justify-between gap-4 px-4 py-2.5">
                <div>
                  <div className="text-[13px] font-medium text-primary">{t('maxHrShort')}</div>
                  {!maxHrManual && (
                    <div className="text-[11px] text-muted">{t('onbV2TanakaHint')}</div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2.5">
                  {maxHrManual ? (
                    <div
                      className={`flex h-8 w-24 items-center gap-1 rounded-control border bg-surface-card px-2.5 transition focus-within:outline-none ${
                        maxHrValid
                          ? 'border-subtle focus-within:border-focus'
                          : 'border-rose-500/70 focus-within:border-rose-400'
                      }`}
                    >
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={3}
                        aria-label={t('maxHrShort')}
                        value={maxHrStr}
                        onChange={(e) => {
                          setMaxHrStr(sanitizeIntInput(e.target.value).slice(0, 3))
                        }}
                        className="min-w-0 flex-1 bg-transparent text-right text-xs font-semibold tabular-nums text-primary focus:outline-none"
                      />
                      <span className="shrink-0 text-[11px] text-secondary">
                        {formatUnit('bpm', lang)}
                      </span>
                    </div>
                  ) : (
                    <span className="text-xs font-semibold tabular-nums text-body">
                      {autoMaxHr} {formatUnit('bpm', lang)}
                    </span>
                  )}
                  <div className={step0ControlBoxCls}>
                    <SegmentedControl<'auto' | 'custom'>
                      ariaLabel={t('maxHrShort')}
                      size="sm"
                      fullWidth
                      value={maxHrManual ? 'custom' : 'auto'}
                      onChange={(mode) => {
                        if (mode === 'auto') {
                          setMaxHrManual(false)
                          setMaxHrStr(String(autoMaxHr))
                        } else {
                          setMaxHrManual(true)
                          setMaxHrStr(String(autoMaxHr))
                        }
                      }}
                      options={[
                        { value: 'auto', label: t('onbV2MaxHrAuto') },
                        { value: 'custom', label: t('onbV2MaxHrCustom') },
                      ]}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="divide-y divide-subtle/70 overflow-hidden rounded-panel border border-subtle bg-surface-canvas">
              {/* Language */}
              <div className="flex min-h-[52px] items-center justify-between gap-4 px-4 py-2.5">
                <div className="text-[13px] font-medium text-primary">{t('interfaceLanguage')}</div>
                <div className={step0ControlBoxCls}>
                  <SegmentedControl<Lang>
                    ariaLabel={t('interfaceLanguage')}
                    size="sm"
                    fullWidth
                    value={lang}
                    onChange={setLang}
                    options={[
                      { value: 'en', label: 'English' },
                      { value: 'ru', label: 'Русский' },
                    ]}
                  />
                </div>
              </div>

              {/* Theme */}
              <div className="flex min-h-[52px] items-center justify-between gap-4 px-4 py-2.5">
                <div className="text-[13px] font-medium text-primary">{t('interfaceTheme')}</div>
                <div className={step0ControlBoxCls}>
                  <SegmentedControl<ThemePreference>
                    ariaLabel={t('interfaceTheme')}
                    size="sm"
                    fullWidth
                    value={themePreference}
                    onChange={setThemePreference}
                    options={[
                      {
                        value: 'system',
                        title: t('themeSystem'),
                        ariaLabel: t('themeSystem'),
                        icon: <Monitor className="h-3.5 w-3.5" />,
                      },
                      {
                        value: 'light',
                        title: t('themeLight'),
                        ariaLabel: t('themeLight'),
                        icon: <Sun className="h-3.5 w-3.5" />,
                      },
                      {
                        value: 'dark',
                        title: t('themeDark'),
                        ariaLabel: t('themeDark'),
                        icon: <Moon className="h-3.5 w-3.5" />,
                      },
                    ]}
                  />
                </div>
              </div>

              {/* Units */}
              <div className="flex min-h-[52px] items-center justify-between gap-4 px-4 py-2.5">
                <div className="text-[13px] font-medium text-primary">{t('unitsTitle')}</div>
                <div className={step0UnitsBoxCls}>
                  <SegmentedControl<'metric' | 'imperial'>
                    ariaLabel={t('unitsTitle')}
                    size="sm"
                    fullWidth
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
              </div>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                  className={`flex min-h-[146px] flex-col gap-2 rounded-panel border p-4 text-left transition ${
                    active
                      ? 'border-orange-500/75 bg-surface-elevated text-primary shadow-sm'
                      : 'border-subtle bg-surface-canvas text-body-muted hover:border-strong'
                  }`}
                >
                  <span className="flex w-full items-center gap-2.5 text-[15px] font-semibold text-primary">
                    {key === 'wellness' ? (
                      <Moon className="h-[18px] w-[18px] shrink-0 text-emerald-400" />
                    ) : key === 'fitness' ? (
                      <Dumbbell className="h-[18px] w-[18px] shrink-0 text-sky-400" />
                    ) : key === 'endurance' ? (
                      <Activity className="h-[18px] w-[18px] shrink-0 text-orange-400" />
                    ) : (
                      <LineChart className="h-[18px] w-[18px] shrink-0 text-amber-400" />
                    )}
                    <span>{t(titleKey)}</span>
                  </span>
                  <span className="text-[12.5px] leading-relaxed text-secondary">{t(descKey)}</span>
                  <span className="mt-auto text-[11px] text-muted">{t(chipsKey)}</span>
                </button>
              )
            })}
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <SegmentedControl<WizardRaceChoice>
              ariaLabel={t('onbV2GoalRace')}
              size="md"
              fullWidth
              value={raceChoice}
              onChange={handleRaceChoiceChange}
              options={[
                { value: 'none', label: t('onbV2GoalNoneShort') },
                { value: 'run_5k', label: lang === 'ru' ? '5 км' : '5K' },
                { value: 'run_10k', label: lang === 'ru' ? '10 км' : '10K' },
                { value: 'run_half', label: lang === 'ru' ? '21.1 км' : '21.1K' },
                { value: 'run_marathon', label: lang === 'ru' ? '42.2 км' : '42.2K' },
                { value: 'custom_event', label: t('onbV2GoalCustomShort') },
              ]}
            />

            {raceChoice === 'none' ? (
              <p className="text-xs text-muted">{t('onbV2GoalSkipHint')}</p>
            ) : (
              <div className="space-y-4 rounded-panel border border-subtle bg-surface-canvas p-4">
                {raceChoice === 'custom_event' ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <FormField label={t('goalEventNameLabel')}>
                      <input
                        type="text"
                        aria-label={t('goalEventNameLabel')}
                        placeholder={t('goalCustomEventPlaceholder')}
                        value={raceGoalDraft.name}
                        onChange={(e) =>
                          setRaceGoalDraft((prev) => ({ ...prev, name: e.target.value }))
                        }
                        className="h-9 w-full rounded-control border border-subtle bg-surface-card px-3 text-xs text-primary placeholder:text-muted focus:border-focus focus:outline-none"
                      />
                    </FormField>

                    <FormField
                      label={t('goalDistanceOptionalLabel')}
                      error={raceGoalErrors['race_goal.distance_km']}
                    >
                      <div
                        className={`flex h-9 w-full items-center gap-2 rounded-control border bg-surface-card px-3 transition focus-within:outline-none ${
                          raceGoalErrors['race_goal.distance_km']
                            ? 'border-rose-500/70 focus-within:border-rose-400'
                            : 'border-subtle focus-within:border-focus'
                        }`}
                      >
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label={t('goalDistanceOptionalLabel')}
                          placeholder={unitPresetChoice === 'imperial' ? '31.1' : '50'}
                          value={(() => {
                            const raw = raceGoalDraft.distance_km.trim()
                            if (!raw) return ''
                            if (unitPresetChoice !== 'imperial') return raw
                            const km = Number(raw)
                            return Number.isFinite(km) ? String(Number((km * KM_TO_MI).toFixed(1))) : raw
                          })()}
                          onChange={(e) => {
                            const clean = sanitizeDecimalInput(e.target.value, false, 2)
                            if (!clean) {
                              setRaceGoalDraft((prev) => ({ ...prev, distance_km: '' }))
                              return
                            }
                            const val = Number(clean)
                            const canonicalKm =
                              unitPresetChoice === 'imperial' && Number.isFinite(val)
                                ? String(Number((val * MI_TO_KM).toFixed(2)))
                                : clean
                            setRaceGoalDraft((prev) => ({ ...prev, distance_km: canonicalKm }))
                          }}
                          className="min-w-0 flex-1 bg-transparent text-xs tabular-nums text-primary placeholder:text-muted focus:outline-none"
                        />
                        <span className="shrink-0 text-[11px] text-secondary">
                          {formatUnit(unitPresetChoice === 'imperial' ? 'mi' : 'km', lang)}
                        </span>
                      </div>
                    </FormField>
                  </div>
                ) : (
                  <FormField label={t('goalEventNameLabel')}>
                    <input
                      type="text"
                      aria-label={t('goalEventNameLabel')}
                      placeholder={t('goalRunPlaceholder')}
                      value={raceGoalDraft.name}
                      onChange={(e) =>
                        setRaceGoalDraft((prev) => ({ ...prev, name: e.target.value }))
                      }
                      className="h-9 w-full rounded-control border border-subtle bg-surface-card px-3 text-xs text-primary placeholder:text-muted focus:border-focus focus:outline-none"
                    />
                  </FormField>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormField label={t('onbV2GoalDate')} error={raceGoalErrors['race_goal.race_date']}>
                    <DateInput
                      ariaLabel={t('onbV2GoalDate')}
                      value={raceGoalDraft.race_date}
                      onChange={(nextDate) =>
                        setRaceGoalDraft((prev) => ({ ...prev, race_date: nextDate }))
                      }
                      className="w-full"
                    />
                  </FormField>

                  <FormField
                    label={t('onbV2GoalTime')}
                    error={raceGoalErrors['race_goal.target_time']}
                  >
                    <TimeHMSInput
                      ariaLabel={t('onbV2GoalTime')}
                      value={raceGoalDraft.target_time}
                      hasError={Boolean(raceGoalErrors['race_goal.target_time'])}
                      onChange={(nextTime) =>
                        setRaceGoalDraft((prev) => ({ ...prev, target_time: nextTime }))
                      }
                      className="w-full"
                    />
                  </FormField>
                </div>
              </div>
            )}
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <div className="divide-y divide-subtle/70 overflow-hidden rounded-panel border border-subtle bg-surface-canvas">
              {/* iCloud Drive */}
              <button
                type="button"
                disabled={!syncMounted}
                onClick={() => setStorageChoice('sync_root')}
                className={`flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left transition disabled:cursor-not-allowed disabled:opacity-45 ${
                  storageChoice === 'sync_root' ? 'bg-surface-elevated' : 'hover:bg-surface-elevated/60'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-primary">{t('onbStorageSync')}</div>
                  <div className="mt-0.5 text-xs text-secondary">
                    {syncMounted ? t('onbStorageSyncDesc') : t('onbStorageSyncUnavailable')}
                  </div>
                </div>
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                    storageChoice === 'sync_root'
                      ? 'border-contrast'
                      : 'border-strong'
                  }`}
                >
                  {storageChoice === 'sync_root' && (
                    <span className="h-2.5 w-2.5 rounded-full bg-ink-primary" />
                  )}
                </span>
              </button>

              {/* Custom folder */}
              <div
                onClick={() => setStorageChoice('custom_root')}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setStorageChoice('custom_root')
                  }
                }}
                className={`flex w-full cursor-pointer items-center justify-between gap-4 px-4 py-3.5 text-left transition ${
                  storageChoice === 'custom_root' ? 'bg-surface-elevated' : 'hover:bg-surface-elevated/60'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-primary">{t('onbStorageCustom')}</div>
                  <div
                    className={`mt-0.5 truncate text-xs text-secondary ${
                      storageChoice === 'custom_root' && customPath ? 'font-mono text-[11px]' : ''
                    }`}
                  >
                    {storageChoice === 'custom_root' && customPath
                      ? customPath
                      : t('onbStorageCustomDesc')}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  {storageChoice === 'custom_root' && isTauri() && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation()
                        void handlePickCustomFolder()
                      }}
                    >
                      {t('onbStorageChooseBtn')}
                    </Button>
                  )}
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                      storageChoice === 'custom_root'
                        ? 'border-contrast'
                        : 'border-strong'
                    }`}
                  >
                    {storageChoice === 'custom_root' && (
                      <span className="h-2.5 w-2.5 rounded-full bg-ink-primary" />
                    )}
                  </span>
                </div>
              </div>

              {/* Local */}
              <button
                type="button"
                onClick={() => setStorageChoice('local')}
                className={`flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left transition ${
                  storageChoice === 'local' ? 'bg-surface-elevated' : 'hover:bg-surface-elevated/60'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-primary">{t('onbStorageLocal')}</div>
                  <div className="mt-0.5 text-xs text-secondary">{t('onbStorageLocalDesc')}</div>
                </div>
                <span
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                    storageChoice === 'local'
                      ? 'border-contrast'
                      : 'border-strong'
                  }`}
                >
                  {storageChoice === 'local' && (
                    <span className="h-2.5 w-2.5 rounded-full bg-ink-primary" />
                  )}
                </span>
              </button>
            </div>

            {/* Unified teal privacy callout */}
            <div className="flex items-start gap-2.5 rounded-panel border border-teal-500/45 bg-teal-500/10 p-3.5 text-xs">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-400" />
              <div>
                <div className="font-semibold text-teal-400">{t('onbStoragePrivacyTitle')}</div>
                <p className="mt-0.5 text-xs leading-relaxed text-body">
                  {t('onbStoragePrivacyBody')}
                </p>
              </div>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4 pt-1">
            <div className="grid grid-cols-1 items-start gap-7 sm:grid-cols-[1fr_auto]">
              <ol className="space-y-3.5">
                {(() => {
                  const step1Title = t('onbV2SyncStep1Title')
                  const step1Parts = step1Title.split('Corbase Sync')
                  const highlightedStep1Title: ReactNode =
                    step1Parts.length === 2 ? (
                      <>
                        {step1Parts[0]}
                        <span className="text-orange-400">Corbase Sync</span>
                        {step1Parts[1]}
                      </>
                    ) : (
                      step1Title
                    )
                  return [
                    { title: highlightedStep1Title, desc: t('onbV2SyncStep1Desc') },
                    { title: t('onbV2SyncStep2Title'), desc: t('onbV2SyncStep2Desc') },
                    { title: t('onbV2SyncStep3Title'), desc: t('onbV2SyncStep3Desc') },
                    { title: t('onbV2SyncStep4Title'), desc: t('onbV2SyncStep4Desc') },
                  ]
                })().map((item, idx) => (
                  <li key={idx} className="flex items-start gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-subtle bg-surface-elevated text-xs font-semibold text-body-muted">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold text-primary">{item.title}</div>
                      <p className="mt-0.5 text-xs leading-relaxed text-secondary">{item.desc}</p>
                    </div>
                  </li>
                ))}
              </ol>

              <div className="flex flex-col items-center gap-3">
                <CorbaseSyncQrImage size={184} />
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => void openExternalUrl(CORBASE_SYNC_APP_STORE_URL)}
                >
                  <span>{t('onbHsDownloadBtn')}</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            <div className="flex items-start gap-2.5 rounded-panel border border-teal-500/45 bg-teal-500/10 p-3.5 text-xs">
              <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-teal-400" />
              <div>
                <div className="font-semibold text-teal-400">{t('onbV2SyncAutoTitle')}</div>
                <p className="mt-0.5 text-xs leading-relaxed text-body">
                  {t('onbV2SyncAutoBody')}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Compact 1-line medical disclaimer (UI-24) */}
      <div className="shrink-0 px-9 py-1 text-[11px] leading-snug text-muted">
        {t('medicalDisclaimerCompact')}
      </div>

      {/* Footer with pill dots */}
      <div className="flex shrink-0 items-center justify-between gap-4 px-9 pt-2 pb-5">
        <Button
          variant="ghost"
          size="md"
          onClick={() => setStep((s) => Math.max(0, s - 1))}
          disabled={step === 0 || saving}
          className="min-w-[84px] justify-start px-0 disabled:invisible"
        >
          {t('onbBack')}
        </Button>

        <div className="flex items-center gap-1.5" aria-hidden="true">
          {Array.from({ length: TOTAL_STEPS }, (_, idx) => (
            <span
              key={idx}
              className={`h-1.5 rounded-full transition-all duration-300 ${
                idx === step
                  ? 'w-[18px] bg-ink-primary'
                  : idx < step
                    ? 'w-1.5 bg-ink-muted'
                    : 'w-1.5 bg-surface-subtle'
              }`}
            />
          ))}
        </div>

        {step < TOTAL_STEPS - 1 ? (
          <Button
            variant="primary"
            size="lg"
            disabled={saving || (step === 0 && step0HasError) || (step === 2 && step2HasError)}
            onClick={() => setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1))}
            className="min-w-[120px] rounded-control"
          >
            {t('onbV2Continue')}
          </Button>
        ) : (
          <Button
            variant="primary"
            size="lg"
            disabled={saving}
            onClick={() => void handleFinish()}
            className="min-w-[120px] rounded-control"
          >
            {saving ? t('onbSaving') : t('onbV2GetStarted')}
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
          className="flex h-screen w-screen flex-col overflow-hidden bg-surface-card text-primary"
        >
          {showMacTitlebar && (
            <div
              data-tauri-drag-region
              className="h-12 w-full shrink-0 bg-surface-card select-none"
            />
          )}
          {wizardContent}
        </div>
      )
    }
    return (
      <div className="flex min-h-screen w-screen items-center justify-center bg-surface-canvas p-4 text-primary">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('onbTitle')}
          className="flex h-[660px] max-h-[90vh] w-full max-w-[720px] flex-col overflow-hidden rounded-modal border border-subtle bg-surface-card shadow-2xl"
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
      maxWidthClass="max-w-[720px]"
      ariaLabel={t('onbTitle')}
      closeOnBackdrop={false}
      closeOnEscape={false}
      className="flex h-[660px] max-h-[90vh] flex-col overflow-hidden p-0"
    >
      {wizardContent}
    </Modal>
  )
}
