import { Minus, Plus } from 'lucide-react'
import { FOCUS_RING_CLS } from './Button'
import {
  sanitizeDecimalInput,
  sanitizeIntInput,
  stepNumericString,
} from '../../utils/athleteValidation'

interface NumericStepperProps {
  value: string
  onChange: (next: string) => void
  allowDecimal?: boolean
  allowNegative?: boolean
  min?: number
  max?: number
  maxDecimals?: number
  fallback?: number
  step?: number
  hasError?: boolean
  dirty?: boolean
  ariaLabel?: string
  placeholder?: string
  suffix?: string
  compact?: boolean
  className?: string
}

/**
 * Centered numeric input with '-' and '+' buttons on either side.
 * Supports manual editing (up to maxDecimals, default 2), optional explicit step,
 * and adaptive stepping: 2.25 -> ±0.01, 2.2 -> ±0.1, 3 -> ±1.
 */
export function NumericStepper({
  value,
  onChange,
  allowDecimal = false,
  allowNegative = false,
  min,
  max,
  maxDecimals = 2,
  fallback = 0,
  step: explicitStep,
  hasError = false,
  dirty = false,
  ariaLabel,
  placeholder,
  suffix,
  compact = false,
  className = '',
}: NumericStepperProps) {
  const numVal = Number((value || '').trim().replace(/,/g, '.'))
  const hasValidNum = value.trim() !== '' && Number.isFinite(numVal)
  const atMin = hasValidNum && (min !== undefined ? numVal <= min : !allowNegative && numVal <= 0)
  const atMax = hasValidNum && max !== undefined && numVal >= max

  const btnW = compact ? 'w-6' : 'w-7'

  const step = (delta: -1 | 1) => {
    onChange(
      stepNumericString(value, delta, {
        allowDecimal,
        allowNegative,
        min,
        max,
        maxDecimals,
        fallback,
        step: explicitStep,
      }),
    )
  }

  const borderCls = hasError
    ? 'border-rose-500/70 focus-within:border-rose-400'
    : dirty
      ? 'border-amber-500/55 focus-within:border-zinc-500'
      : 'border-zinc-800 focus-within:border-zinc-500'

  return (
    <div
      className={`flex h-9 w-full items-center overflow-hidden rounded-control border bg-surface-canvas transition ${borderCls} ${className}`}
    >
      <button
        type="button"
        aria-label={ariaLabel ? `Decrease ${ariaLabel}` : 'Decrease'}
        disabled={atMin}
        onClick={() => step(-1)}
        className={`flex h-full ${btnW} shrink-0 items-center justify-center border-r border-zinc-800 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-35 ${FOCUS_RING_CLS}`}
      >
        <Minus className="h-3 w-3" />
      </button>
      <div className="relative flex h-full min-w-0 flex-1 items-center">
        <input
          type="text"
          inputMode={allowDecimal ? 'decimal' : 'numeric'}
          aria-label={ariaLabel}
          placeholder={placeholder}
          value={value}
          onChange={(e) =>
            onChange(
              allowDecimal
                ? sanitizeDecimalInput(e.target.value, allowNegative, maxDecimals)
                : sanitizeIntInput(e.target.value),
            )
          }
          className="h-full w-full bg-transparent px-2 text-center text-xs tabular-nums text-zinc-100 placeholder-zinc-500 focus:outline-none"
        />
        {suffix && (
          <span className="pointer-events-none absolute right-3 select-none text-[11px] text-zinc-400">
            {suffix}
          </span>
        )}
      </div>
      <button
        type="button"
        aria-label={ariaLabel ? `Increase ${ariaLabel}` : 'Increase'}
        disabled={atMax}
        onClick={() => step(1)}
        className={`flex h-full ${btnW} shrink-0 items-center justify-center border-l border-zinc-800 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-35 ${FOCUS_RING_CLS}`}
      >
        <Plus className="h-3 w-3" />
      </button>
    </div>
  )
}
