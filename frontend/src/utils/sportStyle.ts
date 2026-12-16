export type SportIconKey =
  | 'indoor_run'
  | 'outdoor_run'
  | 'indoor_cycle'
  | 'outdoor_cycle'
  | 'hiit'
  | 'functional_strength'
  | 'core'
  | 'cross_training'
  | 'strength'
  | 'yoga'
  | 'mobility'
  | 'swim'
  | 'hike'
  | 'indoor_walk'
  | 'outdoor_walk'
  | 'rowing'
  | 'paddle'
  | 'table_tennis'
  | 'soccer'
  | 'basketball'
  | 'jump_rope'
  | 'snow'
  | 'skating'
  | 'stairs'
  | 'other'

export interface SportVisualStyle {
  color: string
  iconKey: SportIconKey
}

const SPORT_RULES: Array<{
  tokens: string[]
  style: SportVisualStyle
}> = [
  {
    tokens: ['indoor run', 'treadmill', 'дорожк', 'бег в помещении'],
    style: { color: '#34d399', iconKey: 'indoor_run' },
  },
  {
    tokens: ['run', 'jog', 'marathon', 'trail', 'бег', 'кросс'],
    style: { color: '#10b981', iconKey: 'outdoor_run' },
  },
  {
    tokens: ['indoor cycl', 'trainer', 'spin', 'zwift', 'peloton', 'станок', 'велотренаж'],
    style: { color: '#38bdf8', iconKey: 'indoor_cycle' },
  },
  {
    tokens: ['cycl', 'bike', 'road', 'вело', 'шоссе'],
    style: { color: '#a855f7', iconKey: 'outdoor_cycle' },
  },
  {
    tokens: ['hiit', 'виит', 'interval'],
    style: { color: '#f43f5e', iconKey: 'hiit' },
  },
  {
    tokens: ['functional', 'функционал'],
    style: { color: '#fb923c', iconKey: 'functional_strength' },
  },
  {
    tokens: ['core', 'кор', 'abs', 'пресс'],
    style: { color: '#f59e0b', iconKey: 'core' },
  },
  {
    tokens: ['cross', 'mixed cardio', 'смешанн', 'офп', 'кросс-тренинг'],
    style: { color: '#fbbf24', iconKey: 'cross_training' },
  },
  {
    tokens: ['strength', 'weight', 'gym', 'lift', 'сил', 'зал'],
    style: { color: '#ff9f0a', iconKey: 'strength' },
  },
  {
    tokens: ['yoga', 'йога', 'mind', 'meditat'],
    style: { color: '#ec4899', iconKey: 'yoga' },
  },
  {
    tokens: ['mobil', 'flexib', 'stretch', 'cooldown', 'pilates', 'мобил', 'растяж', 'замин', 'размин'],
    style: { color: '#e879f9', iconKey: 'mobility' },
  },
  {
    tokens: ['swim', 'pool', 'плав', 'басс'],
    style: { color: '#06b6d4', iconKey: 'swim' },
  },
  {
    tokens: ['hike', 'hik', 'поход'],
    style: { color: '#22c55e', iconKey: 'hike' },
  },
  {
    tokens: ['indoor walk', 'ходьба в помещении'],
    style: { color: '#a3e635', iconKey: 'indoor_walk' },
  },
  {
    tokens: ['walk', 'ходьб', 'прогул'],
    style: { color: '#84cc16', iconKey: 'outdoor_walk' },
  },
  {
    tokens: ['row', 'erg', 'греб'],
    style: { color: '#14b8a6', iconKey: 'rowing' },
  },
  {
    tokens: ['paddle', 'kayak', 'sup', 'каноэ', 'водн'],
    style: { color: '#2dd4bf', iconKey: 'paddle' },
  },
  {
    tokens: ['table tennis', 'ping pong', 'настольн', 'теннис'],
    style: { color: '#60a5fa', iconKey: 'table_tennis' },
  },
  {
    tokens: ['soccer', 'football', 'футбол'],
    style: { color: '#4ade80', iconKey: 'soccer' },
  },
  {
    tokens: ['basketball', 'баскетбол'],
    style: { color: '#f97316', iconKey: 'basketball' },
  },
  {
    tokens: ['jump rope', 'jumprope', 'скакалк'],
    style: { color: '#c084fc', iconKey: 'jump_rope' },
  },
  {
    tokens: ['snow', 'ski', 'лыж', 'сноуборд', 'зимн'],
    style: { color: '#7dd3fc', iconKey: 'snow' },
  },
  {
    tokens: ['skat', 'коньк', 'ролик'],
    style: { color: '#93c5fd', iconKey: 'skating' },
  },
  {
    tokens: ['stair', 'ellipt', 'лестниц', 'эллипс'],
    style: { color: '#fb7185', iconKey: 'stairs' },
  },
]

export function getSportStyle(sportName: string | null | undefined): SportVisualStyle {
  const s = (sportName || '').trim().toLowerCase()
  for (const rule of SPORT_RULES) {
    if (rule.tokens.some((tok) => s.includes(tok))) {
      return rule.style
    }
  }
  if (s === 'other workout' || s === 'другая тренировка' || s === 'other') {
    return { color: '#a1a1aa', iconKey: 'other' }
  }
  return { color: '#ff9f0a', iconKey: 'other' }
}
