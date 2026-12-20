import { useEffect, useRef, useState, type DragEvent } from 'react'
import {
  AlertTriangle,
  Award,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Heart,
  Minus,
  Plus,
  ShieldCheck,
  UploadCloud,
} from 'lucide-react'
import brandIcon from '../assets/brand-icon.png'
import { api, type AthleteConfig, type StorageStatusResponse } from '../api/client'
import { useI18n } from '../i18n/context'
import type { Lang } from '../i18n/translations'
import {
  sanitizeIntInput,
  tanakaMaxHr,
  validateTimeHMS,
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
import { Modal, TimeHMSInput } from './ui'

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
  const { lang, setLang, t } = useI18n()
  const [step, setStep] = useState(0)
  const [baseConfig, setBaseConfig] = useState<AthleteConfig | null>(null)
  const [storageStatus, setStorageStatus] = useState<StorageStatusResponse | null>(null)

  // Step 1 fields
  const [ageStr, setAgeStr] = useState('35')
  const [gender, setGender] = useState<'male' | 'female'>('male')
  const [maxHrManual, setMaxHrManual] = useState(false)
  const [maxHrStr, setMaxHrStr] = useState('184')
  const [sleepGoalMin, setSleepGoalMin] = useState(480)
  const [runnerMode, setRunnerMode] = useState(false)
  const [marathonGoal, setMarathonGoal] = useState('3:30:00')
  const [aiStyle, setAiStyle] = useState<'concise' | 'detailed'>('concise')

  // Step 2 fields
  const [storageChoice, setStorageChoice] = useState<StorageChoice>('local')
  const [customPath, setCustomPath] = useState<string>('')

  // Step 3 upload state
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadMsg, setUploadMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  // Step 4 downloads watcher toggle
  const [watchDownloads, setWatchDownloads] = useState(true)

  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const headerRef = useRef<HTMLDivElement | null>(null)
  const stepperRef = useRef<HTMLDivElement | null>(null)
  const bodyScrollRef = useRef<HTMLDivElement | null>(null)
  const bodyInnerRef = useRef<HTMLDivElement | null>(null)
  const footerRef = useRef<HTMLDivElement | null>(null)
  const lastFittedHeightRef = useRef<number>(0)
  const didInitialCenterRef = useRef<boolean>(false)

  useEffect(() => {
    if (!open) return
    setStep(0)
    setErrorMsg(null)
    setUploadMsg(null)
    let active = true

    void Promise.all([
      api.getAthleteConfig().catch(() => null),
      api.getAiSettings().catch(() => null),
      api.getStorageConfig().catch(() => null),
      api.getIngestStatus().catch(() => null),
    ]).then(([cfgRes, aiRes, stRes, ingRes]) => {
      if (!active) return
      if (cfgRes?.config) {
        setBaseConfig(cfgRes.config)
        setAgeStr(String(cfgRes.config.personal.age))
        setGender(cfgRes.config.personal.gender)
        const autoHr = tanakaMaxHr(cfgRes.config.personal.age)
        setMaxHrStr(String(cfgRes.config.personal.max_hr))
        setMaxHrManual(cfgRes.config.personal.max_hr !== autoHr)
        setSleepGoalMin(cfgRes.config.personal.total_sleep_goal_min || 480)
        const hasGoal = Boolean(cfgRes.config.personal.marathon_goal)
        setRunnerMode(hasGoal)
        if (cfgRes.config.personal.marathon_goal) {
          setMarathonGoal(cfgRes.config.personal.marathon_goal)
        }
      }
      if (aiRes?.response_style) {
        setAiStyle(aiRes.response_style)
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
  }, [open])

  const ageNum = Number(ageStr)
  const validAge = Number.isInteger(ageNum) && ageNum >= 10 && ageNum <= 110
  const autoMaxHr = tanakaMaxHr(validAge ? ageNum : 35)
  const effectiveMaxHr = maxHrManual ? Number(maxHrStr) : autoMaxHr
  const maxHrValid =
    Number.isInteger(effectiveMaxHr) && effectiveMaxHr >= 120 && effectiveMaxHr <= 230
  const marathonGoalError =
    runnerMode && !validateTimeHMS(marathonGoal)
      ? lang === 'ru'
        ? 'Укажите время в формате Ч:ММ:СС (например, 3:30:00).'
        : 'Enter a valid time in H:MM:SS format (e.g. 3:30:00).'
      : null
  const step1HasError = !validAge || !maxHrValid || Boolean(marathonGoalError)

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
    if (!open || step !== 2 || !isTauri()) return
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
      await api.updateDashboardConfig({ onboarding_completed: true })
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
    if (runnerMode && !validateTimeHMS(marathonGoal)) {
      setStep(0)
      setErrorMsg(
        lang === 'ru'
          ? 'Укажите цель на марафон в формате Ч:ММ:СС (например, 3:30:00).'
          : 'Enter marathon goal as H:MM:SS (e.g. 3:30:00).',
      )
      return
    }

    setSaving(true)
    try {
      let celebrationKind: MarathonCelebrationKind | null = null
      if (baseConfig) {
        const prevGoal = baseConfig.personal.marathon_goal ?? null
        const nextGoal = runnerMode ? marathonGoal.trim() : null
        celebrationKind = evaluateMarathonGoalCelebration(prevGoal, nextGoal)
        const nextCfg: AthleteConfig = {
          ...baseConfig,
          personal: {
            ...baseConfig.personal,
            age: ageNum,
            gender,
            max_hr: effectiveMaxHr,
            total_sleep_goal_min: sleepGoalMin,
            marathon_goal: nextGoal,
          },
        }
        await api.updateAthleteConfig(nextCfg, false)
      }

      await api.updateAiSettings({ response_style: aiStyle }).catch(() => {})
      await api.updateSyncSettings({ watch_downloads: watchDownloads }).catch(() => {})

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

      await api.updateDashboardConfig({ onboarding_completed: true })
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

  const steps = [t('onbStep1'), t('onbStep2'), t('onbStep3'), t('onbStep4')]
  const syncMounted = Boolean(storageStatus?.sync_root_mounted)

  const cardCls = (active: boolean) =>
    `flex flex-col gap-1 rounded-panel border p-2.5 text-left transition ${
      active
        ? 'border-orange-500/60 bg-orange-500/10 text-zinc-100'
        : 'border-zinc-800 bg-surface-canvas text-zinc-300 hover:border-zinc-700'
    }`

  const inTauri = isTauri()
  const isFullBleed = standalone && inTauri

  useEffect(() => {
    if (!open) {
      lastFittedHeightRef.current = 0
      didInitialCenterRef.current = false
      return
    }
    if (!isFullBleed || !windowReady) return

    let cancelled = false
    let raf1 = 0
    let raf2 = 0
    let verifyTimer = 0
    let revealFallbackTimer = 0
    let lastViewportH = 0

    const scheduleVerify = (attempt: number) => {
      window.clearTimeout(verifyTimer)
      if (attempt >= 3) return
      verifyTimer = window.setTimeout(() => {
        if (cancelled) return
        const scrollEl = bodyScrollRef.current
        if (!scrollEl) return
        const overflow = scrollEl.scrollHeight - scrollEl.clientHeight
        if (overflow <= 1) return

        const currentViewportH = window.innerHeight
        if (attempt > 0 && Math.abs(currentViewportH - lastViewportH) < 2) {
          // Reached OS/work-area height ceiling; stop retrying.
          return
        }
        lastViewportH = currentViewportH
        const nextHeight = Math.ceil(
          (lastFittedHeightRef.current || currentViewportH) + overflow + 8,
        )
        lastFittedHeightRef.current = nextHeight
        void fitWizardHeight(nextHeight, false)
        scheduleVerify(attempt + 1)
      }, 90)
    }

    const runInitialFit = () => {
      if (cancelled) return
      const scrollEl = bodyScrollRef.current
      const headerH = headerRef.current?.getBoundingClientRect().height ?? 0
      const stepperH = stepperRef.current?.getBoundingClientRect().height ?? 0
      const bodyInnerH = bodyInnerRef.current?.getBoundingClientRect().height ?? 0
      const footerH = footerRef.current?.getBoundingClientRect().height ?? 0
      if (headerH <= 0 || bodyInnerH <= 0 || !scrollEl) return

      let padY = 28
      const st = window.getComputedStyle(scrollEl)
      const parsed = parseFloat(st.paddingTop) + parseFloat(st.paddingBottom)
      if (Number.isFinite(parsed) && parsed >= 0) padY = parsed

      const neededBodyH = Math.max(scrollEl.scrollHeight, Math.ceil(bodyInnerH + padY))
      const desired = Math.ceil(headerH + stepperH + neededBodyH + footerH + 12)
      const hasOverflow = scrollEl.scrollHeight - scrollEl.clientHeight > 1

      if (Math.abs(desired - lastFittedHeightRef.current) >= 2 || hasOverflow) {
        lastViewportH = window.innerHeight
        lastFittedHeightRef.current = desired
        const shouldCenter = !didInitialCenterRef.current
        didInitialCenterRef.current = true
        window.clearTimeout(revealFallbackTimer)
        void fitWizardHeight(desired, shouldCenter, shouldCenter)
        scheduleVerify(0)
      }
    }

    revealFallbackTimer = window.setTimeout(() => {
      if (cancelled || didInitialCenterRef.current) return
      didInitialCenterRef.current = true
      void setWindowMode('wizard')
    }, 400)

    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(runInitialFit)
    })

    const observer =
      typeof ResizeObserver !== 'undefined' && bodyInnerRef.current
        ? new ResizeObserver(() => {
            window.requestAnimationFrame(runInitialFit)
          })
        : null
    if (observer && bodyInnerRef.current) {
      observer.observe(bodyInnerRef.current)
    }

    return () => {
      cancelled = true
      window.cancelAnimationFrame(raf1)
      window.cancelAnimationFrame(raf2)
      window.clearTimeout(verifyTimer)
      window.clearTimeout(revealFallbackTimer)
      observer?.disconnect()
    }
  }, [open, isFullBleed, windowReady, step, runnerMode, lang, storageChoice, uploadMsg, errorMsg, baseConfig])

  const wizardContent = (
    <>
      {/* Header */}
      <div
        ref={headerRef}
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 px-5 py-3"
      >
        <div className="flex min-w-0 items-center gap-3">
          <img
            src={brandIcon}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="h-9 w-9 shrink-0 select-none drop-shadow-[0_4px_10px_rgba(255,159,10,0.32)]"
          />
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-white">{t('onbTitle')}</h2>
            <p className="mt-0.5 text-xs text-zinc-400">{t('onbSubtitle')}</p>
          </div>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSkip()}
          className="rounded-control px-2.5 py-1 text-xs font-medium text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
        >
          {t('onbSkip')}
        </button>
      </div>

      {/* Stepper */}
      <div
        ref={stepperRef}
        className="grid shrink-0 grid-cols-4 gap-2 border-b border-zinc-800/80 bg-surface-rail px-5 py-2.5"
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
        className={
          isFullBleed
            ? 'flex-1 overflow-y-auto px-5 py-3.5'
            : 'max-h-[calc(100vh-11rem)] overflow-y-auto px-5 py-3.5'
        }
      >
        <div ref={bodyInnerRef} className="space-y-3">
        {errorMsg && (
          <div className="flex items-start gap-2 rounded-panel border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {step === 0 && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block space-y-1 text-xs">
                <span className="block font-medium text-zinc-400">{t('interfaceLanguage')}</span>
                <div className="relative">
                  <select
                    value={lang}
                    onChange={(e) => setLang(e.target.value as Lang)}
                    className="h-9 w-full appearance-none rounded-control border border-zinc-800 bg-surface-canvas pl-3 pr-8 text-xs text-zinc-100 focus:border-orange-500/60 focus:outline-none"
                  >
                    <option value="ru">Русский</option>
                    <option value="en">English</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                </div>
              </label>
              <div className="block space-y-1 text-xs">
                <span className="block font-medium text-zinc-400">{t('age')}</span>
                <div
                  className={`flex h-9 w-full items-center overflow-hidden rounded-control border bg-surface-canvas ${
                    validAge ? 'border-zinc-800 focus-within:border-orange-500/60' : 'border-rose-500/70'
                  }`}
                >
                  <button
                    type="button"
                    aria-label="Decrease age"
                    disabled={validAge && ageNum <= 10}
                    onClick={() => {
                      const base = validAge ? ageNum : 35
                      const next = Math.max(10, Math.min(110, base - 1))
                      setAgeStr(String(next))
                      if (!maxHrManual) setMaxHrStr(String(tanakaMaxHr(next)))
                    }}
                    className="flex h-full w-8 shrink-0 items-center justify-center border-r border-zinc-800 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-35"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={t('age')}
                    value={ageStr}
                    onChange={(e) => {
                      const nextAge = sanitizeIntInput(e.target.value)
                      setAgeStr(nextAge)
                      const n = Number(nextAge)
                      if (!maxHrManual && Number.isInteger(n) && n >= 10 && n <= 110) {
                        setMaxHrStr(String(tanakaMaxHr(n)))
                      }
                    }}
                    className="min-w-0 flex-1 bg-transparent px-1 text-center text-xs tabular-nums text-zinc-100 focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label="Increase age"
                    disabled={validAge && ageNum >= 110}
                    onClick={() => {
                      const base = validAge ? ageNum : 35
                      const next = Math.max(10, Math.min(110, base + 1))
                      setAgeStr(String(next))
                      if (!maxHrManual) setMaxHrStr(String(tanakaMaxHr(next)))
                    }}
                    className="flex h-full w-8 shrink-0 items-center justify-center border-l border-zinc-800 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-35"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <label className="block space-y-1 text-xs">
                <span className="block font-medium text-zinc-400">{t('sex')}</span>
                <div className="relative">
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value as 'male' | 'female')}
                    className="h-9 w-full appearance-none rounded-control border border-zinc-800 bg-surface-canvas pl-3 pr-8 text-xs text-zinc-100 focus:border-orange-500/60 focus:outline-none"
                  >
                    <option value="male">{t('male')}</option>
                    <option value="female">{t('female')}</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                </div>
              </label>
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
                    className={`flex h-9 w-full items-center justify-between gap-1.5 rounded-control border bg-zinc-900 px-3 transition focus-within:outline-none ${
                      maxHrValid
                        ? 'border-zinc-700 focus-within:border-orange-500/60'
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
                    <button
                      type="button"
                      onClick={() => {
                        setMaxHrManual(false)
                        setMaxHrStr(String(autoMaxHr))
                      }}
                      className="h-8 w-full whitespace-nowrap rounded-control border border-zinc-700 bg-zinc-900 px-2 text-[11px] font-medium text-zinc-300 hover:bg-zinc-800"
                    >
                      {t('onbMaxHrResetAuto')} ({autoMaxHr})
                    </button>
                  )}
                </div>
              </div>
              {!maxHrValid && (
                <p className="mt-1.5 text-[10.5px] text-rose-400">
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

            {/* Tracking Mode */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-zinc-400">{t('onbModeLabel')}</div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setRunnerMode(false)}
                  className={cardCls(!runnerMode)}
                >
                  <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
                    <Heart className="h-4 w-4 text-orange-400" />
                    <span>{t('onbModeHealth')}</span>
                  </span>
                  <span className="text-[11px] leading-relaxed text-zinc-400">
                    {t('onbModeHealthDesc')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setRunnerMode(true)}
                  className={cardCls(runnerMode)}
                >
                  <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
                    <Award className="h-4 w-4 text-orange-400" />
                    <span>{t('onbModeRunner')}</span>
                  </span>
                  <span className="text-[11px] leading-relaxed text-zinc-400">
                    {t('onbModeRunnerDesc')}
                  </span>
                </button>
              </div>
              {runnerMode && (
                <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2">
                  <div className="space-y-1 text-xs sm:col-start-2">
                    <span className="block font-medium text-zinc-400">
                      {t('marathonGoal')} ({t('timeFormatHMS')})
                    </span>
                    <TimeHMSInput
                      value={marathonGoal}
                      onChange={setMarathonGoal}
                      hasError={Boolean(marathonGoalError)}
                      ariaLabel={t('marathonGoal')}
                    />
                    {marathonGoalError && (
                      <p className="text-[10.5px] leading-snug text-rose-400">{marathonGoalError}</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* AI Response Style */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-zinc-400">{t('aiResponseStyleLabel')}</div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setAiStyle('concise')}
                  className={cardCls(aiStyle === 'concise')}
                >
                  <span className="text-xs font-semibold text-white">{t('aiStyleConcise')}</span>
                  <span className="text-[11px] leading-relaxed text-zinc-400">
                    {t('aiStyleConciseDesc')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setAiStyle('detailed')}
                  className={cardCls(aiStyle === 'detailed')}
                >
                  <span className="text-xs font-semibold text-white">{t('aiStyleDetailed')}</span>
                  <span className="text-[11px] leading-relaxed text-zinc-400">
                    {t('aiStyleDetailedDesc')}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              {t('onbStorageTitle')}
            </h3>

            <button
              type="button"
              onClick={() => setStorageChoice('local')}
              className={`w-full ${cardCls(storageChoice === 'local')}`}
            >
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
                <HardDrive className="h-4 w-4 text-orange-400" />
                <span>{t('onbStorageLocal')}</span>
              </span>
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
                {!syncMounted && (
                  <span className="rounded-pill border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-400">
                    {t('onbStorageSyncUnavailable')}
                  </span>
                )}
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
                {isTauri() && (
                  <button
                    type="button"
                    onClick={() => void handlePickCustomFolder()}
                    className="rounded-control border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800"
                  >
                    {t('onbStorageChooseBtn')}
                  </button>
                )}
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

        {step === 2 && (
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

        {step === 3 && (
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
                <button
                  type="button"
                  onClick={() => void openExternalUrl('https://healthsave.app')}
                  className="inline-flex shrink-0 items-center gap-1 rounded-control border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-800"
                >
                  <ExternalLink className="h-3 w-3 text-zinc-400" />
                  <span>{t('onbHsDownloadBtn')}</span>
                </button>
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

      {/* Footer */}
      <div
        ref={footerRef}
        className="flex shrink-0 items-center justify-between gap-3 border-t border-zinc-800/80 bg-surface-rail px-5 py-3"
      >
        <button
          type="button"
          onClick={() => setStep((s) => Math.max(0, s - 1))}
          disabled={step === 0 || saving}
          className="rounded-control border border-zinc-700 bg-zinc-900 px-3.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:invisible"
        >
          {t('onbBack')}
        </button>
        <span className="text-xs tabular-nums text-zinc-500">{step + 1} / 4</span>
        {step < 3 ? (
          <button
            type="button"
            disabled={saving || (step === 0 && step1HasError)}
            onClick={() => setStep((s) => Math.min(3, s + 1))}
            className="rounded-control bg-orange-500 px-4 py-1.5 text-xs font-semibold text-black hover:bg-orange-400 disabled:opacity-50"
          >
            {t('onbNext')}
          </button>
        ) : (
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleFinish()}
            className="rounded-control bg-orange-500 px-4 py-1.5 text-xs font-semibold text-black hover:bg-orange-400 disabled:opacity-50"
          >
            {saving ? t('onbSaving') : t('onbFinish')}
          </button>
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
          className="flex w-full max-w-2xl flex-col overflow-hidden rounded-modal border border-zinc-800 bg-surface-card shadow-2xl"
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
      className="overflow-hidden p-0"
    >
      {wizardContent}
    </Modal>
  )
}
