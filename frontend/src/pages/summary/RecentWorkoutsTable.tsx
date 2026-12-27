import { X } from 'lucide-react'
import type { WorkoutRow } from '../../api/client'
import { Button } from '../../components/ui'
import { useI18n } from '../../i18n/context'
import { useUnits } from '../../units/context'
import { formatDate, formatUnit } from '../../utils/format'
import { KM_TO_MI } from '../../utils/units'

function ZoneBar({ w }: { w: WorkoutRow }) {
  const z1 = w.z1_min ?? 0
  const z2 = w.z2_min ?? 0
  const z3 = w.z3_min ?? 0
  const z4 = w.z4_min ?? 0
  const z5 = w.z5_min ?? 0
  const tot = z1 + z2 + z3 + z4 + z5
  if (tot <= 0) return <span className="text-faint">-</span>
  const segs = [
    { v: z1, c: 'bg-ink-secondary', lbl: 'Z1' },
    { v: z2, c: 'bg-sky-400', lbl: 'Z2' },
    { v: z3, c: 'bg-emerald-400', lbl: 'Z3' },
    { v: z4, c: 'bg-amber-400', lbl: 'Z4' },
    { v: z5, c: 'bg-rose-500', lbl: 'Z5' },
  ]
  return (
    <div
      className="flex h-2 w-24 overflow-hidden rounded-full bg-surface-subtle"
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

interface RecentWorkoutsTableProps {
  recentWorkouts?: WorkoutRow[]
  editing: boolean
  onSelectMetric: (shortKey: string) => void
  onHide: () => void
}

export function RecentWorkoutsTable({
  recentWorkouts,
  editing,
  onSelectMetric,
  onHide,
}: RecentWorkoutsTableProps) {
  const { lang, t } = useI18n()
  const { units } = useUnits()
  const mUnit = lang === 'ru' ? 'м' : 'm'
  const distUnit = units.distance

  return (
    <div
      className={`rounded-card border bg-surface-card p-4 ${
        editing ? 'border-dashed border-orange-500/45' : 'border-subtle/90'
      }`}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-secondary">
          {t('recentWorkouts14d')}
        </h2>
        <div className="flex items-center gap-2">
          {!editing && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onSelectMetric('workouts-efficiency')}
              className="text-orange-400 hover:text-orange-300"
            >
              {t('openFullTelemetry')}
            </Button>
          )}
          {editing && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onHide}
              className="text-rose-300 hover:bg-rose-500/15 hover:text-rose-200"
            >
              <X className="h-3.5 w-3.5" />
              <span>{t('sumHideBtn')}</span>
            </Button>
          )}
        </div>
      </div>
      {!recentWorkouts || recentWorkouts.length === 0 ? (
        <div className="py-6 text-center text-xs text-muted">{t('noWorkouts14d')}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-subtle text-[11px] text-secondary">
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
            <tbody className="divide-y divide-subtle/60 text-body">
              {recentWorkouts.map((w) => (
                <tr key={w.id} className="hover:bg-surface-subtle/30">
                  <td className="py-2 pr-3 tabular-nums text-secondary">
                    {formatDate(w.start_at, lang)}
                  </td>
                  <td className="py-2 pr-3 font-medium text-primary">{w.display_type}</td>
                  <td className="py-2 pr-3 tabular-nums">
                    {w.duration_min ? `${w.duration_min.toFixed(0)}${mUnit}` : '-'}
                  </td>
                  <td className="py-2 pr-3 tabular-nums">
                    {w.distance_km
                      ? `${(distUnit === 'mi' ? w.distance_km * KM_TO_MI : w.distance_km).toFixed(2)} ${formatUnit(distUnit, lang)}`
                      : '-'}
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
  )
}
