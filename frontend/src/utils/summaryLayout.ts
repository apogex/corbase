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

export type ProfilePresetId = 'wellness' | 'fitness' | 'endurance' | 'pro_lab'

export type DashboardTabPresetKey =
  | 'wellness_today'
  | 'wellness_body'
  | 'fitness_main'
  | 'fitness_plan'
  | 'endurance_overview'
  | 'endurance_load'
  | 'endurance_sleep'
  | 'pro_command'
  | 'pro_load'
  | 'pro_sleep'

export type WidgetComplexityGroup = 'base' | 'training' | 'pro'

export interface SummaryLayoutConfig {
  hero: SummaryWidgetId[]
  kpi: SummaryWidgetId[]
  extra: SummaryWidgetId[]
  show_workouts: boolean
}

export interface DashboardTabConfig {
  id: string
  preset_key: DashboardTabPresetKey | null
  name: string | null
  layout: SummaryLayoutConfig
}

export const PRIMARY_PRESET_KEY: Record<ProfilePresetId, DashboardTabPresetKey> = {
  wellness: 'wellness_today',
  fitness: 'fitness_main',
  endurance: 'endurance_overview',
  pro_lab: 'pro_command',
}

export const MAX_DASHBOARD_TABS = 5
export const MAX_TAB_NAME_LEN = 28

export const PROFILE_PRESET_IDS: ProfilePresetId[] = [
  'wellness',
  'fitness',
  'endurance',
  'pro_lab',
]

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

export const WIDGET_COMPLEXITY_GROUPS: Record<WidgetComplexityGroup, SummaryWidgetId[]> = {
  base: [
    'recovery',
    'sleep',
    'sleep_rhythm',
    'hrv',
    'rhr',
    'steps',
    'vitals',
    'body_weight',
    'blood_pressure',
    'recent_journal',
  ],
  training: ['budget', 'training_plan', 'vo2max', 'marathon'],
  pro: ['acwr', 'effort_cost'],
}

export const PRO_WIDGET_IDS = new Set<SummaryWidgetId>(WIDGET_COMPLEXITY_GROUPS.pro)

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

export const TAB_PRESET_TRANSLATION_KEY: Record<DashboardTabPresetKey, string> = {
  wellness_today: 'tabWellnessToday',
  wellness_body: 'tabWellnessBody',
  fitness_main: 'tabFitnessMain',
  fitness_plan: 'tabFitnessPlan',
  endurance_overview: 'tabEnduranceOverview',
  endurance_load: 'tabEnduranceLoad',
  endurance_sleep: 'tabEnduranceSleep',
  pro_command: 'tabProCommand',
  pro_load: 'tabProLoad',
  pro_sleep: 'tabProSleep',
}

export interface BuildPresetOptions {
  hasMarathonGoal?: boolean
  hasGoal?: boolean
  includeGoalHero?: boolean
}

export function buildPresetDashboards(
  preset: ProfilePresetId,
  options: BuildPresetOptions = {},
): DashboardTabConfig[] {
  const hasGoal = options.hasGoal ?? options.hasMarathonGoal ?? (preset === 'endurance')
  const includeGoalHero = Boolean(options.includeGoalHero && hasGoal)

  if (preset === 'wellness') {
    return [
      {
        id: 'wellness_today',
        preset_key: 'wellness_today',
        name: null,
        layout: {
          hero: includeGoalHero
            ? ['recovery', 'sleep_rhythm', 'marathon']
            : ['recovery', 'sleep_rhythm', 'recent_journal'],
          kpi: ['sleep', 'hrv', 'rhr', 'vitals', 'steps', 'body_weight'],
          extra: includeGoalHero ? ['recent_journal'] : [],
          show_workouts: false,
        },
      },
    ]
  }
  if (preset === 'fitness') {
    return [
      {
        id: 'fitness_main',
        preset_key: 'fitness_main',
        name: null,
        layout: {
          hero: includeGoalHero
            ? ['recovery', 'budget', 'marathon']
            : ['recovery', 'budget', 'sleep_rhythm'],
          kpi: ['sleep', 'hrv', 'rhr', 'vitals', 'steps', 'body_weight'],
          extra: includeGoalHero ? ['training_plan', 'sleep_rhythm'] : ['training_plan', 'vo2max'],
          show_workouts: true,
        },
      },
    ]
  }
  if (preset === 'endurance') {
    return [
      {
        id: 'endurance_overview',
        preset_key: 'endurance_overview',
        name: null,
        layout: {
          hero: ['recovery', 'budget', hasGoal ? 'marathon' : 'vo2max'],
          kpi: ['hrv', 'rhr', 'sleep', 'acwr', 'vitals', hasGoal ? 'vo2max' : 'body_weight'],
          extra: ['training_plan', 'sleep_rhythm'],
          show_workouts: true,
        },
      },
    ]
  }
  return [
    {
      id: 'pro_command',
      preset_key: 'pro_command',
      name: null,
      layout: {
        hero: ['recovery', 'budget', hasGoal ? 'marathon' : 'sleep_rhythm'],
        kpi: ['hrv', 'rhr', 'sleep', 'acwr', 'vitals', 'vo2max'],
        extra: ['effort_cost', 'training_plan', 'recent_journal'],
        show_workouts: true,
      },
    },
  ]
}

export function buildDefaultOverviewDashboard(hasMarathonGoal = false): DashboardTabConfig {
  return {
    id: 'default',
    preset_key: null,
    name: null,
    layout: getDefaultSummaryLayout(hasMarathonGoal),
  }
}

export function normalizePresetName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function isDuplicatePresetName(candidate: string, existingNames: string[]): boolean {
  const norm = normalizePresetName(candidate)
  if (!norm) return false
  return existingNames.some((existing) => normalizePresetName(existing) === norm)
}

export function generateUniquePresetName(baseName: string, existingNames: string[]): string {
  const cleanBase = baseName.trim().replace(/\s+/g, ' ').slice(0, MAX_TAB_NAME_LEN)
  if (!cleanBase) return 'Preset'
  if (!isDuplicatePresetName(cleanBase, existingNames)) return cleanBase
  for (let n = 2; n < 100; n += 1) {
    const suffix = ` ${n}`
    const candidate = `${cleanBase.slice(0, MAX_TAB_NAME_LEN - suffix.length).trimEnd()}${suffix}`
    if (!isDuplicatePresetName(candidate, existingNames)) return candidate
  }
  return cleanBase
}

export function countTabWidgets(layout: SummaryLayoutConfig): number {
  return layout.hero.length + layout.kpi.length + layout.extra.length
}

export function resolveDashboardsState(
  cfg: {
    dashboards?: DashboardTabConfig[] | null
    active_dashboard_id?: string | null
    summary_layout?: Partial<SummaryLayoutConfig> | null
    customized?: boolean
  } | null | undefined,
  fallbackHasMarathonGoal: boolean,
): { dashboards: DashboardTabConfig[]; activeDashboardId: string } {
  if (cfg?.dashboards && Array.isArray(cfg.dashboards) && cfg.dashboards.length > 0) {
    const cleanTabs: DashboardTabConfig[] = cfg.dashboards
      .slice(0, MAX_DASHBOARD_TABS)
      .map((tab) => ({
        id: tab.id,
        preset_key: tab.preset_key ?? null,
        name: tab.name && tab.name.trim() ? tab.name.trim().slice(0, MAX_TAB_NAME_LEN) : null,
        layout: sanitizeSummaryLayout(tab.layout, fallbackHasMarathonGoal),
      }))
    const validActive =
      cfg.active_dashboard_id && cleanTabs.some((t) => t.id === cfg.active_dashboard_id)
        ? cfg.active_dashboard_id
        : cleanTabs[0].id
    return { dashboards: cleanTabs, activeDashboardId: validActive }
  }

  if (cfg?.customized && cfg.summary_layout) {
    return {
      dashboards: [
        {
          id: 'default',
          preset_key: null,
          name: null,
          layout: sanitizeSummaryLayout(cfg.summary_layout, fallbackHasMarathonGoal),
        },
      ],
      activeDashboardId: 'default',
    }
  }

  return {
    dashboards: [
      {
        id: 'default',
        preset_key: null,
        name: null,
        layout: getDefaultSummaryLayout(fallbackHasMarathonGoal),
      },
    ],
    activeDashboardId: 'default',
  }
}

/**
 * Deterministically resolve the active athlete/wellness profile without regressing
 * upgraded v1.x users or users who ran Reset Layout (profilePreset === null).
 */
export function resolveEffectiveProfilePreset(opts: {
  profilePreset: ProfilePresetId | null | undefined
  activeDashboardPresetKey: DashboardTabPresetKey | null | undefined
  hasRaceGoal: boolean
}): ProfilePresetId {
  const pk = opts.activeDashboardPresetKey
  if (pk) {
    if (pk.startsWith('wellness_')) return 'wellness'
    if (pk.startsWith('fitness_')) return 'fitness'
    if (pk.startsWith('endurance_')) return 'endurance'
    if (pk.startsWith('pro_')) return 'pro_lab'
  }
  if (opts.profilePreset) return opts.profilePreset
  return opts.hasRaceGoal ? 'endurance' : 'fitness'
}

/**
 * Default Summary layout:
 * - Runners keep Recovery + Weekly TRIMP Budget + Marathon Forecast in the hero row.
 * - Non-runners keep Recovery + Weekly TRIMP Budget (useful for gym/fitness too)
 *   and swap Marathon Forecast for Sleep Rhythm & Debt in the hero row.
 */
export function buildOnboardingSkipPayload(preserveExistingDashboards: boolean): {
  clear_profile_preset: boolean
  dashboards: DashboardTabConfig[]
  active_dashboard_id: string
  onboarding_completed: boolean
} | null {
  if (preserveExistingDashboards) {
    return null
  }
  const overviewTab = buildDefaultOverviewDashboard(false)
  return {
    clear_profile_preset: true,
    dashboards: [overviewTab],
    active_dashboard_id: overviewTab.id,
    onboarding_completed: true,
  }
}

export function getDefaultSummaryLayout(hasMarathonGoal: boolean): SummaryLayoutConfig {
  if (hasMarathonGoal) {
    return {
      hero: ['recovery', 'budget', 'marathon'],
      kpi: ['hrv', 'rhr', 'sleep', 'acwr', 'vitals', 'vo2max'],
      extra: [],
      show_workouts: true,
    }
  }
  return {
    hero: ['recovery', 'budget', 'sleep_rhythm'],
    kpi: ['hrv', 'rhr', 'sleep', 'steps', 'vitals', 'body_weight'],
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
