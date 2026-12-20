export type SummaryWidgetGroup = 'hero' | 'kpi' | 'extra'

export type SummaryWidgetId =
  | 'recovery'
  | 'budget'
  | 'marathon'
  | 'hrv'
  | 'rhr'
  | 'sleep'
  | 'acwr'
  | 'vitals'
  | 'steps'
  | 'sleep_rhythm'
  | 'vo2max'
  | 'blood_pressure'
  | 'body_weight'
  | 'recent_journal'
  | 'training_plan'
  | 'effort_cost'

export interface SummaryLayoutConfig {
  hero: SummaryWidgetId[]
  kpi: SummaryWidgetId[]
  extra: SummaryWidgetId[]
  show_workouts: boolean
}

export const ALL_SUMMARY_WIDGET_IDS: SummaryWidgetId[] = [
  'recovery',
  'budget',
  'marathon',
  'hrv',
  'rhr',
  'sleep',
  'acwr',
  'vitals',
  'steps',
  'sleep_rhythm',
  'vo2max',
  'blood_pressure',
  'body_weight',
  'recent_journal',
  'training_plan',
  'effort_cost',
]

const VALID_ID_SET = new Set<string>(ALL_SUMMARY_WIDGET_IDS)

export const WIDGET_DEFAULT_GROUP: Record<SummaryWidgetId, SummaryWidgetGroup> = {
  recovery: 'hero',
  budget: 'hero',
  marathon: 'hero',
  hrv: 'kpi',
  rhr: 'kpi',
  sleep: 'kpi',
  acwr: 'kpi',
  vitals: 'kpi',
  steps: 'kpi',
  sleep_rhythm: 'extra',
  vo2max: 'extra',
  blood_pressure: 'extra',
  body_weight: 'extra',
  recent_journal: 'extra',
  training_plan: 'extra',
  effort_cost: 'extra',
}

/**
 * Default Summary layout:
 * - Runners keep Recovery + Weekly TRIMP Budget + Marathon Forecast in the hero row.
 * - Non-runners keep Recovery + Weekly TRIMP Budget (useful for gym/fitness too)
 *   and swap Marathon Forecast for Sleep Rhythm & Debt in the hero row.
 */
export function getDefaultSummaryLayout(hasMarathonGoal: boolean): SummaryLayoutConfig {
  return {
    hero: hasMarathonGoal
      ? ['recovery', 'budget', 'marathon']
      : ['recovery', 'budget', 'sleep_rhythm'],
    kpi: ['hrv', 'rhr', 'sleep', 'acwr', 'vitals', 'steps'],
    extra: [],
    show_workouts: true,
  }
}

export const MAX_HERO_WIDGETS = 3

function enforceHeroCap(layout: SummaryLayoutConfig): SummaryLayoutConfig {
  if (layout.hero.length <= MAX_HERO_WIDGETS) return layout
  const overflow = layout.hero.slice(MAX_HERO_WIDGETS)
  return {
    ...layout,
    hero: layout.hero.slice(0, MAX_HERO_WIDGETS),
    kpi: [...overflow, ...layout.kpi],
  }
}

export function sanitizeSummaryLayout(
  raw: Partial<SummaryLayoutConfig> | null | undefined,
  fallbackHasMarathonGoal = true,
): SummaryLayoutConfig {
  if (!raw || typeof raw !== 'object') {
    return getDefaultSummaryLayout(fallbackHasMarathonGoal)
  }
  const seen = new Set<SummaryWidgetId>()
  const cleanList = (arr: unknown): SummaryWidgetId[] => {
    if (!Array.isArray(arr)) return []
    const out: SummaryWidgetId[] = []
    for (const item of arr) {
      if (typeof item === 'string' && VALID_ID_SET.has(item)) {
        const wid = item as SummaryWidgetId
        if (!seen.has(wid)) {
          seen.add(wid)
          out.push(wid)
        }
      }
    }
    return out
  }
  return enforceHeroCap({
    hero: cleanList(raw.hero),
    kpi: cleanList(raw.kpi),
    extra: cleanList(raw.extra),
    show_workouts: typeof raw.show_workouts === 'boolean' ? raw.show_workouts : true,
  })
}

export function listVisibleWidgetIds(layout: SummaryLayoutConfig): Set<SummaryWidgetId> {
  return new Set<SummaryWidgetId>([...layout.hero, ...layout.kpi, ...layout.extra])
}

export function hideWidget(
  layout: SummaryLayoutConfig,
  id: SummaryWidgetId,
): SummaryLayoutConfig {
  return {
    ...layout,
    hero: layout.hero.filter((w) => w !== id),
    kpi: layout.kpi.filter((w) => w !== id),
    extra: layout.extra.filter((w) => w !== id),
  }
}

export function addWidget(
  layout: SummaryLayoutConfig,
  id: SummaryWidgetId,
  targetGroup?: SummaryWidgetGroup,
): SummaryLayoutConfig {
  if (listVisibleWidgetIds(layout).has(id)) {
    return layout
  }
  const grp = targetGroup ?? WIDGET_DEFAULT_GROUP[id]
  return enforceHeroCap({
    ...layout,
    [grp]: [...layout[grp], id],
  })
}

export function moveWidgetInGroup(
  layout: SummaryLayoutConfig,
  group: SummaryWidgetGroup,
  id: SummaryWidgetId,
  delta: -1 | 1,
): SummaryLayoutConfig {
  const list = [...layout[group]]
  const idx = list.indexOf(id)
  if (idx === -1) return layout
  const nextIdx = idx + delta
  if (nextIdx < 0 || nextIdx >= list.length) return layout
  const [moved] = list.splice(idx, 1)
  list.splice(nextIdx, 0, moved)
  return { ...layout, [group]: list }
}

export function reorderWidgets(
  layout: SummaryLayoutConfig,
  srcGroup: SummaryWidgetGroup,
  srcId: SummaryWidgetId,
  dstGroup: SummaryWidgetGroup,
  dstId: SummaryWidgetId,
): SummaryLayoutConfig {
  if (srcId === dstId) return layout
  const next: SummaryLayoutConfig = {
    hero: [...layout.hero],
    kpi: [...layout.kpi],
    extra: [...layout.extra],
    show_workouts: layout.show_workouts,
  }
  const srcIdx = next[srcGroup].indexOf(srcId)
  if (srcIdx === -1) return layout
  next[srcGroup].splice(srcIdx, 1)
  const dstIdx = next[dstGroup].indexOf(dstId)
  if (dstIdx === -1) {
    next[dstGroup].push(srcId)
  } else {
    next[dstGroup].splice(dstIdx, 0, srcId)
  }
  return enforceHeroCap(next)
}

export function moveWidgetToGroupEnd(
  layout: SummaryLayoutConfig,
  srcGroup: SummaryWidgetGroup,
  srcId: SummaryWidgetId,
  dstGroup: SummaryWidgetGroup,
): SummaryLayoutConfig {
  if (
    srcGroup === dstGroup &&
    layout[srcGroup][layout[srcGroup].length - 1] === srcId
  ) {
    return layout
  }
  const next: SummaryLayoutConfig = {
    hero: [...layout.hero],
    kpi: [...layout.kpi],
    extra: [...layout.extra],
    show_workouts: layout.show_workouts,
  }
  const srcIdx = next[srcGroup].indexOf(srcId)
  if (srcIdx === -1) return layout
  next[srcGroup].splice(srcIdx, 1)
  next[dstGroup].push(srcId)
  return enforceHeroCap(next)
}
