import { AlertTriangle, Loader2, Trash2, X } from 'lucide-react'
import { useI18n } from '../../i18n/context'
import { Alert, Button, FOCUS_RING_CLS, Modal } from '../ui'

interface ResetDataModalProps {
  open: boolean
  hasBackups: boolean
  backupsCount: number
  includeBackups: boolean
  onIncludeBackupsChange: (checked: boolean) => void
  hasSyncedFolder: boolean
  activeDisplayPath?: string
  includeSyncedConfigs: boolean
  onIncludeSyncedConfigsChange: (checked: boolean) => void
  resettingData: boolean
  resetErrorMsg: string | null
  onClose: () => void
  onConfirm: () => void
}

export function ResetDataModal({
  open,
  hasBackups,
  backupsCount,
  includeBackups,
  onIncludeBackupsChange,
  hasSyncedFolder,
  activeDisplayPath,
  includeSyncedConfigs,
  onIncludeSyncedConfigsChange,
  resettingData,
  resetErrorMsg,
  onClose,
  onConfirm,
}: ResetDataModalProps) {
  const { t } = useI18n()

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!resettingData) onClose()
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
          onClick={onClose}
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
          onChange={(e) => onIncludeBackupsChange(e.target.checked)}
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
          onChange={(e) => onIncludeSyncedConfigsChange(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-rose-500 disabled:opacity-50"
        />
        <div className="min-w-0 flex-1">
          <div className={hasSyncedFolder ? 'font-medium text-primary' : 'font-medium text-secondary'}>
            {t('resetIncludeSyncedLabel')}
          </div>
          {hasSyncedFolder ? (
            <div className="mt-1 text-[11px] leading-relaxed text-secondary">
              <span>{t('resetSyncedFolderHint')} </span>
              <span className="font-mono text-body">{activeDisplayPath}</span>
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
          onClick={onClose}
        >
          {t('backupsCancelBtn')}
        </Button>
        <Button
          variant="danger-solid"
          size="md"
          disabled={resettingData}
          onClick={onConfirm}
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
  )
}
