import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  Copy,
  Database,
  FolderOpen,
  HardDrive,
  Loader2,
  Lock,
  LockOpen,
  Plus,
  RotateCcw,
  Settings,
  Trash2,
  X,
} from 'lucide-react'
import { api, type BackupsListResponse, type StorageStatusResponse } from '../../api/client'
import { useI18n } from '../../i18n/context'
import { openDataFolder, type DesktopAppInfo } from '../../utils/platform'
import { Alert, Badge, Button, FOCUS_RING_CLS } from '../ui'
import { formatBytes } from './formatBytes'

interface FoldersBackupsTabProps {
  inTauri: boolean
  info: DesktopAppInfo | null
  hasSyncedFolder: boolean
  onStorageStatusChange: (status: StorageStatusResponse) => void
  onBackupsCountChange: (count: number) => void
  onOpenResetModal: () => void
  onDataRestored?: () => void
  onError: (message: string | null) => void
}

export function FoldersBackupsTab({
  inTauri,
  info,
  hasSyncedFolder,
  onStorageStatusChange,
  onBackupsCountChange,
  onOpenResetModal,
  onDataRestored,
  onError,
}: FoldersBackupsTabProps) {
  const { lang, t } = useI18n()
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
  const copyTimerRef = useRef<number | null>(null)
  const backupPasswordInputRef = useRef<HTMLInputElement | null>(null)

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
      onBackupsCountChange(res.backups.length)
    } catch (err) {
      setBackupErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBackupsLoading(false)
    }
  }

  useEffect(() => {
    void loadBackups()
    void api
      .getStorageConfig()
      .then((res) => onStorageStatusChange(res))
      .catch(() => {})
  }, [])

  const handleOpenFolder = async (subfolder?: 'backups' | 'config') => {
    onError(null)
    try {
      await openDataFolder(subfolder)
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err))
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
      onError(err instanceof Error ? err.message : String(err))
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
      setBackupsData((prev) => (prev ? { ...prev, backups: res.backups } : prev))
      onBackupsCountChange(res.backups.length)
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
        .then((st) => onStorageStatusChange(st))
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

  return (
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

        <Alert
          tone="caution"
          icon={<Lock className="h-3.5 w-3.5 shrink-0 text-amber-400" />}
          className="mt-2.5"
        >
          <span>{t('backupsNoSecretsWarn')}</span>
        </Alert>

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
          <Button variant="danger" size="md" onClick={onOpenResetModal}>
            <Trash2 className="h-3.5 w-3.5" />
            <span>{t('dangerZoneBtn')}</span>
          </Button>
        </div>
      </div>
    </>
  )
}
