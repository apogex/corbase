import type {
  AiCustomQuickPrompt,
  AiQuickPromptBasePack,
  AiQuickPromptOrderScope,
  AiQuickPromptScope,
  AiQuickPromptsPrefs,
} from '../api/client'
import { translations, type Lang } from '../i18n/translations'
import type { DashboardTabPresetKey, ProfilePresetId } from './summaryLayout'

export const QUICK_PROMPTS_SCHEMA_VERSION = 1
export const MAX_CUSTOM_QUICK_PROMPTS = 10
export const QUICK_PROMPT_TITLE_MIN_LEN = 1
export const QUICK_PROMPT_TITLE_MAX_LEN = 48
export const QUICK_PROMPT_TEXT_MIN_LEN = 5
export const QUICK_PROMPT_TEXT_MAX_LEN = 1000

export const QUICK_PROMPT_BASE_PACKS: readonly AiQuickPromptBasePack[] = [
  'wellness',
  'fitness',
  'endurance',
]

export const QUICK_PROMPT_ORDER_SCOPES: readonly AiQuickPromptOrderScope[] = [
  'default',
  'metric',
  'sleep',
  'journal',
  'plan',
  'settings',
]

export const QUICK_PROMPT_CUSTOM_SCOPES: readonly AiQuickPromptScope[] = [
  'all',
  'default',
  'metric',
  'sleep',
  'journal',
  'plan',
  'settings',
]

export type BuiltinQuickPromptId = keyof typeof translations.en.aiQuickPromptsBuiltin

export const WELLNESS_BUILTIN_IDS: readonly BuiltinQuickPromptId[] = [
  'wellness_morning',
  'wellness_week',
  'wellness_vitals',
  'wellness_journal_link',
]

export const FITNESS_BUILTIN_IDS: readonly BuiltinQuickPromptId[] = [
  'fitness_morning',
  'fitness_week',
  'fitness_recovery_habits',
  'fitness_strain',
]

export const ENDURANCE_BUILTIN_IDS: readonly BuiltinQuickPromptId[] = [
  'endurance_morning',
  'endurance_week',
  'endurance_strain',
  'endurance_efficiency',
]

export const METRIC_BUILTIN_IDS: readonly BuiltinQuickPromptId[] = ['metric_trend']

export const SLEEP_BUILTIN_IDS: readonly BuiltinQuickPromptId[] = [
  'sleep_debt',
  'sleep_rhythm',
  'sleep_triggers',
]

export const JOURNAL_BUILTIN_IDS: readonly BuiltinQuickPromptId[] = [
  'journal_impact',
  'journal_patterns',
  'journal_blind_spots',
]

export const PLAN_BUILTIN_IDS: readonly BuiltinQuickPromptId[] = [
  'plan_next_week',
  'plan_adjust_week',
  'plan_double_day',
  'plan_compliance',
]

export const SETTINGS_BUILTIN_IDS: readonly BuiltinQuickPromptId[] = [
  'settings_explain',
  'settings_audit',
  'settings_weights',
]

export const ALL_BUILTIN_QUICK_PROMPT_IDS: ReadonlySet<string> = new Set<string>([
  ...WELLNESS_BUILTIN_IDS,
  ...FITNESS_BUILTIN_IDS,
  ...ENDURANCE_BUILTIN_IDS,
  ...METRIC_BUILTIN_IDS,
  ...SLEEP_BUILTIN_IDS,
  ...JOURNAL_BUILTIN_IDS,
  ...PLAN_BUILTIN_IDS,
  ...SETTINGS_BUILTIN_IDS,
])

export interface ResolvedQuickPrompt {
  id: string
  title: string
  prompt: string
  isBuiltin: boolean
  isEdited: boolean
  isHidden: boolean
  scope: AiQuickPromptScope
}

export function emptyQuickPromptsPrefs(): AiQuickPromptsPrefs {
  return {
    version: QUICK_PROMPTS_SCHEMA_VERSION,
    base_pack: null,
    hidden_builtin_ids: [],
    builtin_overrides: {},
    custom: [],
    order_by_scope: {},
  }
}

function isValidBasePack(val: unknown): val is AiQuickPromptBasePack {
  return val === 'wellness' || val === 'fitness' || val === 'endurance'
}

export function normalizeQuickPromptsPrefs(
  prefs?: AiQuickPromptsPrefs | null,
): AiQuickPromptsPrefs {
  if (!prefs) return emptyQuickPromptsPrefs()
  return {
    version: QUICK_PROMPTS_SCHEMA_VERSION,
    base_pack: isValidBasePack(prefs.base_pack) ? prefs.base_pack : null,
    hidden_builtin_ids: Array.isArray(prefs.hidden_builtin_ids)
      ? prefs.hidden_builtin_ids.filter((id) => typeof id === 'string')
      : [],
    builtin_overrides:
      prefs.builtin_overrides && typeof prefs.builtin_overrides === 'object'
        ? { ...prefs.builtin_overrides }
        : {},
    custom: Array.isArray(prefs.custom) ? prefs.custom.map((item) => ({ ...item })) : [],
    order_by_scope:
      prefs.order_by_scope && typeof prefs.order_by_scope === 'object'
        ? Object.fromEntries(
            Object.entries(prefs.order_by_scope).map(([k, v]) => [
              k,
              Array.isArray(v) ? [...v] : [],
            ]),
          )
        : {},
  }
}

export function profilePresetToBasePack(
  profilePreset: ProfilePresetId | AiQuickPromptBasePack,
): AiQuickPromptBasePack {
  switch (profilePreset) {
    case 'wellness':
      return 'wellness'
    case 'fitness':
      return 'fitness'
    case 'endurance':
    case 'pro_lab':
      return 'endurance'
  }
}

/**
 * Resolve the effective 3-pack base set (`wellness` | `fitness` | `endurance`):
 * explicit `basePack` always wins; otherwise falls back silently to
 * `activeDashboardPresetKey ?? profilePreset ?? (hasRaceGoal ? 'endurance' : 'fitness')`.
 */
export function resolveEffectiveBasePack(opts: {
  basePack?: AiQuickPromptBasePack | null
  profilePreset: ProfilePresetId | null | undefined
  activeDashboardPresetKey: DashboardTabPresetKey | null | undefined
  hasRaceGoal: boolean
}): AiQuickPromptBasePack {
  if (isValidBasePack(opts.basePack)) return opts.basePack
  const pk = opts.activeDashboardPresetKey
  if (pk) {
    if (pk.startsWith('wellness_')) return 'wellness'
    if (pk.startsWith('fitness_')) return 'fitness'
    if (pk.startsWith('endurance_') || pk.startsWith('pro_')) return 'endurance'
  }
  if (opts.profilePreset) {
    return profilePresetToBasePack(opts.profilePreset)
  }
  return opts.hasRaceGoal ? 'endurance' : 'fitness'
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

/** Map the active app view (context.view) to its quick prompt editor tab scope. */
export function resolveActivePromptScope(view: string | null | undefined): AiQuickPromptOrderScope {
  switch (view) {
    case 'metric':
      return 'metric'
    case 'sleep':
      return 'sleep'
    case 'journal':
      return 'journal'
    case 'plan':
      return 'plan'
    case 'settings':
      return 'settings'
    default:
      return 'default'
  }
}

export function getProfileDefaultBuiltinIds(
  profilePreset: ProfilePresetId | AiQuickPromptBasePack,
): readonly BuiltinQuickPromptId[] {
  switch (profilePresetToBasePack(profilePreset)) {
    case 'wellness':
      return WELLNESS_BUILTIN_IDS
    case 'fitness':
      return FITNESS_BUILTIN_IDS
    case 'endurance':
      return ENDURANCE_BUILTIN_IDS
  }
}

export function getScopeBuiltinIds(
  scope: AiQuickPromptOrderScope,
  profilePreset: ProfilePresetId | AiQuickPromptBasePack,
): readonly BuiltinQuickPromptId[] {
  switch (scope) {
    case 'default':
      return getProfileDefaultBuiltinIds(profilePreset)
    case 'metric':
      return METRIC_BUILTIN_IDS
    case 'sleep':
      return SLEEP_BUILTIN_IDS
    case 'journal':
      return JOURNAL_BUILTIN_IDS
    case 'plan':
      return PLAN_BUILTIN_IDS
    case 'settings':
      return SETTINGS_BUILTIN_IDS
  }
}

export function getMorningBriefingBuiltinId(
  profilePreset: ProfilePresetId | AiQuickPromptBasePack,
): BuiltinQuickPromptId {
  switch (profilePresetToBasePack(profilePreset)) {
    case 'wellness':
      return 'wellness_morning'
    case 'fitness':
      return 'fitness_morning'
    case 'endurance':
      return 'endurance_morning'
  }
}

/** Resolve the morning briefing prompt respecting explicit base_pack, profile fallback, and user override. */
export function getMorningBriefingPrompt(
  profilePreset: ProfilePresetId | AiQuickPromptBasePack,
  lang: Lang,
  prefs?: AiQuickPromptsPrefs | null,
): string {
  const effectivePack =
    prefs && isValidBasePack(prefs.base_pack)
      ? prefs.base_pack
      : profilePresetToBasePack(profilePreset)
  const id = getMorningBriefingBuiltinId(effectivePack)
  const override = prefs?.builtin_overrides?.[id]
  if (override && typeof override.prompt === 'string' && override.prompt.trim()) {
    return override.prompt.trim()
  }
  return translations[lang].aiQuickPromptsBuiltin[id].prompt
}

function buildBuiltinItem(
  id: BuiltinQuickPromptId,
  scope: AiQuickPromptOrderScope,
  lang: Lang,
  prefs: AiQuickPromptsPrefs,
): ResolvedQuickPrompt {
  const base = translations[lang].aiQuickPromptsBuiltin[id]
  const override = prefs.builtin_overrides[id]
  const isEdited = Boolean(override && override.title.trim() && override.prompt.trim())
  return {
    id,
    title: isEdited ? override.title.trim() : base.title,
    prompt: isEdited ? override.prompt.trim() : base.prompt,
    isBuiltin: true,
    isEdited,
    isHidden: prefs.hidden_builtin_ids.includes(id),
    scope,
  }
}

function buildCustomItem(item: AiCustomQuickPrompt): ResolvedQuickPrompt {
  return {
    id: item.id,
    title: item.title,
    prompt: item.prompt,
    isBuiltin: false,
    isEdited: false,
    isHidden: false,
    scope: item.scope,
  }
}

/**
 * Resolve all prompts (including hidden built-ins) for a single editor tab scope,
 * applying per-scope custom ordering and placing newly created custom prompts at the end.
 */
export function resolveScopePromptsForEditor(opts: {
  scope: AiQuickPromptOrderScope
  profilePreset: ProfilePresetId | AiQuickPromptBasePack
  lang: Lang
  prefs?: AiQuickPromptsPrefs | null
}): ResolvedQuickPrompt[] {
  const norm = normalizeQuickPromptsPrefs(opts.prefs)
  const activePack = norm.base_pack ?? profilePresetToBasePack(opts.profilePreset)
  const builtinIds = getScopeBuiltinIds(opts.scope, activePack)
  const candidates: ResolvedQuickPrompt[] = [
    ...builtinIds.map((id) => buildBuiltinItem(id, opts.scope, opts.lang, norm)),
    ...norm.custom
      .filter((c) => c.scope === opts.scope || c.scope === 'all')
      .map(buildCustomItem),
  ]

  const savedOrder = norm.order_by_scope[opts.scope]
  if (!savedOrder || savedOrder.length === 0) {
    return candidates
  }

  const byId = new Map<string, ResolvedQuickPrompt>()
  for (const item of candidates) {
    byId.set(item.id, item)
  }

  const ordered: ResolvedQuickPrompt[] = []
  const placed = new Set<string>()
  for (const id of savedOrder) {
    const item = byId.get(id)
    if (item && !placed.has(id)) {
      placed.add(id)
      ordered.push(item)
    }
  }
  for (const item of candidates) {
    if (!placed.has(item.id)) {
      placed.add(item.id)
      ordered.push(item)
    }
  }
  return ordered
}

/**
 * Resolve the visible quick prompts shown in AiDrawer for the active view & profile.
 * On 'metric', metric-scoped prompts appear first, followed by deduplicated general profile prompts.
 */
export function resolveQuickPrompts(opts: {
  view: string | null | undefined
  profilePreset: ProfilePresetId | AiQuickPromptBasePack
  lang: Lang
  prefs?: AiQuickPromptsPrefs | null
}): ResolvedQuickPrompt[] {
  if (opts.view === 'sync') {
    return []
  }
  const activeScope = resolveActivePromptScope(opts.view)
  const primary = resolveScopePromptsForEditor({
    scope: activeScope,
    profilePreset: opts.profilePreset,
    lang: opts.lang,
    prefs: opts.prefs,
  }).filter((item) => !item.isHidden)

  if (activeScope !== 'metric') {
    return primary
  }

  const general = resolveScopePromptsForEditor({
    scope: 'default',
    profilePreset: opts.profilePreset,
    lang: opts.lang,
    prefs: opts.prefs,
  }).filter((item) => !item.isHidden)

  const seen = new Set(primary.map((item) => item.id))
  const combined = [...primary]
  for (const item of general) {
    if (!seen.has(item.id)) {
      seen.add(item.id)
      combined.push(item)
    }
  }
  return combined
}

/** Generate a unique custom prompt ID matching ^[a-z0-9_-]{3,40}$ without built-in collisions. */
export function generateCustomPromptId(existingIds: Iterable<string>): string {
  const taken = new Set<string>(existingIds)
  for (const bid of ALL_BUILTIN_QUICK_PROMPT_IDS) taken.add(bid)

  for (let attempt = 0; attempt < 32; attempt++) {
    let hex = ''
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(4)
      crypto.getRandomValues(bytes)
      hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    } else {
      hex = Math.floor(Math.random() * 0xffffffff)
        .toString(16)
        .padStart(8, '0')
    }
    const candidate = `custom_${hex}`
    if (!taken.has(candidate)) {
      return candidate
    }
  }
  return `custom_${Date.now().toString(36)}`
}

export function cleanSingleLineTitle(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').trim()
}

export interface PromptDraftValidation {
  titleError?: 'title_len'
  promptError?: 'prompt_len'
  limitError?: 'custom_limit'
}

export function validatePromptDraft(opts: {
  title: string
  prompt: string
  isNewCustom: boolean
  currentCustomCount: number
}): PromptDraftValidation {
  const errors: PromptDraftValidation = {}
  const cleanTitle = cleanSingleLineTitle(opts.title)
  const cleanPrompt = opts.prompt.trim()
  if (
    cleanTitle.length < QUICK_PROMPT_TITLE_MIN_LEN ||
    cleanTitle.length > QUICK_PROMPT_TITLE_MAX_LEN
  ) {
    errors.titleError = 'title_len'
  }
  if (
    cleanPrompt.length < QUICK_PROMPT_TEXT_MIN_LEN ||
    cleanPrompt.length > QUICK_PROMPT_TEXT_MAX_LEN
  ) {
    errors.promptError = 'prompt_len'
  }
  if (opts.isNewCustom && opts.currentCustomCount >= MAX_CUSTOM_QUICK_PROMPTS) {
    errors.limitError = 'custom_limit'
  }
  return errors
}

/** Reorder one item inside a single scope without mutating any other scope's order. */
export function movePromptInScope(
  prefs: AiQuickPromptsPrefs,
  scope: AiQuickPromptOrderScope,
  currentTabIds: readonly string[],
  index: number,
  delta: -1 | 1,
): AiQuickPromptsPrefs {
  const targetIdx = index + delta
  if (index < 0 || index >= currentTabIds.length || targetIdx < 0 || targetIdx >= currentTabIds.length) {
    return prefs
  }
  const reorderedTab = [...currentTabIds]
  const [moved] = reorderedTab.splice(index, 1)
  reorderedTab.splice(targetIdx, 0, moved)

  // Preserve IDs from other profile presets that might already sit in order_by_scope[scope].
  const norm = normalizeQuickPromptsPrefs(prefs)
  const existingOrder = norm.order_by_scope[scope] ?? []
  const inTabSet = new Set(reorderedTab)
  const preservedOthers = existingOrder.filter((id) => !inTabSet.has(id))

  return {
    ...norm,
    order_by_scope: {
      ...norm.order_by_scope,
      [scope]: [...reorderedTab, ...preservedOthers],
    },
  }
}

export function toggleBuiltinHidden(
  prefs: AiQuickPromptsPrefs,
  builtinId: string,
): AiQuickPromptsPrefs {
  const norm = normalizeQuickPromptsPrefs(prefs)
  const exists = norm.hidden_builtin_ids.includes(builtinId)
  return {
    ...norm,
    hidden_builtin_ids: exists
      ? norm.hidden_builtin_ids.filter((id) => id !== builtinId)
      : [...norm.hidden_builtin_ids, builtinId],
  }
}

export function upsertBuiltinOverride(
  prefs: AiQuickPromptsPrefs,
  builtinId: string,
  title: string,
  prompt: string,
): AiQuickPromptsPrefs {
  const norm = normalizeQuickPromptsPrefs(prefs)
  return {
    ...norm,
    builtin_overrides: {
      ...norm.builtin_overrides,
      [builtinId]: {
        title: cleanSingleLineTitle(title),
        prompt: prompt.trim(),
      },
    },
  }
}

export function clearBuiltinOverride(
  prefs: AiQuickPromptsPrefs,
  builtinId: string,
): AiQuickPromptsPrefs {
  const norm = normalizeQuickPromptsPrefs(prefs)
  const nextOverrides = { ...norm.builtin_overrides }
  delete nextOverrides[builtinId]
  return {
    ...norm,
    builtin_overrides: nextOverrides,
  }
}

export function upsertCustomPrompt(
  prefs: AiQuickPromptsPrefs,
  item: AiCustomQuickPrompt,
): AiQuickPromptsPrefs {
  const norm = normalizeQuickPromptsPrefs(prefs)
  const cleanItem: AiCustomQuickPrompt = {
    id: item.id.trim(),
    title: cleanSingleLineTitle(item.title),
    prompt: item.prompt.trim(),
    scope: item.scope,
  }
  const idx = norm.custom.findIndex((c) => c.id === cleanItem.id)
  const nextCustom =
    idx >= 0
      ? norm.custom.map((c, i) => (i === idx ? cleanItem : c))
      : [...norm.custom, cleanItem]

  // Clean out stale order entries if scope narrowed on edit.
  const nextOrder = { ...norm.order_by_scope }
  if (idx >= 0 && cleanItem.scope !== 'all') {
    for (const sk of QUICK_PROMPT_ORDER_SCOPES) {
      if (sk !== cleanItem.scope && Array.isArray(nextOrder[sk])) {
        const filtered = nextOrder[sk]!.filter((id) => id !== cleanItem.id)
        if (filtered.length > 0) nextOrder[sk] = filtered
        else delete nextOrder[sk]
      }
    }
  }
  return {
    ...norm,
    custom: nextCustom,
    order_by_scope: nextOrder,
  }
}

export function setQuickPromptsBasePack(
  prefs: AiQuickPromptsPrefs,
  basePack: AiQuickPromptBasePack,
): AiQuickPromptsPrefs {
  const norm = normalizeQuickPromptsPrefs(prefs)
  return {
    ...norm,
    base_pack: basePack,
  }
}

export function deleteCustomPrompt(
  prefs: AiQuickPromptsPrefs,
  customId: string,
): AiQuickPromptsPrefs {
  const norm = normalizeQuickPromptsPrefs(prefs)
  const nextOrder: Partial<Record<AiQuickPromptOrderScope, string[]>> = {}
  for (const sk of QUICK_PROMPT_ORDER_SCOPES) {
    const arr = norm.order_by_scope[sk]
    if (!arr) continue
    const filtered = arr.filter((id) => id !== customId)
    if (filtered.length > 0) nextOrder[sk] = filtered
  }
  return {
    ...norm,
    custom: norm.custom.filter((c) => c.id !== customId),
    order_by_scope: nextOrder,
  }
}
