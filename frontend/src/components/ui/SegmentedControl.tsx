import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { FOCUS_RING_CLS } from './Button'

export interface SegmentedOption<T extends string> {
  value: T
  label?: ReactNode
  title?: string
  ariaLabel?: string
  icon?: ReactNode
}

export type SegmentedSize = 'sm' | 'md' | 'lg'
export type SegmentedShape = 'default' | 'pill'

export function getSegmentedSizeClasses(size: SegmentedSize): { track: string; button: string } {
  if (size === 'sm') {
    return {
      track: 'gap-0.5 rounded-control p-0.5',
      button: 'h-6 rounded-control-sm px-2.5 text-xs',
    }
  }
  if (size === 'lg') {
    return {
      track: 'gap-1 rounded-panel p-1',
      button: 'h-8 rounded-control px-3.5 text-xs',
    }
  }
  return {
    track: 'gap-0.5 rounded-control p-[3px]',
    button: 'h-7 rounded-control-sm px-3 text-xs',
  }
}

export function getSegmentedTrackClassName(
  size: SegmentedSize,
  opts?: {
    fullWidth?: boolean
    equalWidth?: boolean
    wrap?: boolean
    shape?: SegmentedShape
    dirty?: boolean
    className?: string
  },
): string {
  const { track: trackSizeCls } = getSegmentedSizeClasses(size)
  const resolvedTrackCls =
    opts?.shape === 'pill' ? 'gap-1 rounded-pill p-1' : trackSizeCls
  const layout = opts?.fullWidth
    ? 'flex w-full'
    : opts?.equalWidth
      ? 'inline-grid grid-flow-col auto-cols-[1fr]'
      : 'inline-flex'
  const wrapCls = opts?.wrap ? 'flex-wrap' : ''
  const borderCls = opts?.dirty ? 'border-amber-500/55' : 'border-zinc-800/70'
  const extra = opts?.className ?? ''
  return `${layout} ${wrapCls} items-center border ${borderCls} bg-[var(--color-segment-track)] ${resolvedTrackCls} ${extra}`.trim()
}

interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>
  value: T | null
  onChange: (value: T) => void
  ariaLabel: string
  size?: SegmentedSize
  shape?: SegmentedShape
  fullWidth?: boolean
  equalWidth?: boolean
  wrap?: boolean
  dirty?: boolean
  className?: string
}

/** Unified neutral segmented control following Quiet Precision concentric radius tokens. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'sm',
  shape = 'default',
  fullWidth = false,
  equalWidth = false,
  wrap = false,
  dirty = false,
  className = '',
}: SegmentedControlProps<T>) {
  const { button: buttonSizeCls } = getSegmentedSizeClasses(size)
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([])
  const activeIdx = options.findIndex((o) => o.value === value)

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (options.length === 0) return
    let nextIdx = -1
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIdx = (idx + 1) % options.length
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIdx = (idx - 1 + options.length) % options.length
    } else if (e.key === 'Home') {
      nextIdx = 0
    } else if (e.key === 'End') {
      nextIdx = options.length - 1
    } else {
      return
    }
    e.preventDefault()
    const nextOpt = options[nextIdx]
    if (nextOpt) {
      onChange(nextOpt.value)
      btnRefs.current[nextIdx]?.focus()
    }
  }

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={getSegmentedTrackClassName(size, { fullWidth, equalWidth, wrap, shape, dirty, className })}
    >
      {options.map((opt, idx) => {
        const active = opt.value === value
        const isTabbable = activeIdx >= 0 ? active : idx === 0
        const hasLabel = opt.label !== undefined && opt.label !== null && opt.label !== ''
        const iconOnlySizeCls =
          size === 'sm' ? 'h-6 w-8 px-0' : size === 'lg' ? 'h-8 w-10 px-0' : 'h-7 w-9 px-0'
        const shapeRadiusCls = shape === 'pill' ? 'rounded-pill' : ''
        const resolvedBtnCls = hasLabel
          ? shape === 'pill'
            ? buttonSizeCls.replace(/rounded-control(?:-sm)?/, 'rounded-pill')
            : buttonSizeCls
          : `${iconOnlySizeCls} ${shapeRadiusCls || (size === 'lg' ? 'rounded-control' : 'rounded-control-sm')}`.trim()
        return (
          <button
            key={opt.value}
            ref={(el) => {
              btnRefs.current[idx] = el
            }}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={isTabbable ? 0 : -1}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            title={opt.title}
            aria-label={opt.ariaLabel}
            className={`${
              fullWidth ? 'flex-1' : ''
            } inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition ${FOCUS_RING_CLS} ${resolvedBtnCls} ${
              active
                ? 'bg-[var(--color-segment-thumb)] font-medium text-zinc-100 ring-1 ring-inset ring-[var(--color-segment-thumb-border)] shadow-[var(--shadow-segment-thumb)]'
                : 'font-medium text-zinc-400 hover:text-zinc-100'
            }`}
          >
            {opt.icon}
            {hasLabel && <span>{opt.label}</span>}
          </button>
        )
      })}
    </div>
  )
}
