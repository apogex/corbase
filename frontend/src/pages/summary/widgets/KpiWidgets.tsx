import { Footprints, Heart, Moon, Thermometer, TrendingUp } from 'lucide-react'
import { Sparkline } from '../../../components/Sparkline'
import { SPARKLINE_Y_SCALES } from '../../../utils/chartScale'
import { formatDurationHM, formatUnit } from '../../../utils/format'
import { localTodayIso } from '../../../utils/quickCheckin'
import { formatDeltaMinShort, formatSignedDurationMin } from '../../../utils/sleepRhythm'
import { convertDelta, convertValue, getConversionSpec } from '../../../utils/units'
import {
  classifyVitalsStatus,
  computeHrvDelta,
  computeRhrDelta,
  computeSleepGoalDelta,
  filterCompletedStepsSparkline,
  formatBaselineWindowLabel,
  formatCompactGoal,
  formatHrvDeltaBadge,
  formatRhrDeltaBadge,
  formatVsDaysLabel,
  openSummaryKpiMetric,
  parseStatusDot,
  semanticTextCls,
} from '../helpers'
import { SummaryBadge } from './SummaryBadge'
import type { SummaryWidgetContext, SummaryWidgetRenderResult } from './types'

export type KpiWidgetId = 'hrv' | 'rhr' | 'sleep' | 'acwr' | 'vitals' | 'steps'

export function renderKpiWidget(
  id: KpiWidgetId,
  ctx: SummaryWidgetContext,
): SummaryWidgetRenderResult {
  const { data, lang, t, isLight, units, onSelectMetric } = ctx
  const kpis = data.kpis!

  switch (id) {
    case 'hrv': {
      const hrvDelta = computeHrvDelta(kpis.hrv.value, kpis.hrv.baseline)
      const msUnit = formatUnit('ms', lang)
      return {
        onClick: () => openSummaryKpiMetric('hrv', onSelectMetric),
        hoverCls: 'hover:border-sky-500/40',
        body: (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-body-muted">
                <Heart className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span className="truncate">{t('overnightHrv')}</span>
              </span>
              {hrvDelta && (
                <SummaryBadge tone={hrvDelta.tone}>
                  {formatHrvDeltaBadge(hrvDelta.deltaMs, lang)}
                </SummaryBadge>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold leading-tight tabular-nums text-primary">
                {kpis.hrv.value?.toFixed(1) ?? '-'}{' '}
                <span className="text-xs font-normal text-secondary">{msUnit}</span>
              </span>
              <span className="text-right text-[11px] tabular-nums text-secondary">
                {formatBaselineWindowLabel(kpis.hrv.baseline_days ?? 60, lang)}: {kpis.hrv.baseline?.toFixed(1) ?? '-'} {msUnit}
              </span>
            </div>
            <div className="mt-1 min-h-[16px] text-[11px] tabular-nums text-secondary">
              {kpis.hrv.z_score !== null && kpis.hrv.z_score !== undefined ? (
                <>
                  {lang === 'ru' ? 'z за 7 дней ' : '7-day z '}
                  {kpis.hrv.z_score >= 0 ? '+' : ''}
                  {kpis.hrv.z_score.toFixed(2)} · CV {kpis.hrv.cv_7d?.toFixed(1) ?? '-'}%
                </>
              ) : null}
            </div>
            <div className="mt-2">
              <Sparkline
                data={kpis.hrv.sparkline}
                color={isLight ? '#0284c7' : '#38bdf8'}
                scale={SPARKLINE_Y_SCALES.hrv}
              />
            </div>
          </>
        ),
      }
    }
    case 'rhr': {
      const rhrDelta = computeRhrDelta(kpis.rhr.value, kpis.rhr.baseline, kpis.rhr.caution_delta)
      const bpmUnit = formatUnit('bpm', lang)
      return {
        onClick: () => openSummaryKpiMetric('rhr', onSelectMetric),
        hoverCls: 'hover:border-rose-500/40',
        body: (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-body-muted">
                <Heart className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                <span className="truncate">{t('restingHeartRate')}</span>
              </span>
              {rhrDelta && (
                <SummaryBadge tone={rhrDelta.tone}>
                  {formatRhrDeltaBadge(rhrDelta.deltaBpm, lang)}
                </SummaryBadge>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold leading-tight tabular-nums text-primary">
                {kpis.rhr.value?.toFixed(0) ?? '-'}{' '}
                <span className="text-xs font-normal text-secondary">{bpmUnit}</span>
              </span>
              <span className="text-right text-[11px] tabular-nums text-secondary">
                {formatBaselineWindowLabel(kpis.rhr.baseline_days ?? 30, lang)}:{' '}
                {kpis.rhr.baseline !== null && kpis.rhr.baseline !== undefined
                  ? Math.round(kpis.rhr.baseline)
                  : '-'}{' '}
                {bpmUnit}
              </span>
            </div>
            <div className="mt-1 min-h-[16px]" aria-hidden="true" />
            <div className="mt-2">
              <Sparkline
                data={kpis.rhr.sparkline}
                color={isLight ? '#e11d48' : '#fb7185'}
                scale={SPARKLINE_Y_SCALES.rhr}
              />
            </div>
          </>
        ),
      }
    }
    case 'sleep': {
      const napMin = kpis.sleep.nap_min ?? 0
      const effectiveSleepMin =
        kpis.sleep.total_min !== null && kpis.sleep.total_min !== undefined
          ? kpis.sleep.total_min + napMin
          : null
      const sleepDelta = computeSleepGoalDelta(effectiveSleepMin, kpis.sleep.goal_min)
      return {
        onClick: () => openSummaryKpiMetric('sleep', onSelectMetric),
        hoverCls: 'hover:border-indigo-500/40',
        body: (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-body-muted">
                <Moon className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                <span className="truncate">{t('sleepArchitecture')}</span>
              </span>
              {sleepDelta && (
                <SummaryBadge tone={sleepDelta.tone}>
                  {formatDeltaMinShort(sleepDelta.deltaMin, lang)}
                </SummaryBadge>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold leading-tight tabular-nums text-primary">
                {formatDurationHM(kpis.sleep.total_min, lang)}
              </span>
              <span className="text-right text-[11px] tabular-nums text-secondary">
                {t('scoreLabel')} {kpis.sleep.score?.toFixed(0) ?? '-'}% · {t('effLabel')}{' '}
                {kpis.sleep.efficiency?.toFixed(0) ?? '-'}%
              </span>
            </div>
            <div className="mt-1 min-h-[16px] text-[11px] tabular-nums text-secondary">
              {t('deepLabel')} {formatDurationHM(kpis.sleep.deep_min, lang)} · {t('remLabel')}{' '}
              {formatDurationHM(kpis.sleep.rem_min, lang)}
              {napMin > 0 && (
                <span className="text-sky-300">
                  {' '}
                  · +{formatSignedDurationMin(napMin, lang)} {t('sleepNapWord')}
                </span>
              )}
            </div>
            <div className="mt-2">
              <Sparkline
                data={kpis.sleep.sparkline}
                color={isLight ? '#4f46e5' : '#818cf8'}
                scale={SPARKLINE_Y_SCALES.sleep}
              />
            </div>
          </>
        ),
      }
    }
    case 'acwr': {
      const acwrBadge = kpis.load.acwr_risk ? parseStatusDot(kpis.load.acwr_risk) : null
      return {
        onClick: () => openSummaryKpiMetric('acwr', onSelectMetric),
        hoverCls: 'hover:border-violet-500/40',
        body: (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-body-muted">
                <TrendingUp className="h-3.5 w-3.5 shrink-0 text-violet-400" />
                <span className="truncate">{t('fitnessFatigueAcwr')}</span>
              </span>
              {acwrBadge && <SummaryBadge tone={acwrBadge.tone}>{acwrBadge.text}</SummaryBadge>}
            </div>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold leading-tight tabular-nums text-primary">
                {kpis.load.acwr?.toFixed(2) ?? '-'}{' '}
                <span className="text-xs font-normal text-secondary">ACWR</span>
              </span>
            </div>
            <div className="mt-1 min-h-[16px] text-[11px] tabular-nums text-secondary">
              CTL {kpis.load.ctl?.toFixed(1) ?? '-'} · ATL {kpis.load.atl?.toFixed(1) ?? '-'} · TSB{' '}
              {kpis.load.tsb !== null && kpis.load.tsb !== undefined
                ? `${kpis.load.tsb >= 0 ? '+' : ''}${kpis.load.tsb.toFixed(1)}`
                : '-'}
            </div>
            <div className="mt-2">
              <Sparkline
                data={kpis.load.sparkline}
                color={isLight ? '#7c3aed' : '#a78bfa'}
                scale={SPARKLINE_Y_SCALES.acwr}
              />
            </div>
          </>
        ),
      }
    }
    case 'vitals': {
      const vitalsStatus = classifyVitalsStatus(kpis.vitals)
      const tempCaution = kpis.vitals.temp_caution ?? 0.35
      const asymCaution = kpis.vitals.asymmetry_caution ?? 3.0
      const asymNogo = kpis.vitals.asymmetry_nogo ?? 5.0
      const tempVal = kpis.vitals.wrist_temp_delta
      const tempCls = kpis.vitals.temp_spike
        ? 'text-rose-400'
        : tempVal !== null && tempVal !== undefined && tempVal >= tempCaution
          ? 'text-amber-400'
          : 'text-primary'
      const asymVal = kpis.vitals.asymmetry_7d
      const asymCls =
        asymVal !== null && asymVal !== undefined
          ? asymVal >= asymNogo
            ? 'text-rose-400'
            : asymVal >= asymCaution
              ? 'text-amber-400'
              : 'text-primary'
          : 'text-primary'
      const rrDelta =
        kpis.vitals.rr_avg !== null &&
        kpis.vitals.rr_avg !== undefined &&
        kpis.vitals.rr_baseline_30d !== null &&
        kpis.vitals.rr_baseline_30d !== undefined
          ? kpis.vitals.rr_avg - kpis.vitals.rr_baseline_30d
          : null

      return {
        onClick: () => openSummaryKpiMetric('vitals', onSelectMetric),
        hoverCls: 'hover:border-emerald-500/40',
        body: (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-body-muted">
                <Thermometer className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span className="truncate">{t('appleVitalsGait')}</span>
              </span>
              {vitalsStatus && (
                <SummaryBadge tone={vitalsStatus.tone}>{t(vitalsStatus.key)}</SummaryBadge>
              )}
            </div>
            <div className="mt-3 grid flex-1 grid-cols-1 gap-2 text-center @[240px]/card:grid-cols-3">
              <div className="flex min-w-0 flex-col justify-center gap-1 rounded-lg bg-surface-panel/70 p-2">
                <div className="text-[11px] text-secondary">{t('wristTemp')}</div>
                <div className={`text-[clamp(0.75rem,3.6cqi,0.875rem)] font-bold tabular-nums ${tempCls}`}>
                  {(() => {
                    if (tempVal === null || tempVal === undefined) return '-'
                    const tSpec = getConversionSpec('vitals-overview', '°C', units.temperature)
                    const v = convertDelta(tempVal, tSpec) ?? tempVal
                    return `${v >= 0 ? '+' : ''}${v.toFixed(2)}${formatUnit(units.temperature, lang)}`
                  })()}
                </div>
              </div>
              <div className="flex min-w-0 flex-col justify-center gap-1 rounded-lg bg-surface-panel/70 p-2">
                <div className="text-[11px] text-secondary">{t('respRate')}</div>
                <div
                  className={`text-[clamp(0.75rem,3.6cqi,0.875rem)] font-bold tabular-nums ${
                    kpis.vitals.rr_spike ? 'text-amber-400' : 'text-primary'
                  }`}
                >
                  {kpis.vitals.rr_avg !== null && kpis.vitals.rr_avg !== undefined ? (
                    <>
                      {kpis.vitals.rr_avg.toFixed(1)}{' '}
                      <span className="text-[11px] font-normal text-secondary">
                        {formatUnit('br/min', lang)}
                      </span>
                    </>
                  ) : (
                    '-'
                  )}
                </div>
                {rrDelta !== null && (
                  <div
                    className={`text-[11px] tabular-nums ${semanticTextCls(
                      kpis.vitals.rr_spike ? 'caution' : 'neutral',
                    )}`}
                  >
                    {rrDelta >= 0 ? '+' : ''}
                    {rrDelta.toFixed(1)} {formatVsDaysLabel(kpis.vitals.rr_baseline_days ?? 14, lang)}
                  </div>
                )}
              </div>
              <div className="flex min-w-0 flex-col justify-center gap-1 rounded-lg bg-surface-panel/70 p-2">
                <div className="text-[11px] text-secondary">{t('asymmetry7d')}</div>
                <div className={`text-[clamp(0.75rem,3.6cqi,0.875rem)] font-bold tabular-nums ${asymCls}`}>
                  {asymVal !== null && asymVal !== undefined ? `${asymVal.toFixed(2)}%` : '-'}
                </div>
              </div>
            </div>
          </>
        ),
      }
    }
    case 'steps': {
      const stepsVal = kpis.activity.steps
      const stepsGoal = kpis.activity.steps_goal && kpis.activity.steps_goal > 0 ? kpis.activity.steps_goal : 10000
      const goalPct =
        stepsVal !== null && stepsVal !== undefined ? Math.round((stepsVal / stepsGoal) * 100) : null
      const goalReached = goalPct !== null && goalPct >= 100
      const progressWidth = goalPct !== null ? Math.min(100, Math.max(0, goalPct)) : 0
      const completedSparkline = filterCompletedStepsSparkline(
        kpis.activity.sparkline,
        data.as_of,
        localTodayIso(),
      )
      const energyStr = (() => {
        if (kpis.activity.active_energy === null || kpis.activity.active_energy === undefined) {
          return `- ${formatUnit(units.energy, lang)}`
        }
        const eSpec = getConversionSpec('active-energy', 'kcal', units.energy)
        const v = convertValue(kpis.activity.active_energy, eSpec) ?? kpis.activity.active_energy
        return `${v.toFixed(0)} ${formatUnit(units.energy, lang)}`
      })()

      return {
        onClick: () => openSummaryKpiMetric('steps', onSelectMetric),
        hoverCls: 'hover:border-amber-500/40',
        body: (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-body-muted">
                <Footprints className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span className="truncate">{t('dailyStepsDedup')}</span>
              </span>
              {goalPct !== null && (
                <SummaryBadge tone={goalReached ? 'positive' : 'neutral'}>
                  {goalReached
                    ? t('stepsGoalReached')
                    : `${goalPct}% ${t('stepsOfGoal')} ${formatCompactGoal(stepsGoal, lang)}`}
                </SummaryBadge>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <span className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold leading-tight tabular-nums text-primary">
                {stepsVal !== null && stepsVal !== undefined ? stepsVal.toLocaleString() : '-'}
              </span>
            </div>
            <div className="mt-1.5 space-y-1">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                <div
                  className={`h-full rounded-full transition-all ${goalReached ? 'bg-emerald-400' : 'bg-orange-500'}`}
                  style={{ width: `${progressWidth}%` }}
                />
              </div>
              <div className="text-[11px] leading-snug tabular-nums text-secondary">
                {kpis.activity.steps_yesterday !== null && kpis.activity.steps_yesterday !== undefined && (
                  <>
                    {t('stepsYesterday')} {kpis.activity.steps_yesterday.toLocaleString()} ·{' '}
                  </>
                )}
                {kpis.activity.steps_7d_avg !== null && kpis.activity.steps_7d_avg !== undefined && (
                  <>
                    {t('steps7dAvg')} {kpis.activity.steps_7d_avg.toLocaleString()} ·{' '}
                  </>
                )}
                {t('activeLabel')} {energyStr}
              </div>
            </div>
            <div className="mt-2">
              <Sparkline
                data={completedSparkline}
                color={isLight ? '#d97706' : '#f59e0b'}
                scale={SPARKLINE_Y_SCALES.steps}
              />
            </div>
          </>
        ),
      }
    }
  }
}
