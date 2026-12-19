import { useRef } from 'react'
import { formatHMSParts, parseHMSParts } from '../../utils/athleteValidation'

interface TimeHMSInputProps {
  value: string
  onChange: (next: string) => void
  hasError?: boolean
  ariaLabel?: string
  className?: string
  placeholderH?: string
  placeholderM?: string
  placeholderS?: string
}

/**
 * Segmented H:MM:SS input that keeps fixed ':' separators and clamps minutes/seconds to 00-59.
 * Prevents malformed strings while staying comfortable to type with digits, ':', or Backspace.
 */
export function TimeHMSInput({
  value,
  onChange,
  hasError = false,
  ariaLabel = 'Time H:MM:SS',
  className = '',
  placeholderH = '3',
  placeholderM = '30',
  placeholderS = '00',
}: TimeHMSInputProps) {
  const hRef = useRef<HTMLInputElement>(null)
  const mRef = useRef<HTMLInputElement>(null)
  const sRef = useRef<HTMLInputElement>(null)

  const parts = parseHMSParts(value)

  const commit = (h: string, m: string, s: string) => {
    onChange(formatHMSParts(h, m, s))
  }

  const handleHChange = (raw: string) => {
    const digits = raw.replace(/\D+/g, '').slice(0, 2)
    if (digits && Number(digits) > 23) return
    commit(digits, parts.m, parts.s)
    if (digits.length >= 1 && Number(digits) >= 3) {
      mRef.current?.focus()
      mRef.current?.select()
    } else if (digits.length === 2) {
      mRef.current?.focus()
      mRef.current?.select()
    }
  }

  const handleMChange = (raw: string) => {
    const digits = raw.replace(/\D+/g, '').slice(0, 2)
    if (digits && Number(digits) > 59) return
    commit(parts.h, digits, parts.s)
    if (digits.length === 2) {
      sRef.current?.focus()
      sRef.current?.select()
    }
  }

  const handleSChange = (raw: string) => {
    const digits = raw.replace(/\D+/g, '').slice(0, 2)
    if (digits && Number(digits) > 59) return
    commit(parts.h, parts.m, digits)
  }

  const handleBlur = () => {
    if (!parts.h && !parts.m && !parts.s) {
      onChange('')
      return
    }
    const hh = parts.h ? String(Number(parts.h)) : '0'
    const mm = parts.m ? parts.m.padStart(2, '0') : '00'
    const ss = parts.s ? parts.s.padStart(2, '0') : '00'
    onChange(`${hh}:${mm}:${ss}`)
  }

  const segCls =
    'bg-transparent text-center text-xs tabular-nums text-zinc-100 placeholder-zinc-600 focus:outline-none'

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          hRef.current?.focus()
        }
      }}
      className={`flex h-9 w-full items-center gap-0.5 rounded-control border bg-surface-canvas px-3 text-xs tabular-nums transition focus-within:outline-none ${
        hasError
          ? 'border-rose-500/70 focus-within:border-rose-400'
          : 'border-zinc-800 focus-within:border-orange-500/60'
      } ${className}`}
    >
      <input
        ref={hRef}
        type="text"
        inputMode="numeric"
        maxLength={2}
        value={parts.h}
        placeholder={placeholderH}
        aria-label={`${ariaLabel} hours`}
        onChange={(e) => handleHChange(e.target.value)}
        onBlur={handleBlur}
        onKeyDown={(e) => {
          if (e.key === ':' || e.key === 'ArrowRight') {
            if (e.key === ':' || (e.currentTarget.selectionStart ?? 0) >= parts.h.length) {
              e.preventDefault()
              mRef.current?.focus()
              mRef.current?.select()
            }
          }
        }}
        className={`${segCls} w-6`}
      />
      <span className="select-none text-zinc-500">:</span>
      <input
        ref={mRef}
        type="text"
        inputMode="numeric"
        maxLength={2}
        value={parts.m}
        placeholder={placeholderM}
        aria-label={`${ariaLabel} minutes`}
        onChange={(e) => handleMChange(e.target.value)}
        onBlur={handleBlur}
        onKeyDown={(e) => {
          if (e.key === ':' || e.key === 'ArrowRight') {
            if (e.key === ':' || (e.currentTarget.selectionStart ?? 0) >= parts.m.length) {
              e.preventDefault()
              sRef.current?.focus()
              sRef.current?.select()
            }
          } else if (e.key === 'Backspace' && parts.m === '') {
            e.preventDefault()
            hRef.current?.focus()
          } else if (e.key === 'ArrowLeft' && (e.currentTarget.selectionStart ?? 0) === 0) {
            e.preventDefault()
            hRef.current?.focus()
          }
        }}
        className={`${segCls} w-7`}
      />
      <span className="select-none text-zinc-500">:</span>
      <input
        ref={sRef}
        type="text"
        inputMode="numeric"
        maxLength={2}
        value={parts.s}
        placeholder={placeholderS}
        aria-label={`${ariaLabel} seconds`}
        onChange={(e) => handleSChange(e.target.value)}
        onBlur={handleBlur}
        onKeyDown={(e) => {
          if (e.key === 'Backspace' && parts.s === '') {
            e.preventDefault()
            mRef.current?.focus()
          } else if (e.key === 'ArrowLeft' && (e.currentTarget.selectionStart ?? 0) === 0) {
            e.preventDefault()
            mRef.current?.focus()
          }
        }}
        className={`${segCls} w-7`}
      />
      <span className="ml-auto select-none text-[10.5px] text-zinc-500">H:MM:SS</span>
    </div>
  )
}
