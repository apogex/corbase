import { useEffect, useRef, useState } from 'react'
import { Check, Copy, ExternalLink, FolderOpen, HardDrive, Heart, X } from 'lucide-react'
import brandIcon from '../assets/brand-icon.png'
import { useI18n } from '../i18n/context'
import {
  DEFAULT_GITHUB_URL,
  DEFAULT_SUPPORT_URL,
  getDesktopAppInfo,
  isTauri,
  openDataFolder,
  openExternalUrl,
  type DesktopAppInfo,
} from '../utils/platform'

interface AboutModalProps {
  open: boolean
  isAppleOs: boolean
  onClose: () => void
}

export function AboutModal({ open, isAppleOs, onClose }: AboutModalProps) {
  const { t } = useI18n()
  const [info, setInfo] = useState<DesktopAppInfo | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState<'data' | 'backups' | 'config' | null>(null)
  const copyTimerRef = useRef<number | null>(null)
  const inTauri = isTauri()

  useEffect(() => {
    if (!open) return
    setErrorMsg(null)
    let active = true
    void getDesktopAppInfo()
      .then((res) => {
        if (active) setInfo(res)
      })
      .catch(() => {
        // fallback defaults handled below
      })
    return () => {
      active = false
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
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  if (!open) return null

  const version = info?.version ?? '1.0.4'
  const githubUrl = info?.githubUrl ?? DEFAULT_GITHUB_URL
  const modKey = isAppleOs ? '⌘' : 'Ctrl+'
  const themeShortcut = isAppleOs ? '⌘⇧L' : 'Ctrl+Shift+L'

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
        {
          key: 'backups',
          label: t('aboutBackupsFolder'),
          path: info.backupsDir,
          openLabel: t('aboutOpenBackups'),
          subfolder: 'backups',
          accent: 'text-emerald-400',
        },
        ...(info.configDir
          ? [
              {
                key: 'config' as const,
                label: t('aboutConfigFolder'),
                path: info.configDir,
                openLabel: t('aboutOpenFolder'),
                subfolder: 'config' as const,
                accent: 'text-sky-400',
              },
            ]
          : []),
      ]
    : []

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('aboutApp')}
        className="w-full max-w-xl rounded-2xl border border-zinc-800 bg-surface-card p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-zinc-800/80 pb-4">
          <div className="flex items-center gap-3">
            <img
              src={brandIcon}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="h-10 w-10 shrink-0 select-none drop-shadow-[0_4px_10px_rgba(255,110,10,0.32)]"
            />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-white">Corbase</h2>
                <span className="rounded-full border border-orange-500/30 bg-orange-500/15 px-2 py-0.5 font-mono text-[10.5px] font-medium text-orange-300">
                  v{version}
                </span>
                <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[10.5px] text-zinc-300">
                  AGPLv3
                </span>
                {info?.platform && info.platform !== 'web' && (
                  <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10.5px] text-zinc-400">
                    {info.platform}
                  </span>
                )}
              </div>
              <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-zinc-400">
                {t('aboutDesc')}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t('aboutClose')}
            className="rounded-lg p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {inTauri && info && (
          <div className="mt-4 space-y-2.5">
            {folderRows.map((row) => {
              const isCopied = copiedKey === row.key
              return (
                <div
                  key={row.key}
                  className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                      {row.key === 'data' && <HardDrive className="h-3.5 w-3.5 text-orange-400" />}
                      <span>{row.label}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleOpenFolder(row.subfolder)}
                      className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 transition hover:border-zinc-500 hover:bg-zinc-800"
                    >
                      <FolderOpen className={`h-3 w-3 ${row.accent}`} />
                      <span>{row.openLabel}</span>
                    </button>
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5 rounded-md border border-zinc-800/60 bg-zinc-900/60 py-1 pr-1 pl-2.5">
                    <div
                      className="min-w-0 flex-1 overflow-x-auto py-0.5 font-mono text-[10.5px] whitespace-nowrap text-zinc-300 select-all"
                      title={row.path}
                    >
                      {row.path}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyPath(row.key, row.path)}
                      title={isCopied ? t('aboutCopied') : t('aboutCopyPath')}
                      aria-label={isCopied ? t('aboutCopied') : t('aboutCopyPath')}
                      className="inline-flex shrink-0 items-center justify-center rounded border border-transparent p-1 text-zinc-400 transition hover:border-zinc-700 hover:bg-zinc-800 hover:text-white"
                    >
                      {isCopied ? (
                        <Check className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3 text-zinc-400" />
                      )}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {errorMsg && (
          <div className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-300">
            {errorMsg}
          </div>
        )}

        {/* Shortcuts */}
        <div className="mt-4 rounded-xl border border-zinc-800/80 bg-zinc-950/40 p-3">
          <div className="mb-2 text-[11px] font-medium text-zinc-400">{t('aboutShortcuts')}</div>
          <div className="space-y-1.5 text-xs text-zinc-300">
            <div className="flex items-center justify-between">
              <span>{t('aboutShortcutAi')}</span>
              <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-300">
                {modKey}K
              </kbd>
            </div>
            <div className="flex items-center justify-between">
              <span>{t('aboutShortcutMetrics')}</span>
              <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-300">
                {modKey}B
              </kbd>
            </div>
            <div className="flex items-center justify-between">
              <span>{t('aboutShortcutViews')}</span>
              <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-300">
                1 – 7
              </kbd>
            </div>
            <div className="flex items-center justify-between">
              <span>{t('aboutShortcutLang')}</span>
              <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-300">
                {modKey}T
              </kbd>
            </div>
            <div className="flex items-center justify-between">
              <span>{t('aboutShortcutTheme')}</span>
              <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-300">
                {themeShortcut}
              </kbd>
            </div>
            {inTauri && (
              <div className="flex items-center justify-between">
                <span>{t('aboutShortcutZoom')}</span>
                <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-300">
                  {modKey}+ / − / 0
                </kbd>
              </div>
            )}
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between gap-2 border-t border-zinc-800/80 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void openExternalUrl(githubUrl)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800"
            >
              <ExternalLink className="h-3.5 w-3.5 text-zinc-400" />
              <span>{t('aboutGitHub')}</span>
            </button>
            <button
              type="button"
              onClick={() => void openExternalUrl(DEFAULT_SUPPORT_URL)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-orange-500/30 bg-orange-500/10 px-3 py-1.5 text-xs font-medium text-orange-200 transition hover:border-orange-500/50 hover:bg-orange-500/20"
            >
              <Heart className="h-3.5 w-3.5 text-orange-400" />
              <span>{t('aboutSupport')}</span>
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
          >
            {t('aboutClose')}
          </button>
        </div>
      </div>
    </div>
  )
}
