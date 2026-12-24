import { Minus, Plus } from 'lucide-react'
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
  hasError?: boolean
  ariaLabel?: string
  placeholder?: string
  suffix?: string
  compact?: boolean
  className?: string
}

/**
 * Centered numeric input with '-' and '+' buttons on either side.
 * Supports manual editing (up to maxDecimals, default 2) and adaptive stepping:
 * 2.25 -> ±0.01, 2.2 -> ±0.1, 3 -> ±1.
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
  hasError = false,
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
      }),
    )
  }

  return (
    <div
      className={`flex h-9 w-full items-center overflow-hidden rounded-control border bg-surface-canvas transition ${
        hasError
          ? 'border-rose-500/70 focus-within:border-rose-400'
          : 'border-zinc-800 focus-within:border-zinc-500'
      } ${className}`}
    >
      <button
        type="button"
        aria-label={ariaLabel ? `Decrease ${ariaLabel}` : 'Decrease'}
        disabled={atMin}
        onClick={() => step(-1)}
        className={`flex h-full ${btnW} shrink-0 items-center justify-center border-r border-zinc-800 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-35`}
      >
        <Minus className="h-3 w-3" />
      </button>
      <div className="flex min-w-0 flex-1 items-center justify-center gap-1 px-1">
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
          className="min-w-0 flex-1 bg-transparent text-center text-xs tabular-nums text-zinc-100 placeholder-zinc-500 focus:outline-none"
        />
        {suffix && (
          <span className="shrink-0 select-none text-[11px] text-zinc-400">{suffix}</span>
        )}
      </div>
      <button
        type="button"
        aria-label={ariaLabel ? `Increase ${ariaLabel}` : 'Increase'}
        disabled={atMax}
        onClick={() => step(1)}
        className={`flex h-full ${btnW} shrink-0 items-center justify-center border-l border-zinc-800 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-35`}
      >
        <Plus className="h-3 w-3" />
      </button>
    </div>
  )
}
