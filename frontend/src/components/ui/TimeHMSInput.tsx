import { ChevronDown } from 'lucide-react'
import { parseHMSParts } from '../../utils/athleteValidation'

interface TimeHMSInputProps {
  value: string
  onChange: (next: string) => void
  hasError?: boolean
  dirty?: boolean
  ariaLabel?: string
  className?: string
  allowEmpty?: boolean
  placeholderH?: string
  placeholderM?: string
  placeholderS?: string
}

const HOURS = Array.from({ length: 24 }, (_, i) => String(i))
const MINUTES_SECONDS = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'))

/**
 * Unified H:MM:SS picker backed by 3 native dropdowns.
 * Avoids WKWebView focus-jump input quirks and guarantees valid bounded times.
 */
export function TimeHMSInput({
  value,
  onChange,
  hasError = false,
  dirty = false,
  ariaLabel = 'Time H:MM:SS',
  className = '',
  allowEmpty = false,
  placeholderH = '--',
  placeholderM = '--',
  placeholderS = '--',
}: TimeHMSInputProps) {
  const rawParts = parseHMSParts(value)
  const isEmpty = !rawParts.h && !rawParts.m && !rawParts.s

  const hVal = rawParts.h ? String(Number(rawParts.h)) : allowEmpty && isEmpty ? '' : '0'
  const mVal = rawParts.m ? rawParts.m.padStart(2, '0') : allowEmpty && isEmpty ? '' : '00'
  const sVal = rawParts.s ? rawParts.s.padStart(2, '0') : allowEmpty && isEmpty ? '' : '00'

  const updateSegment = (part: 'h' | 'm' | 's', next: string) => {
    if (allowEmpty && next === '') {
      if (part === 'h') {
        onChange('')
        return
      }
      const fallbackH = hVal || '0'
      const nextM = part === 'm' ? '00' : mVal || '00'
      const nextS = part === 's' ? '00' : sVal || '00'
      onChange(`${fallbackH}:${nextM}:${nextS}`)
      return
    }
    const hh = part === 'h' ? next : hVal || '0'
    const mm = part === 'm' ? next : mVal || '00'
    const ss = part === 's' ? next : sVal || '00'
    onChange(`${hh}:${mm}:${ss}`)
  }

  const selectWrapCls = 'relative flex min-w-0 flex-1 items-center'
  const selectCls =
    'h-7 w-full appearance-none rounded bg-transparent pl-2 pr-5 text-center text-xs font-medium tabular-nums text-zinc-100 focus:bg-zinc-800/70 focus:outline-none cursor-pointer'

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`flex h-9 w-full items-center gap-0.5 rounded-control border bg-surface-canvas px-1.5 text-xs tabular-nums transition focus-within:outline-none ${
        hasError
          ? 'border-rose-500/70 focus-within:border-rose-400'
          : dirty
            ? 'border-amber-500/55 focus-within:border-zinc-500'
            : 'border-zinc-800 focus-within:border-zinc-500'
      } ${className}`}
    >
      <div className={selectWrapCls}>
        <select
          value={hVal}
          aria-label={`${ariaLabel} hours`}
          onChange={(e) => updateSegment('h', e.target.value)}
          className={selectCls}
        >
          {allowEmpty && <option value="">{placeholderH}</option>}
          {HOURS.map((h) => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute right-1 h-3 w-3 text-zinc-500" />
      </div>

      <span className="select-none text-zinc-500">:</span>

      <div className={selectWrapCls}>
        <select
          value={mVal}
          aria-label={`${ariaLabel} minutes`}
          onChange={(e) => updateSegment('m', e.target.value)}
          className={selectCls}
        >
          {allowEmpty && <option value="">{placeholderM}</option>}
          {MINUTES_SECONDS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute right-1 h-3 w-3 text-zinc-500" />
      </div>

      <span className="select-none text-zinc-500">:</span>

      <div className={selectWrapCls}>
        <select
          value={sVal}
          aria-label={`${ariaLabel} seconds`}
          onChange={(e) => updateSegment('s', e.target.value)}
          className={selectCls}
        >
          {allowEmpty && <option value="">{placeholderS}</option>}
          {MINUTES_SECONDS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute right-1 h-3 w-3 text-zinc-500" />
      </div>
    </div>
  )
}
