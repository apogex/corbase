import type { ReactNode } from 'react'

export interface SegmentedOption<T extends string> {
  value: T
  label: ReactNode
  title?: string
  ariaLabel?: string
  icon?: ReactNode
}

interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>
  value: T
  onChange: (value: T) => void
  ariaLabel: string
  size?: 'sm' | 'md' | 'lg'
  accent?: 'orange' | 'active'
  fullWidth?: boolean
  className?: string
}

/** Compact segmented pill/tab selector following concentric radius tokens. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'sm',
  accent = 'active',
  fullWidth = false,
  className = '',
}: SegmentedControlProps<T>) {
  const buttonSizeCls =
    size === 'sm'
      ? 'h-6 px-2.5 text-xs'
      : size === 'lg'
        ? 'h-9 px-3.5 text-xs'
        : 'h-7 px-3 text-xs'

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`${
        fullWidth ? 'flex w-full' : 'inline-flex'
      } items-center gap-0.5 rounded-control border border-zinc-800 bg-zinc-900/90 p-0.5 ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value
        const activeCls =
          accent === 'orange'
            ? 'bg-orange-500 font-semibold text-black'
            : 'bg-surface-active font-medium text-zinc-100 shadow-sm ring-1 ring-zinc-700/80'

        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            aria-pressed={active}
            title={opt.title}
            aria-label={opt.ariaLabel}
            className={`${
              fullWidth ? 'flex-1' : ''
            } inline-flex items-center justify-center gap-1.5 rounded-control-sm transition ${buttonSizeCls} ${
              active ? activeCls : 'font-medium text-zinc-400 hover:text-white'
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        )
      })}
    </div>
  )
}
