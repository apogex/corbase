import { CalendarRange, Gauge, HeartPulse, Moon, Scale, Wind } from 'lucide-react'
import { Sparkline } from '../../../components/MetricChart'
import { SPARKLINE_Y_SCALES } from '../../../utils/chartScale'
import { formatDate, formatDurationHM, formatSessionsCount, formatUnit } from '../../../utils/format'
import { localTodayIso } from '../../../utils/quickCheckin'
import { formatNightsCount, formatSignedDurationMin } from '../../../utils/sleepRhythm'
import { KM_TO_MI, convertValue, getConversionSpec, transformYScale } from '../../../utils/units'
import {
  classifyBloodPressure,
  formatDebtHM,
  formatMinutesClock,
  openSummaryExtraMetric,
  type SummaryBadgeTone,
} from '../helpers'
import { RecentJournalWidget } from './RecentJournalWidget'
import { SummaryBadge } from './SummaryBadge'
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
  const { data, lang, t, isLight, units, onSelectMetric, onOpenSleepRhythm, onOpenJournal, onOpenPlan } = ctx
  const widgets = data.widgets
  const mUnit = lang === 'ru' ? 'м' : 'm'

  switch (id) {
    case 'sleep_rhythm': {
      const sr = widgets?.sleep_rhythm
      const debtTone: SummaryBadgeTone =
        sr && sr.debt_min > 120
          ? 'danger'
          : sr && sr.debt_min > 60
            ? 'caution'
            : 'positive'
      return {
        onClick: onOpenSleepRhythm,
        hoverCls: 'hover:border-indigo-500/40',
        body: (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-body">
                <Moon className="h-4 w-4 shrink-0 text-indigo-400" />
                <span className="truncate">{t('wTitleSleepRhythm')}</span>
              </span>
              {sr && (
                <SummaryBadge tone={debtTone}>
                  {t('wDebtLabel')}: {formatDebtHM(sr.debt_min, lang)}
                </SummaryBadge>
              )}
            </div>
            {sr ? (
              <>
                <div className="my-2 grid grid-cols-1 gap-2.5 @[280px]/card:grid-cols-2">
                  <div className="min-w-0 rounded-xl border border-subtle bg-surface-canvas p-3">
                    <div className="text-[11px] text-secondary">
                      {t('wAvgLabel')} ({lang === 'ru' ? '14 дней' : '14 days'})
                    </div>
                    <div className="mt-1 text-[clamp(1.05rem,5.5cqi,1.25rem)] font-bold tabular-nums text-primary">
                      {formatDurationHM(sr.avg_duration_min, lang)}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted">
                      {t('goalPrefix')} {formatDurationHM(sr.goal_min, lang)}
                    </div>
                  </div>
                  <div className="min-w-0 rounded-xl border border-subtle bg-surface-canvas p-3">
                    <div className="text-[11px] text-secondary">{t('wBedtimeSdLabel')}</div>
                    <div className="mt-1 text-[clamp(1.05rem,5.5cqi,1.25rem)] font-bold tabular-nums text-indigo-300">
                      {sr.bedtime_sd_min !== null ? `±${sr.bedtime_sd_min.toFixed(0)}${mUnit}` : '-'}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted">
                      {formatNightsCount(sr.nights, lang)}
                    </div>
                  </div>
                </div>
                <div className="text-[11px] tabular-nums text-secondary">
                  {(() => {
                    const bedStr = formatMinutesClock(sr.avg_bedtime_min)
                    const wakeStr = formatMinutesClock(sr.avg_wake_min)
                    const hasJetlag = sr.social_jetlag_min !== null && sr.social_jetlag_min !== undefined
                    const parts: string[] = []
                    if (bedStr && wakeStr) {
                      parts.push(`${t('sleepRhythmAvgWindow')} ${bedStr} → ${wakeStr}`)
                    }
                    if (hasJetlag) {
                      parts.push(
                        `${t('sleepRhythmSocialJetlag')} ${Math.abs(sr.social_jetlag_min!)}${mUnit}`,
                      )
                    }
                    if ((sr.nap_min_14d ?? 0) > 0) {
                      parts.push(
                        `${t('sleepNapPluralLabel')} +${formatSignedDurationMin(sr.nap_min_14d, lang)}`,
                      )
                    }
                    return parts.length > 0 ? parts.join(' · ') : t('wDescSleepRhythm')
                  })()}
                </div>
              </>
            ) : (
              <div className="py-6 text-xs text-muted">{t('sumNoDataShort')}</div>
            )}
          </>
        ),
      }
    }
    case 'vo2max': {
      const v = widgets?.vo2max
      const vo2Tone: SummaryBadgeTone =
        v?.delta_90d !== null && v?.delta_90d !== undefined
          ? v.delta_90d > 0
            ? 'positive'
            : v.delta_90d < 0
              ? 'danger'
              : 'neutral'
          : 'neutral'
      return {
        onClick: () => openSummaryExtraMetric('vo2max', onSelectMetric),
        hoverCls: 'hover:border-sky-500/40',
        body: (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-body-muted">
                <Wind className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                <span className="truncate">{t('wTitleVo2max')}</span>
              </span>
              {v?.delta_90d !== null && v?.delta_90d !== undefined && (
                <SummaryBadge tone={vo2Tone}>
                  {v.delta_90d > 0 ? '+' : ''}
                  {v.delta_90d.toFixed(1)} · 90d
                </SummaryBadge>
              )}
            </div>
            {v ? (
              <>
                <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold leading-tight tabular-nums text-primary">
                    {v.value.toFixed(1)}{' '}
                    <span className="text-xs font-normal text-secondary">
                      {formatUnit('mL/kg·min', lang)}
                    </span>
                  </span>
                  <span className="text-right text-[11px] tabular-nums text-secondary">
                    {formatDate(v.day, lang)}
                  </span>
                </div>
                <div className="mt-1 min-h-[16px]" aria-hidden="true" />
                <div className="mt-2">
                  <Sparkline data={v.sparkline} color={isLight ? '#0284c7' : '#38bdf8'} scale={SPARKLINE_Y_SCALES.vo2max} />
                </div>
              </>
            ) : (
              <div className="py-4 text-xs text-muted">{t('sumNoDataShort')}</div>
            )}
          </>
        ),
      }
    }
    case 'blood_pressure': {
      const bp = widgets?.blood_pressure
      const bpCat = bp ? classifyBloodPressure(bp.sys, bp.dia) : null
      const pulsePressure = bp ? Math.round(bp.sys - bp.dia) : null
      return {
        onClick: () => openSummaryExtraMetric('blood_pressure', onSelectMetric),
        hoverCls: 'hover:border-rose-500/40',
        body: (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-body-muted">
                <HeartPulse className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span className="truncate">{t('wTitleBp')}</span>
              </span>
              {bpCat && <SummaryBadge tone={bpCat.tone}>{t(bpCat.key)}</SummaryBadge>}
            </div>
            {bp ? (
              <>
                <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold leading-tight tabular-nums text-primary">
                    {bp.sys.toFixed(0)} / {bp.dia.toFixed(0)}{' '}
                    <span className="text-xs font-normal text-secondary">
                      {formatUnit('mmHg', lang)}
                    </span>
                  </span>
                  <span className="text-right text-[11px] tabular-nums text-secondary">
                    {formatDate(bp.day, lang)}
                  </span>
                </div>
                <div className="mt-1 min-h-[16px] text-[11px] tabular-nums text-secondary">
                  {t('wAvgLabel')} ({lang === 'ru' ? '30 дней' : '30 days'}): {bp.avg_sys_30d.toFixed(0)}/{bp.avg_dia_30d.toFixed(0)}
                  {pulsePressure !== null && pulsePressure > 0
                    ? ` · ${t('bpPulsePressureShort')} ${pulsePressure}`
                    : ''}
                </div>
              </>
            ) : (
              <div className="py-4 text-xs text-muted">{t('sumNoDataShort')}</div>
            )}
          </>
        ),
      }
    }
    case 'body_weight': {
      const bw = widgets?.body_weight
      const wSpec = getConversionSpec('weight', 'kg', units.weight)
      const wScale = transformYScale(SPARKLINE_Y_SCALES.body_weight, wSpec)
      const wSparkline = bw
        ? bw.sparkline.map((pt) => ({
            day: pt.day,
            value: convertValue(pt.value, wSpec) ?? pt.value,
          }))
        : []
      const deltaLabel =
        bw?.delta_30d !== null && bw?.delta_30d !== undefined
          ? wSpec
            ? `${wSpec.formatValue(bw.delta_30d, lang, { signed: true })} · ${lang === 'ru' ? '30 дней' : '30 days'}`
            : `${bw.delta_30d >= 0 ? '+' : ''}${bw.delta_30d.toFixed(1)} ${formatUnit('kg', lang)} · ${lang === 'ru' ? '30 дней' : '30 days'}`
          : null
      return {
        onClick: () => openSummaryExtraMetric('body_weight', onSelectMetric),
        hoverCls: 'hover:border-emerald-500/40',
        body: (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-body-muted">
                <Scale className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span className="truncate">{t('wTitleWeight')}</span>
              </span>
              {deltaLabel && <SummaryBadge tone="neutral">{deltaLabel}</SummaryBadge>}
            </div>
            {bw ? (
              <>
                <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold leading-tight tabular-nums text-primary">
                    {units.weight === 'st' && wSpec ? (
                      wSpec.formatValue(bw.value, lang)
                    ) : (
                      <>
                        {(convertValue(bw.value, wSpec) ?? bw.value).toFixed(1)}{' '}
                        <span className="text-xs font-normal text-secondary">
                          {formatUnit(units.weight, lang)}
                        </span>
                      </>
                    )}
                  </span>
                  <span className="text-right text-[11px] tabular-nums text-secondary">
                    {formatDate(bw.day, lang)}
                  </span>
                </div>
                <div className="mt-1 min-h-[16px]" aria-hidden="true" />
                <div className="mt-2">
                  <Sparkline data={wSparkline} color={isLight ? '#059669' : '#34d399'} scale={wScale} />
                </div>
              </>
            ) : (
              <div className="py-4 text-xs text-muted">{t('sumNoDataShort')}</div>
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
      const todayIso = localTodayIso()
      return {
        onClick: onOpenPlan,
        hoverCls: 'hover:border-orange-500/40',
        body: (
          <div>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-body-muted">
                <CalendarRange className="h-3.5 w-3.5 shrink-0 text-orange-400" />
                <span className="truncate">{t('wTitlePlan')}</span>
              </span>
              {p && (
                <SummaryBadge tone={p.planned_count > 0 ? 'info' : 'neutral'}>
                  {p.planned_count} {t('wPlannedCount')}
                </SummaryBadge>
              )}
            </div>
            {p && p.upcoming.length > 0 ? (
              <div className="mt-2.5 space-y-1.5">
                {p.upcoming.map((s, idx) => {
                  const isToday = s.day.slice(0, 10) === todayIso
                  const distText =
                    s.distance_km !== null && s.distance_km !== undefined && s.distance_km > 0
                      ? `${(units.distance === 'mi' ? s.distance_km * KM_TO_MI : s.distance_km).toFixed(1)} ${formatUnit(
                          units.distance,
                          lang,
                        )}`
                      : null
                  const metaParts = [
                    distText,
                    s.duration_min ? `${s.duration_min}${mUnit}` : null,
                  ].filter(Boolean)
                  return (
                    <div
                      key={`${s.day}-${idx}`}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                        isToday
                          ? 'border-orange-500/45 bg-orange-500/10'
                          : 'border-subtle bg-surface-canvas'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        {isToday && (
                          <span className="shrink-0 rounded-full border border-orange-500/50 bg-orange-500/15 px-1.5 py-0.25 text-[11px] font-semibold text-orange-300">
                            {t('todayBadge')}
                          </span>
                        )}
                        <span className="min-w-0 truncate font-medium text-body">
                          {isToday ? '' : `${formatDate(s.day, lang)} · `}
                          {s.title || s.sport}
                        </span>
                      </div>
                      {metaParts.length > 0 && (
                        <span className="shrink-0 tabular-nums text-secondary">
                          {metaParts.join(' · ')}
                        </span>
                      )}
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="py-4 text-xs text-muted">{t('wUpcomingEmpty')}</div>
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
      const statusMeta: {
        tone: SummaryBadgeTone
        text: string
        spark: string
      } | null = !ec
        ? null
        : ec.status === 'elevated'
          ? { tone: 'caution', text: t('wEffortStatusElevated'), spark: isLight ? '#d97706' : '#fbbf24' }
          : ec.status === 'easy'
            ? { tone: 'positive', text: t('wEffortStatusEasy'), spark: isLight ? '#059669' : '#34d399' }
            : ec.status === 'normal'
              ? { tone: 'info', text: t('wEffortStatusNormal'), spark: isLight ? '#7c3aed' : '#a78bfa' }
              : ec.status === 'insufficient_baseline'
                ? { tone: 'neutral', text: t('wEffortStatusBuilding'), spark: isLight ? '#7c3aed' : '#a78bfa' }
                : { tone: 'neutral', text: t('wEffortStatusNoRecent'), spark: isLight ? '#7c3aed' : '#a78bfa' }

      return {
        onClick: () => openSummaryExtraMetric('effort_cost', onSelectMetric),
        hoverCls,
        body: (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-body-muted">
                <Gauge className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span className="truncate">{t('wTitleEffortCost')}</span>
              </span>
              {statusMeta && <SummaryBadge tone={statusMeta.tone}>{statusMeta.text}</SummaryBadge>}
            </div>
            {ec && statusMeta ? (
              <>
                <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold leading-tight tabular-nums text-primary">
                    {(ec.recent_avg !== null ? ec.recent_avg : ec.baseline_60d).toFixed(2)}{' '}
                    <span className="text-xs font-normal text-secondary">sRPE/TRIMP</span>
                  </span>
                  {ec.delta_pct !== null && (
                    <span className="text-right text-[11px] tabular-nums text-secondary">
                      {ec.delta_pct >= 0 ? '+' : ''}
                      {ec.delta_pct.toFixed(1)}%
                    </span>
                  )}
                </div>
                <div className="mt-1 min-h-[16px] text-[11px] tabular-nums text-secondary">
                  {t('base60d')}: {ec.baseline_60d.toFixed(2)}
                  {ec.workouts_14d > 0 && (
                    <>
                      {' '}· {formatSessionsCount(ec.workouts_14d, lang)} ({lang === 'ru' ? '14 дней' : '14 days'})
                      {ec.avg_effort_14d !== null && (
                        <> · {t('wEffortRpeAvg')} {ec.avg_effort_14d.toFixed(1)}</>
                      )}
                    </>
                  )}
                </div>
                <div className="mt-2">
                  <Sparkline data={ec.sparkline} color={statusMeta.spark} scale={SPARKLINE_Y_SCALES.effort_cost} />
                </div>
              </>
            ) : (
              <div className="py-4 text-xs leading-relaxed text-muted">
                {t('wEffortEmptyHint')}
              </div>
            )}
          </>
        ),
      }
    }
  }
}
