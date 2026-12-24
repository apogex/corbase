import { IconBike, IconRun, IconSwimming } from '@tabler/icons-react'
import { Flag, Info, Minus, Plus } from 'lucide-react'
import { useI18n } from '../i18n/context'
import { useUnits } from '../units/context'
import { formatUnit } from '../utils/format'
import { KM_TO_MI, MI_TO_KM } from '../utils/units'
import {
  DEFAULT_TARGET_TIME,
  DEFAULT_WEEKLY_HOURS,
  MULTI_GOAL_KINDS,
  RUN_GOAL_KINDS,
  computeDaysUntil,
  formatDistanceKmLabel,
  formatPaceForUnit,
  getEffectiveDistanceKm,
  getRaceGoalKindLabel,
  isCustomDistanceKind,
  isRunVdotKind,
  isTriathlonKind,
  isUltraRunGoal,
  parseHmsToMinutes,
  type RaceGoalDraft,
  type RaceGoalKind,
} from '../utils/raceGoal'
import type { ProfilePresetId } from '../utils/summaryLayout'
import { DateInput, NumericStepper, SegmentedControl, TimeHMSInput } from './ui'

function TriathlonEmblem() {
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5" aria-hidden="true">
      <IconSwimming className="h-3.5 w-3.5 text-sky-400" stroke={2} />
      <IconBike className="h-3.5 w-3.5 text-orange-400" stroke={2} />
      <IconRun className="h-3.5 w-3.5 text-emerald-400" stroke={2} />
    </span>
  )
}

interface RaceGoalEditorProps {
  value: RaceGoalDraft
  onChange: (next: RaceGoalDraft) => void
  errors?: Record<string, string>
  showPreview?: boolean
  preset?: ProfilePresetId
  headerTitle?: string
  headerSub?: string
  distanceUnitOverride?: 'km' | 'mi'
}

export function RaceGoalEditor({
  value,
  onChange,
  errors = {},
  showPreview = false,
  preset = 'endurance',
  headerTitle,
  headerSub,
  distanceUnitOverride,
}: RaceGoalEditorProps) {
  const { lang, t } = useI18n()
  const { units } = useUnits()
  const distUnit = distanceUnitOverride ?? units.distance
  const isMi = distUnit === 'mi'
  const paceUnitLabel = formatUnit(isMi ? 'min/mi' : 'min/km', lang)
  const ru = lang === 'ru'

  const activeDistKm = getEffectiveDistanceKm(value.kind, value.distance_km)
  const isCustom = isCustomDistanceKind(value.kind)
  const isUltra = isUltraRunGoal(value.kind, value.distance_km)
  const isRunVdot = isRunVdotKind(value.kind, value.distance_km)
  const isTri = isTriathlonKind(value.kind)
  const parsedGoalMin = parseHmsToMinutes(value.target_time)
  const paceStr = formatPaceForUnit(parsedGoalMin, activeDistKm, distUnit)
  const displayCustomDist = (() => {
    const raw = value.distance_km.trim()
    if (!raw) return ''
    const n = Number(raw)
    if (!Number.isFinite(n)) return raw
    return isMi ? String(Number((n * KM_TO_MI).toFixed(1))) : raw
  })()
  const daysLeft = computeDaysUntil(value.race_date)
  const hasCountdown = daysLeft !== null && daysLeft >= 0
  const weeksLeft = hasCountdown ? Math.ceil(daysLeft / 7) : null
  const weeklyVolNum = Number(value.weekly_hours_target)
  const effectiveWeeklyVol = Number.isFinite(weeklyVolNum) && weeklyVolNum >= 1 ? weeklyVolNum : 0

  const selectKind = (nextKind: RaceGoalKind) => {
    if (nextKind === 'custom_event') {
      const enteringCustom = !isCustomDistanceKind(value.kind)
      const nextDist = enteringCustom ? '50' : value.distance_km
      const nextIsRun = isRunVdotKind(nextKind, nextDist)
      onChange({
        ...value,
        kind: nextKind,
        distance_km: nextDist,
        target_time: nextIsRun
          ? value.target_time || DEFAULT_TARGET_TIME.run_custom
          : '',
        weekly_hours_target: nextIsRun
          ? ''
          : value.weekly_hours_target.trim() || String(DEFAULT_WEEKLY_HOURS.custom_event),
      })
      return
    }
    const nextIsRun = isRunVdotKind(nextKind, value.distance_km)
    onChange({
      ...value,
      kind: nextKind,
      target_time:
        nextIsRun
          ? value.kind === nextKind
            ? value.target_time
            : DEFAULT_TARGET_TIME[nextKind] || '3:30:00'
          : '',
      weekly_hours_target:
        !nextIsRun
          ? value.weekly_hours_target.trim() || String(DEFAULT_WEEKLY_HOURS[nextKind] || 10)
          : '',
    })
  }

  const stepWeeklyHours = (delta: -1 | 1) => {
    const base = effectiveWeeklyVol > 0 ? effectiveWeeklyVol : DEFAULT_WEEKLY_HOURS[value.kind] || 10
    const next = Math.min(50, Math.max(1, Math.round(base + delta)))
    onChange({ ...value, weekly_hours_target: String(next) })
  }

  const inputCls =
    'h-9 w-full rounded-control border border-zinc-800 bg-surface-canvas px-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none'

  const countdownBadge =
    daysLeft !== null && daysLeft > 0
      ? `T-${daysLeft} ${t('goalDaysShort')} (${Math.ceil(daysLeft / 7)} ${t('goalWeeksShort')})`
      : daysLeft === 0
        ? t('goalRaceDay')
        : t('goalNoDateBadge')

  const distPillText = activeDistKm ? formatDistanceKmLabel(activeDistKm, lang, distUnit) : ''
  const previewTitle = value.name.trim() || getRaceGoalKindLabel(value.kind, lang, activeDistKm, distUnit)

  const toggle = (
    <SegmentedControl<'no' | 'yes'>
      ariaLabel={t('goalSectionTitle')}
      size="md"
      className="shrink-0"
      value={value.enabled ? 'yes' : 'no'}
      onChange={(next) => onChange({ ...value, enabled: next === 'yes' })}
      options={[
        { value: 'no', label: t('goalNoTitle') },
        { value: 'yes', label: t('goalYesTitle') },
      ]}
    />
  )

  return (
    <div className="space-y-3.5">
      {/* Header row aligned with rest of Corbase wizard + compact inline SegmentedControl */}
      {headerTitle ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-white">{headerTitle}</h3>
            {headerSub && <p className="mt-0.5 text-xs text-zinc-400">{headerSub}</p>}
          </div>
          {toggle}
        </div>
      ) : (
        <div className="flex flex-wrap items-center">{toggle}</div>
      )}

      {value.enabled && (
        <div className="space-y-3 rounded-xl border border-zinc-800 bg-surface-canvas p-3.5">
          {/* Balanced single-row segmented bar: Running + Triathlon */}
          <div className="flex flex-wrap items-end gap-3.5">
            <div className="max-w-full shrink-0 space-y-1.5">
              <div className="text-xs font-medium text-zinc-400">{t('goalGroupRun')}</div>
              <SegmentedControl<RaceGoalKind>
                ariaLabel={t('goalGroupRun')}
                size="md"
                wrap
                value={isTri ? null : isCustom ? 'custom_event' : value.kind}
                onChange={selectKind}
                options={RUN_GOAL_KINDS.map((gk) => ({
                  value: gk,
                  label:
                    gk === 'custom_event'
                      ? ru
                        ? 'Свой старт'
                        : 'Custom event'
                      : getRaceGoalKindLabel(gk, lang),
                }))}
              />
            </div>

            <div className="min-w-[200px] flex-1 space-y-1.5 sm:border-l sm:border-zinc-800 sm:pl-3.5">
              <div className="text-xs font-medium text-zinc-400">{t('goalGroupMulti')}</div>
              <SegmentedControl<RaceGoalKind>
                ariaLabel={t('goalGroupMulti')}
                size="md"
                fullWidth
                value={isTri ? value.kind : null}
                onChange={selectKind}
                options={MULTI_GOAL_KINDS.map((gk) => ({
                  value: gk,
                  label: getRaceGoalKindLabel(gk, lang),
                }))}
              />
            </div>
          </div>

          {/* Dynamic inputs */}
          <div className="space-y-2.5 border-t border-zinc-800 pt-2.5">
            {isTri ? (
              <>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div className="space-y-1 text-xs">
                    <label className="block font-medium text-zinc-400">{t('goalEventNameLabel')}</label>
                    <input
                      type="text"
                      maxLength={60}
                      value={value.name}
                      onChange={(e) => onChange({ ...value, name: e.target.value })}
                      placeholder={t('goalMultiPlaceholder')}
                      className={inputCls}
                    />
                  </div>
                  <div className="space-y-1 text-xs">
                    <label className="block font-medium text-zinc-400">{t('goalDateLabel')}</label>
                    <DateInput
                      value={value.race_date}
                      onChange={(iso) => onChange({ ...value, race_date: iso })}
                      ariaLabel={t('goalDateLabel')}
                      hasError={Boolean(errors['race_goal.race_date'])}
                    />
                  </div>
                  <div className="space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-zinc-400">{t('goalWeeklyVolLabel')}</span>
                      {value.weekly_hours_target.trim() && (
                        <button
                          type="button"
                          onClick={() => onChange({ ...value, weekly_hours_target: '' })}
                          className="text-[10.5px] text-zinc-500 hover:text-zinc-300"
                        >
                          {ru ? 'Сбросить' : 'Clear'}
                        </button>
                      )}
                    </div>
                    <div
                      className={`flex h-9 items-center overflow-hidden rounded-lg border bg-surface-card ${
                        errors['race_goal.weekly_hours_target'] ? 'border-rose-500/70' : 'border-zinc-800'
                      }`}
                    >
                      <button
                        type="button"
                        aria-label="Decrease weekly hours"
                        onClick={() => stepWeeklyHours(-1)}
                        className="flex h-full w-8 shrink-0 items-center justify-center border-r border-zinc-800 text-zinc-400 transition hover:text-zinc-100"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="flex-1 text-center text-xs font-semibold tabular-nums text-zinc-100">
                        {effectiveWeeklyVol > 0
                          ? `${effectiveWeeklyVol} ${t('goalHrsPerWeek')}`
                          : ru ? 'Не задан' : 'Not set'}
                      </span>
                      <button
                        type="button"
                        aria-label="Increase weekly hours"
                        onClick={() => stepWeeklyHours(1)}
                        className="flex h-full w-8 shrink-0 items-center justify-center border-l border-zinc-800 text-zinc-400 transition hover:text-zinc-100"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
                <p className="inline-flex items-start gap-1.5 text-xs text-zinc-400">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <span>{t('goalHonestNote')}</span>
                </p>
              </>
            ) : (
              <>
                <div className={`grid grid-cols-1 gap-2.5 ${isCustom ? 'sm:grid-cols-2' : ''}`}>
                  <div className="space-y-1 text-xs">
                    <label className="block font-medium text-zinc-400">{t('goalEventNameLabel')}</label>
                    <input
                      type="text"
                      maxLength={60}
                      value={value.name}
                      onChange={(e) => onChange({ ...value, name: e.target.value })}
                      placeholder={
                        isUltra
                          ? t('goalUltraPlaceholder')
                          : isCustom
                            ? t('goalCustomEventPlaceholder')
                            : t('goalRunPlaceholder')
                      }
                      className={inputCls}
                    />
                  </div>
                  {isCustom && (
                    <div className="space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <label className="font-medium text-zinc-400">
                          {t('goalDistanceOptionalLabel')}
                        </label>
                        {value.distance_km.trim() && (
                          <button
                            type="button"
                            onClick={() =>
                              onChange({
                                ...value,
                                distance_km: '',
                                target_time: '',
                                weekly_hours_target:
                                  value.weekly_hours_target || String(DEFAULT_WEEKLY_HOURS.custom_event),
                              })
                            }
                            className="text-[10.5px] text-zinc-500 hover:text-zinc-300"
                          >
                            {ru ? 'Сбросить' : 'Clear'}
                          </button>
                        )}
                      </div>
                      <NumericStepper
                        value={displayCustomDist}
                        allowDecimal
                        min={isMi ? 0.6 : 1}
                        max={isMi ? Number((300 * KM_TO_MI).toFixed(1)) : 300}
                        maxDecimals={1}
                        fallback={isMi ? Number((50 * KM_TO_MI).toFixed(1)) : 50}
                        placeholder={isMi ? String(Number((50 * KM_TO_MI).toFixed(1))) : '50'}
                        suffix={formatUnit(distUnit, lang)}
                        hasError={Boolean(errors['race_goal.distance_km'])}
                        ariaLabel={t('goalDistanceOptionalLabel')}
                        className="bg-surface-card"
                        onChange={(clean) => {
                          const canonicalKm = (() => {
                            if (!clean.trim()) return ''
                            const n = Number(clean)
                            if (!Number.isFinite(n)) return clean
                            return isMi ? String(Number((n * MI_TO_KM).toFixed(1))) : clean
                          })()
                          const nextRunVdot = isRunVdotKind(value.kind, canonicalKm)
                          onChange({
                            ...value,
                            distance_km: canonicalKm,
                            target_time: nextRunVdot
                              ? value.target_time || DEFAULT_TARGET_TIME.run_custom
                              : '',
                            weekly_hours_target: nextRunVdot
                              ? ''
                              : value.weekly_hours_target || String(DEFAULT_WEEKLY_HOURS.custom_event),
                          })
                        }}
                      />
                      {errors['race_goal.distance_km'] && (
                        <p className="text-[10.5px] text-rose-400">{errors['race_goal.distance_km']}</p>
                      )}
                    </div>
                  )}
                </div>

                {isRunVdot ? (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div className="space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-zinc-400">
                          {t('goalTargetTimeLabel')} ({t('timeFormatHMS')})
                        </span>
                        <span className="tabular-nums text-[11px] text-orange-400">
                          {paceStr} {paceUnitLabel}
                        </span>
                      </div>
                      <TimeHMSInput
                        value={value.target_time}
                        onChange={(val) => onChange({ ...value, target_time: val })}
                        hasError={Boolean(errors['race_goal.target_time'])}
                        ariaLabel={t('goalTargetTimeLabel')}
                        allowEmpty
                        className="rounded-lg bg-surface-card"
                      />
                      {errors['race_goal.target_time'] && (
                        <p className="text-[10.5px] text-rose-400">{errors['race_goal.target_time']}</p>
                      )}
                    </div>

                    <div className="space-y-1 text-xs">
                      <label className="block font-medium text-zinc-400">{t('goalDateLabel')}</label>
                      <DateInput
                        value={value.race_date}
                        onChange={(iso) => onChange({ ...value, race_date: iso })}
                        ariaLabel={t('goalDateLabel')}
                        hasError={Boolean(errors['race_goal.race_date'])}
                      />
                      {errors['race_goal.race_date'] && (
                        <p className="text-[10.5px] text-rose-400">{errors['race_goal.race_date']}</p>
                      )}
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="space-y-1 text-xs">
                        <label className="block font-medium text-zinc-400">{t('goalDateLabel')}</label>
                        <DateInput
                          value={value.race_date}
                          onChange={(iso) => onChange({ ...value, race_date: iso })}
                          ariaLabel={t('goalDateLabel')}
                          hasError={Boolean(errors['race_goal.race_date'])}
                        />
                      </div>

                      <div className="space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-zinc-400">{t('goalWeeklyVolLabel')}</span>
                          {value.weekly_hours_target.trim() && (
                            <button
                              type="button"
                              onClick={() => onChange({ ...value, weekly_hours_target: '' })}
                              className="text-[10.5px] text-zinc-500 hover:text-zinc-300"
                            >
                              {ru ? 'Сбросить' : 'Clear'}
                            </button>
                          )}
                        </div>
                        <div
                          className={`flex h-9 items-center overflow-hidden rounded-lg border bg-surface-card ${
                            errors['race_goal.weekly_hours_target'] ? 'border-rose-500/70' : 'border-zinc-800'
                          }`}
                        >
                          <button
                            type="button"
                            aria-label="Decrease weekly hours"
                            onClick={() => stepWeeklyHours(-1)}
                            className="flex h-full w-8 shrink-0 items-center justify-center border-r border-zinc-800 text-zinc-400 transition hover:text-zinc-100"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="flex-1 text-center text-xs font-semibold tabular-nums text-zinc-100">
                            {effectiveWeeklyVol > 0
                              ? `${effectiveWeeklyVol} ${t('goalHrsPerWeek')}`
                              : ru ? 'Не задан' : 'Not set'}
                          </span>
                          <button
                            type="button"
                            aria-label="Increase weekly hours"
                            onClick={() => stepWeeklyHours(1)}
                            className="flex h-full w-8 shrink-0 items-center justify-center border-l border-zinc-800 text-zinc-400 transition hover:text-zinc-100"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                    <p className="inline-flex items-start gap-1.5 text-xs text-zinc-400">
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span>{t('goalUltraNote')}</span>
                    </p>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Informative Hero preview (eyebrow strictly outside the card) */}
      {showPreview && (
        <div className="space-y-1.5 pt-1">
          <div className="text-[10.5px] font-medium uppercase tracking-wider text-zinc-500">
            {t('goalPreviewLabel')}
          </div>
          {!value.enabled ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-surface-canvas p-3.5">
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-semibold text-zinc-400">
                  {preset === 'wellness' || preset === 'fitness'
                    ? t('wTitleSleepRhythm')
                    : 'VO2Max'}
                </div>
                <div className="text-base font-semibold tabular-nums text-zinc-100">
                  {preset === 'wellness' || preset === 'fitness'
                    ? (ru ? '7ч 42м' : '7h 42m')
                    : `48.6 ${formatUnit('mL/kg·min', lang)}`}
                </div>
                <p className="text-xs text-zinc-400">
                  {preset === 'wellness' || preset === 'fitness'
                    ? t('goalNoPreviewSleep')
                    : t('goalNoPreviewVo2')}
                </p>
              </div>
              <span className="shrink-0 rounded-full border border-emerald-500/60 px-2.5 py-0.5 text-xs font-medium text-emerald-400">
                {t('goalNoPreviewBadge')}
              </span>
            </div>
          ) : isRunVdot ? (
            <>
              <div className="space-y-2.5 rounded-xl border border-zinc-800 bg-surface-canvas p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-zinc-100">
                    <Flag className="h-3.5 w-3.5 text-orange-400" />
                    <span>{previewTitle}</span>
                    {value.name.trim() && distPillText && (
                      <span className="rounded-full border border-zinc-800 bg-surface-card px-2 py-0.5 text-[11px] font-medium text-zinc-400">
                        {distPillText}
                      </span>
                    )}
                  </div>
                  <span className="rounded-full border border-zinc-800 bg-surface-card px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-zinc-400">
                    {countdownBadge}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2.5 text-xs">
                  <div>
                    <div className="text-zinc-400">{t('goalTargetTimeLabel')}</div>
                    <div className="mt-0.5 text-sm font-semibold tabular-nums text-zinc-100">
                      {value.target_time.trim() || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-400">Run VDOT</div>
                    <div className="mt-0.5 text-sm font-semibold tabular-nums text-orange-400">
                      {ru ? 'по пробежкам' : 'from runs'}
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-400">{t('goalTargetPaceLabel')}</div>
                    <div className="mt-0.5 text-sm font-semibold tabular-nums text-zinc-100">
                      {paceStr} {paceUnitLabel}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 pt-2 text-[11px] text-zinc-400">
                  <span>{ru ? 'Оценка на основе последних 42 дн. пробежек' : 'Based on outdoor runs over the last 42 days'}</span>
                  <span className="tabular-nums text-zinc-300">
                    {hasCountdown && weeksLeft !== null
                      ? `${weeksLeft} ${t('goalWeeksShort')}`
                      : t('goalNoDateBadge')}
                  </span>
                </div>
              </div>
              <p className="text-xs text-zinc-500">{t('goalFallbackCaption')}</p>
            </>
          ) : (
            <div className="space-y-2.5 rounded-xl border border-zinc-800 bg-surface-canvas p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-zinc-100">
                  {isTri ? (
                    <TriathlonEmblem />
                  ) : (
                    <Flag className="h-3.5 w-3.5 text-orange-400" />
                  )}
                  <span>{previewTitle}</span>
                  {value.name.trim() && distPillText && (
                    <span className="rounded-full border border-zinc-800 bg-surface-card px-2 py-0.5 text-[11px] font-medium tabular-nums text-zinc-400">
                      {distPillText}
                    </span>
                  )}
                </div>
                <span className="rounded-full border border-orange-500/60 bg-surface-card px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-orange-400">
                  {countdownBadge}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-zinc-400">{t('goalAvg4wLabel')}</span>
                <span className="font-semibold tabular-nums text-zinc-100">
                  {effectiveWeeklyVol > 0
                    ? `${ru ? 'цель' : 'target'} ${effectiveWeeklyVol} ${t('goalHrsPerWeek')}`
                    : t('goalEventReadinessLabel')}
                </span>
              </div>
              <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-surface-card">
                {isTri ? (
                  <>
                    <div className="w-[18%] bg-sky-400" />
                    <div className="w-[52%] bg-orange-500" />
                    <div className="w-[30%] bg-emerald-400" />
                  </>
                ) : (
                  <div className="h-full w-2/3 rounded-full bg-orange-500" />
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-zinc-400">
                <span>
                  {isTri
                    ? `${t('goalSwimLabel')} · ${t('goalBikeLabel')} · ${t('goalRunLabel')}`
                    : t('goalEventReadinessLabel')}
                </span>
                <span className="font-medium text-emerald-400">ACWR · {t('goalEventReadinessLabel')}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
