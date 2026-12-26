import type { ReactNode } from 'react'
import { InfoTooltip } from '../../components/ui'

export { InfoTooltip }

interface FieldProps {
  label: ReactNode
  hint?: ReactNode
  tooltip?: ReactNode
  error?: string
  dirty?: boolean
  children: ReactNode
}

/**
 * Athlete Settings field wrapper with left-aligned label, optional tooltip,
 * and left-aligned error text. Unsaved state is indicated by the amber border/tint on the control itself.
 */
export function Field({
  label,
  hint,
  tooltip,
  error,
  children,
}: FieldProps) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="flex min-w-0 items-center truncate text-xs font-medium leading-4 text-zinc-300">{label}</span>
          {tooltip && <InfoTooltip text={tooltip} />}
        </div>
        {hint && <span className="shrink-0 text-[11px] text-zinc-500">{hint}</span>}
      </div>
      {children}
      {error && (
        <p role="alert" className="px-1 text-left text-[11px] leading-snug text-rose-400">
          {error}
        </p>
      )}
    </div>
  )
}
