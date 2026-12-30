import assert from 'node:assert/strict'
import test from 'node:test'

import type { AiQuickPromptsPrefs } from '../src/api/client'
import { translations } from '../src/i18n/translations'
import { PRIMARY_NAV_SECTIONS, PROMPT_SCREEN_SECTIONS } from '../src/utils/navigationSections'
import { resolveEffectiveProfilePreset as resolveEffectiveProfilePresetFromLayout } from '../src/utils/summaryLayout'
import {
  ALL_BUILTIN_QUICK_PROMPT_IDS,
  MAX_CUSTOM_QUICK_PROMPTS,
  clearBuiltinOverride,
  countVisiblePromptsByScope,
  deleteCustomPrompt,
  emptyQuickPromptsPrefs,
  generateCustomPromptId,
  getMorningBriefingPrompt,
  movePromptInScope,
  profilePresetToBasePack,
  resolveActivePromptScope,
  resolveEffectiveProfilePreset,
  resolveQuickPrompts,
  resolveScopePromptsForEditor,
  setQuickPromptsBasePack,
  toggleBuiltinHidden,
  unhideScopeBuiltins,
  upsertBuiltinOverride,
  upsertCustomPrompt,
  validatePromptDraft,
} from '../src/utils/aiQuickPrompts'

test('resolveEffectiveProfilePreset, profilePresetToBasePack, and explicit base_pack follow active tab -> profilePreset -> raceGoal chain', () => {
  assert.equal(resolveEffectiveProfilePreset, resolveEffectiveProfilePresetFromLayout)

  // profilePresetToBasePack maps all 4 profile presets into 3 base packs
  assert.equal(profilePresetToBasePack('wellness'), 'wellness')
  assert.equal(profilePresetToBasePack('fitness'), 'fitness')
  assert.equal(profilePresetToBasePack('endurance'), 'endurance')
  assert.equal(profilePresetToBasePack('pro_lab'), 'endurance')

  // Active dashboard tab preset_key beats stale profile_preset
  assert.equal(
    resolveEffectiveProfilePreset({
      profilePreset: 'wellness',
      activeDashboardPresetKey: 'endurance_overview',
      hasRaceGoal: true,
    }),
    'endurance',
  )
  assert.equal(
    resolveEffectiveProfilePreset({
      profilePreset: 'pro_lab',
      activeDashboardPresetKey: 'wellness_today',
      hasRaceGoal: true,
    }),
    'wellness',
  )

  // profile_preset === null falls back to active dashboard tab preset_key
  assert.equal(
    resolveEffectiveProfilePreset({
      profilePreset: null,
      activeDashboardPresetKey: 'wellness_today',
      hasRaceGoal: false,
    }),
    'wellness',
  )
  assert.equal(
    resolveEffectiveProfilePreset({
      profilePreset: null,
      activeDashboardPresetKey: 'fitness_main',
      hasRaceGoal: true,
    }),
    'fitness',
  )
  assert.equal(
    resolveEffectiveProfilePreset({
      profilePreset: null,
      activeDashboardPresetKey: 'endurance_load',
      hasRaceGoal: false,
    }),
    'endurance',
  )
  assert.equal(
    resolveEffectiveProfilePreset({
      profilePreset: null,
      activeDashboardPresetKey: 'pro_command',
      hasRaceGoal: false,
    }),
    'pro_lab',
  )

  // When both are null (v1.x upgrade or Reset Layout), race goal -> endurance, otherwise fitness (NEVER wellness)
  assert.equal(
    resolveEffectiveProfilePreset({
      profilePreset: null,
      activeDashboardPresetKey: null,
      hasRaceGoal: true,
    }),
    'endurance',
  )
  assert.equal(
    resolveEffectiveProfilePreset({
      profilePreset: null,
      activeDashboardPresetKey: null,
      hasRaceGoal: false,
    }),
    'fitness',
  )

  // Explicit prefs.base_pack switches resolveQuickPrompts and getMorningBriefingPrompt without touching custom prompts
  const withPack = setQuickPromptsBasePack(
    upsertCustomPrompt(emptyQuickPromptsPrefs(), {
      id: 'custom_12345678',
      title: 'My custom',
      prompt: 'Analyze my recovery after travel',
      scope: 'default',
    }),
    'wellness',
  )
  const resolved = resolveQuickPrompts({
    view: 'summary',
    profilePreset: 'pro_lab',
    lang: 'en',
    prefs: withPack,
  })
  assert.equal(resolved[0].id, 'wellness_morning')
  assert.equal(resolved[resolved.length - 1].id, 'custom_12345678')
  assert.equal(
    getMorningBriefingPrompt('pro_lab', 'en', withPack),
    translations.en.aiQuickPromptsBuiltin.wellness_morning.prompt,
  )

  // Explicit base_pack='fitness' also overrides endurance profilePreset across both helpers
  const withFitnessPack = setQuickPromptsBasePack(emptyQuickPromptsPrefs(), 'fitness')
  assert.deepEqual(
    resolveQuickPrompts({
      view: 'summary',
      profilePreset: 'endurance',
      lang: 'en',
      prefs: withFitnessPack,
    }).map((p) => p.id),
    ['fitness_morning', 'fitness_week', 'fitness_recovery_habits', 'fitness_strain'],
  )
  assert.equal(
    getMorningBriefingPrompt('endurance', 'ru', withFitnessPack),
    translations.ru.aiQuickPromptsBuiltin.fitness_morning.prompt,
  )
})

test('wellness profile has zero training jargon in quick prompts, intro, and placeholder (EN and RU)', () => {
  const jargonRe = /\b(TRIMP|ACWR|workout|workouts|training|тренировк|нагрузк[аи]\s+на\s+недел)/i
  for (const lang of ['en', 'ru'] as const) {
    const prompts = resolveQuickPrompts({
      view: 'summary',
      profilePreset: 'wellness',
      lang,
    })
    assert.equal(prompts.length, 4)
    assert.equal(
      prompts.some((p) => p.id === 'metric_trend'),
      false,
    )
    for (const p of prompts) {
      assert.equal(jargonRe.test(p.title), false, `Unexpected jargon in wellness title (${lang}): ${p.title}`)
      assert.equal(jargonRe.test(p.prompt), false, `Unexpected jargon in wellness prompt (${lang}): ${p.prompt}`)
    }
    assert.equal(jargonRe.test(translations[lang].aiPlaceholderWellness), false)
  }
})

test('resolveQuickPrompts scopes metric_trend, sleep, journal, plan, settings, and hides prompts on sync', () => {
  assert.equal(resolveActivePromptScope('sleep'), 'sleep')
  assert.equal(resolveActivePromptScope('journal'), 'journal')
  assert.equal(resolveActivePromptScope('plan'), 'plan')
  assert.equal(resolveActivePromptScope('metric'), 'metric')
  assert.equal(resolveActivePromptScope('settings'), 'settings')
  assert.equal(resolveActivePromptScope('summary'), 'default')
  assert.equal(resolveActivePromptScope('sync'), 'default')

  // metric_trend ONLY on 'metric' view, and appears first ahead of profile defaults
  const onMetric = resolveQuickPrompts({ view: 'metric', profilePreset: 'endurance', lang: 'en' })
  assert.equal(onMetric[0].id, 'metric_trend')
  assert.deepEqual(
    onMetric.map((p) => p.id),
    ['metric_trend', 'endurance_morning', 'endurance_week', 'endurance_strain', 'endurance_efficiency'],
  )

  for (const nonMetricView of ['summary', 'sleep', 'journal', 'plan', 'settings', 'sync']) {
    const items = resolveQuickPrompts({ view: nonMetricView, profilePreset: 'endurance', lang: 'en' })
    assert.equal(
      items.some((p) => p.id === 'metric_trend'),
      false,
      `metric_trend leaked into view=${nonMetricView}`,
    )
  }

  assert.deepEqual(
    resolveQuickPrompts({ view: 'sleep', profilePreset: 'wellness', lang: 'en' }).map((p) => p.id),
    ['sleep_debt', 'sleep_rhythm', 'sleep_triggers'],
  )
  assert.deepEqual(
    resolveQuickPrompts({ view: 'journal', profilePreset: 'fitness', lang: 'ru' }).map((p) => p.id),
    ['journal_impact', 'journal_patterns', 'journal_blind_spots'],
  )
  assert.deepEqual(
    resolveQuickPrompts({ view: 'plan', profilePreset: 'endurance', lang: 'ru' }).map((p) => p.id),
    ['plan_next_week', 'plan_adjust_week', 'plan_double_day', 'plan_compliance'],
  )
  assert.deepEqual(
    resolveQuickPrompts({ view: 'settings', profilePreset: 'wellness', lang: 'ru' }).map((p) => p.id),
    ['settings_explain', 'settings_audit', 'settings_weights'],
  )
  // Sync view always hides quick prompts (even when scope='all' custom prompts exist)
  const withAllCustom = upsertCustomPrompt(emptyQuickPromptsPrefs(), {
    id: 'custom_sync_test',
    title: 'Global',
    prompt: 'Analyze my recovery over 7 days',
    scope: 'all',
  })
  assert.deepEqual(
    resolveQuickPrompts({ view: 'sync', profilePreset: 'fitness', lang: 'ru', prefs: withAllCustom }),
    [],
  )
})

test('customization: override, hide, append custom at end, deduplicate scope=all on metric, and independent tab order', () => {
  let prefs: AiQuickPromptsPrefs = emptyQuickPromptsPrefs()

  // Edit built-in wellness_morning and hide wellness_vitals
  prefs = upsertBuiltinOverride(prefs, 'wellness_morning', 'Morning short', 'Give me 3 bullets on sleep and HRV')
  prefs = toggleBuiltinHidden(prefs, 'wellness_vitals')

  // Add custom prompt with scope='all' -> lands at end of every tab and does NOT duplicate on 'metric'
  const cid = generateCustomPromptId([])
  assert.match(cid, /^custom_[0-9a-f]{8}$/)
  assert.equal(ALL_BUILTIN_QUICK_PROMPT_IDS.has(cid), false)

  prefs = upsertCustomPrompt(prefs, {
    id: cid,
    title: 'Post-flight check',
    prompt: 'Compare 3 days post-flight sleep and HRV to baseline',
    scope: 'all',
  })

  const summaryEn = resolveQuickPrompts({ view: 'summary', profilePreset: 'wellness', lang: 'en', prefs })
  assert.deepEqual(
    summaryEn.map((p) => p.id),
    ['wellness_morning', 'wellness_week', 'wellness_journal_link', cid],
  )
  assert.equal(summaryEn[0].title, 'Morning short')
  assert.equal(summaryEn[0].isEdited, true)

  // Language switch (Cmd+T) translates untouched built-ins while keeping overridden/custom text verbatim
  const summaryRu = resolveQuickPrompts({ view: 'summary', profilePreset: 'wellness', lang: 'ru', prefs })
  assert.equal(summaryRu[0].title, 'Morning short')
  assert.equal(summaryRu[1].title, translations.ru.aiQuickPromptsBuiltin.wellness_week.title)
  assert.equal(summaryRu[3].title, 'Post-flight check')

  // On metric view, scope='all' custom prompt must appear ONCE (no duplicate!)
  const metricItems = resolveQuickPrompts({ view: 'metric', profilePreset: 'wellness', lang: 'en', prefs })
  assert.equal(metricItems.filter((p) => p.id === cid).length, 1)

  // Reordering in 'sleep' tab does NOT affect 'default' tab order
  const sleepIdsBefore = resolveScopePromptsForEditor({
    scope: 'sleep',
    profilePreset: 'wellness',
    lang: 'en',
    prefs,
  }).map((p) => p.id)
  assert.deepEqual(sleepIdsBefore, ['sleep_debt', 'sleep_rhythm', 'sleep_triggers', cid])

  prefs = movePromptInScope(prefs, 'sleep', sleepIdsBefore, 3, -1)
  const sleepIdsAfter = resolveScopePromptsForEditor({
    scope: 'sleep',
    profilePreset: 'wellness',
    lang: 'en',
    prefs,
  }).map((p) => p.id)
  assert.deepEqual(sleepIdsAfter, ['sleep_debt', 'sleep_rhythm', cid, 'sleep_triggers'])
  assert.equal(prefs.order_by_scope.default, undefined)

  // Hiding ALL prompts in sleep + deleting custom leaves empty visible list
  prefs = deleteCustomPrompt(prefs, cid)
  for (const sid of ['sleep_debt', 'sleep_rhythm', 'sleep_triggers']) {
    prefs = toggleBuiltinHidden(prefs, sid)
  }
  assert.deepEqual(
    resolveQuickPrompts({ view: 'sleep', profilePreset: 'wellness', lang: 'en', prefs }),
    [],
  )

  // Clearing override restores built-in translation
  prefs = clearBuiltinOverride(prefs, 'wellness_morning')
  assert.equal(
    getMorningBriefingPrompt('wellness', 'ru', prefs),
    translations.ru.aiQuickPromptsBuiltin.wellness_morning.prompt,
  )
})

test('getMorningBriefingPrompt respects profilePreset and user override', () => {
  assert.equal(
    getMorningBriefingPrompt('wellness', 'en', null),
    translations.en.aiQuickPromptsBuiltin.wellness_morning.prompt,
  )
  assert.equal(
    getMorningBriefingPrompt('fitness', 'ru', null),
    translations.ru.aiQuickPromptsBuiltin.fitness_morning.prompt,
  )
  assert.equal(
    getMorningBriefingPrompt('endurance', 'en', null),
    translations.en.aiQuickPromptsBuiltin.endurance_morning.prompt,
  )
  assert.equal(
    getMorningBriefingPrompt('pro_lab', 'ru', null),
    translations.ru.aiQuickPromptsBuiltin.endurance_morning.prompt,
  )

  const edited = upsertBuiltinOverride(
    emptyQuickPromptsPrefs(),
    'wellness_morning',
    'My morning',
    'Custom morning wellness prompt text',
  )
  assert.equal(
    getMorningBriefingPrompt('wellness', 'ru', edited),
    'Custom morning wellness prompt text',
  )
})

test('validatePromptDraft enforces length and 10-item custom limits and catalog has zero em-dashes', () => {
  assert.deepEqual(
    validatePromptDraft({ title: '', prompt: 'abc', isNewCustom: true, currentCustomCount: MAX_CUSTOM_QUICK_PROMPTS }),
    { titleError: 'title_len', promptError: 'prompt_len', limitError: 'custom_limit' },
  )
  assert.deepEqual(
    validatePromptDraft({ title: 'Valid label', prompt: 'Valid prompt text', isNewCustom: false, currentCustomCount: MAX_CUSTOM_QUICK_PROMPTS }),
    {},
  )

  for (const lang of ['en', 'ru'] as const) {
    const builtin = translations[lang].aiQuickPromptsBuiltin
    assert.equal(Object.keys(builtin).length, 26)
    for (const [id, entry] of Object.entries(builtin)) {
      assert.equal(entry.title.includes('—'), false, `Em-dash in ${lang}.${id}.title`)
      assert.equal(entry.prompt.includes('—'), false, `Em-dash in ${lang}.${id}.prompt`)
      assert.equal(entry.title.endsWith('.'), false, `Trailing period in ${lang}.${id}.title`)
      assert.ok(entry.title.length >= 1 && entry.title.length <= 48, `Bad title len for ${lang}.${id}`)
      assert.ok(entry.prompt.length >= 5 && entry.prompt.length <= 1000, `Bad prompt len for ${lang}.${id}`)
      if (lang === 'ru') {
        assert.equal(
          /\b(Deep|Core|REM)\b/.test(entry.prompt),
          false,
          `Unlocalized English sleep stage in ru.${id}: ${entry.prompt}`,
        )
      }
    }
  }
})

test('PROMPT_SCREEN_SECTIONS mirrors PRIMARY_NAV_SECTIONS order, icons, and labels', () => {
  const navWithPrompts = PRIMARY_NAV_SECTIONS.filter((s) => Boolean(s.promptScope))
  assert.deepEqual(
    PROMPT_SCREEN_SECTIONS.map((s) => ({
      id: s.id,
      labelKey: s.labelKey,
      promptScope: s.promptScope,
      icon: s.icon,
      iconColor: s.iconColor,
    })),
    navWithPrompts.map((s) => ({
      id: s.id,
      labelKey: s.labelKey,
      promptScope: s.promptScope,
      icon: s.icon,
      iconColor: s.iconColor,
    })),
  )
  assert.deepEqual(
    PROMPT_SCREEN_SECTIONS.map((s) => s.id),
    ['summary', 'metric', 'plan', 'journal', 'sleep', 'settings'],
  )
  assert.deepEqual(
    PROMPT_SCREEN_SECTIONS.map((s) => translations.ru[s.labelKey]),
    ['Сводка', 'Метрики', 'План тренировок', 'Дневник', 'Ритм сна', 'Настройки атлета'],
  )
})

test('PM-4: resolveQuickPrompts on metric places metric-specific prompts before default prompts and respects explicit metric order for scope=all', () => {
  let prefs = emptyQuickPromptsPrefs()
  prefs = upsertCustomPrompt(prefs, {
    id: 'custom_metric_only',
    title: 'Metric deep dive',
    prompt: 'Explain the 30-day rolling slope for this metric',
    scope: 'metric',
  })
  prefs = upsertCustomPrompt(prefs, {
    id: 'custom_all_one',
    title: 'Global check',
    prompt: 'Summarize recent recovery and sleep trends',
    scope: 'all',
  })
  prefs = upsertCustomPrompt(prefs, {
    id: 'custom_all_two',
    title: 'Travel check',
    prompt: 'Compare post-travel HRV and sleep to my baseline',
    scope: 'all',
  })

  // Without order_by_scope.metric: metric-specific prompts come first, then default prompts
  // (including scope='all' prompts at their default positions, deduplicated).
  const defaultMetricOrder = resolveQuickPrompts({
    view: 'metric',
    profilePreset: 'wellness',
    lang: 'en',
    prefs,
  }).map((p) => p.id)
  assert.deepEqual(defaultMetricOrder, [
    'metric_trend',
    'custom_metric_only',
    'wellness_morning',
    'wellness_week',
    'wellness_vitals',
    'wellness_journal_link',
    'custom_all_one',
    'custom_all_two',
  ])

  // Moving custom_all_one in `default` scope updates where it appears on `metric`
  // when `order_by_scope.metric` does not explicitly list it.
  const defaultTabIds = resolveScopePromptsForEditor({
    scope: 'default',
    profilePreset: 'wellness',
    lang: 'en',
    prefs,
  }).map((p) => p.id)
  prefs = movePromptInScope(prefs, 'default', defaultTabIds, 4, -1) // custom_all_one before wellness_journal_link
  const withDefaultReorder = resolveQuickPrompts({
    view: 'metric',
    profilePreset: 'wellness',
    lang: 'en',
    prefs,
  }).map((p) => p.id)
  assert.deepEqual(withDefaultReorder, [
    'metric_trend',
    'custom_metric_only',
    'wellness_morning',
    'wellness_week',
    'wellness_vitals',
    'custom_all_one',
    'wellness_journal_link',
    'custom_all_two',
  ])

  // Explicit order_by_scope.metric that only lists metric-specific IDs reorders metric-specific
  // prompts while keeping unlisted scope='all' prompts in their default order.
  const metricOnlyOrderPrefs: AiQuickPromptsPrefs = {
    ...prefs,
    order_by_scope: {
      ...prefs.order_by_scope,
      metric: ['custom_metric_only', 'metric_trend'],
    },
  }
  assert.deepEqual(
    resolveQuickPrompts({
      view: 'metric',
      profilePreset: 'wellness',
      lang: 'en',
      prefs: metricOnlyOrderPrefs,
    }).map((p) => p.id),
    [
      'custom_metric_only',
      'metric_trend',
      'wellness_morning',
      'wellness_week',
      'wellness_vitals',
      'custom_all_one',
      'wellness_journal_link',
      'custom_all_two',
    ],
  )

  // Explicit order_by_scope.metric containing custom_all_one respects its chosen position
  // in metric, deduplicates it from default, and leaves unlisted custom_all_two in default order.
  const explicitAllInMetricPrefs: AiQuickPromptsPrefs = {
    ...prefs,
    order_by_scope: {
      ...prefs.order_by_scope,
      metric: ['custom_all_one', 'metric_trend', 'custom_metric_only'],
    },
  }
  const explicitResolved = resolveQuickPrompts({
    view: 'metric',
    profilePreset: 'wellness',
    lang: 'en',
    prefs: explicitAllInMetricPrefs,
  }).map((p) => p.id)
  assert.deepEqual(explicitResolved, [
    'custom_all_one',
    'metric_trend',
    'custom_metric_only',
    'wellness_morning',
    'wellness_week',
    'wellness_vitals',
    'wellness_journal_link',
    'custom_all_two',
  ])
  assert.equal(explicitResolved.filter((id) => id === 'custom_all_one').length, 1)

  // Even when metric_trend is hidden, unlisted scope='all' prompts still appear via default.
  const hiddenMetricPrefs = toggleBuiltinHidden(prefs, 'metric_trend')
  assert.deepEqual(
    resolveQuickPrompts({
      view: 'metric',
      profilePreset: 'wellness',
      lang: 'en',
      prefs: hiddenMetricPrefs,
    }).map((p) => p.id),
    [
      'custom_metric_only',
      'wellness_morning',
      'wellness_week',
      'wellness_vitals',
      'custom_all_one',
      'wellness_journal_link',
      'custom_all_two',
    ],
  )
})

test('PM-1: unhideScopeBuiltins restores only active screen built-ins while preserving overrides, order, custom, base_pack, and other screens', () => {
  let prefs = setQuickPromptsBasePack(emptyQuickPromptsPrefs(), 'wellness')
  prefs = upsertBuiltinOverride(
    prefs,
    'sleep_debt',
    'My sleep debt plan',
    'Give me a 5-day sleep debt recovery plan',
  )
  prefs = upsertCustomPrompt(prefs, {
    id: 'custom_keep_me',
    title: 'Keep custom',
    prompt: 'Analyze my recovery over the last 14 days',
    scope: 'sleep',
  })
  // Hide built-ins across multiple screens + another base pack
  for (const id of [
    'sleep_debt',
    'sleep_rhythm',
    'sleep_triggers',
    'journal_impact',
    'metric_trend',
    'wellness_morning',
    'wellness_week',
    'fitness_morning',
  ]) {
    prefs = toggleBuiltinHidden(prefs, id)
  }
  prefs = {
    ...prefs,
    order_by_scope: {
      sleep: ['sleep_triggers', 'sleep_debt', 'sleep_rhythm', 'custom_keep_me'],
      default: ['wellness_week', 'wellness_morning'],
    },
  }

  // Unhiding on 'sleep' removes ONLY sleep built-ins
  const afterSleep = unhideScopeBuiltins(prefs, 'sleep', 'pro_lab')
  assert.deepEqual(afterSleep.hidden_builtin_ids, [
    'journal_impact',
    'metric_trend',
    'wellness_morning',
    'wellness_week',
    'fitness_morning',
  ])
  assert.deepEqual(afterSleep.builtin_overrides, prefs.builtin_overrides)
  assert.deepEqual(afterSleep.order_by_scope, prefs.order_by_scope)
  assert.deepEqual(afterSleep.custom, prefs.custom)
  assert.equal(afterSleep.base_pack, 'wellness')

  // Unhiding on 'metric' removes metric_trend AND active base pack's default built-ins,
  // while leaving sleep, journal, and inactive pack (fitness_morning) hidden IDs untouched.
  const afterMetric = unhideScopeBuiltins(prefs, 'metric', 'pro_lab')
  assert.deepEqual(afterMetric.hidden_builtin_ids, [
    'sleep_debt',
    'sleep_rhythm',
    'sleep_triggers',
    'journal_impact',
    'fitness_morning',
  ])
  assert.deepEqual(afterMetric.builtin_overrides, prefs.builtin_overrides)
  assert.deepEqual(afterMetric.order_by_scope, prefs.order_by_scope)

  // Unhiding on 'summary' (default) respects profilePreset fallback when base_pack is null
  let nullPackPrefs = emptyQuickPromptsPrefs()
  for (const id of ['endurance_morning', 'wellness_morning', 'metric_trend', 'journal_impact']) {
    nullPackPrefs = toggleBuiltinHidden(nullPackPrefs, id)
  }
  const afterSummaryProLab = unhideScopeBuiltins(nullPackPrefs, 'summary', 'pro_lab')
  assert.deepEqual(afterSummaryProLab.hidden_builtin_ids, [
    'wellness_morning',
    'metric_trend',
    'journal_impact',
  ])

  // 'sync' view does not unhide any built-ins; null prefs returns clean empty prefs
  assert.deepEqual(unhideScopeBuiltins(prefs, 'sync', 'wellness').hidden_builtin_ids, prefs.hidden_builtin_ids)
  assert.deepEqual(unhideScopeBuiltins(null, 'sleep', 'fitness'), emptyQuickPromptsPrefs())
})

test('countVisiblePromptsByScope matches resolveScopePromptsForEditor across all 6 scopes', () => {
  assert.deepEqual(countVisiblePromptsByScope(null, 'pro_lab'), {
    default: 4,
    metric: 1,
    sleep: 3,
    journal: 3,
    plan: 4,
    settings: 3,
  })

  let prefs = setQuickPromptsBasePack(emptyQuickPromptsPrefs(), 'fitness')
  prefs = toggleBuiltinHidden(prefs, 'fitness_morning')
  prefs = toggleBuiltinHidden(prefs, 'fitness_strain')
  prefs = toggleBuiltinHidden(prefs, 'wellness_morning') // inactive base pack -> must not affect count
  prefs = toggleBuiltinHidden(prefs, 'metric_trend')
  prefs = toggleBuiltinHidden(prefs, 'plan_double_day')
  prefs = upsertCustomPrompt(prefs, {
    id: 'custom_all_cnt',
    title: 'All count',
    prompt: 'Analyze all my recent metrics in detail',
    scope: 'all',
  })
  prefs = upsertCustomPrompt(prefs, {
    id: 'custom_sleep_cnt',
    title: 'Sleep count',
    prompt: 'Review my sleep architecture over 14 nights',
    scope: 'sleep',
  })

  const counts = countVisiblePromptsByScope(prefs, 'pro_lab')
  assert.deepEqual(counts, {
    default: 3, // 4 - 2 hidden + 1 all
    metric: 1, // 1 - 1 hidden + 1 all
    sleep: 5, // 3 + 1 all + 1 sleep
    journal: 4, // 3 + 1 all
    plan: 4, // 4 - 1 hidden + 1 all
    settings: 4, // 3 + 1 all
  })

  for (const scope of ['default', 'metric', 'sleep', 'journal', 'plan', 'settings'] as const) {
    const editorVisible = resolveScopePromptsForEditor({
      scope,
      profilePreset: 'pro_lab',
      lang: 'en',
      prefs,
    }).filter((p) => !p.isHidden).length
    assert.equal(counts[scope], editorVisible, `Count mismatch for scope=${scope}`)
  }
})

test('upsertCustomPrompt prunes stale order_by_scope entries when narrowing scope from all', () => {
  let prefs = upsertCustomPrompt(emptyQuickPromptsPrefs(), {
    id: 'custom_narrow',
    title: 'Global prompt',
    prompt: 'Summarize my recovery and sleep trends',
    scope: 'all',
  })
  prefs = {
    ...prefs,
    order_by_scope: {
      default: ['custom_narrow', 'wellness_morning'],
      metric: ['custom_narrow'],
      sleep: ['sleep_debt', 'custom_narrow', 'sleep_rhythm'],
      journal: ['journal_impact', 'custom_narrow'],
    },
  }

  // Editing text while keeping scope='all' preserves all order entries
  const keptAll = upsertCustomPrompt(prefs, {
    id: 'custom_narrow',
    title: 'Global prompt v2',
    prompt: 'Summarize my recovery, HRV, and sleep trends',
    scope: 'all',
  })
  assert.deepEqual(keptAll.order_by_scope, prefs.order_by_scope)

  // Narrowing scope from 'all' to 'sleep' removes custom_narrow from every other scope
  // and deletes order_by_scope keys that become empty.
  const narrowed = upsertCustomPrompt(prefs, {
    id: 'custom_narrow',
    title: 'Sleep only prompt',
    prompt: 'Summarize my sleep stages and debt',
    scope: 'sleep',
  })
  assert.deepEqual(narrowed.order_by_scope, {
    default: ['wellness_morning'],
    sleep: ['sleep_debt', 'custom_narrow', 'sleep_rhythm'],
    journal: ['journal_impact'],
  })
  assert.equal('metric' in narrowed.order_by_scope, false)
})

test('movePromptInScope preserves other base packs order IDs in order_by_scope.default', () => {
  let prefs = setQuickPromptsBasePack(emptyQuickPromptsPrefs(), 'wellness')
  const wellnessIds = resolveScopePromptsForEditor({
    scope: 'default',
    profilePreset: 'wellness',
    lang: 'en',
    prefs,
  }).map((p) => p.id)
  // Move wellness_week to index 0
  prefs = movePromptInScope(prefs, 'default', wellnessIds, 1, -1)
  assert.deepEqual(prefs.order_by_scope.default, [
    'wellness_week',
    'wellness_morning',
    'wellness_vitals',
    'wellness_journal_link',
  ])

  // Switch to endurance and reorder endurance_strain up
  prefs = setQuickPromptsBasePack(prefs, 'endurance')
  const enduranceIds = resolveScopePromptsForEditor({
    scope: 'default',
    profilePreset: 'endurance',
    lang: 'en',
    prefs,
  }).map((p) => p.id)
  prefs = movePromptInScope(prefs, 'default', enduranceIds, 2, -1)
  assert.deepEqual(prefs.order_by_scope.default, [
    'endurance_morning',
    'endurance_strain',
    'endurance_week',
    'endurance_efficiency',
    'wellness_week',
    'wellness_morning',
    'wellness_vitals',
    'wellness_journal_link',
  ])

  // Switching back to wellness still renders the previously saved wellness order
  const backToWellness = setQuickPromptsBasePack(prefs, 'wellness')
  assert.deepEqual(
    resolveScopePromptsForEditor({
      scope: 'default',
      profilePreset: 'wellness',
      lang: 'en',
      prefs: backToWellness,
    }).map((p) => p.id),
    ['wellness_week', 'wellness_morning', 'wellness_vitals', 'wellness_journal_link'],
  )
})

test('i18n symmetry for quick prompt keys including new hidden badge and show-hidden button', () => {
  const enKeys = Object.keys(translations.en).sort()
  const ruKeys = Object.keys(translations.ru).sort()
  assert.deepEqual(enKeys, ruKeys)

  for (const key of ['aiPromptsBadgeHidden', 'aiPromptsShowHiddenBtn'] as const) {
    for (const lang of ['en', 'ru'] as const) {
      const value = translations[lang][key]
      assert.ok(value.length > 0)
      assert.equal(value.includes('—'), false)
      assert.equal(value.endsWith('.'), false)
    }
  }
})
