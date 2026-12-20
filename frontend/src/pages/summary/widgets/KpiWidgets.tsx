import { Footprints, Heart, Moon, Thermometer, TrendingUp } from 'lucide-react'
import { Sparkline } from '../../../components/MetricChart'
import { formatDurationHM, formatUnit } from '../../../utils/format'
import { parseStatusDot } from '../helpers'
import type { SummaryWidgetContext, SummaryWidgetRenderResult } from './types'

export type KpiWidgetId = 'hrv' | 'rhr' | 'sleep' | 'acwr' | 'vitals' | 'steps'

export function renderKpiWidget(
  id: KpiWidgetId,
  ctx: SummaryWidgetContext,
): SummaryWidgetRenderResult {
  const { data, lang, t, isLight, onSelectMetric } = ctx
  const kpis = data.kpis!

  switch (id) {
    case 'hrv':
      return {
        onClick: () => onSelectMetric('hrv'),
        hoverCls: 'hover:border-sky-500/40',
        body: (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                <Heart className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span>{t('overnightHrv')}</span>
              </span>
              <span className="text-right text-[11px] text-zinc-400">
                {t('base60d')}: {kpis.hrv.baseline?.toFixed(1) ?? '-'} {formatUnit('ms', lang)}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
              <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                {kpis.hrv.value?.toFixed(1) ?? '-'}{' '}
                <span className="text-xs font-normal text-zinc-400">{formatUnit('ms', lang)}</span>
              </span>
              {kpis.hrv.z_score !== null && kpis.hrv.z_score !== undefined && (
                <span className="text-[11px] text-sky-300">
                  7d z {kpis.hrv.z_score >= 0 ? '+' : ''}
                  {kpis.hrv.z_score.toFixed(2)} · CV {kpis.hrv.cv_7d?.toFixed(1) ?? '-'}%
                </span>
              )}
            </div>
            <div className="mt-2">
              <Sparkline data={kpis.hrv.sparkline} color={isLight ? '#0284c7' : '#38bdf8'} />
            </div>
          </>
        ),
      }
    case 'rhr':
      return {
        onClick: () => onSelectMetric('resting-heart-rate'),
        hoverCls: 'hover:border-rose-500/40',
        body: (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                <Heart className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                <span>{t('restingHeartRate')}</span>
              </span>
              <span className="text-right text-[11px] text-zinc-400">
                {t('base30d')}: {kpis.rhr.baseline?.toFixed(1) ?? '-'} {formatUnit('bpm', lang)}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
              <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                {kpis.rhr.value?.toFixed(0) ?? '-'}{' '}
                <span className="text-xs font-normal text-zinc-400">{formatUnit('bpm', lang)}</span>
              </span>
            </div>
            <div className="mt-2">
              <Sparkline data={kpis.rhr.sparkline} color={isLight ? '#e11d48' : '#fb7185'} />
            </div>
          </>
        ),
      }
    case 'sleep':
      return {
        onClick: () => onSelectMetric('sleep'),
        hoverCls: 'hover:border-indigo-500/40',
        body: (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                <Moon className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                <span>{t('sleepArchitecture')}</span>
              </span>
              <span className="text-right text-[11px] text-indigo-300">
                {t('scoreLabel')} {kpis.sleep.score?.toFixed(0) ?? '-'}% · {t('effLabel')}{' '}
                {kpis.sleep.efficiency?.toFixed(0) ?? '-'}%
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
              <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                {formatDurationHM(kpis.sleep.total_min, lang)}
              </span>
              <span className="text-[11px] text-zinc-400">
                {t('deepLabel')} {formatDurationHM(kpis.sleep.deep_min, lang)} · {t('remLabel')}{' '}
                {formatDurationHM(kpis.sleep.rem_min, lang)}
              </span>
            </div>
            <div className="mt-2">
              <Sparkline data={kpis.sleep.sparkline} color={isLight ? '#4f46e5' : '#818cf8'} />
            </div>
          </>
        ),
      }
    case 'acwr':
      return {
        onClick: () => onSelectMetric('workload-ratio-acwr'),
        hoverCls: 'hover:border-violet-500/40',
        body: (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                <TrendingUp className="h-3.5 w-3.5 shrink-0 text-violet-400" />
                <span>{t('fitnessFatigueAcwr')}</span>
              </span>
              {kpis.load.acwr_risk ? (
                (() => {
                  const { dotClass, text } = parseStatusDot(kpis.load.acwr_risk)
                  return (
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                      <span>{text}</span>
                    </span>
                  )
                })()
              ) : (
                <span className="text-[11px] text-zinc-300">-</span>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
              <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                {kpis.load.acwr?.toFixed(2) ?? '-'}{' '}
                <span className="text-xs font-normal text-zinc-400">ACWR</span>
              </span>
              <span className="text-[11px] tabular-nums text-zinc-400">
                CTL {kpis.load.ctl?.toFixed(1) ?? '-'} · ATL {kpis.load.atl?.toFixed(1) ?? '-'} · TSB{' '}
                {kpis.load.tsb !== null && kpis.load.tsb !== undefined
                  ? `${kpis.load.tsb >= 0 ? '+' : ''}${kpis.load.tsb.toFixed(1)}`
                  : '-'}
              </span>
            </div>
            <div className="mt-2">
              <Sparkline data={kpis.load.sparkline} color={isLight ? '#7c3aed' : '#a78bfa'} />
            </div>
          </>
        ),
      }
    case 'vitals':
      return {
        onClick: () => onSelectMetric('wrist-temperature'),
        hoverCls: 'hover:border-emerald-500/40',
        body: (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                <Thermometer className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>{t('appleVitalsGait')}</span>
              </span>
              <span className="text-[11px] text-zinc-400">{t('illnessBiomech')}</span>
            </div>
            <div className="mt-3 grid flex-1 grid-cols-1 gap-2 text-center @[240px]/card:grid-cols-3">
              <div className="flex min-w-0 flex-col justify-center gap-1 rounded-lg bg-zinc-900/70 p-2">
                <div className="text-[10px] text-zinc-400">{t('wristTemp')}</div>
                <div
                  className={`text-[clamp(0.75rem,3.6cqi,0.875rem)] font-bold tabular-nums ${
                    kpis.vitals.temp_spike ? 'text-rose-400' : 'text-white'
                  }`}
                >
                  {kpis.vitals.wrist_temp_delta !== null && kpis.vitals.wrist_temp_delta !== undefined
                    ? `${kpis.vitals.wrist_temp_delta >= 0 ? '+' : ''}${kpis.vitals.wrist_temp_delta.toFixed(2)}°C`
                    : '-'}
                </div>
              </div>
              <div className="flex min-w-0 flex-col justify-center gap-1 rounded-lg bg-zinc-900/70 p-2">
                <div className="text-[10px] text-zinc-400">{t('respRate')}</div>
                <div
                  className={`text-[clamp(0.75rem,3.6cqi,0.875rem)] font-bold tabular-nums ${
                    kpis.vitals.rr_spike ? 'text-amber-400' : 'text-white'
                  }`}
                >
                  {kpis.vitals.rr_avg?.toFixed(1) ?? '-'}
                </div>
              </div>
              <div className="flex min-w-0 flex-col justify-center gap-1 rounded-lg bg-zinc-900/70 p-2">
                <div className="text-[10px] text-zinc-400">{t('asymmetry7d')}</div>
                <div className="text-[clamp(0.75rem,3.6cqi,0.875rem)] font-bold tabular-nums text-white">
                  {kpis.vitals.asymmetry_7d !== null && kpis.vitals.asymmetry_7d !== undefined
                    ? `${kpis.vitals.asymmetry_7d.toFixed(2)}%`
                    : '-'}
                </div>
              </div>
            </div>
          </>
        ),
      }
    case 'steps':
      return {
        onClick: () => onSelectMetric('steps'),
        hoverCls: 'hover:border-amber-500/40',
        body: (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                <Footprints className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>{t('dailyStepsDedup')}</span>
              </span>
              <span className="text-[11px] text-zinc-400">
                {t('activeLabel')}: {kpis.activity.active_energy?.toFixed(0) ?? '-'} {formatUnit('kcal', lang)}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
              <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                {kpis.activity.steps !== null && kpis.activity.steps !== undefined
                  ? kpis.activity.steps.toLocaleString()
                  : '-'}
              </span>
            </div>
            <div className="mt-2">
              <Sparkline data={kpis.activity.sparkline} color={isLight ? '#d97706' : '#f59e0b'} />
            </div>
          </>
        ),
      }
  }
}
