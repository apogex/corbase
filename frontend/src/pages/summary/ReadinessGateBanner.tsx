import type { SummaryResponse } from '../../api/client'
import { useI18n } from '../../i18n/context'
import { parseStatusDot } from './helpers'

interface ReadinessGateBannerProps {
  readiness: NonNullable<SummaryResponse['readiness']>
}

export function ReadinessGateBanner({ readiness }: ReadinessGateBannerProps) {
  const { t } = useI18n()

  const gateStyles =
    readiness.status === 'GO'
      ? {
          wrap: 'border-emerald-500/55 bg-surface-card',
          badge: 'border border-emerald-500/55 bg-surface-canvas text-emerald-300',
        }
      : readiness.status === 'CAUTION'
        ? {
            wrap: 'border-amber-500/65 bg-surface-card',
            badge: 'border border-amber-500/60 bg-surface-canvas text-amber-300',
          }
        : {
            wrap: 'border-rose-500/65 bg-surface-card',
            badge: 'border border-rose-500/60 bg-surface-canvas text-rose-300',
          }

  return (
    <div className={`rounded-card border p-4 ${gateStyles.wrap}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium uppercase tracking-wider text-zinc-300">
          {t('readinessGate')}
        </span>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${gateStyles.badge}`}>
          {readiness.status === 'GO'
            ? t('readinessGo')
            : readiness.status === 'CAUTION'
              ? t('readinessCaution')
              : readiness.status === 'NO-GO'
                ? t('readinessNoGo')
                : readiness.status}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-zinc-200">
        {readiness.reasons.map((r, idx) => {
          const { dotClass, text } = parseStatusDot(r)
          return (
            <span key={idx} className="inline-flex items-center gap-1.5">
              <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
              <span>{text}</span>
            </span>
          )
        })}
      </div>
    </div>
  )
}
