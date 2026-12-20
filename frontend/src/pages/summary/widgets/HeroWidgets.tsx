import { Award, Flame } from 'lucide-react'
import { RecoveryGauge } from '../../../components/MetricChart'
import {
  formatDate,
  formatDurationHMS,
  formatWeekRange,
  normalizeHMS,
} from '../../../utils/format'
import type { SummaryWidgetContext, SummaryWidgetRenderResult } from './types'

export type HeroWidgetId = 'recovery' | 'budget' | 'marathon'

export function renderHeroWidget(
  id: HeroWidgetId,
  ctx: SummaryWidgetContext,
): SummaryWidgetRenderResult {
  const { data, lang, t, onSelectMetric } = ctx
  const readiness = data.readiness!
  const forecast = data.forecast
  const marathon = data.marathon

  switch (id) {
    case 'recovery': {
      const weights = readiness.weights ?? { hrv: 0.45, rhr: 0.30, sleep: 0.25, stress: 0.0 }
      const comps = [
        { label: t('compHrv'), weight: weights.hrv ?? 0, val: readiness.components.hrv_comp, color: 'bg-sky-400' },
        { label: t('compRhr'), weight: weights.rhr ?? 0, val: readiness.components.rhr_comp, color: 'bg-rose-400' },
        { label: t('compSleep'), weight: weights.sleep ?? 0, val: readiness.components.sleep_comp, color: 'bg-indigo-400' },
        { label: t('compTsb'), weight: weights.stress ?? 0, val: readiness.components.tsb_comp, color: 'bg-emerald-400' },
      ]
        .filter((c) => c.weight > 0)
        .map((c) => ({
          ...c,
          label: `${c.label} (${Math.round(c.weight * 100)}%)`,
        }))

      return {
        onClick: () => onSelectMetric('recovery-score'),
        hoverCls: 'hover:border-zinc-700',
        body: (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <span className="text-xs font-semibold text-zinc-200">{t('recoveryScore')}</span>
              <span className="text-[11px] text-zinc-400">
                {readiness.recovery_inputs ?? comps.length}/{comps.length} {t('inputsBaseline')}
              </span>
            </div>
            <div className="grid grid-cols-1 items-center gap-2 @[280px]/card:grid-cols-2">
              <RecoveryGauge score={readiness.recovery_score} />
              <div className="min-w-0 space-y-2.5">
                {comps.map((c) => (
                  <div key={c.label}>
                    <div className="mb-0.5 flex items-center justify-between gap-2 text-[10.5px] text-zinc-400">
                      <span className="truncate">{c.label}</span>
                      <span className="shrink-0 tabular-nums text-zinc-200">
                        {c.val !== null && c.val !== undefined ? `${c.val.toFixed(0)}%` : '-'}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-zinc-800">
                      <div
                        className={`h-full rounded-full ${c.color}`}
                        style={{ width: `${Math.min(100, Math.max(0, c.val ?? 0))}%` }}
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
      const completedTrimp = forecast?.completed_trimp ?? forecast?.trimp_summary?.week_total
      const weekRangeShort = formatWeekRange(forecast?.week_start, forecast?.week_end, lang)

      return {
        onClick: () => onSelectMetric('training-load-trimp'),
        hoverCls: 'hover:border-zinc-700',
        body: (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                <Flame className="h-4 w-4 shrink-0 text-orange-400" />
                <span>{t('nextWeekBudget')}</span>
              </span>
              <span className="text-[11px] text-zinc-400">
                {weekRangeShort ? `${weekRangeShort} · ` : ''}
                {t('doneLabel')}:{' '}
                <span className="font-medium text-zinc-200">
                  {completedTrimp !== undefined ? completedTrimp.toFixed(0) : '-'}
                </span>{' '}
                TRIMP
              </span>
            </div>
            <div className="my-2">
              <div className="text-[clamp(1.2rem,6.5cqi,1.5rem)] font-bold tabular-nums text-white">
                {forecast?.safe_budget_min?.toFixed(0) ?? '-'} -{' '}
                {forecast?.safe_budget_max?.toFixed(0) ?? '-'}{' '}
                <span className="text-xs font-normal text-zinc-400">TRIMP</span>
              </div>
              <div className="mt-1 text-[11px] text-zinc-400">
                {t('recommended')}:{' '}
                <span className="font-semibold text-emerald-400">
                  {forecast?.recommended_budget?.toFixed(0) ?? '-'}
                </span>{' '}
                · {t('remainingLabel')}:{' '}
                <span className="font-semibold text-sky-300">
                  {forecast?.remaining_recommended?.toFixed(0) ?? '-'}
                </span>{' '}
                · {t('repeatAcwr')}:{' '}
                <span className="text-zinc-200">
                  {forecast?.scenario_repeat_acwr?.toFixed(2) ?? '-'}
                </span>{' '}
                · {t('optimalTsb')}:{' '}
                <span className="text-zinc-200">
                  {forecast?.scenario_optimal_tsb !== undefined
                    ? `${forecast.scenario_optimal_tsb >= 0 ? '+' : ''}${forecast.scenario_optimal_tsb.toFixed(1)}`
                    : '-'}
                </span>
              </div>
            </div>
            <div className="flex h-16 items-end gap-1.5 pt-2">
              {trimp7d.map((d, idx) => {
                const label = weekdayLabels[d.weekday ?? idx] ?? d.day.slice(8)
                return (
                  <div key={d.day} className="flex flex-1 flex-col items-center gap-1">
                    <div
                      className={`flex h-10 w-full items-end rounded ${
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
                            height: d.trimp > 0 ? `${Math.max(10, (d.trimp / maxTrimpBar) * 100)}%` : '3px',
                          }}
                        />
                      )}
                    </div>
                    <span
                      className={`text-[9.5px] ${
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
    case 'marathon':
      return {
        onClick: () => onSelectMetric('marathon-prediction'),
        hoverCls: 'hover:border-zinc-700',
        body: (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                <Award className="h-4 w-4 shrink-0 text-amber-400" />
                <span>{t('marathonForecast')}</span>
              </span>
              {marathon?.goal && (
                <span className="whitespace-nowrap rounded border border-orange-500/50 bg-surface-canvas px-2 py-0.5 text-[10.5px] font-medium text-orange-400">
                  {t('goalPrefix')} {normalizeHMS(marathon.goal)}
                </span>
              )}
            </div>
            <div className="my-2 grid grid-cols-1 gap-2.5 @[280px]/card:grid-cols-2">
              <div className="min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-surface-canvas p-3">
                <div className="text-[10.5px] text-zinc-400">{t('runBasedVdot')}</div>
                <div
                  title={marathon?.run_vdot_pred_str ?? undefined}
                  className="mt-1 text-[clamp(1.05rem,5.5cqi,1.25rem)] font-bold leading-tight tabular-nums text-emerald-400"
                >
                  {marathon?.run_vdot_pred_str
                    ? normalizeHMS(marathon.run_vdot_pred_str)
                    : formatDurationHMS(marathon?.run_vdot_pred_min)}
                </div>
                <div className="mt-0.5 text-[10.5px] text-zinc-500">
                  VDOT {marathon?.run_vdot?.toFixed(1) ?? '-'} ({marathon?.run_vdot_runs ?? 0} {t('runsCount')})
                </div>
              </div>
              <div className="min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-surface-canvas p-3">
                <div className="text-[10.5px] text-zinc-400">{t('appleVo2Max')}</div>
                <div
                  title={marathon?.vo2max_pred_str ?? undefined}
                  className="mt-1 text-[clamp(1.05rem,5.5cqi,1.25rem)] font-bold leading-tight tabular-nums text-sky-400"
                >
                  {marathon?.vo2max_pred_str
                    ? normalizeHMS(marathon.vo2max_pred_str)
                    : formatDurationHMS(marathon?.vo2max_pred_min)}
                </div>
                <div className="mt-0.5 text-[10.5px] text-zinc-500">
                  VO2 {marathon?.vo2max?.toFixed(1) ?? '-'} ({formatDate(marathon?.vo2max_day, lang)})
                </div>
              </div>
            </div>
            <div className="text-[11px] text-zinc-400">
              {marathon?.reference_race?.time && marathon?.reference_race?.date
                ? `${t('calibratedNotePrefix')} (${normalizeHMS(marathon.reference_race.time)}, ${formatDate(marathon.reference_race.date, lang, { alwaysShowYear: true })}).`
                : t('calibratedNoteDefault')}
            </div>
          </>
        ),
      }
  }
}
