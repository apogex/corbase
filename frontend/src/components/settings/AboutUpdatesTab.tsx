import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Heart,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import brandIcon from '../../assets/brand-icon.png'
import { useI18n } from '../../i18n/context'
import {
  DEFAULT_DOCS_URL,
  DEFAULT_DOCS_URL_RU,
  DEFAULT_LICENSE_URL,
  DEFAULT_PRIVACY_URL,
  DEFAULT_PRIVACY_URL_RU,
  DEFAULT_SUPPORT_URL,
  DEFAULT_WEBSITE_URL,
  openExternalUrl,
  openThirdPartyLicenses,
  type DesktopAppInfo,
  type UpdateCheckResult,
  type UpdateProgressEvent,
} from '../../utils/platform'
import { Alert, Badge, Button } from '../ui'
import { SafeMarkdown } from '../ui/SafeMarkdown'
import { formatBytes } from './formatBytes'

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'relaunching'
  | 'error'

interface AboutUpdatesTabProps {
  inTauri: boolean
  info: DesktopAppInfo | null
  version: string
  githubUrl: string
  updatePhase: UpdatePhase
  updateBusy: boolean
  updateResult: UpdateCheckResult | null
  updateProgress: UpdateProgressEvent | null
  updateError: string | null
  onCheckUpdates: () => void
  onInstallUpdate: () => void
  onError: (message: string | null) => void
}

export function AboutUpdatesTab({
  inTauri,
  info,
  version,
  githubUrl,
  updatePhase,
  updateBusy,
  updateResult,
  updateProgress,
  updateError,
  onCheckUpdates,
  onInstallUpdate,
  onError,
}: AboutUpdatesTabProps) {
  const { lang, t } = useI18n()

  const handleOpenExternalError = (err: unknown) => {
    onError(err instanceof Error ? err.message : String(err))
  }

  const handleOpenThirdPartyLicenses = async () => {
    onError(null)
    try {
      await openThirdPartyLicenses()
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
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
            <Badge tone="neutral">v{version}</Badge>
            <Badge tone="neutral">AGPLv3</Badge>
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
            onClick={() => void openExternalUrl(DEFAULT_WEBSITE_URL).catch(handleOpenExternalError)}
          >
            <Globe className="h-3.5 w-3.5 text-secondary" />
            <span>{t('aboutWebsite')}</span>
          </Button>
          <Button
            variant="secondary"
            size="md"
            onClick={() =>
              void openExternalUrl(lang === 'ru' ? DEFAULT_DOCS_URL_RU : DEFAULT_DOCS_URL).catch(
                handleOpenExternalError,
              )
            }
          >
            <BookOpen className="h-3.5 w-3.5 text-secondary" />
            <span>{t('aboutDocs')}</span>
          </Button>
          <Button
            variant="secondary"
            size="md"
            onClick={() => void openExternalUrl(githubUrl).catch(handleOpenExternalError)}
          >
            <ExternalLink className="h-3.5 w-3.5 text-secondary" />
            <span>{t('aboutGitHub')}</span>
          </Button>
          <Button
            variant="secondary"
            size="md"
            onClick={() => void openExternalUrl(DEFAULT_SUPPORT_URL).catch(handleOpenExternalError)}
          >
            <Heart className="h-3.5 w-3.5 text-orange-400" />
            <span>{t('aboutSupport')}</span>
          </Button>
          <Button
            variant="secondary"
            size="md"
            onClick={() => void openExternalUrl(DEFAULT_LICENSE_URL).catch(handleOpenExternalError)}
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
              void openExternalUrl(
                lang === 'ru' ? DEFAULT_PRIVACY_URL_RU : DEFAULT_PRIVACY_URL,
              ).catch(handleOpenExternalError)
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
              onClick={onCheckUpdates}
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
                  <Badge tone="caution">v{updateResult.latestVersion}</Badge>
                </div>
                {updateResult.canAutoInstall ? (
                  <Button variant="primary" size="md" onClick={onInstallUpdate}>
                    <Download className="h-3.5 w-3.5" />
                    <span>{t('updatesDownloadBtn')}</span>
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    size="md"
                    onClick={() =>
                      void openExternalUrl(updateResult.releaseUrl).catch(handleOpenExternalError)
                    }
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
                <Button variant="secondary" size="sm" onClick={onCheckUpdates}>
                  <RefreshCw className="h-3 w-3 text-rose-400" />
                  <span>{t('updatesRetryBtn')}</span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    void openExternalUrl(
                      updateResult?.releaseUrl ?? `${githubUrl}/releases/latest`,
                    ).catch(handleOpenExternalError)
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
  )
}
