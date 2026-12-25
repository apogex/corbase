import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
} from 'lucide-react'
import { api, type AthleteConfig } from '../api/client'
import { Button, SegmentedControl } from '../components/ui'
import { useI18n } from '../i18n/context'
import {
  configToDraft,
  countTabErrors,
  draftToConfig,
  formatBackendValidationError,
  validateAthleteDraft,
  type AthleteFormDraft,
} from '../utils/athleteValidation'
import {
  evaluateMarathonGoalCelebration,
  type MarathonCelebrationKind,
} from '../utils/marathonCelebration'
import { AdvancedCalibrationColumn } from './settings/AdvancedCalibrationColumn'
import { AdvancedLoadColumn } from './settings/AdvancedLoadColumn'
import { BasicSettingsTab } from './settings/BasicSettingsTab'

interface SettingsPageProps {
  onConfigSaved: () => void
  onDirtyChange?: (dirty: boolean) => void
  saveHandlerRef?: MutableRefObject<((recompute: boolean) => Promise<boolean>) | null>
  onCelebrateMarathonGoal?: (kind: MarathonCelebrationKind) => void
}

type SettingsTab = 'basic' | 'advanced'

export function SettingsPage({
  onConfigSaved,
  onDirtyChange,
  saveHandlerRef,
  onCelebrateMarathonGoal,
}: SettingsPageProps) {
  const { lang, setGender, t } = useI18n()
  const langRef = useRef(lang)
  langRef.current = lang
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
        setGender(res.config.personal.gender)
        setOriginal(structuredClone(nextDraft))
        setDraft(structuredClone(nextDraft))
        setConfigPath(res.path)
      })
      .catch((err) => {
        if (!cancelled) {
          setStatus({
            kind: 'err',
            text: formatBackendValidationError(err, langRef.current),
          })
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [setGender])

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
        const prevGoal =
          original?.race_goal?.enabled && original.race_goal.kind === 'run_marathon'
            ? original.race_goal.target_time || null
            : original?.personal.runner_enabled
              ? original.personal.marathon_goal
              : null
        const payload: AthleteConfig = draftToConfig(draft)
        const res = await api.updateAthleteConfig(payload, recompute)
        const savedDraft = configToDraft(res.config)
        const nextGoal =
          savedDraft.race_goal?.enabled && savedDraft.race_goal.kind === 'run_marathon'
            ? savedDraft.race_goal.target_time || null
            : savedDraft.personal.runner_enabled
              ? savedDraft.personal.marathon_goal
              : null
        setOriginal(structuredClone(savedDraft))
        setDraft(structuredClone(savedDraft))
        setGender(savedDraft.personal.gender)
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
      setGender,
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
            <span className="rounded-pill bg-rose-500/20 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-rose-300">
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
            <span className="rounded-pill bg-rose-500/20 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-rose-300">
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
          <Button
            variant="secondary"
            size="md"
            onClick={() => {
              if (original) {
                setDraft(structuredClone(original))
                setStatus(null)
              }
            }}
            disabled={savingMode !== null}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t('resetBtn')}</span>
          </Button>

          <Button
            variant="secondary"
            size="md"
            onClick={() => void handleSave(false)}
            disabled={savingMode !== null || hasErrors}
          >
            <Save className="h-3.5 w-3.5 text-sky-400" />
            <span>{savingMode === 'save' ? t('savingBtn') : t('saveBtn')}</span>
          </Button>

          <Button
            variant="primary"
            size="md"
            onClick={() => void handleSave(true)}
            disabled={savingMode !== null || hasErrors}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${savingMode === 'recompute' ? 'animate-spin' : ''}`} />
            <span>
              {savingMode === 'recompute' ? t('recomputingBtn') : t('saveRecomputeBtn')}
            </span>
          </Button>
        </div>
      </div>

      {/* Category Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          ariaLabel={t('athleteSettings')}
          size="md"
          value={activeTab}
          onChange={setActiveTab}
          options={tabOptions}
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
        <BasicSettingsTab
          draft={draft}
          errors={errors}
          setDraft={setDraft}
          updatePersonal={updatePersonal}
        />
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
          <AdvancedCalibrationColumn
            draft={draft}
            errors={errors}
            setDraft={setDraft}
            updatePersonal={updatePersonal}
            updateRace={updateRace}
            updateGate={updateGate}
            updateVdot={updateVdot}
          />
          <AdvancedLoadColumn
            draft={draft}
            errors={errors}
            setDraft={setDraft}
            updateWeights={updateWeights}
            updateAcwr={updateAcwr}
          />
        </div>
      )}
    </div>
  )
}
