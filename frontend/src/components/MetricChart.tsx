import { memo, useEffect, useMemo, useRef } from 'react'
import type {
  CustomSeriesRenderItemAPI,
  CustomSeriesRenderItemParams,
  SeriesOption,
  TooltipComponentFormatterCallbackParams,
} from 'echarts'
import { echarts, escapeHtml, type ECharts, type EChartsCoreOption } from '../utils/echarts'
import { Badge } from './ui'
import type { MetricSeriesResponse, MetricYScale, ThemeMode } from '../api/client'
import { useI18n } from '../i18n/context'
import type { Lang } from '../i18n/translations'
import { useTheme } from '../theme/context'
import { useUnits } from '../units/context'
import { computeYAxisBounds, formatAxisValue, isWithinStrictScale, minMaxFinite } from '../utils/chartScale'
import {
  formatDate,
  formatDateRange,
  formatDurationHM,
  formatDurationHMS,
  formatEventsCount,
  formatMenstrualFlowLevel,
  formatUnit,
  spansMultipleYears,
} from '../utils/format'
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

function formatXLabel(raw: string, range: string, lang: Lang, alwaysShowYear = false): string {
  if (range === '1D' && raw.includes('T')) {
    return raw.slice(11, 16)
  }
  return formatDate(raw, lang, { alwaysShowYear })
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
        dataValues?: Array<number | null | undefined>
        labelFormatter?: (v: number) => string
        name?: string
        splitLine?: Record<string, any>
        fallbackScale?: boolean
        inverse?: boolean
      } = {},
    ): Record<string, any> => {
      let stepForFmt: number | undefined
      const axis: Record<string, any> = {
        type: 'value',
        ...(opts.name ? { name: opts.name } : {}),
        ...(opts.inverse ? { inverse: true } : {}),
        axisLabel: {
          color: pal.axisLabel,
          fontSize: 11,
          formatter: opts.labelFormatter ?? ((v: number) => formatAxisValue(v, stepForFmt)),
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
      const finiteData = (opts.dataValues ?? []).filter(
        (v): v is number => typeof v === 'number' && Number.isFinite(v),
      )
      const dataBounds = minMaxFinite(finiteData)
      if (dataBounds) {
        const bounds = computeYAxisBounds(dataBounds[0], dataBounds[1], scale, extras)
        stepForFmt = bounds.interval
        if (!hasZoom) {
          axis.min = bounds.min
          axis.max = bounds.max
          axis.interval = bounds.interval
        } else {
          axis.min = (v: { min: number; max: number }) => computeYAxisBounds(v.min, v.max, scale, extras).min
          axis.max = (v: { min: number; max: number }) => computeYAxisBounds(v.min, v.max, scale, extras).max
          axis.splitNumber = Math.max(
            2,
            Math.min(8, Math.round((bounds.max - bounds.min) / Math.max(bounds.interval, 1e-9))),
          )
        }
      } else {
        axis.min = (v: { min: number; max: number }) => computeYAxisBounds(v.min, v.max, scale, extras).min
        axis.max = (v: { min: number; max: number }) => computeYAxisBounds(v.min, v.max, scale, extras).max
      }
      if (scale.integer_ticks) {
        axis.minInterval = 1
      }
      return axis
    }

    if (!series || series.length === 0) {
      return null
    }

    const multiYear = spansMultipleYears(series.map((d) => d.t))
    const dateXAxisLabel = {
      color: pal.axisLabel,
      fontSize: 11,
      hideOverlap: true,
      padding: [0, 6] as [number, number],
      margin: 10,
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
          formatter: (p: TooltipComponentFormatterCallbackParams) => {
            const item = Array.isArray(p) ? p[0] : p
            const vals = Array.isArray(item?.value) ? item.value : []
            const st = Number(vals[1])
            const en = Number(vals[2])
            const dur = Number(vals[3])
            const fmt = (ms: number) => new Date(ms).toTimeString().slice(0, 5)
            return `<b>${escapeHtml(item?.name ?? '')}</b><br/>${fmt(st)} – ${fmt(en)} (${formatDurationHM(dur, lang)})`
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
            renderItem: (params: CustomSeriesRenderItemParams, api: CustomSeriesRenderItemAPI) => {
              const catIdx = Number(api.value(0))
              const start = api.coord([api.value(1), catIdx])
              const end = api.coord([api.value(2), catIdx])
              const size = api.size?.([0, 1])
              const h = (Array.isArray(size) ? size[1] : Number(size ?? 0)) * 0.58
              const coordSys = params.coordSys as unknown as { x: number; y: number; width: number; height: number }
              return {
                type: 'rect',
                shape: echarts.graphic.clipRectByRect(
                  { x: start[0], y: start[1] - h / 2, width: Math.max(end[0] - start[0], 2), height: h },
                  coordSys,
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
      const labels = series.map((d) => formatXLabel(d.t, range, lang, multiYear))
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
      const sleepTotalBounds = minMaxFinite(sleepTotals)
      const sleepBounds = computeYAxisBounds(
        0,
        sleepTotalBounds ? sleepTotalBounds[1] : goalMin,
        sleepScale,
        [goalMin],
      )
      const sleepInterval = sleepBounds.interval || 120
      const option: echarts.EChartsCoreOption = {
        tooltip: {
          trigger: 'axis',
          ...tooltipBase,
          formatter: (params: TooltipComponentFormatterCallbackParams) => {
            const arr = Array.isArray(params) ? params : [params]
            const idx = arr[0]?.dataIndex ?? 0
            const row = series[idx]
            if (!row) return ''
            const lines = [
              `<b>${formatDate(row.t, lang, { alwaysShowYear: multiYear })}</b>`,
              `${t('chartAsleep')}: <b>${formatDurationHM(row.value, lang)}</b>${row.sleep_score != null ? ` (${t('scoreLabel')} ${Math.round(row.sleep_score)}%)` : ''}`,
            ]
            for (const item of arr) {
              if (item.seriesName === '_sleep_shadow') continue
              lines.push(`${item.marker}${escapeHtml(item.seriesName ?? '')}: ${formatDurationHM(Number(item.value), lang)}`)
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
        xAxis: { type: 'category', data: labels, axisLabel: dateXAxisLabel },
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
      const labels = series.map((d) => formatXLabel(d.t, range, lang, multiYear))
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
          formatter: (params: TooltipComponentFormatterCallbackParams) => {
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
              `<span style="color:${pal.bpDiaLabel}">◆ ${escapeHtml(t('bpDiastolic'))}:</span> ${escapeHtml(fmtSpan(d.dia, d.dia_min, d.dia_max))}`,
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
          axisLabel: dateXAxisLabel,
        },
        yAxis: buildScaledYAxis(yScale, {
          dataValues: series.flatMap((d) => [d.sys_min ?? d.sys, d.sys_max ?? d.sys, d.dia_min ?? d.dia, d.dia_max ?? d.dia]),
          extraValues: [sysNormal, diaNormal],
        }),
        series: [
          {
            type: 'custom',
            silent: true,
            tooltip: { show: false },
            renderItem: (params: CustomSeriesRenderItemParams, api: CustomSeriesRenderItemAPI) => {
              const x = api.coord([api.value(0), 0])[0]
              const yMin = api.coord([0, api.value(1)])[1]
              const yMax = api.coord([0, api.value(2)])[1]
              const isSys = api.value(3) === 1
              const size = api.size?.([1, 0])
              const bandW = Array.isArray(size) ? size[0] : Number(size ?? 0)
              const w = Math.min(8, Math.max(4, bandW * 0.22))
              const coordSys = params.coordSys as unknown as { x: number; y: number; width: number; height: number }
              const clipped = echarts.graphic.clipRectByRect(
                { x: x - w / 2, y: yMax, width: w, height: Math.max(yMin - yMax, 4) },
                coordSys,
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
      const labels = series.map((d) => formatXLabel(d.t, range, lang, multiYear))
      const rangeData = series.map((d, i) => [i, d.min ?? d.value, d.max ?? d.value, d.value])
      const option: echarts.EChartsCoreOption = {
        tooltip: {
          trigger: 'axis',
          ...tooltipBase,
          formatter: (params: TooltipComponentFormatterCallbackParams) => {
            const p = Array.isArray(params) ? params[0] : params
            const vals = Array.isArray(p?.value) ? p.value : []
            const mn = vals[1]
            const mx = vals[2]
            const av = vals[3]
            const axisValue = (p as { axisValue?: string } | undefined)?.axisValue ?? p?.name ?? ''
            const unitLabel = formatUnit(metric.unit, lang)
            return `<b>${escapeHtml(axisValue)}</b><br/>${escapeHtml(t('chartRange'))}: ${escapeHtml(mn)} – ${escapeHtml(mx)} ${escapeHtml(unitLabel)}<br/>${escapeHtml(t('chartAverage'))}: ${escapeHtml(av)} ${escapeHtml(unitLabel)}`
          },
        },
        grid: baseGrid,
        dataZoom,
        xAxis: { type: 'category', data: labels, axisLabel: dateXAxisLabel },
        yAxis: buildScaledYAxis(yScale, {
          fallbackScale: true,
          dataValues: series.flatMap((d) => [d.min ?? d.value, d.max ?? d.value]),
        }),
        series: [
          {
            name: t('chartRange'),
            type: 'custom',
            renderItem: (params: CustomSeriesRenderItemParams, api: CustomSeriesRenderItemAPI) => {
              const x = api.coord([api.value(0), 0])[0]
              const yMin = api.coord([0, api.value(1)])[1]
              const yMax = api.coord([0, api.value(2)])[1]
              const size = api.size?.([1, 0])
              const bandW = Array.isArray(size) ? size[0] : Number(size ?? 0)
              const w = Math.min(10, Math.max(3, bandW * 0.45))
              const coordSys = params.coordSys as unknown as { x: number; y: number; width: number; height: number }
              const clipped = echarts.graphic.clipRectByRect(
                { x: x - w / 2, y: yMax, width: w, height: Math.max(yMin - yMax, 3) },
                coordSys,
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
      const labels = series.map((d) => formatXLabel(d.t, range, lang, multiYear))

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
            axisLabel: dateXAxisLabel,
          },
          yAxis: buildScaledYAxis(yScale, {
            dataValues: series.flatMap((d) => [d.ctl, d.atl, d.tsb]),
          }),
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
            axisLabel: dateXAxisLabel,
          },
          yAxis: buildScaledYAxis(yScale, {
            dataValues: series.map((d) => d.value),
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
          xAxis: { type: 'category', data: labels, axisLabel: dateXAxisLabel },
          yAxis: [
            buildScaledYAxis(yScale, {
              name: t('chartMonotony'),
              dataValues: series.map((d) => d.monotony),
            }),
            buildScaledYAxis(yScaleSecondary, {
              name: t('chartStrain'),
              dataValues: series.map((d) => d.strain),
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
      const labels = series.map((d) => formatXLabel(d.t, range, lang, multiYear))
      const rawGoal = thresholds?.goal
      const goal = rawGoal != null ? convertValue(Number(rawGoal), unitSpec) : null
      const isMenstrualFlow = shortKey === 'menstrual-flow'
      const isEventCount = metric.unit === 'events' || metric.unit === 'event'
      const option: echarts.EChartsCoreOption = {
        tooltip: {
          trigger: 'axis',
          ...tooltipBase,
          valueFormatter: isMenstrualFlow
            ? (v: unknown) => {
                const n = Number(v)
                return Number.isFinite(n) && n > 0 ? formatMenstrualFlowLevel(n, lang) : '-'
              }
            : isEventCount
              ? (v: unknown) => {
                  const n = Number(v)
                  return Number.isFinite(n) ? formatEventsCount(n, lang) : '-'
                }
              : unitSpec && unitSpec.kind !== 'identity'
                ? fmtTooltipVal
                : undefined,
        },
        grid: baseGrid,
        dataZoom,
        xAxis: { type: 'category', data: labels, axisLabel: dateXAxisLabel },
        yAxis: buildScaledYAxis(yScale, {
          dataValues: series.map((d) => mapVal(d.value)),
          extraValues: goal != null ? [goal] : [],
          labelFormatter: isMenstrualFlow
            ? (v: number) => (v > 0 ? formatMenstrualFlowLevel(v, lang) : '')
            : unitSpec && unitSpec.kind !== 'identity'
              ? fmtTick
              : undefined,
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
    const labels = series.map((d) => formatXLabel(d.t, range, lang, multiYear))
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

    const isMarathon = shortKey === 'marathon-prediction'
    const marathonGoalMin =
      isMarathon && thresholds?.goal_min != null && Number.isFinite(Number(thresholds.goal_min))
        ? Number(thresholds.goal_min)
        : null
    const marathonGoalMarkLine =
      marathonGoalMin !== null
        ? {
            silent: true,
            symbol: 'none',
            lineStyle: { color: '#f59e0b', type: 'dashed' as const },
            data: [
              {
                yAxis: marathonGoalMin,
                label: {
                  position: 'insideEndTop' as const,
                  distance: 4,
                  formatter: `${t('chartGoal')} ${formatDurationHMS(marathonGoalMin)}`,
                  color: pal.cautionLabel,
                  fontSize: 11,
                },
              },
            ],
          }
        : undefined

    if (!hasSecondLine && marathonGoalMarkLine) {
      primarySeriesObj.markLine = marathonGoalMarkLine
    }

    const lineSeries: SeriesOption[] = [primarySeriesObj as SeriesOption]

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
        ...(marathonGoalMarkLine ? { markLine: marathonGoalMarkLine } : {}),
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
        axisLabel: dateXAxisLabel,
      },
      yAxis: buildScaledYAxis(yScale, {
        fallbackScale: true,
        inverse: isInversePace,
        dataValues: [
          ...series.map((d) => mapVal(d.value)),
          ...(hasBaseline ? series.map((d) => mapVal(d.baseline)) : []),
          ...(hasSecondLine ? series.map((d) => mapVal(d.vdot_min)) : []),
        ],
        extraValues: isVitals
          ? [
              0,
              convertDelta(thresholds?.temp_caution ?? 0.35, unitSpec),
              convertDelta(thresholds?.temp_spike ?? 0.5, unitSpec),
            ]
          : isRecovery
            ? [recoveryCautionMin - 10, Math.max(recoveryGoMin, 50) + 15]
            : isMarathon
              ? marathonGoalMin !== null
                ? [marathonGoalMin]
                : []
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
      <div className="flex h-80 items-center justify-center rounded-panel border border-subtle/80 bg-surface-canvas/50 text-sm text-secondary">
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
          <Badge tone="caution" title={t('chartOutsideScaleTip').replace('{range}', oobRangeLabel)}>
            <span>{t('chartOutsideScale')}</span>
            <span>{oobCount}</span>
          </Badge>
        </div>
      )}
      <EChartBox option={chartSpec.option} height={chartSpec.height} />
    </div>
  )
})
