import type { ReactNode } from 'react'

export type AlertTone = 'info' | 'positive' | 'caution' | 'danger' | 'neutral'

export const ALERT_TONE_CLS: Record<AlertTone, string> = {
  info: 'border-sky-500/30 bg-sky-500/10 text-sky-200',
  positive: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200',
  caution: 'border-amber-500/30 bg-amber-500/10 text-amber-200',
  danger: 'border-rose-500/35 bg-rose-500/10 text-rose-200',
  neutral: 'border-zinc-800 bg-surface-canvas/70 text-zinc-300',
}

export interface AlertProps {
  tone?: AlertTone
  icon?: ReactNode
  title?: ReactNode
  action?: ReactNode
  className?: string
  children?: ReactNode
}

/** Inline status/validation callout following Quiet Precision radii and typography. */
export function Alert({
  tone = 'neutral',
  icon,
  title,
  action,
  className = '',
  children,
}: AlertProps) {
  const role = tone === 'danger' || tone === 'caution' ? 'alert' : 'status'
  return (
    <div
      role={role}
      className={`flex items-start gap-2.5 rounded-panel border px-3 py-2 text-xs leading-relaxed ${ALERT_TONE_CLS[tone]}${className ? ` ${className}` : ''}`}
    >
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <div className="min-w-0 flex-1">
        {title && <div className="font-medium">{title}</div>}
        {children && <div className={title ? 'mt-0.5 text-[11px]' : ''}>{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}
