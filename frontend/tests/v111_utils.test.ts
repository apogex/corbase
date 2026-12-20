import assert from 'node:assert/strict'
import test from 'node:test'
import type { JournalEntry, JournalTag, SummaryResponse } from '../src/api/client'
import {
  computeQuickCheckinSuggestions,
  computeStarterFallbackTags,
  computeSuggestedTags,
  computeTopFrequentTags30d,
  extractLocalHour,
} from '../src/utils/quickCheckin'
import {
  ALL_SUMMARY_WIDGET_IDS,
  WIDGET_DEFAULT_GROUP,
  getDefaultSummaryLayout,
  sanitizeSummaryLayout,
} from '../src/utils/summaryLayout'

const TAGS: JournalTag[] = [
  { id: 'early_bedtime', label_en: 'Early bedtime', label_ru: 'Ранний отбой', category: 'sleep', sentiment: 'positive' },
  { id: 'late_bedtime', label_en: 'Late bedtime', label_ru: 'Поздний отбой', category: 'sleep', sentiment: 'negative' },
  { id: 'early_wake', label_en: 'Early wake', label_ru: 'Ранний подъём', category: 'sleep', sentiment: 'negative' },
  { id: 'fragmented_sleep', label_en: 'Fragmented sleep', label_ru: 'Прерывистый сон', category: 'sleep', sentiment: 'negative' },
  { id: 'late_workout', label_en: 'Late workout', label_ru: 'Поздняя тренировка', category: 'sleep', sentiment: 'negative' },
  { id: 'alcohol', label_en: 'Alcohol', label_ru: 'Алкоголь', category: 'nutrition', sentiment: 'negative' },
  { id: 'sauna', label_en: 'Sauna', label_ru: 'Сауна', category: 'recovery', sentiment: 'positive' },
  { id: 'work_stress', label_en: 'Stress', label_ru: 'Стресс', category: 'lifestyle', sentiment: 'negative' },
  { id: 'walk', label_en: 'Walk', label_ru: 'Прогулка', category: 'recovery', sentiment: 'positive' },
  { id: 'fatigue', label_en: 'Fatigue', label_ru: 'Упадок сил', category: 'health', sentiment: 'negative' },
  { id: 'sex', label_en: 'Sex', label_ru: 'Секс', category: 'lifestyle', sentiment: 'neutral', private: true },
]

function makeEntry(tags: string[]): JournalEntry {
  return { tags, note: '', share_with_ai: true }
}

test('computeTopFrequentTags30d respects 30d window, excludes private tags, and omits starter padding', () => {
  const entries: Record<string, JournalEntry> = {
    '2026-12-19': makeEntry(['sauna', 'sex', 'alcohol']),
    '2026-12-15': makeEntry(['sauna', 'sex']),
    '2026-12-10': makeEntry(['sauna', 'alcohol', 'walk']),
    '2026-11-01': makeEntry(['fatigue', 'fatigue', 'fatigue']), // outside 30d window
    '2026-12-25': makeEntry(['fatigue']), // future relative to todayIso
  }
  const top = computeTopFrequentTags30d(entries, TAGS, '2026-12-20', 6)
  assert.deepEqual(
    top.map((tg) => tg.id),
    ['sauna', 'alcohol', 'walk'],
  )
  assert.deepEqual(computeTopFrequentTags30d({}, TAGS, '2026-12-20', 6), [])
})

test('computeStarterFallbackTags returns non-private starter tags respecting exclusions and limit', () => {
  const starters = computeStarterFallbackTags(TAGS, new Set(['early_bedtime', 'sauna']), 3)
  assert.deepEqual(
    starters.map((tg) => tg.id),
    ['late_bedtime', 'alcohol', 'work_stress'],
  )
})

test('extractLocalHour parses T and space-separated timestamps cleanly', () => {
  assert.equal(extractLocalHour('2026-12-19T21:15:00+01:00'), 21)
  assert.equal(extractLocalHour('2026-12-19 07:30:00'), 7)
  assert.equal(extractLocalHour('invalid'), null)
  assert.equal(extractLocalHour(null), null)
})

test('computeSuggestedTags derives up to 2 non-private suggestions from summary telemetry', () => {
  const summary: SummaryResponse = {
    has_data: true,
    kpis: {
      hrv: { value: 60, baseline: 60, z_score: 0, cv_7d: 5, sparkline: [] },
      rhr: { value: 50, baseline: 50, sparkline: [] },
      sleep: {
        total_min: 380,
        deep_min: 50,
        rem_min: 70,
        core_min: 260,
        awake_min: 30,
        score: 70,
        efficiency: 80,
        regularity_min: 55,
        sparkline: [],
      },
      load: { ctl: 50, atl: 55, tsb: -5, acwr: 1.1, acwr_risk: null, monotony: null, strain: null, sparkline: [] },
      vitals: { wrist_temp_c: 36.8, wrist_temp_delta: 0.6, temp_spike: true, rr_avg: 15, rr_spike: false, asymmetry_7d: 1.2 },
      activity: { steps: 9000, active_energy: 500, sparkline: [] },
    },
    recent_workouts: [
      {
        id: 1,
        activity_type: 'Running',
        display_type: 'Running',
        start_at: '2026-12-19T21:10:00',
        duration_min: 45,
        distance_km: 8,
        hr_avg: 145,
        hr_max: 165,
        trimp: 55,
      },
    ],
    widgets: {
      sleep_rhythm: {
        nights: 14,
        goal_min: 480,
        avg_duration_min: 420,
        debt_min: 90,
        bedtime_sd_min: 55,
        regularity_min: 55,
      },
    },
  }

  const s1 = computeSuggestedTags(summary, TAGS, new Set(), '2026-12-20', 2)
  assert.deepEqual(
    s1.map((tg) => tg.id),
    ['early_wake', 'late_workout'],
  )

  const s2 = computeSuggestedTags(summary, TAGS, new Set(['early_wake', 'late_workout']), '2026-12-20', 2)
  assert.deepEqual(
    s2.map((tg) => tg.id),
    ['late_bedtime', 'fragmented_sleep'],
  )

  const s3 = computeSuggestedTags(
    summary,
    TAGS,
    new Set(['early_wake', 'late_workout', 'late_bedtime', 'fragmented_sleep']),
    '2026-12-20',
    2,
  )
  assert.deepEqual(
    s3.map((tg) => tg.id),
    ['fatigue'],
  )
})

test('computeQuickCheckinSuggestions keeps unselected suggestions populated in empty and active journals', () => {
  const summary: SummaryResponse = {
    has_data: true,
    kpis: {
      hrv: { value: 60, baseline: 60, z_score: 0, cv_7d: 5, sparkline: [] },
      rhr: { value: 50, baseline: 50, sparkline: [] },
      sleep: {
        total_min: 380,
        deep_min: 50,
        rem_min: 70,
        core_min: 260,
        awake_min: 30,
        score: 70,
        efficiency: 92,
        regularity_min: 20,
        sparkline: [],
      },
      load: { ctl: 50, atl: 55, tsb: -5, acwr: 1.1, acwr_risk: null, monotony: null, strain: null, sparkline: [] },
      vitals: { wrist_temp_c: 36.5, wrist_temp_delta: 0.0, temp_spike: false, rr_avg: 14, rr_spike: false, asymmetry_7d: 1.0 },
      activity: { steps: 9000, active_energy: 500, sparkline: [] },
    },
    widgets: {
      sleep_rhythm: {
        nights: 14,
        goal_min: 480,
        avg_duration_min: 420,
        debt_min: 90,
        bedtime_sd_min: 20,
        regularity_min: 20,
      },
    },
  }

  // Empty/sandbox journal: 1 telemetry suggestion + 5 starters = 6
  const emptyList = computeQuickCheckinSuggestions(summary, {}, TAGS, new Set(), '2026-12-20', 6)
  assert.deepEqual(
    emptyList.map((tg) => tg.id),
    ['early_wake', 'early_bedtime', 'late_bedtime', 'alcohol', 'sauna', 'work_stress'],
  )

  // After adding 1 tag in sandbox: selected tag excluded, remaining suggestions stay populated (6 total)
  const afterOne = computeQuickCheckinSuggestions(
    summary,
    { '2026-12-20': makeEntry(['early_wake']) },
    TAGS,
    new Set(['early_wake']),
    '2026-12-20',
    6,
  )
  assert.equal(afterOne.length, 6)
  assert.equal(afterOne.some((tg) => tg.id === 'early_wake'), false)
  assert.equal(afterOne.some((tg) => tg.id === 'walk'), true)

  // Active journal: frequent tags from 30d + telemetry suggestion, excluding already-logged today & private
  const entries: Record<string, JournalEntry> = {
    '2026-12-20': makeEntry(['fatigue', 'sex']),
    '2026-12-18': makeEntry(['sauna', 'alcohol', 'fatigue']),
    '2026-12-15': makeEntry(['sauna', 'sex']),
  }
  const activeList = computeQuickCheckinSuggestions(
    summary,
    entries,
    TAGS,
    new Set(['fatigue', 'sex']),
    '2026-12-20',
    6,
  )
  assert.equal(activeList[0].id, 'early_wake')
  assert.equal(activeList[1].id, 'sauna')
  assert.equal(activeList[2].id, 'alcohol')
  assert.equal(activeList.some((tg) => tg.id === 'fatigue' || tg.id === 'sex'), false)
})

test('effort_cost widget is registered strictly in extra group and survives sanitization', () => {
  assert.equal(ALL_SUMMARY_WIDGET_IDS.includes('effort_cost'), true)
  assert.equal(WIDGET_DEFAULT_GROUP.effort_cost, 'extra')
  assert.equal(getDefaultSummaryLayout(true).hero.includes('effort_cost'), false)
  assert.equal(getDefaultSummaryLayout(true).kpi.includes('effort_cost'), false)
  assert.equal(getDefaultSummaryLayout(true).extra.includes('effort_cost'), false)
  assert.equal(getDefaultSummaryLayout(false).hero.includes('effort_cost'), false)
  assert.equal(getDefaultSummaryLayout(false).kpi.includes('effort_cost'), false)
  assert.equal(getDefaultSummaryLayout(false).extra.includes('effort_cost'), false)
  const sanitized = sanitizeSummaryLayout({
    hero: ['recovery'],
    kpi: ['hrv'],
    extra: ['effort_cost'],
    show_workouts: true,
  })
  assert.deepEqual(sanitized.extra, ['effort_cost'])
})
