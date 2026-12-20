import { CalendarRange, Gauge, HeartPulse, Moon, Scale, Wind } from 'lucide-react'
import { Sparkline } from '../../../components/MetricChart'
import { formatDate, formatDurationHM } from '../../../utils/format'
import { formatNightsCount } from '../../../utils/sleepRhythm'
import { formatDebtHM } from '../helpers'
import { RecentJournalWidget } from './RecentJournalWidget'
import type { SummaryWidgetContext, SummaryWidgetRenderResult } from './types'

export type ExtraWidgetId =
  | 'sleep_rhythm'
  | 'vo2max'
  | 'blood_pressure'
  | 'body_weight'
  | 'recent_journal'
  | 'training_plan'
  | 'effort_cost'

export function renderExtraWidget(
  id: ExtraWidgetId,
  ctx: SummaryWidgetContext,
): SummaryWidgetRenderResult {
  const { data, lang, t, isLight, onSelectMetric, onOpenSleepRhythm, onOpenJournal, onOpenPlan } = ctx
  const widgets = data.widgets
  const mUnit = lang === 'ru' ? 'м' : 'm'

  switch (id) {
    case 'sleep_rhythm': {
      const sr = widgets?.sleep_rhythm
      const debtColor =
        sr && sr.debt_min > 120
          ? 'border-rose-500/50 text-rose-300'
          : sr && sr.debt_min > 60
            ? 'border-amber-500/50 text-amber-300'
            : 'border-emerald-500/50 text-emerald-300'
      return {
        onClick: onOpenSleepRhythm,
        hoverCls: 'hover:border-indigo-500/40',
        body: (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                <Moon className="h-4 w-4 shrink-0 text-indigo-400" />
                <span>{t('wTitleSleepRhythm')}</span>
              </span>
              {sr && (
                <span className={`whitespace-nowrap rounded border bg-surface-canvas px-2 py-0.5 text-[10.5px] font-medium tabular-nums ${debtColor}`}>
                  {t('wDebtLabel')}: {formatDebtHM(sr.debt_min, lang)}
                </span>
              )}
            </div>
            {sr ? (
              <>
                <div className="my-2 grid grid-cols-1 gap-2.5 @[280px]/card:grid-cols-2">
                  <div className="min-w-0 rounded-xl border border-zinc-800 bg-surface-canvas p-3">
                    <div className="text-[10.5px] text-zinc-400">
                      {t('wAvgLabel')} ({lang === 'ru' ? '14 дней' : '14d'})
                    </div>
                    <div className="mt-1 text-[clamp(1.05rem,5.5cqi,1.25rem)] font-bold tabular-nums text-white">
                      {formatDurationHM(sr.avg_duration_min, lang)}
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-zinc-500">
                      {t('goalPrefix')} {formatDurationHM(sr.goal_min, lang)}
                    </div>
                  </div>
                  <div className="min-w-0 rounded-xl border border-zinc-800 bg-surface-canvas p-3">
                    <div className="text-[10.5px] text-zinc-400">{t('wBedtimeSdLabel')}</div>
                    <div className="mt-1 text-[clamp(1.05rem,5.5cqi,1.25rem)] font-bold tabular-nums text-indigo-300">
                      {sr.bedtime_sd_min !== null ? `±${sr.bedtime_sd_min.toFixed(0)}${mUnit}` : '-'}
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-zinc-500">
                      {formatNightsCount(sr.nights, lang)}
                    </div>
                  </div>
                </div>
                <div className="text-[11px] text-zinc-400">
                  {t('wDescSleepRhythm')}
                </div>
              </>
            ) : (
              <div className="py-6 text-xs text-zinc-500">{t('sumNoDataShort')}</div>
            )}
          </>
        ),
      }
    }
    case 'vo2max': {
      const v = widgets?.vo2max
      return {
        onClick: () => onSelectMetric('vo2-max'),
        hoverCls: 'hover:border-sky-500/40',
        body: (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                <Wind className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                <span>{t('wTitleVo2max')}</span>
              </span>
              {v?.delta_90d !== null && v?.delta_90d !== undefined && (
                <span className={`text-[11px] tabular-nums ${v.delta_90d >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {v.delta_90d >= 0 ? '+' : ''}
                  {v.delta_90d.toFixed(1)} (90d)
                </span>
              )}
            </div>
            {v ? (
              <>
                <div className="mt-2 text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                  {v.value.toFixed(1)}{' '}
                  <span className="text-xs font-normal text-zinc-400">ml/kg/min</span>
                </div>
                <div className="mt-2">
                  <Sparkline data={v.sparkline} color={isLight ? '#0284c7' : '#38bdf8'} />
                </div>
              </>
            ) : (
              <div className="py-4 text-xs text-zinc-500">{t('sumNoDataShort')}</div>
            )}
          </>
        ),
      }
    }
    case 'blood_pressure': {
      const bp = widgets?.blood_pressure
      return {
        onClick: () => onSelectMetric('blood-pressure'),
        hoverCls: 'hover:border-rose-500/40',
        body: (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                <HeartPulse className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span>{t('wTitleBp')}</span>
              </span>
              {bp && (
                <span className="text-[11px] text-zinc-400">{formatDate(bp.day, lang)}</span>
              )}
            </div>
            {bp ? (
              <>
                <div className="mt-2 text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                  {bp.sys.toFixed(0)} / {bp.dia.toFixed(0)}{' '}
                  <span className="text-xs font-normal text-zinc-400">{lang === 'ru' ? 'мм' : 'mmHg'}</span>
                </div>
                <div className="mt-1 text-[11px] tabular-nums text-zinc-400">
                  {t('wAvgLabel')} 30d: {bp.avg_sys_30d.toFixed(0)} / {bp.avg_dia_30d.toFixed(0)}
                </div>
              </>
            ) : (
              <div className="py-4 text-xs text-zinc-500">{t('sumNoDataShort')}</div>
            )}
          </>
        ),
      }
    }
    case 'body_weight': {
      const bw = widgets?.body_weight
      return {
        onClick: () => onSelectMetric('body-mass'),
        hoverCls: 'hover:border-emerald-500/40',
        body: (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                <Scale className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>{t('wTitleWeight')}</span>
              </span>
              {bw?.delta_30d !== null && bw?.delta_30d !== undefined && (
                <span className="text-[11px] tabular-nums text-zinc-400">
                  {bw.delta_30d >= 0 ? '+' : ''}
                  {bw.delta_30d.toFixed(1)} kg (30d)
                </span>
              )}
            </div>
            {bw ? (
              <>
                <div className="mt-2 text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                  {bw.value.toFixed(1)}{' '}
                  <span className="text-xs font-normal text-zinc-400">kg</span>
                </div>
                <div className="mt-2">
                  <Sparkline data={bw.sparkline} color={isLight ? '#059669' : '#34d399'} />
                </div>
              </>
            ) : (
              <div className="py-4 text-xs text-zinc-500">{t('sumNoDataShort')}</div>
            )}
          </>
        ),
      }
    }
    case 'recent_journal': {
      return {
        onClick: onOpenJournal,
        hoverCls: 'hover:border-orange-500/40',
        interactive: true,
        body: <RecentJournalWidget data={data} editing={ctx.editing} />,
      }
    }
    case 'training_plan': {
      const p = widgets?.training_plan
      return {
        onClick: onOpenPlan,
        hoverCls: 'hover:border-orange-500/40',
        body: (
          <div>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                <CalendarRange className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                <span>{t('wTitlePlan')}</span>
              </span>
              {p && (
                <span className="text-[11px] tabular-nums text-orange-300">
                  {p.planned_count} {t('wPlannedCount')}
                </span>
              )}
            </div>
            {p && p.upcoming.length > 0 ? (
              <div className="mt-2.5 space-y-1.5">
                {p.upcoming.map((s, idx) => (
                  <div
                    key={`${s.day}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-surface-canvas px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="min-w-0 truncate font-medium text-zinc-200">
                      {formatDate(s.day, lang)} · {s.title || s.sport}
                    </div>
                    {s.duration_min ? (
                      <span className="shrink-0 tabular-nums text-zinc-400">
                        {s.duration_min}{mUnit}
                      </span>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-4 text-xs text-zinc-500">{t('wUpcomingEmpty')}</div>
            )}
          </div>
        ),
      }
    }
    case 'effort_cost': {
      const ec = widgets?.effort_cost
      const hoverCls =
        ec?.status === 'elevated'
          ? 'hover:border-amber-500/40'
          : ec?.status === 'easy'
            ? 'hover:border-emerald-500/40'
            : 'hover:border-violet-500/40'
      const statusMeta = !ec
        ? null
        : ec.status === 'elevated'
          ? { dot: 'bg-amber-400', text: t('wEffortStatusElevated'), deltaCls: 'text-amber-300', spark: isLight ? '#d97706' : '#fbbf24' }
          : ec.status === 'easy'
            ? { dot: 'bg-emerald-400', text: t('wEffortStatusEasy'), deltaCls: 'text-emerald-400', spark: isLight ? '#059669' : '#34d399' }
            : ec.status === 'normal'
              ? { dot: 'bg-sky-400', text: t('wEffortStatusNormal'), deltaCls: 'text-zinc-300', spark: isLight ? '#7c3aed' : '#a78bfa' }
              : ec.status === 'insufficient_baseline'
                ? { dot: 'bg-zinc-500', text: t('wEffortStatusBuilding'), deltaCls: 'text-zinc-400', spark: isLight ? '#7c3aed' : '#a78bfa' }
                : { dot: 'bg-zinc-500', text: t('wEffortStatusNoRecent'), deltaCls: 'text-zinc-400', spark: isLight ? '#7c3aed' : '#a78bfa' }

      return {
        onClick: () => onSelectMetric('workouts-efficiency'),
        hoverCls,
        body: (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-zinc-300">
                <Gauge className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>{t('wTitleEffortCost')}</span>
              </span>
              {statusMeta && (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${statusMeta.dot}`} />
                  <span>{statusMeta.text}</span>
                </span>
              )}
            </div>
            {ec && statusMeta ? (
              <>
                <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                  <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                    {(ec.recent_avg !== null ? ec.recent_avg : ec.baseline_60d).toFixed(2)}{' '}
                    <span className="text-xs font-normal text-zinc-400">sRPE/TRIMP</span>
                  </span>
                  {ec.delta_pct !== null && (
                    <span className={`text-[11px] font-medium tabular-nums ${statusMeta.deltaCls}`}>
                      {ec.delta_pct >= 0 ? '+' : ''}
                      {ec.delta_pct.toFixed(1)}%
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-[11px] tabular-nums text-zinc-400">
                  {t('base60d')}: {ec.baseline_60d.toFixed(2)}
                  {ec.workouts_14d > 0 && (
                    <>
                      {' '}· {ec.workouts_14d} {t('wEffortWorkoutsShort')} (14d)
                      {ec.avg_effort_14d !== null && (
                        <> · {t('wEffortRpeAvg')} {ec.avg_effort_14d.toFixed(1)}</>
                      )}
                    </>
                  )}
                </div>
                <div className="mt-2">
                  <Sparkline data={ec.sparkline} color={statusMeta.spark} />
                </div>
              </>
            ) : (
              <div className="py-4 text-xs leading-relaxed text-zinc-500">
                {t('wEffortEmptyHint')}
              </div>
            )}
          </>
        ),
      }
    }
  }
}
