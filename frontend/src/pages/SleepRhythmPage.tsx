import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type {
  CustomSeriesRenderItemAPI,
  CustomSeriesRenderItemParams,
  TooltipComponentFormatterCallbackParams,
} from 'echarts'
import { echarts, escapeHtml, type EChartsCoreOption } from '../utils/echarts'
import {
  Check,
  Clock,
  Moon,
  RotateCcw,
  Save,
  Sun,
} from 'lucide-react'
import { api, type SleepRhythmNight, type SleepRhythmResponse } from '../api/client'
import { EChartBox } from '../components/MetricChart'
import { Alert, Badge, Button, DateRangeStepper, FOCUS_RING_CLS, SegmentedControl, SleepGoalSlider, type BadgeTone } from '../components/ui'
import { useI18n } from '../i18n/context'
import { useTheme } from '../theme/context'
import { SLEEP_DEBT_Y_SCALE, computeYAxisBounds, formatAxisValue, minMaxFinite } from '../utils/chartScale'
import { formatDate, formatDateRange, formatUnit, spansMultipleYears } from '../utils/format'
import {
  computeAlignedMarkerPositions,
  computeGanttAxisBounds,
  computeSleepRhythmStats,
  formatClockH,
  formatDaysCount,
  formatDeltaMinShort,
  formatNightsCount,
  formatShiftDurationMin,
  formatSignedDurationMin,
  getFullWeekdayLabel,
  getNightDeltaLevel,
  getWeekdayLabel,
  shiftIsoDate,
} from '../utils/sleepRhythm'

interface SleepRhythmPageProps {
  onConfigSaved?: () => void
  configVersion?: number
  focusDay?: string | null
  onClearFocusDay?: () => void
}

type TimelineMode = 'stages' | 'window'
type WindowDays = 14 | 30

const EMPTY_NIGHTS: SleepRhythmNight[] = []

const STAGE_COLORS: Record<string, string> = {
  Deep: '#6366f1',
  Core: '#3b82f6',
  REM: '#38bdf8',
  Awake: '#fb7185',
  Sleep: '#818cf8',
}

const DELTA_TEXT_CLASS: Record<'met' | 'mild' | 'severe', string> = {
  met: 'text-emerald-400',
  mild: 'text-amber-300',
  severe: 'text-rose-400',
}

export function SleepRhythmPage({
  onConfigSaved,
  configVersion = 0,
  focusDay,
  onClearFocusDay,
}: SleepRhythmPageProps) {
  const { lang, t } = useI18n()
  const { theme } = useTheme()
  const isLight = theme === 'light'
  const [days, setDays] = useState<WindowDays>(14)
  const [endDate, setEndDate] = useState<string | undefined>(() =>
    focusDay ? shiftIsoDate(focusDay, 6) : undefined,
  )
  const [mode, setMode] = useState<TimelineMode>('stages')
  const [data, setData] = useState<SleepRhythmResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [goalMin, setGoalMin] = useState<number>(480)
  const deferredGoalMin = useDeferredValue(goalMin)
  const [configGoalMin, setConfigGoalMin] = useState<number>(480)
  const [selectedDay, setSelectedDay] = useState<string | null>(focusDay ?? null)
  const pendingFocusDayRef = useRef<string | null>(focusDay ?? null)
  const [savingGoal, setSavingGoal] = useState(false)
  const [goalSaved, setGoalSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const initializedGoalRef = useRef(false)
  const isGoalModifiedRef = useRef(false)

  useEffect(() => {
    if (!focusDay) return
    pendingFocusDayRef.current = focusDay
    setEndDate(shiftIsoDate(focusDay, 6))
    setSelectedDay(focusDay)
  }, [focusDay])

  const fetchRhythm = useCallback(
    async (wDays: WindowDays, end?: string) => {
      setLoading(true)
      setError(null)
      try {
        const res = await api.getSleepRhythm(wDays, end)
        setData(res)
        setConfigGoalMin(res.config_goal_min)
        setGoalMin(res.config_goal_min)
        initializedGoalRef.current = true
      } catch (err) {
        setError(err instanceof Error ? err.message : t('sleepRhythmError'))
      } finally {
        setLoading(false)
      }
    },
    [t],
  )

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    api
      .getSleepRhythm(days, endDate, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return
        setData(res)
        setConfigGoalMin(res.config_goal_min)
        if (!initializedGoalRef.current || !isGoalModifiedRef.current) {
          setGoalMin(res.config_goal_min)
          initializedGoalRef.current = true
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setError(err instanceof Error ? err.message : t('sleepRhythmError'))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => {
      controller.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days, endDate, configVersion])

  const nights = data?.nights ?? EMPTY_NIGHTS
  const nightsMultiYear = useMemo(() => spansMultipleYears(nights.map((n) => n.day)), [nights])
  const ganttLeftColCls = nightsMultiYear ? 'w-[112px]' : 'w-[82px]'
  const ganttLeftOverlayCls = nightsMultiYear ? 'left-[112px]' : 'left-[82px]'
  const hasAnyNaps = useMemo(() => nights.some((x) => (x.nap_min ?? 0) > 0), [nights])
  const rightColCls = hasAnyNaps ? 'w-[184px]' : 'w-[132px]'
  const rightOverlayCls = hasAnyNaps ? 'right-[184px]' : 'right-[132px]'
  const goalSavedTimerRef = useRef<number | null>(null)
  useEffect(() => {
    return () => {
      if (goalSavedTimerRef.current !== null) {
        window.clearTimeout(goalSavedTimerRef.current)
      }
    }
  }, [])

  // Keep selectedDay pinned to a valid selectable night/nap-day in the current window
  // and honor any deep-linked focusDay once its target window has loaded.
  useEffect(() => {
    const selectable = nights.filter((n) => n.has_data || n.has_nap)
    if (selectable.length === 0) {
      if (!pendingFocusDayRef.current) {
        setSelectedDay(null)
      }
      return
    }
    const target = pendingFocusDayRef.current
    if (target) {
      const winStart = data?.start_date
      const winEnd = data?.end_date
      const inLoadedWindow =
        Boolean(winStart && winEnd && target >= winStart && target <= winEnd) ||
        nights.some((n) => n.day === target)
      if (!inLoadedWindow && loading) {
        return
      }
      const exact = selectable.find((n) => n.day === target)
      if (exact) {
        setSelectedDay(exact.day)
      } else {
        const targetMs = new Date(`${target}T12:00:00Z`).getTime()
        let nearest = selectable[0]
        let bestDiff = Math.abs(new Date(`${nearest.day}T12:00:00Z`).getTime() - targetMs)
        for (let i = 1; i < selectable.length; i += 1) {
          const diff = Math.abs(new Date(`${selectable[i].day}T12:00:00Z`).getTime() - targetMs)
          if (diff < bestDiff) {
            bestDiff = diff
            nearest = selectable[i]
          }
        }
        setSelectedDay(nearest.day)
      }
      pendingFocusDayRef.current = null
      onClearFocusDay?.()
      return
    }
    if (!selectedDay || !selectable.some((n) => n.day === selectedDay)) {
      setSelectedDay(selectable[0].day)
    }
  }, [nights, selectedDay, data?.start_date, data?.end_date, loading, onClearFocusDay])

  const stats = useMemo(
    () => computeSleepRhythmStats(nights, deferredGoalMin),
    [nights, deferredGoalMin],
  )
  const axisBounds = useMemo(() => computeGanttAxisBounds(nights), [nights])

  const selectedNight: SleepRhythmNight | null = useMemo(() => {
    const isSelectable = (n: SleepRhythmNight) => Boolean(n.has_data || n.has_nap)
    if (!selectedDay) return nights.find(isSelectable) ?? null
    return (
      nights.find((n) => n.day === selectedDay && isSelectable(n)) ??
      nights.find(isSelectable) ??
      null
    )
  }, [nights, selectedDay])

  const sliderMin = Math.min(300, configGoalMin)
  const sliderMax = Math.max(660, configGoalMin)
  const isGoalModified = goalMin !== configGoalMin
  isGoalModifiedRef.current = isGoalModified

  const handleSaveGoal = async () => {
    if (savingGoal || !isGoalModified) return
    setSavingGoal(true)
    setSaveError(null)
    setGoalSaved(false)
    try {
      const cfgRes = await api.getAthleteConfig()
      const nextCfg = {
        ...cfgRes.config,
        personal: {
          ...cfgRes.config.personal,
          total_sleep_goal_min: goalMin,
        },
      }
      await api.updateAthleteConfig(nextCfg, true)
      setConfigGoalMin(goalMin)
      setGoalSaved(true)
      onConfigSaved?.()
      if (goalSavedTimerRef.current !== null) {
        window.clearTimeout(goalSavedTimerRef.current)
      }
      goalSavedTimerRef.current = window.setTimeout(() => {
        goalSavedTimerRef.current = null
        setGoalSaved(false)
      }, 2400)
      await fetchRhythm(days, endDate)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : t('sleepGoalSaveError'))
    } finally {
      setSavingGoal(false)
    }
  }

  // Embedded ECharts Hypnogram for the selected night
  const hypnogramOption = useMemo<EChartsCoreOption | null>(() => {
    if (!selectedNight || selectedNight.segments.length === 0) return null
    const segs = selectedNight.segments
    const hasUnspecified = segs.some((s) => s.stage === 'Sleep')
    const stageOrder = hasUnspecified
      ? ['Awake', 'REM', 'Core', 'Deep', 'Sleep']
      : ['Awake', 'REM', 'Core', 'Deep']
    const stageLabelMap: Record<string, string> = {
      Awake: t('stageAwake'),
      REM: t('stageRem'),
      Core: t('stageCore'),
      Deep: t('stageDeep'),
      Sleep: t('stageSleep'),
    }

    const filtered = segs.filter((s) => stageOrder.includes(s.stage))
    if (filtered.length === 0) return null

    let minH = Infinity
    let maxH = -Infinity
    for (let i = 0; i < filtered.length; i += 1) {
      const s = filtered[i]
      if (Number.isFinite(s.start_h) && s.start_h < minH) minH = s.start_h
      if (Number.isFinite(s.end_h) && s.end_h > maxH) maxH = s.end_h
    }
    if (minH === Infinity || maxH === -Infinity) return null
    const padSpan = Math.max(0.1, (maxH - minH) * 0.02)

    const items = filtered.map((s) => ({
      name: stageLabelMap[s.stage] ?? s.stage,
      value: [stageOrder.indexOf(s.stage), s.start_h, s.end_h, s.duration_min],
      itemStyle: { color: STAGE_COLORS[s.stage] || '#818cf8' },
    }))

    return {
      animationDuration: 220,
      tooltip: {
        backgroundColor: isLight ? '#ffffff' : '#0e0e13',
        borderColor: isLight ? '#c5cddb' : '#2a2a32',
        textStyle: { color: isLight ? '#10141c' : '#f5f5f5', fontSize: 12 },
        formatter: (p: TooltipComponentFormatterCallbackParams) => {
          const item = Array.isArray(p) ? p[0] : p
          const vals = Array.isArray(item?.value) ? item.value : []
          const st = Number(vals[1])
          const en = Number(vals[2])
          const dur = Number(vals[3])
          return `<b>${escapeHtml(item?.name ?? '')}</b><br/>${formatClockH(st)} – ${formatClockH(en)} (${formatSignedDurationMin(dur, lang)})`
        },
      },
      grid: { top: 10, right: 12, bottom: 22, left: 6, containLabel: true },
      xAxis: {
        type: 'value',
        min: minH - padSpan,
        max: maxH + padSpan,
        splitNumber: 5,
        axisLabel: {
          color: isLight ? '#495264' : '#a4a4b0',
          fontSize: 10,
          formatter: (v: number) => formatClockH(v),
        },
        axisLine: { lineStyle: { color: isLight ? '#c5cddb' : '#2a2a32' } },
        splitLine: { lineStyle: { color: isLight ? 'rgba(15,23,42,0.08)' : 'rgba(163,163,163,0.08)' } },
      },
      yAxis: {
        type: 'category',
        data: stageOrder.map((s) => stageLabelMap[s] ?? s),
        inverse: true,
        axisLabel: { color: isLight ? '#313847' : '#d6d6de', fontSize: 11 },
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
      },
      series: [
        {
          type: 'custom',
          renderItem: (params: CustomSeriesRenderItemParams, apiObj: CustomSeriesRenderItemAPI) => {
            const catIdx = Number(apiObj.value(0))
            const start = apiObj.coord([apiObj.value(1), catIdx])
            const end = apiObj.coord([apiObj.value(2), catIdx])
            const size = apiObj.size?.([0, 1])
            const h = (Array.isArray(size) ? size[1] : Number(size ?? 0)) * 0.62
            const coordSys = params.coordSys as unknown as { x: number; y: number; width: number; height: number }
            return {
              type: 'rect',
              shape: echarts.graphic.clipRectByRect(
                {
                  x: start[0],
                  y: start[1] - h / 2,
                  width: Math.max(end[0] - start[0], 2),
                  height: h,
                },
                coordSys,
              ),
              style: apiObj.style(),
            }
          },
          encode: { x: [1, 2], y: 0 },
          data: items,
        },
      ],
    }
  }, [selectedNight, lang, t, isLight])

  const debtChartOption = useMemo<EChartsCoreOption | null>(() => {
    if (stats.debtSeries.length === 0) return null
    const finalBal = stats.cumulativeDebtMin
    const lineColor = finalBal >= 0 ? '#10b981' : '#f43f5e'
    const fillTop = finalBal >= 0 ? 'rgba(16, 185, 129, 0.24)' : 'rgba(244, 63, 94, 0.22)'
    const fillBot = finalBal >= 0 ? 'rgba(16, 185, 129, 0.0)' : 'rgba(244, 63, 94, 0.0)'
    const multiYear = spansMultipleYears(stats.debtSeries.map((pt) => pt.day))
    const labels = stats.debtSeries.map((pt) =>
      formatDate(pt.day, lang, { alwaysShowYear: multiYear }),
    )
    const hrSuffix = lang === 'ru' ? 'ч' : 'h'
    const debtVals = stats.debtSeries.map((pt) => pt.cumulative_min)
    const debtRange = minMaxFinite(debtVals) ?? [0, 0]
    const debtBounds = computeYAxisBounds(
      debtRange[0],
      debtRange[1],
      SLEEP_DEBT_Y_SCALE,
      [0],
    )

    return {
      tooltip: {
        trigger: 'axis',
        backgroundColor: isLight ? '#ffffff' : '#0e0e13',
        borderColor: isLight ? '#c5cddb' : '#2a2a32',
        textStyle: { color: isLight ? '#10141c' : '#f5f5f5', fontSize: 12 },
        formatter: (params: TooltipComponentFormatterCallbackParams) => {
          const p = Array.isArray(params) ? params[0] : params
          const idx = Number(p?.dataIndex ?? 0)
          const pt = stats.debtSeries[idx]
          if (!pt) return ''
          const deltaStr = formatDeltaMinShort(pt.delta_min, lang)
          const balStr = formatSignedDurationMin(pt.cumulative_min, lang, { signed: true })
          const napMin = pt.nap_min ?? 0
          if (napMin > 0) {
            const totalMin = pt.total_asleep_min ?? pt.asleep_min + napMin
            return [
              `<b>${formatDate(pt.day, lang, { alwaysShowYear: multiYear })}</b>`,
              `${t('chartNightSleep')}: ${formatSignedDurationMin(pt.asleep_min, lang, { alwaysShowHours: true })}`,
              `${t('sleepNapLabel')}: +${formatSignedDurationMin(napMin, lang)}`,
              `${t('chartTotalVsGoal')}: ${formatSignedDurationMin(totalMin, lang, { alwaysShowHours: true })} (${deltaStr})`,
              `${t('kpiSleepDebt')}: <b>${balStr}</b>`,
            ].join('<br/>')
          }
          return [
            `<b>${formatDate(pt.day, lang, { alwaysShowYear: multiYear })}</b>`,
            `${t('chartAsleep')}: ${formatSignedDurationMin(pt.asleep_min, lang, { alwaysShowHours: true })} (${deltaStr})`,
            `${t('kpiSleepDebt')}: <b>${balStr}</b>`,
          ].join('<br/>')
        },
      },
      grid: { top: 18, right: 16, bottom: 8, left: 10, containLabel: true },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: labels,
        axisLabel: {
          color: isLight ? '#495264' : '#a4a4b0',
          fontSize: 11,
          hideOverlap: true,
          padding: [0, 6],
          margin: 10,
        },
        axisLine: { lineStyle: { color: isLight ? '#c5cddb' : '#2a2a32' } },
      },
      yAxis: {
        type: 'value',
        min: debtBounds.min,
        max: debtBounds.max,
        interval: debtBounds.interval,
        axisLabel: {
          color: isLight ? '#495264' : '#a4a4b0',
          fontSize: 11,
          formatter: (v: number) => {
            const hrs = v / 60
            const rounded = Math.abs(hrs) < 0.05 ? 0 : hrs
            const sign = rounded > 0 ? '+' : ''
            return `${sign}${formatAxisValue(rounded, 0.5)}${hrSuffix}`
          },
        },
        splitLine: { lineStyle: { color: isLight ? 'rgba(15,23,42,0.08)' : 'rgba(163,163,163,0.1)' } },
      },
      series: [
        {
          type: 'line',
          smooth: 0.25,
          showSymbol: stats.debtSeries.length <= 20,
          symbolSize: 5,
          itemStyle: { color: lineColor },
          lineStyle: { width: 2.5, color: lineColor },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: fillTop },
              { offset: 1, color: fillBot },
            ]),
          },
          data: stats.debtSeries.map((pt) => pt.cumulative_min),
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { color: '#787886', type: 'dashed', width: 1 },
            label: { show: false },
            data: [{ yAxis: 0 }],
          },
        },
      ],
    }
  }, [stats.debtSeries, stats.cumulativeDebtMin, lang, t, isLight])

  const renderHeader = (right?: ReactNode) => (
    <header className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-subtle/90 bg-surface-card p-4">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-panel bg-indigo-500/15 text-indigo-400">
          <Moon className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <h1 className="text-xs font-semibold uppercase tracking-wider text-body-muted">
            {t('sleepRhythm')}
          </h1>
          <p className="mt-0.5 text-xs text-secondary">{t('sleepRhythmSubtitle')}</p>
        </div>
      </div>
      {right}
    </header>
  )

  if (loading && !data) {
    return (
      <div className="@container/page flex h-full flex-col gap-5 p-6">
        {renderHeader()}
        <div className="flex flex-1 items-center justify-center text-sm text-secondary">
          {t('sleepRhythmLoading')}
        </div>
      </div>
    )
  }

  if (error && !data) {
    return (
      <div className="@container/page flex h-full flex-col gap-5 p-6">
        {renderHeader()}
        <Alert tone="danger">
          {t('sleepRhythmError')}: {error}
        </Alert>
      </div>
    )
  }

  if (!data || !data.has_data || stats.recordedNights === 0) {
    return (
      <div className="@container/page flex h-full flex-col gap-5 p-6">
        {renderHeader()}
        <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-card border border-subtle/90 bg-surface-card p-8 text-center">
          <Moon className="h-10 w-10 text-indigo-400" />
          <h2 className="text-base font-semibold text-primary">{t('sleepRhythmEmptyTitle')}</h2>
          <p className="max-w-md text-xs text-secondary">{t('sleepRhythmEmptyDesc')}</p>
        </div>
      </div>
    )
  }

  const startStr = data.start_date ?? ''
  const endStr = data.end_date ?? ''
  const maxEndStr = data.max_end_date ?? endStr
  const canGoNext = Boolean(endStr && maxEndStr && endStr < maxEndStr)

  const debtColorClass =
    stats.debtLevel === 'balanced'
      ? 'text-emerald-400'
      : stats.debtLevel === 'moderate'
        ? 'text-amber-300'
        : 'text-rose-400'
  const debtBadgeTone: BadgeTone =
    stats.debtLevel === 'balanced'
      ? 'positive'
      : stats.debtLevel === 'moderate'
        ? 'caution'
        : 'danger'
  const debtBadgeLabel =
    stats.debtLevel === 'balanced'
      ? t('debtBalanced')
      : stats.debtLevel === 'moderate'
        ? t('debtModerate')
        : t('debtHigh')

  const consBadgeTone: BadgeTone =
    stats.consistencyLevel === 'consistent'
      ? 'positive'
      : stats.consistencyLevel === 'variable'
        ? 'caution'
        : stats.consistencyLevel === 'irregular'
          ? 'danger'
          : 'neutral'
  const consBadgeLabel =
    stats.consistencyLevel === 'consistent'
      ? t('consConsistent')
      : stats.consistencyLevel === 'variable'
        ? t('consVariable')
        : stats.consistencyLevel === 'irregular'
          ? t('consIrregular')
          : '-'

  const jetlagBadgeTone: BadgeTone =
    stats.jetlagLevel === null
      ? 'neutral'
      : stats.jetlagLevel === 'aligned'
        ? 'positive'
        : 'caution'
  const jetlagBadgeLabel =
    stats.jetlagLevel === null
      ? t('jetlagInsufficient')
      : stats.jetlagLevel === 'aligned'
        ? t('jetlagAligned')
        : t('jetlagShifted')

  const barPct = (h: number) =>
    Math.max(0, Math.min(100, ((h - axisBounds.minH) / (axisBounds.maxH - axisBounds.minH)) * 100))

  // Night Breakdown stage rows
  const selAsleep = selectedNight?.asleep_min ?? 0
  const selSessionDenom = Math.max(1, selAsleep + (selectedNight?.awake_min ?? 0))
  const selAsleepDenom = Math.max(1, selAsleep)
  const stageBreakdownRows = selectedNight
    ? [
        {
          key: 'Deep',
          label: t('stageDeep'),
          color: '#6366f1',
          minutes: selectedNight.deep_min,
          pct:
            selectedNight.deep_min !== null && selAsleep > 0
              ? Math.round((selectedNight.deep_min / selAsleepDenom) * 100)
              : null,
        },
        {
          key: 'Core',
          label: t('stageCore'),
          color: '#3b82f6',
          minutes: selectedNight.core_min,
          pct:
            selectedNight.core_min !== null && selAsleep > 0
              ? Math.round((selectedNight.core_min / selAsleepDenom) * 100)
              : null,
        },
        {
          key: 'REM',
          label: t('stageRem'),
          color: '#38bdf8',
          minutes: selectedNight.rem_min,
          pct:
            selectedNight.rem_min !== null && selAsleep > 0
              ? Math.round((selectedNight.rem_min / selAsleepDenom) * 100)
              : null,
        },
        {
          key: 'Awake',
          label: t('stageAwake'),
          color: '#fb7185',
          minutes: selectedNight.awake_min,
          pct:
            selectedNight.awake_min !== null && selSessionDenom > 0
              ? Math.round((selectedNight.awake_min / selSessionDenom) * 100)
              : null,
        },
      ]
    : []

  const avgOverlayMarkers = [
    { h: stats.avgBedH, borderClass: 'border-sky-400/75', label: t('ganttAvgBed') },
    { h: stats.avgMidpointH, borderClass: 'border-violet-400/80', label: t('ganttAvgMid') },
    { h: stats.avgWakeH, borderClass: 'border-sky-400/75', label: t('ganttAvgWake') },
  ]
  const alignedMarkers = computeAlignedMarkerPositions(
    stats.avgBedH !== null ? barPct(stats.avgBedH) : null,
    stats.avgMidpointH !== null ? barPct(stats.avgMidpointH) : null,
    stats.avgWakeH !== null ? barPct(stats.avgWakeH) : null,
    22,
  )

  const dateSteppingControls = (
    <DateRangeStepper
      label={formatDateRange(startStr, endStr, lang, {
        alwaysShowBothMonths: true,
        alwaysShowYear: true,
      })}
      onPrev={() => endStr && setEndDate(shiftIsoDate(endStr, -days))}
      onNext={() => {
        if (!canGoNext || !endStr) return
        const nextEnd = shiftIsoDate(endStr, days)
        setEndDate(nextEnd >= maxEndStr ? undefined : nextEnd)
      }}
      canPrev={Boolean(endStr)}
      canNext={canGoNext}
      prevLabel={t('prevPeriod')}
      nextLabel={t('nextPeriod')}
      showLatest={endDate !== undefined && canGoNext}
      latestLabel={t('latestBtn')}
      onLatest={() => setEndDate(undefined)}
      trackClassName="w-[248px] shrink-0"
      latestButtonClassName="w-[94px] px-2"
    />
  )

  return (
    <div className="@container/page space-y-5 p-6">
      {renderHeader(dateSteppingControls)}

      {/* Interactive Controls Bar aligned to the 4-column KPI grid */}
      <div className="grid grid-cols-1 items-center gap-3 rounded-card border border-subtle/90 bg-surface-card px-4 py-3 @[560px]/page:grid-cols-2 @[980px]/page:grid-cols-4">
        {/* Live Sleep Goal Slider — strictly locked to 2 KPI columns; never resizes */}
        <div className="flex h-9 w-full flex-nowrap items-center gap-3 rounded-control border border-subtle bg-surface-canvas px-3 text-xs @[560px]/page:col-span-2 @[980px]/page:col-span-2">
          <label htmlFor="sleep-goal-slider" className="shrink-0 whitespace-nowrap text-secondary">
            {t('sleepGoalLabel')}
          </label>
          <SleepGoalSlider
            id="sleep-goal-slider"
            variant="compact"
            min={sliderMin}
            max={sliderMax}
            step={15}
            value={goalMin}
            onChange={(val) => {
              setGoalMin(val)
              setGoalSaved(false)
              setSaveError(null)
            }}
            lang={lang}
            ariaLabel={t('sleepGoalLabel')}
            zoneLabels={{
              optimal: t('sleepGoalZoneOptimal'),
              caution: t('sleepGoalZoneCaution'),
              danger: t('sleepGoalZoneDanger'),
            }}
            className="min-w-[100px] flex-1"
          />
          <span className="w-[52px] shrink-0 whitespace-nowrap text-right font-semibold tabular-nums text-primary">
            {formatSignedDurationMin(goalMin, lang, { alwaysShowHours: true })}
          </span>
        </div>

        {/* Columns 3-4: appearing icon-only actions immediately right of slider + toggles on far right */}
        <div className="flex w-full items-center gap-2 @[560px]/page:col-span-2 @[980px]/page:col-start-3 @[980px]/page:col-span-2">
          <div className="flex min-h-9 shrink-0 items-center gap-1.5">
            {!isGoalModified && goalSaved && (
              <Badge
                tone="positive"
                className="inline-flex shrink-0 items-center gap-1"
                title={t('sleepGoalSaved')}
              >
                <Check className="h-3 w-3" />
                {t('sleepGoalSaved')}
              </Badge>
            )}
            {isGoalModified && (
              <>
                <Button
                  variant="secondary"
                  size="lg"
                  iconOnly
                  onClick={() => {
                    setGoalMin(configGoalMin)
                    setSaveError(null)
                  }}
                  aria-label={`${t('sleepGoalReset')} (${formatSignedDurationMin(configGoalMin, lang, { alwaysShowHours: true })})`}
                  title={`${t('sleepGoalReset')} (${formatSignedDurationMin(configGoalMin, lang, { alwaysShowHours: true })})`}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="primary"
                  size="lg"
                  iconOnly
                  onClick={() => void handleSaveGoal()}
                  disabled={savingGoal}
                  aria-label={savingGoal ? t('sleepGoalSaving') : t('sleepGoalSave')}
                  title={savingGoal ? t('sleepGoalSaving') : t('sleepGoalSave')}
                >
                  <Save className="h-3.5 w-3.5" />
                </Button>
              </>
            )}
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-2">
            {/* Stages vs Window Toggle */}
            <SegmentedControl<TimelineMode>
              ariaLabel={`${t('sleepModeStages')} / ${t('sleepModeWindow')}`}
              size="md"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'stages', label: t('sleepModeStages') },
                { value: 'window', label: t('sleepModeWindow') },
              ]}
            />

            {/* 14 days / 30 days Window Selector */}
            <SegmentedControl<'14' | '30'>
              ariaLabel={`${t('sleepWindow14d')} / ${t('sleepWindow30d')}`}
              size="md"
              value={String(days) as '14' | '30'}
              onChange={(v) => setDays(Number(v) as WindowDays)}
              options={[
                { value: '14', label: t('sleepWindow14d') },
                { value: '30', label: t('sleepWindow30d') },
              ]}
            />
          </div>
        </div>
      </div>

      {saveError && <Alert tone="danger">{saveError}</Alert>}

      {/* 4 KPI Cards */}
      <section className="grid grid-cols-1 gap-3 @[560px]/page:grid-cols-2 @[980px]/page:grid-cols-4">
        {/* 1. Cumulative Sleep Debt */}
        <div className="flex flex-col justify-between gap-1.5 rounded-card border border-subtle/90 bg-surface-card p-4">
          <div className="flex items-center justify-between gap-2 text-xs text-secondary">
            <span>{t('kpiSleepDebt')}</span>
            <Badge tone={debtBadgeTone} className="shrink-0">
              {debtBadgeLabel}
            </Badge>
          </div>
          <div className={`text-2xl font-bold tabular-nums ${debtColorClass}`}>
            {formatSignedDurationMin(stats.cumulativeDebtMin, lang, { signed: true })}
          </div>
          <div className="text-xs text-secondary tabular-nums">
            {t('debtSubtitlePrefix')} {formatNightsCount(stats.recordedNights, lang)}{' '}
            {t('debtSubtitleVsGoal')} {formatSignedDurationMin(deferredGoalMin, lang, { alwaysShowHours: true })}
          </div>
          {stats.totalNapMin > 0 && (
            <div className="text-xs text-sky-300 tabular-nums">
              {t('sleepDebtInclNaps')
                .replace('{dur}', formatSignedDurationMin(stats.totalNapMin, lang))
                .replace('{days}', formatDaysCount(stats.napDays, lang))}
            </div>
          )}
        </div>

        {/* 2. Bedtime Consistency */}
        <div className="flex flex-col justify-between gap-1.5 rounded-card border border-subtle/90 bg-surface-card p-4">
          <div className="flex items-center justify-between gap-2 text-xs text-secondary">
            <span>{t('kpiBedtimeConsistency')}</span>
            <Badge tone={consBadgeTone} className="shrink-0">
              {consBadgeLabel}
            </Badge>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums text-primary">
              {formatShiftDurationMin(stats.bedtimeSdMin, lang, { plusMinus: true })}
            </span>
            {stats.consistencyScore !== null && (
              <span className="text-xs font-medium tabular-nums text-secondary">
                {stats.consistencyScore}/100
              </span>
            )}
          </div>
          <div className="text-xs text-secondary">{t('consSubtitle')}</div>
        </div>

        {/* 3. Social Jetlag */}
        <div className="flex flex-col justify-between gap-1.5 rounded-card border border-subtle/90 bg-surface-card p-4">
          <div className="flex items-center justify-between gap-2 text-xs text-secondary">
            <span>{t('kpiSocialJetlag')}</span>
            <Badge tone={jetlagBadgeTone} className="shrink-0">
              {jetlagBadgeLabel}
            </Badge>
          </div>
          <div className="text-2xl font-bold tabular-nums text-primary">
            {formatShiftDurationMin(stats.socialJetlagMin, lang, { signed: true })}
          </div>
          <div className="text-xs text-secondary">{t('jetlagSubtitle')}</div>
        </div>

        {/* 4. Average Duration & Efficiency */}
        <div className="flex flex-col justify-between gap-1.5 rounded-card border border-subtle/90 bg-surface-card p-4">
          <div className="flex items-center justify-between gap-2 text-xs text-secondary">
            <span>{t('kpiAvgDurationEff')}</span>
            <Clock className="h-4 w-4 shrink-0 text-sky-400" />
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-2xl font-bold tabular-nums text-primary">
              {formatSignedDurationMin(stats.avgAsleepMin, lang, { alwaysShowHours: true })}
            </span>
            {stats.avgEfficiencyPct !== null && (
              <span className="text-xs font-medium tabular-nums text-emerald-400">
                {Math.round(stats.avgEfficiencyPct)}% {t('effShort')}
              </span>
            )}
          </div>
          <div className="text-xs tabular-nums text-secondary">
            {formatClockH(stats.avgBedH)} → {formatClockH(stats.avgWakeH)}
          </div>
        </div>
      </section>

      {/* Hero 50/50 Split: Overnight Schedule Gantt (Left) + Night Viewer (Right) */}
      <section className="grid grid-cols-1 gap-4 @[980px]/page:grid-cols-2">
        {/* Left: Crisp HTML/CSS Overnight Sleep Schedule Gantt */}
        <div className="flex min-w-0 flex-col justify-between gap-3 rounded-card border border-subtle/90 bg-surface-card p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-primary">{t('ganttTitle')}</h2>
              <p className="text-xs text-secondary">{t('ganttSubtitle')}</p>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-secondary">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#6366f1]" />
                {t('stageDeep')}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#3b82f6]" />
                {t('stageCore')}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#38bdf8]" />
                {t('stageRem')}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#fb7185]" />
                {t('stageAwake')}
              </span>
            </div>
          </div>

          <div className="w-full overflow-x-auto">
            <div className="min-w-[440px] select-none">
              {/* Aligned Avg Bedtime / Midpoint / Wake band directly over dashed lines */}
              <div className="mb-1.5 flex items-center rounded-panel border border-subtle/80 bg-surface-canvas py-1.5">
                <div className={`${ganttLeftColCls} shrink-0`} />
                <div className="relative h-7 flex-1">
                  {[
                    {
                      pos: alignedMarkers.bed,
                      label: t('ganttAvgBed'),
                      val: formatClockH(stats.avgBedH),
                      valClass: 'text-sky-300',
                    },
                    {
                      pos: alignedMarkers.mid,
                      label: t('ganttAvgMid'),
                      val: formatClockH(stats.avgMidpointH),
                      valClass: 'text-violet-300',
                    },
                    {
                      pos: alignedMarkers.wake,
                      label: t('ganttAvgWake'),
                      val: formatClockH(stats.avgWakeH),
                      valClass: 'text-sky-300',
                    },
                  ].map((item) =>
                    item.pos !== null ? (
                      <div
                        key={item.label}
                        className="absolute top-0 -translate-x-1/2 text-center whitespace-nowrap"
                        style={{ left: `${item.pos.toFixed(2)}%` }}
                      >
                        <div className="text-[11px] leading-tight text-secondary">
                          {item.label}
                        </div>
                        <div className={`text-[11px] leading-tight font-semibold tabular-nums ${item.valClass}`}>
                          {item.val}
                        </div>
                      </div>
                    ) : null,
                  )}
                </div>
                <div className={`${rightColCls} shrink-0`} />
              </div>

              {/* Hour axis header */}
              <div className="flex items-center pb-1">
                <div className={`${ganttLeftColCls} shrink-0`} />
                <div className="relative h-4 flex-1">
                  {axisBounds.labelHours.map((h) => (
                    <span
                      key={h}
                      className="absolute top-0 -translate-x-1/2 text-[10px] tabular-nums text-secondary"
                      style={{ left: `${barPct(h).toFixed(2)}%` }}
                    >
                      {formatClockH(h)}
                    </span>
                  ))}
                </div>
                <div className={`${rightColCls} shrink-0`} />
              </div>

              {/* Timeline body with continuous vertical gridlines and translucent selection */}
              <div className="relative">
                {/* Vertical hour gridlines behind rows */}
                <div className={`pointer-events-none absolute inset-y-0 ${rightOverlayCls} ${ganttLeftOverlayCls} z-0`}>
                  {axisBounds.gridHours.map((h) => (
                    <div
                      key={h}
                      className="absolute inset-y-0 w-px bg-surface-subtle/75"
                      style={{ left: `${barPct(h).toFixed(2)}%` }}
                    />
                  ))}
                </div>

                {/* Avg Bed / Midpoint / Avg Wake dashed vertical lines overlaid cleanly */}
                <div className={`pointer-events-none absolute inset-y-0 ${rightOverlayCls} ${ganttLeftOverlayCls} z-20`}>
                  {avgOverlayMarkers.map((marker) =>
                    marker.h !== null ? (
                      <div
                        key={marker.label}
                        className={`absolute inset-y-0 border-l border-dashed ${marker.borderClass}`}
                        style={{ left: `${barPct(marker.h).toFixed(2)}%` }}
                      />
                    ) : null,
                  )}
                </div>

                {/* Night rows */}
                <div className="relative z-10 space-y-0.5">
                  {nights.map((n) => {
                      const labelText = `${formatDate(n.day, lang, { alwaysShowYear: nightsMultiYear })} ${getWeekdayLabel(n.weekday, lang)}`
                      const rowPy = days <= 14 ? 'py-1' : 'py-[2px]'
                      const barHeightClass = days <= 14 ? 'h-[14px]' : 'h-[11px]'
                      const napMin = n.nap_min ?? 0
                      const isSel = selectedNight?.day === n.day

                      if (!n.has_data || n.bed_h === null || n.wake_h === null) {
                        if (n.has_nap && napMin > 0) {
                          return (
                            <button
                              key={n.day}
                              type="button"
                              onClick={() => setSelectedDay(n.day)}
                              aria-pressed={isSel}
                              className={`relative flex w-full items-center rounded-control-sm text-left transition ${rowPy} ${FOCUS_RING_CLS} ${
                                isSel
                                  ? 'bg-surface-canvas ring-1 ring-inset ring-orange-500/75'
                                  : 'hover:bg-surface-subtle/45'
                              }`}
                            >
                              <span
                                className={`${ganttLeftColCls} shrink-0 truncate pl-2.5 pr-1 text-[11px] tabular-nums ${
                                  n.is_weekend ? 'text-sky-300' : 'text-body-muted'
                                }`}
                              >
                                {labelText}
                              </span>
                              <div className="flex flex-1 items-center">
                                <div className="w-full border-t border-dashed border-subtle" />
                              </div>
                              <span
                                className={`${rightColCls} shrink-0 pl-1.5 pr-2 text-right text-[11px] font-medium tabular-nums whitespace-nowrap text-sky-300`}
                              >
                                +{formatSignedDurationMin(napMin, lang)}
                              </span>
                            </button>
                          )
                        }
                        return (
                          <div key={n.day} className={`flex w-full items-center ${rowPy}`}>
                            <span className={`${ganttLeftColCls} shrink-0 truncate pl-2.5 pr-1 text-[11px] tabular-nums text-faint`}>
                              {labelText}
                            </span>
                            <div className="flex flex-1 items-center">
                              <div className="w-full border-t border-dashed border-subtle" />
                            </div>
                            <span
                              className={`${rightColCls} shrink-0 pl-1.5 pr-2 text-right text-[11px] whitespace-nowrap text-faint`}
                            >
                              {t('ganttNoDataRow')}
                            </span>
                          </div>
                        )
                      }

                      const deltaMin = Math.round((n.asleep_min ?? 0) + napMin - deferredGoalMin)
                      const deltaClass = DELTA_TEXT_CLASS[getNightDeltaLevel(deltaMin)]
                      const bedPct = barPct(n.bed_h)
                      const wakePct = barPct(n.wake_h)
                      const barWidthPct = Math.max(0.8, wakePct - bedPct)

                      return (
                        <button
                          key={n.day}
                          type="button"
                          onClick={() => setSelectedDay(n.day)}
                          aria-pressed={isSel}
                          className={`relative flex w-full items-center rounded-control-sm text-left transition ${rowPy} ${FOCUS_RING_CLS} ${
                            isSel
                              ? 'bg-surface-canvas ring-1 ring-inset ring-orange-500/75'
                              : 'hover:bg-surface-subtle/45'
                          }`}
                        >
                          <span
                            className={`${ganttLeftColCls} shrink-0 truncate pl-2.5 pr-1 text-[11px] tabular-nums ${
                              n.is_weekend
                                ? isSel
                                  ? 'font-semibold text-sky-300'
                                  : 'text-sky-300'
                                : isSel
                                  ? 'font-semibold text-primary'
                                  : 'text-body-muted'
                            }`}
                          >
                            {labelText}
                          </span>

                          <div className={`relative flex-1 ${barHeightClass}`}>
                            {mode === 'window' || n.segments.length === 0 ? (
                              <div
                                className="absolute inset-y-0 rounded-[3px] bg-[#3b82f6]/90"
                                style={{
                                  left: `${bedPct.toFixed(2)}%`,
                                  width: `${barWidthPct.toFixed(2)}%`,
                                }}
                              />
                            ) : (
                              n.segments.map((seg, sIdx) => {
                                const sx1 = barPct(seg.start_h)
                                const sx2 = barPct(seg.end_h)
                                const sw = Math.max(0.25, sx2 - sx1)
                                return (
                                  <div
                                    key={`${n.day}-${sIdx}`}
                                    className="absolute inset-y-0"
                                    style={{
                                      left: `${sx1.toFixed(2)}%`,
                                      width: `${sw.toFixed(2)}%`,
                                      minWidth: '1.5px',
                                      backgroundColor: STAGE_COLORS[seg.stage] ?? '#818cf8',
                                    }}
                                  />
                                )
                              })
                            )}
                          </div>

                          <span
                            className={`${rightColCls} shrink-0 pl-1.5 pr-2 text-right text-[11px] font-medium tabular-nums whitespace-nowrap ${deltaClass}`}
                          >
                            {formatSignedDurationMin(n.asleep_min, lang, { alwaysShowHours: true })}
                            {napMin > 0 && (
                              <span className="ml-1 text-sky-300">
                                +{formatSignedDurationMin(napMin, lang)}
                              </span>
                            )}{' '}
                            ({formatDeltaMinShort(deltaMin, lang)})
                          </span>
                        </button>
                      )
                    })}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Embedded Night Viewer (Hypnogram + Stage Breakdown + Recovery) */}
        <div className="flex min-w-0 flex-col justify-between gap-3.5 rounded-card border border-subtle/90 bg-surface-card p-4">
          {selectedNight ? (
            <>
              {/* Night Viewer Header */}
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-subtle/80 pb-3">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wider text-secondary">
                    {t('nightViewerTitle')}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
                    <h2 className="text-base font-semibold text-primary">
                      {formatDate(selectedNight.day, lang)}
                    </h2>
                    <span className="text-xs text-secondary">
                      {getFullWeekdayLabel(selectedNight.weekday, lang)}
                    </span>
                    <span className="text-xs tabular-nums text-body-muted">
                      {formatClockH(selectedNight.bed_h)} → {formatClockH(selectedNight.wake_h)}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
                  {selectedNight.has_data && (() => {
                    const napMin = selectedNight.nap_min ?? 0
                    const delta = Math.round((selectedNight.asleep_min ?? 0) + napMin - deferredGoalMin)
                    const deltaClass = DELTA_TEXT_CLASS[getNightDeltaLevel(delta)]
                    return (
                      <span className="rounded-control border border-subtle bg-surface-canvas px-2.5 py-1 font-medium text-primary">
                        {formatSignedDurationMin(selectedNight.asleep_min, lang, {
                          alwaysShowHours: true,
                        })}{' '}
                        <span className={deltaClass}>
                          ({formatDeltaMinShort(delta, lang)} {t('inspectorVsGoal')})
                        </span>
                      </span>
                    )
                  })()}
                  {selectedNight.efficiency_pct !== null && (
                    <span className="rounded-control border border-subtle bg-surface-canvas px-2 py-1 text-emerald-400">
                      {Math.round(selectedNight.efficiency_pct)}% {t('effShort')}
                    </span>
                  )}
                  {selectedNight.sleep_score !== null && (
                    <span className="rounded-control border border-subtle bg-surface-canvas px-2 py-1 text-indigo-300">
                      {t('scoreLabel')} {Math.round(selectedNight.sleep_score)}%
                    </span>
                  )}
                </div>
              </div>

              {/* Embedded Hypnogram (compacts when a Daytime Nap strip is visible so card height stays locked) */}
              {(() => {
                const hasSelectedNap =
                  (selectedNight.naps?.length ?? 0) > 0 || (selectedNight.nap_min ?? 0) > 0
                const hypnogramHeight = hasSelectedNap ? 140 : 188
                return (
                  <div className="rounded-panel border border-subtle/80 bg-surface-canvas px-2 py-2">
                    {hypnogramOption ? (
                      <EChartBox option={hypnogramOption} height={hypnogramHeight} />
                    ) : (
                      <div
                        style={{ height: hypnogramHeight }}
                        className="flex items-center justify-center text-xs text-muted"
                      >
                        {t('nightViewerNoStages')}
                      </div>
                    )}
                  </div>
                )
              })()}

              {/* Stage Breakdown (2x2) */}
              <div className="grid grid-cols-2 gap-2.5">
                {stageBreakdownRows.map((st) => {
                  const widthPct = st.pct !== null ? Math.min(100, Math.max(0, st.pct)) : 0
                  return (
                    <div
                      key={st.key}
                      className="rounded-panel border border-subtle/80 bg-surface-canvas px-3 py-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 text-body-muted">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: st.color }}
                          />
                          <span>{st.label}</span>
                        </span>
                        <span className="font-semibold tabular-nums text-primary">
                          {formatSignedDurationMin(st.minutes, lang)}
                          {st.pct !== null && (
                            <span className="ml-1 font-normal text-secondary">({st.pct}%)</span>
                          )}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-subtle/90">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{ width: `${widthPct}%`, backgroundColor: st.color }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Daytime Naps Strip (compact single line) */}
              {((selectedNight.naps?.length ?? 0) > 0 || (selectedNight.nap_min ?? 0) > 0) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-subtle/80 bg-surface-canvas px-3 py-2 text-xs">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Sun className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                    <span className="font-medium text-body">{t('sleepNapLabel')}</span>
                    {selectedNight.naps && selectedNight.naps.length > 0 && (
                      <span className="tabular-nums text-body-muted">
                        {selectedNight.naps
                          .map((nap) => `${nap.start_local} → ${nap.end_local}`)
                          .join(', ')}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                    <span className="font-semibold text-sky-300">
                      +
                      {formatSignedDurationMin(
                        selectedNight.naps && selectedNight.naps.length > 0
                          ? selectedNight.naps.reduce((acc, nap) => acc + nap.duration_min, 0)
                          : (selectedNight.nap_min ?? 0),
                        lang,
                      )}
                    </span>
                    <span className="text-[11px] text-secondary">
                      · {t('sleepNapCreditedHint')}
                    </span>
                  </div>
                </div>
              )}

              {/* Next-Morning Recovery Strip */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-panel border border-subtle/80 bg-surface-canvas px-3 py-2">
                  <div className="text-[11px] text-secondary">{t('nightViewerHrv')}</div>
                  <div className="mt-0.5 text-sm font-semibold tabular-nums text-sky-300">
                    {selectedNight.hrv_ms !== null
                      ? `${selectedNight.hrv_ms} ${formatUnit('ms', lang)}`
                      : '-'}
                  </div>
                </div>
                <div className="rounded-panel border border-subtle/80 bg-surface-canvas px-3 py-2">
                  <div className="text-[11px] text-secondary">{t('nightViewerRhr')}</div>
                  <div className="mt-0.5 text-sm font-semibold tabular-nums text-rose-300">
                    {selectedNight.rhr_bpm !== null
                      ? `${Math.round(selectedNight.rhr_bpm)} ${formatUnit('bpm', lang)}`
                      : '-'}
                  </div>
                </div>
                <div className="rounded-panel border border-subtle/80 bg-surface-canvas px-3 py-2">
                  <div className="text-[11px] text-secondary">{t('nightViewerRecovery')}</div>
                  <div className="mt-0.5 text-sm font-semibold tabular-nums text-emerald-300">
                    {selectedNight.recovery_score !== null
                      ? `${Math.round(selectedNight.recovery_score)}%`
                      : '-'}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="flex h-full min-h-[300px] items-center justify-center text-xs text-muted">
              {t('noDataRange')}
            </div>
          )}
        </div>
      </section>

      {/* Bottom 2-Column Analytics */}
      <section className="grid grid-cols-1 gap-4 @[980px]/page:grid-cols-2">
        {/* Cumulative Sleep Debt Curve (ECharts) */}
        <div className="flex min-w-0 flex-col gap-3 rounded-card border border-subtle/90 bg-surface-card p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-primary">{t('debtCurveTitle')}</h2>
              <p className="text-xs text-secondary">{t('debtCurveSubtitle')}</p>
            </div>
            <span className={`text-xs font-semibold tabular-nums ${debtColorClass}`}>
              {formatSignedDurationMin(stats.cumulativeDebtMin, lang, { signed: true })}
            </span>
          </div>

          {debtChartOption ? (
            <EChartBox option={debtChartOption} height={220} />
          ) : (
            <div className="flex h-[220px] items-center justify-center text-xs text-muted">
              {t('noDataRange')}
            </div>
          )}
        </div>

        {/* Weekday vs Weekend Rhythm */}
        <div className="flex min-w-0 flex-col justify-between gap-4 rounded-card border border-subtle/90 bg-surface-card p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-primary">{t('rhythmCompareTitle')}</h2>
              <p className="text-xs text-secondary">{t('rhythmCompareSubtitle')}</p>
            </div>
            <span
              className={`text-xs font-semibold tabular-nums ${
                stats.jetlagLevel === 'aligned'
                  ? 'text-emerald-400'
                  : stats.jetlagLevel === 'shifted'
                    ? 'text-amber-300'
                    : 'text-secondary'
              }`}
            >
              {stats.socialJetlagMin !== null
                ? `${t('rhythmMidpointShift')}: ${formatShiftDurationMin(stats.socialJetlagMin, lang, { signed: true })}`
                : '-'}
            </span>
          </div>

          <div className="space-y-5">
            {[
              {
                label: t('rhythmWeekdays'),
                bucket: stats.weekdayAvg,
                color: '#3b82f6',
              },
              {
                label: t('rhythmWeekends'),
                bucket: stats.weekendAvg,
                color: '#6366f1',
              },
            ].map((row) => {
              const bed = row.bucket?.bed_h ?? null
              const wake = row.bucket?.wake_h ?? null
              const mid = row.bucket?.midpoint_h ?? null
              const dur = row.bucket?.asleep_min ?? null
              const left = bed !== null ? barPct(bed) : 0
              const right = wake !== null ? barPct(wake) : 0
              const width = Math.max(0, right - left)
              const midPct = mid !== null ? barPct(mid) : null
              const clampedLabelPct =
                midPct !== null ? Math.max(18, Math.min(82, midPct)) : 50

              return (
                <div key={row.label} className="space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-primary">{row.label}</span>
                    <span className="tabular-nums text-secondary">
                      {bed !== null && wake !== null
                        ? `${formatClockH(bed)} → ${formatClockH(wake)} · `
                        : ''}
                      <b className="text-primary">
                        {formatSignedDurationMin(dur, lang, { alwaysShowHours: true })}
                      </b>
                    </span>
                  </div>
                  <div className="relative h-5 w-full overflow-hidden rounded-control-sm border border-subtle bg-surface-canvas">
                    {bed !== null && wake !== null && (
                      <div
                        className="absolute top-0.5 bottom-0.5 rounded"
                        style={{
                          left: `${left.toFixed(1)}%`,
                          width: `${width.toFixed(1)}%`,
                          backgroundColor: row.color,
                          opacity: 0.88,
                        }}
                      />
                    )}
                    {midPct !== null && (
                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-orange-400"
                        style={{ left: `${midPct.toFixed(1)}%` }}
                        title={`${t('rhythmMidpoint')}: ${formatClockH(mid)}`}
                      />
                    )}
                  </div>
                  {/* Midpoint label aligned directly under the orange marker */}
                  <div className="relative h-4 w-full">
                    {midPct !== null ? (
                      <div
                        className="absolute top-0 -translate-x-1/2 whitespace-nowrap text-xs tabular-nums text-secondary"
                        style={{ left: `${clampedLabelPct.toFixed(1)}%` }}
                      >
                        {t('rhythmMidpoint')}:{' '}
                        <b className="text-body">{formatClockH(mid)}</b>
                      </div>
                    ) : (
                      <div className="text-xs tabular-nums text-muted">
                        {t('rhythmMidpoint')}: -
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          <div className="rounded-panel border border-subtle bg-surface-canvas p-3 text-xs leading-relaxed text-secondary">
            <span className="font-semibold text-body">{t('rhythmInsightLabel')} </span>
            {stats.jetlagLevel === null
              ? t('rhythmInsightInsufficient')
              : stats.jetlagLevel === 'aligned'
                ? t('rhythmInsightAligned')
                : t('rhythmInsightShifted')}
          </div>
        </div>
      </section>
    </div>
  )
}
