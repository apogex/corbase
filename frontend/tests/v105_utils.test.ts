import assert from 'node:assert/strict'
import test from 'node:test'

import type { CategoryGroup } from '../src/api/client'
import {
  METRIC_TIME_RANGES,
  TIME_RANGE_CODE_MAP,
  resolveRangeHotkey,
} from '../src/utils/hotkeys'
import { applyMarkdownAction } from '../src/utils/markdownFormat'
import {
  DEFAULT_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  computeAutoFitSidebarWidth,
  computeMaxSidebarWidth,
  type VisibleSidebarGroup,
} from '../src/utils/sidebarWidth'

test('resolveRangeHotkey maps direct D/W/M/Y/A keys and steps with [ and ]', () => {
  assert.equal(resolveRangeHotkey('KeyD', METRIC_TIME_RANGES, '1W', TIME_RANGE_CODE_MAP), '1D')
  assert.equal(resolveRangeHotkey('KeyW', METRIC_TIME_RANGES, '1D', TIME_RANGE_CODE_MAP), '1W')
  assert.equal(resolveRangeHotkey('KeyM', METRIC_TIME_RANGES, '1W', TIME_RANGE_CODE_MAP), '1M')
  assert.equal(resolveRangeHotkey('KeyM', METRIC_TIME_RANGES, '1M', TIME_RANGE_CODE_MAP), '3M')
  assert.equal(resolveRangeHotkey('KeyM', METRIC_TIME_RANGES, '3M', TIME_RANGE_CODE_MAP), '6M')
  assert.equal(resolveRangeHotkey('KeyM', METRIC_TIME_RANGES, '6M', TIME_RANGE_CODE_MAP), '1M')
  assert.equal(resolveRangeHotkey('KeyM', METRIC_TIME_RANGES, '1Y', TIME_RANGE_CODE_MAP), '1M')
  assert.equal(resolveRangeHotkey('KeyY', METRIC_TIME_RANGES, '1W', TIME_RANGE_CODE_MAP), '1Y')
  assert.equal(resolveRangeHotkey('KeyA', METRIC_TIME_RANGES, '1W', TIME_RANGE_CODE_MAP), 'ALL')

  assert.equal(resolveRangeHotkey('BracketRight', METRIC_TIME_RANGES, '1M', TIME_RANGE_CODE_MAP), '3M')
  assert.equal(resolveRangeHotkey('BracketLeft', METRIC_TIME_RANGES, '1M', TIME_RANGE_CODE_MAP), '1W')

  // Boundary clamping returns null
  assert.equal(resolveRangeHotkey('BracketLeft', METRIC_TIME_RANGES, '1D', TIME_RANGE_CODE_MAP), null)
  assert.equal(resolveRangeHotkey('BracketRight', METRIC_TIME_RANGES, 'ALL', TIME_RANGE_CODE_MAP), null)

  // Reusable with a subset of ranges (e.g., 14D / 30D)
  const sleepRanges = ['14D', '30D'] as const
  assert.equal(resolveRangeHotkey('BracketRight', sleepRanges, '14D'), '30D')
  assert.equal(resolveRangeHotkey('BracketLeft', sleepRanges, '14D'), null)
  assert.equal(resolveRangeHotkey('KeyX', METRIC_TIME_RANGES, '1W', TIME_RANGE_CODE_MAP), null)
})

test('applyMarkdownAction wraps, toggles, and formats H1-H3, links, and lists', () => {
  // Bold wrap & unwrap
  const wrapped = applyMarkdownAction('hello world', 6, 11, 'bold')
  assert.equal(wrapped.value, 'hello **world**')
  assert.equal(wrapped.selectionStart, 8)
  assert.equal(wrapped.selectionEnd, 13)

  const unwrapped = applyMarkdownAction(wrapped.value, wrapped.selectionStart, wrapped.selectionEnd, 'bold')
  assert.equal(unwrapped.value, 'hello world')
  assert.equal(unwrapped.selectionStart, 6)
  assert.equal(unwrapped.selectionEnd, 11)

  // Italic collapsed cursor placement
  const emptyItalic = applyMarkdownAction('hi ', 3, 3, 'italic')
  assert.equal(emptyItalic.value, 'hi **')
  assert.equal(emptyItalic.selectionStart, 4)
  assert.equal(emptyItalic.selectionEnd, 4)

  // H1, H2, H3 toggling and level switching
  const h1 = applyMarkdownAction('Morning run', 0, 11, 'h1')
  assert.equal(h1.value, '# Morning run')
  const h2 = applyMarkdownAction(h1.value, 0, h1.value.length, 'h2')
  assert.equal(h2.value, '## Morning run')
  const h3 = applyMarkdownAction(h2.value, 0, h2.value.length, 'h3')
  assert.equal(h3.value, '### Morning run')
  const h3Off = applyMarkdownAction(h3.value, 0, h3.value.length, 'h3')
  assert.equal(h3Off.value, 'Morning run')

  // Link: selected text, selected URL, and collapsed cursor
  const linkFromText = applyMarkdownAction('Check race report', 6, 10, 'link')
  assert.equal(linkFromText.value, 'Check [race](https://) report')
  assert.equal(linkFromText.value.slice(linkFromText.selectionStart, linkFromText.selectionEnd), 'https://')

  const linkFromUrl = applyMarkdownAction('https://corbase.app', 0, 19, 'link')
  assert.equal(linkFromUrl.value, '[link](https://corbase.app)')
  assert.equal(linkFromUrl.value.slice(linkFromUrl.selectionStart, linkFromUrl.selectionEnd), 'link')

  const linkEmpty = applyMarkdownAction('', 0, 0, 'link')
  assert.equal(linkEmpty.value, '[text](https://)')
  assert.equal(linkEmpty.value.slice(linkEmpty.selectionStart, linkEmpty.selectionEnd), 'text')

  // Multi-line bullet, ordered, checklist, quote
  const multi = 'one\ntwo'
  assert.equal(applyMarkdownAction(multi, 0, multi.length, 'bullet').value, '- one\n- two')
  assert.equal(applyMarkdownAction(multi, 0, multi.length, 'ordered').value, '1. one\n2. two')
  assert.equal(applyMarkdownAction(multi, 0, multi.length, 'checklist').value, '- [ ] one\n- [ ] two')
  assert.equal(applyMarkdownAction(multi, 0, multi.length, 'quote').value, '> one\n> two')
})

test('computeAutoFitSidebarWidth fits only currently visible categories and expanded metrics', () => {
  const heartCat: CategoryGroup = {
    name: 'Heart',
    key: 'Heart',
    available_count: 2,
    has_data: true,
    metrics: [
      {
        code: 'HKQuantityTypeIdentifierRestingHeartRate',
        short_key: 'rhr',
        display_name: 'Resting HR',
        unit: 'bpm',
        category: 'Heart',
        has_data: true,
      },
      {
        code: 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN',
        short_key: 'hrv',
        display_name: 'Heart Rate Variability (HRV SDNN)',
        unit: 'ms',
        category: 'Heart',
        has_data: true,
      },
    ],
  }

  const longCat: CategoryGroup = {
    name: 'Mobility',
    key: 'Mobility',
    available_count: 1,
    has_data: true,
    metrics: [
      {
        code: 'LongMetric',
        short_key: 'long-metric',
        display_name: 'Very Long Metric Name That Expands Sidebar When Category Is Open',
        unit: 'unit',
        category: 'Mobility',
        has_data: true,
      },
    ],
  }

  const measureChar = (text: string) => text.length * 7

  // When longCat is open, width expands to fit it (clamped by max)
  const openGroups: VisibleSidebarGroup[] = [
    { cat: heartCat, filteredMetrics: [heartCat.metrics[0]], isOpen: true },
    { cat: longCat, filteredMetrics: longCat.metrics, isOpen: true },
  ]
  const widthWithLongOpen = computeAutoFitSidebarWidth(openGroups, {
    viewportWidth: 1440,
    measureText: measureChar,
  })
  assert.equal(widthWithLongOpen, computeMaxSidebarWidth(1440))

  // When longCat is collapsed and only short category is open, width shrinks back down
  const collapsedGroups: VisibleSidebarGroup[] = [
    { cat: heartCat, filteredMetrics: [heartCat.metrics[0]], isOpen: true },
    { cat: longCat, filteredMetrics: longCat.metrics, isOpen: false },
  ]
  const widthWithLongCollapsed = computeAutoFitSidebarWidth(collapsedGroups, {
    viewportWidth: 1440,
    measureText: measureChar,
  })
  assert.equal(widthWithLongCollapsed >= MIN_SIDEBAR_WIDTH, true)
  assert.equal(widthWithLongCollapsed < DEFAULT_SIDEBAR_WIDTH, true)
  assert.equal(widthWithLongCollapsed < widthWithLongOpen, true)

  // Narrow viewport clamps upper bound
  assert.equal(computeMaxSidebarWidth(600), 270)
  assert.equal(computeMaxSidebarWidth(400), MIN_SIDEBAR_WIDTH)
})
