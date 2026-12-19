import { useEffect, useMemo, useRef, useState } from 'react'
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useI18n } from '../../i18n/context'

interface DateInputProps {
  value: string
  onChange: (isoDate: string) => void
  ariaLabel?: string
  placeholder?: string
  hasError?: boolean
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
  className = '',
}: DateInputProps) {
  const { lang, t } = useI18n()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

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

  useEffect(() => {
    if (!open) return
    const onDocDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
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
    const maxY = today.getFullYear() + 2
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
        className={`flex h-9 w-full items-center gap-2 rounded-control border bg-zinc-900/80 px-2.5 text-xs transition ${
          hasError
            ? 'border-rose-500/70'
            : open
              ? 'border-orange-500/60'
              : 'border-zinc-800 hover:border-zinc-700'
        }`}
      >
        <button
          type="button"
          aria-label={ariaLabel}
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left focus:outline-none"
        >
          <Calendar className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
          <span className={`truncate tabular-nums ${displayLabel ? 'text-zinc-100' : 'text-zinc-500'}`}>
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
            className="rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      {open && (
        <div
          role="dialog"
          aria-label={ariaLabel}
          className="absolute top-full left-0 z-40 mt-1.5 w-64 rounded-panel border border-zinc-700/90 bg-surface-elevated p-3 shadow-2xl"
        >
          <div className="mb-2.5 flex items-center gap-1">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-control text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <div className="relative flex min-w-0 flex-1 items-center">
              <select
                value={viewMonth}
                onChange={(e) => setViewMonth(Number(e.target.value))}
                className="h-7 w-full appearance-none rounded-control border border-zinc-800 bg-zinc-900/90 pl-2 pr-5 text-[11px] font-medium text-zinc-100 focus:border-orange-500/60 focus:outline-none"
              >
                {monthNames.map((name, idx) => (
                  <option key={name} value={idx}>
                    {name}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-1.5 h-3 w-3 text-zinc-400" />
            </div>

            <div className="relative flex w-16 shrink-0 items-center">
              <select
                value={viewYear}
                onChange={(e) => setViewYear(Number(e.target.value))}
                className="h-7 w-full appearance-none rounded-control border border-zinc-800 bg-zinc-900/90 pl-1.5 pr-4 text-[11px] font-medium tabular-nums text-zinc-100 focus:border-orange-500/60 focus:outline-none"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-1 h-3 w-3 text-zinc-400" />
            </div>

            <button
              type="button"
              onClick={() => shiftMonth(1)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-control text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="mb-1 grid grid-cols-7 gap-0.5 text-center">
            {weekdays.map((wd) => (
              <span key={wd} className="py-0.5 text-[10px] font-semibold text-zinc-500">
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
                  className={`flex h-7 items-center justify-center rounded-control-sm text-[11px] tabular-nums transition ${
                    isSelected
                      ? 'bg-orange-500 font-semibold text-black'
                      : isToday
                        ? 'font-semibold text-orange-300 ring-1 ring-orange-500/50 hover:bg-zinc-800'
                        : cell.inMonth
                          ? 'text-zinc-200 hover:bg-zinc-800'
                          : 'text-zinc-600 hover:bg-zinc-800/60 hover:text-zinc-400'
                  }`}
                >
                  {cell.day}
                </button>
              )
            })}
          </div>

          <div className="mt-2.5 flex items-center justify-between border-t border-zinc-800 pt-2">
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
              className="text-[11px] text-zinc-400 hover:text-zinc-200"
            >
              {t('datePickerClear')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
