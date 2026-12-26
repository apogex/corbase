import { useEffect, useRef, useState } from 'react'
import { FolderOpen, Info, Keyboard, Palette, Settings, X } from 'lucide-react'
import { api, type StorageStatusResponse } from '../api/client'
import { useI18n } from '../i18n/context'
import {
  DEFAULT_GITHUB_URL,
  checkForUpdate,
  getDesktopAppInfo,
  getUiZoom,
  installUpdate,
  isTauri,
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
import { AboutUpdatesTab, type UpdatePhase } from './settings/AboutUpdatesTab'
import { FoldersBackupsTab } from './settings/FoldersBackupsTab'
import { InterfaceTab } from './settings/InterfaceTab'
import { ResetDataModal } from './settings/ResetDataModal'
import { ShortcutsTab } from './settings/ShortcutsTab'
import { Alert, Button, FOCUS_RING_CLS, Modal, SegmentedControl } from './ui'

export type AppSettingsTab = 'interface' | 'folders' | 'shortcuts' | 'about'

interface AppSettingsModalProps {
  open: boolean
  activeTab: AppSettingsTab
  onTabChange: (tab: AppSettingsTab) => void
  isAppleOs: boolean
  onClose: () => void
  onDataRestored?: () => void
  updateCheckTrigger?: number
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
  const { t } = useI18n()
  const [info, setInfo] = useState<DesktopAppInfo | null>(null)
  const [zoom, setZoom] = useState<number>(1)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [storageStatus, setStorageStatus] = useState<StorageStatusResponse | null>(null)
  const [backupsCount, setBackupsCount] = useState<number>(0)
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

  const hasSyncedFolder = Boolean(storageStatus && storageStatus.mode !== 'local')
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

  const version = info?.version ?? '2.0.1'
  const githubUrl = info?.githubUrl ?? DEFAULT_GITHUB_URL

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
            <InterfaceTab
              inTauri={inTauri}
              zoom={zoom}
              onZoomStep={(action) => void handleZoomStep(action)}
            />
          )}

          {activeTab === 'folders' && (
            <FoldersBackupsTab
              inTauri={inTauri}
              info={info}
              hasSyncedFolder={hasSyncedFolder}
              onStorageStatusChange={setStorageStatus}
              onBackupsCountChange={setBackupsCount}
              onOpenResetModal={() => {
                setIncludeBackups(false)
                setIncludeSyncedConfigs(false)
                setResetErrorMsg(null)
                setConfirmResetOpen(true)
              }}
              onDataRestored={onDataRestored}
              onError={setErrorMsg}
            />
          )}

          {activeTab === 'shortcuts' && (
            <ShortcutsTab isAppleOs={isAppleOs} inTauri={inTauri} />
          )}

          {activeTab === 'about' && (
            <AboutUpdatesTab
              inTauri={inTauri}
              info={info}
              version={version}
              githubUrl={githubUrl}
              updatePhase={updatePhase}
              updateBusy={updateBusy}
              updateResult={updateResult}
              updateProgress={updateProgress}
              updateError={updateError}
              onCheckUpdates={() => void handleCheckUpdates()}
              onInstallUpdate={() => void handleInstallUpdate()}
              onError={setErrorMsg}
            />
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

      <ResetDataModal
        open={confirmResetOpen}
        hasBackups={hasBackups}
        backupsCount={backupsCount}
        includeBackups={includeBackups}
        onIncludeBackupsChange={setIncludeBackups}
        hasSyncedFolder={hasSyncedFolder}
        activeDisplayPath={storageStatus?.active_display_path}
        includeSyncedConfigs={includeSyncedConfigs}
        onIncludeSyncedConfigsChange={setIncludeSyncedConfigs}
        resettingData={resettingData}
        resetErrorMsg={resetErrorMsg}
        onClose={() => setConfirmResetOpen(false)}
        onConfirm={() => void handleConfirmResetAllData()}
      />
    </>
  )
}
