import { Activity, Loader2 } from 'lucide-react'
import type { IngestStatusResponse } from '../../api/client'
import { Badge, Button } from '../../components/ui'
import { useI18n } from '../../i18n/context'

interface SummaryEmptyStateProps {
  loading: boolean
  ingestStatus?: IngestStatusResponse | null
  onOpenUpload: () => void
}

export function SummaryEmptyState({
  loading,
  ingestStatus,
  onOpenUpload,
}: SummaryEmptyStateProps) {
  const { t } = useI18n()

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-secondary">
        {t('loadingTelemetry')}
      </div>
    )
  }

  const isXmlImporting = Boolean(ingestStatus?.xml_reimport?.running)
  const isRecomputing = Boolean(
    ingestStatus?.analytics_recompute?.running || ingestStatus?.analytics_recompute?.pending,
  )
  const isWatching = Boolean(ingestStatus?.watcher_ingesting)
  if (isXmlImporting || isRecomputing || isWatching) {
    const title = isXmlImporting
      ? t('summaryImportingXmlTitle')
      : isRecomputing
        ? t('summaryComputingTitle')
        : t('summaryWatchingTitle')
    const desc = isRecomputing ? t('summaryComputingDesc') : t('summaryImportingXmlDesc')
    const filename = ingestStatus?.xml_reimport?.filename
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <Loader2 className="h-10 w-10 animate-spin text-orange-400" />
        <h2 className="text-lg font-semibold text-primary">{title}</h2>
        {isXmlImporting && filename && (
          <Badge tone="neutral" className="font-mono">
            {filename}
          </Badge>
        )}
        <p className="max-w-md text-xs leading-relaxed text-secondary">{desc}</p>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
      <Activity className="h-10 w-10 text-orange-400" />
      <h2 className="text-lg font-semibold text-primary">{t('noHealthDataTitle')}</h2>
      <p className="max-w-md text-xs text-secondary">{t('noHealthDataDesc')}</p>
      <Button variant="primary" size="md" onClick={onOpenUpload}>
        {t('importHealthData')}
      </Button>
    </div>
  )
}
