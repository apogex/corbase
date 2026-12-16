import assert from 'node:assert/strict'
import test from 'node:test'

import type { CategoryGroup, MetricItem } from '../src/api/client'
import {
  buildMetricsTree,
  categoryNodeId,
  metricNodeId,
  resolveFallbackNodeId,
  stepMetricsTreeNav,
} from '../src/utils/metricsTreeNav'

function makeMetric(shortKey: string, displayName: string, hasData = true): MetricItem {
  return {
    code: `HK_${shortKey}`,
    short_key: shortKey,
    display_name: displayName,
    unit: 'unit',
    chart_type: 'line',
    is_derived: false,
    has_data: hasData,
    sample_count: hasData ? 10 : 0,
    latest_value: hasData ? 42 : null,
    latest_at: null,
  }
}

const SAMPLE_CATEGORIES: CategoryGroup[] = [
  {
    key: 'Activity',
    name: 'Активность',
    available_count: 2,
    total_count: 3,
    has_data: true,
    metrics: [
      makeMetric('steps', 'Шаги', true),
      makeMetric('active-energy', 'Активная энергия', true),
      makeMetric('flights', 'Этажи', false),
    ],
  },
  {
    key: 'Heart',
    name: 'Сердце',
    available_count: 2,
    total_count: 2,
    has_data: true,
    metrics: [
      makeMetric('rhr', 'Пульс покоя', true),
      makeMetric('hrv', 'Вариабельность', true),
    ],
  },
  {
    key: 'Hearing',
    name: 'Слух',
    available_count: 0,
    total_count: 1,
    has_data: false,
    metrics: [makeMetric('audio', 'Громкость', false)],
  },
]

test('buildMetricsTree handles expanded/collapsed, showEmpty, and search query', () => {
  const collapsedTree = buildMetricsTree(SAMPLE_CATEGORIES, {
    query: '',
    showEmpty: false,
    expanded: { Activity: true, Heart: false },
  })

  assert.deepEqual(
    collapsedTree.nodes.map((n) => n.id),
    [
      categoryNodeId('Activity'),
      metricNodeId('steps'),
      metricNodeId('active-energy'),
      categoryNodeId('Heart'),
    ],
  )
  assert.equal(collapsedTree.groups.length, 2)
  assert.equal(collapsedTree.nodes[0].canCollapse, true)

  const withEmpty = buildMetricsTree(SAMPLE_CATEGORIES, {
    query: '',
    showEmpty: true,
    expanded: {},
  })
  assert.deepEqual(
    withEmpty.nodes.map((n) => n.id),
    [categoryNodeId('Activity'), categoryNodeId('Heart'), categoryNodeId('Hearing')],
  )

  const searchTree = buildMetricsTree(SAMPLE_CATEGORIES, {
    query: 'пульс',
    showEmpty: false,
    expanded: {},
  })
  assert.deepEqual(
    searchTree.nodes.map((n) => n.id),
    [categoryNodeId('Heart'), metricNodeId('rhr')],
  )
  assert.equal(searchTree.nodes[0].isOpen, true)
  assert.equal(searchTree.nodes[0].canCollapse, false)
})

test('ArrowDown and ArrowUp move linearly across categories and expanded metrics with clamping', () => {
  const { nodes } = buildMetricsTree(SAMPLE_CATEGORIES, {
    query: '',
    showEmpty: false,
    expanded: { Activity: true, Heart: false },
  })

  assert.deepEqual(stepMetricsTreeNav(nodes, null, 'ArrowDown'), {
    type: 'focus',
    id: categoryNodeId('Activity'),
  })
  assert.deepEqual(stepMetricsTreeNav(nodes, categoryNodeId('Activity'), 'ArrowDown'), {
    type: 'focus',
    id: metricNodeId('steps'),
  })
  assert.deepEqual(stepMetricsTreeNav(nodes, metricNodeId('active-energy'), 'ArrowDown'), {
    type: 'focus',
    id: categoryNodeId('Heart'),
  })
  // Clamped at bottom
  assert.deepEqual(stepMetricsTreeNav(nodes, categoryNodeId('Heart'), 'ArrowDown'), {
    type: 'focus',
    id: categoryNodeId('Heart'),
  })
  assert.deepEqual(stepMetricsTreeNav(nodes, categoryNodeId('Heart'), 'ArrowUp'), {
    type: 'focus',
    id: metricNodeId('active-energy'),
  })
  // Clamped at top
  assert.deepEqual(stepMetricsTreeNav(nodes, categoryNodeId('Activity'), 'ArrowUp'), {
    type: 'focus',
    id: categoryNodeId('Activity'),
  })
})

test('ArrowRight expands collapsed root category or steps into first child when open', () => {
  const collapsed = buildMetricsTree(SAMPLE_CATEGORIES, {
    query: '',
    showEmpty: false,
    expanded: { Activity: false, Heart: false },
  })
  assert.deepEqual(
    stepMetricsTreeNav(collapsed.nodes, categoryNodeId('Activity'), 'ArrowRight'),
    {
      type: 'set-expanded',
      catKey: 'Activity',
      expanded: true,
      focusId: categoryNodeId('Activity'),
    },
  )

  const expanded = buildMetricsTree(SAMPLE_CATEGORIES, {
    query: '',
    showEmpty: false,
    expanded: { Activity: true, Heart: false },
  })
  assert.deepEqual(
    stepMetricsTreeNav(expanded.nodes, categoryNodeId('Activity'), 'ArrowRight'),
    {
      type: 'focus',
      id: metricNodeId('steps'),
    },
  )
  assert.deepEqual(stepMetricsTreeNav(expanded.nodes, metricNodeId('steps'), 'ArrowRight'), {
    type: 'noop',
  })
})

test('ArrowLeft jumps from leaf metric to parent root category and collapses expanded root category', () => {
  const { nodes } = buildMetricsTree(SAMPLE_CATEGORIES, {
    query: '',
    showEmpty: false,
    expanded: { Activity: true, Heart: false },
  })

  // From second metric leaf -> parent root category
  assert.deepEqual(stepMetricsTreeNav(nodes, metricNodeId('active-energy'), 'ArrowLeft'), {
    type: 'focus',
    id: categoryNodeId('Activity'),
  })

  // From expanded root category -> collapse it
  assert.deepEqual(stepMetricsTreeNav(nodes, categoryNodeId('Activity'), 'ArrowLeft'), {
    type: 'set-expanded',
    catKey: 'Activity',
    expanded: false,
    focusId: categoryNodeId('Activity'),
  })

  // From collapsed root category -> noop
  assert.deepEqual(stepMetricsTreeNav(nodes, categoryNodeId('Heart'), 'ArrowLeft'), {
    type: 'noop',
  })

  // Under search filter, root cannot collapse, while leaf still moves focus to root
  const filtered = buildMetricsTree(SAMPLE_CATEGORIES, {
    query: 'пульс',
    showEmpty: false,
    expanded: {},
  })
  assert.deepEqual(stepMetricsTreeNav(filtered.nodes, metricNodeId('rhr'), 'ArrowLeft'), {
    type: 'focus',
    id: categoryNodeId('Heart'),
  })
  assert.deepEqual(stepMetricsTreeNav(filtered.nodes, categoryNodeId('Heart'), 'ArrowLeft'), {
    type: 'noop',
  })
})

test('Enter selects metric leaf and toggles root category', () => {
  const { nodes } = buildMetricsTree(SAMPLE_CATEGORIES, {
    query: '',
    showEmpty: false,
    expanded: { Activity: true, Heart: false },
  })

  assert.deepEqual(stepMetricsTreeNav(nodes, metricNodeId('steps'), 'Enter'), {
    type: 'select-metric',
    shortKey: 'steps',
    focusId: metricNodeId('steps'),
  })
  assert.deepEqual(stepMetricsTreeNav(nodes, categoryNodeId('Activity'), 'Enter'), {
    type: 'set-expanded',
    catKey: 'Activity',
    expanded: false,
    focusId: categoryNodeId('Activity'),
  })
  assert.deepEqual(stepMetricsTreeNav(nodes, categoryNodeId('Heart'), 'Enter'), {
    type: 'set-expanded',
    catKey: 'Heart',
    expanded: true,
    focusId: categoryNodeId('Heart'),
  })
})

test('resolveFallbackNodeId prefers active metric, then active parent category, then first node', () => {
  const openTree = buildMetricsTree(SAMPLE_CATEGORIES, {
    query: '',
    showEmpty: false,
    expanded: { Activity: true, Heart: false },
  })
  assert.equal(
    resolveFallbackNodeId(openTree.nodes, SAMPLE_CATEGORIES, 'steps'),
    metricNodeId('steps'),
  )
  // Active metric belongs to collapsed Heart category -> falls back to Heart category node
  assert.equal(
    resolveFallbackNodeId(openTree.nodes, SAMPLE_CATEGORIES, 'rhr'),
    categoryNodeId('Heart'),
  )
  // Unknown / null -> first node
  assert.equal(
    resolveFallbackNodeId(openTree.nodes, SAMPLE_CATEGORIES, null),
    categoryNodeId('Activity'),
  )
})
