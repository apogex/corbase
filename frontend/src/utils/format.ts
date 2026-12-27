import type { Lang } from '../i18n/translations'

const EN_UNITS: Record<string, string> = {
  fl_oz: 'fl oz',
  ft_in: 'ft / in',
}

const RU_UNITS: Record<string, string> = {
  bpm: 'уд/мин',
  'br/min': 'вдох/мин',
  ms: 'мс',
  min: 'мин',
  hr: 'ч',
  h: 'ч',
  km: 'км',
  mi: 'миль',
  yd: 'ярд',
  ft: 'фт',
  in: 'дюйм',
  'km/h': 'км/ч',
  mph: 'миль/ч',
  'min/km': 'мин/км',
  'min/mi': 'мин/миля',
  m: 'м',
  'm/s': 'м/с',
  'ft/s': 'фт/с',
  cm: 'см',
  kg: 'кг',
  lb: 'фунт',
  st: 'ст',
  oz: 'унц',
  'kg/m²': 'кг/м²',
  g: 'г',
  mg: 'мг',
  mL: 'мл',
  L: 'л',
  fl_oz: 'унц',
  'mL/kg·min': 'мл/кг·мин',
  kcal: 'ккал',
  kJ: 'кДж',
  'kcal/hr·kg': 'ккал/ч·кг',
  W: 'Вт',
  mmHg: 'мм рт. ст.',
  dBASPL: 'дБ',
  flights: 'пролётов',
  steps: 'шагов',
  count: 'раз',
  events: 'событий',
  'count/hr': 'раз/ч',
  strokes: 'гребков',
  rpm: 'об/мин',
  ratio: 'коэффициент',
  index: 'индекс',
  'TRIMP/d': 'TRIMP/день',
  flow: 'ур.',
  result: 'зап.',
  type: 'тип',
  status: 'статус',
}

export function formatMenstrualFlowLevel(value: number, lang: Lang = 'en'): string {
  if (!Number.isFinite(value) || value <= 0) return ''
  if (value <= 1.4) return lang === 'ru' ? 'Лёгкие' : 'Light'
  if (value <= 2.4) return lang === 'ru' ? 'Умеренные' : 'Medium'
  return lang === 'ru' ? 'Обильные' : 'Heavy'
}

export function formatUnit(unit: string | null | undefined, lang: Lang = 'en'): string {
  if (!unit) return ''
  if (lang !== 'ru') return EN_UNITS[unit] ?? unit
  return RU_UNITS[unit] ?? unit
}

export function formatDurationHM(minutes: number | null | undefined, lang: Lang = 'en'): string {
  if (minutes === null || minutes === undefined || Number.isNaN(minutes)) return '-'
  const total = Math.max(0, Math.round(minutes))
  const h = Math.floor(total / 60)
  const m = total % 60
  const hUnit = lang === 'ru' ? 'ч' : 'h'
  const mUnit = lang === 'ru' ? 'м' : 'm'
  if (h === 0) return `${m}${mUnit}`
  return `${h}${hUnit} ${m}${mUnit}`
}

export function formatDurationHMS(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || Number.isNaN(minutes)) return '-'
  const totalSec = Math.max(0, Math.round(minutes * 60))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${h}:${pad(m)}:${pad(s)}`
}

export function normalizeHMS(hms: string | null | undefined): string {
  if (!hms) return '-'
  const match = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(hms.trim())
  if (!match) return hms
  return `${Number(match[1])}:${match[2]}:${match[3]}`
}

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_RU = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек']

export function spansMultipleYears(dates: ReadonlyArray<string | null | undefined>): boolean {
  let firstYear: string | null = null
  for (const raw of dates) {
    if (!raw || raw.length < 4) continue
    const y = raw.slice(0, 4)
    if (!/^\d{4}$/.test(y)) continue
    if (firstYear === null) {
      firstYear = y
    } else if (y !== firstYear) {
      return true
    }
  }
  return false
}

export function formatDate(
  iso: string | null | undefined,
  lang: Lang = 'en',
  opts?: { alwaysShowYear?: boolean },
): string {
  if (!iso) return '-'
  const datePart = iso.slice(0, 10)
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart)
  if (!match) return iso
  const y = Number(match[1])
  const m = Number(match[2])
  const d = Number(match[3])
  const months = lang === 'ru' ? MONTHS_RU : MONTHS_EN
  const mon = months[m - 1]
  if (!mon || !d) return iso
  const showYear = Boolean(opts?.alwaysShowYear) || y !== new Date().getFullYear()
  if (lang === 'ru') {
    return showYear ? `${d}\u00A0${mon}\u00A0${y}` : `${d}\u00A0${mon}`
  }
  return showYear ? `${mon}\u00A0${d},\u00A0${y}` : `${mon}\u00A0${d}`
}

export function formatDateTime(iso: string | null | undefined, lang: Lang = 'en'): string {
  if (!iso) return '-'
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  const localIso = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`
  return `${formatDate(localIso, lang)}, ${pad(dt.getHours())}:${pad(dt.getMinutes())}`
}

export function formatDateRange(
  startIso: string | undefined,
  endIso: string | undefined,
  lang: Lang = 'en',
  opts?: { alwaysShowBothMonths?: boolean; alwaysShowYear?: boolean },
): string {
  if (!startIso || !endIso) {
    return startIso === endIso ? (endIso ?? '') : `${startIso ?? ''} – ${endIso ?? ''}`
  }
  const [sy, sm, sd] = startIso.split('-').map(Number)
  const [ey, em, ed] = endIso.split('-').map(Number)
  if (!sy || !sm || !sd || !ey || !em || !ed) {
    return startIso === endIso ? endIso : `${startIso} – ${endIso}`
  }

  const months = lang === 'ru' ? MONTHS_RU : MONTHS_EN
  const sMon = months[sm - 1] ?? ''
  const eMon = months[em - 1] ?? ''
  const currentYear = new Date().getFullYear()

  if (sy === ey && sm === em && sd === ed) {
    const showYear = Boolean(opts?.alwaysShowYear) || sy !== currentYear
    const yearSuffix = showYear ? (lang === 'ru' ? ` ${sy}` : `, ${sy}`) : ''
    return lang === 'ru' ? `${sd} ${sMon}${yearSuffix}` : `${sMon} ${sd}${yearSuffix}`
  }

  if (sy === ey) {
    const showYear = Boolean(opts?.alwaysShowYear) || sy !== currentYear
    const yearSuffix = showYear ? (lang === 'ru' ? ` ${sy}` : `, ${sy}`) : ''
    if (sm === em && !opts?.alwaysShowBothMonths) {
      return lang === 'ru'
        ? `${sd}–${ed} ${sMon}${yearSuffix}`
        : `${sMon} ${sd}–${ed}${yearSuffix}`
    }
    return lang === 'ru'
      ? `${sd} ${sMon} – ${ed} ${eMon}${yearSuffix}`
      : `${sMon} ${sd} – ${eMon} ${ed}${yearSuffix}`
  }

  return lang === 'ru'
    ? `${sd} ${sMon} ${sy} – ${ed} ${eMon} ${ey}`
    : `${sMon} ${sd}, ${sy} – ${eMon} ${ed}, ${ey}`
}

export function formatWeekRange(
  startIso: string | undefined,
  endIso: string | undefined,
  lang: Lang = 'en',
): string | null {
  if (!startIso || !endIso) return null
  const formatted = formatDateRange(startIso, endIso, lang)
  return formatted || null
}

export function pluralRu(count: number, one: string, few: string, many: string): string {
  const n = Math.abs(Math.trunc(count))
  const mod100 = n % 100
  if (mod100 >= 11 && mod100 <= 14) return many
  const mod10 = n % 10
  if (mod10 === 1) return one
  if (mod10 >= 2 && mod10 <= 4) return few
  return many
}

export function formatDaysCount(count: number, lang: Lang = 'en'): string {
  const n = Math.round(count)
  if (lang === 'ru') return `${n} ${pluralRu(n, 'день', 'дня', 'дней')}`
  return `${n} ${Math.abs(n) === 1 ? 'day' : 'days'}`
}

export function formatWeeksCount(count: number, lang: Lang = 'en'): string {
  const n = Math.round(count)
  if (lang === 'ru') return `${n} ${pluralRu(n, 'неделя', 'недели', 'недель')}`
  return `${n} ${Math.abs(n) === 1 ? 'week' : 'weeks'}`
}

export function formatSessionsCount(count: number, lang: Lang = 'en'): string {
  const n = Math.round(count)
  if (lang === 'ru') return `${n} ${pluralRu(n, 'тренировка', 'тренировки', 'тренировок')}`
  return `${n} ${Math.abs(n) === 1 ? 'session' : 'sessions'}`
}

export function formatEventsCount(count: number, lang: Lang = 'en'): string {
  if (!Number.isFinite(count)) return '-'
  if (Math.abs(count - Math.round(count)) < 1e-6) {
    const n = Math.round(count)
    if (lang === 'ru') return `${n} ${pluralRu(n, 'событие', 'события', 'событий')}`
    return `${n} ${Math.abs(n) === 1 ? 'event' : 'events'}`
  }
  const formatted = count.toFixed(2).replace(/\.?0+$/, '')
  return lang === 'ru' ? `${formatted} события` : `${formatted} events`
}
