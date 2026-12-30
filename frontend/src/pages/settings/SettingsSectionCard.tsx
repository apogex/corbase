import type { ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Badge, FOCUS_RING_CLS } from '../../components/ui'
import { useI18n } from '../../i18n/context'

interface SettingsSectionCardProps {
  icon: ReactNode
  title: string
  subtitle?: string
  summary?: ReactNode
  open: boolean
  onToggle: () => void
  dirty?: boolean
  customized?: boolean
  customizedLabel?: string
  errorCount?: number
  headerRight?: ReactNode
  children: ReactNode
}

/**
 * Collapsible section card used on both Basic and Expert tabs of Athlete Settings.
 * Supports live right-side summary, unsaved amber dot, customized/error badges,
 * and an optional interactive control in the header (e.g. Race Goal toggle).
 */
export function SettingsSectionCard({
  icon,
  title,
  subtitle,
  summary,
  open,
  onToggle,
  dirty = false,
  customized = false,
  customizedLabel,
  errorCount = 0,
  headerRight,
  children,
}: SettingsSectionCardProps) {
  const { t } = useI18n()
  return (
    <section className="overflow-hidden rounded-card border border-subtle/90 bg-surface-card">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className={`flex min-w-[min(170px,100%)] flex-1 items-center gap-3 rounded-control text-left transition hover:opacity-90 ${FOCUS_RING_CLS}`}
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-subtle bg-surface-canvas text-body-muted">
            {icon}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold tracking-[-0.01em] text-primary">
                {title}
              </h2>
              {!open && dirty && errorCount === 0 && (
                <span
                  aria-label={t('settingsUnsavedChanges')}
                  className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
                />
              )}
              {customized && customizedLabel && (
                <Badge tone="neutral">{customizedLabel}</Badge>
              )}
              {errorCount > 0 && (
                <Badge tone="danger">{errorCount}</Badge>
              )}
            </div>
            {subtitle && (
              <p className="mt-0.5 truncate text-[11px] text-secondary">{subtitle}</p>
            )}
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-2.5">
          {summary && !headerRight && (
            <span className="hidden text-xs tabular-nums text-secondary sm:inline">
              {summary}
            </span>
          )}
          {headerRight}
          <button
            type="button"
            aria-expanded={open}
            aria-label={title}
            onClick={onToggle}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-control text-secondary transition hover:bg-surface-subtle/70 hover:text-primary ${FOCUS_RING_CLS}`}
          >
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {open && (
        <div className="border-t border-subtle/70 px-5 pt-4 pb-5">
          {children}
        </div>
      )}
    </section>
  )
}
