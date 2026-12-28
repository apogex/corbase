import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { BookOpen, ExternalLink, SlidersHorizontal, X } from 'lucide-react'
import { api, type AthleteConfig, type ObservedMaxHrHint } from '../api/client'
import { Alert, Badge, Button, FOCUS_RING_CLS, SegmentedControl } from '../components/ui'
import { useI18n } from '../i18n/context'
import {
  EXPERT_SECTION_KEYS,
  countExpertSectionErrors,
  requiresAnalyticsRecompute,
  type BasicCardKey,
  type ExpertSectionKey,
} from '../utils/athleteSettingsHelpers'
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
import {
  DEFAULT_METHODOLOGY_URL,
  DEFAULT_METHODOLOGY_URL_RU,
  openExternalUrl,
} from '../utils/platform'
import { BasicSettingsTab } from './settings/BasicSettingsTab'
import { ExpertSettingsTab } from './settings/ExpertSettingsTab'

interface SettingsPageProps {
  onConfigSaved: () => void
  onDirtyChange?: (dirty: boolean) => void
  saveHandlerRef?: MutableRefObject<((recompute?: boolean) => Promise<boolean>) | null>
  onCelebrateMarathonGoal?: (kind: MarathonCelebrationKind) => void
}

type SettingsTab = 'basic' | 'expert'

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
  const [observedMaxHr, setObservedMaxHr] = useState<ObservedMaxHrHint | null>(null)
  const [configPath, setConfigPath] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const [openBasicCards, setOpenBasicCards] = useState<Record<BasicCardKey, boolean>>({
    profile: false,
    goals: false,
    race_goal: false,
  })
  const [openExpertSections, setOpenExpertSections] = useState<Record<ExpertSectionKey, boolean>>({
    recovery: false,
    load: false,
    baselines: false,
    running: false,
    intensity: false,
  })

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
        setObservedMaxHr(res.observed_max_hr ?? null)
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

  // Auto-dismiss transient status alerts after 6 seconds
  useEffect(() => {
    if (!status) return
    const timer = window.setTimeout(() => setStatus(null), 6000)
    return () => window.clearTimeout(timer)
  }, [status])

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

  const needsRecompute = useMemo(
    () => (original && draft && isDirty ? requiresAnalyticsRecompute(original, draft) : false),
    [original, draft, isDirty],
  )

  useEffect(() => {
    onDirtyChange?.(isDirty && !saving)
  }, [isDirty, saving, onDirtyChange])

  useEffect(() => {
    return () => {
      onDirtyChange?.(false)
    }
  }, [onDirtyChange])

  useEffect(() => {
    if (!isDirty && !saving) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [isDirty, saving])

  const handleSave = useCallback(
    async (recomputeOverride?: boolean): Promise<boolean> => {
      if (saving) return false
      if (!draft || !original) return false
      if (hasErrors) {
        setStatus({ kind: 'err', text: t('fixErrorsBanner') })
        if (tabErrorCounts.basic > 0) {
          setActiveTab('basic')
          setOpenBasicCards((prev) => ({
            profile: prev.profile || Boolean(errors['personal.age'] || errors['personal.max_hr']),
            goals:
              prev.goals ||
              Boolean(
                errors['personal.total_sleep_goal_min'] ||
                  errors['personal.deep_sleep_goal_min'] ||
                  errors['personal.rem_sleep_goal_min'] ||
                  errors['personal.daily_steps_goal'],
              ),
            race_goal:
              prev.race_goal ||
              Object.keys(errors).some((k) => k.startsWith('race_goal.') || k === 'personal.marathon_goal'),
          }))
        } else if (tabErrorCounts.advanced > 0) {
          setActiveTab('expert')
          setOpenExpertSections((prev) => {
            const next = { ...prev }
            for (const key of EXPERT_SECTION_KEYS) {
              if (countExpertSectionErrors(errors, key) > 0) next[key] = true
            }
            return next
          })
        }
        return false
      }

      const recompute = recomputeOverride ?? requiresAnalyticsRecompute(original, draft)
      setSaving(true)
      setStatus(null)
      try {
        const prevGoal =
          original.race_goal?.enabled && original.race_goal.kind === 'run_marathon'
            ? original.race_goal.target_time || null
            : original.personal.runner_enabled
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
          text: recompute ? t('settingsV2SavedRecomputed') : t('settingsV2SavedImmediate'),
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
        setSaving(false)
      }
    },
    [
      saving,
      draft,
      original,
      hasErrors,
      errors,
      t,
      tabErrorCounts.basic,
      tabErrorCounts.advanced,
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
      <div className="flex h-full items-center justify-center text-sm text-secondary">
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
          <span>{t('settingsV2TabBasic')}</span>
          {tabErrorCounts.basic > 0 && (
            <Badge tone="danger" className="px-1.5 py-0 text-[11px]">
              {tabErrorCounts.basic}
            </Badge>
          )}
        </span>
      ),
    },
    {
      value: 'expert' as SettingsTab,
      label: (
        <span className="inline-flex items-center gap-1.5">
          <span>{t('settingsV2TabExpert')}</span>
          {tabErrorCounts.advanced > 0 && (
            <Badge tone="danger" className="px-1.5 py-0 text-[11px]">
              {tabErrorCounts.advanced}
            </Badge>
          )}
        </span>
      ),
    },
  ]

  return (
    <div className="space-y-5 p-6 pb-28">
      {/* Unified full-width framed Header Card matching Summary / Plan / Journal / Sync */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-subtle/90 bg-surface-card p-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-panel bg-amber-500/15 text-amber-400">
            <SlidersHorizontal className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xs font-semibold uppercase tracking-wider text-body-muted">
              {t('athleteSettings')}
            </h1>
            <p className="mt-0.5 text-xs text-secondary">{t('settingsV2Subtitle')}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="md"
            onClick={() =>
              void openExternalUrl(
                lang === 'ru' ? DEFAULT_METHODOLOGY_URL_RU : DEFAULT_METHODOLOGY_URL,
              ).catch((err) => {
                setStatus({
                  kind: 'err',
                  text: err instanceof Error ? err.message : String(err),
                })
              })
            }
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>{t('settingsV2MethodologyLink')}</span>
            <ExternalLink className="h-3 w-3 text-muted" />
          </Button>
          <SegmentedControl<SettingsTab>
            ariaLabel={t('athleteSettings')}
            size="md"
            value={activeTab}
            onChange={setActiveTab}
            options={tabOptions}
          />
        </div>
      </div>

      {/* Transient centered status alert (auto-dismiss 6s) */}
      {status && (
        <Alert
          tone={status.kind === 'err' ? 'danger' : 'positive'}
          className="items-center"
          action={
            <button
              type="button"
              onClick={() => setStatus(null)}
              aria-label={t('aboutClose')}
              className={`shrink-0 rounded-control p-1 text-secondary transition hover:bg-surface-subtle hover:text-primary ${FOCUS_RING_CLS}`}
            >
              <X className="h-4 w-4" />
            </button>
          }
        >
          <span className="block text-center text-[13px] font-medium">{status.text}</span>
        </Alert>
      )}

      {/* Active Tab */}
      {activeTab === 'basic' ? (
        <BasicSettingsTab
          original={original}
          draft={draft}
          errors={errors}
          observedMaxHr={observedMaxHr}
          setDraft={setDraft}
          updatePersonal={updatePersonal}
          openCards={openBasicCards}
          onToggleCard={(card) =>
            setOpenBasicCards((prev) => ({ ...prev, [card]: !prev[card] }))
          }
          onSetCardOpen={(card, open) =>
            setOpenBasicCards((prev) => ({ ...prev, [card]: open }))
          }
        />
      ) : (
        <ExpertSettingsTab
          original={original}
          draft={draft}
          errors={errors}
          openSections={openExpertSections}
          onToggleSection={(key) =>
            setOpenExpertSections((prev) => ({ ...prev, [key]: !prev[key] }))
          }
          setDraft={setDraft}
          updatePersonal={updatePersonal}
          updateRace={updateRace}
          updateWeights={updateWeights}
          updateAcwr={updateAcwr}
          updateGate={updateGate}
          updateVdot={updateVdot}
        />
      )}

      {/* Sticky Bottom Save Bar (always mounted to prevent layout shift) */}
      <div className="sticky bottom-4 z-30 flex flex-wrap items-center justify-between gap-3 rounded-card border border-subtle bg-surface-elevated/95 px-4 py-3 shadow-xl backdrop-blur">
        <div className="min-w-0 text-xs">
          {hasErrors ? (
            <Badge tone="danger">{t('fixErrorsBanner')}</Badge>
          ) : isDirty ? (
            <span className="text-body-muted">
              {needsRecompute ? t('settingsV2NeedsRecompute') : t('settingsV2AppliesNow')}
            </span>
          ) : (
            <code className="truncate font-mono text-[11px] text-muted">
              {configPath || 'config/athlete.json'}
            </code>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="secondary"
            size="md"
            disabled={!isDirty || saving}
            onClick={() => {
              if (original) {
                setDraft(structuredClone(original))
                setStatus(null)
              }
            }}
          >
            {t('settingsV2Cancel')}
          </Button>
          <Button
            variant="primary"
            size="md"
            disabled={!isDirty || hasErrors || saving}
            onClick={() => void handleSave()}
          >
            {saving
              ? needsRecompute
                ? t('recomputingBtn')
                : t('savingBtn')
              : t('settingsV2SaveApply')}
          </Button>
        </div>
      </div>
    </div>
  )
}
