import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  FolderDown,
  Loader2,
  RefreshCw,
  UploadCloud,
} from 'lucide-react'
import { api, type IngestStatusResponse } from '../api/client'
import { useI18n } from '../i18n/context'
import { formatDate, formatDateTime } from '../utils/format'

interface SyncPageProps {
  ingestStatus: IngestStatusResponse | null
  onIngested: () => void
}

export function SyncPage({ ingestStatus, onIngested }: SyncPageProps) {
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
    refresh()
    const timer = window.setInterval(refresh, 5000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [])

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
    <div className="space-y-5 p-6">
      {/* Header Card */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-800/90 bg-[#0e0e13] p-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
            <UploadCloud className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-sm font-semibold text-white">{t('syncImportTitle')}</h2>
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
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Left Column: Auto-Sync Channels + Status */}
        <div className="space-y-4">
          {/* Channel 1: Universal ~/Downloads Auto-Sync */}
          <div className="rounded-2xl border border-zinc-800/90 bg-[#0e0e13] p-4">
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
          <div className="rounded-2xl border border-zinc-800/90 bg-[#0e0e13] p-4">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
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
            <p className="text-xs text-zinc-400">
              {t('icloudHint')}{' '}
              <code className="rounded bg-zinc-800 px-1.5 py-0.5 text-sky-300">
                {status?.inbox_display_path || `${syncRootLabel} / HealthSync`}
              </code>
            </p>
            <form onSubmit={(e) => void handleSaveFolder(e)} className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-zinc-500">{t('icloudFolderLabel')}:</span>
              <div className="flex min-w-0 flex-1 items-center overflow-hidden rounded-lg border border-zinc-700 bg-zinc-950/70">
                <span className="shrink-0 border-r border-zinc-800 bg-zinc-900 px-2 py-1.5 text-[11px] text-zinc-400">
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
          <div className="rounded-2xl border border-zinc-800/90 bg-[#0e0e13] px-4 py-3">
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
        <div className="flex flex-col justify-between rounded-2xl border border-zinc-800/90 bg-[#0e0e13] p-5">
          <div>
            <div
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-5 py-9 text-center transition ${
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
            <div className="mt-4 border-t border-zinc-800/80 pt-4">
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
              className={`mt-4 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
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

      {/* Recent Imports Log */}
      {status && status.recent_logs.length > 0 && (
        <div className="rounded-2xl border border-zinc-800/90 bg-[#0e0e13] p-4">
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
    </div>
  )
}
