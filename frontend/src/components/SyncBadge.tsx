import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  FolderDown,
  Loader2,
  RefreshCw,
  UploadCloud,
  X,
} from 'lucide-react'
import { api, type IngestStatusResponse } from '../api/client'
import { useI18n } from '../i18n/context'
import { formatDate, formatDateTime } from '../utils/format'

interface UploadModalProps {
  open: boolean
  onClose: () => void
  ingestStatus: IngestStatusResponse | null
  onIngested: () => void
}

export function UploadModal({ open, onClose, ingestStatus, onIngested }: UploadModalProps) {
  const { lang, t } = useI18n()
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [liveStatus, setLiveStatus] = useState<IngestStatusResponse | null>(ingestStatus)

  const [folderInput, setFolderInput] = useState(ingestStatus?.icloud_subfolder || 'HealthSync')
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

  useEffect(() => {
    setLiveStatus(ingestStatus)
  }, [ingestStatus])

  useEffect(() => {
    if (open) {
      setFolderDirty(false)
      setFolderMsg(null)
      setFolderInput(ingestStatus?.icloud_subfolder || liveStatus?.icloud_subfolder || 'HealthSync')
      setDlDirty(false)
      setDlMsg(null)
      setDlEnabled(ingestStatus?.watch_downloads ?? liveStatus?.watch_downloads ?? true)
      setDlPrefix(ingestStatus?.downloads_prefix || liveStatus?.downloads_prefix || 'healthsave')
      setXmlMsg(null)
      setScanMsg(null)
      setXmlReplaceWin(ingestStatus?.xml_replace_window ?? liveStatus?.xml_replace_window ?? false)
      setXmlWinDays(ingestStatus?.xml_replace_window_days ?? liveStatus?.xml_replace_window_days ?? 90)
    }
  }, [open])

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
    if (!open) return
    let active = true
    const refresh = () => {
      void api
        .getIngestStatus()
        .then((res) => {
          if (active) setLiveStatus(res)
        })
        .catch(() => {})
    }
    refresh()
    const timer = window.setInterval(refresh, 5000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  useEffect(() => {
    const runningNow = Boolean(liveStatus?.xml_reimport?.running)
    if (prevXmlRunningRef.current && !runningNow) {
      onIngested()
    }
    prevXmlRunningRef.current = runningNow
  }, [liveStatus?.xml_reimport?.running, onIngested])

  if (!open) return null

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
      const res = await api.uploadJson(file, {
        replace_window: xmlReplaceWin,
        replace_window_days: xmlWinDays,
      })
      const st = String(res.ingest?.status ?? 'success')
      const ins = Number(res.ingest?.rows_inserted ?? 0)
      setMessage({
        kind: 'ok',
        text:
          st === 'started'
            ? `"${file.name}" — ${t('xmlUploadStarted')}`
            : st === 'skipped'
              ? `"${file.name}" — skipped duplicate`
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

  const formatTimestamp = (iso: string | null | undefined) => formatDateTime(iso, lang)

  const downloadsActive = (status?.downloads_mounted ?? true) && dlEnabled
  const syncRootLabel = status?.sync_root_label || 'Sync Folder'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-800 bg-[#111520] p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">{t('syncImportTitle')}</h2>
            <p className="text-xs text-slate-400">{t('syncImportDesc')}</p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Auto-Sync Channels: Downloads + iCloud Drive */}
        <div className="mb-4 space-y-3">
          {/* Channel 1: Universal ~/Downloads Auto-Sync */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3.5">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <FolderDown className="h-4 w-4 text-emerald-400" />
                <span>{t('downloadsSyncTitle')}</span>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                    downloadsActive
                      ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      : status?.downloads_mounted === false
                        ? 'border border-amber-500/30 bg-amber-500/10 text-amber-300'
                        : 'border border-slate-700 bg-slate-800 text-slate-400'
                  }`}
                >
                  {downloadsActive
                    ? t('connectedBadge')
                    : status?.downloads_mounted === false
                      ? t('disconnectedBadge')
                      : t('downloadsDisabledBadge')}
                </span>
              </div>
            </div>
            <p className="text-[11.5px] text-slate-400">{t('downloadsHint')}</p>
            <form onSubmit={(e) => void handleSaveDownloads(e)} className="mt-2.5 flex flex-wrap items-center gap-2">
              <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/60 px-2.5 py-1 text-[11px] text-slate-300">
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

              <div className="flex min-w-0 flex-1 items-center overflow-hidden rounded-lg border border-slate-700 bg-slate-950/70">
                <span className="shrink-0 border-r border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-400">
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
                  className="min-w-0 flex-1 bg-transparent px-2 py-1 font-mono text-xs text-slate-200 focus:outline-none"
                />
                <span className="shrink-0 pr-2 font-mono text-[11px] text-slate-500">*.json|.zip</span>
              </div>

              <button
                type="submit"
                disabled={savingDl || dlPrefix.trim().length < 3}
                className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                {savingDl ? '...' : t('saveFolderBtn')}
              </button>
            </form>
            {dlMsg && (
              <div
                className={`mt-1.5 text-[11px] ${
                  dlMsg.kind === 'ok' ? 'text-emerald-300' : 'text-red-300'
                }`}
              >
                {dlMsg.text}
              </div>
            )}
          </div>

          {/* Channel 2: iCloud Drive Auto-Sync */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3.5">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <Cloud className="h-4 w-4 text-sky-400" />
                <span>{t('icloudSyncTitle')}</span>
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
            <p className="text-[11.5px] text-slate-400">
              {t('icloudHint')}{' '}
              <code className="rounded bg-slate-800 px-1.5 py-0.5 text-sky-300">
                {status?.inbox_display_path || `${syncRootLabel} / HealthSync`}
              </code>
            </p>
            <form onSubmit={(e) => void handleSaveFolder(e)} className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500">{t('icloudFolderLabel')}:</span>
              <div className="flex min-w-0 flex-1 items-center overflow-hidden rounded-lg border border-slate-700 bg-slate-950/70">
                <span className="shrink-0 border-r border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-400">
                  {syncRootLabel} /
                </span>
                <input
                  type="text"
                  list="icloud-folders-list"
                  value={folderInput}
                  onChange={(e) => {
                    setFolderInput(e.target.value)
                    setFolderDirty(true)
                  }}
                  placeholder="HealthSync"
                  className="min-w-0 flex-1 bg-transparent px-2 py-1 text-xs text-slate-200 focus:outline-none"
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
                className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                {savingFolder ? '...' : t('saveFolderBtn')}
              </button>
            </form>
            {folderMsg && (
              <div
                className={`mt-1.5 text-[11px] ${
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

          {/* Shared Auto-Sync Scan Controls (~/Downloads + iCloud Drive) */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/40 px-3.5 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[11px] text-slate-400">
                  {bgActive && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />}
                  <span>
                    {t('lastScanLabel')}{' '}
                    <span className="text-slate-200">{formatTimestamp(status?.watcher_last_scan_at)}</span>
                  </span>
                </div>
                <div className="mt-0.5 text-[10.5px] text-slate-500">
                  {t('autoSyncSourcesHint')} {syncRootLabel}
                </div>
              </div>
              <button
                type="button"
                disabled={scanning || busy}
                onClick={() => void handleScanNow()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-emerald-500/50 hover:text-white disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 text-emerald-400 ${scanning ? 'animate-spin' : ''}`} />
                <span>{scanning ? t('checkingNowBtn') : t('checkNowBtn')}</span>
              </button>
            </div>
            {(status?.ignored_files?.length ?? 0) > 0 && (
              <div className="mt-2 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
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
                className={`mt-1.5 text-[11px] ${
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

        {/* Unified Manual Upload Dropzone (.json / .zip / .xml) */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3.5">
          <div
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-5 text-center transition ${
              dragging
                ? 'border-rose-500 bg-rose-500/10'
                : 'border-slate-700 bg-slate-950/40 hover:border-slate-600'
            }`}
          >
            <UploadCloud className="mb-2 h-7 w-7 text-rose-400" />
            <p className="text-xs text-slate-300">
              {t('dropJsonPrefix')} <code className="text-rose-300">.json</code> /{' '}
              <code className="text-rose-300">.zip</code> /{' '}
              <code className="text-violet-300">.xml</code> {t('dropJsonSuffix')}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">{t('uploadFormatsHint')}</p>
            <label className="mt-2.5 cursor-pointer rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-rose-500">
              {busy ? '...' : t('chooseJsonFile')}
              <input
                type="file"
                accept=".json,.zip,.xml,application/json,application/zip,text/xml,application/xml"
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
          <div className="mt-3 border-t border-slate-800/80 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/60 px-2.5 py-1 text-[11px] text-slate-200">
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
                <span className="text-[11px] text-slate-400">{t('xmlWindowDaysLabel')}:</span>
                <select
                  value={xmlWinDays}
                  disabled={!xmlReplaceWin || savingXmlCfg || Boolean(status?.xml_reimport?.running)}
                  onChange={(e) => void handleSaveXmlSettings(xmlReplaceWin, Number(e.target.value))}
                  className="rounded-lg border border-slate-700 bg-slate-950/70 px-2 py-1 text-[11px] text-slate-200 focus:outline-none disabled:opacity-45"
                >
                  <option value={30}>{t('xmlWindow30d')}</option>
                  <option value={90}>{t('xmlWindow90d')}</option>
                  <option value={180}>{t('xmlWindow180d')}</option>
                  <option value={365}>{t('xmlWindow365d')}</option>
                  <option value={0}>{t('xmlWindowAll')}</option>
                </select>
              </div>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-400">
              {xmlReplaceWin ? t('xmlReplaceHint') : t('xmlSkipHint')}
            </p>
            {xmlMsg && (
              <div className={`mt-1.5 text-[11px] ${xmlMsg.kind === 'ok' ? 'text-emerald-300' : 'text-red-300'}`}>
                {xmlMsg.text}
              </div>
            )}
            {status?.xml_reimport?.running && (
              <div className="mt-2 flex items-center gap-2 rounded-lg border border-violet-500/30 bg-violet-500/10 px-2.5 py-1.5 text-[11px] text-violet-200">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-violet-300" />
                <span className="truncate">
                  {t('xmlImportingBanner')}
                  {status.xml_reimport.filename ? ` (${status.xml_reimport.filename})` : ''}
                </span>
              </div>
            )}
            {status?.xml_reimport?.last_error && !status?.xml_reimport?.running && (
              <div className="mt-1.5 text-[11px] text-red-300">{status.xml_reimport.last_error}</div>
            )}
            {status?.xml_reimport?.last_result && !status?.xml_reimport?.running && (
              <div className="mt-1.5 text-[11px] text-slate-400">
                {t('xmlReimportDonePrefix')}{' '}
                <span className="text-slate-200">
                  +{Number(status.xml_reimport.last_result.rows_inserted ?? 0).toLocaleString()} {t('rowsSuffix')}
                </span>
              </div>
            )}
          </div>
        </div>

        {message && (
          <div
            className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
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

        <div className="mt-4 flex items-center justify-between">
          <div className="text-[11px] text-slate-400">
            {t('latestSample')}{' '}
            <span className="text-slate-200">
              {formatDate(status?.latest_sample_day, lang, { alwaysShowYear: true })}
            </span>
          </div>
          <button
            onClick={handleRecompute}
            disabled={busy}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
            <span>{t('recomputeAnalytics')}</span>
          </button>
        </div>

        {status && status.recent_logs.length > 0 && (
          <div className="mt-4 border-t border-slate-800 pt-3">
            <div className="mb-1.5 text-[11px] font-medium text-slate-400">{t('recentImports')}</div>
            <div className="max-h-36 space-y-1 overflow-y-auto text-[11px]">
              {status.recent_logs.slice(0, 8).map((log) => (
                <div
                  key={log.id}
                  className="flex items-center justify-between gap-2 rounded bg-slate-900/60 px-2.5 py-1 text-slate-300"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[9.5px] font-medium uppercase tracking-wide text-slate-400">
                      {log.source_kind}
                    </span>
                    <span className="truncate font-mono text-[10.5px]">{log.filename}</span>
                  </div>
                  <span className="shrink-0 text-slate-400">
                    +{log.rows_inserted.toLocaleString()} {t('rowsSuffix')} · {log.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
