import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ALL_SUMMARY_WIDGET_IDS,
  PRIMARY_PRESET_KEY,
  PRO_WIDGET_IDS,
  WIDGET_COMPLEXITY_GROUPS,
  buildDefaultOverviewDashboard,
  buildOnboardingSkipPayload,
  buildPresetDashboards,
  countTabWidgets,
  generateUniquePresetName,
  getDefaultSummaryLayout,
  isDuplicatePresetName,
  listVisibleWidgetIds,
  resolveDashboardsState,
} from '../src/utils/summaryLayout'
import { openSummaryKpiMetric, type SummaryKpiId } from '../src/pages/summary/helpers'

test('buildPresetDashboards builds 1 rich preset per profile with expected widgets', () => {
  const wellness = buildPresetDashboards('wellness')
  assert.equal(wellness.length, 1)
  assert.equal(wellness[0].preset_key, PRIMARY_PRESET_KEY.wellness)
  assert.equal(wellness[0].layout.show_workouts, false)
  assert.equal(countTabWidgets(wellness[0].layout), 9)
  assert.equal(wellness[0].layout.hero.length, 3)
  assert.equal(wellness[0].layout.kpi.length, 6)
  assert.equal(wellness[0].layout.extra.length, 0)
  const wIds = listVisibleWidgetIds(wellness[0].layout)
  assert.ok(wellness[0].layout.kpi.includes('steps'))
  assert.ok(wellness[0].layout.kpi.includes('body_weight'))
  assert.ok(wIds.has('recent_journal'))
  assert.equal(wIds.has('blood_pressure'), false)
  assert.equal(wIds.has('effort_cost'), false)
  assert.equal(wIds.has('acwr'), false)
  assert.equal(wIds.has('budget'), false)

  const fitness = buildPresetDashboards('fitness')
  assert.equal(fitness.length, 1)
  assert.equal(fitness[0].preset_key, PRIMARY_PRESET_KEY.fitness)
  assert.equal(fitness[0].layout.show_workouts, true)
  assert.equal(countTabWidgets(fitness[0].layout), 11)
  assert.equal(fitness[0].layout.hero.length, 3)
  assert.equal(fitness[0].layout.kpi.length, 6)
  assert.equal(fitness[0].layout.extra.length, 2)
  const fIds = listVisibleWidgetIds(fitness[0].layout)
  assert.ok(fitness[0].layout.kpi.includes('steps'))
  assert.ok(fitness[0].layout.kpi.includes('body_weight'))
  assert.ok(fitness[0].layout.extra.includes('training_plan'))
  assert.ok(fitness[0].layout.extra.includes('vo2max'))
  assert.equal(fIds.has('effort_cost'), false)

  const fitnessGoal = buildPresetDashboards('fitness', { hasGoal: true, includeGoalHero: true })
  assert.ok(fitnessGoal[0].layout.hero.includes('marathon'))
  assert.ok(fitnessGoal[0].layout.extra.includes('training_plan'))
  assert.ok(fitnessGoal[0].layout.extra.includes('sleep_rhythm'))

  const enduranceGoal = buildPresetDashboards('endurance', { hasMarathonGoal: true })
  assert.equal(enduranceGoal.length, 1)
  assert.equal(enduranceGoal[0].preset_key, PRIMARY_PRESET_KEY.endurance)
  assert.equal(enduranceGoal[0].layout.show_workouts, true)
  assert.equal(countTabWidgets(enduranceGoal[0].layout), 11)
  assert.equal(enduranceGoal[0].layout.hero.length, 3)
  assert.equal(enduranceGoal[0].layout.kpi.length, 6)
  assert.equal(enduranceGoal[0].layout.extra.length, 2)
  assert.ok(enduranceGoal[0].layout.hero.includes('marathon'))
  assert.equal(listVisibleWidgetIds(enduranceGoal[0].layout).has('steps'), false)
  assert.ok(enduranceGoal[0].layout.kpi.includes('vo2max'))
  assert.ok(listVisibleWidgetIds(enduranceGoal[0].layout).has('sleep_rhythm'))
  assert.ok(listVisibleWidgetIds(enduranceGoal[0].layout).has('training_plan'))

  const enduranceNoGoal = buildPresetDashboards('endurance', { hasMarathonGoal: false })
  assert.equal(enduranceNoGoal.length, 1)
  assert.equal(countTabWidgets(enduranceNoGoal[0].layout), 11)
  assert.equal(enduranceNoGoal[0].layout.extra.length, 2)
  assert.ok(enduranceNoGoal[0].layout.hero.includes('vo2max'))
  assert.ok(enduranceNoGoal[0].layout.kpi.includes('body_weight'))
  assert.equal(listVisibleWidgetIds(enduranceNoGoal[0].layout).has('steps'), false)
  assert.ok(enduranceNoGoal[0].layout.extra.includes('sleep_rhythm'))
  assert.ok(enduranceNoGoal[0].layout.extra.includes('training_plan'))
  assert.equal(listVisibleWidgetIds(enduranceNoGoal[0].layout).has('marathon'), false)

  const proLabNoGoal = buildPresetDashboards('pro_lab', { hasMarathonGoal: false })
  assert.equal(proLabNoGoal.length, 1)
  assert.equal(proLabNoGoal[0].preset_key, PRIMARY_PRESET_KEY.pro_lab)
  assert.equal(countTabWidgets(proLabNoGoal[0].layout), 12)
  assert.ok(proLabNoGoal[0].layout.hero.includes('sleep_rhythm'))
  const pIds = listVisibleWidgetIds(proLabNoGoal[0].layout)
  assert.equal(pIds.has('steps'), false)
  assert.ok(pIds.has('effort_cost'))
  assert.ok(pIds.has('training_plan'))
  assert.ok(pIds.has('recent_journal'))

  const proLabGoal = buildPresetDashboards('pro_lab', { hasMarathonGoal: true })
  assert.equal(proLabGoal.length, 1)
  assert.equal(countTabWidgets(proLabGoal[0].layout), 12)
  assert.ok(proLabGoal[0].layout.hero.includes('marathon'))
  assert.equal(listVisibleWidgetIds(proLabGoal[0].layout).has('steps'), false)
})

test('default overview keeps steps for non-runners and replaces steps with vo2max for runners', () => {
  const overview = buildDefaultOverviewDashboard(false)
  assert.equal(overview.id, 'default')
  assert.equal(overview.preset_key, null)
  assert.equal(overview.name, null)
  assert.ok(overview.layout.hero.includes('sleep_rhythm'))
  assert.ok(overview.layout.kpi.includes('steps'))
  assert.ok(overview.layout.kpi.includes('body_weight'))

  const runnerDefault = getDefaultSummaryLayout(true)
  assert.ok(runnerDefault.hero.includes('marathon'))
  assert.ok(runnerDefault.kpi.includes('acwr'))
  assert.ok(runnerDefault.kpi.includes('vo2max'))
  assert.equal(runnerDefault.kpi.includes('steps'), false)
})

test('duplicate name checks and auto-numbering work case-insensitively', () => {
  assert.equal(isDuplicatePresetName('  фитнес ', ['Обзор', 'Фитнес']), true)
  assert.equal(isDuplicatePresetName('Выносливость', ['Обзор', 'Фитнес']), false)
  assert.equal(isDuplicatePresetName('', ['Обзор']), false)

  assert.equal(generateUniquePresetName('Новый пресет', ['Обзор']), 'Новый пресет')
  assert.equal(
    generateUniquePresetName('Новый пресет', ['Обзор', 'Новый пресет']),
    'Новый пресет 2',
  )
  assert.equal(
    generateUniquePresetName('Новый пресет', ['новый пресет', 'Новый пресет 2']),
    'Новый пресет 3',
  )
  const longBase = 'A'.repeat(28)
  const longDup = generateUniquePresetName(longBase, [longBase])
  assert.ok(longDup.length <= 28)
  assert.ok(longDup.endsWith(' 2'))
})

test('resolveDashboardsState handles v2, legacy v1, and default fallback', () => {
  const v2Tabs = [...buildPresetDashboards('wellness'), ...buildPresetDashboards('fitness')]
  const v2 = resolveDashboardsState(
    { dashboards: v2Tabs, active_dashboard_id: 'fitness_main', customized: true },
    false,
  )
  assert.equal(v2.dashboards.length, 2)
  assert.equal(v2.activeDashboardId, 'fitness_main')

  const v1 = resolveDashboardsState(
    {
      customized: true,
      summary_layout: {
        hero: ['recovery', 'sleep_rhythm'],
        kpi: ['sleep'],
        extra: [],
        show_workouts: false,
      },
    },
    false,
  )
  assert.equal(v1.dashboards.length, 1)
  assert.equal(v1.activeDashboardId, 'default')
  assert.equal(v1.dashboards[0].layout.show_workouts, false)

  const def = resolveDashboardsState(null, true)
  assert.equal(def.dashboards.length, 1)
  assert.ok(def.dashboards[0].layout.hero.includes('marathon'))
})

test('WIDGET_COMPLEXITY_GROUPS covers all 16 widget IDs without duplicates', () => {
  const grouped = [
    ...WIDGET_COMPLEXITY_GROUPS.base,
    ...WIDGET_COMPLEXITY_GROUPS.training,
    ...WIDGET_COMPLEXITY_GROUPS.pro,
  ]
  assert.equal(grouped.length, ALL_SUMMARY_WIDGET_IDS.length)
  assert.equal(new Set(grouped).size, ALL_SUMMARY_WIDGET_IDS.length)
  for (const id of ALL_SUMMARY_WIDGET_IDS) {
    assert.ok(grouped.includes(id), `Missing widget ${id} in WIDGET_COMPLEXITY_GROUPS`)
  }
  assert.ok(PRO_WIDGET_IDS.has('acwr'))
  assert.ok(PRO_WIDGET_IDS.has('effort_cost'))
  assert.equal(PRO_WIDGET_IDS.size, 2)
})

test('openSummaryKpiMetric opens sleep in 1D and all other KPI cards with default range', () => {
  const calls: Array<{ shortKey: string; initialRange: string | undefined; argCount: number }> = []
  const spy = (shortKey: string, initialRange?: string) => {
    calls.push({ shortKey, initialRange, argCount: initialRange === undefined ? 1 : 2 })
  }

  openSummaryKpiMetric('sleep', spy)
  const others: Array<[SummaryKpiId, string]> = [
    ['hrv', 'hrv'],
    ['rhr', 'resting-heart-rate'],
    ['acwr', 'workload-ratio-acwr'],
    ['vitals', 'vitals-overview'],
    ['steps', 'steps'],
  ]
  for (const [id] of others) {
    openSummaryKpiMetric(id, spy)
  }

  assert.deepEqual(calls[0], { shortKey: 'sleep', initialRange: '1D', argCount: 2 })
  others.forEach(([, expectedKey], idx) => {
    assert.deepEqual(calls[idx + 1], {
      shortKey: expectedKey,
      initialRange: undefined,
      argCount: 1,
    })
  })
})

test('buildOnboardingSkipPayload preserves existing dashboards on re-run and clears preset on first-run skip', () => {
  // Re-opened wizard (already onboarded or has dashboards): must NOT emit any update payload
  assert.equal(buildOnboardingSkipPayload(true), null)

  // True first-run skip: creates default overview tab and explicitly clears profile_preset
  const firstRun = buildOnboardingSkipPayload(false)
  assert.ok(firstRun)
  assert.equal(firstRun.clear_profile_preset, true)
  assert.equal(firstRun.onboarding_completed, true)
  assert.equal(firstRun.dashboards.length, 1)
  assert.equal(firstRun.active_dashboard_id, firstRun.dashboards[0].id)
  assert.deepEqual(firstRun.dashboards[0], buildDefaultOverviewDashboard(false))
})
