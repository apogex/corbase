import { Award, Flag, Flame, Gauge } from 'lucide-react'
import { RecoveryGauge } from '../../../components/MetricChart'
import { InfoTooltip } from '../../../components/ui'
import {
  formatDaysCount,
  formatDurationHMS,
  formatUnit,
  formatWeekRange,
  formatWeeksCount,
  normalizeHMS,
} from '../../../utils/format'
import {
  formatDistanceKmLabel,
  formatPaceForUnit,
  getRaceGoalKindLabel,
  parseHmsToMinutes,
} from '../../../utils/raceGoal'
import { KM_TO_MI } from '../../../utils/units'
import { classifyBudgetStatus, classifyRecoveryStatus, parseStatusDot } from '../helpers'
import { SummaryBadge } from './SummaryBadge'
import type { SummaryWidgetContext, SummaryWidgetRenderResult } from './types'

export type HeroWidgetId = 'recovery' | 'budget' | 'marathon'

export function renderHeroWidget(
  id: HeroWidgetId,
  ctx: SummaryWidgetContext,
): SummaryWidgetRenderResult {
  const { data, lang, t, units, onSelectMetric } = ctx
  const readiness = data.readiness!
  const forecast = data.forecast
  const marathon = data.marathon

  switch (id) {
    case 'recovery': {
      const weights = readiness.weights ?? { hrv: 0.45, rhr: 0.30, sleep: 0.25, stress: 0.0 }
      const comps = [
        { label: t('compHrv'), weight: weights.hrv ?? 0, val: readiness.components.hrv_comp, color: 'bg-sky-400', textColor: 'text-sky-400' },
        { label: t('compRhr'), weight: weights.rhr ?? 0, val: readiness.components.rhr_comp, color: 'bg-rose-400', textColor: 'text-rose-400' },
        { label: t('compSleep'), weight: weights.sleep ?? 0, val: readiness.components.sleep_comp, color: 'bg-indigo-400', textColor: 'text-indigo-400' },
        { label: t('compTsb'), weight: weights.stress ?? 0, val: readiness.components.tsb_comp, color: 'bg-emerald-400', textColor: 'text-emerald-400' },
      ].filter((c) => c.weight > 0)

      const cautionMin = readiness.thresholds?.caution_recovery_min ?? 35
      const goMin = readiness.thresholds?.go_recovery_min ?? 45
      const recoveryThresholds = { cautionMin, goMin }
      const recStatus = classifyRecoveryStatus(readiness.recovery_score, recoveryThresholds)
      const gaugeIconCls =
        recStatus?.tone === 'danger'
          ? 'text-rose-400'
          : recStatus?.tone === 'positive'
            ? 'text-emerald-400'
            : recStatus?.tone === 'caution'
              ? 'text-amber-400'
              : 'text-zinc-500'
      const tooltipNote = t('recoveryTooltipNote')
        .replaceAll('{caution}', String(Math.round(cautionMin)))
        .replaceAll('{go}', String(Math.round(goMin)))
      const recoveryTooltip = (
        <div>
          <div className="mb-1 font-semibold text-zinc-100">{t('recoveryTooltipTitle')}</div>
          <div className="mb-2 text-zinc-300">{t('recoveryTooltipBody')}</div>
          <div className="mb-1 font-medium text-zinc-400">{t('recoveryTooltipWeightsLabel')}:</div>
          <div className="mb-2 space-y-1">
            {comps.map((c) => (
              <div key={c.label} className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${c.color}`} />
                  <span className={`truncate ${c.textColor}`}>{c.label}</span>
                </span>
                <span className="shrink-0 font-mono tabular-nums text-zinc-200">
                  {Math.round(c.weight * 100)}%
                </span>
              </div>
            ))}
          </div>
          <div className="text-zinc-400">{tooltipNote}</div>
        </div>
      )

      return {
        onClick: () => onSelectMetric('recovery-score'),
        hoverCls: 'hover:border-zinc-700',
        body: (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-zinc-200">
                <Gauge className={`h-3.5 w-3.5 shrink-0 ${gaugeIconCls}`} />
                <span className="truncate">{t('recoveryScore')}</span>
                <InfoTooltip text={recoveryTooltip} width={256} />
              </span>
              {recStatus && (
                <SummaryBadge tone={recStatus.tone}>{t(recStatus.labelKey)}</SummaryBadge>
              )}
            </div>
            <div className="grid grid-cols-1 items-center gap-2 @[280px]/card:grid-cols-2">
              <RecoveryGauge
                score={readiness.recovery_score}
                thresholds={recoveryThresholds}
                ariaLabel={t('recoveryScore')}
              />
              <div className="min-w-0 space-y-2.5">
                {comps.map((c) => (
                  <div key={c.label}>
                    <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                      <span className="truncate">{c.label}</span>
                      <span className="shrink-0 tabular-nums text-zinc-200">
                        {c.val !== null && c.val !== undefined ? `${c.val.toFixed(0)}%` : '-'}
                      </span>
                    </div>
                    <div className="relative h-1.5 rounded-full bg-zinc-800">
                      <div
                        className={`h-full rounded-full ${c.color}`}
                        style={{ width: `${Math.min(100, Math.max(0, c.val ?? 0))}%` }}
                      />
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-1/2 left-1/2 h-[10px] w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-zinc-300/80 shadow-[0_0_0_1px_var(--color-surface-card)]"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        ),
      }
    }
    case 'budget': {
      const trimp7d = forecast?.trimp_7d ?? []
      const maxTrimpBar = Math.max(1, ...trimp7d.map((d) => d.trimp))
      const weekdayLabels =
        lang === 'ru' ? ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'] : ['M', 'T', 'W', 'T', 'F', 'S', 'S']
      const completedTrimp = forecast?.completed_trimp ?? forecast?.trimp_summary?.week_total ?? 0
      const recommendedTrimp = forecast?.recommended_budget
      const safeMin = forecast?.safe_budget_min
      const safeMax = forecast?.safe_budget_max
      const weekRangeShort = formatWeekRange(forecast?.week_start, forecast?.week_end, lang)
      const budgetStatus = classifyBudgetStatus(completedTrimp, safeMin, safeMax, recommendedTrimp)
      const barScaleMax = Math.max(
        safeMax && safeMax > 0 ? safeMax * 1.15 : 0,
        recommendedTrimp && recommendedTrimp > 0 ? recommendedTrimp * 1.15 : 0,
        completedTrimp,
        1,
      )
      const completedPct = Math.min(100, Math.max(0, (completedTrimp / barScaleMax) * 100))
      const safeMinPct = safeMin && safeMin > 0 ? Math.min(100, Math.max(0, (safeMin / barScaleMax) * 100)) : null
      const safeMaxPct = safeMax && safeMax > 0 ? Math.min(100, Math.max(0, (safeMax / barScaleMax) * 100)) : null
      const fillBarCls =
        budgetStatus?.tone === 'danger'
          ? 'bg-rose-500'
          : budgetStatus?.tone === 'caution'
            ? 'bg-amber-400'
            : budgetStatus?.tone === 'positive'
              ? 'bg-emerald-400'
              : 'bg-orange-500'

      return {
        onClick: () => onSelectMetric('training-load-trimp'),
        hoverCls: 'hover:border-zinc-700',
        body: (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-zinc-200">
                <Flame className="h-4 w-4 shrink-0 text-orange-400" />
                <span className="truncate">{t('nextWeekBudget')}</span>
              </span>
              {budgetStatus && (
                <SummaryBadge tone={budgetStatus.tone}>{t(budgetStatus.key)}</SummaryBadge>
              )}
            </div>

            <div className="mt-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                <div className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold leading-tight tabular-nums text-white">
                  {completedTrimp.toFixed(0)}
                  <span className="mx-1 text-sm font-normal text-zinc-500">/</span>
                  <span className="text-base font-semibold text-zinc-300">
                    {recommendedTrimp !== undefined ? recommendedTrimp.toFixed(0) : '-'}
                  </span>{' '}
                  <span className="text-xs font-normal text-zinc-400">TRIMP</span>
                </div>
                {weekRangeShort && (
                  <span className="text-[11px] tabular-nums text-zinc-400">{weekRangeShort}</span>
                )}
              </div>

              {/* Horizontal progress bar relative to safe window [safe_min..safe_max] */}
              <div className="relative mt-2.5 h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                {safeMinPct !== null && safeMaxPct !== null && safeMaxPct > safeMinPct && (
                  <div
                    className="absolute inset-y-0 bg-emerald-500/20"
                    style={{ left: `${safeMinPct}%`, width: `${safeMaxPct - safeMinPct}%` }}
                  />
                )}
                <div
                  className={`relative h-full rounded-full transition-all ${fillBarCls}`}
                  style={{ width: `${completedPct}%` }}
                />
                {safeMinPct !== null && (
                  <span
                    className="absolute inset-y-0 w-px bg-zinc-300/75"
                    style={{ left: `${safeMinPct}%` }}
                  />
                )}
                {safeMaxPct !== null && (
                  <span
                    className="absolute inset-y-0 w-px bg-emerald-300/90"
                    style={{ left: `${safeMaxPct}%` }}
                  />
                )}
              </div>

              <div className="mt-1.5 text-[11px] leading-snug tabular-nums text-zinc-400">
                {t('budgetSafeLabel')}{' '}
                <span className="text-zinc-200">
                  {safeMin?.toFixed(0) ?? '-'}–{safeMax?.toFixed(0) ?? '-'}
                </span>{' '}
                · {t('budgetRemShort')}{' '}
                <span className="text-zinc-200">{forecast?.remaining_recommended?.toFixed(0) ?? '-'}</span>{' '}
                · ACWR{' '}
                <span className="text-zinc-200">{forecast?.scenario_repeat_acwr?.toFixed(2) ?? '-'}</span>{' '}
                · TSB{' '}
                <span className="text-zinc-200">
                  {forecast?.scenario_optimal_tsb !== undefined
                    ? `${forecast.scenario_optimal_tsb >= 0 ? '+' : ''}${forecast.scenario_optimal_tsb.toFixed(1)}`
                    : '-'}
                </span>
              </div>
            </div>

            <div className="flex h-14 items-end gap-1.5 pt-2">
              {trimp7d.map((d, idx) => {
                const label = weekdayLabels[d.weekday ?? idx] ?? d.day.slice(8)
                return (
                  <div key={d.day} className="flex flex-1 flex-col items-center gap-1">
                    <div
                      className={`flex h-8 w-full items-end rounded ${
                        d.is_future
                          ? 'border border-dashed border-zinc-700/70 bg-transparent'
                          : 'bg-zinc-800/70'
                      }`}
                      title={`${d.day}: ${d.trimp} TRIMP`}
                    >
                      {!d.is_future && (
                        <div
                          className={`w-full rounded ${
                            d.trimp > 0 ? 'bg-orange-500/85' : 'bg-zinc-600/60'
                          }`}
                          style={{
                            height: d.trimp > 0 ? `${Math.max(12, (d.trimp / maxTrimpBar) * 100)}%` : '3px',
                          }}
                        />
                      )}
                    </div>
                    <span
                      className={`text-[11px] ${
                        d.is_today
                          ? 'font-semibold text-orange-300'
                          : d.is_future
                            ? 'text-zinc-600'
                            : 'text-zinc-500'
                      }`}
                    >
                      {label}
                    </span>
                  </div>
                )
              })}
            </div>
          </>
        ),
      }
    }
    case 'marathon': {
      const raceGoal = marathon?.race_goal ?? null
      const er = marathon?.event_readiness ?? null
      const isEventMode = raceGoal?.mode === 'event_readiness'
      const distKm = raceGoal?.distance_km ?? 42.195
      const distUnit = units.distance
      const distPill = raceGoal?.distance_km ? formatDistanceKmLabel(raceGoal.distance_km, lang, distUnit) : ''
      const defaultTitle = raceGoal
        ? getRaceGoalKindLabel(raceGoal.kind, lang, raceGoal.distance_km, distUnit)
        : t('marathonForecast')
      const title = raceGoal?.name?.trim() || defaultTitle
      const showDistPill = Boolean(raceGoal?.name?.trim() && distPill)
      const daysLeft = er?.days_until_race ?? null
      const hasCountdown = daysLeft !== null && daysLeft >= 0
      const weeksLeft = hasCountdown ? Math.ceil(daysLeft / 7) : null

      if (isEventMode && raceGoal) {
        const targetHrs = er?.weekly_hours_target ?? raceGoal.weekly_hours_target ?? null
        const avgHrs = er?.avg_weekly_hours ?? 0
        const runKm = er?.avg_weekly_run_km ?? 0
        const volPct = targetHrs && targetHrs > 0 ? Math.min(100, Math.round((avgHrs / targetHrs) * 100)) : 0
        const acwrVal = er?.acwr ?? data.kpis?.load?.acwr ?? null
        const acwrRisk = er?.acwr_risk ?? data.kpis?.load?.acwr_risk ?? null
        const acwrBadge = acwrRisk ? parseStatusDot(acwrRisk) : null

        return {
          onClick: () => onSelectMetric('training-load-trimp'),
          hoverCls: 'hover:border-zinc-700',
          body: (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <Flag className="h-4 w-4 shrink-0 text-orange-400" />
                  <span className="truncate">{title}</span>
                  {showDistPill && (
                    <span className="shrink-0 rounded-full bg-surface-canvas px-2 py-0.5 text-[11px] font-medium text-zinc-400">
                      {distPill}
                    </span>
                  )}
                </span>
                <SummaryBadge tone={acwrBadge?.tone ?? 'neutral'}>
                  ACWR {acwrVal !== null ? acwrVal.toFixed(2) : '-'}
                  {acwrBadge?.text ? ` · ${acwrBadge.text}` : ''}
                </SummaryBadge>
              </div>

              <div className="my-2 flex flex-wrap items-baseline gap-2.5">
                <span className="text-[clamp(1.5rem,7.2cqi,1.95rem)] font-bold leading-none tracking-tight tabular-nums text-white">
                  {daysLeft === 0
                    ? t('goalRaceDay')
                    : hasCountdown
                      ? `${daysLeft} ${t('goalDaysWord')}`
                      : '—'}
                </span>
                {hasCountdown && daysLeft! > 0 && weeksLeft !== null && (
                  <span className="text-xs tabular-nums text-zinc-400">
                    {t('goalDaysToGo')} · {formatWeeksCount(weeksLeft, lang)}
                  </span>
                )}
              </div>

              <div className="space-y-2 border-t border-zinc-800/80 pt-2.5">
                <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className="h-full rounded-full bg-orange-500"
                    style={{ width: `${targetHrs ? volPct : Math.min(100, avgHrs * 10)}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-zinc-400">
                  <span>
                    {raceGoal.is_ultra || (raceGoal.distance_km && raceGoal.distance_km > 0)
                      ? `${(distUnit === 'mi' ? runKm * KM_TO_MI : runKm).toFixed(0)} ${formatUnit(distUnit, lang)} · ${t('goalAvgRunVol4w')}`
                      : t('goalAvg4wLabel')}
                  </span>
                  <span className="font-medium text-zinc-100">
                    {avgHrs.toFixed(1)}
                    {targetHrs ? ` / ${targetHrs}` : ''} {t('goalHrsPerWeek')}
                  </span>
                </div>
              </div>
            </>
          ),
        }
      }

      // Run VDOT mode (<= 42.2 km): ONE large honest primary forecast (Run VDOT),
      // falling back to Apple VO2Max ONLY when Run VDOT is unavailable (< 3 runs in 42d).
      const hasRunVdot = marathon?.run_vdot_pred_min != null || Boolean(marathon?.run_vdot_pred_str)
      const forecastMin = hasRunVdot ? marathon?.run_vdot_pred_min ?? null : marathon?.vo2max_pred_min ?? null
      const forecastStr = hasRunVdot
        ? (marathon?.run_vdot_pred_str ? normalizeHMS(marathon.run_vdot_pred_str) : formatDurationHMS(marathon?.run_vdot_pred_min))
        : (marathon?.vo2max_pred_str ? normalizeHMS(marathon.vo2max_pred_str) : formatDurationHMS(marathon?.vo2max_pred_min))
      const goalStr = raceGoal?.target_time || marathon?.goal || null
      const goalMin = parseHmsToMinutes(goalStr)
      const targetPace = formatPaceForUnit(goalMin, distKm, distUnit)
      const paceUnitLabel = formatUnit(distUnit === 'mi' ? 'min/mi' : 'min/km', lang)
      const diffMin = goalMin !== null && forecastMin !== null ? forecastMin - goalMin : null

      let statusBadge: { text: string; cls: string } | null = null
      if (diffMin !== null && Number.isFinite(diffMin)) {
        const absDiff = Math.abs(diffMin).toFixed(1)
        const minUnit = lang === 'ru' ? 'мин' : 'min'
        if (Math.abs(diffMin) < 0.2) {
          statusBadge = {
            text: t('goalOnTarget'),
            cls: 'border-emerald-500/50 text-emerald-400',
          }
        } else if (diffMin < 0) {
          statusBadge = {
            text: `${t('goalAheadBy')} ${absDiff} ${minUnit}`,
            cls: 'border-emerald-500/50 text-emerald-400',
          }
        } else {
          statusBadge = {
            text: `${t('goalBehindBy')} ${absDiff} ${minUnit}`,
            cls: 'border-amber-500/50 text-amber-400',
          }
        }
      }

      return {
        onClick: () => onSelectMetric('marathon-prediction'),
        hoverCls: 'hover:border-zinc-700',
        body: (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-zinc-200">
                {raceGoal ? (
                  <Flag className="h-4 w-4 shrink-0 text-orange-400" />
                ) : (
                  <Award className="h-4 w-4 shrink-0 text-amber-400" />
                )}
                <span className="truncate">{title}</span>
                {showDistPill && (
                  <span className="shrink-0 rounded-full border border-zinc-800 bg-surface-canvas px-2 py-0.5 text-[11px] font-medium text-zinc-400">
                    {distPill}
                  </span>
                )}
              </span>
              {hasCountdown && weeksLeft !== null ? (
                <span className="whitespace-nowrap rounded-full border border-zinc-800 bg-surface-canvas px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-zinc-300">
                  {daysLeft === 0
                    ? t('goalRaceDay')
                    : `T-${formatDaysCount(daysLeft!, lang)} (${formatWeeksCount(weeksLeft, lang)})`}
                </span>
              ) : (
                goalStr && (
                  <span className="whitespace-nowrap rounded-full border border-orange-500/50 bg-surface-canvas px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-orange-400">
                    {t('goalPrefix')} {normalizeHMS(goalStr)}
                  </span>
                )
              )}
            </div>

            <div className="my-2.5 grid grid-cols-3 gap-3 text-xs">
              <div className="min-w-0">
                <div className="truncate text-xs text-zinc-400">{t('goalTargetTimeLabel')}</div>
                <div className="mt-0.5 text-[clamp(1.15rem,5.2cqi,1.5rem)] font-bold leading-tight tabular-nums text-zinc-100">
                  {goalStr ? normalizeHMS(goalStr) : '—'}
                </div>
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs text-zinc-400">
                  {hasRunVdot ? t('runBasedVdot') : t('appleVo2Max')}
                </div>
                <div
                  title={forecastStr}
                  className={`mt-0.5 text-[clamp(1.15rem,5.2cqi,1.5rem)] font-bold leading-tight tabular-nums ${
                    hasRunVdot ? 'text-orange-400' : 'text-sky-400'
                  }`}
                >
                  {forecastStr}
                </div>
              </div>
              <div className="min-w-0">
                <div className="truncate text-xs text-zinc-400">{t('goalTargetPaceLabel')}</div>
                <div className="mt-0.5 text-[clamp(1.15rem,5.2cqi,1.5rem)] font-bold leading-tight tabular-nums text-zinc-100">
                  {targetPace}{' '}
                  <span className="text-xs font-normal text-zinc-400">{paceUnitLabel}</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-2 text-xs text-zinc-400">
              <span className="min-w-0 truncate tabular-nums">
                {hasRunVdot
                  ? `Run VDOT ${marathon?.run_vdot?.toFixed(1) ?? '-'} (${marathon?.run_vdot_runs ?? 0} ${t('runsCount')})`
                  : `${t('goalVo2FallbackPrefix')} · VO2 ${marathon?.vo2max?.toFixed(1) ?? '-'}`}
              </span>
              {statusBadge && (
                <span
                  className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums ${statusBadge.cls}`}
                >
                  {statusBadge.text}
                </span>
              )}
            </div>
          </>
        ),
      }
    }
  }
}
