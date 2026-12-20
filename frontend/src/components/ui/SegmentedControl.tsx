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
  const trackSizeCls =
    size === 'sm'
      ? 'gap-0.5 rounded-[8px] p-0.5'
      : size === 'lg'
        ? 'gap-1 rounded-[10px] p-1'
        : 'gap-0.5 rounded-[9px] p-[3px]'

  const buttonSizeCls =
    size === 'sm'
      ? 'h-6 rounded-[6px] px-2.5 text-xs'
      : size === 'lg'
        ? 'h-8 rounded-[6px] px-3.5 text-xs'
        : 'h-[26px] rounded-[6px] px-3 text-xs'

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`${
        fullWidth ? 'flex w-full' : 'inline-flex'
      } items-center border border-zinc-800/70 bg-[var(--color-segment-track)] ${trackSizeCls} ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value
        const activeCls =
          accent === 'orange'
            ? 'bg-orange-500 font-semibold text-black shadow-sm'
            : 'bg-[var(--color-segment-thumb)] font-medium text-zinc-100 shadow-[var(--shadow-segment-thumb)]'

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
            } inline-flex items-center justify-center gap-1.5 transition ${buttonSizeCls} ${
              active ? activeCls : 'font-medium text-zinc-400 hover:text-zinc-100'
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
