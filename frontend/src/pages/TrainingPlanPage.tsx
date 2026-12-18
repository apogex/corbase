import { useCallback, useEffect, useMemo, useState, type DragEvent, type FormEvent } from 'react'
import {
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Clock,
  GripVertical,
  Loader2,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import {
  api,
  type CalendarDay,
  type CalendarSession,
  type PlanSessionStatus,
  type TrainingPlanResponse,
} from '../api/client'
import { SportCombobox } from '../components/SportCombobox'
import { SportIcon } from '../components/SportIcon'
import { useI18n } from '../i18n/context'
import { translations } from '../i18n/translations'
import { formatDate, formatDateRange, formatDurationHM } from '../utils/format'
import { getSportStyle } from '../utils/sportStyle'

interface TrainingPlanPageProps {
  refreshKey: number
  focusWeekStart?: string | null
  onClearFocusWeek?: () => void
}

function addDaysIso(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return dt.toISOString().slice(0, 10)
}

function mondayOfIso(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  const wd = (dt.getUTCDay() + 6) % 7
  dt.setUTCDate(dt.getUTCDate() - wd)
  return dt.toISOString().slice(0, 10)
}

const STATUS_COLORS: Record<PlanSessionStatus, string> = {
  completed: '#10b981',
  partial: '#f59e0b',
  missed: '#f43f5e',
  planned: '#ff9f0a',
  unplanned: '#a855f7',
}

export function TrainingPlanPage({
  refreshKey,
  focusWeekStart,
  onClearFocusWeek,
}: TrainingPlanPageProps) {
  const { lang, t } = useI18n()
  const [data, setData] = useState<TrainingPlanResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [weeksToShow, setWeeksToShow] = useState<2 | 3>(2)
  const [anchorMonday, setAnchorMonday] = useState<string | null>(null)
  const [sportFilter, setSportFilter] = useState<string>('all')
  const [selectedDay, setSelectedDay] = useState<string>('')
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null)

  // Drag & drop state
  const [dragInfo, setDragInfo] = useState<{ sessionId: string; fromDay: string } | null>(null)
  const [dragOverDay, setDragOverDay] = useState<string | null>(null)

  // Edit & Add forms
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editSport, setEditSport] = useState('')
  const [editTitle, setEditTitle] = useState('')
  const [editMin, setEditMin] = useState('45')
  const [editTrimp, setEditTrimp] = useState('50')
  const [editDetail, setEditDetail] = useState('')
  const [editNote, setEditNote] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)

  const [newSport, setNewSport] = useState(lang === 'ru' ? 'Велотренажёр' : 'Indoor Cycling')
  const [newTitle, setNewTitle] = useState('')
  const [newMin, setNewMin] = useState('45')
  const [newTrimp, setNewTrimp] = useState('55')
  const [newDetail, setNewDetail] = useState('')
  const [newNote, setNewNote] = useState('')
  const [submittingAdd, setSubmittingAdd] = useState(false)

  const [confirmClearWeek, setConfirmClearWeek] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState(false)

  // Sync default sport label placeholder when language switches if user hasn't edited it
  useEffect(() => {
    setNewSport((prev) => {
      if (prev === 'Indoor Cycling' && lang === 'ru') return 'Велотренажёр'
      if (prev === 'Велотренажёр' && lang === 'en') return 'Indoor Cycling'
      return prev
    })
  }, [lang])

  // If AI applied a plan to a specific week outside current anchor, focus it cleanly
  useEffect(() => {
    if (!focusWeekStart) return
    const targetMon = mondayOfIso(focusWeekStart)
    setAnchorMonday(targetMon)
    setSelectedDay(focusWeekStart)
    onClearFocusWeek?.()
  }, [focusWeekStart, onClearFocusWeek])

  const loadPlan = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      setError(null)
      try {
        const opts = anchorMonday
          ? {
              start: addDaysIso(anchorMonday, -7),
              end: addDaysIso(anchorMonday, 13),
              lang,
            }
          : { lang }
        const res = await api.getTrainingPlan(opts)
        setData(res)
        setSelectedDay((prev) => {
          const allDays = res.weeks.flatMap((w) => w.days.map((d) => d.day))
          if (prev && allDays.includes(prev)) return prev
          return allDays.includes(res.today) ? res.today : allDays[0] ?? res.today
        })
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load training plan')
      } finally {
        setLoading(false)
      }
    },
    [anchorMonday, lang],
  )

  useEffect(() => {
    void loadPlan(data !== null)
  }, [loadPlan, refreshKey])

  const visibleWeeks = useMemo(() => {
    if (!data) return []
    if (weeksToShow === 3 || data.weeks.length <= 2) return data.weeks
    return data.weeks.slice(1)
  }, [data, weeksToShow])

  const availableSports = useMemo(() => {
    const set = new Set<string>()
    for (const w of visibleWeeks) {
      for (const d of w.days) {
        for (const s of d.sessions) {
          if (s.sport) set.add(s.sport)
        }
      }
    }
    return Array.from(set)
  }, [visibleWeeks])

  useEffect(() => {
    if (sportFilter !== 'all' && !availableSports.includes(sportFilter)) {
      setSportFilter('all')
    }
  }, [availableSports, sportFilter])

  const selectedDayObj: CalendarDay | null = useMemo(() => {
    if (!data) return null
    for (const w of data.weeks) {
      for (const d of w.days) {
        if (d.day === selectedDay) return d
      }
    }
    return null
  }, [data, selectedDay])

  const statusLabel = (st: PlanSessionStatus): string => {
    switch (st) {
      case 'completed':
        return t('planStatusDone')
      case 'partial':
        return t('planStatusPartial')
      case 'missed':
        return t('planStatusMissed')
      case 'planned':
        return t('planStatusPlanned')
      case 'unplanned':
        return t('planStatusBonus')
    }
  }

  const fmtActualSummary = (s: CalendarSession): string => {
    const a = s.actual
    if (!a) return ''
    const parts: string[] = []
    if (a.distance_km && a.distance_km > 0) parts.push(`${a.distance_km.toFixed(1)} km`)
    if (a.power_avg && a.power_avg > 0) parts.push(`${Math.round(a.power_avg)}W`)
    if (a.hr_avg && a.hr_avg > 0) parts.push(`${Math.round(a.hr_avg)} bpm`)
    return parts.join(' · ')
  }

  const shiftWeekBy = (deltaWeeks: number) => {
    const baseMon =
      anchorMonday ??
      (data?.weeks[1]?.week_start || (data?.today ? mondayOfIso(data.today) : null))
    if (!baseMon) return
    setAnchorMonday(addDaysIso(baseMon, deltaWeeks * 7))
  }

  const jumpToCurrentWeek = () => {
    setAnchorMonday(null)
    if (data?.today) setSelectedDay(data.today)
  }

  const movePlannedSession = async (sessionId: string, fromDay: string, toDay: string) => {
    if (!sessionId || !toDay || fromDay === toDay) return
    setBusyAction(true)
    setError(null)
    try {
      await api.updatePlanSession(sessionId, { day: toDay })
      setSelectedDay(toDay)
      setSelectedSessionId(sessionId)
      await loadPlan(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to move workout')
    } finally {
      setBusyAction(false)
    }
  }

  const handleDropOnDay = (e: DragEvent<HTMLDivElement>, targetDay: string) => {
    e.preventDefault()
    const payloadId = dragInfo?.sessionId || e.dataTransfer.getData('text/hm-session-id')
    const payloadFrom = dragInfo?.fromDay || e.dataTransfer.getData('text/hm-from-day')
    setDragInfo(null)
    setDragOverDay(null)
    if (payloadId && payloadFrom && payloadFrom !== targetDay) {
      void movePlannedSession(payloadId, payloadFrom, targetDay)
    }
  }

  const startEdit = (s: CalendarSession) => {
    if (!s.plan) return
    setEditingId(s.id)
    setEditSport(s.sport)
    setEditTitle(s.title)
    setEditMin(String(s.plan.duration_min))
    setEditTrimp(String(s.plan.trimp))
    setEditDetail(s.plan.detail)
    setEditNote(s.plan.note)
  }

  const handleSaveEdit = async (e: FormEvent, sessionId: string) => {
    e.preventDefault()
    setSavingEdit(true)
    setError(null)
    try {
      await api.updatePlanSession(sessionId, {
        sport: editSport.trim(),
        title: editTitle.trim(),
        duration_min: Number(editMin) || 45,
        trimp: Math.max(0, Number(editTrimp) || 0),
        detail: editDetail.trim(),
        note: editNote.trim(),
      })
      setEditingId(null)
      await loadPlan(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save changes')
    } finally {
      setSavingEdit(false)
    }
  }

  const handleDeleteSession = async (sessionId: string) => {
    setBusyAction(true)
    setError(null)
    try {
      await api.deletePlanSession(sessionId)
      if (editingId === sessionId) setEditingId(null)
      if (selectedSessionId === sessionId) setSelectedSessionId(null)
      await loadPlan(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete workout')
    } finally {
      setBusyAction(false)
    }
  }

  const handleAddSession = async (e: FormEvent) => {
    e.preventDefault()
    if (!selectedDay) return
    const sport = newSport.trim() || (lang === 'ru' ? 'Тренировка' : 'Workout')
    const title = newTitle.trim() || sport
    setSubmittingAdd(true)
    setError(null)
    try {
      const res = await api.createPlanSession({
        day: selectedDay,
        sport,
        title,
        duration_min: Math.max(5, Math.min(600, Math.round(Number(newMin) || 45))),
        trimp: Math.max(0, Math.min(600, Math.round(Number(newTrimp) || 0))),
        detail: newDetail.trim(),
        note: newNote.trim(),
        source: 'manual',
      })
      setNewTitle('')
      setNewDetail('')
      setNewNote('')
      setSelectedSessionId(res.session.id)
      await loadPlan(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add workout')
    } finally {
      setSubmittingAdd(false)
    }
  }

  const handleClearWeek = async (weekStart: string, weekEnd: string) => {
    setBusyAction(true)
    setError(null)
    try {
      await api.clearPlanRange(weekStart, weekEnd)
      setConfirmClearWeek(null)
      await loadPlan(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear week')
    } finally {
      setBusyAction(false)
    }
  }

  const kpis = data?.current_week_kpis
  const weekdayLabels = translations[lang].journalWeekdaysShort
  const sportSuggestions = data?.known_sports ?? []

  if (loading && !data) {
    return (
      <div className="flex h-full items-center justify-center p-10 text-sm text-zinc-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-orange-400" />
        <span>{t('loadingTelemetry')}</span>
      </div>
    )
  }

  const totalMixMinutes = Math.max(
    1,
    kpis?.sport_mix.reduce((sum, item) => sum + item.minutes, 0) ?? 0,
  )
  const complianceColor =
    (kpis?.compliance_pct ?? 100) >= 80
      ? '#10b981'
      : (kpis?.compliance_pct ?? 100) >= 50
        ? '#f59e0b'
        : '#f43f5e'
  const trimpPct = kpis?.planned_trimp
    ? Math.min(100, Math.round((kpis.actual_trimp / Math.max(1, kpis.planned_trimp)) * 100))
    : 0
  const timePct = kpis?.planned_min
    ? Math.min(100, Math.round((kpis.actual_min / Math.max(1, kpis.planned_min)) * 100))
    : 0

  return (
    <div className="w-full space-y-5 p-6">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-800/90 bg-surface-card p-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
            <CalendarRange className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
              {t('trainingPlan')}
            </h1>
            <p className="mt-0.5 text-xs text-zinc-400">{t('planSubtitle')}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Week navigation stepper */}
          <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/90 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => shiftWeekBy(-1)}
              title={t('planPrevWeek')}
              className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 transition hover:bg-zinc-800 hover:text-white"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={jumpToCurrentWeek}
              className={`h-6 rounded-md px-2.5 font-medium transition ${
                anchorMonday === null
                  ? 'bg-zinc-800 text-white'
                  : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-white'
              }`}
            >
              {t('planTodayBtn')}
            </button>
            <button
              type="button"
              onClick={() => shiftWeekBy(1)}
              title={t('planNextWeek')}
              className="flex h-6 w-6 items-center justify-center rounded-md text-zinc-400 transition hover:bg-zinc-800 hover:text-white"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* 2 Weeks | 3 Weeks toggle */}
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-zinc-800 bg-zinc-900/90 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setWeeksToShow(2)}
              className={`h-6 rounded-md px-2.5 font-medium transition ${
                weeksToShow === 2
                  ? 'bg-orange-500 font-semibold text-black'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {t('planTwoWeeks')}
            </button>
            <button
              type="button"
              onClick={() => setWeeksToShow(3)}
              className={`h-6 rounded-md px-2.5 font-medium transition ${
                weeksToShow === 3
                  ? 'bg-orange-500 font-semibold text-black'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {t('planThreeWeeks')}
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-surface-card px-4 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* 4 Universal Multi-Sport KPI Cards */}
      {kpis && (
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col justify-between gap-2 rounded-xl border border-zinc-800/80 bg-surface-card p-4">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>{t('planCompliance')}</span>
              <span
                className="rounded-full border border-zinc-800 bg-surface-canvas px-2 py-0.5 text-[11px] font-semibold tabular-nums"
                style={{ color: complianceColor }}
              >
                {kpis.compliance_pct}%
              </span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums text-white">
                {kpis.done_count}/{kpis.elapsed_planned_count}
              </span>
              <span className="text-xs text-zinc-500">{t('planSessionsElapsed')}</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full transition-all"
                style={{ width: `${kpis.compliance_pct}%`, backgroundColor: complianceColor }}
              />
            </div>
          </div>

          <div className="flex flex-col justify-between gap-2 rounded-xl border border-zinc-800/80 bg-surface-card p-4">
            <div className="flex items-center justify-between gap-2 text-xs text-zinc-400">
              <span>{t('planCurrentTrimp')}</span>
              {kpis.safe_trimp_min !== null && kpis.safe_trimp_max !== null && (
                <span className="text-[11px] tabular-nums text-zinc-500">
                  {t('planSafeTarget')}: {kpis.safe_trimp_min}–{kpis.safe_trimp_max}
                </span>
              )}
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums text-white">
                {kpis.actual_trimp}
              </span>
              <span className="text-xs tabular-nums text-zinc-500">
                / {kpis.planned_trimp} {t('planPlannedSuffix')}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-sky-400 transition-all"
                style={{ width: `${trimpPct}%` }}
              />
            </div>
          </div>

          <div className="flex flex-col justify-between gap-2 rounded-xl border border-zinc-800/80 bg-surface-card p-4">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>{t('planCurrentTime')}</span>
              <Clock className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums text-white">
                {formatDurationHM(kpis.actual_min, lang)}
              </span>
              <span className="text-xs tabular-nums text-zinc-500">
                / {formatDurationHM(kpis.planned_min, lang)}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-emerald-400 transition-all"
                style={{ width: `${timePct}%` }}
              />
            </div>
          </div>

          <div className="flex flex-col justify-between gap-2 rounded-xl border border-zinc-800/80 bg-surface-card p-4">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>{t('planActiveMix')}</span>
              {kpis.acwr !== null && (
                <span className="text-[11px] font-medium tabular-nums text-emerald-400">
                  ACWR {kpis.acwr.toFixed(2)}
                </span>
              )}
            </div>
            <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-zinc-900">
              {kpis.sport_mix.map((item) => (
                <div
                  key={item.sport}
                  title={`${item.sport}: ${formatDurationHM(item.minutes, lang)}`}
                  style={{
                    width: `${(item.minutes / totalMixMinutes) * 100}%`,
                    backgroundColor: getSportStyle(item.raw_sport || item.sport).color,
                  }}
                />
              ))}
            </div>
            <div className="truncate text-xs tabular-nums text-zinc-400">
              {kpis.sport_mix.length > 0
                ? kpis.sport_mix
                    .map((item) => `${item.sport} ${formatDurationHM(item.minutes, lang)}`)
                    .join(' · ')
                : t('planNoWorkoutsMix')}
            </div>
          </div>
        </section>
      )}

      {/* Status Legend + Drag Hint + Dynamic Sport Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800/80 bg-surface-card px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-zinc-400">
          {(['completed', 'partial', 'missed', 'planned', 'unplanned'] as PlanSessionStatus[]).map(
            (st) => (
              <span key={st} className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: STATUS_COLORS[st] }}
                />
                <span>{statusLabel(st)}</span>
              </span>
            ),
          )}
          <span className="hidden text-zinc-700 sm:inline">|</span>
          <span className="font-medium text-zinc-200">{t('planDragHint')}</span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setSportFilter('all')}
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              sportFilter === 'all'
                ? 'bg-orange-500 font-semibold text-black'
                : 'text-zinc-400 hover:bg-zinc-800/70 hover:text-white'
            }`}
          >
            {t('planFilterAll')}
          </button>
          {availableSports.map((sp) => (
            <button
              key={sp}
              type="button"
              onClick={() => setSportFilter(sp)}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                sportFilter === sp
                  ? 'bg-orange-500 font-semibold text-black'
                  : 'text-zinc-400 hover:bg-zinc-800/70 hover:text-white'
              }`}
            >
              {sp}
            </button>
          ))}
        </div>
      </div>

      {/* Calendar Weeks */}
      <section className="space-y-4">
        {visibleWeeks.map((w, wIdx) => {
          const hasPlanned = w.days.some((d) => d.sessions.some((s) => s.plan !== null))
          const isNextWeekCard = wIdx === visibleWeeks.length - 1 && !w.is_current && !hasPlanned

          return (
            <div
              key={w.week_start}
              className="space-y-3 rounded-xl border border-zinc-800/80 bg-surface-card p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-white">
                    {formatDateRange(w.week_start, w.week_end, lang)}
                  </h2>
                  {w.is_current && (
                    <span className="rounded-full border border-orange-500/50 bg-surface-canvas px-2 py-0.5 text-[11px] font-medium text-orange-400">
                      {t('planCurrentWeekBadge')}
                    </span>
                  )}
                  {isNextWeekCard && (
                    <span className="rounded-full border border-zinc-800 bg-surface-canvas px-2.5 py-0.5 text-[11px] text-zinc-400">
                      {t('planNextWeekEmptyHint')}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums text-zinc-400">
                  <span>
                    {t('planTimeLabel')}:{' '}
                    <b className="text-white">{formatDurationHM(w.actual_min, lang)}</b> /{' '}
                    {formatDurationHM(w.planned_min, lang)}
                  </span>
                  <span>
                    TRIMP: <b className="text-white">{w.actual_trimp}</b> / {w.planned_trimp}
                  </span>

                  {hasPlanned &&
                    (confirmClearWeek === w.week_start ? (
                      <div className="flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-surface-canvas px-2 py-0.5">
                        <span className="text-[11px] text-rose-300">
                          {t('planClearWeekConfirm')}
                        </span>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => void handleClearWeek(w.week_start, w.week_end)}
                          className="rounded bg-rose-500 px-1.5 py-0.5 text-[10.5px] font-semibold text-[#ffffff] hover:bg-rose-400"
                        >
                          {t('planConfirmYes')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearWeek(null)}
                          className="rounded px-1.5 py-0.5 text-[10.5px] text-zinc-400 hover:text-white"
                        >
                          {t('planCancelBtn')}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClearWeek(w.week_start)}
                        className="rounded-md border border-zinc-800 bg-surface-canvas px-2 py-0.5 text-[11px] text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-300"
                      >
                        {t('planClearWeek')}
                      </button>
                    ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-7">
                {w.days.map((d) => {
                  const isDaySelected = d.day === selectedDay
                  const isDragOver = dragOverDay === d.day
                  const wdLabel = weekdayLabels[d.weekday] ?? d.day.slice(8)
                  const dayNum = Number(d.day.slice(8))

                  return (
                    <div
                      key={d.day}
                      onClick={() => setSelectedDay(d.day)}
                      onDragOver={(e) => {
                        e.preventDefault()
                        if (dragOverDay !== d.day) setDragOverDay(d.day)
                      }}
                      onDrop={(e) => handleDropOnDay(e, d.day)}
                      className={`flex min-h-[158px] min-w-0 cursor-pointer flex-col gap-2 overflow-hidden rounded-xl border bg-surface-canvas p-2.5 transition ${
                        isDragOver
                          ? 'border-orange-500 ring-2 ring-orange-500/70'
                          : isDaySelected
                            ? 'border-orange-500/80'
                            : 'border-zinc-800/80 hover:border-zinc-700'
                      }`}
                    >
                      <div className="flex min-w-0 flex-wrap items-center justify-between gap-1 px-0.5">
                        <div className="flex shrink-0 items-center gap-1 text-xs">
                          <span
                            className={`shrink-0 font-semibold ${
                              d.is_today ? 'text-orange-400' : 'text-zinc-100'
                            }`}
                          >
                            {wdLabel}
                          </span>
                          <span className="shrink-0 tabular-nums text-zinc-500">{dayNum}</span>
                        </div>
                        {(d.is_today || d.sessions.length >= 2) && (
                          <div className="ml-auto flex min-w-0 items-center justify-end gap-1">
                            {d.sessions.length >= 2 && (
                              <span className="shrink-0 rounded-full border border-zinc-800 bg-surface-card px-1.5 py-0.5 text-[10px] tabular-nums text-zinc-400">
                                {d.sessions.length}x
                              </span>
                            )}
                            {d.is_today && (
                              <span className="max-w-full truncate rounded bg-orange-500 px-1.5 py-0.5 text-[9px] font-bold leading-none text-black">
                                {t('planTodayBadge')}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-1 flex-col gap-2">
                        {d.sessions.length === 0 ? (
                          <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-zinc-800/80 py-4 text-[11px] text-zinc-600">
                            {t('planRestDrop')}
                          </div>
                        ) : (
                          d.sessions.map((s) => {
                            const statusCol = STATUS_COLORS[s.status]
                            const spStyle = getSportStyle(s.raw_sport || s.sport)
                            const isSel = s.id === selectedSessionId
                            const isDraggable = Boolean(s.plan)
                            const isDragging = dragInfo?.sessionId === s.id
                            const dimmed = sportFilter !== 'all' && s.sport !== sportFilter
                            const durVal = s.actual?.duration_min ?? s.plan?.duration_min ?? 0
                            const trimpVal =
                              s.actual?.trimp !== null && s.actual?.trimp !== undefined
                                ? Math.round(s.actual.trimp)
                                : s.plan?.trimp ?? 0

                            return (
                              <div
                                key={s.id}
                                draggable={isDraggable}
                                onDragStart={(e) => {
                                  if (!isDraggable) return
                                  e.dataTransfer.setData('text/hm-session-id', s.id)
                                  e.dataTransfer.setData('text/hm-from-day', d.day)
                                  e.dataTransfer.effectAllowed = 'move'
                                  setDragInfo({ sessionId: s.id, fromDay: d.day })
                                }}
                                onDragEnd={() => {
                                  setDragInfo(null)
                                  setDragOverDay(null)
                                }}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  setSelectedDay(d.day)
                                  setSelectedSessionId(s.id)
                                }}
                                style={{ borderLeft: `3px solid ${statusCol}` }}
                                className={`group rounded-lg border p-2 text-left transition ${
                                  isDraggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                                } ${
                                  isSel
                                    ? 'border-orange-500 bg-surface-elevated ring-1 ring-orange-500/80'
                                    : s.status === 'planned'
                                      ? 'border-dashed border-zinc-700/80 bg-surface-card hover:border-zinc-500'
                                      : 'border-zinc-800 bg-surface-card hover:border-zinc-600'
                                } ${dimmed ? 'opacity-30' : ''} ${isDragging ? 'opacity-45' : ''}`}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span
                                    className="inline-flex min-w-0 items-center gap-1 truncate text-[11px] font-medium"
                                    style={{ color: spStyle.color }}
                                  >
                                    <SportIcon sport={s.raw_sport || s.sport} className="h-3 w-3 shrink-0" />
                                    <span className="truncate">{s.sport}</span>
                                  </span>
                                  <span
                                    className="shrink-0 text-[10.5px] font-medium"
                                    style={{ color: statusCol }}
                                  >
                                    {statusLabel(s.status)}
                                  </span>
                                </div>
                                <div className="mt-0.5 line-clamp-2 text-xs font-semibold leading-snug text-zinc-100">
                                  {s.title}
                                </div>
                                <div className="mt-1 flex items-center justify-between text-[11px] tabular-nums text-zinc-400">
                                  <span>
                                    {formatDurationHM(durVal, lang)} · {trimpVal}T
                                  </span>
                                  {isDraggable && (
                                    <GripVertical className="h-3.5 w-3.5 shrink-0 text-zinc-600 opacity-50 transition group-hover:text-zinc-300 group-hover:opacity-100" />
                                  )}
                                </div>
                              </div>
                            )
                          })
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </section>

      {/* Day Inspector & Multi-Session Editor */}
      {selectedDayObj && (
        <section className="space-y-4 rounded-xl border border-zinc-800/80 bg-surface-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-3">
            <h3 className="text-sm font-semibold text-white">
              {formatDate(selectedDayObj.day, lang, { alwaysShowYear: true })} ({selectedDayObj.day}) ·{' '}
              {selectedDayObj.sessions.length} {t('planWorkoutsCountLabel')}
            </h3>
            <span className="text-xs text-zinc-400">{t('planInspectorHint')}</span>
          </div>

          {selectedDayObj.sessions.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-800 bg-surface-canvas p-4 text-xs text-zinc-400">
              {t('planNoWorkoutsDay')}
            </div>
          ) : (
            <div className="space-y-3">
              {selectedDayObj.sessions.map((s, idx) => {
                const stCol = STATUS_COLORS[s.status]
                const spCol = getSportStyle(s.raw_sport || s.sport).color
                const isEditing = editingId === s.id
                const actualStats = fmtActualSummary(s)

                return (
                  <div
                    key={s.id}
                    className="space-y-3 rounded-xl border border-zinc-800/80 bg-surface-canvas p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-zinc-500">#{idx + 1}</span>
                        <span
                          className="inline-flex items-center gap-1.5 text-xs font-semibold"
                          style={{ color: spCol }}
                        >
                          <SportIcon sport={s.raw_sport || s.sport} className="h-3.5 w-3.5 shrink-0" />
                          <span>{s.sport}</span>
                        </span>
                        <span className="text-sm font-semibold text-white">{s.title}</span>
                        <span
                          className="rounded-full border border-zinc-800 bg-surface-card px-2 py-0.5 text-[11px] font-medium"
                          style={{ color: stCol }}
                        >
                          {statusLabel(s.status)}
                        </span>
                      </div>

                      {s.plan && (
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() =>
                              void movePlannedSession(
                                s.id,
                                selectedDayObj.day,
                                addDaysIso(selectedDayObj.day, -1),
                              )
                            }
                            className="rounded-md border border-zinc-800 bg-surface-card px-2.5 py-1 text-zinc-300 transition hover:border-orange-500/60 hover:text-white"
                          >
                            {t('planPrevDay')}
                          </button>
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() =>
                              void movePlannedSession(
                                s.id,
                                selectedDayObj.day,
                                addDaysIso(selectedDayObj.day, 1),
                              )
                            }
                            className="rounded-md border border-zinc-800 bg-surface-card px-2.5 py-1 text-zinc-300 transition hover:border-orange-500/60 hover:text-white"
                          >
                            {t('planNextDay')}
                          </button>
                          <button
                            type="button"
                            onClick={() => (isEditing ? setEditingId(null) : startEdit(s))}
                            className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-surface-card px-2.5 py-1 text-zinc-300 transition hover:border-orange-500/60 hover:text-white"
                          >
                            <Pencil className="h-3 w-3" />
                            <span>{isEditing ? t('planCancelBtn') : t('planEditBtn')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => void handleDeleteSession(s.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-surface-card px-2.5 py-1 text-rose-400 transition hover:border-rose-500/50 hover:text-rose-300"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>{t('planDeleteBtn')}</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {isEditing && s.plan ? (
                      <form
                        onSubmit={(e) => void handleSaveEdit(e, s.id)}
                        className="grid grid-cols-1 gap-2.5 rounded-lg border border-orange-500/40 bg-surface-card p-3 text-xs sm:grid-cols-2 lg:grid-cols-6"
                      >
                        <div className="flex flex-col gap-1">
                          <span className="text-zinc-400">{t('planSportInputLabel')}</span>
                          <SportCombobox
                            value={editSport}
                            onChange={setEditSport}
                            suggestions={sportSuggestions}
                            required
                            inputBgClass="bg-surface-canvas"
                          />
                        </div>
                        <label className="flex flex-col gap-1 sm:col-span-2">
                          <span className="text-zinc-400">{t('planTitleInputLabel')}</span>
                          <input
                            type="text"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            required
                            className="rounded-lg border border-zinc-800 bg-surface-canvas px-2.5 py-1.5 text-zinc-100 focus:border-orange-500/60 focus:outline-none"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-zinc-400">{t('planMinInputLabel')}</span>
                          <input
                            type="number"
                            min={5}
                            max={600}
                            value={editMin}
                            onChange={(e) => setEditMin(e.target.value)}
                            required
                            className="rounded-lg border border-zinc-800 bg-surface-canvas px-2.5 py-1.5 tabular-nums text-zinc-100 focus:border-orange-500/60 focus:outline-none"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-zinc-400">{t('planTrimpInputLabel')}</span>
                          <input
                            type="number"
                            min={0}
                            max={600}
                            value={editTrimp}
                            onChange={(e) => setEditTrimp(e.target.value)}
                            required
                            className="rounded-lg border border-zinc-800 bg-surface-canvas px-2.5 py-1.5 tabular-nums text-zinc-100 focus:border-orange-500/60 focus:outline-none"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-zinc-400">{t('planDetailInputLabel')}</span>
                          <input
                            type="text"
                            value={editDetail}
                            onChange={(e) => setEditDetail(e.target.value)}
                            className="rounded-lg border border-zinc-800 bg-surface-canvas px-2.5 py-1.5 text-zinc-100 focus:border-orange-500/60 focus:outline-none"
                          />
                        </label>
                        <label className="flex flex-col gap-1 sm:col-span-2 lg:col-span-4">
                          <span className="text-zinc-400">{t('planNoteInputLabel')}</span>
                          <input
                            type="text"
                            value={editNote}
                            onChange={(e) => setEditNote(e.target.value)}
                            className="rounded-lg border border-zinc-800 bg-surface-canvas px-2.5 py-1.5 text-zinc-100 focus:border-orange-500/60 focus:outline-none"
                          />
                        </label>
                        <div className="flex items-end gap-2 sm:col-span-2">
                          <button
                            type="submit"
                            disabled={savingEdit}
                            className="rounded-lg bg-orange-500 px-3 py-1.5 font-semibold text-black transition hover:bg-orange-400 disabled:opacity-50"
                          >
                            {savingEdit ? '...' : t('planSaveEditBtn')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="rounded-lg border border-zinc-700 bg-surface-canvas px-3 py-1.5 text-zinc-300 hover:text-white"
                          >
                            {t('planCancelBtn')}
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="grid grid-cols-1 gap-3 text-xs md:grid-cols-2">
                        <div className="space-y-1 rounded-lg border border-zinc-800/80 bg-surface-card p-3">
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                            {t('planPlannedCol')}
                          </div>
                          {s.plan ? (
                            <>
                              <div className="tabular-nums text-zinc-200">
                                {t('planDurationLabel')}:{' '}
                                <b>{formatDurationHM(s.plan.duration_min, lang)}</b>
                                {s.plan.detail && (
                                  <>
                                    {' '}
                                    · {t('planTargetLabel')}: <b>{s.plan.detail}</b>
                                  </>
                                )}{' '}
                                · TRIMP: <b>{s.plan.trimp}</b>
                              </div>
                              {s.plan.note && <p className="text-zinc-400">{s.plan.note}</p>}
                            </>
                          ) : (
                            <div className="text-zinc-400">{t('planBonusNotice')}</div>
                          )}
                        </div>

                        <div className="space-y-1 rounded-lg border border-zinc-800/80 bg-surface-card p-3">
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                            {t('planActualCol')}
                          </div>
                          {s.actual ? (
                            <>
                              <div className="tabular-nums text-zinc-200">
                                {t('planDurationLabel')}:{' '}
                                <b>{formatDurationHM(s.actual.duration_min, lang)}</b>
                                {actualStats && (
                                  <>
                                    {' '}
                                    · {t('planOutputLabel')}: <b>{actualStats}</b>
                                  </>
                                )}{' '}
                                · TRIMP: <b>{s.actual.trimp !== null ? Math.round(s.actual.trimp) : '-'}</b>
                              </div>
                              <p className="text-zinc-400">
                                {t('planSyncedNote')}
                                {s.actual.ef !== null ? ` · EF ${s.actual.ef}` : ''}
                                {s.actual.decoupling_pct !== null
                                  ? ` · Drift ${s.actual.decoupling_pct}%`
                                  : ''}
                              </p>
                            </>
                          ) : (
                            <div className="text-zinc-400">
                              {s.status === 'missed' ? t('planMissedNote') : t('planAwaitingNote')}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {/* Add Workout Form */}
          <form
            onSubmit={(e) => void handleAddSession(e)}
            className="grid grid-cols-1 gap-2.5 rounded-xl border border-zinc-800/80 bg-surface-canvas p-3.5 text-xs sm:grid-cols-2 lg:grid-cols-12"
          >
            <div className="flex flex-col gap-1 lg:col-span-2">
              <span className="text-zinc-400">{t('planSportInputLabel')}</span>
              <SportCombobox
                value={newSport}
                onChange={setNewSport}
                suggestions={sportSuggestions}
                required
                inputBgClass="bg-surface-card"
              />
            </div>
            <label className="flex flex-col gap-1 lg:col-span-3">
              <span className="text-zinc-400">{t('planTitleInputLabel')}</span>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder={lang === 'ru' ? 'Напр. 45 мин база Z2' : 'e.g. 45m Aerobic Base'}
                required
                className="rounded-lg border border-zinc-800 bg-surface-card px-2.5 py-1.5 text-zinc-100 placeholder-zinc-600 focus:border-orange-500/60 focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 lg:col-span-1">
              <span className="text-zinc-400">{t('planMinInputLabel')}</span>
              <input
                type="number"
                min={5}
                max={600}
                value={newMin}
                onChange={(e) => setNewMin(e.target.value)}
                required
                className="rounded-lg border border-zinc-800 bg-surface-card px-2.5 py-1.5 tabular-nums text-zinc-100 focus:border-orange-500/60 focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 lg:col-span-1">
              <span className="text-zinc-400">{t('planTrimpInputLabel')}</span>
              <input
                type="number"
                min={0}
                max={600}
                value={newTrimp}
                onChange={(e) => setNewTrimp(e.target.value)}
                required
                className="rounded-lg border border-zinc-800 bg-surface-card px-2.5 py-1.5 tabular-nums text-zinc-100 focus:border-orange-500/60 focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 lg:col-span-2">
              <span className="text-zinc-400">{t('planDetailInputLabel')}</span>
              <input
                type="text"
                value={newDetail}
                onChange={(e) => setNewDetail(e.target.value)}
                placeholder={lang === 'ru' ? '185 Вт · Z2' : '185W · Z2'}
                className="rounded-lg border border-zinc-800 bg-surface-card px-2.5 py-1.5 text-zinc-100 placeholder-zinc-600 focus:border-orange-500/60 focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1 lg:col-span-2">
              <span className="text-zinc-400">{t('planNoteInputLabel')}</span>
              <input
                type="text"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                className="rounded-lg border border-zinc-800 bg-surface-card px-2.5 py-1.5 text-zinc-100 focus:border-orange-500/60 focus:outline-none"
              />
            </label>
            <div className="flex items-end lg:col-span-1">
              <button
                type="submit"
                disabled={submittingAdd}
                className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-orange-500 px-3 py-1.5 font-semibold text-black transition hover:bg-orange-400 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{t('planAddBtn')}</span>
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  )
}
