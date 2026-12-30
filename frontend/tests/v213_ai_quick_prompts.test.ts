import assert from 'node:assert/strict'
import test from 'node:test'

import type { AiQuickPromptsPrefs } from '../src/api/client'
import { translations } from '../src/i18n/translations'
import { PRIMARY_NAV_SECTIONS, PROMPT_SCREEN_SECTIONS } from '../src/utils/navigationSections'
import {
  ALL_BUILTIN_QUICK_PROMPT_IDS,
  MAX_CUSTOM_QUICK_PROMPTS,
  clearBuiltinOverride,
  deleteCustomPrompt,
  emptyQuickPromptsPrefs,
  generateCustomPromptId,
  getMorningBriefingPrompt,
  movePromptInScope,
  resolveActivePromptScope,
  resolveEffectiveBasePack,
  resolveEffectiveProfilePreset,
  resolveQuickPrompts,
  resolveScopePromptsForEditor,
  setQuickPromptsBasePack,
  toggleBuiltinHidden,
  upsertBuiltinOverride,
  upsertCustomPrompt,
  validatePromptDraft,
} from '../src/utils/aiQuickPrompts'

test('resolveEffectiveProfilePreset and resolveEffectiveBasePack follow explicit base_pack -> active tab -> profilePreset -> raceGoal chain', () => {
  // Explicit base_pack always wins over stale dashboard.profile_preset (e.g. pro_lab with custom tab)
  assert.equal(
    resolveEffectiveBasePack({
      basePack: 'wellness',
      profilePreset: 'pro_lab',
      activeDashboardPresetKey: null,
      hasRaceGoal: true,
    }),
    'wellness',
  )
  assert.equal(
    resolveEffectiveBasePack({
      basePack: 'fitness',
      profilePreset: 'endurance',
      activeDashboardPresetKey: 'endurance_overview',
      hasRaceGoal: true,
    }),
    'fitness',
  )

  // When base_pack is null, active dashboard tab preset_key beats stale profile_preset
  assert.equal(
    resolveEffectiveBasePack({
      basePack: null,
      profilePreset: 'pro_lab',
      activeDashboardPresetKey: 'wellness_today',
      hasRaceGoal: true,
    }),
    'wellness',
  )
  assert.equal(
    resolveEffectiveProfilePreset({
      profilePreset: 'wellness',
      activeDashboardPresetKey: 'endurance_overview',
      hasRaceGoal: true,
    }),
    'endurance',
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
