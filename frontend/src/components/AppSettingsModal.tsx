import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  HardDrive,
  Heart,
  Info,
  Keyboard,
  Loader2,
  Lock,
  LockOpen,
  Minus,
  Monitor,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Ruler,
  Settings,
  Sun,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react'
import { api, type BackupsListResponse, type StorageStatusResponse, type ThemePreference } from '../api/client'
import brandIcon from '../assets/brand-icon.png'
import { SUPPORTED_LANGUAGES, useI18n } from '../i18n/context'
import type { Lang } from '../i18n/translations'
import { useTheme } from '../theme/context'
import { useUnits } from '../units/context'
import type { DistanceUnit, EnergyUnit, LengthSystem, TempUnit, VolumeUnit, WeightUnit } from '../utils/units'
import {
  DEFAULT_GITHUB_URL,
  DEFAULT_LICENSE_URL,
  DEFAULT_PRIVACY_URL,
  DEFAULT_PRIVACY_URL_RU,
  DEFAULT_SUPPORT_URL,
  DEFAULT_WEBSITE_URL,
  checkForUpdate,
  getDesktopAppInfo,
  getUiZoom,
  installUpdate,
  isTauri,
  openDataFolder,
  openExternalUrl,
  openThirdPartyLicenses,
  setWindowMode,
  setWindowTheme,
  subscribeUpdateProgress,
  subscribeZoomChanged,
  zoomIn,
  zoomOut,
  zoomReset,
  type DesktopAppInfo,
  type UpdateCheckResult,
  type UpdateProgressEvent,
} from '../utils/platform'
import { Alert, Badge, Button, FOCUS_RING_CLS, Modal, SegmentedControl, Select } from './ui'
import { SafeMarkdown } from './ui/SafeMarkdown'

export type AppSettingsTab = 'interface' | 'folders' | 'shortcuts' | 'about'

type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'relaunching'
  | 'error'

interface AppSettingsModalProps {
  open: boolean
  activeTab: AppSettingsTab
  onTabChange: (tab: AppSettingsTab) => void
  isAppleOs: boolean
  onClose: () => void
  onDataRestored?: () => void
  updateCheckTrigger?: number
}

const MIN_ZOOM = 0.7
const MAX_ZOOM = 1.6

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB'
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function AppSettingsModal({
  open,
  activeTab,
  onTabChange,
  isAppleOs,
  onClose,
  onDataRestored,
  updateCheckTrigger = 0,
}: AppSettingsModalProps) {
  const { lang, setLang, t } = useI18n()
  const { themePreference, setThemePreference } = useTheme()
  const { units, setPreset, setDimension, resetAllOverrides } = useUnits()
  const [info, setInfo] = useState<DesktopAppInfo | null>(null)
  const [zoom, setZoom] = useState<number>(1)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState<'data' | 'backups' | 'config' | null>(null)
  const [backupsData, setBackupsData] = useState<BackupsListResponse | null>(null)
  const [backupsLoading, setBackupsLoading] = useState(false)
  const [creatingBackup, setCreatingBackup] = useState(false)
  const [restoringFilename, setRestoringFilename] = useState<string | null>(null)
  const [confirmRestoreFilename, setConfirmRestoreFilename] = useState<string | null>(null)
  const [deletingFilename, setDeletingFilename] = useState<string | null>(null)
  const [backupStatus, setBackupStatus] = useState<{
    kind: 'created' | 'restored'
    filename: string
    safety?: string | null
    encrypted?: boolean
  } | null>(null)
  const [backupErrorMsg, setBackupErrorMsg] = useState<string | null>(null)
  const [backupPassword, setBackupPassword] = useState('')
  const [restorePassword, setRestorePassword] = useState('')
  const [storageStatus, setStorageStatus] = useState<StorageStatusResponse | null>(null)
  const [confirmResetOpen, setConfirmResetOpen] = useState(false)
  const [includeSyncedConfigs, setIncludeSyncedConfigs] = useState(false)
  const [includeBackups, setIncludeBackups] = useState(false)
  const [resettingData, setResettingData] = useState(false)
  const [resetErrorMsg, setResetErrorMsg] = useState<string | null>(null)
  const [updatePhase, setUpdatePhase] = useState<UpdatePhase>('idle')
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null)
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressEvent | null>(null)
  const [updateError, setUpdateError] = useState<string | null>(null)
  const handledUpdateTriggerRef = useRef(0)
  const copyTimerRef = useRef<number | null>(null)
  const backupPasswordInputRef = useRef<HTMLInputElement | null>(null)
  const inTauri = isTauri()
  const updateBusy =
    updatePhase === 'downloading' || updatePhase === 'installing' || updatePhase === 'relaunching'

  const handleCheckUpdates = async () => {
    if (!inTauri || updatePhase === 'checking' || updateBusy) return
    setUpdatePhase('checking')
    setUpdateError(null)
    setUpdateProgress(null)
    try {
      const res = await checkForUpdate()
      if (!res) {
        setUpdatePhase('idle')
        return
      }
      setUpdateResult(res)
      setUpdatePhase(res.status === 'available' ? 'available' : 'up_to_date')
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err))
      setUpdatePhase('error')
    }
  }

  const handleInstallUpdate = async () => {
    if (!inTauri || updateBusy) return
    setUpdateError(null)
    setUpdateProgress({ phase: 'downloading', downloaded: 0, total: null })
    setUpdatePhase('downloading')
    try {
      await installUpdate()
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : String(err))
      setUpdatePhase('error')
    }
  }

  useEffect(() => {
    if (!open || !inTauri) return
    let active = true
    let cleanup: (() => void) | null = null
    void subscribeUpdateProgress((ev) => {
      if (!active) return
      setUpdateProgress(ev)
      setUpdatePhase(ev.phase)
    }).then((unlisten) => {
      if (active) cleanup = unlisten
      else unlisten()
    })
    return () => {
      active = false
      cleanup?.()
    }
  }, [open, inTauri])

  useEffect(() => {
    if (
      open &&
      activeTab === 'about' &&
      inTauri &&
      updateCheckTrigger > handledUpdateTriggerRef.current
    ) {
      handledUpdateTriggerRef.current = updateCheckTrigger
      void handleCheckUpdates()
    }
  }, [open, activeTab, inTauri, updateCheckTrigger])

  useEffect(() => {
    if (!open) return
    setErrorMsg(null)
    let active = true
    void getDesktopAppInfo()
      .then((res) => {
        if (active) setInfo(res)
      })
      .catch(() => {
        // ignore fallback defaults
      })
    if (inTauri) {
      void getUiZoom()
        .then((val) => {
          if (active && typeof val === 'number' && Number.isFinite(val)) {
            setZoom(val)
          }
        })
        .catch(() => {})
    }
    return () => {
      active = false
    }
  }, [open, inTauri])

  useEffect(() => {
    if (!open || !inTauri) return
    let cleanup: (() => void) | null = null
    let mounted = true
    void subscribeZoomChanged((next) => {
      if (mounted) setZoom(next)
    }).then((unlisten) => {
      if (mounted) cleanup = unlisten
      else unlisten()
    })
    return () => {
      mounted = false
      cleanup?.()
    }
  }, [open, inTauri])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  const loadBackups = async () => {
    setBackupsLoading(true)
    setBackupErrorMsg(null)
    try {
      const res = await api.getBackups()
      setBackupsData(res)
    } catch (err) {
      setBackupErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBackupsLoading(false)
    }
  }

  useEffect(() => {
    if (!open || activeTab !== 'folders') return
    setBackupStatus(null)
    setBackupErrorMsg(null)
    setConfirmRestoreFilename(null)
    setBackupPassword('')
    setRestorePassword('')
    void loadBackups()
    void api
      .getStorageConfig()
      .then((res) => setStorageStatus(res))
      .catch(() => {})
  }, [open, activeTab])

  const hasSyncedFolder = Boolean(storageStatus && storageStatus.mode !== 'local')
  const backupsCount = backupsData?.backups.length ?? 0
  const hasBackups = backupsCount > 0

  const handleConfirmResetAllData = async () => {
    setResettingData(true)
    setResetErrorMsg(null)
    try {
      await api.resetAllData({
        includeSyncedConfigs: hasSyncedFolder && includeSyncedConfigs,
        includeBackups: hasBackups && includeBackups,
      })
      try {
        window.localStorage.clear()
      } catch {
        // ignore storage errors
      }
      if (inTauri) {
        await zoomReset().catch(() => {})
        await setWindowTheme('system').catch(() => {})
        await setWindowMode('hidden').catch(() => {})
        await new Promise((resolve) => window.setTimeout(resolve, 120))
      }
      window.location.reload()
    } catch (err) {
      setResetErrorMsg(err instanceof Error ? err.message : String(err))
      setResettingData(false)
    }
  }

  const handleCreateBackup = async () => {
    const trimmed = backupPassword.trim()
    if (trimmed.length < 8) {
      setBackupErrorMsg(t('backupsPasswordTooShort'))
      window.requestAnimationFrame(() => {
        backupPasswordInputRef.current?.focus()
      })
      return
    }
    setCreatingBackup(true)
    setBackupStatus(null)
    setBackupErrorMsg(null)
    setConfirmRestoreFilename(null)
    setRestorePassword('')
    try {
      const res = await api.createBackup(trimmed)
      setBackupPassword('')
      setBackupsData((prev) =>
        prev ? { ...prev, backups: res.backups } : prev,
      )
      setBackupStatus({
        kind: 'created',
        filename: res.backup.filename,
        encrypted: Boolean(res.backup.encrypted),
      })
      await loadBackups()
    } catch (err) {
      setBackupErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setCreatingBackup(false)
    }
  }

  const handleRestoreBackup = async (filename: string, encrypted = false) => {
    const trimmed = restorePassword.trim()
    if (encrypted && !trimmed) {
      setBackupErrorMsg(t('backupsRestorePasswordPlaceholder'))
      return
    }
    setRestoringFilename(filename)
    setBackupStatus(null)
    setBackupErrorMsg(null)
    try {
      const res = await api.restoreBackup(filename, encrypted ? trimmed : undefined)
      setConfirmRestoreFilename(null)
      setRestorePassword('')
      setBackupStatus({
        kind: 'restored',
        filename,
        safety: res.safety_backup,
      })
      await loadBackups()
      void api
        .getStorageConfig()
        .then((st) => setStorageStatus(st))
        .catch(() => {})
      onDataRestored?.()
    } catch (err) {
      setBackupErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setRestoringFilename(null)
    }
  }

  const handleDeleteBackup = async (filename: string) => {
    setDeletingFilename(filename)
    setBackupStatus(null)
    setBackupErrorMsg(null)
    if (confirmRestoreFilename === filename) {
      setConfirmRestoreFilename(null)
    }
    try {
      await api.deleteBackup(filename)
      await loadBackups()
    } catch (err) {
      setBackupErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setDeletingFilename(null)
    }
  }

  const modKey = isAppleOs ? '⌘' : 'Ctrl+'
  const themeShortcut = isAppleOs ? '⌘⇧L' : 'Ctrl+Shift+L'
  const zoomPct = Math.round(zoom * 100)
  const version = info?.version ?? '2.0.1'
  const githubUrl = info?.githubUrl ?? DEFAULT_GITHUB_URL

  const handleOpenFolder = async (subfolder?: 'backups' | 'config') => {
    setErrorMsg(null)
    try {
      await openDataFolder(subfolder)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const handleCopyPath = async (key: 'data' | 'backups' | 'config', value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedKey(key)
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey(null)
        copyTimerRef.current = null
      }, 1500)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const handleOpenThirdPartyLicenses = async () => {
    setErrorMsg(null)
    try {
      await openThirdPartyLicenses()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const handleZoomStep = async (action: 'in' | 'out' | 'reset') => {
    try {
      const next =
        action === 'in'
          ? await zoomIn()
          : action === 'out'
            ? await zoomOut()
            : await zoomReset()
      if (typeof next === 'number' && Number.isFinite(next)) {
        setZoom(next)
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    }
  }

  const folderRows: {
    key: 'data' | 'backups' | 'config'
    label: string
    path: string
    openLabel: string
    subfolder?: 'backups' | 'config'
    accent: string
  }[] = info
    ? [
        {
          key: 'data',
          label: t('aboutDataFolder'),
          path: info.dataDir,
          openLabel: t('aboutOpenFolder'),
          accent: 'text-orange-400',
        },
        ...(info.configDir
          ? [
              {
                key: 'config' as const,
                label: hasSyncedFolder ? t('aboutLocalDeviceConfigFolder') : t('aboutConfigFolder'),
                path: info.configDir,
                openLabel: t('aboutOpenFolder'),
                subfolder: 'config' as const,
                accent: 'text-sky-400',
              },
            ]
          : []),
        {
          key: 'backups',
          label: t('aboutBackupsFolder'),
          path: info.backupsDir,
          openLabel: t('aboutOpenBackups'),
          subfolder: 'backups',
          accent: 'text-emerald-400',
        },
      ]
    : []

  const shortcutGroups: {
    title: string
    items: { label: string; keys: string }[]
  }[] = [
    {
      title: t('shortcutsGroupNavigation'),
      items: [
        { label: t('aboutShortcutViews'), keys: '1 - 7' },
        { label: t('aboutShortcutMetrics'), keys: `${modKey}B` },
        { label: t('shortcutMetricsTree'), keys: '↑ ↓ ← → / Enter' },
        { label: t('shortcutSearchMetrics'), keys: '/' },
      ],
    },
    {
      title: t('shortcutsGroupSummary'),
      items: [
        { label: t('shortcutSummaryEdit'), keys: `${modKey}E` },
        { label: t('shortcutSummarySwitchPreset'), keys: '[ / ]' },
      ],
    },
    {
      title: t('shortcutsGroupMetrics'),
      items: [
        { label: t('shortcutMetricRanges'), keys: 'D · W · M · Y · A' },
        { label: t('shortcutMetricRangeStep'), keys: '[ / ]' },
        { label: t('shortcutMetricInfo'), keys: 'I' },
      ],
    },
    {
      title: t('shortcutsGroupJournal'),
      items: [
        { label: t('shortcutJournalNotes'), keys: `${modKey}N` },
        { label: t('shortcutJournalBold'), keys: `${modKey}B` },
        { label: t('shortcutJournalItalic'), keys: `${modKey}I` },
      ],
    },
    {
      title: t('shortcutsGroupSystem'),
      items: [
        { label: t('aboutShortcutAi'), keys: `${modKey}K` },
        { label: t('shortcutAppSettings'), keys: `${modKey},` },
        { label: t('shortcutHelpOverlay'), keys: '?' },
        { label: t('aboutShortcutLang'), keys: `${modKey}T` },
        { label: t('aboutShortcutTheme'), keys: themeShortcut },
        ...(inTauri ? [{ label: t('aboutShortcutZoom'), keys: `${modKey}+ / − / 0` }] : []),
        { label: t('shortcutCloseDialog'), keys: 'Esc' },
      ],
    },
  ]

  return (
    <>
    <Modal
      open={open}
      onClose={() => {
        if (!updateBusy) onClose()
      }}
      ariaLabel={t('appSettings')}
      maxWidthClass="max-w-[680px]"
      closeOnBackdrop={!confirmResetOpen && !updateBusy}
      closeOnEscape={!confirmResetOpen && !updateBusy}
      className="p-5"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3 border-b border-subtle/80 pb-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-control bg-surface-subtle/80 text-orange-400">
            <Settings className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-primary">
              {t('appSettings')}
            </h2>
            <p className="text-[11px] text-secondary">{t('appSettingsSubtitle')}</p>
          </div>
        </div>
        <button
          type="button"
          disabled={updateBusy}
          onClick={onClose}
          aria-label={t('aboutClose')}
          className={`rounded-control p-1 text-secondary transition hover:bg-surface-subtle hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_RING_CLS}`}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Tabs */}
      <div className="mt-3.5">
        <SegmentedControl<AppSettingsTab>
          ariaLabel={t('appSettings')}
          size="lg"
          fullWidth
          value={activeTab}
          onChange={onTabChange}
          options={[
            {
              value: 'interface',
              label: t('appSettingsTabInterface'),
              icon: <Palette className="h-3.5 w-3.5 text-orange-400" />,
            },
            {
              value: 'folders',
              label: t('appSettingsTabFolders'),
              icon: <FolderOpen className="h-3.5 w-3.5 text-emerald-400" />,
            },
            {
              value: 'shortcuts',
              label: t('appSettingsTabShortcuts'),
              icon: <Keyboard className="h-3.5 w-3.5 text-sky-400" />,
            },
            {
              value: 'about',
              label: t('appSettingsTabAbout'),
              icon: <Info className="h-3.5 w-3.5 text-amber-400" />,
            },
          ]}
        />
      </div>

      {/* Tab Body */}
      <div className="mt-4 flex max-h-[calc(100vh-12rem)] flex-col gap-3 overflow-x-hidden overflow-y-auto">
        {activeTab === 'interface' && (
          <>
            {/* Language */}
            <div className="flex items-center justify-between gap-4 rounded-panel border border-subtle/80 bg-surface-canvas/60 p-3.5">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-sky-500/15 text-sky-400">
                  <Globe className="h-4 w-4" />
                </div>
                <div className="min-w-0 text-xs font-medium text-body">{t('interfaceLanguage')}</div>
              </div>
              <Select
                aria-label={t('interfaceLanguage')}
                size="md"
                wrapperClassName="min-w-[132px] shrink-0"
                value={lang}
                onChange={(e) => setLang(e.target.value as Lang)}
              >
                {SUPPORTED_LANGUAGES.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.label}
                  </option>
                ))}
              </Select>
            </div>

            {/* Theme */}
            <div className="flex items-center justify-between gap-4 rounded-panel border border-subtle/80 bg-surface-canvas/60 p-3.5">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-orange-500/15 text-orange-400">
                  {themePreference === 'system' ? (
                    <Monitor className="h-4 w-4" />
                  ) : themePreference === 'light' ? (
                    <Sun className="h-4 w-4" />
                  ) : (
                    <Moon className="h-4 w-4" />
                  )}
                </div>
                <div className="min-w-0 text-xs font-medium text-body">{t('interfaceTheme')}</div>
              </div>
              <SegmentedControl<ThemePreference>
                ariaLabel={t('interfaceTheme')}
                size="md"
                className="shrink-0"
                value={themePreference}
                onChange={setThemePreference}
                options={[
                  {
                    value: 'system',
                    title: t('themeSystem'),
                    ariaLabel: t('themeSystem'),
                    icon: <Monitor className="h-4 w-4" />,
                  },
                  {
                    value: 'light',
                    title: t('themeLight'),
                    ariaLabel: t('themeLight'),
                    icon: <Sun className="h-4 w-4" />,
                  },
                  {
                    value: 'dark',
                    title: t('themeDark'),
                    ariaLabel: t('themeDark'),
                    icon: <Moon className="h-4 w-4" />,
                  },
                ]}
              />
            </div>

            {/* UI Scale */}
            {inTauri && (
              <div className="flex items-center justify-between gap-4 rounded-panel border border-subtle/80 bg-surface-canvas/60 p-3.5">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-violet-500/15 text-violet-400">
                    <ZoomIn className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 text-xs font-medium text-body">{t('interfaceScale')}</div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <div className="inline-flex h-[34px] items-center gap-0.5 rounded-control border border-subtle/70 bg-[var(--color-segment-track)] p-0.5">
                    <button
                      type="button"
                      onClick={() => void handleZoomStep('out')}
                      disabled={zoom <= MIN_ZOOM + 0.01}
                      aria-label={t('zoomOutLabel')}
                      title={t('zoomOutLabel')}
                      className={`flex h-7 w-7 items-center justify-center rounded-control-sm text-body-muted transition hover:bg-surface-subtle hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_RING_CLS}`}
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="min-w-[48px] text-center text-xs font-medium tabular-nums text-body">
                      {zoomPct}%
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleZoomStep('in')}
                      disabled={zoom >= MAX_ZOOM - 0.01}
                      aria-label={t('zoomInLabel')}
                      title={t('zoomInLabel')}
                      className={`flex h-7 w-7 items-center justify-center rounded-control-sm text-body-muted transition hover:bg-surface-subtle hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_RING_CLS}`}
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <Button
                    variant="secondary"
                    size="md"
                    onClick={() => void handleZoomStep('reset')}
                    disabled={Math.abs(zoom - 1) < 0.01}
                    title={t('zoomResetLabel')}
                    className="h-[34px] gap-1 px-2.5"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>100%</span>
                  </Button>
                </div>
              </div>
            )}

            {/* Display Units */}
            <div className="space-y-3 rounded-panel border border-subtle/80 bg-surface-canvas/60 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-emerald-500/15 text-emerald-400">
                    <Ruler className="h-4 w-4" />
                  </div>
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="text-xs font-medium text-body">{t('unitsTitle')}</span>
                    {units.preset === 'custom' && (
                      <Badge tone="neutral">{t('unitsPresetCustom')}</Badge>
                    )}
                  </div>
                </div>
                <SegmentedControl<'metric' | 'imperial'>
                  ariaLabel={t('unitsTitle')}
                  size="md"
                  className="shrink-0"
                  value={units.preset === 'imperial' ? 'imperial' : 'metric'}
                  onChange={setPreset}
                  options={[
                    { value: 'metric', label: t('unitsPresetMetric') },
                    { value: 'imperial', label: t('unitsPresetImperial') },
                  ]}
                />
              </div>

              <div className="grid grid-cols-1 gap-2.5 border-t border-subtle/80 pt-3 sm:grid-cols-2">
                <div className="flex items-center justify-between gap-2 rounded-control border border-subtle/70 bg-surface-card/70 px-2.5 py-2">
                  <span className="text-[11.5px] font-medium text-body-muted">{t('unitsDimTemperature')}</span>
                  <SegmentedControl<TempUnit>
                    ariaLabel={t('unitsDimTemperature')}
                    size="sm"
                    value={units.temperature}
                    onChange={(v) => setDimension('temperature', v)}
                    options={[
                      { value: '°C', label: '°C' },
                      { value: '°F', label: '°F' },
                    ]}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 rounded-control border border-subtle/70 bg-surface-card/70 px-2.5 py-2">
                  <span className="text-[11.5px] font-medium text-body-muted">{t('unitsDimDistance')}</span>
                  <SegmentedControl<DistanceUnit>
                    ariaLabel={t('unitsDimDistance')}
                    size="sm"
                    value={units.distance}
                    onChange={(v) => setDimension('distance', v)}
                    options={[
                      { value: 'km', label: lang === 'ru' ? 'км' : 'km' },
                      { value: 'mi', label: lang === 'ru' ? 'миль' : 'mi' },
                    ]}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 rounded-control border border-subtle/70 bg-surface-card/70 px-2.5 py-2">
                  <span className="text-[11.5px] font-medium text-body-muted">{t('unitsDimWeight')}</span>
                  <SegmentedControl<WeightUnit>
                    ariaLabel={t('unitsDimWeight')}
                    size="sm"
                    value={units.weight}
                    onChange={(v) => setDimension('weight', v)}
                    options={[
                      { value: 'kg', label: lang === 'ru' ? 'кг' : 'kg' },
                      { value: 'lb', label: lang === 'ru' ? 'фунт' : 'lb' },
                      { value: 'st', label: lang === 'ru' ? 'ст' : 'st' },
                    ]}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 rounded-control border border-subtle/70 bg-surface-card/70 px-2.5 py-2">
                  <span className="text-[11.5px] font-medium text-body-muted">{t('unitsDimLength')}</span>
                  <SegmentedControl<LengthSystem>
                    ariaLabel={t('unitsDimLength')}
                    size="sm"
                    value={units.length}
                    onChange={(v) => setDimension('length', v)}
                    options={[
                      { value: 'metric', label: lang === 'ru' ? 'см/м' : 'cm/m' },
                      { value: 'imperial', label: lang === 'ru' ? 'фт/дюйм' : 'ft/in' },
                    ]}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 rounded-control border border-subtle/70 bg-surface-card/70 px-2.5 py-2">
                  <span className="text-[11.5px] font-medium text-body-muted">{t('unitsDimEnergy')}</span>
                  <SegmentedControl<EnergyUnit>
                    ariaLabel={t('unitsDimEnergy')}
                    size="sm"
                    value={units.energy}
                    onChange={(v) => setDimension('energy', v)}
                    options={[
                      { value: 'kcal', label: lang === 'ru' ? 'ккал' : 'kcal' },
                      { value: 'kJ', label: lang === 'ru' ? 'кДж' : 'kJ' },
                    ]}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 rounded-control border border-subtle/70 bg-surface-card/70 px-2.5 py-2">
                  <span className="text-[11.5px] font-medium text-body-muted">{t('unitsDimVolume')}</span>
                  <SegmentedControl<VolumeUnit>
                    ariaLabel={t('unitsDimVolume')}
                    size="sm"
                    value={units.volume}
                    onChange={(v) => setDimension('volume', v)}
                    options={[
                      { value: 'mL', label: lang === 'ru' ? 'мл' : 'mL' },
                      { value: 'L', label: lang === 'ru' ? 'л' : 'L' },
                      { value: 'fl_oz', label: lang === 'ru' ? 'унц' : 'fl oz' },
                    ]}
                  />
                </div>
              </div>

              {Object.keys(units.metric_overrides).length > 0 && (
                <div className="flex items-center justify-between gap-2 border-t border-subtle/80 pt-2.5 text-[11px] text-secondary">
                  <span>
                    {t('unitsOverridesCount')}{' '}
                    <span className="font-semibold tabular-nums text-body">
                      {Object.keys(units.metric_overrides).length}
                    </span>
                  </span>
                  <Button variant="secondary" size="sm" onClick={resetAllOverrides}>
                    <RotateCcw className="h-3 w-3" />
                    <span>{t('unitsResetOverrides')}</span>
                  </Button>
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === 'folders' && (
          <>
            {inTauri && info ? (
              <div className="w-full min-w-0 space-y-3">
                {folderRows.map((row) => {
                  const isCopied = copiedKey === row.key
                  return (
                    <div
                      key={row.key}
                      className="rounded-panel border border-subtle/80 bg-surface-canvas/60 p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-body-muted">
                          {row.key === 'data' && <HardDrive className="h-3.5 w-3.5 text-orange-400" />}
                          {row.key === 'config' && <Settings className="h-3.5 w-3.5 text-sky-400" />}
                          {row.key === 'backups' && <FolderOpen className="h-3.5 w-3.5 text-emerald-400" />}
                          <span>{row.label}</span>
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleOpenFolder(row.subfolder)}
                          className={lang === 'ru' ? 'min-w-[160px]' : 'min-w-[140px]'}
                        >
                          <FolderOpen className={`h-3 w-3 ${row.accent}`} />
                          <span>{row.openLabel}</span>
                        </Button>
                      </div>
                      <div className="mt-1.5 flex items-center gap-1.5 rounded-control-sm border border-subtle/60 bg-surface-card/70 py-1 pr-1 pl-2.5">
                        <div
                          className="min-w-0 flex-1 overflow-x-auto py-0.5 font-mono text-[11px] whitespace-nowrap text-body-muted select-all"
                          title={row.path}
                        >
                          {row.path}
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopyPath(row.key, row.path)}
                          title={isCopied ? t('aboutCopied') : t('aboutCopyPath')}
                          aria-label={isCopied ? t('aboutCopied') : t('aboutCopyPath')}
                          className={`inline-flex shrink-0 items-center justify-center rounded-control-sm border border-transparent p-1 text-secondary transition hover:border-strong hover:bg-surface-subtle hover:text-primary ${FOCUS_RING_CLS}`}
                        >
                          {isCopied ? (
                            <Check className="h-3 w-3 text-emerald-400" />
                          ) : (
                            <Copy className="h-3 w-3 text-secondary" />
                          )}
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="rounded-panel border border-subtle/80 bg-surface-canvas/60 p-3.5 text-xs leading-relaxed text-secondary">
                {t('foldersWebModeHint')}
              </div>
            )}

            {/* Manual Full Backups (DB + All Configs) */}
            <div className="w-full min-w-0 rounded-panel border border-subtle/80 bg-surface-canvas/60 p-3.5">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Database className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                  <span className="text-[11.5px] font-semibold text-body">
                    {t('backupsSectionTitle')}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-secondary">
                  {backupsData
                    ? (() => {
                        const [before, after = ''] = t('backupsSectionSubtitleWithSize').split('{size}')
                        return (
                          <>
                            {before}
                            <span className="rounded-control-sm bg-surface-subtle/80 px-1.5 py-0.5 text-[11px] tabular-nums text-body">
                              {t('backupsCurrentSizePrefix')}: {formatBytes(backupsData.db_size_bytes)}
                            </span>
                            {after}
                          </>
                        )
                      })()
                    : t('backupsSectionSubtitle')}
                </p>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <Lock className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                  <input
                    ref={backupPasswordInputRef}
                    type="password"
                    value={backupPassword}
                    autoComplete="new-password"
                    disabled={creatingBackup || restoringFilename !== null}
                    onChange={(e) => setBackupPassword(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        void handleCreateBackup()
                      }
                    }}
                    placeholder={t('backupsPasswordPlaceholder')}
                    aria-label={t('backupsPasswordPlaceholder')}
                    className="h-8 w-full rounded-control border border-subtle bg-surface-canvas pr-2.5 pl-8 text-xs text-primary placeholder-muted focus:border-focus focus:outline-none disabled:opacity-50"
                  />
                </div>
                <Button
                  variant="primary"
                  size="md"
                  disabled={creatingBackup || restoringFilename !== null || backupPassword.trim().length < 8}
                  onClick={() => void handleCreateBackup()}
                >
                  {creatingBackup ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  <span>{creatingBackup ? t('backupsCreatingBtn') : t('backupsCreateBtn')}</span>
                </Button>
              </div>

              {backupPassword.trim().length > 0 &&
                (backupPassword.trim().length < 8 ? (
                  <div className="mt-2 flex items-center gap-1.5 px-0.5 text-[11px] text-amber-300">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    <span>{t('backupsPasswordTooShort')}</span>
                  </div>
                ) : (
                  <div className="mt-2 flex items-center gap-1.5 px-0.5 text-[11px] text-emerald-300">
                    <Lock className="h-3 w-3 shrink-0" />
                    <span>{t('backupsEncryptedReadyHint')}</span>
                  </div>
                ))}

              {backupStatus && (
                <Alert
                  tone="positive"
                  icon={<Check className="h-3.5 w-3.5 text-emerald-400" />}
                  className="mt-2.5 items-center"
                  action={
                    <button
                      type="button"
                      onClick={() => setBackupStatus(null)}
                      aria-label={t('aboutClose')}
                      className={`rounded-control p-1 text-secondary transition hover:bg-surface-subtle hover:text-primary ${FOCUS_RING_CLS}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  }
                >
                  <span className="block truncate">
                    {backupStatus.kind === 'created'
                      ? `${t('backupsCreatedMsg')} (${t('backupsCreatedEncryptedSuffix')}): ${backupStatus.filename}`
                      : `${t('backupsRestoredMsg')}: ${backupStatus.filename}${backupStatus.safety ? ` (${backupStatus.safety})` : ''}`}
                  </span>
                </Alert>
              )}

              {backupErrorMsg && (
                <Alert
                  tone="danger"
                  className="mt-2.5 items-center"
                  action={
                    <button
                      type="button"
                      onClick={() => setBackupErrorMsg(null)}
                      aria-label={t('aboutClose')}
                      className={`rounded-control p-1 text-secondary transition hover:bg-surface-subtle hover:text-primary ${FOCUS_RING_CLS}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  }
                >
                  {backupErrorMsg}
                </Alert>
              )}

              <div className="mt-2.5">
                {backupsLoading && !backupsData ? (
                  <div className="flex items-center justify-center py-4 text-[11px] text-secondary">
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  </div>
                ) : !backupsData || backupsData.backups.length === 0 ? (
                  <div className="rounded-control-sm border border-dashed border-subtle bg-surface-card/50 px-3 py-3 text-center text-[11px] text-secondary">
                    {t('backupsEmpty')}
                  </div>
                ) : (
                  <div className="max-h-[200px] space-y-1.5 overflow-y-auto">
                    {backupsData.backups.map((item) => {
                      const isConfirming = confirmRestoreFilename === item.filename
                      const isRestoring = restoringFilename === item.filename
                      const isDeleting = deletingFilename === item.filename
                      const busy = creatingBackup || restoringFilename !== null || deletingFilename !== null
                      const dt = new Date(item.created_at)
                      const dateStr = Number.isNaN(dt.getTime())
                        ? item.created_at
                        : dt.toLocaleString(lang === 'ru' ? 'ru-RU' : 'en-US', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                      const isEncrypted = Boolean(item.encrypted)
                      const isLegacyDb = item.kind === 'database'
                      return (
                        <div
                          key={item.filename}
                          className="flex flex-col gap-2 rounded-control-sm border border-subtle/70 bg-surface-card/70 px-2.5 py-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="truncate font-mono text-[11px] text-body"
                                  title={item.filename}
                                >
                                  {item.filename}
                                </span>
                              </div>
                              <div className="mt-0.5 flex items-center gap-2 text-[11px] text-secondary">
                                <span>{dateStr}</span>
                                <span>·</span>
                                <span className="tabular-nums">{formatBytes(item.size_bytes)}</span>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              {!isConfirming && (
                                <div className="mr-1.5 flex shrink-0 items-center">
                                  {isEncrypted && (
                                    <Badge tone="positive">
                                      <Lock className="h-2.5 w-2.5 shrink-0" />
                                      <span>{t('backupsEncryptedBadge')}</span>
                                    </Badge>
                                  )}
                                  {!isEncrypted && !isLegacyDb && (
                                    <Badge tone="caution">
                                      <LockOpen className="h-2.5 w-2.5 shrink-0" />
                                      <span>{t('backupsUnencryptedBadge')}</span>
                                    </Badge>
                                  )}
                                  {isLegacyDb && (
                                    <Badge tone="neutral">{t('backupsLegacyDbBadge')}</Badge>
                                  )}
                                </div>
                              )}
                              {isConfirming ? (
                                <>
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    disabled={isRestoring || (isEncrypted && !restorePassword.trim())}
                                    onClick={() => void handleRestoreBackup(item.filename, isEncrypted)}
                                  >
                                    {isRestoring ? (
                                      <Loader2 className="h-3 w-3 animate-spin text-amber-400" />
                                    ) : (
                                      <RotateCcw className="h-3 w-3 text-amber-400" />
                                    )}
                                    <span>
                                      {isRestoring ? t('backupsRestoringBtn') : t('backupsConfirmRestore')}
                                    </span>
                                  </Button>
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    disabled={isRestoring}
                                    onClick={() => {
                                      setConfirmRestoreFilename(null)
                                      setRestorePassword('')
                                    }}
                                  >
                                    {t('backupsCancelBtn')}
                                  </Button>
                                </>
                              ) : (
                                <>
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    disabled={busy}
                                    onClick={() => {
                                      setConfirmRestoreFilename(item.filename)
                                      setRestorePassword('')
                                      setBackupErrorMsg(null)
                                    }}
                                  >
                                    <RotateCcw className="h-3 w-3 text-orange-400" />
                                    <span>{t('backupsRestoreBtn')}</span>
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    iconOnly
                                    disabled={busy}
                                    onClick={() => void handleDeleteBackup(item.filename)}
                                    title={t('backupsDeleteTitle')}
                                    aria-label={t('backupsDeleteTitle')}
                                    className="hover:bg-rose-500/10 hover:text-rose-300"
                                  >
                                    {isDeleting ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      <Trash2 className="h-3.5 w-3.5" />
                                    )}
                                  </Button>
                                </>
                              )}
                            </div>
                          </div>

                          {isConfirming && isEncrypted && (
                            <div className="relative">
                              <Lock className="pointer-events-none absolute top-1/2 left-2.5 h-3 w-3 -translate-y-1/2 text-muted" />
                              <input
                                type="password"
                                autoFocus
                                value={restorePassword}
                                autoComplete="current-password"
                                disabled={isRestoring}
                                onChange={(e) => setRestorePassword(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && restorePassword.trim()) {
                                    e.preventDefault()
                                    void handleRestoreBackup(item.filename, true)
                                  }
                                }}
                                placeholder={t('backupsRestorePasswordPlaceholder')}
                                className="h-8 w-full rounded-control border border-subtle bg-surface-canvas pr-2.5 pl-8 text-xs text-primary placeholder-muted focus:border-focus focus:outline-none disabled:opacity-50"
                              />
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Danger Zone: Delete All Data */}
            <div className="w-full min-w-0 rounded-panel border border-rose-500/30 bg-rose-500/5 p-3.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-rose-300">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                    <span>{t('dangerZoneTitle')}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-secondary">{t('dangerZoneDesc')}</p>
                </div>
                <Button
                  variant="danger"
                  size="md"
                  onClick={() => {
                    setIncludeBackups(false)
                    setIncludeSyncedConfigs(false)
                    setResetErrorMsg(null)
                    setConfirmResetOpen(true)
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{t('dangerZoneBtn')}</span>
                </Button>
              </div>
            </div>
          </>
        )}

        {activeTab === 'shortcuts' && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {shortcutGroups.map((group) => (
              <div
                key={group.title}
                className="rounded-panel border border-subtle/80 bg-surface-canvas/60 p-3.5"
              >
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-secondary">
                  {group.title}
                </div>
                <div className="space-y-1.5 text-xs text-body-muted">
                  {group.items.map((item) => (
                    <div key={item.label} className="flex items-center justify-between gap-2">
                      <span className="truncate text-[11.5px] text-body-muted">{item.label}</span>
                      <kbd className="shrink-0 rounded-control-sm bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-body-muted">
                        {item.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'about' && (
          <>
            <div className="rounded-panel border border-subtle/80 bg-surface-canvas/60 p-3.5">
              <div className="flex items-center gap-3">
                <img
                  src={brandIcon}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                  className="h-11 w-11 shrink-0 select-none corbase-brand-glow"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <h3 className="text-sm font-semibold text-primary">Corbase</h3>
                  <Badge tone="neutral">
                    v{version}
                  </Badge>
                  <Badge tone="neutral">
                    AGPLv3
                  </Badge>
                  {info?.platform && info.platform !== 'web' && (
                    <Badge tone="neutral">{info.platform}</Badge>
                  )}
                </div>
              </div>

              <p className="mt-3.5 whitespace-pre-line text-xs leading-relaxed text-secondary">
                {t('aboutDesc')
                  .split(/\b(cor|base)\b/g)
                  .map((part, idx) =>
                    part === 'cor' || part === 'base' ? (
                      <span key={idx} className="font-semibold text-orange-400">
                        {part}
                      </span>
                    ) : (
                      part
                    ),
                  )}
              </p>

              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-subtle/80 pt-3.5">
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => void openExternalUrl(DEFAULT_WEBSITE_URL)}
                >
                  <Globe className="h-3.5 w-3.5 text-secondary" />
                  <span>{t('aboutWebsite')}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => void openExternalUrl(githubUrl)}
                >
                  <ExternalLink className="h-3.5 w-3.5 text-secondary" />
                  <span>{t('aboutGitHub')}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => void openExternalUrl(DEFAULT_SUPPORT_URL)}
                >
                  <Heart className="h-3.5 w-3.5 text-orange-400" />
                  <span>{t('aboutSupport')}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => void openExternalUrl(DEFAULT_LICENSE_URL)}
                >
                  <ExternalLink className="h-3.5 w-3.5 text-secondary" />
                  <span>{t('aboutLicense')}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => void handleOpenThirdPartyLicenses()}
                >
                  <FileText className="h-3.5 w-3.5 text-secondary" />
                  <span>{t('aboutThirdPartyLicenses')}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() =>
                    void openExternalUrl(lang === 'ru' ? DEFAULT_PRIVACY_URL_RU : DEFAULT_PRIVACY_URL)
                  }
                >
                  <Globe className="h-3.5 w-3.5 text-secondary" />
                  <span>{t('aboutPrivacyPolicy')}</span>
                </Button>
              </div>
            </div>

            <div className="space-y-2 rounded-panel border border-subtle/80 bg-surface-canvas/60 p-3.5 text-[11px] leading-relaxed text-secondary">
              <div className="font-semibold text-body">{t('aboutLegalNoticesTitle')}</div>
              <p>{t('aboutLegalCopyrightNotice')}</p>
              <p>{t('aboutMedicalDisclaimer')}</p>
              <p>{t('aboutTrademarksNotice')}</p>
            </div>

            {inTauri && (
              <div className="rounded-panel border border-subtle/80 bg-surface-canvas/60 p-3.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <Button
                    variant="secondary"
                    size="md"
                    disabled={updatePhase === 'checking' || updateBusy}
                    onClick={() => void handleCheckUpdates()}
                  >
                    {updatePhase === 'checking' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-orange-400" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5 text-orange-400" />
                    )}
                    <span>
                      {updatePhase === 'checking' ? t('updatesChecking') : t('updatesCheckBtn')}
                    </span>
                  </Button>
                </div>

                {updatePhase === 'up_to_date' && (
                  <Alert
                    tone="positive"
                    icon={<CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
                    className="mt-2.5"
                  >
                    <span>
                      {t('updatesUpToDate')} (v{version})
                    </span>
                  </Alert>
                )}

                {updatePhase === 'available' && updateResult && (
                  <div className="mt-2.5 rounded-panel border border-amber-500/30 bg-amber-500/10 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-medium text-amber-200">
                        <span>{t('updatesAvailable')}:</span>
                        <Badge tone="caution">
                          v{updateResult.latestVersion}
                        </Badge>
                      </div>
                      {updateResult.canAutoInstall ? (
                        <Button
                          variant="primary"
                          size="md"
                          onClick={() => void handleInstallUpdate()}
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>{t('updatesDownloadBtn')}</span>
                        </Button>
                      ) : (
                        <Button
                          variant="secondary"
                          size="md"
                          onClick={() => void openExternalUrl(updateResult.releaseUrl)}
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-amber-400" />
                          <span>{t('updatesOpenReleaseBtn')}</span>
                        </Button>
                      )}
                    </div>

                    {!updateResult.canAutoInstall && (
                      <p className="mt-2 text-[11px] leading-relaxed text-amber-200/80">
                        {updateResult.manualReason === 'linux_package'
                          ? t('updatesManualLinuxHint')
                          : t('updatesManualReadonlyHint')}
                      </p>
                    )}

                    {updateResult.releaseNotes && (
                      <div className="mt-2.5 border-t border-amber-500/20 pt-2">
                        <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-amber-200/80">
                          {t('updatesReleaseNotes')}
                        </div>
                        <div className="max-h-32 overflow-y-auto rounded-control-sm border border-subtle/80 bg-surface-canvas/70 px-2.5 py-2 text-[11px] leading-relaxed text-body-muted [&_a]:text-orange-400 [&_a]:underline [&_code]:rounded [&_code]:bg-surface-subtle [&_code]:px-1 [&_h1]:mb-1 [&_h1]:text-xs [&_h1]:font-semibold [&_h1]:text-primary [&_h2]:mb-1 [&_h2]:text-xs [&_h2]:font-semibold [&_h2]:text-primary [&_h3]:mb-0.5 [&_h3]:text-[11px] [&_h3]:font-semibold [&_h3]:text-body [&_li]:mb-0.5 [&_ol]:list-decimal [&_ol]:pl-4 [&_p]:mb-1 [&_p:last-child]:mb-0 [&_strong]:font-semibold [&_strong]:text-primary [&_ul]:list-disc [&_ul]:pl-4">
                          <SafeMarkdown>{updateResult.releaseNotes}</SafeMarkdown>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {updateBusy && (
                  <div className="mt-2.5 space-y-2 rounded-panel border border-subtle bg-surface-card p-3">
                    <div className="flex items-center justify-between gap-2 text-xs text-body">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-orange-400" />
                        <span>
                          {updatePhase === 'downloading'
                            ? t('updatesDownloading')
                            : updatePhase === 'installing'
                              ? t('updatesInstalling')
                              : t('updatesRelaunching')}
                        </span>
                      </span>
                      {updateProgress && updatePhase === 'downloading' && (
                        <span className="text-[11px] tabular-nums text-secondary">
                          {updateProgress.total && updateProgress.total > 0
                            ? `${Math.min(100, Math.round((updateProgress.downloaded / updateProgress.total) * 100))}% · ${formatBytes(updateProgress.downloaded)} / ${formatBytes(updateProgress.total)}`
                            : formatBytes(updateProgress.downloaded)}
                        </span>
                      )}
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-canvas">
                      <div
                        className="h-full rounded-full bg-orange-500 transition-[width] duration-150"
                        style={{
                          width:
                            updatePhase !== 'downloading'
                              ? '100%'
                              : updateProgress?.total && updateProgress.total > 0
                                ? `${Math.min(100, Math.round((updateProgress.downloaded / updateProgress.total) * 100))}%`
                                : '20%',
                        }}
                      />
                    </div>
                  </div>
                )}

                {updatePhase === 'error' && updateError && (
                  <Alert
                    tone="danger"
                    icon={<AlertTriangle className="h-3.5 w-3.5 text-rose-400" />}
                    className="mt-2.5"
                  >
                    <p>{updateError}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleCheckUpdates()}
                      >
                        <RefreshCw className="h-3 w-3 text-rose-400" />
                        <span>{t('updatesRetryBtn')}</span>
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          void openExternalUrl(
                            updateResult?.releaseUrl ?? `${githubUrl}/releases/latest`,
                          )
                        }
                      >
                        <ExternalLink className="h-3 w-3 text-secondary" />
                        <span>{t('updatesOpenReleasesFallback')}</span>
                      </Button>
                    </div>
                  </Alert>
                )}
              </div>
            )}
          </>
        )}

        {errorMsg && <Alert tone="danger">{errorMsg}</Alert>}
      </div>

      {/* Footer */}
      <div className="mt-4 flex items-center justify-end border-t border-subtle/80 pt-3">
        <Button
          variant="secondary"
          size="md"
          disabled={updateBusy}
          onClick={onClose}
        >
          {t('aboutClose')}
        </Button>
      </div>
    </Modal>

    <Modal
      open={confirmResetOpen}
      onClose={() => {
        if (!resettingData) setConfirmResetOpen(false)
      }}
      maxWidthClass="max-w-md"
      ariaLabel={t('resetModalTitle')}
      closeOnBackdrop={!resettingData}
      closeOnEscape={!resettingData}
      className="p-5"
    >
      <div className="flex items-center justify-between gap-3 border-b border-subtle/80 pb-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-rose-500/15 text-rose-400">
            <AlertTriangle className="h-4 w-4" />
          </div>
          <h3 className="text-sm font-semibold text-primary">{t('resetModalTitle')}</h3>
        </div>
        <button
          type="button"
          disabled={resettingData}
          onClick={() => setConfirmResetOpen(false)}
          aria-label={t('aboutClose')}
          className={`rounded-control p-1 text-secondary transition hover:bg-surface-subtle hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_RING_CLS}`}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-body-muted">{t('resetModalIntro')}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-secondary">
        <li>{t('resetItemDb')}</li>
        <li>{t('resetItemLocal')}</li>
        <li>{t('resetItemConfigs')}</li>
      </ul>

      <label
        className={`mt-4 flex items-start gap-2.5 rounded-panel border p-3 text-xs transition ${
          hasBackups
            ? includeBackups
              ? 'cursor-pointer border-rose-500/55 bg-surface-elevated text-body'
              : 'cursor-pointer border-subtle bg-surface-canvas/60 text-body hover:border-strong'
            : 'border-subtle bg-surface-canvas/60 text-secondary'
        }`}
      >
        <input
          type="checkbox"
          checked={hasBackups && includeBackups}
          disabled={!hasBackups || resettingData}
          onChange={(e) => setIncludeBackups(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-rose-500 disabled:opacity-50"
        />
        <div className="min-w-0 flex-1">
          <div className={hasBackups ? 'font-medium text-primary' : 'font-medium text-secondary'}>
            {t('resetIncludeBackupsLabel')}
            {hasBackups && (
              <span className="ml-1.5 text-[11px] tabular-nums text-secondary">({backupsCount})</span>
            )}
          </div>
          <div className={`mt-1 text-[11px] leading-relaxed ${hasBackups ? 'text-secondary' : 'text-muted'}`}>
            {hasBackups ? t('resetBackupsKeepHint') : t('resetNoBackupsHint')}
          </div>
        </div>
      </label>

      <label
        className={`mt-2.5 flex items-start gap-2.5 rounded-panel border p-3 text-xs transition ${
          hasSyncedFolder
            ? includeSyncedConfigs
              ? 'cursor-pointer border-rose-500/55 bg-surface-elevated text-body'
              : 'cursor-pointer border-subtle bg-surface-canvas/60 text-body hover:border-strong'
            : 'border-subtle bg-surface-canvas/60 text-secondary'
        }`}
      >
        <input
          type="checkbox"
          checked={hasSyncedFolder && includeSyncedConfigs}
          disabled={!hasSyncedFolder || resettingData}
          onChange={(e) => setIncludeSyncedConfigs(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-rose-500 disabled:opacity-50"
        />
        <div className="min-w-0 flex-1">
          <div className={hasSyncedFolder ? 'font-medium text-primary' : 'font-medium text-secondary'}>
            {t('resetIncludeSyncedLabel')}
          </div>
          {hasSyncedFolder ? (
            <div className="mt-1 text-[11px] leading-relaxed text-secondary">
              <span>{t('resetSyncedFolderHint')} </span>
              <span className="font-mono text-body">{storageStatus?.active_display_path}</span>
            </div>
          ) : (
            <div className="mt-1 text-[11px] text-muted">{t('resetLocalOnlyHint')}</div>
          )}
        </div>
      </label>

      {resetErrorMsg && (
        <Alert tone="danger" className="mt-3">
          {resetErrorMsg}
        </Alert>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        <Button
          variant="secondary"
          size="md"
          disabled={resettingData}
          onClick={() => setConfirmResetOpen(false)}
        >
          {t('backupsCancelBtn')}
        </Button>
        <Button
          variant="danger-solid"
          size="md"
          disabled={resettingData}
          onClick={() => void handleConfirmResetAllData()}
        >
          {resettingData ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Trash2 className="h-3.5 w-3.5" />
          )}
          <span>{resettingData ? t('resetDeletingBtn') : t('resetConfirmBtn')}</span>
        </Button>
      </div>
    </Modal>
    </>
  )
}
