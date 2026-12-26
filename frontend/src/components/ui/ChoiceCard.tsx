import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { Check } from 'lucide-react'
import { FOCUS_RING_CLS } from './Button'

export function getChoiceCardClassName(selected: boolean, className = ''): string {
  const stateCls = selected
    ? 'border-orange-500/75 bg-surface-elevated shadow-sm'
    : 'border-zinc-800 bg-surface-canvas hover:border-zinc-700'
  return `group relative flex w-full flex-col rounded-panel border p-3.5 text-left transition ${FOCUS_RING_CLS} disabled:cursor-not-allowed disabled:opacity-45 ${stateCls}${className ? ` ${className}` : ''}`
}

export interface ChoiceCardProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'title'> {
  selected: boolean
  title: ReactNode
  description?: ReactNode
  icon?: ReactNode
  badge?: ReactNode
  hideCheck?: boolean
}

/** Neutral radio-style choice card following Quiet Precision 90/8/2 outline-only selection. */
export function ChoiceCard({
  selected,
  title,
  description,
  icon,
  badge,
  hideCheck = false,
  type = 'button',
  className = '',
  children,
  ...rest
}: ChoiceCardProps) {
  return (
    <button
      type={type}
      aria-pressed={selected}
      className={getChoiceCardClassName(selected, className)}
      {...rest}
    >
      <div className="flex w-full items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {icon}
          <span className="truncate text-xs font-semibold text-zinc-100">{title}</span>
          {badge}
        </div>
        {selected && !hideCheck && (
          <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-orange-400" />
        )}
      </div>
      {description && (
        <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-400">{description}</p>
      )}
      {children}
    </button>
  )
}
