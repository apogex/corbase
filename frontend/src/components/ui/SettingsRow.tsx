import type { ReactNode } from 'react'

export interface SettingsRowProps {
  title: ReactNode
  subtitle?: ReactNode
  icon?: ReactNode
  control: ReactNode
  className?: string
}

/** Standard recessed horizontal settings row matching Quiet Precision layout spec. */
export function SettingsRow({
  title,
  subtitle,
  icon,
  control,
  className = '',
}: SettingsRowProps) {
  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-panel border border-zinc-800/80 bg-surface-canvas/60 px-3.5 py-3${className ? ` ${className}` : ''}`}
    >
      <div className="flex min-w-0 items-center gap-3">
        {icon && (
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-zinc-800 bg-surface-card text-zinc-300">
            {icon}
          </div>
        )}
        <div className="min-w-0">
          <div className="truncate text-xs font-medium text-zinc-200">{title}</div>
          {subtitle && (
            <div className="mt-0.5 text-[11px] leading-snug text-zinc-400">{subtitle}</div>
          )}
        </div>
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  )
}
