import { useEffect, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react'
import {
  AlertTriangle,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Download,
  ExternalLink,
  FileText,
  Folder,
  FolderDown,
  FolderOpen,
  FolderPlus,
  History,
  Laptop,
  Loader2,
  Lock,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react'
import {
  api,
  type IngestStatusResponse,
  type StorageBrowseResponse,
  type StoragePreviewResponse,
  type StorageStatusResponse,
} from '../api/client'
import { CorbaseSyncQrImage, CorbaseSyncQrModal } from '../components/CorbaseSyncQr'
import { Alert, Badge, Button, ChoiceCard, FOCUS_RING_CLS, Modal, Select } from '../components/ui'
import { useI18n } from '../i18n/context'
import { formatDate, formatDateTime } from '../utils/format'
import {
  CORBASE_SYNC_APP_STORE_URL,
  isTauri,
  openExternalUrl,
  selectDirectory,
  subscribeFileDrop,
} from '../utils/platform'

interface SyncPageProps {
  ingestStatus: IngestStatusResponse | null
  onIngested: () => void
  onOpenOnboarding?: () => void
}

interface ToggleSwitchProps {
  checked: boolean
  disabled?: boolean
  ariaLabel: string
  onToggle: () => void
}

function ToggleSwitch({ checked, disabled = false, ariaLabel, onToggle }: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onToggle}
      className={`relative h-5 w-[34px] shrink-0 rounded-full border transition-colors ${FOCUS_RING_CLS} disabled:cursor-not-allowed disabled:opacity-45 ${
        checked
          ? 'border-orange-500 bg-orange-500'
          : 'border-strong bg-[var(--color-segment-track)]'
      }`}
    >
      <span
        className={`pointer-events-none absolute top-[2px] left-[2px] h-3.5 w-3.5 rounded-full transition-transform ${
          checked ? 'translate-x-[14px] bg-[var(--color-on-accent)]' : 'translate-x-0 bg-ink-secondary'
        }`}
      />
    </button>
  )
}

const SYNCED_CONFIG_FILES = [
  'athlete.json',
  'preferences.json',
  'training_plan.json',
  'journal.json',
  'journal_tags.json',
] as const

export function SyncPage({ ingestStatus, onIngested, onOpenOnboarding }: SyncPageProps) {
  const { lang, t } = useI18n()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const filesPopoverRef = useRef<HTMLSpanElement | null>(null)

  const [liveStatus, setLiveStatus] = useState<IngestStatusResponse | null>(ingestStatus)
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [recomputing, setRecomputing] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [manualLegacyDetected, setManualLegacyDetected] = useState(false)

  const [inlineQrDismissed, setInlineQrDismissed] = useState(false)
  const [qrModalOpen, setQrModalOpen] = useState(false)
  const [recentOpen, setRecentOpen] = useState(false)

  const [scanning, setScanning] = useState(false)
  const [scanMsg, setScanMsg] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null)

  // Channel 1: iCloud Drive · Corbase Sync
  const [watchIcloud, setWatchIcloud] = useState(ingestStatus?.watch_icloud ?? false)
  const [savingIcloud, setSavingIcloud] = useState(false)

  // Channel 2: Custom folder
  const [watchCustomSync, setWatchCustomSync] = useState(ingestStatus?.watch_custom_folder ?? false)
  const [customSyncPath, setCustomSyncPath] = useState(ingestStatus?.custom_sync_path ?? '')
  const [customSyncDraft, setCustomSyncDraft] = useState(ingestStatus?.custom_sync_path ?? '')
  const [folderEditOpen, setFolderEditOpen] = useState(false)
  const [savingCustomSync, setSavingCustomSync] = useState(false)
  const [customSyncMsg, setCustomSyncMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  // Channel 3: Auto-import from Downloads
  const [dlEnabled, setDlEnabled] = useState(ingestStatus?.watch_downloads ?? true)
  const [savingDl, setSavingDl] = useState(false)
  const [dlMsg, setDlMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  // Manual Import XML options (collapsed by default)
  const [xmlOpen, setXmlOpen] = useState(false)
  const [xmlReplaceWin, setXmlReplaceWin] = useState(ingestStatus?.xml_replace_window ?? false)
  const [xmlWinDays, setXmlWinDays] = useState(ingestStatus?.xml_replace_window_days ?? 90)
  const [savingXmlCfg, setSavingXmlCfg] = useState(false)
  const [xmlMsg, setXmlMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const prevXmlRunningRef = useRef(Boolean(ingestStatus?.xml_reimport?.running))

  // Settings & Journal Storage
  const [storageStatus, setStorageStatus] = useState<StorageStatusResponse | null>(null)
  const [storageChoice, setStorageChoice] = useState<'local' | 'preset' | 'custom'>('local')
  const [customSelection, setCustomSelection] = useState<{
    mode: 'sync_root' | 'custom_root'
    subfolder: string
    customPath?: string
    displayPath: string
  } | null>(null)
  const [storageDirty, setStorageDirty] = useState(false)
  const [savingStorage, setSavingStorage] = useState(false)
  const [storageConflict, setStorageConflict] = useState<StoragePreviewResponse | null>(null)
  const [storageMsg, setStorageMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [dismissedStubsKey, setDismissedStubsKey] = useState<string | null>(null)
  const [filesPopOpen, setFilesPopOpen] = useState(false)

  // Web browse folder picker modal fallback
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerRoot, setPickerRoot] = useState<'sync_root' | 'custom_root'>('sync_root')
  const [browseData, setBrowseData] = useState<StorageBrowseResponse | null>(null)
  const [browseLoading, setBrowseLoading] = useState(false)
  const [browseError, setBrowseError] = useState<string | null>(null)
  const [showNewFolderForm, setShowNewFolderForm] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [creatingFolder, setCreatingFolder] = useState(false)

  useEffect(() => {
    setLiveStatus(ingestStatus)
  }, [ingestStatus])

  useEffect(() => {
    if (!liveStatus) return
    if (typeof liveStatus.watch_icloud === 'boolean') setWatchIcloud(liveStatus.watch_icloud)
    if (typeof liveStatus.watch_custom_folder === 'boolean') {
      setWatchCustomSync(liveStatus.watch_custom_folder)
    }
    if (typeof liveStatus.custom_sync_path === 'string' && !folderEditOpen) {
      setCustomSyncPath(liveStatus.custom_sync_path)
      setCustomSyncDraft(liveStatus.custom_sync_path)
    }
    if (typeof liveStatus.watch_downloads === 'boolean') {
      setDlEnabled(liveStatus.watch_downloads)
    }
    if (typeof liveStatus.xml_replace_window === 'boolean') {
      setXmlReplaceWin(liveStatus.xml_replace_window)
    }
    if (typeof liveStatus.xml_replace_window_days === 'number') {
      setXmlWinDays(liveStatus.xml_replace_window_days)
    }
  }, [liveStatus, folderEditOpen])

  useEffect(() => {
    let active = true
    void api
      .getIngestStatus()
      .then((res) => {
        if (active) setLiveStatus(res)
      })
      .catch(() => {})
    void api
      .getStorageConfig()
      .then((res) => {
        if (active) setStorageStatus(res)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!storageDirty && storageStatus) {
      if (storageStatus.mode === 'local') {
        setStorageChoice('local')
        setCustomSelection(null)
      } else if (storageStatus.mode === 'custom_root') {
        setStorageChoice('custom')
        setCustomSelection({
          mode: 'custom_root',
          subfolder: storageStatus.configs_subfolder,
          customPath: storageStatus.custom_path ?? undefined,
          displayPath: storageStatus.active_display_path,
        })
      } else if (storageStatus.configs_subfolder === storageStatus.default_configs_subfolder) {
        setStorageChoice('preset')
        setCustomSelection(null)
      } else {
        setStorageChoice('custom')
        setCustomSelection({
          mode: 'sync_root',
          subfolder: storageStatus.configs_subfolder,
          displayPath: storageStatus.active_display_path,
        })
      }
    }
  }, [storageStatus, storageDirty])

  useEffect(() => {
    const runningNow = Boolean(liveStatus?.xml_reimport?.running)
    if (prevXmlRunningRef.current && !runningNow) {
      onIngested()
    }
    prevXmlRunningRef.current = runningNow
  }, [liveStatus?.xml_reimport?.running, onIngested])

  useEffect(() => {
    if (!filesPopOpen) return
    const handleOutside = (e: MouseEvent) => {
      if (filesPopoverRef.current && !filesPopoverRef.current.contains(e.target as Node)) {
        setFilesPopOpen(false)
      }
    }
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilesPopOpen(false)
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleEsc)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleEsc)
    }
  }, [filesPopOpen])

  useEffect(() => {
    if (!scanMsg || scanMsg.kind === 'err') return
    const timer = window.setTimeout(() => setScanMsg(null), 6000)
    return () => window.clearTimeout(timer)
  }, [scanMsg])

  useEffect(() => {
    if (!message || message.kind === 'err') return
    const timer = window.setTimeout(() => setMessage(null), 6000)
    return () => window.clearTimeout(timer)
  }, [message])

  useEffect(() => {
    if (!storageMsg || storageMsg.kind === 'err') return
    const timer = window.setTimeout(() => setStorageMsg(null), 6000)
    return () => window.clearTimeout(timer)
  }, [storageMsg])

  const icloudStubsKey = storageStatus?.icloud_stubs?.length
    ? storageStatus.icloud_stubs.join('|')
    : ''

  const status = liveStatus ?? ingestStatus
  const inTauri = isTauri()

  const handleFile = async (file: File) => {
    setUploading(true)
    setMessage(null)
    try {
      const res = await api.uploadExport(file, {
        replace_window: xmlReplaceWin,
        replace_window_days: xmlWinDays,
      })
      if (res.ingest?.legacy_format === 'healthsave') {
        setManualLegacyDetected(true)
      }
      const st = String(res.ingest?.status ?? 'success')
      const ins = Number(res.ingest?.rows_inserted ?? 0)
      setMessage({
        kind: 'ok',
        text:
          st === 'started'
            ? `"${file.name}" - ${t('xmlUploadStarted')}`
            : st === 'skipped'
              ? `"${file.name}" - ${t('syncV2StatusSkip')}`
              : `"${file.name}" (+${ins.toLocaleString()} ${t('rowsSuffix')})`,
      })
      onIngested()
      const fresh = await api.getIngestStatus().catch(() => null)
      if (fresh) setLiveStatus(fresh)
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Upload failed' })
    } finally {
      setUploading(false)
    }
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    const f = e.dataTransfer.files?.[0]
    if (f) void handleFile(f)
  }

  const handleNativePaths = async (paths: string[]) => {
    if (uploadingRef.current || paths.length === 0) return
    const supported = paths.filter((p) => /\.(csv|zip|xml)$/i.test(p.trim()))
    if (supported.length === 0) {
      setMessage({ kind: 'err', text: t('unsupportedDropFormat') })
      return
    }

    setUploading(true)
    setMessage(null)
    let totalInserted = 0
    let processed = 0
    let skipped = 0
    let startedXmlName: string | null = null
    let lastName = ''

    try {
      for (const filePath of supported) {
        lastName = filePath.split(/[\\/]/).pop() || filePath
        const res = await api.uploadExportPath(filePath, {
          replace_window: xmlReplaceWinRef.current,
          replace_window_days: xmlWinDaysRef.current,
        })
        if (res.ingest?.legacy_format === 'healthsave') {
          setManualLegacyDetected(true)
        }
        const st = String(res.ingest?.status ?? 'success')
        if (st === 'started') {
          startedXmlName = lastName
          break
        }
        processed += 1
        if (st === 'skipped') {
          skipped += 1
        } else {
          totalInserted += Number(res.ingest?.rows_inserted ?? 0)
        }
      }

      if (startedXmlName) {
        setMessage({
          kind: 'ok',
          text: `"${startedXmlName}" - ${t('xmlUploadStarted')}`,
        })
      } else if (processed === 1 && skipped === 1) {
        setMessage({
          kind: 'ok',
          text: `"${lastName}" - ${t('syncV2StatusSkip')}`,
        })
      } else if (processed === 1) {
        setMessage({
          kind: 'ok',
          text: `"${lastName}" (+${totalInserted.toLocaleString()} ${t('rowsSuffix')})`,
        })
      } else if (processed > 1) {
        setMessage({
          kind: 'ok',
          text: `${processed} files (+${totalInserted.toLocaleString()} ${t('rowsSuffix')})`,
        })
      }
      onIngestedRef.current()
      const fresh = await api.getIngestStatus().catch(() => null)
      if (fresh) setLiveStatus(fresh)
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Upload failed' })
    } finally {
      setUploading(false)
    }
  }

  const uploadingRef = useRef(uploading)
  const xmlReplaceWinRef = useRef(xmlReplaceWin)
  const xmlWinDaysRef = useRef(xmlWinDays)
  const onIngestedRef = useRef(onIngested)
  const handleNativePathsRef = useRef(handleNativePaths)

  uploadingRef.current = uploading
  xmlReplaceWinRef.current = xmlReplaceWin
  xmlWinDaysRef.current = xmlWinDays
  onIngestedRef.current = onIngested
  handleNativePathsRef.current = handleNativePaths

  useEffect(() => {
    if (!isTauri()) return
    let active = true
    let unlisten: (() => void) | null = null
    void subscribeFileDrop((ev) => {
      if (!active) return
      if (ev.type === 'enter' || ev.type === 'over') {
        if (!uploadingRef.current) setDragging(true)
      } else if (ev.type === 'leave') {
        setDragging(false)
      } else if (ev.type === 'drop') {
        setDragging(false)
        void handleNativePathsRef.current(ev.paths)
      }
    }).then((fn) => {
      if (active) {
        unlisten = fn
      } else {
        fn()
      }
    })
    return () => {
      active = false
      unlisten?.()
    }
  }, [])

  const handleRecompute = async () => {
    setRecomputing(true)
    setMessage(null)
    try {
      await api.recomputeAnalytics()
      setMessage({ kind: 'ok', text: t('recomputeDone') })
      onIngested()
      const fresh = await api.getIngestStatus().catch(() => null)
      if (fresh) setLiveStatus(fresh)
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Recompute failed' })
    } finally {
      setRecomputing(false)
    }
  }

  const handleScanNow = async () => {
    setScanning(true)
    setScanMsg(null)
    try {
      const res = await api.scanIngestNow()
      const fresh = await api.getIngestStatus().catch(() => null)
      if (fresh) setLiveStatus(fresh)
      if (res.files_processed > 0) {
        setScanMsg({
          kind: 'ok',
          text: `${t('scanImportedSummary')}: ${res.files_processed} (+${res.rows_inserted.toLocaleString()} ${t('rowsSuffix')})`,
        })
        onIngested()
      } else if (res.ignored_files.length > 0) {
        const names = res.ignored_files.map((f) => f.filename).join(', ')
        setScanMsg({
          kind: 'warn',
          text: `${t('scanUnsupportedWarning')} ${names}`,
        })
      } else {
        setScanMsg({ kind: 'ok', text: t('scanNoNewFiles') })
      }
    } catch (err) {
      setScanMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Scan failed' })
    } finally {
      setScanning(false)
    }
  }

  const handleToggleIcloud = async () => {
    const icloudAvail = Boolean(status?.icloud_available ?? status?.corbase_icloud_mounted)
    if (!icloudAvail || savingIcloud) return
    const next = !watchIcloud
    setWatchIcloud(next)
    setSavingIcloud(true)
    try {
      const saved = await api.updateSyncSettings({ watch_icloud: next })
      if (typeof saved.watch_icloud === 'boolean') setWatchIcloud(saved.watch_icloud)
      const fresh = await api.getIngestStatus().catch(() => null)
      if (fresh) setLiveStatus(fresh)
      onIngested()
    } catch (err) {
      setWatchIcloud(!next)
      setScanMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to update iCloud sync',
      })
    } finally {
      setSavingIcloud(false)
    }
  }

  const saveCustomSync = async (nextEnabled: boolean, nextPath?: string) => {
    setSavingCustomSync(true)
    setCustomSyncMsg(null)
    try {
      const patch: { watch_custom_folder: boolean; custom_sync_path?: string } = {
        watch_custom_folder: nextEnabled,
      }
      if (nextPath !== undefined) patch.custom_sync_path = nextPath
      const saved = await api.updateSyncSettings(patch)
      setWatchCustomSync(Boolean(saved.watch_custom_folder))
      const resolvedPath = saved.custom_sync_path ?? nextPath ?? ''
      setCustomSyncPath(resolvedPath)
      setCustomSyncDraft(resolvedPath)
      setFolderEditOpen(false)
      const fresh = await api.getIngestStatus().catch(() => null)
      if (fresh) setLiveStatus(fresh)
      onIngested()
    } catch (err) {
      setCustomSyncMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to update custom sync folder',
      })
    } finally {
      setSavingCustomSync(false)
    }
  }

  const handlePickCustomSyncFolder = async () => {
    if (savingCustomSync) return
    if (inTauri) {
      try {
        const picked = await selectDirectory({
          title: t('syncV2CustomTitle'),
          defaultPath: customSyncPath || undefined,
          fallbackPicker: () => {},
        })
        if (picked) {
          await saveCustomSync(true, picked)
        }
      } catch (err) {
        setCustomSyncMsg({
          kind: 'err',
          text: err instanceof Error ? err.message : 'Failed to pick folder',
        })
      }
      return
    }
    setCustomSyncDraft(customSyncPath)
    setFolderEditOpen((prev) => !prev)
  }

  const handleToggleCustomSync = async () => {
    if (savingCustomSync) return
    if (watchCustomSync) {
      setFolderEditOpen(false)
      await saveCustomSync(false)
      return
    }
    if (customSyncPath.trim()) {
      await saveCustomSync(true)
      return
    }
    await handlePickCustomSyncFolder()
  }

  const handleSaveCustomSyncForm = async (e: FormEvent) => {
    e.preventDefault()
    const clean = customSyncDraft.trim()
    if (!clean) return
    await saveCustomSync(true, clean)
  }

  const handleSaveDownloads = async (nextEnabled: boolean) => {
    setSavingDl(true)
    setDlMsg(null)
    try {
      const saved = await api.updateSyncSettings({
        watch_downloads: nextEnabled,
      })
      setDlEnabled(saved.watch_downloads)
      const fresh = await api.getIngestStatus().catch(() => null)
      if (fresh) setLiveStatus(fresh)
      onIngested()
    } catch (err) {
      setDlMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to update Downloads sync',
      })
    } finally {
      setSavingDl(false)
    }
  }

  const handleSaveXmlSettings = async (nextReplace: boolean, nextDays: number) => {
    setXmlReplaceWin(nextReplace)
    setXmlWinDays(nextDays)
    setSavingXmlCfg(true)
    setXmlMsg(null)
    try {
      const saved = await api.updateSyncSettings({
        xml_replace_window: nextReplace,
        xml_replace_window_days: nextDays,
      })
      setXmlReplaceWin(saved.xml_replace_window)
      setXmlWinDays(saved.xml_replace_window_days)
      const fresh = await api.getIngestStatus().catch(() => null)
      if (fresh) setLiveStatus(fresh)
    } catch (err) {
      setXmlMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to update XML settings',
      })
    } finally {
      setSavingXmlCfg(false)
    }
  }

  const defaultConfigsSubfolder = storageStatus?.default_configs_subfolder || 'Corbase/Configs'
  const syncRootLabel = storageStatus?.sync_root_label || status?.sync_root_label || 'iCloud Drive'
  const syncRootMounted = storageStatus?.sync_root_mounted ?? false
  const customStorageMounted = storageStatus?.custom_storage_mounted ?? false
  const customStorageLabel = storageStatus?.custom_storage_label || 'Custom Folder'
  const customCardEnabled = inTauri || customStorageMounted || syncRootMounted

  const icloudSyncAvailable = Boolean(status?.icloud_available ?? status?.corbase_icloud_mounted)
  const anyAutoActive =
    (icloudSyncAvailable && watchIcloud) ||
    (watchCustomSync && Boolean(customSyncPath.trim())) ||
    dlEnabled
  const hasAnyImport = Boolean(
    status?.has_any_import ?? ((status?.recent_logs?.length ?? 0) > 0 || status?.has_corbase_sync_import),
  )
  const showInlineQr = !hasAnyImport && !inlineQrDismissed
  const showLegacyBanner = Boolean(status?.legacy_healthsave_active || manualLegacyDetected)

  const loadBrowse = async (root: 'sync_root' | 'custom_root', path: string) => {
    setPickerRoot(root)
    setBrowseLoading(true)
    setBrowseError(null)
    try {
      const res = await api.browseStorageDir(root, path)
      setBrowseData(res)
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : 'Failed to browse folder')
    } finally {
      setBrowseLoading(false)
    }
  }

  const openStorageFolderPicker = async () => {
    if (!customCardEnabled || savingStorage) return
    try {
      const nativePath = await selectDirectory({
        title: t('storagePickerTitle'),
        defaultPath: customSelection?.customPath ?? storageStatus?.custom_path ?? undefined,
        fallbackPicker: () => {
          const initialRoot: 'sync_root' | 'custom_root' =
            customSelection &&
            ((customSelection.mode === 'custom_root' && customStorageMounted) ||
              (customSelection.mode === 'sync_root' && syncRootMounted))
              ? customSelection.mode
              : customStorageMounted
                ? 'custom_root'
                : 'sync_root'
          const initialPath =
            customSelection && customSelection.mode === initialRoot ? customSelection.subfolder : ''
          setPickerOpen(true)
          setShowNewFolderForm(false)
          setNewFolderName('')
          setBrowseError(null)
          void loadBrowse(initialRoot, initialPath)
        },
      })
      if (nativePath) {
        setCustomSelection({
          mode: 'custom_root',
          subfolder: '',
          customPath: nativePath,
          displayPath: nativePath,
        })
        setStorageChoice('custom')
        setStorageDirty(true)
        setStorageConflict(null)
        setStorageMsg(null)
      }
    } catch (err) {
      setStorageMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to open folder picker',
      })
    }
  }

  const handleCreateFolder = async (e: FormEvent) => {
    e.preventDefault()
    const clean = newFolderName.trim()
    if (!clean) return
    setCreatingFolder(true)
    setBrowseError(null)
    try {
      const res = await api.createStorageDir({
        root: pickerRoot,
        parent_path: browseData?.subpath ?? '',
        name: clean,
      })
      setBrowseData(res)
      setShowNewFolderForm(false)
      setNewFolderName('')
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : 'Failed to create folder')
    } finally {
      setCreatingFolder(false)
    }
  }

  const handleConfirmFolder = () => {
    if (!browseData || !browseData.can_select_current) return
    setCustomSelection({
      mode: browseData.root_kind,
      subfolder: browseData.subpath,
      displayPath: browseData.display_path,
    })
    setStorageChoice('custom')
    setStorageDirty(true)
    setStorageConflict(null)
    setStorageMsg(null)
    setPickerOpen(false)
  }

  const resetStorageDraft = () => {
    setStorageConflict(null)
    setStorageDirty(false)
    setStorageMsg(null)
    if (!storageStatus) return
    if (storageStatus.mode === 'local') {
      setStorageChoice('local')
      setCustomSelection(null)
    } else if (storageStatus.mode === 'custom_root') {
      setStorageChoice('custom')
      setCustomSelection({
        mode: 'custom_root',
        subfolder: storageStatus.configs_subfolder,
        customPath: storageStatus.custom_path ?? undefined,
        displayPath: storageStatus.active_display_path,
      })
    } else if (storageStatus.configs_subfolder === storageStatus.default_configs_subfolder) {
      setStorageChoice('preset')
      setCustomSelection(null)
    } else {
      setStorageChoice('custom')
      setCustomSelection({
        mode: 'sync_root',
        subfolder: storageStatus.configs_subfolder,
        displayPath: storageStatus.active_display_path,
      })
    }
  }

  const handleApplyStorage = async (
    strategyOverride?: 'copy_to_target' | 'use_existing' | 'overwrite_target',
  ) => {
    const targetMode: 'local' | 'sync_root' | 'custom_root' =
      storageChoice === 'local'
        ? 'local'
        : storageChoice === 'custom'
          ? (customSelection?.mode ?? 'sync_root')
          : 'sync_root'
    const targetSubfolder =
      storageChoice === 'preset'
        ? defaultConfigsSubfolder
        : storageChoice === 'custom' && !customSelection?.customPath
          ? customSelection?.subfolder
          : undefined
    const targetCustomPath =
      storageChoice === 'custom' ? customSelection?.customPath : undefined

    if (storageChoice === 'custom' && !customSelection) return
    if (targetMode === 'sync_root' && !targetSubfolder) return

    setSavingStorage(true)
    setStorageMsg(null)
    try {
      const strategy: 'copy_to_target' | 'use_existing' | 'overwrite_target' =
        strategyOverride ?? 'copy_to_target'

      if (!strategyOverride) {
        const preview = await api.previewStorageConfig({
          mode: targetMode,
          configs_subfolder: targetSubfolder,
          custom_path: targetCustomPath,
        })
        if (preview.has_conflict) {
          setStorageConflict(preview)
          setSavingStorage(false)
          return
        }
      }

      const res = await api.updateStorageConfig({
        mode: targetMode,
        configs_subfolder: targetSubfolder,
        custom_path: targetCustomPath,
        strategy,
      })

      if (res.conflict && res.preview) {
        setStorageConflict(res.preview)
        return
      }

      setStorageConflict(null)
      setStorageStatus(res)
      setStorageDirty(false)

      const detailNote =
        res.strategy_applied === 'use_existing'
          ? ` - ${t('storageRestoredNote')}`
          : res.copied_files.length > 0
            ? ` (${t('storageCopiedFilesNote')} ${res.copied_files.join(', ')})`
            : ''
      setStorageMsg({
        kind: 'ok',
        text: `${t('storageSavedMsg')}: ${res.active_display_path}${detailNote}`,
      })

      const fresh = await api.getIngestStatus().catch(() => null)
      if (fresh) setLiveStatus(fresh)
      onIngested()
    } catch (err) {
      setStorageMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to update config storage',
      })
    } finally {
      setSavingStorage(false)
    }
  }

  const isStorageUnchanged =
    storageStatus != null &&
    ((storageChoice === 'local' && storageStatus.mode === 'local') ||
      (storageChoice === 'preset' &&
        storageStatus.mode === 'sync_root' &&
        storageStatus.configs_subfolder === defaultConfigsSubfolder) ||
      (storageChoice === 'custom' &&
        customSelection != null &&
        storageStatus.mode === customSelection.mode &&
        (customSelection.customPath
          ? storageStatus.custom_path === customSelection.customPath
          : !storageStatus.custom_path &&
            storageStatus.configs_subfolder === customSelection.subfolder)))

  const applyStorageDisabled =
    savingStorage ||
    isStorageUnchanged ||
    (storageChoice === 'preset' && !syncRootMounted) ||
    (storageChoice === 'custom' && (!customCardEnabled || !customSelection))

  const formatSize = (bytes: number | null | undefined) => {
    if (bytes == null) return ''
    if (bytes < 1024) return `${bytes} B`
    return `${(bytes / 1024).toFixed(1)} KB`
  }

  const activeStorageLabel =
    storageStatus?.mode === 'local'
      ? t('onbStorageLocal')
      : storageStatus?.active_display_path || t('onbStorageLocal')

  const getLogSourceMeta = (
    sourceKind: string,
    filename: string,
  ): { label: string; icon: ReactNode } => {
    const lowName = filename.toLowerCase()
    if (sourceKind === 'corbase_ios' || (sourceKind === 'downloads' && lowName.startsWith('corbase-'))) {
      return {
        label: sourceKind === 'downloads' ? t('syncV2SrcDownloads') : t('syncV2SrcCompanion'),
        icon:
          sourceKind === 'downloads' ? (
            <FolderDown className="h-3.5 w-3.5 shrink-0 text-sky-400" />
          ) : (
            <Smartphone className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          ),
      }
    }
    if (sourceKind === 'healthsave' || lowName.endsWith('.csv') || lowName.startsWith('healthsave')) {
      return {
        label: t('syncV2SrcLegacy'),
        icon: <FileText className="h-3.5 w-3.5 shrink-0 text-amber-400" />,
      }
    }
    if (sourceKind === 'downloads') {
      return {
        label: t('syncV2SrcDownloads'),
        icon: <FolderDown className="h-3.5 w-3.5 shrink-0 text-sky-400" />,
      }
    }
    return {
      label: t('syncV2SrcHealth'),
      icon: <Download className="h-3.5 w-3.5 shrink-0 text-secondary" />,
    }
  }

  const xmlBadgeText = xmlReplaceWin
    ? xmlWinDays === 0
      ? t('syncV2XmlReplaceAll')
      : `${t('syncV2XmlReplaceDaysPrefix')}${xmlWinDays}${t('syncV2XmlReplaceDaysSuffix')}`
    : t('syncV2XmlSkipPill')

  const managedFilesMap = new Map(
    (storageStatus?.managed_files ?? []).map((f) => [f.name, f.exists]),
  )
  const recentLogs = status?.recent_logs ?? []

  return (
    <div className="space-y-5 p-6">
      {/* A. Unified Framed Header Card */}
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-subtle/90 bg-surface-card p-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-panel bg-cyan-500/15 text-cyan-400">
            <Download className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xs font-semibold uppercase tracking-wider text-body-muted">
              {t('syncV2Title')}
            </h1>
            <p className="mt-0.5 text-xs text-secondary">{t('syncV2Subtitle')}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenOnboarding && (
            <Button variant="ghost" size="md" onClick={onOpenOnboarding}>
              <BookOpen className="h-3.5 w-3.5" />
              <span>{t('syncV2SetupGuide')}</span>
            </Button>
          )}
          <Button
            variant="secondary"
            size="md"
            disabled={scanning || uploading || recomputing}
            onClick={() => void handleScanNow()}
          >
            <RefreshCw className={`h-3.5 w-3.5 text-emerald-400 ${scanning ? 'animate-spin' : ''}`} />
            <span>{scanning ? t('syncV2Checking') : t('syncV2CheckNow')}</span>
          </Button>
          <Button
            variant="secondary"
            size="md"
            disabled={recomputing || uploading}
            onClick={() => void handleRecompute()}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${recomputing ? 'animate-spin' : ''}`} />
            <span>{t('syncV2Recompute')}</span>
          </Button>
        </div>
      </header>

      {/* B. Conditional Legacy HealthSave Deprecation Banner */}
      {showLegacyBanner && (
        <Alert
          tone="caution"
          icon={<AlertTriangle className="h-4 w-4 text-amber-400" />}
          title={t('syncV2LegacyTitle')}
          action={
            <Button variant="secondary" size="sm" onClick={() => setQrModalOpen(true)}>
              {t('syncV2LegacyCta')}
            </Button>
          }
        >
          {t('legacyHealthSaveDeprecation')}
        </Alert>
      )}

      {/* Active background import banner */}
      {(status?.xml_reimport?.running || status?.watcher_ingesting) && (
        <Alert
          tone="info"
          icon={<Loader2 className="h-4 w-4 animate-spin text-sky-400" />}
          title={
            status?.xml_reimport?.running &&
            (status.xml_reimport.filename || '').toLowerCase().includes('.xml')
              ? t('xmlImportingBanner')
              : t('bgImportActive')
          }
        >
          {status?.xml_reimport?.running
            ? status.xml_reimport.filename || 'export.xml'
            : t('importingDataBadge')}
        </Alert>
      )}

      {/* Transient header scan / upload feedback */}
      {(scanMsg || message) && (
        <div className="space-y-2">
          {scanMsg && (
            <Alert
              tone={scanMsg.kind === 'err' ? 'danger' : scanMsg.kind === 'warn' ? 'caution' : 'positive'}
              className="items-center px-4 py-2.5"
              action={
                <button
                  type="button"
                  onClick={() => setScanMsg(null)}
                  aria-label={t('aboutClose')}
                  className={`shrink-0 rounded-control p-1 text-secondary transition hover:bg-surface-subtle hover:text-primary ${FOCUS_RING_CLS}`}
                >
                  <X className="h-4 w-4" />
                </button>
              }
            >
              <div className="flex items-center">
                <span className="w-6 shrink-0" aria-hidden="true" />
                <span className="flex-1 text-center text-[13px] font-medium leading-snug">
                  {scanMsg.text}
                </span>
              </div>
            </Alert>
          )}
          {message && (
            <Alert
              tone={message.kind === 'err' ? 'danger' : 'positive'}
              className="items-center px-4 py-2.5"
              action={
                <button
                  type="button"
                  onClick={() => setMessage(null)}
                  aria-label={t('aboutClose')}
                  className={`shrink-0 rounded-control p-1 text-secondary transition hover:bg-surface-subtle hover:text-primary ${FOCUS_RING_CLS}`}
                >
                  <X className="h-4 w-4" />
                </button>
              }
            >
              <div className="flex items-center">
                <span className="w-6 shrink-0" aria-hidden="true" />
                <span className="flex-1 text-center text-[13px] font-medium leading-snug">
                  {message.text}
                </span>
              </div>
            </Alert>
          )}
        </div>
      )}

      {/* C. Primary 2-Column Row (7 / 5) */}
      <div className="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12">
        {/* Left: Automatic Sync Card */}
        <section className="flex flex-col rounded-card border border-subtle bg-surface-card p-5 lg:col-span-7">
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold tracking-[-0.01em] text-primary">
                {t('syncV2AutoTitle')}
              </h2>
              <Badge tone={anyAutoActive ? 'positive' : 'neutral'}>
                {anyAutoActive ? t('syncV2Active') : t('syncV2Off')}
              </Badge>
            </div>
            {!showInlineQr && (
              <Button variant="secondary" size="sm" onClick={() => setQrModalOpen(true)}>
                <QrCode className="h-3.5 w-3.5 text-body-muted" />
                <span>{t('syncV2FooterQrBtn')}</span>
              </Button>
            )}
          </div>

          {/* Inline QR ONLY at 0 imports and not dismissed */}
          {showInlineQr && (
            <div className="mb-3 grid grid-cols-1 items-center gap-4 rounded-panel border border-subtle bg-surface-canvas px-4 py-3.5 sm:grid-cols-[1fr_auto]">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold text-primary">
                  <Smartphone className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>{t('corbaseSyncModalTitle')}</span>
                  <Badge tone="positive">{t('syncV2FreeBadge')}</Badge>
                </div>
                <p className="mt-1.5 max-w-[380px] text-[11px] leading-relaxed text-secondary">
                  {t('syncV2CompanionDesc')}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void openExternalUrl(CORBASE_SYNC_APP_STORE_URL)}
                  >
                    <span>{t('corbaseSyncOpenAppStore')}</span>
                    <ExternalLink className="h-3 w-3 text-secondary" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setInlineQrDismissed(true)}
                  >
                    {t('syncV2Hide')}
                  </Button>
                </div>
              </div>
              <div className="flex flex-col items-center gap-1.5 sm:items-end">
                <button
                  type="button"
                  onClick={() => setQrModalOpen(true)}
                  title={t('corbaseSyncQrEnlargeHint')}
                  aria-label={`${t('corbaseSyncModalTitle')} - ${t('corbaseSyncQrEnlargeHint')}`}
                  className={`group flex flex-col items-center gap-1.5 rounded-panel text-muted transition hover:text-secondary ${FOCUS_RING_CLS}`}
                >
                  <CorbaseSyncQrImage
                    size={140}
                    className="transition duration-150 group-hover:scale-[1.02] group-hover:shadow-md"
                  />
                  <span className="text-[11px] leading-tight">
                    {t('corbaseSyncQrEnlargeHint')}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* 3 Independent Toggleable Sync Channels: iCloud -> Custom -> Downloads */}
          <div className="mb-3.5 divide-y divide-subtle/70 overflow-hidden rounded-panel border border-subtle bg-surface-canvas">
            {/* Row 1: iCloud Drive · Corbase Sync */}
            <div className={`px-3.5 py-3 ${!icloudSyncAvailable ? 'opacity-55' : ''}`}>
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-subtle/80 bg-surface-card ${
                      icloudSyncAvailable && watchIcloud ? 'text-sky-400' : 'text-muted'
                    }`}
                  >
                    <Cloud className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-primary">{t('syncV2CloudTitle')}</div>
                    <div className="mt-0.5 text-[11px] leading-snug text-secondary">
                      {icloudSyncAvailable ? t('syncV2CloudSub') : t('onbStorageSyncUnavailable')}
                    </div>
                  </div>
                </div>
                <ToggleSwitch
                  checked={icloudSyncAvailable && watchIcloud}
                  disabled={!icloudSyncAvailable || savingIcloud}
                  ariaLabel={t('syncV2CloudTitle')}
                  onToggle={() => void handleToggleIcloud()}
                />
              </div>
            </div>

            {/* Row 2: Custom folder */}
            <div className="px-3.5 py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-subtle/80 bg-surface-card ${
                      watchCustomSync && customSyncPath ? 'text-sky-400' : 'text-muted'
                    }`}
                  >
                    <Folder className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-primary">
                      {t('syncV2CustomTitle')}
                    </div>
                    <div className="mt-0.5 text-[11px] leading-snug text-secondary">
                      {t('syncV2CustomSub')}
                    </div>
                  </div>
                </div>
                <ToggleSwitch
                  checked={watchCustomSync}
                  disabled={savingCustomSync}
                  ariaLabel={t('syncV2CustomTitle')}
                  onToggle={() => void handleToggleCustomSync()}
                />
              </div>

              {watchCustomSync && customSyncPath && !folderEditOpen && (
                <div className="mt-2.5 ml-11 flex items-center gap-2">
                  <div
                    title={customSyncPath}
                    className="flex h-7 min-w-0 flex-1 items-center rounded-control border border-subtle/80 bg-surface-card px-2.5 font-mono text-[11px] text-body-muted"
                  >
                    <span className="truncate">{customSyncPath}</span>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={savingCustomSync}
                    onClick={() => void handlePickCustomSyncFolder()}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    <span>{t('storageChangeFolderBtn')}</span>
                  </Button>
                </div>
              )}

              {folderEditOpen && (
                <form
                  onSubmit={(e) => void handleSaveCustomSyncForm(e)}
                  className="mt-3 flex flex-wrap items-center gap-2 border-t border-subtle/70 pt-3"
                >
                  <div className="flex h-8 min-w-[210px] flex-1 items-center overflow-hidden rounded-control border border-subtle bg-surface-card focus-within:border-focus">
                    <span className="flex h-full shrink-0 items-center border-r border-subtle/80 bg-surface-canvas px-2.5 text-[11px] text-muted">
                      {t('syncV2PathPrefix')}
                    </span>
                    <input
                      type="text"
                      value={customSyncDraft}
                      onChange={(e) => setCustomSyncDraft(e.target.value)}
                      placeholder={t('syncV2CustomPlaceholder')}
                      className="h-full min-w-0 flex-1 bg-transparent px-2.5 font-mono text-[11px] text-primary placeholder:text-muted focus:outline-none"
                    />
                  </div>
                  <Button
                    type="submit"
                    variant="secondary"
                    size="md"
                    disabled={savingCustomSync || !customSyncDraft.trim()}
                  >
                    {t('saveFolderBtn')}
                  </Button>
                  <Button
                    variant="secondary"
                    size="md"
                    onClick={() => {
                      setCustomSyncDraft(customSyncPath)
                      setFolderEditOpen(false)
                      setCustomSyncMsg(null)
                    }}
                  >
                    {t('storageCancelBtn')}
                  </Button>
                </form>
              )}
              {customSyncMsg && (
                <p
                  className={`mt-2 text-[11px] ${
                    customSyncMsg.kind === 'err' ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {customSyncMsg.text}
                </p>
              )}
            </div>

            {/* Row 3: Auto-import from Downloads */}
            <div className="px-3.5 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-subtle/80 bg-surface-card ${
                      dlEnabled ? 'text-emerald-400' : 'text-muted'
                    }`}
                  >
                    <FolderDown className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-primary">{t('syncV2DlTitle')}</div>
                    <div className="mt-0.5 text-[11px] leading-snug text-secondary">
                      {t('syncV2DlSub')}
                    </div>
                  </div>
                </div>
                <ToggleSwitch
                  checked={dlEnabled}
                  disabled={savingDl}
                  ariaLabel={t('syncV2DlTitle')}
                  onToggle={() => {
                    const next = !dlEnabled
                    setDlEnabled(next)
                    void handleSaveDownloads(next)
                  }}
                />
              </div>

              {dlMsg && (
                <p
                  className={`mt-2 text-[11px] ${
                    dlMsg.kind === 'err' ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {dlMsg.text}
                </p>
              )}
            </div>
          </div>

          {status?.icloud_stubs && status.icloud_stubs.length > 0 && (
            <Alert
              tone="caution"
              icon={<AlertTriangle className="h-4 w-4 text-amber-400" />}
              className="mt-3"
            >
              {t('icloudPendingStubs')} {status.icloud_stubs.join(', ')}
            </Alert>
          )}

          {/* Footer */}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-subtle/70 pt-3.5 text-[11px] text-muted">
            <span className="tabular-nums">
              {!anyAutoActive
                ? t('syncV2AllSourcesOff')
                : status?.watcher_last_scan_at
                  ? `${t('syncV2LastChecked')} ${formatDateTime(status.watcher_last_scan_at, lang)}`
                  : t('syncV2WaitingFirst')}
            </span>
            <Badge tone="neutral">
              {status?.latest_sample_day
                ? `${t('syncV2DataThrough')} ${formatDate(status.latest_sample_day, lang, { alwaysShowYear: true })}`
                : t('syncV2NoData')}
            </Badge>
          </div>
        </section>

        {/* Right: Manual Import Card */}
        <section className="flex flex-col rounded-card border border-subtle bg-surface-card p-5 lg:col-span-5">
          <div className="mb-3.5">
            <h2 className="text-sm font-semibold tracking-[-0.01em] text-primary">
              {t('syncV2ManualTitle')}
            </h2>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.zip,.xml"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void handleFile(f)
              e.target.value = ''
            }}
          />

          <div
            onDragOver={(e) => {
              e.preventDefault()
              if (!uploading) setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`flex min-h-[156px] flex-1 flex-col items-center justify-center rounded-panel border-[1.5px] border-dashed px-4 py-4 text-center transition ${
              dragging
                ? 'border-orange-500/75 bg-surface-elevated'
                : 'border-strong/80 bg-surface-canvas hover:border-orange-500/75 hover:bg-surface-elevated'
            }`}
          >
            <div
              className={`mb-2.5 flex h-9 w-9 items-center justify-center rounded-panel border border-subtle bg-surface-card ${
                dragging ? 'text-orange-400' : 'text-body-muted'
              }`}
            >
              <Download className="h-[18px] w-[18px]" />
            </div>
            <div className="text-[13px] font-medium text-primary">{t('syncV2DropTitle')}</div>
            <div className="mt-1.5 max-w-xs space-y-0.5 text-[11px] leading-snug text-secondary">
              <div>Corbase Sync (.zip)</div>
              <div>Apple Health (export.zip / export.xml)</div>
            </div>
            {/* Strictly the ONLY primary orange CTA on Import & Sync */}
            <Button
              variant="primary"
              size="lg"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="mt-3"
            >
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              <span>{t('syncV2ChooseFile')}</span>
            </Button>
          </div>

          {/* Collapsible Apple Health XML options (collapsed by default) */}
          <div className="mt-3 overflow-hidden rounded-panel border border-subtle bg-surface-canvas">
            <button
              type="button"
              aria-expanded={xmlOpen}
              onClick={() => setXmlOpen((v) => !v)}
              className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-medium text-body-muted transition hover:text-primary ${FOCUS_RING_CLS}`}
            >
              <span className="flex items-center gap-1.5">
                {xmlOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-secondary" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-secondary" />
                )}
                <span>{t('syncV2XmlOpts')}</span>
              </span>
              <Badge tone="neutral">{xmlBadgeText}</Badge>
            </button>

            {xmlOpen && (
              <div className="space-y-2.5 border-t border-subtle/70 p-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-body">{t('syncV2XmlReplaceLabel')}</span>
                  <ToggleSwitch
                    checked={xmlReplaceWin}
                    disabled={savingXmlCfg}
                    ariaLabel={t('syncV2XmlReplaceLabel')}
                    onToggle={() => void handleSaveXmlSettings(!xmlReplaceWin, xmlWinDays)}
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-secondary">{t('xmlWindowDaysLabel')}</span>
                  <Select
                    size="sm"
                    disabled={!xmlReplaceWin || savingXmlCfg}
                    value={String(xmlWinDays)}
                    onChange={(e) => void handleSaveXmlSettings(xmlReplaceWin, Number(e.target.value))}
                    className="w-[160px]"
                  >
                    <option value="30">{t('xmlWindow30d')}</option>
                    <option value="90">{t('xmlWindow90d')}</option>
                    <option value="180">{t('xmlWindow180d')}</option>
                    <option value="365">{t('xmlWindow365d')}</option>
                    <option value="0">{t('xmlWindowAll')}</option>
                  </Select>
                </div>
                <div className="flex items-center gap-2 pt-0.5 text-[11px] leading-snug text-body-muted">
                  {xmlReplaceWin ? (
                    <RefreshCw className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  )}
                  <span>{xmlReplaceWin ? t('syncV2XmlHintReplace') : t('syncV2XmlHintSkip')}</span>
                </div>
                {xmlMsg && (
                  <p className={`text-[11px] ${xmlMsg.kind === 'err' ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {xmlMsg.text}
                  </p>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* D. Settings & Journal Storage Card */}
      <section className="rounded-card border border-subtle bg-surface-card p-5">
        <div className="mb-3.5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold tracking-[-0.01em] text-primary">
              {t('syncV2StorageTitle')}
            </h2>
            <p className="mt-0.5 text-[11px] text-secondary">{t('syncV2StorageSub')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
            <Badge tone="neutral" className="font-mono">
              {t('storageActiveLabel')} {activeStorageLabel}
            </Badge>
            <span ref={filesPopoverRef} className="relative inline-flex">
              <button
                type="button"
                onClick={() => setFilesPopOpen((v) => !v)}
                className={`rounded-control-sm px-2 py-1 text-[11px] font-medium text-secondary transition hover:bg-surface-subtle/70 hover:text-primary ${FOCUS_RING_CLS}`}
              >
                {t('syncV2SyncedFilesBtn')}
              </button>
              {filesPopOpen && (
                <div className="absolute right-0 top-[calc(100%+6px)] z-20 w-[236px] rounded-panel border border-subtle bg-surface-elevated p-3 shadow-xl">
                  <div className="mb-1.5 text-[11px] font-semibold text-body">
                    {t('syncV2SyncedFilesHead')}
                  </div>
                  <div className="space-y-1">
                    {SYNCED_CONFIG_FILES.map((fileName) => {
                      const exists = managedFilesMap.get(fileName) ?? false
                      return (
                        <div
                          key={fileName}
                          className="flex items-center gap-2 font-mono text-[11px] text-body-muted"
                        >
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              exists ? 'bg-emerald-400' : 'bg-ink-muted'
                            }`}
                          />
                          <span>{fileName}</span>
                        </div>
                      )
                    })}
                  </div>
                  {(storageStatus?.local_only_files?.length ?? 0) > 0 && (
                    <div className="mt-2.5 border-t border-subtle/80 pt-2">
                      <div className="mb-1.5 text-[11px] font-semibold text-secondary">
                        {t('syncV2LocalFilesHead')}
                      </div>
                      <div className="space-y-1">
                        {storageStatus!.local_only_files.map((fileName) => (
                          <div
                            key={fileName}
                            className="flex items-center gap-2 font-mono text-[11px] text-secondary"
                          >
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ink-muted" />
                            <span>{fileName}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </span>
          </div>
        </div>

        {/* 3 Horizontal Choice Cards: iCloud -> Custom -> Local */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {/* Option 1: iCloud Drive */}
          <ChoiceCard
            selected={storageChoice === 'preset'}
            hideCheck
            disabled={!syncRootMounted || savingStorage}
            icon={<Cloud className="h-4 w-4 shrink-0 text-body-muted" />}
            title={syncRootLabel}
            description={syncRootMounted ? t('syncV2OptCloudDesc') : t('onbStorageSyncUnavailable')}
            onClick={() => {
              if (!syncRootMounted) return
              setStorageChoice('preset')
              setStorageDirty(true)
              setStorageConflict(null)
              setStorageMsg(null)
            }}
          />

          {/* Option 2: Custom folder */}
          <div
            role="button"
            tabIndex={0}
            aria-pressed={storageChoice === 'custom'}
            onClick={() => {
              if (!customCardEnabled || savingStorage) return
              setStorageChoice('custom')
              setStorageDirty(true)
              setStorageConflict(null)
              setStorageMsg(null)
            }}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && customCardEnabled && !savingStorage) {
                e.preventDefault()
                setStorageChoice('custom')
                setStorageDirty(true)
                setStorageConflict(null)
                setStorageMsg(null)
              }
            }}
            className={`group flex cursor-pointer flex-col justify-between gap-2.5 rounded-panel border p-3.5 text-left transition ${FOCUS_RING_CLS} ${
              storageChoice === 'custom'
                ? 'border-orange-500/75 bg-surface-elevated shadow-sm'
                : 'border-subtle bg-surface-canvas hover:border-strong'
            } ${!customCardEnabled ? 'cursor-not-allowed opacity-45' : ''}`}
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Folder className="h-4 w-4 shrink-0 text-body-muted" />
                  <span className="truncate text-xs font-semibold text-primary">
                    {t('onbStorageCustom')}
                  </span>
                </div>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-secondary">
                {t('syncV2OptCustomDesc')}
              </p>
              {storageChoice === 'custom' && customSelection && (
                <div
                  title={customSelection.displayPath}
                  className="mt-2 truncate rounded-control-sm border border-subtle/80 bg-surface-card px-2 py-1 font-mono text-[11px] text-body-muted"
                >
                  {customSelection.displayPath}
                </div>
              )}
            </div>
            {storageChoice === 'custom' && (
              <div>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!customCardEnabled || savingStorage}
                  onClick={(e) => {
                    e.stopPropagation()
                    void openStorageFolderPicker()
                  }}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>{customSelection ? t('storageChangeFolderBtn') : t('onbStorageChooseBtn')}</span>
                </Button>
              </div>
            )}
          </div>

          {/* Option 3: Local on this computer */}
          <ChoiceCard
            selected={storageChoice === 'local'}
            hideCheck
            disabled={savingStorage}
            icon={<Laptop className="h-4 w-4 shrink-0 text-body-muted" />}
            title={t('onbStorageLocal')}
            description={t('syncV2OptLocalDesc')}
            onClick={() => {
              setStorageChoice('local')
              setStorageDirty(true)
              setStorageConflict(null)
              setStorageMsg(null)
            }}
          />
        </div>

        {/* High-Visibility Conflict Resolution Panel */}
        {storageConflict && (
          <Alert
            tone="caution"
            icon={<AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />}
            title={
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-bold text-primary">
                  {t('syncV2ConflictTitle')}
                </span>
                <Badge tone="caution">{t('syncV2ConflictBadge')}</Badge>
              </span>
            }
            className="mt-3.5 p-4"
          >
            <p className="mt-1 text-xs leading-relaxed text-body">
              {t('syncV2ConflictDesc')}
            </p>

            {storageConflict.target_files.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {storageConflict.target_files.map((f) => (
                  <span
                    key={f.name}
                    className="rounded-control-sm border border-amber-500/40 bg-surface-card px-2 py-0.5 font-mono text-[11px] tabular-nums text-primary"
                  >
                    {f.name}
                    {f.size_bytes != null ? ` · ${formatSize(f.size_bytes)}` : ''}
                    {f.modified_at ? ` · ${formatDate(f.modified_at, lang)}` : ''}
                  </span>
                ))}
              </div>
            )}

            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="md"
                disabled={savingStorage}
                onClick={() => void handleApplyStorage('use_existing')}
              >
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                <span>{t('syncV2RestoreExisting')}</span>
              </Button>
              <Button
                variant="danger"
                size="md"
                disabled={savingStorage}
                onClick={() => void handleApplyStorage('overwrite_target')}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>{t('syncV2OverwriteTarget')}</span>
              </Button>
              <Button
                variant="secondary"
                size="md"
                disabled={savingStorage}
                onClick={() => setStorageConflict(null)}
              >
                {t('storageCancelBtn')}
              </Button>
            </div>
          </Alert>
        )}

        {icloudStubsKey && dismissedStubsKey !== icloudStubsKey && (
          <Alert
            tone="caution"
            icon={<AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
            className="mt-3 items-center"
            action={
              <button
                type="button"
                onClick={() => setDismissedStubsKey(icloudStubsKey)}
                aria-label={t('aboutClose')}
                className={`shrink-0 rounded-control p-1 text-secondary transition hover:bg-surface-subtle hover:text-primary ${FOCUS_RING_CLS}`}
              >
                <X className="h-4 w-4" />
              </button>
            }
          >
            <div>
              <span className="font-medium">{t('storageIcloudStubsWarn')}</span>{' '}
              <span className="font-mono">{storageStatus!.icloud_stubs.join(', ')}</span>
            </div>
            <div className="mt-0.5 text-[11px] opacity-85">{t('storageIcloudTip')}</div>
          </Alert>
        )}

        {storageMsg && (
          <Alert
            tone={storageMsg.kind === 'err' ? 'danger' : 'positive'}
            className="mt-3 items-center"
            action={
              <button
                type="button"
                onClick={() => setStorageMsg(null)}
                aria-label={t('aboutClose')}
                className={`shrink-0 rounded-control p-1 text-secondary transition hover:bg-surface-subtle hover:text-primary ${FOCUS_RING_CLS}`}
              >
                <X className="h-4 w-4" />
              </button>
            }
          >
            {storageMsg.text}
          </Alert>
        )}

        {/* Storage Footer */}
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-subtle/70 pt-3">
          <div className="flex items-center gap-2 text-[11px] text-secondary">
            <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>{t('syncV2PrivNote')}</span>
          </div>
          {storageDirty && !storageConflict && !isStorageUnchanged && (
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={savingStorage}
                onClick={resetStorageDraft}
              >
                {t('storageCancelBtn')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={applyStorageDisabled}
                onClick={() => void handleApplyStorage()}
              >
                {savingStorage ? t('storageApplyingBtn') : t('syncV2ApplyChanges')}
              </Button>
            </div>
          )}
        </div>
      </section>

      {/* E. Recent Imports (collapsible accordion, collapsed by default) */}
      {recentLogs.length > 0 && (
        <section className="overflow-hidden rounded-card border border-subtle bg-surface-card">
          <button
            type="button"
            aria-expanded={recentOpen}
            onClick={() => setRecentOpen((v) => !v)}
            className={`flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition hover:bg-surface-elevated/40 ${FOCUS_RING_CLS}`}
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-subtle bg-surface-canvas text-body-muted">
                <History className="h-4 w-4" />
              </div>
              <span className="text-sm font-semibold tracking-[-0.01em] text-primary">
                {t('recentImports')}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2.5">
              <span className="text-xs tabular-nums text-muted">
                {t('syncV2RecentCountPrefix')}
                {recentLogs.length}
                {t('syncV2RecentCountSuffix')}
              </span>
              <ChevronDown
                className={`h-4 w-4 text-muted transition-transform duration-150 ${
                  recentOpen ? 'rotate-180' : ''
                }`}
              />
            </div>
          </button>
          {recentOpen && (
            <div className="border-t border-subtle/70 p-4">
              <div className="divide-y divide-subtle/70 overflow-hidden rounded-panel border border-subtle bg-surface-canvas">
                {recentLogs.map((log) => {
                  const srcMeta = getLogSourceMeta(log.source_kind, log.filename)
                  const countParts: string[] = [`+${log.rows_inserted.toLocaleString()} ${t('rowsSuffix')}`]
                  if (log.workouts_upserted > 0) {
                    countParts.push(`+${log.workouts_upserted} ${t('workoutsSuffix')}`)
                  }
                  const tone =
                    log.status === 'success'
                      ? 'positive'
                      : log.status === 'skipped'
                        ? 'neutral'
                        : 'danger'
                  const statusLabel =
                    log.status === 'success'
                      ? t('syncV2StatusOk')
                      : log.status === 'skipped'
                        ? t('syncV2StatusSkip')
                        : t('syncV2StatusError')
                  return (
                    <div
                      key={log.id}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3.5 py-2.5 text-[11px] md:grid-cols-[120px_minmax(0,1fr)_auto_auto_auto]"
                    >
                      <span className="hidden items-center gap-1.5 font-medium text-body-muted md:inline-flex">
                        {srcMeta.icon}
                        <span className="truncate">{srcMeta.label}</span>
                      </span>
                      <span className="truncate font-mono text-[11px] text-body" title={log.filename}>
                        {log.filename}
                      </span>
                      <span className="hidden whitespace-nowrap text-[11px] tabular-nums text-muted md:inline">
                        {formatDateTime(log.ingested_at, lang)}
                      </span>
                      <span className="hidden min-w-[116px] whitespace-nowrap text-right text-[11px] tabular-nums text-secondary md:inline">
                        {countParts.join(' · ')}
                      </span>
                      <Badge tone={tone}>{statusLabel}</Badge>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Web Folder Browser Modal Fallback */}
      <Modal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        maxWidthClass="max-w-lg"
        ariaLabel={t('storagePickerTitle')}
        className="p-0"
      >
        <div className="flex items-center justify-between border-b border-subtle/80 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <FolderOpen className="h-4 w-4 text-body-muted" />
            <h3 className="text-sm font-semibold text-primary">{t('storagePickerTitle')}</h3>
          </div>
          <button
            type="button"
            onClick={() => setPickerOpen(false)}
            aria-label={t('aboutClose')}
            className={`shrink-0 rounded-control p-1 text-secondary transition hover:bg-surface-subtle hover:text-primary ${FOCUS_RING_CLS}`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-5">
          <div className="flex flex-wrap items-center gap-2">
            {syncRootMounted && (
              <Button
                variant={pickerRoot === 'sync_root' ? 'secondary' : 'ghost'}
                size="sm"
                onClick={() => void loadBrowse('sync_root', '')}
              >
                <Cloud className="h-3.5 w-3.5" />
                <span>{syncRootLabel}</span>
              </Button>
            )}
            {customStorageMounted && (
              <Button
                variant={pickerRoot === 'custom_root' ? 'secondary' : 'ghost'}
                size="sm"
                onClick={() => void loadBrowse('custom_root', '')}
              >
                <Folder className="h-3.5 w-3.5" />
                <span>{customStorageLabel}</span>
              </Button>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 rounded-control border border-subtle bg-surface-canvas px-3 py-2 text-xs">
            <span className="truncate font-mono text-[11px] text-body-muted">
              {browseData?.display_path || '...'}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                disabled={!browseData?.can_go_up || browseLoading}
                onClick={() => browseData && void loadBrowse(pickerRoot, browseData.parent_subpath)}
              >
                <ArrowUp className="h-3.5 w-3.5" />
                <span>{t('storagePickerUpBtn')}</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={browseLoading}
                onClick={() => setShowNewFolderForm((v) => !v)}
              >
                <FolderPlus className="h-3.5 w-3.5" />
                <span>{t('storagePickerNewFolderBtn')}</span>
              </Button>
            </div>
          </div>

          {showNewFolderForm && (
            <form onSubmit={(e) => void handleCreateFolder(e)} className="flex items-center gap-2">
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder={t('storagePickerNewFolderPlaceholder')}
                className="h-8 flex-1 rounded-control border border-subtle bg-surface-canvas px-3 text-xs text-primary placeholder:text-muted focus:border-focus focus:outline-none"
              />
              <Button
                type="submit"
                variant="secondary"
                size="md"
                disabled={creatingFolder || !newFolderName.trim()}
              >
                {t('storagePickerCreateBtn')}
              </Button>
            </form>
          )}

          {browseError && <Alert tone="danger">{browseError}</Alert>}

          <div className="max-h-60 overflow-y-auto rounded-panel border border-subtle bg-surface-canvas">
            {browseLoading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-secondary">
                <Loader2 className="h-4 w-4 animate-spin" />
              </div>
            ) : !browseData || browseData.folders.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted">
                {t('storagePickerEmptyDir')}
              </div>
            ) : (
              <div className="divide-y divide-subtle/70">
                {browseData.folders.map((folder) => (
                  <button
                    key={folder.subpath}
                    type="button"
                    onClick={() => void loadBrowse(pickerRoot, folder.subpath)}
                    className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs text-body hover:bg-surface-elevated"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Folder className="h-4 w-4 shrink-0 text-secondary" />
                      <span className="truncate">{folder.name}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {folder.has_configs && (
                        <Badge tone="info">{t('storagePickerHasConfigsBadge')}</Badge>
                      )}
                      <ChevronRight className="h-3.5 w-3.5 text-muted" />
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-subtle/80 px-5 py-3.5">
          <Button variant="secondary" size="md" onClick={() => setPickerOpen(false)}>
            {t('storageCancelBtn')}
          </Button>
          <Button
            variant="primary"
            size="md"
            disabled={!browseData?.can_select_current || browseLoading}
            onClick={handleConfirmFolder}
          >
            {t('storagePickerSelectCurrentBtn')}
          </Button>
        </div>
      </Modal>

      {/* Centered Corbase Sync QR Modal */}
      <CorbaseSyncQrModal open={qrModalOpen} onClose={() => setQrModalOpen(false)} />
    </div>
  )
}
