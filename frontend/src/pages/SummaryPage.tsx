import {
  Activity,
  Award,
  Flame,
  Footprints,
  Heart,
  Moon,
  Thermometer,
  TrendingUp,
} from 'lucide-react'
import type { SummaryResponse, WorkoutRow } from '../api/client'
import { RecoveryGauge, Sparkline } from '../components/MetricChart'
import { useI18n } from '../i18n/context'
import { useTheme } from '../theme/context'
import { formatDate, formatDurationHM, formatDurationHMS, formatUnit, formatWeekRange, normalizeHMS } from '../utils/format'

interface SummaryPageProps {
  data: SummaryResponse | null
  loading: boolean
  onSelectMetric: (shortKey: string) => void
  onOpenUpload: () => void
}

function parseStatusDot(raw: string): { dotClass: string; text: string } {
  const s = raw.trim()
  const match = /^(✅|🟡|🔴|⚠️?|🔵|⬇️?|⬜)\s*(.*)$/u.exec(s)
  if (!match) {
    return { dotClass: 'bg-zinc-500', text: s }
  }
  const [, icon, rest] = match
  let dotClass = 'bg-zinc-500'
  if (icon === '✅') dotClass = 'bg-emerald-400'
  else if (icon === '🟡') dotClass = 'bg-amber-400'
  else if (icon === '🔴' || icon === '⚠️' || icon === '⚠') dotClass = 'bg-rose-500'
  else if (icon === '🔵' || icon === '⬇️' || icon === '⬇') dotClass = 'bg-sky-400'
  return { dotClass, text: rest }
}

function ZoneBar({ w }: { w: WorkoutRow }) {
  const z1 = w.z1_min ?? 0
  const z2 = w.z2_min ?? 0
  const z3 = w.z3_min ?? 0
  const z4 = w.z4_min ?? 0
  const z5 = w.z5_min ?? 0
  const tot = z1 + z2 + z3 + z4 + z5
  if (tot <= 0) return <span className="text-zinc-600">-</span>
  const segs = [
    { v: z1, c: 'bg-zinc-400', lbl: 'Z1' },
    { v: z2, c: 'bg-sky-400', lbl: 'Z2' },
    { v: z3, c: 'bg-emerald-400', lbl: 'Z3' },
    { v: z4, c: 'bg-amber-400', lbl: 'Z4' },
    { v: z5, c: 'bg-rose-500', lbl: 'Z5' },
  ]
  return (
    <div
      className="flex h-2 w-24 overflow-hidden rounded-full bg-zinc-800"
      title={`Z1:${z1}m Z2:${z2}m Z3:${z3}m Z4:${z4}m Z5:${z5}m`}
    >
      {segs.map((s) =>
        s.v > 0 ? (
          <div key={s.lbl} className={s.c} style={{ width: `${(s.v / tot) * 100}%` }} />
        ) : null,
      )}
    </div>
  )
}

export function SummaryPage({ data, loading, onSelectMetric, onOpenUpload }: SummaryPageProps) {
  const { lang, t } = useI18n()
  const { theme } = useTheme()
  const isLight = theme === 'light'

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-zinc-400">
        {t('loadingTelemetry')}
      </div>
    )
  }

  if (!data || !data.has_data || !data.readiness || !data.kpis) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <Activity className="h-10 w-10 text-orange-400" />
        <h2 className="text-lg font-semibold text-white">{t('noHealthDataTitle')}</h2>
        <p className="max-w-md text-xs text-zinc-400">{t('noHealthDataDesc')}</p>
        <button
          onClick={onOpenUpload}
          className="rounded-lg bg-orange-500 px-4 py-2 text-xs font-semibold text-black hover:bg-orange-400"
        >
          {t('importHealthSaveCsv')}
        </button>
      </div>
    )
  }

  const { readiness, kpis, forecast, marathon, recent_workouts } = data

  const gateStyles =
    readiness.status === 'GO'
      ? {
          wrap: 'border-emerald-500/55 bg-surface-card',
          badge: 'border border-emerald-500/55 bg-surface-canvas text-emerald-300',
        }
      : readiness.status === 'CAUTION'
        ? {
            wrap: 'border-amber-500/65 bg-surface-card',
            badge: 'border border-amber-500/60 bg-surface-canvas text-amber-300',
          }
        : {
            wrap: 'border-rose-500/65 bg-surface-card',
            badge: 'border border-rose-500/60 bg-surface-canvas text-rose-300',
          }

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

  const trimp7d = forecast?.trimp_7d ?? []
  const maxTrimpBar = Math.max(1, ...trimp7d.map((d) => d.trimp))
  const mUnit = lang === 'ru' ? 'м' : 'm'
  const weekdayLabels = lang === 'ru' ? ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'] : ['M', 'T', 'W', 'T', 'F', 'S', 'S']
  const completedTrimp = forecast?.completed_trimp ?? forecast?.trimp_summary?.week_total
  const weekRangeShort = formatWeekRange(forecast?.week_start, forecast?.week_end, lang)

  return (
    <div className="@container/page space-y-5 p-6">
      {/* Readiness Gate Banner */}
      <div className={`rounded-2xl border p-4 ${gateStyles.wrap}`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium uppercase tracking-wider text-zinc-300">
            {t('readinessGate')}
          </span>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${gateStyles.badge}`}>
            {readiness.status}
          </span>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-zinc-200">
          {readiness.reasons.map((r, idx) => {
            const { dotClass, text } = parseStatusDot(r)
            return (
              <span key={idx} className="inline-flex items-center gap-1.5">
                <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                <span>{text}</span>
              </span>
            )
          })}
        </div>
      </div>

      {/* Hero Row: Recovery + Next-Week Budget + Marathon Forecast */}
      <div className="grid grid-cols-1 gap-4 @[680px]/page:grid-cols-2 @[1020px]/page:grid-cols-3">
        {/* Recovery Score Card */}
        <button
          onClick={() => onSelectMetric('recovery-score')}
          className="@container/card flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl border border-zinc-800/90 bg-surface-card p-4 text-left transition hover:border-zinc-700"
        >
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
        </button>

        {/* Current-Week TRIMP Budget (Mon–Sun) */}
        <button
          onClick={() => onSelectMetric('training-load-trimp')}
          className="@container/card flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl border border-zinc-800/90 bg-surface-card p-4 text-left transition hover:border-zinc-700"
        >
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
              {forecast?.safe_budget_min?.toFixed(0) ?? '-'} –{' '}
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
        </button>

        {/* Marathon Prediction */}
        <button
          onClick={() => onSelectMetric('marathon-prediction')}
          className="@container/card flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl border border-zinc-800/90 bg-surface-card p-4 text-left transition hover:border-zinc-700"
        >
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
        </button>
      </div>

      {/* Key Physiological Metrics Grid */}
      <div>
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-zinc-400">
          {t('keyTelemetryHeading')}
        </h2>
        <div className="grid grid-cols-1 gap-3.5 @[560px]/page:grid-cols-2 @[920px]/page:grid-cols-3">
          {/* HRV */}
          <button
            onClick={() => onSelectMetric('hrv')}
            className="@container/card flex min-w-0 flex-col overflow-hidden rounded-2xl border border-zinc-800/90 bg-surface-card p-4 text-left transition hover:border-sky-500/40"
          >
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
          </button>

          {/* Resting HR */}
          <button
            onClick={() => onSelectMetric('resting-heart-rate')}
            className="@container/card flex min-w-0 flex-col overflow-hidden rounded-2xl border border-zinc-800/90 bg-surface-card p-4 text-left transition hover:border-rose-500/40"
          >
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
          </button>

          {/* Sleep */}
          <button
            onClick={() => onSelectMetric('sleep')}
            className="@container/card flex min-w-0 flex-col overflow-hidden rounded-2xl border border-zinc-800/90 bg-surface-card p-4 text-left transition hover:border-indigo-500/40"
          >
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
          </button>

          {/* Fitness / Fatigue / ACWR */}
          <button
            onClick={() => onSelectMetric('workload-ratio-acwr')}
            className="@container/card flex min-w-0 flex-col overflow-hidden rounded-2xl border border-zinc-800/90 bg-surface-card p-4 text-left transition hover:border-violet-500/40"
          >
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
          </button>

          {/* Apple Vitals */}
          <button
            onClick={() => onSelectMetric('wrist-temperature')}
            className="@container/card flex min-w-0 flex-col overflow-hidden rounded-2xl border border-zinc-800/90 bg-surface-card p-4 text-left transition hover:border-emerald-500/40"
          >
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
          </button>

          {/* Daily Steps */}
          <button
            onClick={() => onSelectMetric('steps')}
            className="@container/card flex min-w-0 flex-col overflow-hidden rounded-2xl border border-zinc-800/90 bg-surface-card p-4 text-left transition hover:border-amber-500/40"
          >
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
          </button>
        </div>
      </div>

      {/* Recent Workouts Table */}
      <div className="rounded-2xl border border-zinc-800/90 bg-surface-card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            {t('recentWorkouts14d')}
          </h2>
          <button
            onClick={() => onSelectMetric('workouts-efficiency')}
            className="text-xs text-rose-400 hover:text-rose-300"
          >
            {t('openFullTelemetry')}
          </button>
        </div>
        {!recent_workouts || recent_workouts.length === 0 ? (
          <div className="py-6 text-center text-xs text-zinc-500">{t('noWorkouts14d')}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-800 text-[11px] text-zinc-400">
                <tr>
                  <th className="py-2 pr-3 font-medium">{t('colDate')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colActivity')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colDuration')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colDistance')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colHrAvgMax')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colHrZones')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colTrimp')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colEf')}</th>
                  <th className="py-2 pr-3 font-medium">{t('colDrift')}</th>
                  <th className="py-2 font-medium">{t('colHrr1')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60 text-zinc-200">
                {recent_workouts.map((w) => (
                  <tr key={w.id} className="hover:bg-zinc-800/30">
                    <td className="py-2 pr-3 tabular-nums text-zinc-400">
                      {formatDate(w.start_at, lang)}
                    </td>
                    <td className="py-2 pr-3 font-medium text-white">{w.display_type}</td>
                    <td className="py-2 pr-3 tabular-nums">
                      {w.duration_min ? `${w.duration_min.toFixed(0)}${mUnit}` : '-'}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      {w.distance_km ? `${w.distance_km.toFixed(2)} ${formatUnit('km', lang)}` : '-'}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      {w.hr_avg ? `${w.hr_avg.toFixed(0)} / ${w.hr_max?.toFixed(0) ?? '-'}` : '-'}
                    </td>
                    <td className="py-2 pr-3">
                      <ZoneBar w={w} />
                    </td>
                    <td className="py-2 pr-3 font-semibold tabular-nums text-orange-300">
                      {w.trimp?.toFixed(1) ?? '-'}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{w.ef?.toFixed(2) ?? '-'}</td>
                    <td className="py-2 pr-3 tabular-nums">
                      {w.decoupling_pct !== null && w.decoupling_pct !== undefined
                        ? `${w.decoupling_pct.toFixed(1)}%`
                        : '-'}
                    </td>
                    <td className="py-2 tabular-nums">
                      {w.hrr1_bpm !== null && w.hrr1_bpm !== undefined
                        ? `${w.hrr1_bpm.toFixed(0)} ${formatUnit('bpm', lang)}`
                        : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
