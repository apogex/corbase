import { useMemo } from 'react'
import type { Lang } from '../../i18n/translations'
import {
  SLEEP_OPTIMAL_MAX,
  SLEEP_OPTIMAL_MIN,
  SLEEP_ZONE_BOUNDARIES,
  computeNextSleepSliderValue,
  computeSleepZoneSegments,
  computeZoneBoundaryTicks,
  formatSleepGoalAriaDuration,
  formatSleepGoalTick,
  getSleepZoneTone,
  type SleepZoneTone,
} from '../../utils/sleepGoalZones'

export interface SleepGoalSliderProps {
  id?: string
  value: number
  min: number
  max: number
  step?: number
  disabled?: boolean
  onChange: (minutes: number) => void
  variant?: 'detailed' | 'compact'
  lang: Lang
  ariaLabel: string
  zoneLabels: Record<SleepZoneTone, string>
  recommendedLegend?: string
  className?: string
}

const ZONE_BG_CLS: Record<SleepZoneTone, string> = {
  danger: 'bg-[var(--sleep-zone-danger)]',
  caution: 'bg-[var(--sleep-zone-caution)]',
  optimal: 'bg-[var(--sleep-zone-optimal)]',
}

export function SleepGoalSlider({
  id,
  value,
  min,
  max,
  step = 15,
  disabled = false,
  onChange,
  variant = 'detailed',
  lang,
  ariaLabel,
  zoneLabels,
  recommendedLegend,
  className = '',
}: SleepGoalSliderProps) {
  const safeValue = Number.isFinite(value) ? value : min
  const clampedValue = Math.min(max, Math.max(min, safeValue))
  const span = max - min
  const valuePct = span > 0 ? ((clampedValue - min) / span) * 100 : 0

  const segments = useMemo(() => computeSleepZoneSegments(min, max), [min, max])
  const boundaryTicks = useMemo(() => computeZoneBoundaryTicks(min, max), [min, max])
  const tone = getSleepZoneTone(clampedValue)
  const ariaValueText = `${formatSleepGoalAriaDuration(clampedValue, lang)}, ${zoneLabels[tone]}`

  const trackHeightCls = variant === 'detailed' ? 'h-2' : 'h-1.5'

  return (
    <div className={`${disabled ? 'opacity-55 ' : ''}${className}`}>
      <div className="relative flex h-6 w-full items-center">
        <input
          id={id}
          type="range"
          tabIndex={0}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          value={clampedValue}
          onChange={(e) => {
            if (!disabled) onChange(Number(e.target.value))
          }}
          onPointerDown={(e) => {
            if (!disabled) e.currentTarget.focus({ preventScroll: true })
          }}
          onKeyDown={(e) => {
            if (disabled || e.metaKey || e.ctrlKey || e.altKey) return
            const next = computeNextSleepSliderValue(clampedValue, e.key, min, max, step)
            if (next === null) return
            e.preventDefault()
            e.stopPropagation()
            if (next !== clampedValue) {
              onChange(next)
            }
          }}
          aria-label={ariaLabel}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={clampedValue}
          aria-valuetext={ariaValueText}
          className={`sleep-goal-range-input peer absolute inset-0 z-10 h-full w-full opacity-0 ${
            disabled ? 'cursor-not-allowed' : 'cursor-pointer'
          }`}
        />

        <div className="pointer-events-none absolute inset-x-[10px] top-1/2 -translate-y-1/2">
          <div className={`relative w-full ${trackHeightCls} overflow-hidden rounded-full bg-surface-subtle`}>
            {segments.map((seg) => (
              <span
                key={seg.id}
                aria-hidden="true"
                className={`absolute inset-y-0 ${ZONE_BG_CLS[seg.tone]}`}
                style={{ left: `${seg.leftPct}%`, width: `${seg.widthPct}%` }}
              />
            ))}
          </div>

          {boundaryTicks.map((tick) => (
            <span
              key={tick.minutes}
              aria-hidden="true"
              className={`absolute -inset-y-[1px] w-px -translate-x-1/2 ${
                tick.kind === 'optimal'
                  ? 'bg-[var(--sleep-zone-tick)]'
                  : 'bg-[var(--sleep-zone-tick-secondary)]'
              }`}
              style={{ left: `${tick.pct}%` }}
            />
          ))}
        </div>

        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface-canvas bg-orange-500 shadow-sm transition-transform duration-100 after:pointer-events-none after:absolute after:inset-0 after:rounded-full after:border after:border-[var(--sleep-thumb-ring)] peer-active:scale-110 peer-focus-visible:ring-2 peer-focus-visible:ring-focus/70 peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-surface-canvas"
          style={{ left: `calc(10px + (100% - 20px) * ${valuePct / 100})` }}
        />
      </div>

      {variant === 'detailed' && (
        <>
          <div className="relative mt-1.5 h-4 select-none text-[11px] tabular-nums text-muted">
            <span className="absolute left-0 top-0">{formatSleepGoalTick(min, lang)}</span>
            <div className="pointer-events-none absolute inset-x-[10px] inset-y-0">
              {SLEEP_ZONE_BOUNDARIES.filter((m) => m > min && m < max && span > 0).map((m) => {
                const pct = ((m - min) / span) * 100
                const isOptimalBoundary = m === SLEEP_OPTIMAL_MIN || m === SLEEP_OPTIMAL_MAX
                return (
                  <span
                    key={m}
                    className={`absolute top-0 -translate-x-1/2 whitespace-nowrap ${
                      isOptimalBoundary ? 'font-medium text-emerald-400' : ''
                    }`}
                    style={{ left: `${pct}%` }}
                  >
                    {formatSleepGoalTick(m, lang)}
                  </span>
                )
              })}
            </div>
            <span className="absolute right-0 top-0">{formatSleepGoalTick(max, lang)}</span>
          </div>

          {recommendedLegend && (
            <div className="mt-2 flex items-center gap-1.5 text-[11px] text-secondary">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400/80"
              />
              <span>{recommendedLegend}</span>
            </div>
          )}
        </>
      )}
    </div>
  )
}
