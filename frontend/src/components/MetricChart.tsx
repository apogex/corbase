import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { echarts, escapeHtml, type ECharts, type EChartsCoreOption } from '../utils/echarts'
import type { MetricSeriesResponse, MetricYScale, ThemeMode } from '../api/client'
import { useI18n } from '../i18n/context'
import type { Lang } from '../i18n/translations'
import { useTheme } from '../theme/context'
import { useUnits } from '../units/context'
import { computeYAxisBounds, formatAxisValue, isWithinStrictScale } from '../utils/chartScale'
import { formatDate, formatDateRange, formatDurationHM, formatDurationHMS, formatUnit } from '../utils/format'
import {
  getRecoveryArcColor,
  resolveRecoveryColorKnots,
  type RecoveryColorKnots,
  type RecoveryThresholds,
} from '../pages/summary/helpers'
import {
  convertDelta,
  convertValue,
  formatCompoundFtInFromInches,
  formatCompoundStoneFromStones,
  formatPaceMMSS,
  getConversionSpec,
  resolveMetricUnit,
  transformYScale,
  type DisplayUnitId,
} from '../utils/units'

interface ChartPalette {
  tooltipBg: string
  tooltipBorder: string
  tooltipText: string
  tooltipExtraCss: string
  axisLabel: string
  axisLabelStrong: string
  splitLine: string
  splitLineFaint: string
  axisPointer: string
  gaugeTrack: string
  gaugeText: string
  zoomBorder: string
  zoomBg: string
  zoomHandle: string
  zoomDataLine: string
  zoomText: string
  bpSysColor: string
  bpSysBorder: string
  bpSysBar: string
  bpSysTooltip: string
  bpDiaLabel: string
  hrAvgLine: string
  primaryLine: string
  primaryAreaTop: string
  primaryAreaBottom: string
  baselineLine: string
  goalLabel: string
  cautionLabel: string
  dangerLabel: string
  cautionBandText: string
}

function getChartPalette(theme: ThemeMode): ChartPalette {
  if (theme === 'light') {
    return {
      tooltipBg: '#ffffff',
      tooltipBorder: '#d5dce6',
      tooltipText: '#10141c',
      tooltipExtraCss: 'box-shadow: 0 8px 24px rgba(15,23,42,0.12);',
      axisLabel: '#495264',
      axisLabelStrong: '#1e2430',
      splitLine: 'rgba(15,23,42,0.08)',
      splitLineFaint: 'rgba(15,23,42,0.06)',
      axisPointer: 'rgba(73,82,100,0.35)',
      gaugeTrack: 'rgba(15,23,42,0.10)',
      gaugeText: '#10141c',
      zoomBorder: '#d5dce6',
      zoomBg: 'rgba(241,243,247,0.95)',
      zoomHandle: '#ffffff',
      zoomDataLine: '#94a3b8',
      zoomText: '#495264',
      bpSysColor: '#1e293b',
      bpSysBorder: '#475569',
      bpSysBar: 'rgba(30,41,59,0.22)',
      bpSysTooltip: '#1e293b',
      bpDiaLabel: '#be123c',
      hrAvgLine: '#e11d48',
      primaryLine: '#0284c7',
      primaryAreaTop: 'rgba(2,132,199,0.18)',
      primaryAreaBottom: 'rgba(2,132,199,0.0)',
      baselineLine: '#64748b',
      goalLabel: '#047857',
      cautionLabel: '#b45309',
      dangerLabel: '#dc2626',
      cautionBandText: 'rgba(180,83,9,0.85)',
    }
  }
  return {
    tooltipBg: '#0e0e13',
    tooltipBorder: '#2a2a32',
    tooltipText: '#f5f5f5',
    tooltipExtraCss: '',
    axisLabel: '#a3a3a3',
    axisLabelStrong: '#d4d4d4',
    splitLine: 'rgba(163,163,163,0.1)',
    splitLineFaint: 'rgba(163,163,163,0.08)',
    axisPointer: 'rgba(163,163,163,0.3)',
    gaugeTrack: 'rgba(46,46,46,0.75)',
    gaugeText: '#fafafa',
    zoomBorder: '#2a2a32',
    zoomBg: 'rgba(6, 6, 8, 0.94)',
    zoomHandle: '#e5e5e5',
    zoomDataLine: '#737373',
    zoomText: '#a3a3a3',
    bpSysColor: '#f5f5f5',
    bpSysBorder: '#737373',
    bpSysBar: 'rgba(226, 232, 240, 0.34)',
    bpSysTooltip: '#e5e5e5',
    bpDiaLabel: '#fda4af',
    hrAvgLine: '#fda4af',
    primaryLine: '#38bdf8',
    primaryAreaTop: 'rgba(56,189,248,0.22)',
    primaryAreaBottom: 'rgba(56,189,248,0.0)',
    baselineLine: '#a3a3a3',
    goalLabel: '#34d399',
    cautionLabel: '#fbbf24',
    dangerLabel: '#f87171',
    cautionBandText: 'rgba(251, 191, 36, 0.85)',
  }
}

interface EChartBoxProps {
  option: EChartsCoreOption
  height?: number | string
}

export const EChartBox = memo(function EChartBox({ option, height = 340 }: EChartBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<ECharts | null>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const chart = echarts.init(el, undefined, { renderer: 'canvas' })
    chartRef.current = chart

    let rafId = 0
    const ro = new ResizeObserver(() => {
      if (rafId) window.cancelAnimationFrame(rafId)
      rafId = window.requestAnimationFrame(() => {
        rafId = 0
        chart.resize()
      })
    })
    ro.observe(el)

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      ro.disconnect()
      chart.dispose()
      chartRef.current = null
    }
  }, [])

  useEffect(() => {
    if (chartRef.current) {
      chartRef.current.setOption(option, { notMerge: true })
    }
  }, [option])

  return <div ref={containerRef} style={{ width: '100%', height }} />
})

export const Sparkline = memo(function Sparkline({
  data,
  color = '#fb7185',
  height = 44,
  scale,
}: {
  data: { day: string; value: number }[]
  color?: string
  height?: number
  scale?: MetricYScale | null
}) {
  const { t } = useI18n()
  const option = useMemo<echarts.EChartsCoreOption | null>(() => {
    if (!data || data.length < 2) return null
    const values = data.map((d) => d.value).filter((v) => typeof v === 'number' && Number.isFinite(v))
    const yAxis: Record<string, any> = scale && values.length > 0
      ? (() => {
          const b = computeYAxisBounds(Math.min(...values), Math.max(...values), scale)
          return { type: 'value', show: false, min: b.min, max: b.max }
        })()
      : { type: 'value', show: false, scale: true }
    return {
      animation: false,
      grid: { top: 4, bottom: 4, left: 2, right: 2 },
      xAxis: { type: 'category', show: false, boundaryGap: false, data: data.map((d) => d.day) },
      yAxis,
      series: [
        {
          type: 'line',
          data: data.map((d) => d.value),
          showSymbol: false,
          smooth: 0.3,
          lineStyle: { width: 2, color },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: `${color}44` },
              { offset: 1, color: `${color}00` },
            ]),
          },
        },
      ],
    }
  }, [data, color, scale])

  if (!option) {
    return <div style={{ height }} className="flex items-center text-[11px] text-zinc-600">{t('noTrend')}</div>
  }
  return <EChartBox option={option} height={height} />
})

type RgbTuple = readonly [number, number, number]

function lerpRgbStr(a: RgbTuple, b: RgbTuple, t: number): string {
  const c = Math.max(0, Math.min(1, t))
  const r = Math.round(a[0] + (b[0] - a[0]) * c)
  const g = Math.round(a[1] + (b[1] - a[1]) * c)
  const bl = Math.round(a[2] + (b[2] - a[2]) * c)
  return `rgb(${r},${g},${bl})`
}

function recoveryTrackColorAt(pct: number, isLight: boolean, knots: RecoveryColorKnots): string {
  const rose: RgbTuple = isLight ? [225, 29, 72] : [244, 63, 94]
  const amber: RgbTuple = isLight ? [217, 119, 6] : [245, 158, 11]
  const emerald: RgbTuple = isLight ? [5, 150, 105] : [52, 211, 153]
  const { roseEnd, amberStart, amberEnd, emeraldStart } = knots
  if (pct <= roseEnd) return lerpRgbStr(rose, rose, 0)
  if (pct < amberStart) {
    const span = amberStart - roseEnd
    return span > 0 ? lerpRgbStr(rose, amber, (pct - roseEnd) / span) : lerpRgbStr(amber, amber, 0)
  }
  if (pct < amberEnd) return lerpRgbStr(amber, amber, 0)
  if (pct <= emeraldStart) {
    const span = emeraldStart - amberEnd
    return span > 0
      ? lerpRgbStr(amber, emerald, Math.pow((pct - amberEnd) / span, 0.6))
      : lerpRgbStr(emerald, emerald, 0)
  }
  return lerpRgbStr(emerald, emerald, 0)
}

const GAUGE_CX = 92
const GAUGE_CY = 92
const GAUGE_R = 70
const GAUGE_START_DEG = 215
const GAUGE_SWEEP_DEG = 250
const GAUGE_TRANSITION_STEPS = 25

function gaugePolarPt(pct: number): { x: number; y: number } {
  const rad = ((GAUGE_START_DEG - (pct / 100) * GAUGE_SWEEP_DEG) * Math.PI) / 180
  return { x: GAUGE_CX + GAUGE_R * Math.cos(rad), y: GAUGE_CY - GAUGE_R * Math.sin(rad) }
}

function gaugeArcPath(fromPct: number, toPct: number): string {
  const clampedTo = Math.max(fromPct + 0.05, toPct)
  const p1 = gaugePolarPt(fromPct)
  const p2 = gaugePolarPt(clampedTo)
  const sweep = ((clampedTo - fromPct) / 100) * GAUGE_SWEEP_DEG
  const largeArc = sweep > 180 ? 1 : 0
  return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${GAUGE_R} ${GAUGE_R} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`
}

export const RecoveryGauge = memo(function RecoveryGauge({
  score,
  thresholds,
  ariaLabel,
}: {
  score: number | null
  thresholds?: RecoveryThresholds
  ariaLabel?: string
}) {
  const { theme } = useTheme()
  const isLight = theme === 'light'
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const [boxWidth, setBoxWidth] = useState(160)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    let rafId = 0
    const update = () => {
      const w = el.clientWidth
      if (w > 0) setBoxWidth((prev) => (prev === w ? prev : w))
    }
    update()
    const ro = new ResizeObserver(() => {
      if (rafId) window.cancelAnimationFrame(rafId)
      rafId = window.requestAnimationFrame(() => {
        rafId = 0
        update()
      })
    })
    ro.observe(el)
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      ro.disconnect()
    }
  }, [])

  const knots = useMemo(
    () => resolveRecoveryColorKnots(thresholds),
    [thresholds?.cautionMin, thresholds?.goMin],
  )

  const trackSegments = useMemo(() => {
    const { roseEnd, amberStart, amberEnd, emeraldStart } = knots
    const segs: { d: string; stroke: string }[] = []
    if (roseEnd > 0) {
      segs.push({
        d: gaugeArcPath(0, Math.min(100, roseEnd + 0.35)),
        stroke: recoveryTrackColorAt(0, isLight, knots),
      })
    }
    const ramp1Span = amberStart - roseEnd
    if (ramp1Span > 0) {
      const step1 = ramp1Span / GAUGE_TRANSITION_STEPS
      for (let i = 0; i < GAUGE_TRANSITION_STEPS; i++) {
        const a = roseEnd + i * step1
        const b = Math.min(amberStart + 0.35, 100, a + step1 + 0.25)
        segs.push({
          d: gaugeArcPath(a, b),
          stroke: recoveryTrackColorAt(a + step1 / 2, isLight, knots),
        })
      }
    }
    if (amberEnd > amberStart) {
      segs.push({
        d: gaugeArcPath(amberStart, Math.min(100, amberEnd + 0.35)),
        stroke: recoveryTrackColorAt((amberStart + amberEnd) / 2, isLight, knots),
      })
    }
    const ramp2Span = emeraldStart - amberEnd
    if (ramp2Span > 0) {
      const step2 = ramp2Span / GAUGE_TRANSITION_STEPS
      for (let i = 0; i < GAUGE_TRANSITION_STEPS; i++) {
        const a = amberEnd + i * step2
        const b = Math.min(emeraldStart + 0.35, 100, a + step2 + 0.25)
        segs.push({
          d: gaugeArcPath(a, b),
          stroke: recoveryTrackColorAt(a + step2 / 2, isLight, knots),
        })
      }
    }
    if (emeraldStart < 100) {
      segs.push({
        d: gaugeArcPath(emeraldStart, 100),
        stroke: recoveryTrackColorAt(100, isLight, knots),
      })
    }
    return segs
  }, [isLight, knots])

  const capStart = gaugePolarPt(0)
  const capEnd = gaugePolarPt(100)
  const clampedScore =
    score !== null && Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : null
  const progressPath = clampedScore !== null && clampedScore > 0.1 ? gaugeArcPath(0, clampedScore) : ''
  const progressColor = getRecoveryArcColor(clampedScore, thresholds)
  const effectiveSize = Math.min(boxWidth, 175)
  const height = Math.max(120, Math.min(172, Math.round(effectiveSize * 0.92)))
  const valueFill = isLight ? '#10141c' : '#f7f7fa'
  const formattedScore = clampedScore !== null ? `${clampedScore.toFixed(1)}%` : '-'
  const computedAriaLabel = ariaLabel ? `${ariaLabel}: ${formattedScore}` : formattedScore

  return (
    <div ref={wrapRef} className="flex w-full min-w-0 items-center justify-center">
      <svg
        viewBox="0 0 184 168"
        style={{ width: '100%', maxWidth: `${effectiveSize}px`, height: `${height}px` }}
        className="overflow-visible"
        role="img"
        aria-label={computedAriaLabel}
      >
        <g opacity={isLight ? 0.23 : 0.28}>
          <circle
            cx={capStart.x.toFixed(2)}
            cy={capStart.y.toFixed(2)}
            r={5.5}
            fill={recoveryTrackColorAt(0, isLight, knots)}
          />
          <circle
            cx={capEnd.x.toFixed(2)}
            cy={capEnd.y.toFixed(2)}
            r={5.5}
            fill={recoveryTrackColorAt(100, isLight, knots)}
          />
          {trackSegments.map((seg, i) => (
            <path
              key={i}
              d={seg.d}
              fill="none"
              stroke={seg.stroke}
              strokeWidth={11}
              strokeLinecap="butt"
            />
          ))}
        </g>
        {progressPath && (
          <path
            d={progressPath}
            fill="none"
            stroke={progressColor}
            strokeWidth={11}
            strokeLinecap="round"
          />
        )}
        <text
          x={GAUGE_CX}
          y={96}
          textAnchor="middle"
          dominantBaseline="middle"
          fontSize={27}
          fontWeight={700}
          fill={valueFill}
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {clampedScore !== null ? `${clampedScore.toFixed(1)}%` : '-'}
        </text>
      </svg>
    </div>
  )
})

function formatXLabel(raw: string, range: string, lang: Lang): string {
  if (range === '1D' && raw.includes('T')) {
    return raw.slice(11, 16)
  }
  return formatDate(raw, lang)
}

export const MetricChart = memo(function MetricChart({
  data,
  displayUnit,
}: {
  data: MetricSeriesResponse
  displayUnit?: DisplayUnitId | null
}) {
  const { lang, t } = useI18n()
  const { theme } = useTheme()
  const { units } = useUnits()
  const pal = useMemo(() => getChartPalette(theme), [theme])

  const effectiveUnit =
    displayUnit !== undefined
      ? displayUnit
      : resolveMetricUnit(data.metric.short_key, data.metric.unit, units)
  const unitSpec = useMemo(
    () => getConversionSpec(data.metric.short_key, data.metric.unit, effectiveUnit),
    [data.metric.short_key, data.metric.unit, effectiveUnit],
  )
  const effectiveYScale = useMemo(
    () => transformYScale(data.y_scale, unitSpec),
    [data.y_scale, unitSpec],
  )

  const chartSpec = useMemo<{ option: echarts.EChartsCoreOption; height: number } | null>(() => {
    const { chart_type, series, range, metric, thresholds, y_scale_secondary: yScaleSecondary } = data
    const yScale = effectiveYScale
    const shortKey = metric.short_key

    const mapVal = (raw: unknown): number | null => {
      if (raw === null || raw === undefined) return null
      const n = Number(raw)
      if (!Number.isFinite(n)) return null
      return convertValue(n, unitSpec)
    }

    const fmtTick = (v: number): string => {
      if (!unitSpec) return formatAxisValue(v)
      if (unitSpec.kind === 'inverse_pace') return formatPaceMMSS(v)
      if (unitSpec.targetUnit === 'ft_in') return formatCompoundFtInFromInches(v)
      if (unitSpec.targetUnit === 'st') return `${formatAxisValue(v)} ${formatUnit('st', lang)}`
      return formatAxisValue(v)
    }

    const fmtTooltipVal = (v: unknown): string => {
      if (typeof v !== 'number' || !Number.isFinite(v)) return '-'
      if (!unitSpec) return formatAxisValue(v)
      if (unitSpec.kind === 'inverse_pace') return `${formatPaceMMSS(v)} ${formatUnit(unitSpec.targetUnit, lang)}`
      if (unitSpec.targetUnit === 'ft_in') return formatCompoundFtInFromInches(v)
      if (unitSpec.targetUnit === 'st') return formatCompoundStoneFromStones(v, lang)
      return unitSpec.formatConverted(v, lang)
    }

    const buildScaledYAxis = (
      scale: MetricYScale | null | undefined,
      opts: {
        extraValues?: Array<number | null | undefined>
        labelFormatter?: (v: number) => string
        name?: string
        splitLine?: Record<string, any>
        fallbackScale?: boolean
        inverse?: boolean
      } = {},
    ): Record<string, any> => {
      const axis: Record<string, any> = {
        type: 'value',
        ...(opts.name ? { name: opts.name } : {}),
        ...(opts.inverse ? { inverse: true } : {}),
        axisLabel: {
          color: pal.axisLabel,
          fontSize: 11,
          formatter: opts.labelFormatter ?? ((v: number) => formatAxisValue(v)),
        },
        splitLine: opts.splitLine ?? { lineStyle: { color: pal.splitLine } },
      }
      if (!scale) {
        if (opts.fallbackScale) axis.scale = true
        return axis
      }
      const extras = (opts.extraValues ?? []).filter(
        (v): v is number => typeof v === 'number' && Number.isFinite(v) && isWithinStrictScale(v, scale),
      )
      axis.min = (v: { min: number; max: number }) => computeYAxisBounds(v.min, v.max, scale, extras).min
      axis.max = (v: { min: number; max: number }) => computeYAxisBounds(v.min, v.max, scale, extras).max
      if (scale.integer_ticks) {
        axis.minInterval = 1
      }
      return axis
    }

    if (!series || series.length === 0) {
      return null
    }

    const tooltipBase = {
      backgroundColor: pal.tooltipBg,
      borderColor: pal.tooltipBorder,
      textStyle: { color: pal.tooltipText, fontSize: 12 },
      extraCssText: pal.tooltipExtraCss,
    }

    const hasZoom = range === '6M' || range === '1Y' || range === 'ALL'
    const baseGrid = {
      top: 28,
      right: 14,
      bottom: hasZoom ? 68 : 8,
      left: 10,
      containLabel: true,
    }
    const dataZoom = hasZoom
      ? [
          { type: 'inside' },
          {
            type: 'slider',
            height: 44,
            bottom: 8,
            moveHandleSize: 8,
            borderColor: pal.zoomBorder,
            backgroundColor: pal.zoomBg,
            fillerColor: 'rgba(255, 159, 10, 0.16)',
            dataBackground: {
              lineStyle: { color: pal.zoomDataLine, width: 1 },
              areaStyle: { color: 'rgba(115, 115, 115, 0.18)' },
            },
            selectedDataBackground: {
              lineStyle: { color: '#ff9f0a', width: 1.5 },
              areaStyle: { color: 'rgba(255, 159, 10, 0.26)' },
            },
            handleStyle: { color: pal.zoomHandle, borderColor: '#ff9f0a' },
            moveHandleStyle: { color: pal.zoomDataLine },
            textStyle: { color: pal.zoomText, fontSize: 11 },
          },
        ]
      : []

    // 1. Sleep Hypnogram (1D)
    if (chart_type === 'sleep_hypnogram') {
      const hasUnspecifiedSleep = series.some((s) => s.stage === 'Sleep')
      const stageOrder = hasUnspecifiedSleep
        ? ['Awake', 'REM', 'Core', 'Deep', 'Sleep']
        : ['Awake', 'REM', 'Core', 'Deep']
      const stageLabelMap: Record<string, string> = {
        Awake: t('stageAwake'),
        REM: t('stageRem'),
        Core: t('stageCore'),
        Deep: t('stageDeep'),
        Sleep: t('stageSleep'),
      }
      const stageColors: Record<string, string> = {
        Awake: '#fb7185',
        REM: '#38bdf8',
        Core: '#3b82f6',
        Deep: '#6366f1',
        Sleep: '#818cf8',
      }
      const filtered = series.filter((s) => stageOrder.includes(s.stage))
      const items = filtered.map((s) => ({
        name: stageLabelMap[s.stage] ?? s.stage,
        value: [
          stageOrder.indexOf(s.stage),
          new Date(s.start).getTime(),
          new Date(s.end).getTime(),
          s.duration_min,
        ],
        itemStyle: { color: stageColors[s.stage] || '#737373' },
      }))

      const option: echarts.EChartsCoreOption = {
        tooltip: {
          ...tooltipBase,
          formatter: (p: any) => {
            const [, st, en, dur] = p.value
            const fmt = (ms: number) => new Date(ms).toTimeString().slice(0, 5)
            return `<b>${p.name}</b><br/>${fmt(st)} – ${fmt(en)} (${formatDurationHM(dur, lang)})`
          },
        },
        grid: { top: 16, right: 12, bottom: 8, left: 8, containLabel: true },
        xAxis: {
          type: 'time',
          axisLabel: { color: pal.axisLabel, fontSize: 11 },
          splitLine: { lineStyle: { color: pal.splitLineFaint } },
        },
        yAxis: {
          type: 'category',
          data: stageOrder.map((s) => stageLabelMap[s] ?? s),
          inverse: true,
          axisLabel: { color: pal.axisLabelStrong, fontSize: 11 },
          splitLine: { show: false },
        },
        series: [
          {
            type: 'custom',
            renderItem: (_params: any, api: any) => {
              const catIdx = api.value(0)
              const start = api.coord([api.value(1), catIdx])
              const end = api.coord([api.value(2), catIdx])
              const h = api.size([0, 1])[1] * 0.58
              return {
                type: 'rect',
                shape: echarts.graphic.clipRectByRect(
                  { x: start[0], y: start[1] - h / 2, width: Math.max(end[0] - start[0], 2), height: h },
                  _params.coordSys,
                ),
                style: api.style(),
              }
            },
            encode: { x: [1, 2], y: 0 },
            data: items,
          },
        ],
      }
      return { option, height: 320 }
    }

    // 2. Sleep Stages Stacked (1W..1Y)
    if (chart_type === 'sleep_stages') {
      const labels = series.map((d) => formatXLabel(d.t, range, lang))
      const goalMin = thresholds?.goal_min ?? 480
      const hrUnit = lang === 'ru' ? 'ч' : 'h'
      const sleepScale: MetricYScale = yScale ?? {
        hard_min: 0,
        hard_max: 1440,
        clamp_mode: 'strict',
        min_span: 480,
        soft_min: null,
        soft_max: null,
        start_at_zero: true,
        integer_ticks: false,
        nice_steps: [60, 120, 180, 240],
        outlier_policy: 'clip_and_badge',
      }
      const sleepTotals = series
        .map((d) => Math.max(Number(d.value ?? 0), Number(d.deep ?? 0) + Number(d.core ?? 0) + Number(d.rem ?? 0) + Number(d.awake ?? 0)))
        .filter((v) => Number.isFinite(v))
      const sleepBounds = computeYAxisBounds(
        0,
        sleepTotals.length > 0 ? Math.max(...sleepTotals) : goalMin,
        sleepScale,
        [goalMin],
      )
      const sleepInterval = sleepBounds.interval || 120
      const option: echarts.EChartsCoreOption = {
        tooltip: {
          trigger: 'axis',
          ...tooltipBase,
          formatter: (params: any) => {
            const arr = Array.isArray(params) ? params : [params]
            const idx = arr[0]?.dataIndex ?? 0
            const row = series[idx]
            if (!row) return ''
            const lines = [
              `<b>${formatDate(row.t, lang)}</b>`,
              `${t('chartAsleep')}: <b>${formatDurationHM(row.value, lang)}</b>${row.sleep_score != null ? ` (${t('scoreLabel')} ${Math.round(row.sleep_score)}%)` : ''}`,
            ]
            for (const item of arr) {
              if (item.seriesName === '_sleep_shadow') continue
              lines.push(`${item.marker}${item.seriesName}: ${formatDurationHM(item.value, lang)}`)
            }
            return lines.join('<br/>')
          },
        },
        legend: {
          top: 0,
          data: [t('stageDeep'), t('stageCore'), t('stageRem'), t('stageAwake')],
          textStyle: { color: pal.axisLabel, fontSize: 11 },
        },
        grid: { ...baseGrid, top: 42, bottom: hasZoom ? 68 : 8 },
        dataZoom,
        xAxis: { type: 'category', data: labels, axisLabel: { color: pal.axisLabel, fontSize: 11 } },
        yAxis: {
          type: 'value',
          min: 0,
          max: (value: { min: number; max: number }) => {
            const b = computeYAxisBounds(0, value.max, sleepScale, [goalMin])
            return Math.min(1440, Math.max(sleepInterval * 4, Math.ceil(b.max / sleepInterval) * sleepInterval))
          },
          interval: sleepInterval,
          axisLabel: {
            color: pal.axisLabel,
            fontSize: 11,
            formatter: (v: number) => `${Math.round(v / 60)}${hrUnit}`,
          },
          splitLine: { lineStyle: { color: pal.splitLine } },
        },
        series: [
          ...(hasZoom
            ? [
                {
                  name: '_sleep_shadow',
                  type: 'line',
                  silent: true,
                  showSymbol: false,
                  lineStyle: { width: 0, opacity: 0 },
                  itemStyle: { opacity: 0 },
                  tooltip: { show: false },
                  data: series.map((d) => d.value),
                },
              ]
            : []),
          { name: t('stageDeep'), type: 'bar', stack: 'sleep', itemStyle: { color: '#6366f1' }, data: series.map((d) => d.deep) },
          { name: t('stageCore'), type: 'bar', stack: 'sleep', itemStyle: { color: '#3b82f6' }, data: series.map((d) => d.core) },
          { name: t('stageRem'), type: 'bar', stack: 'sleep', itemStyle: { color: '#38bdf8' }, data: series.map((d) => d.rem) },
          {
            name: t('stageAwake'),
            type: 'bar',
            stack: 'sleep',
            itemStyle: { color: '#fb7185', borderRadius: [3, 3, 0, 0] },
            data: series.map((d) => d.awake),
            markLine: {
              silent: true,
              symbol: 'none',
              lineStyle: { color: '#10b981', type: 'dashed' },
              label: {
                position: 'insideEndTop',
                distance: 4,
                formatter: `${t('chartGoal')} ${formatDurationHM(goalMin, lang)}`,
                color: pal.goalLabel,
                fontSize: 11,
              },
              data: [{ yAxis: goalMin }],
            },
          },
        ],
      }
      return { option, height: hasZoom ? 415 : 360 }
    }

    // 2.5 Apple Health Unified Blood Pressure Chart (Systolic + Diastolic)
    if (chart_type === 'blood_pressure') {
      const labels = series.map((d) => formatXLabel(d.t, range, lang))
      const unitLabel = formatUnit(metric.unit, lang)
      const sysNormal = Number(thresholds?.sys_normal ?? 120)
      const diaNormal = Number(thresholds?.dia_normal ?? 80)

      const rangeBarsData: [number, number, number, number][] = []
      const sysPoints: [number, number][] = []
      const diaPoints: [number, number][] = []

      series.forEach((d, idx) => {
        if (d.sys_min != null && d.sys_max != null) {
          const mn = Number(d.sys_min)
          const mx = Number(d.sys_max)
          if (mx > mn) {
            rangeBarsData.push([idx, mn, mx, 1]) // 1 = systolic
          }
          sysPoints.push([idx, mx])
          if (mn !== mx) sysPoints.push([idx, mn])
        } else if (d.sys != null) {
          sysPoints.push([idx, Number(d.sys)])
        }

        if (d.dia_min != null && d.dia_max != null) {
          const mn = Number(d.dia_min)
          const mx = Number(d.dia_max)
          if (mx > mn) {
            rangeBarsData.push([idx, mn, mx, 0]) // 0 = diastolic
          }
          diaPoints.push([idx, mx])
          if (mn !== mx) diaPoints.push([idx, mn])
        } else if (d.dia != null) {
          diaPoints.push([idx, Number(d.dia)])
        }
      })

      const option: echarts.EChartsCoreOption = {
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'line', lineStyle: { color: pal.axisPointer } },
          ...tooltipBase,
          formatter: (params: any) => {
            const first = Array.isArray(params) ? params[0] : params
            const idx = Number(first?.dataIndex ?? 0)
            const d = series[idx]
            if (!d) return ''
            const fmtSpan = (avg: unknown, mn: unknown, mx: unknown) => {
              if (avg == null && mn == null) return '-'
              if (mn != null && mx != null && Number(mx) !== Number(mn)) {
                return `${Math.round(Number(mn))}–${Math.round(Number(mx))} ${unitLabel} (${t('chartAverage').toLowerCase()} ${Math.round(Number(avg ?? mx))})`
              }
              return `${Math.round(Number(avg ?? mx))} ${unitLabel}`
            }
            const pp =
              d.sys != null && d.dia != null
                ? `${Math.round(Number(d.sys) - Number(d.dia))} ${unitLabel}`
                : '-'
            const lines = [
              `<b>${escapeHtml(labels[idx])}</b>`,
              `<span style="color:${pal.bpSysTooltip}">● ${escapeHtml(t('bpSystolic'))}:</span> ${escapeHtml(fmtSpan(d.sys, d.sys_min, d.sys_max))}`,
              `<span style="color:#fb7185">◆ ${escapeHtml(t('bpDiastolic'))}:</span> ${escapeHtml(fmtSpan(d.dia, d.dia_min, d.dia_max))}`,
              `${escapeHtml(t('bpPulsePressure'))}: ${escapeHtml(pp)}`,
            ]
            if (d.count && Number(d.count) > 1) {
              lines.push(`<span style="color:${pal.axisLabel}">${escapeHtml(t('bpReadings'))}: ${Number(d.count)}</span>`)
            }
            return lines.join('<br/>')
          },
        },
        legend: {
          top: 2,
          itemWidth: 10,
          itemHeight: 10,
          itemGap: 18,
          data: [
            { name: t('bpSystolic'), icon: 'circle', itemStyle: { color: pal.bpSysColor } },
            { name: t('bpDiastolic'), icon: 'diamond', itemStyle: { color: '#fb7185' } },
          ],
          textStyle: { color: pal.axisLabel, fontSize: 11 },
        },
        grid: { ...baseGrid, top: 38, right: 20 },
        dataZoom,
        xAxis: {
          type: 'category',
          data: labels,
          axisLabel: { color: pal.axisLabel, fontSize: 11 },
        },
        yAxis: buildScaledYAxis(yScale, {
          extraValues: [sysNormal, diaNormal],
        }),
        series: [
          {
            type: 'custom',
            silent: true,
            tooltip: { show: false },
            renderItem: (params: any, api: any) => {
              const x = api.coord([api.value(0), 0])[0]
              const yMin = api.coord([0, api.value(1)])[1]
              const yMax = api.coord([0, api.value(2)])[1]
              const isSys = api.value(3) === 1
              const w = Math.min(8, Math.max(4, api.size([1, 0])[0] * 0.22))
              const clipped = echarts.graphic.clipRectByRect(
                { x: x - w / 2, y: yMax, width: w, height: Math.max(yMin - yMax, 4) },
                params.coordSys,
              )
              return {
                type: 'rect',
                shape: clipped ? { ...clipped, r: w / 2 } : undefined,
                style: {
                  fill: isSys ? pal.bpSysBar : 'rgba(251, 113, 133, 0.36)',
                },
              }
            },
            data: rangeBarsData,
            z: 2,
          },
          {
            name: t('bpSystolic'),
            type: 'scatter',
            symbol: 'circle',
            symbolSize: 8,
            itemStyle: {
              color: pal.bpSysColor,
              borderColor: pal.bpSysBorder,
              borderWidth: 1.5,
            },
            data: sysPoints,
            z: 4,
            markLine: {
              silent: true,
              symbol: 'none',
              data: [
                {
                  yAxis: sysNormal,
                  lineStyle: { color: 'rgba(163,163,163,0.45)', type: 'dashed' },
                  label: {
                    position: 'insideEndTop',
                    distance: 4,
                    formatter: `${sysNormal} ${unitLabel}`,
                    color: pal.axisLabel,
                    fontSize: 10,
                  },
                },
                {
                  yAxis: diaNormal,
                  lineStyle: { color: 'rgba(251,113,133,0.45)', type: 'dashed' },
                  label: {
                    position: 'insideEndTop',
                    distance: 4,
                    formatter: `${diaNormal} ${unitLabel}`,
                    color: pal.bpDiaLabel,
                    fontSize: 10,
                  },
                },
              ],
            },
          },
          {
            name: t('bpDiastolic'),
            type: 'scatter',
            symbol: 'diamond',
            symbolSize: 9,
            itemStyle: { color: '#fb7185' },
            data: diaPoints,
            z: 4,
          },
        ],
      }
      return { option, height: hasZoom ? 415 : 360 }
    }

    // 3. Heart Rate Range Bars (Min–Max + Avg)
    if (chart_type === 'range_bar') {
      const labels = series.map((d) => formatXLabel(d.t, range, lang))
      const rangeData = series.map((d, i) => [i, d.min ?? d.value, d.max ?? d.value, d.value])
      const option: echarts.EChartsCoreOption = {
        tooltip: {
          trigger: 'axis',
          ...tooltipBase,
          formatter: (params: any) => {
            const p = Array.isArray(params) ? params[0] : params
            const [, mn, mx, av] = p.value
            const unitLabel = formatUnit(metric.unit, lang)
            return `<b>${escapeHtml(p.axisValue)}</b><br/>${escapeHtml(t('chartRange'))}: ${escapeHtml(mn)} – ${escapeHtml(mx)} ${escapeHtml(unitLabel)}<br/>${escapeHtml(t('chartAverage'))}: ${escapeHtml(av)} ${escapeHtml(unitLabel)}`
          },
        },
        grid: baseGrid,
        dataZoom,
        xAxis: { type: 'category', data: labels, axisLabel: { color: pal.axisLabel, fontSize: 11 } },
        yAxis: buildScaledYAxis(yScale, { fallbackScale: true }),
        series: [
          {
            name: t('chartRange'),
            type: 'custom',
            renderItem: (params: any, api: any) => {
              const x = api.coord([api.value(0), 0])[0]
              const yMin = api.coord([0, api.value(1)])[1]
              const yMax = api.coord([0, api.value(2)])[1]
              const w = Math.min(10, Math.max(3, api.size([1, 0])[0] * 0.45))
              const clipped = echarts.graphic.clipRectByRect(
                { x: x - w / 2, y: yMax, width: w, height: Math.max(yMin - yMax, 3) },
                params.coordSys,
              )
              return {
                type: 'rect',
                shape: clipped ? { ...clipped, r: w / 2 } : undefined,
                style: { fill: 'rgba(244, 63, 94, 0.72)' },
              }
            },
            data: rangeData,
          },
          {
            name: t('chartAverage'),
            type: 'line',
            showSymbol: series.length < 40,
            symbolSize: 5,
            lineStyle: { color: pal.hrAvgLine, width: 1.5 },
            itemStyle: { color: pal.hrAvgLine },
            data: series.map((d) => d.value),
          },
        ],
      }
      return { option, height: hasZoom ? 405 : 350 }
    }

    // 4. Composite Charts (CTL/ATL/TSB, ACWR, Monotony/Strain)
    if (chart_type === 'composite') {
      const labels = series.map((d) => formatXLabel(d.t, range, lang))

      if (shortKey === 'fitness-fatigue') {
        const option: echarts.EChartsCoreOption = {
          tooltip: { trigger: 'axis', ...tooltipBase },
          legend: {
            top: 2,
            itemWidth: 22,
            itemHeight: 3,
            itemGap: 18,
            icon: 'roundRect',
            textStyle: { color: pal.axisLabel, fontSize: 11 },
          },
          grid: { ...baseGrid, top: 38, right: 20 },
          dataZoom,
          xAxis: {
            type: 'category',
            boundaryGap: series.length <= 1,
            data: labels,
            axisLabel: { color: pal.axisLabel, fontSize: 11, alignMinLabel: 'left', alignMaxLabel: 'right' },
          },
          yAxis: buildScaledYAxis(yScale),
          series: [
            { name: t('chartCtl'), type: 'line', smooth: true, showSymbol: false, itemStyle: { color: '#38bdf8' }, lineStyle: { width: 2.5, color: '#38bdf8' }, data: series.map((d) => d.ctl) },
            { name: t('chartAtl'), type: 'line', smooth: true, showSymbol: false, itemStyle: { color: '#f59e0b' }, lineStyle: { width: 2, color: '#f59e0b' }, data: series.map((d) => d.atl) },
            { name: t('chartTsb'), type: 'line', smooth: true, showSymbol: false, itemStyle: { color: '#10b981' }, lineStyle: { width: 2, color: '#10b981' }, areaStyle: { color: 'rgba(16,185,129,0.12)' }, data: series.map((d) => d.tsb) },
          ],
        }
        return { option, height: hasZoom ? 415 : 360 }
      }

      if (shortKey === 'workload-ratio-acwr') {
        const option: echarts.EChartsCoreOption = {
          tooltip: { trigger: 'axis', ...tooltipBase },
          grid: { ...baseGrid, right: 20 },
          dataZoom,
          xAxis: {
            type: 'category',
            boundaryGap: series.length <= 1,
            data: labels,
            axisLabel: { color: pal.axisLabel, fontSize: 11, alignMinLabel: 'left', alignMaxLabel: 'right' },
          },
          yAxis: buildScaledYAxis(yScale, {
            extraValues: [
              thresholds?.sweet_low ?? 0.8,
              thresholds?.sweet_high ?? 1.3,
              thresholds?.danger ?? 1.5,
            ],
          }),
          series: [
            {
              name: 'EWMA ACWR',
              type: 'line',
              smooth: true,
              showSymbol: false,
              lineStyle: { width: 2.5, color: '#a78bfa' },
              data: series.map((d) => d.value),
              markArea: {
                silent: true,
                itemStyle: { color: 'rgba(16, 185, 129, 0.11)' },
                data: [[{ yAxis: thresholds?.sweet_low ?? 0.8 }, { yAxis: thresholds?.sweet_high ?? 1.3 }]],
              },
              markLine: {
                silent: true,
                symbol: 'none',
                data: [
                  {
                    yAxis: thresholds?.danger ?? 1.5,
                    lineStyle: { color: '#ef4444', type: 'dashed' },
                    label: {
                      position: 'insideEndTop',
                      distance: 4,
                      formatter: t('chartDanger'),
                      color: pal.dangerLabel,
                      fontSize: 11,
                    },
                  },
                ],
              },
            },
          ],
        }
        return { option, height: hasZoom ? 415 : 360 }
      }

      if (shortKey === 'monotony-strain') {
        const option: echarts.EChartsCoreOption = {
          tooltip: { trigger: 'axis', ...tooltipBase },
          legend: {
            top: 2,
            itemWidth: 22,
            itemHeight: 3,
            itemGap: 18,
            icon: 'roundRect',
            textStyle: { color: pal.axisLabel, fontSize: 11 },
          },
          grid: { ...baseGrid, right: 10, top: 38 },
          dataZoom,
          xAxis: { type: 'category', data: labels, axisLabel: { color: pal.axisLabel, fontSize: 11 } },
          yAxis: [
            buildScaledYAxis(yScale, { name: t('chartMonotony') }),
            buildScaledYAxis(yScaleSecondary, {
              name: t('chartStrain'),
              splitLine: { show: false },
            }),
          ],
          series: [
            { name: t('chartStrain'), type: 'bar', yAxisIndex: 1, itemStyle: { color: 'rgba(249,115,22,0.45)', borderRadius: [3, 3, 0, 0] }, data: series.map((d) => d.strain) },
            { name: t('chartMonotony'), type: 'line', smooth: true, showSymbol: false, itemStyle: { color: pal.primaryLine }, lineStyle: { width: 2.5, color: pal.primaryLine }, data: series.map((d) => d.monotony) },
          ],
        }
        return { option, height: hasZoom ? 415 : 360 }
      }
    }

    // 5. Bar / Bar with Goal
    if (chart_type === 'bar' || chart_type === 'bar_goal') {
      const labels = series.map((d) => formatXLabel(d.t, range, lang))
      const rawGoal = thresholds?.goal
      const goal = rawGoal != null ? convertValue(Number(rawGoal), unitSpec) : null
      const option: echarts.EChartsCoreOption = {
        tooltip: {
          trigger: 'axis',
          ...tooltipBase,
          valueFormatter: unitSpec && unitSpec.kind !== 'identity' ? fmtTooltipVal : undefined,
        },
        grid: baseGrid,
        dataZoom,
        xAxis: { type: 'category', data: labels, axisLabel: { color: pal.axisLabel, fontSize: 11 } },
        yAxis: buildScaledYAxis(yScale, {
          extraValues: goal != null ? [goal] : [],
          labelFormatter: unitSpec && unitSpec.kind !== 'identity' ? fmtTick : undefined,
        }),
        series: [
          {
            name: metric.display_name,
            type: 'bar',
            barMaxWidth: 26,
            itemStyle: { color: '#f97316', borderRadius: [4, 4, 0, 0] },
            data: series.map((d) => mapVal(d.value)),
            markLine: goal != null
              ? {
                  silent: true,
                  symbol: 'none',
                  lineStyle: { color: '#10b981', type: 'dashed' },
                  label: {
                    position: 'insideEndTop',
                    distance: 4,
                    formatter: `${t('chartGoal')} ${
                      unitSpec && unitSpec.kind !== 'identity'
                        ? unitSpec.formatConverted(goal, lang)
                        : Number(goal).toLocaleString()
                    }`,
                    color: pal.goalLabel,
                    fontSize: 11,
                  },
                  data: [{ yAxis: goal }],
                }
              : undefined,
          },
        ],
      }
      return { option, height: hasZoom ? 405 : 350 }
    }

    // 6. Standard Line & Line with Baseline
    const labels = series.map((d) => formatXLabel(d.t, range, lang))
    const hasBaseline = series.some((d) => d.baseline !== undefined && d.baseline !== null)
    const hasSecondLine = shortKey === 'marathon-prediction' && series.some((d) => d.vdot_min != null)
    const isVitals = shortKey === 'vitals-overview'
    const isRecovery = shortKey === 'recovery-score'
    const isPercent = metric.unit === '%'
    const isInversePace = Boolean(unitSpec?.inverseAxis)
    const tempUnitLabel = formatUnit(unitSpec?.targetUnit ?? '°C', lang)
    const recoveryGoMin = Number(thresholds?.go_min ?? 45)
    const recoveryCautionMin = Number(thresholds?.caution_min ?? 35)

    const fmtSignedDeg = (v: number): string => {
      const sign = v > 0 ? '+' : ''
      return `${sign}${v.toFixed(2)}${tempUnitLabel}`
    }

    const primaryName = shortKey === 'marathon-prediction' ? t('chartVo2Forecast') : metric.display_name
    const primarySeriesObj: Record<string, any> = {
      name: primaryName,
      type: 'line',
      smooth: 0.25,
      connectNulls: isInversePace ? false : undefined,
      showSymbol: series.length <= 35,
      symbolSize: 5,
      lineStyle: { width: 2.5, color: pal.primaryLine },
      itemStyle: { color: pal.primaryLine },
      areaStyle: isInversePace
        ? undefined
        : {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: pal.primaryAreaTop },
              { offset: 1, color: pal.primaryAreaBottom },
            ]),
          },
      data: series.map((d) => mapVal(d.value)),
    }

    if (isVitals) {
      const normalLow = convertDelta(Number(thresholds?.normal_low ?? -0.3), unitSpec) ?? -0.3
      const normalHigh = convertDelta(Number(thresholds?.normal_high ?? 0.3), unitSpec) ?? 0.3
      const baseZero = convertDelta(Number(thresholds?.baseline ?? 0.0), unitSpec) ?? 0.0
      const cautionLvl = convertDelta(Number(thresholds?.temp_caution ?? 0.35), unitSpec) ?? 0.35
      const spikeLvl = convertDelta(Number(thresholds?.temp_spike ?? 0.5), unitSpec) ?? 0.5

      primarySeriesObj.markArea = {
        silent: true,
        itemStyle: { color: 'rgba(16, 185, 129, 0.09)' },
        data: [[{ yAxis: normalLow }, { yAxis: normalHigh }]],
      }
      primarySeriesObj.markLine = {
        silent: true,
        symbol: 'none',
        data: [
          {
            yAxis: baseZero,
            lineStyle: { color: 'rgba(163, 163, 163, 0.65)', type: 'dashed' },
            label: {
              position: 'insideEndTop',
              distance: 4,
              formatter: `0.0${tempUnitLabel} (${t('vitalsNormalBaseline')})`,
              color: pal.axisLabel,
              fontSize: 10.5,
            },
          },
          {
            yAxis: cautionLvl,
            lineStyle: { color: '#f59e0b', type: 'dashed' },
            label: {
              position: 'insideEndTop',
              distance: 4,
              formatter: `+${cautionLvl.toFixed(2)}${tempUnitLabel} (${t('vitalsCaution')})`,
              color: pal.cautionLabel,
              fontSize: 10.5,
            },
          },
          {
            yAxis: spikeLvl,
            lineStyle: { color: '#ef4444', type: 'dashed' },
            label: {
              position: 'insideEndTop',
              distance: 4,
              formatter: `+${spikeLvl.toFixed(2)}${tempUnitLabel} (${t('vitalsSpike')})`,
              color: pal.dangerLabel,
              fontSize: 10.5,
            },
          },
        ],
      }
    } else if (isRecovery) {
      primarySeriesObj.markArea = {
        silent: true,
        data: [
          [
            { yAxis: recoveryGoMin, itemStyle: { color: 'rgba(16, 185, 129, 0.06)' } },
            { yAxis: 100 },
          ],
          [
            {
              yAxis: recoveryCautionMin,
              itemStyle: { color: 'rgba(245, 158, 11, 0.09)' },
              label: {
                show: true,
                position: 'insideLeft',
                distance: 8,
                formatter: t('readinessCaution'),
                color: pal.cautionBandText,
                fontSize: 10,
              },
            },
            { yAxis: recoveryGoMin },
          ],
          [
            { yAxis: 0, itemStyle: { color: 'rgba(239, 68, 68, 0.08)' } },
            { yAxis: recoveryCautionMin },
          ],
        ],
      }
      primarySeriesObj.markLine = {
        silent: true,
        symbol: 'none',
        data: [
          {
            yAxis: recoveryGoMin,
            lineStyle: { color: '#10b981', type: 'dashed' },
            label: {
              position: 'insideEndTop',
              distance: 4,
              formatter: `≥${recoveryGoMin}% (${t('readinessGo')})`,
              color: pal.goalLabel,
              fontSize: 10.5,
            },
          },
          {
            yAxis: recoveryCautionMin,
            lineStyle: { color: '#ef4444', type: 'dashed' },
            label: {
              position: 'insideEndBottom',
              distance: 4,
              formatter: `<${recoveryCautionMin}% (${t('readinessNoGo')})`,
              color: pal.dangerLabel,
              fontSize: 10.5,
            },
          },
        ],
      }
    }

    const lineSeries: any[] = [primarySeriesObj]

    if (hasBaseline) {
      lineSeries.push({
        name: t('chartPersonalBaseline'),
        type: 'line',
        smooth: true,
        connectNulls: true,
        showSymbol: false,
        itemStyle: { color: pal.baselineLine },
        lineStyle: { width: 1.5, type: 'dashed', color: pal.baselineLine },
        data: series.map((d) => mapVal(d.baseline)),
      })
    }
    if (hasSecondLine) {
      lineSeries.push({
        name: t('chartVdotForecast'),
        type: 'line',
        smooth: 0.25,
        showSymbol: true,
        symbolSize: 7,
        lineStyle: { width: 2.5, color: '#10b981' },
        itemStyle: { color: '#10b981' },
        data: series.map((d) => d.vdot_min ?? null),
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: { color: '#f59e0b', type: 'dashed' },
          data: [
            {
              yAxis: thresholds?.goal_min ?? 180,
              label: {
                position: 'insideEndTop',
                distance: 4,
                formatter: `${t('chartGoal')} ${formatDurationHMS(thresholds?.goal_min ?? 180)}`,
                color: pal.cautionLabel,
                fontSize: 11,
              },
            },
          ],
        },
      })
    }

    const legendItems: { name: string; icon: string; itemStyle: { color: string } }[] = [
      { name: primaryName, icon: 'roundRect', itemStyle: { color: pal.primaryLine } },
    ]
    if (hasBaseline) {
      legendItems.push({
        name: t('chartPersonalBaseline'),
        icon: 'path://M0,0 L5,0 L5,2 L0,2 Z M8.5,0 L13.5,0 L13.5,2 L8.5,2 Z M17,0 L22,0 L22,2 L17,2 Z',
        itemStyle: { color: pal.baselineLine },
      })
    }
    if (hasSecondLine) {
      legendItems.push({ name: t('chartVdotForecast'), icon: 'roundRect', itemStyle: { color: '#10b981' } })
    }

    const isMarathon = shortKey === 'marathon-prediction'
    const option: echarts.EChartsCoreOption = {
      tooltip: {
        trigger: 'axis',
        ...tooltipBase,
        valueFormatter: isMarathon
          ? (v: unknown) => (typeof v === 'number' ? formatDurationHMS(v) : '-')
          : isVitals
            ? (v: unknown) => (typeof v === 'number' ? fmtSignedDeg(v) : '-')
            : isRecovery
              ? (v: unknown) => (typeof v === 'number' ? `${v.toFixed(1)}%` : '-')
              : isPercent
                ? (v: unknown) => (typeof v === 'number' ? `${formatAxisValue(v)}%` : '-')
                : unitSpec && unitSpec.kind !== 'identity'
                  ? fmtTooltipVal
                  : undefined,
      },
      legend:
        hasBaseline || hasSecondLine
          ? {
              top: 2,
              itemWidth: 22,
              itemHeight: 3,
              itemGap: 18,
              data: legendItems,
              textStyle: { color: pal.axisLabel, fontSize: 11 },
            }
          : undefined,
      grid: {
        ...baseGrid,
        right: 20,
        top: hasBaseline || hasSecondLine ? 40 : 24,
      },
      dataZoom,
      xAxis: {
        type: 'category',
        boundaryGap: series.length <= 1,
        data: labels,
        axisLabel: { color: pal.axisLabel, fontSize: 11, alignMinLabel: 'left', alignMaxLabel: 'right' },
      },
      yAxis: buildScaledYAxis(yScale, {
        fallbackScale: true,
        inverse: isInversePace,
        extraValues: isVitals
          ? [
              0,
              convertDelta(thresholds?.temp_caution ?? 0.35, unitSpec),
              convertDelta(thresholds?.temp_spike ?? 0.5, unitSpec),
            ]
          : isRecovery
            ? [recoveryCautionMin - 10, Math.max(recoveryGoMin, 50) + 15]
            : shortKey === 'marathon-prediction'
              ? [thresholds?.goal_min]
              : shortKey === 'walking-asymmetry'
                ? [thresholds?.caution, thresholds?.danger]
                : [],
        labelFormatter: isMarathon
          ? (v: number) => formatDurationHMS(v)
          : isVitals
            ? (v: number) => `${v > 0 ? '+' : ''}${formatAxisValue(v, 0.1)}${tempUnitLabel}`
            : isRecovery
              ? (v: number) => `${Math.round(v)}%`
              : isPercent
                ? (v: number) => `${formatAxisValue(v)}%`
                : unitSpec && unitSpec.kind !== 'identity'
                  ? fmtTick
                  : (v: number) => formatAxisValue(v),
      }),
      series: lineSeries,
    }

    return { option, height: hasZoom ? 405 : 350 }
  }, [data, lang, t, pal, unitSpec, effectiveYScale])

  if (!chartSpec) {
    return (
      <div className="flex h-80 items-center justify-center rounded-xl border border-zinc-800/80 bg-zinc-900/30 text-sm text-zinc-400">
        {t('noDataRange')} ({formatDateRange(data.start_date, data.end_date, lang)}).
      </div>
    )
  }

  const oobCount = data.out_of_bounds_count ?? 0
  const oobRangeLabel =
    effectiveYScale && (effectiveYScale.hard_min !== null || effectiveYScale.hard_max !== null)
      ? `${effectiveYScale.hard_min !== null ? formatAxisValue(effectiveYScale.hard_min) : '−∞'}–${
          effectiveYScale.hard_max !== null ? formatAxisValue(effectiveYScale.hard_max) : '+∞'
        }`
      : ''

  return (
    <div className="space-y-1.5">
      {oobCount > 0 && effectiveYScale && (
        <div className="flex justify-end">
          <span
            title={t('chartOutsideScaleTip').replace('{range}', oobRangeLabel)}
            className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-300"
          >
            <span>{t('chartOutsideScale')}</span>
            <span className="tabular-nums">{oobCount}</span>
          </span>
        </div>
      )}
      <EChartBox option={chartSpec.option} height={chartSpec.height} />
    </div>
  )
})
