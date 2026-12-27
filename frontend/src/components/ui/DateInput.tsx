import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useI18n } from '../../i18n/context'
import { FOCUS_RING_CLS } from './Button'

export interface DatePopoverRect {
  top: number
  bottom: number
  left: number
  right: number
}

export interface DatePopoverPosition {
  top: number
  left: number
  maxHeight: number
}

export function computeDatePopoverPosition(
  anchor: DatePopoverRect,
  viewport: { width: number; height: number },
  popover: { width: number; height: number },
  margin = 8,
  gap = 6,
): DatePopoverPosition {
  const maxHeight = Math.max(120, viewport.height - margin * 2)
  const effectiveH = Math.min(popover.height, maxHeight)
  const spaceBelow = viewport.height - anchor.bottom - margin
  const spaceAbove = anchor.top - margin

  let top: number
  if (spaceBelow >= effectiveH + gap) {
    top = anchor.bottom + gap
  } else if (spaceAbove >= effectiveH + gap) {
    top = anchor.top - effectiveH - gap
  } else {
    const preferredTop =
      spaceBelow >= spaceAbove ? anchor.bottom + gap : anchor.top - effectiveH - gap
    top = Math.max(margin, Math.min(viewport.height - effectiveH - margin, preferredTop))
  }

  let preferredLeft = anchor.left
  if (
    anchor.left + popover.width > viewport.width - margin &&
    anchor.right - popover.width >= margin
  ) {
    preferredLeft = anchor.right - popover.width
  }
  const left = Math.max(margin, Math.min(viewport.width - popover.width - margin, preferredLeft))

  return {
    top: Math.round(top),
    left: Math.round(left),
    maxHeight: Math.round(maxHeight),
  }
}

interface DateInputProps {
  value: string
  onChange: (isoDate: string) => void
  ariaLabel?: string
  placeholder?: string
  hasError?: boolean
  dirty?: boolean
  className?: string
}

const WEEKDAYS_RU = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
const WEEKDAYS_EN = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function toIsoDate(year: number, monthIdx: number, day: number): string {
  return `${year}-${pad2(monthIdx + 1)}-${pad2(day)}`
}

function parseIsoDate(raw: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((raw || '').trim())
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2]) - 1
  const day = Number(m[3])
  if (month < 0 || month > 11 || day < 1 || day > 31) return null
  return { year, month, day }
}

function buildMonthGrid(year: number, month: number): Array<{ iso: string; day: number; inMonth: boolean }> {
  const firstDay = new Date(year, month, 1)
  // Monday-first index (0..6)
  const startOffset = (firstDay.getDay() + 6) % 7
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const daysInPrev = new Date(year, month, 0).getDate()

  const cells: Array<{ iso: string; day: number; inMonth: boolean }> = []

  for (let i = startOffset - 1; i >= 0; i--) {
    const d = daysInPrev - i
    const prevDate = new Date(year, month - 1, d)
    cells.push({
      iso: toIsoDate(prevDate.getFullYear(), prevDate.getMonth(), d),
      day: d,
      inMonth: false,
    })
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ iso: toIsoDate(year, month, d), day: d, inMonth: true })
  }
  let nextDay = 1
  while (cells.length < 42) {
    const nextDate = new Date(year, month + 1, nextDay)
    cells.push({
      iso: toIsoDate(nextDate.getFullYear(), nextDate.getMonth(), nextDay),
      day: nextDay,
      inMonth: false,
    })
    nextDay++
  }
  return cells
}

/**
 * Localized date picker popover respecting Corbase UI language (EN/RU),
 * avoiding native <input type="date"> following macOS system locale.
 */
export function DateInput({
  value,
  onChange,
  ariaLabel = 'Date',
  placeholder,
  hasError = false,
  dirty = false,
  className = '',
}: DateInputProps) {
  const { lang, t } = useI18n()
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<DatePopoverPosition | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)

  const today = useMemo(() => new Date(), [])
  const todayIso = toIsoDate(today.getFullYear(), today.getMonth(), today.getDate())
  const parsedValue = parseIsoDate(value)

  const [viewYear, setViewYear] = useState<number>(parsedValue?.year ?? today.getFullYear())
  const [viewMonth, setViewMonth] = useState<number>(parsedValue?.month ?? today.getMonth())

  useEffect(() => {
    if (open) {
      const p = parseIsoDate(value)
      if (p) {
        setViewYear(p.year)
        setViewMonth(p.month)
      }
    }
  }, [open, value])

  useLayoutEffect(() => {
    if (!open) {
      setPos(null)
      return
    }
    const updatePosition = () => {
      const rect = rootRef.current?.getBoundingClientRect()
      if (!rect) return
      const popoverW = popoverRef.current?.offsetWidth || 256
      const popoverH = popoverRef.current?.offsetHeight || 336
      setPos(
        computeDatePopoverPosition(
          {
            top: rect.top,
            bottom: rect.bottom,
            left: rect.left,
            right: rect.right,
          },
          { width: window.innerWidth, height: window.innerHeight },
          { width: popoverW, height: popoverH },
        ),
      )
    }
    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        rootRef.current &&
        !rootRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        setOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const locale = lang === 'ru' ? 'ru-RU' : 'en-US'
  const weekdays = lang === 'ru' ? WEEKDAYS_RU : WEEKDAYS_EN

  const monthNames = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(locale, { month: 'long' })
    return Array.from({ length: 12 }, (_, idx) => {
      const raw = fmt.format(new Date(2024, idx, 1))
      return raw.charAt(0).toUpperCase() + raw.slice(1)
    })
  }, [locale])

  const yearOptions = useMemo(() => {
    const maxY = today.getFullYear() + 5
    const minY = Math.min(2015, parsedValue?.year ?? 2015)
    const out: number[] = []
    for (let y = minY; y <= maxY; y++) out.push(y)
    return out
  }, [today, parsedValue?.year])

  const displayLabel = useMemo(() => {
    if (!parsedValue) return ''
    const d = new Date(parsedValue.year, parsedValue.month, parsedValue.day)
    return new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(d)
  }, [parsedValue, locale])

  const cells = useMemo(() => buildMonthGrid(viewYear, viewMonth), [viewYear, viewMonth])

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1)
    setViewYear(next.getFullYear())
    setViewMonth(next.getMonth())
  }

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <div
        className={`flex h-9 w-full items-center gap-2 rounded-control border bg-surface-canvas px-2.5 text-xs transition ${
          hasError
            ? 'border-rose-500/70'
            : open
              ? 'border-focus'
              : dirty
                ? 'border-amber-500/55'
                : 'border-subtle hover:border-strong'
        }`}
      >
        <button
          type="button"
          aria-label={ariaLabel}
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left focus:outline-none"
        >
          <Calendar className="h-3.5 w-3.5 shrink-0 text-secondary" />
          <span className={`truncate tabular-nums ${displayLabel ? 'text-primary' : 'text-muted'}`}>
            {displayLabel || placeholder || t('datePickerPlaceholder')}
          </span>
        </button>
        {value && (
          <button
            type="button"
            aria-label={t('datePickerClear')}
            onClick={(e) => {
              e.stopPropagation()
              onChange('')
            }}
            className="rounded p-0.5 text-muted hover:bg-surface-subtle hover:text-body"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={ariaLabel}
            style={{
              top: pos?.top ?? -9999,
              left: pos?.left ?? -9999,
              maxHeight: pos?.maxHeight,
              visibility: pos ? 'visible' : 'hidden',
            }}
            className="fixed z-[9999] w-64 overflow-y-auto rounded-panel border border-strong/90 bg-surface-elevated p-3 shadow-2xl"
          >
          <div className="mb-2.5 flex items-center gap-1">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-control text-secondary hover:bg-surface-subtle hover:text-primary ${FOCUS_RING_CLS}`}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <div className="relative flex min-w-0 flex-1 items-center">
              <select
                value={viewMonth}
                onChange={(e) => setViewMonth(Number(e.target.value))}
                className="h-7 w-full appearance-none rounded-control border border-subtle bg-surface-canvas pl-2 pr-5 text-[11px] font-medium text-primary focus:border-focus focus:outline-none"
              >
                {monthNames.map((name, idx) => (
                  <option key={name} value={idx}>
                    {name}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-1.5 h-3 w-3 text-secondary" />
            </div>

            <div className="relative flex w-16 shrink-0 items-center">
              <select
                value={viewYear}
                onChange={(e) => setViewYear(Number(e.target.value))}
                className="h-7 w-full appearance-none rounded-control border border-subtle bg-surface-canvas pl-1.5 pr-4 text-[11px] font-medium tabular-nums text-primary focus:border-focus focus:outline-none"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-1 h-3 w-3 text-secondary" />
            </div>

            <button
              type="button"
              onClick={() => shiftMonth(1)}
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-control text-secondary hover:bg-surface-subtle hover:text-primary ${FOCUS_RING_CLS}`}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="mb-1 grid grid-cols-7 gap-0.5 text-center">
            {weekdays.map((wd) => (
              <span key={wd} className="py-0.5 text-[11px] font-semibold text-muted">
                {wd}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-0.5">
            {cells.map((cell) => {
              const isSelected = cell.iso === value
              const isToday = cell.iso === todayIso
              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => {
                    onChange(cell.iso)
                    setOpen(false)
                  }}
                  className={`flex h-7 items-center justify-center rounded-control-sm text-[11px] tabular-nums transition ${FOCUS_RING_CLS} ${
                    isSelected
                      ? 'bg-orange-500 font-semibold text-black'
                      : isToday
                        ? 'font-semibold text-orange-300 ring-1 ring-orange-500/50 hover:bg-surface-subtle'
                        : cell.inMonth
                          ? 'text-body hover:bg-surface-subtle'
                          : 'text-faint hover:bg-surface-subtle/60 hover:text-secondary'
                  }`}
                >
                  {cell.day}
                </button>
              )
            })}
          </div>

          <div className="mt-2.5 flex items-center justify-between border-t border-subtle pt-2">
            <button
              type="button"
              onClick={() => {
                onChange(todayIso)
                setOpen(false)
              }}
              className="text-[11px] font-medium text-orange-400 hover:text-orange-300"
            >
              {t('datePickerToday')}
            </button>
            <button
              type="button"
              onClick={() => {
                onChange('')
                setOpen(false)
              }}
              className="text-[11px] text-secondary hover:text-body"
            >
              {t('datePickerClear')}
            </button>
          </div>
        </div>,
          document.body,
        )}
    </div>
  )
}
