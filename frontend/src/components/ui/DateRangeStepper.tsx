import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button, FOCUS_RING_CLS } from './Button'

export interface DateRangeStepperProps {
  label: string
  onPrev: () => void
  onNext: () => void
  canPrev?: boolean
  canNext?: boolean
  prevLabel: string
  nextLabel: string
  showLatest?: boolean
  latestLabel?: string
  onLatest?: () => void
  className?: string
  trackClassName?: string
  latestButtonClassName?: string
}

/** Unified Quiet Precision period stepper matching SegmentedControl (size="md", 36px) height & track. */
export function DateRangeStepper({
  label,
  onPrev,
  onNext,
  canPrev = true,
  canNext = true,
  prevLabel,
  nextLabel,
  showLatest = false,
  latestLabel,
  onLatest,
  className = '',
  trackClassName = '',
  latestButtonClassName = '',
}: DateRangeStepperProps) {
  const navBtnCls = `flex h-7 w-7 shrink-0 items-center justify-center rounded-control-sm text-secondary transition hover:bg-surface-subtle hover:text-primary disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-secondary ${FOCUS_RING_CLS}`
  return (
    <div className={`flex items-center gap-2 text-xs ${className}`.trim()}>
      {showLatest && onLatest && latestLabel && (
        <Button variant="secondary" size="lg" onClick={onLatest} className={latestButtonClassName}>
          {latestLabel}
        </Button>
      )}
      <div
        className={`inline-flex items-center gap-0.5 rounded-control border border-subtle/70 bg-[var(--color-segment-track)] p-[3px] text-xs ${trackClassName}`.trim()}
      >
        <button
          type="button"
          onClick={onPrev}
          disabled={!canPrev}
          className={navBtnCls}
          title={prevLabel}
          aria-label={prevLabel}
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-0 flex-1 whitespace-nowrap px-2 text-center font-medium tabular-nums text-body">
          {label}
        </span>
        <button
          type="button"
          onClick={onNext}
          disabled={!canNext}
          className={navBtnCls}
          title={nextLabel}
          aria-label={nextLabel}
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}
