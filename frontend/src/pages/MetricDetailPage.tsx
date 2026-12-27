import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Info, Moon, RotateCcw, Sparkles, X } from 'lucide-react'
import { api, type MetricSeriesResponse, type TimeRange } from '../api/client'
import { MetricChart } from '../components/MetricChart'
import { Alert, Badge, Button, FOCUS_RING_CLS, SegmentedControl, Select } from '../components/ui'
import { useI18n } from '../i18n/context'
import { translations, type Lang } from '../i18n/translations'
import { useUnits } from '../units/context'
import {
  formatDate,
  formatDateRange,
  formatDurationHM,
  formatDurationHMS,
  formatMenstrualFlowLevel,
  formatUnit,
} from '../utils/format'
import {
  formatMetricValue,
  getConversionSpec,
  getDisplayUnitOptionLabel,
  getMetricGlobalUnit,
  getMetricUnitOptions,
  resolveMetricUnit,
  type DisplayUnitId,
  type UnitConversionSpec,
} from '../utils/units'
import {
  METRIC_TIME_RANGES,
  TIME_RANGE_CODE_MAP,
  hasOpenModal,
  isEditableTarget,
  resolveRangeHotkey,
} from '../utils/hotkeys'

interface MetricDetailPageProps {
  shortKey: string
  range: TimeRange
  onChangeRange: (r: TimeRange) => void
  onAskAi: (prompt: string) => void
  onOpenSleepRhythm?: (focusDay?: string) => void
  keyboardDisabled?: boolean
}

const STEP_DAYS: Record<TimeRange, number> = {
  '1D': 1,
  '1W': 7,
  '1M': 30,
  '3M': 90,
  '6M': 180,
  '1Y': 365,
  ALL: 0,
}

function shiftDate(iso: string, deltaDays: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + deltaDays)
  return d.toISOString().slice(0, 10)
}

function formatStat(
  val: number | null,
  unit: string,
  shortKey: string,
  lang: Lang,
  spec: UnitConversionSpec | null = null,
): string {
  if (val === null || val === undefined) return '-'
  if (shortKey === 'sleep') {
    return formatDurationHM(val, lang)
  }
  if (shortKey === 'marathon-prediction') {
    return formatDurationHMS(val)
  }
  if (shortKey === 'steps') {
    return Math.round(val).toLocaleString()
  }
  if (shortKey === 'menstrual-flow') {
    if (Math.abs(val - Math.round(val)) < 1e-6 && val >= 1 && val <= 3) {
      return formatMenstrualFlowLevel(Math.round(val), lang)
    }
  }
  if (spec && shortKey !== 'workouts-efficiency') {
    return formatMetricValue(val, spec, lang)
  }
  const formatted = Number.isInteger(val) ? val.toString() : val.toFixed(2).replace(/\.00$/, '')
  const unitLabel = unit && unit !== 'status' ? formatUnit(unit, lang) : ''
  return `${formatted}${unitLabel ? ` ${unitLabel}` : ''}`
}

export function MetricDetailPage({
  shortKey,
  range,
  onChangeRange,
  onAskAi,
  onOpenSleepRhythm,
  keyboardDisabled = false,
}: MetricDetailPageProps) {
  const { lang, t } = useI18n()
  const { units, setMetricOverride } = useUnits()
  const [data, setData] = useState<MetricSeriesResponse | null>(null)
  const [endDate, setEndDate] = useState<string | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [infoOpen, setInfoOpen] = useState(false)
  const infoContainerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    setEndDate(undefined)
    setInfoOpen(false)
  }, [shortKey])

  useEffect(() => {
    if (!infoOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (
        infoContainerRef.current &&
        e.target instanceof Node &&
        !infoContainerRef.current.contains(e.target)
      ) {
        setInfoOpen(false)
      }
    }
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setInfoOpen(false)
      }
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onEsc)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onEsc)
    }
  }, [infoOpen])

  useEffect(() => {
    if (keyboardDisabled) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      if (isEditableTarget(e.target) || hasOpenModal()) return

      if (e.code === 'KeyI') {
        e.preventDefault()
        setInfoOpen((prev) => !prev)
        return
      }

      const nextRange = resolveRangeHotkey(
        e.code,
        METRIC_TIME_RANGES,
        range,
        TIME_RANGE_CODE_MAP,
      )
      if (nextRange) {
        e.preventDefault()
        if (nextRange === 'ALL') setEndDate(undefined)
        onChangeRange(nextRange)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [keyboardDisabled, onChangeRange, range])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    api
      .getMetricSeries(shortKey, range, lang, endDate, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setData(res)
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : t('errorLoadingMetric'))
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => {
      controller.abort()
    }
  }, [shortKey, range, lang, endDate])

  if (loading && !data) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-secondary">
        {t('loadingMetric')}
      </div>
    )
  }

  if (error) {
    return (
      <div className="p-6">
        <Alert tone="danger">
          {t('errorLoadingMetric')}: {error}
        </Alert>
      </div>
    )
  }

  if (!data) return null

  const { metric, stats, start_date, end_date, max_end_date } = data
  const step = STEP_DAYS[range]
  const isAll = range === 'ALL'
  const latestBound = max_end_date ?? end_date
  const canGoPrev = !isAll
  const canGoNext = !isAll && end_date < latestBound
  const ranges: { value: TimeRange; label: string; title: string }[] = [
    { value: '1D', label: t('range1D'), title: `${t('range1D')} (D)` },
    { value: '1W', label: t('range1W'), title: `${t('range1W')} (W)` },
    { value: '1M', label: t('range1M'), title: `${t('range1M')} (M)` },
    { value: '3M', label: t('range3M'), title: `${t('range3M')} (M)` },
    { value: '6M', label: t('range6M'), title: `${t('range6M')} (M)` },
    { value: '1Y', label: t('range1Y'), title: `${t('range1Y')} (Y)` },
    { value: 'ALL', label: t('rangeAll'), title: `${t('rangeAll')} (A)` },
  ]
  const mUnit = lang === 'ru' ? 'м' : 'm'
  const unitOptions = getMetricUnitOptions(metric.short_key, metric.unit)
  const globalUnit = getMetricGlobalUnit(metric.short_key, metric.unit, units)
  const activeUnit = resolveMetricUnit(metric.short_key, metric.unit, units)
  const unitSpec = getConversionSpec(metric.short_key, metric.unit, activeUnit)
  const isUnitOverridden = Boolean(
    activeUnit && globalUnit && activeUnit !== globalUnit && units.metric_overrides[metric.short_key],
  )
  const isInversePace = Boolean(unitSpec?.inverseAxis)
  const distSpec = getConversionSpec('workouts-efficiency', 'km', resolveMetricUnit('workouts-efficiency', 'km', units))

  return (
    <div className="@container/page space-y-5 p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-subtle/90 bg-surface-card p-4">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="text-2xl font-bold tabular-nums text-primary">
            {data.chart_type === 'blood_pressure' &&
            data.summary?.latest_sys != null &&
            data.summary?.latest_dia != null
              ? `${Math.round(Number(data.summary.latest_sys))} / ${Math.round(Number(data.summary.latest_dia))} ${formatUnit(metric.unit, lang)}`
              : formatStat(stats.latest, metric.unit, metric.short_key, lang, unitSpec)}
          </span>
          {stats.baseline !== null && (
            <Badge tone="neutral">
              {t('baselineLabel')}: {formatStat(stats.baseline, metric.unit, metric.short_key, lang, unitSpec)}
            </Badge>
          )}
          {stats.delta_pct !== null && (
            <Badge tone={stats.delta_pct >= 0 ? 'positive' : 'danger'}>
              {stats.delta_pct >= 0 ? '+' : ''}
              {stats.delta_pct}% {translations[lang].vsPriorRange[range] ?? `${t('vsPrior')} ${range}`}
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {unitOptions.length > 0 && activeUnit && (
            <div className="inline-flex items-center gap-1.5">
              {unitOptions.length <= 3 ? (
                <SegmentedControl<DisplayUnitId>
                  ariaLabel={t('unitsSelectLabel')}
                  size="sm"
                  value={activeUnit}
                  onChange={(next) => setMetricOverride(metric.short_key, metric.unit, next)}
                  options={unitOptions.map((u) => ({
                    value: u,
                    label: getDisplayUnitOptionLabel(u, lang),
                  }))}
                />
              ) : (
                <Select
                  aria-label={t('unitsSelectLabel')}
                  size="md"
                  wrapperClassName="w-auto shrink-0"
                  value={activeUnit}
                  onChange={(e) =>
                    setMetricOverride(metric.short_key, metric.unit, e.target.value as DisplayUnitId)
                  }
                >
                  {unitOptions.map((u) => (
                    <option key={u} value={u}>
                      {getDisplayUnitOptionLabel(u, lang)}
                    </option>
                  ))}
                </Select>
              )}
              {isUnitOverridden && globalUnit && (
                <Button
                  variant="secondary"
                  size="sm"
                  iconOnly
                  onClick={() => setMetricOverride(metric.short_key, metric.unit, null)}
                  title={`${t('unitsResetToGlobal')}: ${getDisplayUnitOptionLabel(globalUnit, lang)}`}
                  aria-label={`${t('unitsResetToGlobal')}: ${getDisplayUnitOptionLabel(globalUnit, lang)}`}
                >
                  <RotateCcw className="h-3 w-3 text-body-muted" />
                </Button>
              )}
            </div>
          )}
          {shortKey === 'sleep' && onOpenSleepRhythm && (
            <Button
              variant="secondary"
              size="md"
              onClick={() => onOpenSleepRhythm(data?.end_date ?? endDate)}
            >
              <Moon className="h-3.5 w-3.5 text-indigo-400" />
              <span>{t('openSleepRhythm')}</span>
            </Button>
          )}
          <div ref={infoContainerRef} className="relative">
            <Button
              variant="secondary"
              size="md"
              iconOnly
              onClick={() => setInfoOpen((prev) => !prev)}
              aria-expanded={infoOpen}
              aria-haspopup="dialog"
              aria-label={t('metricInfoTooltip')}
              title={`${t('metricInfoTooltip')} (I)`}
            >
              <Info className={`h-4 w-4 ${infoOpen ? 'text-sky-400' : 'text-secondary'}`} />
            </Button>

            {infoOpen && (
              <div
                role="dialog"
                aria-label={`${t('aboutPrefix')} ${metric.display_name}`}
                className="absolute top-full right-0 z-30 mt-2 w-[min(420px,calc(100vw-3rem))] rounded-panel border border-strong/90 bg-surface-elevated p-4 shadow-2xl"
              >
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-body">
                    <Info className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                    <span>
                      {t('aboutPrefix')} {metric.display_name}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setInfoOpen(false)}
                    aria-label={t('aboutClose')}
                    className={`rounded-control p-1 text-secondary transition hover:bg-surface-subtle hover:text-primary ${FOCUS_RING_CLS}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="text-xs leading-relaxed text-body-muted">{metric.description}</p>
                {metric.methodology && (
                  <div className="mt-3 rounded-control border border-subtle bg-surface-canvas/70 p-2.5 text-[11.5px] leading-relaxed text-secondary">
                    <span className="font-semibold text-body">{t('methodologyThresholds')} </span>
                    {metric.methodology}
                  </div>
                )}
              </div>
            )}
          </div>
          <Button
            variant="secondary"
            size="md"
            onClick={() =>
              onAskAi(
                lang === 'ru'
                  ? `Проанализируй показатель «${metric.display_name}» за период ${range} (${start_date} – ${end_date}) и объясни, как это влияет на моё восстановление и тренировки.`
                  : `Analyze my ${metric.display_name} over the ${range} window (${start_date} to ${end_date}) and explain how it affects my readiness and training.`,
              )
            }
          >
            <Sparkles className="h-3.5 w-3.5 text-orange-400" />
            <span>{t('askAiAboutMetric')}</span>
          </Button>
        </div>
      </div>

      {/* Quick Timeframe Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-subtle/90 bg-surface-card px-4 py-2.5">
        <SegmentedControl<TimeRange>
          ariaLabel={t('range1W')}
          size="md"
          equalWidth
          value={range}
          onChange={(next) => {
            if (next === 'ALL') setEndDate(undefined)
            onChangeRange(next)
          }}
          options={ranges}
        />

        <div className="flex items-center gap-2 text-xs">
          {!isAll && endDate !== undefined && canGoNext && (
            <Button variant="secondary" size="lg" onClick={() => setEndDate(undefined)}>
              {t('latestBtn')}
            </Button>
          )}
          <div className="inline-flex items-center gap-0.5 rounded-control border border-subtle/70 bg-[var(--color-segment-track)] p-[3px] text-xs">
            <button
              type="button"
              onClick={() => setEndDate(shiftDate(end_date, -step))}
              disabled={!canGoPrev}
              className={`flex h-7 w-7 items-center justify-center rounded-control-sm text-secondary transition hover:bg-surface-subtle hover:text-primary disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-secondary ${FOCUS_RING_CLS}`}
              title={t('prevPeriod')}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="whitespace-nowrap px-2 font-medium tabular-nums text-body">
              {formatDateRange(start_date, end_date, lang)}
            </span>
            <button
              type="button"
              onClick={() => {
                if (!canGoNext) return
                const nextEnd = shiftDate(end_date, step)
                setEndDate(nextEnd >= latestBound ? undefined : nextEnd)
              }}
              disabled={!canGoNext}
              className={`flex h-7 w-7 items-center justify-center rounded-control-sm text-secondary transition hover:bg-surface-subtle hover:text-primary disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-secondary ${FOCUS_RING_CLS}`}
              title={t('nextPeriod')}
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Chart Card or Workouts Table */}
      <div
        className={`rounded-card border border-subtle/90 bg-surface-card ${
          data.chart_type === 'workouts_table' ? 'p-4' : 'px-2.5 py-4'
        }`}
      >
        {data.chart_type === 'workouts_table' ? (
          <div className="overflow-x-auto">
            {data.series.length === 0 ? (
              <div className="py-12 text-center text-xs text-secondary">
                {t('noWorkoutsTimeframe')} ({formatDateRange(start_date, end_date, lang)}).
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-subtle text-[11px] text-secondary">
                  <tr>
                    <th className="py-2 pr-3">{t('colDate')}</th>
                    <th className="py-2 pr-3">{t('colActivity')}</th>
                    <th className="py-2 pr-3">{t('colDuration')}</th>
                    <th className="py-2 pr-3">{t('colDistance')}</th>
                    <th className="py-2 pr-3">{t('colAvgHr')}</th>
                    <th className="py-2 pr-3">{t('colTrimp')}</th>
                    <th className="py-2 pr-3">{t('colEf')}</th>
                    <th className="py-2 pr-3">{t('colDrift')} %</th>
                    <th className="py-2 pr-3">{t('colHrr1')}</th>
                    <th className="py-2">{t('colEffortSrpe')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-subtle/60 text-body">
                  {[...data.series].reverse().map((w) => (
                    <tr key={w.id} className="hover:bg-surface-subtle/30">
                      <td className="py-2 pr-3 tabular-nums text-secondary">{formatDate(String(w.t), lang)}</td>
                      <td className="py-2 pr-3 font-medium text-primary">{w.display_type}</td>
                      <td className="py-2 pr-3 tabular-nums">
                        {w.duration_min ? `${Number(w.duration_min).toFixed(0)}${mUnit}` : '-'}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">
                        {w.distance_km ? formatMetricValue(Number(w.distance_km), distSpec, lang) : '-'}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">
                        {w.hr_avg ? `${Number(w.hr_avg).toFixed(0)} ${formatUnit('bpm', lang)}` : '-'}
                      </td>
                      <td className="py-2 pr-3 font-semibold tabular-nums text-orange-300">{w.trimp ?? '-'}</td>
                      <td className="py-2 pr-3 tabular-nums">{w.value ?? '-'}</td>
                      <td className="py-2 pr-3 tabular-nums">
                        {w.decoupling_pct !== null && w.decoupling_pct !== undefined
                          ? `${w.decoupling_pct}%`
                          : '-'}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">
                        {w.hrr1_bpm ? `${w.hrr1_bpm} ${formatUnit('bpm', lang)}` : '-'}
                      </td>
                      <td className="py-2 tabular-nums">{w.effort ? `${w.effort} (${w.srpe ?? '-'})` : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ) : (
          <MetricChart data={data} displayUnit={activeUnit} />
        )}
      </div>

      {/* Period Statistics Strip */}
      {data.chart_type === 'sleep_hypnogram' || data.chart_type === 'sleep_stages' ? (
        (() => {
          const isHyp = data.chart_type === 'sleep_hypnogram'
          const sumObj = (data.summary ?? {}) as Record<string, any>
          const sumStage = (stage: string) =>
            data.series
              .filter((s) => s.stage === stage)
              .reduce((acc, s) => acc + Number(s.duration_min || 0), 0)
          const avgField = (key: string): number | null => {
            const vals = data.series
              .map((r) => r[key])
              .filter((v): v is number => v !== null && v !== undefined && !Number.isNaN(Number(v)))
              .map(Number)
            if (vals.length === 0) return null
            return vals.reduce((a, b) => a + b, 0) / vals.length
          }

          const totalMin: number | null = isHyp
            ? (sumObj.sleep_total_min ?? (data.series.length > 0 ? sumStage('Deep') + sumStage('Core') + sumStage('REM') + sumStage('Sleep') : null))
            : (avgField('value') ?? stats.avg)
          const deepMin: number | null = isHyp ? (sumObj.sleep_deep_min ?? (data.series.length > 0 ? sumStage('Deep') : null)) : avgField('deep')
          const coreMin: number | null = isHyp ? (sumObj.sleep_core_min ?? (data.series.length > 0 ? sumStage('Core') : null)) : avgField('core')
          const remMin: number | null = isHyp ? (sumObj.sleep_rem_min ?? (data.series.length > 0 ? sumStage('REM') : null)) : avgField('rem')
          const awakeMin: number | null = isHyp ? (sumObj.sleep_awake_min ?? (data.series.length > 0 ? sumStage('Awake') : null)) : avgField('awake')

          const pct = (part: number | null, denom: number | null = totalMin) =>
            part !== null && denom !== null && denom > 0
              ? `${Math.round((part / denom) * 100)}%`
              : null

          const sessionTotal =
            totalMin !== null && awakeMin !== null ? totalMin + awakeMin : totalMin

          const sleepCards: {
            label: string
            val: string
            inlinePct?: string | null
            sub?: string | null
            dot: string | null
          }[] = [
            {
              label: isHyp ? t('totalAsleep') : t('avgTotalAsleep'),
              val: formatDurationHM(totalMin, lang),
              sub:
                !isHyp && stats.min !== null && stats.max !== null
                  ? `${formatDurationHM(stats.min, lang)} – ${formatDurationHM(stats.max, lang)}`
                  : null,
              dot: null,
            },
            {
              label: isHyp ? t('deepSleep') : t('avgDeepSleep'),
              val: formatDurationHM(deepMin, lang),
              inlinePct: pct(deepMin),
              dot: 'bg-indigo-500',
            },
            {
              label: isHyp ? t('coreSleep') : t('avgCoreSleep'),
              val: formatDurationHM(coreMin, lang),
              inlinePct: pct(coreMin),
              dot: 'bg-blue-500',
            },
            {
              label: isHyp ? t('remSleep') : t('avgRemSleep'),
              val: formatDurationHM(remMin, lang),
              inlinePct: pct(remMin),
              dot: 'bg-sky-400',
            },
            {
              label: isHyp ? t('awakeTime') : t('avgAwakeTime'),
              val: formatDurationHM(awakeMin, lang),
              inlinePct: pct(awakeMin, sessionTotal),
              dot: 'bg-rose-400',
            },
          ]

          if (isHyp) {
            sleepCards.push({
              label: t('segments'),
              val: stats.count.toLocaleString(),
              dot: null,
            })
          }

          return (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(135px,1fr))] gap-3">
              {sleepCards.map((c) => (
                <div key={c.label} className="min-w-0 overflow-hidden rounded-panel border border-subtle/90 bg-surface-card p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-secondary">
                    {c.dot && <span className={`h-2 w-2 shrink-0 rounded-full ${c.dot}`} />}
                    <span className="truncate">{c.label}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="text-base font-semibold tabular-nums text-primary">
                      {c.val}
                      {c.inlinePct && (
                        <span className="ml-1.5 text-xs font-normal text-secondary">
                          ({c.inlinePct})
                        </span>
                      )}
                    </span>
                    {c.sub && <span className="text-[11px] tabular-nums text-secondary">{c.sub}</span>}
                  </div>
                </div>
              ))}
            </div>
          )
        })()
      ) : data.chart_type === 'blood_pressure' ? (
        (() => {
          const bpSum = (data.summary ?? {}) as Record<string, any>
          const unitLabel = formatUnit(metric.unit, lang)
          const fmtVal = (v: unknown) =>
            v !== null && v !== undefined && !Number.isNaN(Number(v))
              ? `${Math.round(Number(v))} ${unitLabel}`
              : '-'
          const fmtRange = (mn: unknown, mx: unknown) =>
            mn != null && mx != null
              ? `${Math.round(Number(mn))}–${Math.round(Number(mx))} ${unitLabel}`
              : null

          const bpCards: { label: string; val: string; sub?: string | null; dot?: string | null }[] = [
            {
              label: t('bpSystolic'),
              val: fmtVal(bpSum.avg_sys),
              sub: fmtRange(bpSum.min_sys, bpSum.max_sys),
              dot: 'bg-ink-primary',
            },
            {
              label: t('bpDiastolic'),
              val: fmtVal(bpSum.avg_dia),
              sub: fmtRange(bpSum.min_dia, bpSum.max_dia),
              dot: 'bg-rose-400',
            },
            {
              label: t('bpPulsePressure'),
              val: fmtVal(bpSum.pulse_pressure_avg),
              sub: `${t('bpSystolic').slice(0, 3)} − ${t('bpDiastolic').slice(0, 3)}`,
              dot: null,
            },
            {
              label: t('bpReadings'),
              val: Number(bpSum.readings_count ?? stats.count ?? 0).toLocaleString(),
              dot: null,
            },
          ]

          return (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(135px,1fr))] gap-3">
              {bpCards.map((c) => (
                <div key={c.label} className="min-w-0 overflow-hidden rounded-panel border border-subtle/90 bg-surface-card p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-secondary">
                    {c.dot && <span className={`h-2 w-2 shrink-0 rounded-full ${c.dot}`} />}
                    <span className="truncate">{c.label}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="text-base font-semibold tabular-nums text-primary">{c.val}</span>
                    {c.sub && <span className="text-[11px] tabular-nums text-secondary">{c.sub}</span>}
                  </div>
                </div>
              ))}
            </div>
          )
        })()
      ) : (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(135px,1fr))] gap-3">
          <div className="min-w-0 overflow-hidden rounded-panel border border-subtle/90 bg-surface-card p-3.5">
            <div className="text-[11px] text-secondary">{t('periodAverage')}</div>
            <div className="mt-1 text-base font-semibold tabular-nums text-primary">
              {formatStat(stats.avg, metric.unit, metric.short_key, lang, unitSpec)}
            </div>
          </div>
          <div className="min-w-0 overflow-hidden rounded-panel border border-subtle/90 bg-surface-card p-3.5">
            <div className="text-[11px] text-secondary">
              {isInversePace ? t('unitsPaceSlowest') : t('minimum')}
            </div>
            <div className="mt-1 text-base font-semibold tabular-nums text-primary">
              {formatStat(stats.min, metric.unit, metric.short_key, lang, unitSpec)}
            </div>
          </div>
          <div className="min-w-0 overflow-hidden rounded-panel border border-subtle/90 bg-surface-card p-3.5">
            <div className="text-[11px] text-secondary">
              {isInversePace ? t('unitsPaceFastest') : t('maximum')}
            </div>
            <div className="mt-1 text-base font-semibold tabular-nums text-primary">
              {formatStat(stats.max, metric.unit, metric.short_key, lang, unitSpec)}
            </div>
          </div>
          {stats.total !== null && (
            <div className="min-w-0 overflow-hidden rounded-panel border border-subtle/90 bg-surface-card p-3.5">
              <div className="text-[11px] text-secondary">{t('periodTotal')}</div>
              <div className="mt-1 text-base font-semibold tabular-nums text-primary">
                {formatStat(stats.total, metric.unit, metric.short_key, lang, unitSpec)}
              </div>
            </div>
          )}
          <div className="min-w-0 overflow-hidden rounded-panel border border-subtle/90 bg-surface-card p-3.5">
            <div className="text-[11px] text-secondary">{t('dataPoints')}</div>
            <div className="mt-1 text-base font-semibold tabular-nums text-primary">
              {stats.count.toLocaleString()}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
