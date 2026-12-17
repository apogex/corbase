import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as echarts from 'echarts'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Moon,
  RotateCcw,
  Save,
  Sparkles,
} from 'lucide-react'
import { api, type SleepRhythmNight, type SleepRhythmResponse } from '../api/client'
import { EChartBox } from '../components/MetricChart'
import { useI18n } from '../i18n/context'
import { formatDate, formatDateRange, formatUnit } from '../utils/format'
import {
  computeGanttAxisBounds,
  computeSleepRhythmStats,
  formatClockH,
  formatDeltaMinShort,
  formatNightsCount,
  formatShiftDurationMin,
  formatSignedDurationMin,
  getFullWeekdayLabel,
  getWeekdayLabel,
  shiftIsoDate,
} from '../utils/sleepRhythm'

interface SleepRhythmPageProps {
  onAskAi: (prompt: string) => void
  onConfigSaved?: () => void
}

type TimelineMode = 'stages' | 'window'
type WindowDays = 14 | 30

const STAGE_COLORS: Record<string, string> = {
  Deep: '#6366f1',
  Core: '#3b82f6',
  REM: '#38bdf8',
  Awake: '#fb7185',
  Sleep: '#818cf8',
}

export function SleepRhythmPage({ onAskAi, onConfigSaved }: SleepRhythmPageProps) {
  const { lang, t } = useI18n()
  const [days, setDays] = useState<WindowDays>(14)
  const [endDate, setEndDate] = useState<string | undefined>(undefined)
  const [mode, setMode] = useState<TimelineMode>('stages')
  const [data, setData] = useState<SleepRhythmResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [goalMin, setGoalMin] = useState<number>(480)
  const [configGoalMin, setConfigGoalMin] = useState<number>(480)
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  const [savingGoal, setSavingGoal] = useState(false)
  const [goalSaved, setGoalSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const initializedGoalRef = useRef(false)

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
    let cancelled = false
    setLoading(true)
    setError(null)
    api
      .getSleepRhythm(days, endDate)
      .then((res) => {
        if (cancelled) return
        setData(res)
        setConfigGoalMin(res.config_goal_min)
        if (!initializedGoalRef.current) {
          setGoalMin(res.config_goal_min)
          initializedGoalRef.current = true
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : t('sleepRhythmError'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [days, endDate, t])

  const nights = data?.nights ?? []

  // Keep selectedDay pinned to a valid recorded night in the current window
  useEffect(() => {
    const recorded = nights.filter((n) => n.has_data)
    if (recorded.length === 0) {
      setSelectedDay(null)
      return
    }
    if (!selectedDay || !recorded.some((n) => n.day === selectedDay)) {
      setSelectedDay(recorded[0].day)
    }
  }, [nights, selectedDay])

  const stats = useMemo(() => computeSleepRhythmStats(nights, goalMin), [nights, goalMin])
  const axisBounds = useMemo(() => computeGanttAxisBounds(nights), [nights])

  const selectedNight: SleepRhythmNight | null = useMemo(() => {
    if (!selectedDay) return nights.find((n) => n.has_data) ?? null
    return (
      nights.find((n) => n.day === selectedDay && n.has_data) ??
      nights.find((n) => n.has_data) ??
      null
    )
  }, [nights, selectedDay])

  const sliderMin = Math.min(390, configGoalMin)
  const sliderMax = Math.max(540, configGoalMin)
  const isGoalModified = goalMin !== configGoalMin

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
      window.setTimeout(() => setGoalSaved(false), 2400)
      await fetchRhythm(days, endDate)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : t('sleepGoalSaveError'))
    } finally {
      setSavingGoal(false)
    }
  }

  // Embedded ECharts Hypnogram for the selected night
  const hypnogramOption = useMemo<echarts.EChartsCoreOption | null>(() => {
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

    const minH = Math.min(...filtered.map((s) => s.start_h))
    const maxH = Math.max(...filtered.map((s) => s.end_h))
    const padSpan = Math.max(0.1, (maxH - minH) * 0.02)

    const items = filtered.map((s) => ({
      name: stageLabelMap[s.stage] ?? s.stage,
      value: [stageOrder.indexOf(s.stage), s.start_h, s.end_h, s.duration_min],
      itemStyle: { color: STAGE_COLORS[s.stage] || '#818cf8' },
    }))

    return {
      animationDuration: 220,
      tooltip: {
        backgroundColor: '#0e0e13',
        borderColor: '#2a2a32',
        textStyle: { color: '#f5f5f5', fontSize: 12 },
        formatter: (p: any) => {
          const [, st, en, dur] = p.value
          return `<b>${p.name}</b><br/>${formatClockH(st)} – ${formatClockH(en)} (${formatSignedDurationMin(dur, lang)})`
        },
      },
      grid: { top: 10, right: 12, bottom: 22, left: 6, containLabel: true },
      xAxis: {
        type: 'value',
        min: minH - padSpan,
        max: maxH + padSpan,
        splitNumber: 5,
        axisLabel: {
          color: '#a4a4b0',
          fontSize: 10.5,
          formatter: (v: number) => formatClockH(v),
        },
        axisLine: { lineStyle: { color: '#2a2a32' } },
        splitLine: { lineStyle: { color: 'rgba(163,163,163,0.08)' } },
      },
      yAxis: {
        type: 'category',
        data: stageOrder.map((s) => stageLabelMap[s] ?? s),
        inverse: true,
        axisLabel: { color: '#d6d6de', fontSize: 11 },
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
      },
      series: [
        {
          type: 'custom',
          renderItem: (params: any, apiObj: any) => {
            const catIdx = apiObj.value(0)
            const start = apiObj.coord([apiObj.value(1), catIdx])
            const end = apiObj.coord([apiObj.value(2), catIdx])
            const h = apiObj.size([0, 1])[1] * 0.62
            return {
              type: 'rect',
              shape: echarts.graphic.clipRectByRect(
                {
                  x: start[0],
                  y: start[1] - h / 2,
                  width: Math.max(end[0] - start[0], 2),
                  height: h,
                },
                params.coordSys,
              ),
              style: apiObj.style(),
            }
          },
          encode: { x: [1, 2], y: 0 },
          data: items,
        },
      ],
    }
  }, [selectedNight, lang, t])

  const debtChartOption = useMemo<echarts.EChartsCoreOption | null>(() => {
    if (stats.debtSeries.length === 0) return null
    const finalBal = stats.cumulativeDebtMin
    const lineColor = finalBal >= 0 ? '#10b981' : '#f43f5e'
    const fillTop = finalBal >= 0 ? 'rgba(16, 185, 129, 0.24)' : 'rgba(244, 63, 94, 0.22)'
    const fillBot = finalBal >= 0 ? 'rgba(16, 185, 129, 0.0)' : 'rgba(244, 63, 94, 0.0)'
    const labels = stats.debtSeries.map((pt) => formatDate(pt.day, lang))
    const hrSuffix = lang === 'ru' ? 'ч' : 'h'

    return {
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#0e0e13',
        borderColor: '#2a2a32',
        textStyle: { color: '#f5f5f5', fontSize: 12 },
        formatter: (params: any) => {
          const p = Array.isArray(params) ? params[0] : params
          const idx = Number(p?.dataIndex ?? 0)
          const pt = stats.debtSeries[idx]
          if (!pt) return ''
          const deltaStr = formatDeltaMinShort(pt.delta_min, lang)
          const balStr = formatSignedDurationMin(pt.cumulative_min, lang, { signed: true })
          return [
            `<b>${formatDate(pt.day, lang)}</b>`,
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
        axisLabel: { color: '#a4a4b0', fontSize: 11 },
        axisLine: { lineStyle: { color: '#2a2a32' } },
      },
      yAxis: {
        type: 'value',
        axisLabel: {
          color: '#a4a4b0',
          fontSize: 11,
          formatter: (v: number) => {
            const hrs = v / 60
            const rounded = Math.abs(hrs) < 0.05 ? 0 : Number(hrs.toFixed(1))
            const sign = rounded > 0 ? '+' : ''
            return `${sign}${rounded}${hrSuffix}`
          },
        },
        splitLine: { lineStyle: { color: 'rgba(163,163,163,0.1)' } },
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
  }, [stats.debtSeries, stats.cumulativeDebtMin, lang, t])

  if (loading && !data) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-zinc-400">
        {t('sleepRhythmLoading')}
      </div>
    )
  }

  if (error && !data) {
    return (
      <div className="p-6 text-sm text-rose-400">
        {t('sleepRhythmError')}: {error}
      </div>
    )
  }

  if (!data || !data.has_data || stats.recordedNights === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <Moon className="h-10 w-10 text-indigo-400" />
        <h2 className="text-lg font-semibold text-white">{t('sleepRhythmEmptyTitle')}</h2>
        <p className="max-w-md text-xs text-zinc-400">{t('sleepRhythmEmptyDesc')}</p>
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
        ? 'text-amber-400'
        : 'text-rose-400'
  const debtBadgeClass =
    stats.debtLevel === 'balanced'
      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
      : stats.debtLevel === 'moderate'
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
        : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
  const debtBadgeLabel =
    stats.debtLevel === 'balanced'
      ? t('debtBalanced')
      : stats.debtLevel === 'moderate'
        ? t('debtModerate')
        : t('debtHigh')

  const consBadgeClass =
    stats.consistencyLevel === 'consistent'
      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
      : stats.consistencyLevel === 'variable'
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
        : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
  const consBadgeLabel =
    stats.consistencyLevel === 'consistent'
      ? t('consConsistent')
      : stats.consistencyLevel === 'variable'
        ? t('consVariable')
        : stats.consistencyLevel === 'irregular'
          ? t('consIrregular')
          : '—'

  const jetlagBadgeClass =
    stats.jetlagLevel === null
      ? 'border-zinc-700 bg-zinc-900 text-zinc-400'
      : stats.jetlagLevel === 'aligned'
        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
        : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
  const jetlagBadgeLabel =
    stats.jetlagLevel === null
      ? t('jetlagInsufficient')
      : stats.jetlagLevel === 'aligned'
        ? t('jetlagAligned')
        : t('jetlagShifted')

  const handleAskAi = () => {
    const debtStr = formatSignedDurationMin(stats.cumulativeDebtMin, lang, { signed: true })
    const goalStr = formatSignedDurationMin(goalMin, lang, { alwaysShowHours: true })
    const sdStr = formatShiftDurationMin(stats.bedtimeSdMin, lang, { plusMinus: true })
    const jlStr = formatShiftDurationMin(stats.socialJetlagMin, lang, { signed: true })
    const prompt =
      lang === 'ru'
        ? `Проанализируй мой ритм сна и долг сна за ${days} дней (${startStr} – ${endStr}) при цели ${goalStr}. Накопленный долг: ${debtStr}, регулярность отбоя (SD): ${sdStr}, социальный джетлаг: ${jlStr}. Как это влияет на моё восстановление и тренировочную нагрузку?`
        : `Analyze my Sleep Rhythm and Sleep Debt over the ${days}-day window (${startStr} to ${endStr}) with a ${goalStr} sleep goal. Cumulative debt: ${debtStr}, bedtime consistency SD: ${sdStr}, social jetlag: ${jlStr}. How does this impact my recovery and training readiness?`
    onAskAi(prompt)
  }

  // Compact proportional SVG Gantt geometry (half-width friendly)
  const rowH = days <= 14 ? 22 : 17
  const padL = 78
  const padR = 114
  const padT = 22
  const padB = 14
  const W = 520
  const H = padT + nights.length * rowH + padB
  const plotW = W - padL - padR
  const xForH = (h: number) => {
    const clamped = Math.max(axisBounds.minH, Math.min(axisBounds.maxH, h))
    return padL + ((clamped - axisBounds.minH) / (axisBounds.maxH - axisBounds.minH)) * plotW
  }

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

  return (
    <div className="@container/page space-y-5 p-6">
      {/* Interactive Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800/90 bg-[#0e0e13] px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Live Sleep Goal Slider */}
          <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-zinc-800 bg-[#060608] px-3 py-1.5 text-xs">
            <label htmlFor="sleep-goal-slider" className="text-zinc-400">
              {t('sleepGoalLabel')}
            </label>
            <input
              id="sleep-goal-slider"
              type="range"
              min={sliderMin}
              max={sliderMax}
              step={15}
              value={goalMin}
              onChange={(e) => {
                setGoalMin(Number(e.target.value))
                setGoalSaved(false)
                setSaveError(null)
              }}
              className="w-24 cursor-pointer accent-orange-500"
            />
            <span className="min-w-[4.2rem] font-semibold tabular-nums text-white">
              {formatSignedDurationMin(goalMin, lang, { alwaysShowHours: true })}
            </span>
            {!isGoalModified && goalSaved && (
              <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10.5px] text-emerald-400">
                <Check className="h-3 w-3" />
                {t('sleepGoalSaved')}
              </span>
            )}
            {isGoalModified && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setGoalMin(configGoalMin)
                    setSaveError(null)
                  }}
                  title={`${t('sleepGoalReset')} (${formatSignedDurationMin(configGoalMin, lang, { alwaysShowHours: true })})`}
                  className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-300 transition hover:border-zinc-600 hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{t('sleepGoalReset')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveGoal()}
                  disabled={savingGoal}
                  className="inline-flex items-center gap-1 rounded-md bg-orange-500 px-2 py-0.5 text-[11px] font-semibold text-black transition hover:bg-orange-400 disabled:opacity-50"
                >
                  <Save className="h-3 w-3" />
                  <span>{savingGoal ? t('sleepGoalSaving') : t('sleepGoalSave')}</span>
                </button>
              </div>
            )}
          </div>

          {/* Stages vs Window Toggle */}
          <div className="inline-flex rounded-xl border border-zinc-800 bg-[#060608] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setMode('stages')}
              className={`rounded-lg px-2.5 py-1 font-medium transition ${
                mode === 'stages'
                  ? 'bg-orange-500 font-semibold text-black shadow'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {t('sleepModeStages')}
            </button>
            <button
              type="button"
              onClick={() => setMode('window')}
              className={`rounded-lg px-2.5 py-1 font-medium transition ${
                mode === 'window'
                  ? 'bg-orange-500 font-semibold text-black shadow'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {t('sleepModeWindow')}
            </button>
          </div>

          {/* 14 days / 30 days Window Selector */}
          <div className="inline-flex rounded-xl border border-zinc-800 bg-[#060608] p-0.5 text-xs">
            {([14, 30] as WindowDays[]).map((dVal) => (
              <button
                key={dVal}
                type="button"
                onClick={() => setDays(dVal)}
                className={`rounded-lg px-2.5 py-1 font-medium transition ${
                  days === dVal
                    ? 'bg-orange-500 font-semibold text-black shadow'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {dVal === 14 ? t('sleepWindow14d') : t('sleepWindow30d')}
              </button>
            ))}
          </div>
        </div>

        {/* Date Stepping + Ask AI */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5">
            {endDate !== undefined && canGoNext && (
              <button
                type="button"
                onClick={() => setEndDate(undefined)}
                className="rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-700"
              >
                {t('latestBtn')}
              </button>
            )}
            <button
              type="button"
              onClick={() => endStr && setEndDate(shiftIsoDate(endStr, -days))}
              disabled={!endStr}
              title={t('prevPeriod')}
              aria-label={t('prevPeriod')}
              className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-1.5 text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-35"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="w-36 whitespace-nowrap text-center font-medium tabular-nums text-zinc-200">
              {formatDateRange(startStr, endStr, lang)}
            </span>
            <button
              type="button"
              onClick={() => {
                if (!canGoNext || !endStr) return
                const nextEnd = shiftIsoDate(endStr, days)
                setEndDate(nextEnd >= maxEndStr ? undefined : nextEnd)
              }}
              disabled={!canGoNext}
              title={t('nextPeriod')}
              aria-label={t('nextPeriod')}
              className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-1.5 text-zinc-300 transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-35"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleAskAi}
            className="flex items-center gap-1.5 rounded-xl border border-orange-500/40 bg-orange-500/15 px-3 py-1.5 text-xs font-medium text-orange-200 transition hover:bg-orange-500/25"
          >
            <Sparkles className="h-3.5 w-3.5 text-orange-400" />
            <span>{t('askAiSleepRhythm')}</span>
          </button>
        </div>
      </div>

      {saveError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-300">
          {saveError}
        </div>
      )}

      {/* 4 KPI Cards */}
      <section className="grid grid-cols-1 gap-3 @[560px]/page:grid-cols-2 @[980px]/page:grid-cols-4">
        {/* 1. Cumulative Sleep Debt */}
        <div className="flex flex-col justify-between gap-1.5 rounded-2xl border border-zinc-800/90 bg-[#0e0e13] p-4">
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
            <span>{t('kpiSleepDebt')}</span>
            <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${debtBadgeClass}`}>
              {debtBadgeLabel}
            </span>
          </div>
          <div className={`text-2xl font-bold tabular-nums ${debtColorClass}`}>
            {formatSignedDurationMin(stats.cumulativeDebtMin, lang, { signed: true })}
          </div>
          <div className="text-xs text-zinc-400 tabular-nums">
            {t('debtSubtitlePrefix')} {formatNightsCount(stats.recordedNights, lang)}{' '}
            {t('debtSubtitleVsGoal')} {formatSignedDurationMin(goalMin, lang, { alwaysShowHours: true })}
          </div>
        </div>

        {/* 2. Bedtime Consistency */}
        <div className="flex flex-col justify-between gap-1.5 rounded-2xl border border-zinc-800/90 bg-[#0e0e13] p-4">
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
            <span>{t('kpiBedtimeConsistency')}</span>
            <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${consBadgeClass}`}>
              {consBadgeLabel}
            </span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums text-white">
              {formatShiftDurationMin(stats.bedtimeSdMin, lang, { plusMinus: true })}
            </span>
            {stats.consistencyScore !== null && (
              <span className="text-xs font-medium tabular-nums text-zinc-400">
                {stats.consistencyScore}/100
              </span>
            )}
          </div>
          <div className="text-xs text-zinc-400">{t('consSubtitle')}</div>
        </div>

        {/* 3. Social Jetlag */}
        <div className="flex flex-col justify-between gap-1.5 rounded-2xl border border-zinc-800/90 bg-[#0e0e13] p-4">
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
            <span>{t('kpiSocialJetlag')}</span>
            <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${jetlagBadgeClass}`}>
              {jetlagBadgeLabel}
            </span>
          </div>
          <div className="text-2xl font-bold tabular-nums text-white">
            {formatShiftDurationMin(stats.socialJetlagMin, lang, { signed: true })}
          </div>
          <div className="text-xs text-zinc-400">{t('jetlagSubtitle')}</div>
        </div>

        {/* 4. Average Duration & Efficiency */}
        <div className="flex flex-col justify-between gap-1.5 rounded-2xl border border-zinc-800/90 bg-[#0e0e13] p-4">
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
            <span>{t('kpiAvgDurationEff')}</span>
            <Clock className="h-4 w-4 shrink-0 text-sky-400" />
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-2xl font-bold tabular-nums text-white">
              {formatSignedDurationMin(stats.avgAsleepMin, lang, { alwaysShowHours: true })}
            </span>
            {stats.avgEfficiencyPct !== null && (
              <span className="text-xs font-medium tabular-nums text-emerald-400">
                {Math.round(stats.avgEfficiencyPct)}% {t('effShort')}
              </span>
            )}
          </div>
          <div className="text-xs tabular-nums text-zinc-400">
            {formatClockH(stats.avgBedH)} → {formatClockH(stats.avgWakeH)}
          </div>
        </div>
      </section>

      {/* Hero 50/50 Split: Overnight Schedule Gantt (Left) + Night Viewer (Right) */}
      <section className="grid grid-cols-1 gap-4 @[980px]/page:grid-cols-2">
        {/* Left: Compact Overnight Sleep Schedule Gantt */}
        <div className="flex min-w-0 flex-col justify-between gap-3 rounded-2xl border border-zinc-800/90 bg-[#0e0e13] p-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-white">{t('ganttTitle')}</h2>
                <p className="text-xs text-zinc-400">{t('ganttSubtitle')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-[#6366f1]" />
                  {t('stageDeep')}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-[#3b82f6]" />
                  {t('stageCore')}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-[#38bdf8]" />
                  {t('stageRem')}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-[#fb7185]" />
                  {t('stageAwake')}
                </span>
              </div>
            </div>

            {/* Averages pill strip */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-zinc-800/80 bg-[#060608] px-3 py-1.5 text-[11px] text-zinc-400 tabular-nums">
              <span>
                {t('ganttAvgBed')}: <b className="text-sky-300">{formatClockH(stats.avgBedH)}</b>
              </span>
              <span>
                {t('ganttAvgMid')}: <b className="text-violet-300">{formatClockH(stats.avgMidpointH)}</b>
              </span>
              <span>
                {t('ganttAvgWake')}: <b className="text-sky-300">{formatClockH(stats.avgWakeH)}</b>
              </span>
            </div>
          </div>

          <div className="w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="h-auto w-full min-w-[420px] select-none"
              role="img"
              aria-label={t('ganttTitle')}
            >
              {/* Vertical grid lines & hour labels */}
              {axisBounds.gridHours.map((h) => {
                const x = xForH(h)
                const showLabel = axisBounds.labelHours.includes(h)
                return (
                  <g key={h}>
                    <line
                      x1={x}
                      y1={padT}
                      x2={x}
                      y2={H - padB}
                      stroke="#2a2a32"
                      strokeOpacity={0.7}
                    />
                    {showLabel && (
                      <text x={x} y={14} textAnchor="middle" fill="#a4a4b0" fontSize={10}>
                        {formatClockH(h)}
                      </text>
                    )}
                  </g>
                )
              })}

              {/* Rows per calendar night */}
              {nights.map((n, idx) => {
                const y = padT + idx * rowH
                const barH = Math.max(8, rowH - 6)
                const by = y + (rowH - barH) / 2
                const labelText = `${formatDate(n.day, lang)} ${getWeekdayLabel(n.weekday, lang)}`

                if (!n.has_data || n.bed_h === null || n.wake_h === null) {
                  return (
                    <g key={n.day}>
                      <text x={6} y={y + rowH / 2 + 3.5} fill="#555562" fontSize={10}>
                        {labelText}
                      </text>
                      <line
                        x1={padL}
                        y1={y + rowH / 2}
                        x2={padL + plotW}
                        y2={y + rowH / 2}
                        stroke="#2a2a32"
                        strokeDasharray="3 4"
                      />
                      <text
                        x={W - 6}
                        y={y + rowH / 2 + 3.5}
                        textAnchor="end"
                        fill="#555562"
                        fontSize={10}
                      >
                        {t('ganttNoDataRow')}
                      </text>
                    </g>
                  )
                }

                const isSel = selectedNight?.day === n.day
                const x1 = xForH(n.bed_h)
                const x2 = xForH(n.wake_h)
                const bw = Math.max(5, x2 - x1)
                const deltaMin = Math.round((n.asleep_min ?? 0) - goalMin)
                const deltaColor = deltaMin >= 0 ? '#34d399' : '#fbbf24'

                return (
                  <g
                    key={n.day}
                    role="button"
                    tabIndex={0}
                    aria-label={`${labelText}: ${formatSignedDurationMin(n.asleep_min, lang, { alwaysShowHours: true })}`}
                    className="cursor-pointer outline-none"
                    onClick={() => setSelectedDay(n.day)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setSelectedDay(n.day)
                      }
                    }}
                  >
                    {isSel && (
                      <>
                        <rect
                          x={2}
                          y={y}
                          width={W - 4}
                          height={rowH}
                          rx={4}
                          fill="#14141a"
                        />
                        <rect
                          x={2}
                          y={y + 2}
                          width={2.5}
                          height={rowH - 4}
                          rx={1.25}
                          fill="#ff9f0a"
                        />
                      </>
                    )}
                    <rect x={0} y={y} width={W} height={rowH} fill="transparent" />
                    <text
                      x={8}
                      y={y + rowH / 2 + 3.5}
                      fill={n.is_weekend ? '#38bdf8' : isSel ? '#f7f7fa' : '#d6d6de'}
                      fontSize={10}
                      fontWeight={isSel ? 600 : 400}
                      pointerEvents="none"
                    >
                      {labelText}
                    </text>

                    {mode === 'window' || n.segments.length === 0 ? (
                      <rect
                        x={x1}
                        y={by}
                        width={bw}
                        height={barH}
                        rx={3}
                        fill="#3b82f6"
                        fillOpacity={0.9}
                        pointerEvents="none"
                      />
                    ) : (
                      n.segments.map((seg, sIdx) => {
                        const sx1 = xForH(seg.start_h)
                        const sx2 = xForH(seg.end_h)
                        const sw = Math.max(1, sx2 - sx1)
                        return (
                          <rect
                            key={`${n.day}-${sIdx}`}
                            x={sx1}
                            y={by}
                            width={sw}
                            height={barH}
                            fill={STAGE_COLORS[seg.stage] ?? '#818cf8'}
                            pointerEvents="none"
                          />
                        )
                      })
                    )}

                    <text
                      x={W - 6}
                      y={y + rowH / 2 + 3.5}
                      textAnchor="end"
                      fill={deltaColor}
                      fontSize={10}
                      fontWeight={500}
                      pointerEvents="none"
                    >
                      {formatSignedDurationMin(n.asleep_min, lang, { alwaysShowHours: true })} (
                      {formatDeltaMinShort(deltaMin, lang)})
                    </text>
                  </g>
                )
              })}

              {/* Avg Bed, Midpoint, Avg Wake dashed vertical lines */}
              {[
                { h: stats.avgBedH, color: '#38bdf8', label: t('ganttAvgBed') },
                { h: stats.avgMidpointH, color: '#a78bfa', label: t('ganttAvgMid') },
                { h: stats.avgWakeH, color: '#38bdf8', label: t('ganttAvgWake') },
              ].map((marker) => {
                if (marker.h === null) return null
                const mx = xForH(marker.h)
                return (
                  <g key={marker.label} pointerEvents="none">
                    <line
                      x1={mx}
                      y1={padT - 2}
                      x2={mx}
                      y2={H - padB}
                      stroke={marker.color}
                      strokeWidth={1.25}
                      strokeDasharray="3 3"
                    />
                  </g>
                )
              })}
            </svg>
          </div>
        </div>

        {/* Right: Embedded Night Viewer (Hypnogram + Stage Breakdown + Recovery) */}
        <div className="flex min-w-0 flex-col justify-between gap-3.5 rounded-2xl border border-zinc-800/90 bg-[#0e0e13] p-4">
          {selectedNight ? (
            <>
              {/* Night Viewer Header */}
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-zinc-800/80 pb-3">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                    {t('nightViewerTitle')}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-baseline gap-2">
                    <h2 className="text-base font-semibold text-white">
                      {formatDate(selectedNight.day, lang)}
                    </h2>
                    <span className="text-xs text-zinc-400">
                      {getFullWeekdayLabel(selectedNight.weekday, lang)}
                    </span>
                    <span className="text-xs tabular-nums text-zinc-300">
                      {formatClockH(selectedNight.bed_h)} → {formatClockH(selectedNight.wake_h)}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
                  {(() => {
                    const delta = Math.round((selectedNight.asleep_min ?? 0) - goalMin)
                    return (
                      <span className="rounded-lg border border-zinc-800 bg-[#060608] px-2.5 py-1 font-medium text-zinc-100">
                        {formatSignedDurationMin(selectedNight.asleep_min, lang, {
                          alwaysShowHours: true,
                        })}{' '}
                        <span className={delta >= 0 ? 'text-emerald-400' : 'text-amber-400'}>
                          ({formatDeltaMinShort(delta, lang)} {t('inspectorVsGoal')})
                        </span>
                      </span>
                    )
                  })()}
                  {selectedNight.efficiency_pct !== null && (
                    <span className="rounded-lg border border-zinc-800 bg-[#060608] px-2 py-1 text-emerald-400">
                      {Math.round(selectedNight.efficiency_pct)}% {t('effShort')}
                    </span>
                  )}
                  {selectedNight.sleep_score !== null && (
                    <span className="rounded-lg border border-zinc-800 bg-[#060608] px-2 py-1 text-indigo-300">
                      {t('scoreLabel')} {Math.round(selectedNight.sleep_score)}%
                    </span>
                  )}
                </div>
              </div>

              {/* Embedded Hypnogram */}
              <div className="rounded-xl border border-zinc-800/80 bg-[#060608] px-2 py-2">
                {hypnogramOption ? (
                  <EChartBox option={hypnogramOption} height={188} />
                ) : (
                  <div className="flex h-[188px] items-center justify-center text-xs text-zinc-500">
                    {t('nightViewerNoStages')}
                  </div>
                )}
              </div>

              {/* Stage Breakdown (2x2) */}
              <div className="grid grid-cols-2 gap-2.5">
                {stageBreakdownRows.map((st) => {
                  const widthPct = st.pct !== null ? Math.min(100, Math.max(0, st.pct)) : 0
                  return (
                    <div
                      key={st.key}
                      className="rounded-xl border border-zinc-800/80 bg-[#060608] px-3 py-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 text-zinc-300">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: st.color }}
                          />
                          <span>{st.label}</span>
                        </span>
                        <span className="font-semibold tabular-nums text-white">
                          {formatSignedDurationMin(st.minutes, lang)}
                          {st.pct !== null && (
                            <span className="ml-1 font-normal text-zinc-400">({st.pct}%)</span>
                          )}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-zinc-800/90">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{ width: `${widthPct}%`, backgroundColor: st.color }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Next-Morning Recovery Strip */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-zinc-800/80 bg-[#060608] px-3 py-2">
                  <div className="text-[11px] text-zinc-400">{t('nightViewerHrv')}</div>
                  <div className="mt-0.5 text-sm font-semibold tabular-nums text-sky-300">
                    {selectedNight.hrv_ms !== null
                      ? `${selectedNight.hrv_ms} ${formatUnit('ms', lang)}`
                      : '—'}
                  </div>
                </div>
                <div className="rounded-xl border border-zinc-800/80 bg-[#060608] px-3 py-2">
                  <div className="text-[11px] text-zinc-400">{t('nightViewerRhr')}</div>
                  <div className="mt-0.5 text-sm font-semibold tabular-nums text-rose-300">
                    {selectedNight.rhr_bpm !== null
                      ? `${Math.round(selectedNight.rhr_bpm)} ${formatUnit('bpm', lang)}`
                      : '—'}
                  </div>
                </div>
                <div className="rounded-xl border border-zinc-800/80 bg-[#060608] px-3 py-2">
                  <div className="text-[11px] text-zinc-400">{t('nightViewerRecovery')}</div>
                  <div className="mt-0.5 text-sm font-semibold tabular-nums text-emerald-300">
                    {selectedNight.recovery_score !== null
                      ? `${Math.round(selectedNight.recovery_score)}%`
                      : '—'}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="flex h-full min-h-[300px] items-center justify-center text-xs text-zinc-500">
              {t('noDataRange')}
            </div>
          )}
        </div>
      </section>

      {/* Bottom 2-Column Analytics */}
      <section className="grid grid-cols-1 gap-4 @[980px]/page:grid-cols-2">
        {/* Cumulative Sleep Debt Curve (ECharts) */}
        <div className="flex min-w-0 flex-col gap-3 rounded-2xl border border-zinc-800/90 bg-[#0e0e13] p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">{t('debtCurveTitle')}</h2>
              <p className="text-xs text-zinc-400">{t('debtCurveSubtitle')}</p>
            </div>
            <span className={`text-xs font-semibold tabular-nums ${debtColorClass}`}>
              {formatSignedDurationMin(stats.cumulativeDebtMin, lang, { signed: true })}
            </span>
          </div>

          {debtChartOption ? (
            <EChartBox option={debtChartOption} height={220} />
          ) : (
            <div className="flex h-[220px] items-center justify-center text-xs text-zinc-500">
              {t('noDataRange')}
            </div>
          )}
        </div>

        {/* Weekday vs Weekend Rhythm */}
        <div className="flex min-w-0 flex-col justify-between gap-4 rounded-2xl border border-zinc-800/90 bg-[#0e0e13] p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">{t('rhythmCompareTitle')}</h2>
              <p className="text-xs text-zinc-400">{t('rhythmCompareSubtitle')}</p>
            </div>
            <span
              className={`text-xs font-semibold tabular-nums ${
                stats.jetlagLevel === 'aligned'
                  ? 'text-emerald-400'
                  : stats.jetlagLevel === 'shifted'
                    ? 'text-amber-400'
                    : 'text-zinc-400'
              }`}
            >
              {stats.socialJetlagMin !== null
                ? `${t('rhythmMidpointShift')}: ${formatShiftDurationMin(stats.socialJetlagMin, lang, { signed: true })}`
                : '—'}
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
                    <span className="font-medium text-zinc-100">{row.label}</span>
                    <span className="tabular-nums text-zinc-400">
                      {bed !== null && wake !== null
                        ? `${formatClockH(bed)} → ${formatClockH(wake)} · `
                        : ''}
                      <b className="text-zinc-100">
                        {formatSignedDurationMin(dur, lang, { alwaysShowHours: true })}
                      </b>
                    </span>
                  </div>
                  <div className="relative h-5 w-full overflow-hidden rounded-md border border-zinc-800 bg-[#060608]">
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
                  <div className="relative h-5 w-full">
                    {midPct !== null ? (
                      <>
                        <div
                          className="absolute top-0 h-1.5 w-px bg-orange-400/70"
                          style={{ left: `${midPct.toFixed(1)}%` }}
                        />
                        <div
                          className="absolute top-1 -translate-x-1/2 whitespace-nowrap text-xs tabular-nums text-zinc-400"
                          style={{ left: `${clampedLabelPct.toFixed(1)}%` }}
                        >
                          {t('rhythmMidpoint')}:{' '}
                          <b className="text-zinc-200">{formatClockH(mid)}</b>
                        </div>
                      </>
                    ) : (
                      <div className="text-xs tabular-nums text-zinc-500">
                        {t('rhythmMidpoint')}: —
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          <div className="rounded-xl border border-zinc-800 bg-[#060608] p-3 text-xs leading-relaxed text-zinc-400">
            <span className="font-semibold text-zinc-200">{t('rhythmInsightLabel')} </span>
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
