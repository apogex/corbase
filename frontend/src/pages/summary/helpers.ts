import type { TranslationKey } from '../../i18n/translations'
import { formatDurationHM } from '../../utils/format'
import type { SummaryWidgetId } from '../../utils/summaryLayout'

export function parseStatusDot(raw: string): { dotClass: string; text: string } {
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

export function formatDebtHM(debtMin: number, lang: 'en' | 'ru'): string {
  const sign = debtMin > 0 ? '-' : debtMin < 0 ? '+' : ''
  const abs = Math.round(Math.abs(debtMin))
  if (abs === 0) return lang === 'ru' ? '0м' : '0m'
  return `${sign}${formatDurationHM(abs, lang)}`
}

export function buildWidgetMeta(
  t: (key: TranslationKey) => string,
): Record<SummaryWidgetId, { title: string; desc: string }> {
  return {
    recovery: { title: t('recoveryScore'), desc: t('wDescRecovery') },
    budget: { title: t('nextWeekBudget'), desc: t('wDescBudget') },
    marathon: { title: t('marathonForecast'), desc: t('wDescMarathon') },
    hrv: { title: t('overnightHrv'), desc: t('wDescHrv') },
    rhr: { title: t('restingHeartRate'), desc: t('wDescRhr') },
    sleep: { title: t('sleepArchitecture'), desc: t('wDescSleep') },
    acwr: { title: t('fitnessFatigueAcwr'), desc: t('wDescAcwr') },
    vitals: { title: t('appleVitalsGait'), desc: t('wDescVitals') },
    steps: { title: t('dailyStepsDedup'), desc: t('wDescSteps') },
    sleep_rhythm: { title: t('wTitleSleepRhythm'), desc: t('wDescSleepRhythm') },
    vo2max: { title: t('wTitleVo2max'), desc: t('wDescVo2max') },
    blood_pressure: { title: t('wTitleBp'), desc: t('wDescBp') },
    body_weight: { title: t('wTitleWeight'), desc: t('wDescWeight') },
    recent_journal: { title: t('wTitleJournal'), desc: t('wDescJournal') },
    training_plan: { title: t('wTitlePlan'), desc: t('wDescPlan') },
    effort_cost: { title: t('wTitleEffortCost'), desc: t('wDescEffortCost') },
  }
}
