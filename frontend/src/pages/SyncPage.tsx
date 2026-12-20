import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import {
  AlertTriangle,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Cloud,
  Folder,
  FolderDown,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Loader2,
  Lock,
  RefreshCw,
  UploadCloud,
  X,
} from 'lucide-react'
import {
  api,
  type IngestStatusResponse,
  type StorageBrowseResponse,
  type StoragePreviewResponse,
  type StorageStatusResponse,
} from '../api/client'
import { useI18n } from '../i18n/context'
import { formatDate, formatDateTime } from '../utils/format'
import { isTauri, selectDirectory, subscribeFileDrop } from '../utils/platform'

interface SyncPageProps {
  ingestStatus: IngestStatusResponse | null
  onIngested: () => void
  onOpenOnboarding?: () => void
}

export function SyncPage({ ingestStatus, onIngested, onOpenOnboarding }: SyncPageProps) {
  const { lang, t } = useI18n()
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [liveStatus, setLiveStatus] = useState<IngestStatusResponse | null>(ingestStatus)

  const [folderInput, setFolderInput] = useState(ingestStatus?.icloud_subfolder || 'Corbase/Sync Data')
  const [folderDirty, setFolderDirty] = useState(false)
  const [savingFolder, setSavingFolder] = useState(false)
  const [folderMsg, setFolderMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const [dlEnabled, setDlEnabled] = useState(ingestStatus?.watch_downloads ?? true)
  const [dlPrefix, setDlPrefix] = useState(ingestStatus?.downloads_prefix || 'healthsave')
  const [dlDirty, setDlDirty] = useState(false)
  const [savingDl, setSavingDl] = useState(false)
  const [dlMsg, setDlMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const [xmlReplaceWin, setXmlReplaceWin] = useState(ingestStatus?.xml_replace_window ?? false)
  const [xmlWinDays, setXmlWinDays] = useState(ingestStatus?.xml_replace_window_days ?? 90)
  const [savingXmlCfg, setSavingXmlCfg] = useState(false)
  const [xmlMsg, setXmlMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanMsg, setScanMsg] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null)
  const prevXmlRunningRef = useRef(Boolean(ingestStatus?.xml_reimport?.running))

  const [storageStatus, setStorageStatus] = useState<StorageStatusResponse | null>(null)
  const [storageChoice, setStorageChoice] = useState<'local' | 'preset' | 'custom'>('local')
  const [customSelection, setCustomSelection] = useState<{
    mode: 'sync_root' | 'custom_root'
    subfolder: string
    customPath?: string
    displayPath: string
  } | null>(null)
  const [alsoSetSyncData, setAlsoSetSyncData] = useState(true)
  const [storageDirty, setStorageDirty] = useState(false)
  const [savingStorage, setSavingStorage] = useState(false)
  const [storageConflict, setStorageConflict] = useState<StoragePreviewResponse | null>(null)
  const [storageMsg, setStorageMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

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
    if (!folderDirty && liveStatus?.icloud_subfolder) {
      setFolderInput(liveStatus.icloud_subfolder)
    }
    if (!dlDirty && liveStatus) {
      if (typeof liveStatus.watch_downloads === 'boolean') setDlEnabled(liveStatus.watch_downloads)
      if (liveStatus.downloads_prefix) setDlPrefix(liveStatus.downloads_prefix)
    }
    if (liveStatus) {
      if (typeof liveStatus.xml_replace_window === 'boolean') setXmlReplaceWin(liveStatus.xml_replace_window)
      if (typeof liveStatus.xml_replace_window_days === 'number') setXmlWinDays(liveStatus.xml_replace_window_days)
    }
  }, [liveStatus, folderDirty, dlDirty])

  useEffect(() => {
    let active = true
    const refresh = () => {
      void api
        .getIngestStatus()
        .then((res) => {
          if (active) setLiveStatus(res)
        })
        .catch(() => {})
    }
    const refreshStorage = () => {
      void api
        .getStorageConfig()
        .then((res) => {
          if (active) setStorageStatus(res)
        })
        .catch(() => {})
    }
    refresh()
    refreshStorage()
    const timer = window.setInterval(refresh, 5000)
    return () => {
      active = false
      window.clearInterval(timer)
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

  const status = liveStatus ?? ingestStatus
  const bgActive = Boolean(
    status?.analytics_recompute?.running ||
      status?.analytics_recompute?.pending ||
      status?.watcher_ingesting ||
      status?.xml_reimport?.running,
  )

  const handleFile = async (file: File) => {
    setBusy(true)
    setMessage(null)
    try {
      const res = await api.uploadExport(file, {
        replace_window: xmlReplaceWin,
        replace_window_days: xmlWinDays,
      })
      const st = String(res.ingest?.status ?? 'success')
      const ins = Number(res.ingest?.rows_inserted ?? 0)
      setMessage({
        kind: 'ok',
        text:
          st === 'started'
            ? `"${file.name}" - ${t('xmlUploadStarted')}`
            : st === 'skipped'
              ? `"${file.name}" - skipped duplicate`
              : `"${file.name}" (+${ins.toLocaleString()} ${t('rowsSuffix')})`,
      })
      onIngested()
      const fresh = await api.getIngestStatus().catch(() => null)
      if (fresh) setLiveStatus(fresh)
    } catch (err) {
      setMessage({ kind: 'err', text: err instanceof Error ? err.message : 'Upload failed' })
    } finally {
      setBusy(false)
    }
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    const f = e.dataTransfer.files?.[0]
    if (f) void handleFile(f)
  }

  const handleNativePaths = async (paths: string[]) => {
    if (busyRef.current || paths.length === 0) return
    const supported = paths.filter((p) => /\.(csv|zip|xml)$/i.test(p.trim()))
    if (supported.length === 0) {
      setMessage({ kind: 'err', text: t('unsupportedDropFormat') })
      return
    }

    setBusy(true)
    setMessage(null)
    let totalInserted = 0
    let processed = 0
    let skipped = 0
    let startedXmlName: string | null = null
    let lastName = ''
    let errorText: string | null = null

    try {
      for (const filePath of supported) {
        lastName = filePath.split(/[\\/]/).pop() || filePath
        const res = await api.uploadExportPath(filePath, {
          replace_window: xmlReplaceWinRef.current,
          replace_window_days: xmlWinDaysRef.current,
        })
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
          text: `"${lastName}" - skipped duplicate`,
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
      errorText = err instanceof Error ? err.message : 'Upload failed'
      setMessage({ kind: 'err', text: errorText })
    } finally {
      setBusy(false)
    }
  }

  const busyRef = useRef(busy)
  const xmlReplaceWinRef = useRef(xmlReplaceWin)
  const xmlWinDaysRef = useRef(xmlWinDays)
  const onIngestedRef = useRef(onIngested)
  const handleNativePathsRef = useRef(handleNativePaths)

  busyRef.current = busy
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
        if (!busyRef.current) setDragging(true)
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
    setBusy(true)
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
      setBusy(false)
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

  const handleSaveDownloads = async (e?: FormEvent, nextEnabled?: boolean) => {
    e?.preventDefault()
    const enabledVal = nextEnabled ?? dlEnabled
    setSavingDl(true)
    setDlMsg(null)
    try {
      const saved = await api.updateSyncSettings({
        watch_downloads: enabledVal,
        downloads_prefix: dlPrefix,
      })
      setDlEnabled(saved.watch_downloads)
      setDlPrefix(saved.downloads_prefix)
      setDlDirty(false)
      setDlMsg({ kind: 'ok', text: t('downloadsSettingsSaved') })
      const fresh = await api.getIngestStatus().catch(() => null)
      if (fresh) setLiveStatus(fresh)
      onIngested()
    } catch (err) {
      setDlMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to update Downloads sync' })
    } finally {
      setSavingDl(false)
    }
  }

  const handleSaveFolder = async (e: FormEvent) => {
    e.preventDefault()
    setSavingFolder(true)
    setFolderMsg(null)
    try {
      const saved = await api.updateSyncSettings({ icloud_subfolder: folderInput })
      setFolderInput(saved.icloud_subfolder)
      setFolderDirty(false)
      setFolderMsg({ kind: 'ok', text: `${t('icloudFolderSaved')}: ${saved.inbox_display_path}` })
      const fresh = await api.getIngestStatus().catch(() => null)
      if (fresh) setLiveStatus(fresh)
      onIngested()
    } catch (err) {
      setFolderMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to update folder' })
    } finally {
      setSavingFolder(false)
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
      setXmlMsg({ kind: 'ok', text: t('xmlReimportSaved') })
      const fresh = await api.getIngestStatus().catch(() => null)
      if (fresh) setLiveStatus(fresh)
    } catch (err) {
      setXmlMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to update XML settings' })
    } finally {
      setSavingXmlCfg(false)
    }
  }

  const defaultConfigsSubfolder = storageStatus?.default_configs_subfolder || 'Corbase/Configs'
  const defaultSyncDataSubfolder = storageStatus?.default_sync_data_subfolder || 'Corbase/Sync Data'

  const inTauri = isTauri()
  const downloadsActive = (status?.downloads_mounted ?? true) && dlEnabled
  const syncRootLabel = storageStatus?.sync_root_label || status?.sync_root_label || 'Sync Folder'
  const syncRootMounted = storageStatus?.sync_root_mounted ?? true
  const customStorageMounted = storageStatus?.custom_storage_mounted ?? false
  const customStorageLabel = storageStatus?.custom_storage_label || 'Custom Folder'
  const customCardEnabled = inTauri || customStorageMounted || syncRootMounted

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

  const openFolderPicker = async () => {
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
    const syncDataToSet =
      storageChoice === 'preset' && alsoSetSyncData ? defaultSyncDataSubfolder : undefined

    if (storageChoice === 'custom' && !customSelection) {
      return
    }
    if (targetMode === 'sync_root' && !targetSubfolder) {
      return
    }

    setSavingStorage(true)
    setStorageMsg(null)
    try {
      let strategy: 'copy_to_target' | 'use_existing' | 'overwrite_target' =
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
        set_sync_data_subfolder: syncDataToSet,
      })

      if (res.conflict && res.preview) {
        setStorageConflict(res.preview)
        return
      }

      setStorageConflict(null)
      setStorageStatus(res)
      setStorageDirty(false)

      if (res.sync_settings?.icloud_subfolder) {
        setFolderInput(res.sync_settings.icloud_subfolder)
        setFolderDirty(false)
      }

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

  const formatTimestamp = (iso: string | null | undefined) => formatDateTime(iso, lang)

  const formatSize = (bytes: number | null | undefined) => {
    if (bytes == null) return ''
    if (bytes < 1024) return `${bytes} B`
    return `${(bytes / 1024).toFixed(1)} KB`
  }

  const isStorageUnchanged =
    storageStatus != null &&
    ((storageChoice === 'local' && storageStatus.mode === 'local') ||
      (storageChoice === 'preset' &&
        storageStatus.mode === 'sync_root' &&
        storageStatus.configs_subfolder === defaultConfigsSubfolder &&
        (!alsoSetSyncData || status?.icloud_subfolder === defaultSyncDataSubfolder)) ||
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

  return (
    <div className="space-y-5 p-6">
      {/* Header Card */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-800/90 bg-surface-card p-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
            <UploadCloud className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">{t('syncImportTitle')}</h2>
              <span className="rounded-full border border-zinc-800 bg-zinc-900/80 px-2.5 py-0.5 text-[11px] text-zinc-400">
                {t('latestSample')}{' '}
                <span className="font-medium text-zinc-200">
                  {formatDate(status?.latest_sample_day, lang, { alwaysShowYear: true })}
                </span>
              </span>
            </div>
            <p className="mt-0.5 text-xs text-zinc-400">{t('syncImportDesc')}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenOnboarding && (
            <button
              type="button"
              onClick={onOpenOnboarding}
              className="inline-flex items-center gap-1.5 rounded-lg border border-orange-500/40 bg-orange-500/10 px-3 py-1.5 text-xs font-medium text-orange-200 transition hover:bg-orange-500/20"
            >
              <BookOpen className="h-3.5 w-3.5 text-orange-400" />
              <span>{t('syncSetupGuideBtn')}</span>
            </button>
          )}
          <button
            type="button"
            disabled={scanning || busy}
            onClick={() => void handleScanNow()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/20 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-emerald-400 ${scanning ? 'animate-spin' : ''}`} />
            <span>{scanning ? t('checkingNowBtn') : t('checkNowBtn')}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleRecompute()}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
            <span>{t('recomputeAnalytics')}</span>
          </button>
        </div>
      </div>

      {/* Main 2-Column Layout */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        {/* Left Column: Auto-Sync Channels + Status */}
        <div className="space-y-4">
          {/* Channel 1: Universal ~/Downloads Auto-Sync */}
          <div className="rounded-2xl border border-zinc-800/90 bg-surface-card p-4">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                <FolderDown className="h-4 w-4 text-emerald-400" />
                <span>{t('downloadsSyncTitle')}</span>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                  downloadsActive
                    ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : status?.downloads_mounted === false
                      ? 'border border-amber-500/30 bg-amber-500/10 text-amber-300'
                      : 'border border-zinc-700 bg-zinc-800 text-zinc-400'
                }`}
              >
                {downloadsActive
                  ? t('connectedBadge')
                  : status?.downloads_mounted === false
                    ? t('disconnectedBadge')
                    : t('downloadsDisabledBadge')}
              </span>
            </div>
            <p className="text-xs text-zinc-400">{t('downloadsHint')}</p>
            <form onSubmit={(e) => void handleSaveDownloads(e)} className="mt-3 flex flex-wrap items-center gap-2">
              <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950/60 px-2.5 py-1.5 text-[11px] text-zinc-300">
                <input
                  type="checkbox"
                  checked={dlEnabled}
                  disabled={savingDl}
                  onChange={(e) => {
                    const next = e.target.checked
                    setDlEnabled(next)
                    void handleSaveDownloads(undefined, next)
                  }}
                  className="accent-emerald-500"
                />
                <span>{t('downloadsEnabledLabel')}</span>
              </label>

              <div className="flex min-w-0 flex-1 items-center overflow-hidden rounded-lg border border-zinc-700 bg-zinc-950/70">
                <span className="shrink-0 border-r border-zinc-800 bg-zinc-900 px-2 py-1.5 text-[11px] text-zinc-400">
                  ~/Downloads/
                </span>
                <input
                  type="text"
                  value={dlPrefix}
                  onChange={(e) => {
                    setDlPrefix(e.target.value)
                    setDlDirty(true)
                  }}
                  placeholder="healthsave"
                  className="min-w-0 flex-1 bg-transparent px-2 py-1.5 font-mono text-xs text-zinc-200 focus:outline-none"
                />
                <span className="shrink-0 pr-2 font-mono text-[11px] text-zinc-500">*.csv|.zip</span>
              </div>

              <button
                type="submit"
                disabled={savingDl || dlPrefix.trim().length < 3}
                className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-50"
              >
                {savingDl ? '...' : t('saveFolderBtn')}
              </button>
            </form>
            {dlMsg && (
              <div
                className={`mt-2 text-[11px] ${
                  dlMsg.kind === 'ok' ? 'text-emerald-300' : 'text-red-300'
                }`}
              >
                {dlMsg.text}
              </div>
            )}
          </div>

          {/* Channel 2: Sync Folder Auto-Import */}
          <div className="rounded-2xl border border-zinc-800/90 bg-surface-card p-4">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                <Cloud className="h-4 w-4 text-sky-400" />
                <span>
                  {t('icloudSyncTitle')} ({syncRootLabel})
                </span>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                  status?.inbox_mounted !== false
                    ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border border-amber-500/30 bg-amber-500/10 text-amber-300'
                }`}
              >
                {status?.inbox_mounted !== false ? t('connectedBadge') : t('disconnectedBadge')}
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              {t('icloudHint')}{' '}
              <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-sky-300">
                {status?.inbox_display_path || `${syncRootLabel}/Corbase/Sync Data`}
              </code>
            </p>
            <form onSubmit={(e) => void handleSaveFolder(e)} className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-zinc-500">{t('icloudFolderLabel')}:</span>
              <div className="flex min-w-0 flex-1 items-center overflow-hidden rounded-lg border border-zinc-700 bg-zinc-950/70">
                <span className="shrink-0 border-r border-zinc-800 bg-zinc-900 px-2 py-1.5 text-[11px] text-zinc-400">
                  {syncRootLabel}/
                </span>
                <input
                  type="text"
                  list="icloud-folders-list"
                  value={folderInput}
                  onChange={(e) => {
                    setFolderInput(e.target.value)
                    setFolderDirty(true)
                  }}
                  placeholder="Corbase/Sync Data"
                  className="min-w-0 flex-1 bg-transparent px-2 py-1.5 text-xs text-zinc-200 focus:outline-none"
                />
                <datalist id="icloud-folders-list">
                  {(status?.available_folders ?? []).map((f) => (
                    <option key={f} value={f} />
                  ))}
                </datalist>
              </div>
              <button
                type="submit"
                disabled={savingFolder || !folderInput.trim()}
                className="shrink-0 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-50"
              >
                {savingFolder ? '...' : t('saveFolderBtn')}
              </button>
            </form>
            {folderMsg && (
              <div
                className={`mt-2 text-[11px] ${
                  folderMsg.kind === 'ok' ? 'text-emerald-300' : 'text-red-300'
                }`}
              >
                {folderMsg.text}
              </div>
            )}
            {status && status.icloud_stubs.length > 0 && (
              <div className="mt-2 text-[11px] text-amber-300">
                {t('icloudPendingStubs')} {status.icloud_stubs.length}
              </div>
            )}
          </div>

          {/* Shared Auto-Sync Status Bar */}
          <div className="rounded-2xl border border-zinc-800/90 bg-surface-card px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                {bgActive && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />}
                <span>
                  {t('lastScanLabel')}{' '}
                  <span className="text-zinc-200">{formatTimestamp(status?.watcher_last_scan_at)}</span>
                </span>
              </div>
              <div className="text-[11px] text-zinc-500">
                {t('autoSyncSourcesHint')} {syncRootLabel}
              </div>
            </div>
            {(status?.ignored_files?.length ?? 0) > 0 && (
              <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>
                  {t('scanUnsupportedWarning')}{' '}
                  <span className="font-mono text-amber-100">
                    {(status?.ignored_files ?? []).map((f) => f.filename).join(', ')}
                  </span>
                </span>
              </div>
            )}
            {scanMsg && (scanMsg.kind !== 'warn' || (status?.ignored_files?.length ?? 0) === 0) && (
              <div
                className={`mt-2 text-[11px] ${
                  scanMsg.kind === 'ok'
                    ? 'text-emerald-300'
                    : scanMsg.kind === 'warn'
                      ? 'text-amber-300'
                      : 'text-red-300'
                }`}
              >
                {scanMsg.text}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Manual Upload Dropzone + XML Overwrite Options */}
        <div className="space-y-4 rounded-2xl border border-zinc-800/90 bg-surface-card p-4">
          <div className="space-y-4">
            <div
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-5 py-6 text-center transition ${
                dragging
                  ? 'border-orange-500 bg-orange-500/10'
                  : 'border-zinc-700 bg-zinc-950/40 hover:border-zinc-600'
              }`}
            >
              <UploadCloud className="mb-2.5 h-8 w-8 text-orange-400" />
              <p className="text-xs text-zinc-300">
                {t('dropExportPrefix')} <code className="text-orange-300">.csv</code> /{' '}
                <code className="text-orange-300">.zip</code> /{' '}
                <code className="text-violet-300">.xml</code> {t('dropExportSuffix')}
              </p>
              <p className="mt-1.5 text-[11px] text-zinc-500">{t('uploadFormatsHint')}</p>
              <label className="mt-4 cursor-pointer rounded-lg bg-orange-500 px-4 py-2 text-xs font-semibold text-black hover:bg-orange-400">
                {busy ? '...' : t('chooseExportFile')}
                <input
                  type="file"
                  accept=".csv,.zip,.xml,text/csv,application/zip,text/xml,application/xml"
                  className="hidden"
                  disabled={busy}
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void handleFile(f)
                    e.target.value = ''
                  }}
                />
              </label>
            </div>

            {/* Apple Health XML overwrite options */}
            <div className="border-t border-zinc-800/80 pt-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950/60 px-2.5 py-1.5 text-[11px] text-zinc-200">
                  <input
                    type="checkbox"
                    checked={xmlReplaceWin}
                    disabled={savingXmlCfg || Boolean(status?.xml_reimport?.running)}
                    onChange={(e) => void handleSaveXmlSettings(e.target.checked, xmlWinDays)}
                    className="accent-violet-500"
                  />
                  <span>{t('xmlReplaceWindowLabel')}</span>
                </label>

                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-zinc-400">{t('xmlWindowDaysLabel')}:</span>
                  <select
                    value={xmlWinDays}
                    disabled={!xmlReplaceWin || savingXmlCfg || Boolean(status?.xml_reimport?.running)}
                    onChange={(e) => void handleSaveXmlSettings(xmlReplaceWin, Number(e.target.value))}
                    className="rounded-lg border border-zinc-700 bg-zinc-950/70 px-2 py-1.5 text-[11px] text-zinc-200 focus:outline-none disabled:opacity-45"
                  >
                    <option value={30}>{t('xmlWindow30d')}</option>
                    <option value={90}>{t('xmlWindow90d')}</option>
                    <option value={180}>{t('xmlWindow180d')}</option>
                    <option value={365}>{t('xmlWindow365d')}</option>
                    <option value={0}>{t('xmlWindowAll')}</option>
                  </select>
                </div>
              </div>
              <p className="mt-2 text-[11px] text-zinc-400">
                {xmlReplaceWin ? t('xmlReplaceHint') : t('xmlSkipHint')}
              </p>
              {xmlMsg && (
                <div className={`mt-2 text-[11px] ${xmlMsg.kind === 'ok' ? 'text-emerald-300' : 'text-red-300'}`}>
                  {xmlMsg.text}
                </div>
              )}
              {status?.xml_reimport?.running && (
                <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-violet-500/30 bg-violet-500/10 px-2.5 py-1.5 text-[11px] text-violet-200">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-violet-300" />
                  <span className="truncate">
                    {t('xmlImportingBanner')}
                    {status.xml_reimport.filename ? ` (${status.xml_reimport.filename})` : ''}
                  </span>
                </div>
              )}
              {status?.xml_reimport?.last_error && !status?.xml_reimport?.running && (
                <div className="mt-2 text-[11px] text-red-300">{status.xml_reimport.last_error}</div>
              )}
              {status?.xml_reimport?.last_result && !status?.xml_reimport?.running && (
                <div className="mt-2 text-[11px] text-zinc-400">
                  {t('xmlReimportDonePrefix')}{' '}
                  <span className="text-zinc-200">
                    +{Number(status.xml_reimport.last_result.rows_inserted ?? 0).toLocaleString()} {t('rowsSuffix')}
                  </span>
                </div>
              )}
            </div>
          </div>

          {message && (
            <div
              className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                message.kind === 'ok'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-red-500/30 bg-red-500/10 text-red-300'
              }`}
            >
              {message.kind === 'ok' ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              )}
              <span>{message.text}</span>
            </div>
          )}
        </div>
      </div>

      {/* Config Storage & Backup */}
      <div className="rounded-2xl border border-zinc-800/90 bg-surface-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <HardDrive className="h-4 w-4 shrink-0 text-violet-400" />
              <h3 className="text-xs font-semibold text-zinc-100">{t('storageSectionTitle')}</h3>
              {storageStatus?.active_display_path && (
                <span className="rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-0.5 text-[10.5px] font-medium text-violet-200">
                  {t('storageActiveLabel')}{' '}
                  <span className="font-mono">{storageStatus.active_display_path}</span>
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-zinc-400">{t('storageSectionDesc')}</p>
          </div>
        </div>

        {/* Synced managed files strip */}
        {storageStatus && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
            <span className="mr-1 text-zinc-500">{t('storageManagedFilesLabel')}</span>
            {storageStatus.managed_files.map((f) => (
              <span
                key={f.name}
                className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-950/70 px-2 py-0.5 font-mono text-[10.5px] text-zinc-300"
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    f.exists ? 'bg-emerald-400' : 'bg-zinc-600'
                  }`}
                />
                {f.name}
              </span>
            ))}
          </div>
        )}

        {/* 3 Mode Option Cards */}
        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3">
          {/* Option 1: Local */}
          <button
            type="button"
            disabled={savingStorage}
            onClick={() => {
              setStorageChoice('local')
              setStorageDirty(true)
              setStorageConflict(null)
              setStorageMsg(null)
            }}
            className={`flex flex-col rounded-xl border p-3.5 text-left transition ${
              storageChoice === 'local'
                ? 'border-violet-500/70 bg-violet-500/10'
                : 'border-zinc-800 bg-zinc-950/50 hover:border-zinc-700'
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-100">{t('storageOptLocalTitle')}</span>
                <span
                  className={`h-3.5 w-3.5 rounded-full border ${
                    storageChoice === 'local'
                      ? 'border-4 border-violet-400 bg-zinc-950'
                      : 'border-zinc-600'
                  }`}
                />
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-400">
                {t('storageOptLocalDesc')}
              </p>
            </div>
          </button>

          {/* Option 2: Sync Root / Corbase preset */}
          <div
            role="button"
            tabIndex={syncRootMounted ? 0 : -1}
            onClick={() => {
              if (!syncRootMounted || savingStorage) return
              setStorageChoice('preset')
              setStorageDirty(true)
              setStorageConflict(null)
              setStorageMsg(null)
            }}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && syncRootMounted && !savingStorage) {
                e.preventDefault()
                setStorageChoice('preset')
                setStorageDirty(true)
                setStorageConflict(null)
                setStorageMsg(null)
              }
            }}
            className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition ${
              !syncRootMounted
                ? 'cursor-not-allowed border-zinc-800/70 bg-zinc-950/30 opacity-55'
                : storageChoice === 'preset'
                  ? 'cursor-pointer border-sky-500/70 bg-sky-500/10'
                  : 'cursor-pointer border-zinc-800 bg-zinc-950/50 hover:border-zinc-700'
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-semibold text-zinc-100">
                    {syncRootLabel}
                  </span>
                  <span className="rounded-full border border-sky-500/30 bg-sky-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-sky-300">
                    {t('storageOptPresetBadge')}
                  </span>
                </div>
                <span
                  className={`h-3.5 w-3.5 shrink-0 rounded-full border ${
                    storageChoice === 'preset'
                      ? 'border-4 border-sky-400 bg-zinc-950'
                      : 'border-zinc-600'
                  }`}
                />
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-400">
                {t('storageOptPresetDesc')}
              </p>
              <div className="mt-2 space-y-1 rounded-lg bg-zinc-900/70 px-2.5 py-1.5 font-mono text-[10.5px] text-zinc-300">
                <div className="flex items-center gap-1.5">
                  <FolderOpen className="h-3 w-3 text-violet-400" />
                  <span>{defaultConfigsSubfolder}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <FolderOpen className="h-3 w-3 text-sky-400" />
                  <span>{defaultSyncDataSubfolder}</span>
                </div>
              </div>
            </div>
            <div className="mt-2.5 space-y-2">
              <label
                onClick={(e) => e.stopPropagation()}
                className="flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-300"
              >
                <input
                  type="checkbox"
                  disabled={!syncRootMounted || savingStorage}
                  checked={alsoSetSyncData}
                  onChange={(e) => {
                    setAlsoSetSyncData(e.target.checked)
                    if (storageChoice !== 'preset') {
                      setStorageChoice('preset')
                    }
                    setStorageDirty(true)
                    setStorageConflict(null)
                  }}
                  className="accent-sky-500"
                />
                <span>{t('storageAlsoSetSyncData')}</span>
              </label>
              <div className="rounded-lg border border-sky-500/20 bg-sky-500/5 px-2.5 py-1.5 text-[10.5px] leading-snug text-sky-200/80">
                {t('storageIcloudTip')}
              </div>
            </div>
          </div>

          {/* Option 3: Platform-agnostic custom folder picker */}
          <div
            role="button"
            tabIndex={customCardEnabled ? 0 : -1}
            onClick={() => {
              if (!customCardEnabled || savingStorage) return
              setStorageChoice('custom')
              setStorageDirty(true)
              setStorageConflict(null)
              setStorageMsg(null)
              if (!customSelection) {
                void openFolderPicker()
              }
            }}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && customCardEnabled && !savingStorage) {
                e.preventDefault()
                setStorageChoice('custom')
                setStorageDirty(true)
                setStorageConflict(null)
                setStorageMsg(null)
                if (!customSelection) {
                  void openFolderPicker()
                }
              }
            }}
            className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition ${
              !customCardEnabled
                ? 'cursor-not-allowed border-zinc-800/70 bg-zinc-950/30 opacity-55'
                : storageChoice === 'custom'
                  ? 'cursor-pointer border-emerald-500/70 bg-emerald-500/10'
                  : 'cursor-pointer border-zinc-800 bg-zinc-950/50 hover:border-zinc-700'
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-semibold text-zinc-100">
                    {t('storageOptCustomTitle')}
                  </span>
                  {customStorageMounted && (
                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-300">
                      {customStorageLabel}
                    </span>
                  )}
                </div>
                <span
                  className={`h-3.5 w-3.5 shrink-0 rounded-full border ${
                    storageChoice === 'custom'
                      ? 'border-4 border-emerald-400 bg-zinc-950'
                      : 'border-zinc-600'
                  }`}
                />
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-400">
                {inTauri || customStorageMounted ? t('storageCustomMountedDesc') : t('storageOptCustomDesc')}
              </p>
              {!customStorageMounted && !inTauri && (
                <p className="mt-1.5 text-[10.5px] leading-snug text-zinc-500">
                  {t('storageCustomEnvHint')}
                </p>
              )}
            </div>

            <div className="mt-3" onClick={(e) => e.stopPropagation()}>
              {customSelection ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-zinc-950/80 px-2.5 py-1.5">
                  <div className="min-w-0">
                    <div className="text-[10px] text-zinc-500">{t('storageSelectedPathLabel')}</div>
                    <div className="truncate font-mono text-[11px] text-emerald-300">
                      {customSelection.displayPath}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!customCardEnabled || savingStorage}
                    onClick={() => void openFolderPicker()}
                    className="shrink-0 rounded-md border border-zinc-700 bg-zinc-800 px-2 py-1 text-[10.5px] font-medium text-zinc-200 transition hover:bg-zinc-700 disabled:opacity-50"
                  >
                    {t('storageChangeFolderBtn')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={!customCardEnabled || savingStorage}
                  onClick={() => void openFolderPicker()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-emerald-500/50 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-emerald-400" />
                  <span>{t('storageChooseFolderBtn')}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Not mounted warning */}
        {!syncRootMounted && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>{t('storageNotMountedHint')}</span>
          </div>
        )}

        {/* iCloud stubs warning */}
        {(storageStatus?.icloud_stubs?.length ?? 0) > 0 && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>
              {t('storageIcloudStubsWarn')}{' '}
              <span className="font-mono text-amber-100">
                {(storageStatus?.icloud_stubs ?? []).join(', ')}
              </span>
            </span>
          </div>
        )}

        {/* Conflict / Restore resolution panel */}
        {storageConflict && (
          <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-amber-200">
                  {t('storageConflictTitle')}:{' '}
                  <span className="font-mono text-amber-100">
                    {storageConflict.target_display_path}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-amber-100/80">{t('storageConflictDesc')}</p>
                <div className="mt-2.5 text-[11px] text-amber-200/90">
                  {t('storageConflictFilesLabel')}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {storageConflict.target_files.map((f) => (
                    <span
                      key={f.name}
                      className="rounded-md border border-amber-500/30 bg-zinc-950/60 px-2 py-1 font-mono text-[10.5px] text-amber-100"
                    >
                      {f.name}
                      {f.size_bytes != null ? ` · ${formatSize(f.size_bytes)}` : ''}
                      {f.modified_at ? ` · ${formatTimestamp(f.modified_at)}` : ''}
                    </span>
                  ))}
                  {storageConflict.icloud_stubs.map((stubName) => (
                    <span
                      key={stubName}
                      className="rounded-md border border-amber-500/30 bg-zinc-950/60 px-2 py-1 font-mono text-[10.5px] text-amber-200"
                    >
                      .{stubName}.icloud
                    </span>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={savingStorage}
                    onClick={() => void handleApplyStorage('use_existing')}
                    className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-black transition hover:bg-emerald-400 disabled:opacity-50"
                  >
                    {savingStorage ? t('storageApplyingBtn') : t('storageRestoreBtn')}
                  </button>
                  <button
                    type="button"
                    disabled={savingStorage}
                    onClick={() => void handleApplyStorage('overwrite_target')}
                    className="rounded-lg border border-amber-500/40 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-zinc-800 disabled:opacity-50"
                  >
                    {t('storageOverwriteBtn')}
                  </button>
                  <button
                    type="button"
                    disabled={savingStorage}
                    onClick={() => setStorageConflict(null)}
                    className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-50"
                  >
                    {t('storageCancelBtn')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Action bar + footnotes */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800/80 pt-3">
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>{t('storageSecurityNote')}</span>
          </div>

          <div className="flex items-center gap-2.5">
            {isStorageUnchanged && (
              <span className="text-[11px] text-zinc-500">{t('storageUnchangedHint')}</span>
            )}
            <button
              type="button"
              disabled={applyStorageDisabled}
              onClick={() => void handleApplyStorage()}
              className="rounded-lg bg-violet-600 px-3.5 py-1.5 text-xs font-semibold text-[#ffffff] transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:bg-violet-600"
            >
              {savingStorage ? t('storageApplyingBtn') : t('storageApplyBtn')}
            </button>
          </div>
        </div>

        {storageMsg && (
          <div
            className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
              storageMsg.kind === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-red-500/30 bg-red-500/10 text-red-300'
            }`}
          >
            {storageMsg.kind === 'ok' ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            ) : (
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            )}
            <span>{storageMsg.text}</span>
          </div>
        )}
      </div>

      {/* Recent Imports Log */}
      {status && status.recent_logs.length > 0 && (
        <div className="rounded-2xl border border-zinc-800/90 bg-surface-card p-4">
          <div className="mb-2.5 text-xs font-semibold text-zinc-200">{t('recentImports')}</div>
          <div className="space-y-1.5 text-xs">
            {status.recent_logs.slice(0, 7).map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-zinc-900/60 px-3 py-1.5 text-zinc-300"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-zinc-400">
                    {log.source_kind}
                  </span>
                  <span className="truncate font-mono text-[11px]">{log.filename}</span>
                </div>
                <div className="flex shrink-0 items-center gap-3 text-[11px] text-zinc-400 tabular-nums">
                  <span>{formatTimestamp(log.ingested_at)}</span>
                  <span>
                    +{log.rows_inserted.toLocaleString()} {t('rowsSuffix')}
                    {log.workouts_upserted > 0
                      ? ` · +${log.workouts_upserted.toLocaleString()} ${t('workoutsSuffix')}`
                      : ''}{' '}
                    · <span className={log.status === 'success' ? 'text-emerald-400' : 'text-amber-300'}>{log.status}</span>
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Folder Picker Modal */}
      {pickerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setPickerOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-surface-card p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-zinc-800/80 pb-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <FolderOpen className="h-4 w-4 text-emerald-400" />
                <span>{t('storagePickerTitle')}</span>
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="rounded-lg p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Root switcher when multiple mounted roots are available */}
            {syncRootMounted && customStorageMounted && (
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadBrowse('sync_root', '')}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                    pickerRoot === 'sync_root'
                      ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                      : 'border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {syncRootLabel}
                </button>
                <button
                  type="button"
                  onClick={() => void loadBrowse('custom_root', '')}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                    pickerRoot === 'custom_root'
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                      : 'border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {customStorageLabel}
                </button>
              </div>
            )}

            {/* Path bar + Up + New folder */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1.5 font-mono text-xs text-zinc-200">
                <span className="block truncate">
                  {browseData?.display_path || (pickerRoot === 'custom_root' ? customStorageLabel : syncRootLabel)}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={browseLoading || !browseData?.can_go_up}
                  onClick={() => browseData && void loadBrowse(pickerRoot, browseData.parent_subpath)}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ArrowUp className="h-3 w-3" />
                  <span>{t('storagePickerUpBtn')}</span>
                </button>
                <button
                  type="button"
                  disabled={browseLoading}
                  onClick={() => {
                    setShowNewFolderForm((prev) => !prev)
                    setBrowseError(null)
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-40"
                >
                  <FolderPlus className="h-3 w-3 text-emerald-400" />
                  <span>{t('storagePickerNewFolderBtn')}</span>
                </button>
              </div>
            </div>

            {showNewFolderForm && (
              <form onSubmit={(e) => void handleCreateFolder(e)} className="mt-2.5 flex items-center gap-2">
                <input
                  type="text"
                  autoFocus
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder={t('storagePickerNewFolderPlaceholder')}
                  className="min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={creatingFolder || !newFolderName.trim()}
                  className="shrink-0 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-black hover:bg-emerald-400 disabled:opacity-45"
                >
                  {creatingFolder ? '...' : t('storagePickerCreateBtn')}
                </button>
              </form>
            )}

            {browseError && (
              <div className="mt-2.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-300">
                {browseError}
              </div>
            )}

            {/* Subfolders list */}
            <div className="mt-3 max-h-64 space-y-1 overflow-y-auto rounded-xl border border-zinc-800/80 bg-zinc-950/50 p-2">
              {browseLoading ? (
                <div className="flex items-center justify-center py-8 text-xs text-zinc-400">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-400" />
                  <span>Loading...</span>
                </div>
              ) : (browseData?.folders?.length ?? 0) === 0 ? (
                <div className="py-8 text-center text-xs text-zinc-500">
                  {t('storagePickerEmptyDir')}
                </div>
              ) : (
                browseData?.folders.map((folder) => (
                  <button
                    key={folder.subpath}
                    type="button"
                    onClick={() => void loadBrowse(pickerRoot, folder.subpath)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-zinc-200 transition hover:bg-zinc-900"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Folder className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span className="truncate font-medium">{folder.name}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {folder.has_configs && (
                        <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
                          {t('storagePickerHasConfigsBadge')}
                        </span>
                      )}
                      <ChevronRight className="h-3.5 w-3.5 text-zinc-500" />
                    </div>
                  </button>
                ))
              )}
            </div>

            {browseData && browseData.current_config_files.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-emerald-300">
                <span>{t('storageConflictFilesLabel')}</span>
                <span className="font-mono text-emerald-200">
                  {browseData.current_config_files.join(', ')}
                </span>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800/80 pt-3">
              <div className="text-[11px] text-zinc-500">
                {browseData && !browseData.can_select_current ? t('storagePickerRootSelectHint') : ''}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPickerOpen(false)}
                  className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
                >
                  {t('storageCancelBtn')}
                </button>
                <button
                  type="button"
                  disabled={browseLoading || !browseData?.can_select_current}
                  onClick={handleConfirmFolder}
                  className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-black transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {t('storagePickerSelectCurrentBtn')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
