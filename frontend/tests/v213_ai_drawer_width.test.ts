import assert from 'node:assert/strict'
import test from 'node:test'

import {
  COMPACT_MIN_AI_WIDTH,
  DEFAULT_AI_WIDTH,
  MAX_AI_VIEWPORT_RATIO,
  MAX_AI_WIDTH,
  MIN_AI_WIDTH,
  MIN_MAIN_CONTENT_WIDTH,
  clampAiDrawerWidth,
  computeMaxAiDrawerWidth,
  computeMinAiDrawerWidth,
} from '../src/utils/aiDrawerWidth'

const RAIL_WIDTH = 58

test('computeMaxAiDrawerWidth respects MAX_AI_WIDTH on wide desktop viewports', () => {
  assert.equal(computeMaxAiDrawerWidth(2560, RAIL_WIDTH), MAX_AI_WIDTH)
  assert.equal(computeMaxAiDrawerWidth(1920, RAIL_WIDTH), MAX_AI_WIDTH)
  assert.equal(computeMaxAiDrawerWidth(1440, RAIL_WIDTH), Math.floor(1440 * MAX_AI_VIEWPORT_RATIO))
  assert.equal(computeMaxAiDrawerWidth(1280, RAIL_WIDTH), Math.floor(1280 * MAX_AI_VIEWPORT_RATIO))
})

test('computeMaxAiDrawerWidth clamps tiled narrow viewports to <=45% and protects main content', () => {
  for (const vp of [960, 840, 800, 760, 720]) {
    const maxW = computeMaxAiDrawerWidth(vp, RAIL_WIDTH)
    assert.ok(maxW <= Math.floor(vp * MAX_AI_VIEWPORT_RATIO), `vp=${vp} exceeded 45%: ${maxW}`)
    const remainingMain = vp - RAIL_WIDTH - maxW
    assert.ok(
      remainingMain >= MIN_MAIN_CONTENT_WIDTH,
      `vp=${vp} starved main content (${remainingMain}px < ${MIN_MAIN_CONTENT_WIDTH}px)`,
    )
  }

  // Steam Deck 50/50 split (~640px) and ultra-narrow tiles stay balanced without crushing main
  const w640 = computeMaxAiDrawerWidth(640, RAIL_WIDTH)
  assert.equal(w640, COMPACT_MIN_AI_WIDTH)
  assert.ok(640 - RAIL_WIDTH - w640 >= 300)

  const w560 = computeMaxAiDrawerWidth(560, RAIL_WIDTH)
  assert.ok(w560 <= Math.floor(560 * MAX_AI_VIEWPORT_RATIO))
  assert.ok(560 - RAIL_WIDTH - w560 >= w560)
})

test('clampAiDrawerWidth preserves user preference on desktop and shrinks safely when tiled', () => {
  // User saved 720px on 4K desktop, then tiles window to 800px half-screen
  assert.equal(clampAiDrawerWidth(720, 1920, RAIL_WIDTH), 720)
  assert.equal(clampAiDrawerWidth(720, 800, RAIL_WIDTH), 360)
  assert.equal(clampAiDrawerWidth(720, 720, RAIL_WIDTH), 282)

  // Default 384px stays 384px on >=960px and adapts below 854px
  assert.equal(clampAiDrawerWidth(DEFAULT_AI_WIDTH, 1280, RAIL_WIDTH), DEFAULT_AI_WIDTH)
  assert.equal(clampAiDrawerWidth(DEFAULT_AI_WIDTH, 960, RAIL_WIDTH), DEFAULT_AI_WIDTH)
  assert.equal(clampAiDrawerWidth(DEFAULT_AI_WIDTH, 800, RAIL_WIDTH), 360)

  // Below MIN_AI_WIDTH on desktop clamps up to MIN_AI_WIDTH; on narrow screens min <= max
  assert.equal(clampAiDrawerWidth(180, 1440, RAIL_WIDTH), MIN_AI_WIDTH)
  assert.equal(computeMinAiDrawerWidth(1440, RAIL_WIDTH), MIN_AI_WIDTH)
  assert.equal(computeMinAiDrawerWidth(720, RAIL_WIDTH), 282)
  assert.equal(clampAiDrawerWidth(180, 720, RAIL_WIDTH), 282)
})

test('clampAiDrawerWidth accounts for open Metrics sidebar width', () => {
  const leftWithMetrics = RAIL_WIDTH + 256
  // At 1024px with Metrics sidebar open, main gets at least 380px
  const maxAt1024 = computeMaxAiDrawerWidth(1024, leftWithMetrics)
  assert.equal(maxAt1024, 1024 - leftWithMetrics - MIN_MAIN_CONTENT_WIDTH)
  assert.equal(clampAiDrawerWidth(600, 1024, leftWithMetrics), maxAt1024)

  // At 960px with Metrics sidebar open, drawer falls back to COMPACT_MIN_AI_WIDTH
  assert.equal(computeMaxAiDrawerWidth(960, leftWithMetrics), COMPACT_MIN_AI_WIDTH)
  assert.ok(960 - leftWithMetrics - COMPACT_MIN_AI_WIDTH >= 360)
})

test('helpers handle invalid viewport widths safely', () => {
  assert.equal(computeMaxAiDrawerWidth(0, RAIL_WIDTH), MAX_AI_WIDTH)
  assert.equal(computeMaxAiDrawerWidth(Number.NaN, RAIL_WIDTH), MAX_AI_WIDTH)
  assert.equal(clampAiDrawerWidth(Number.NaN, 1440, RAIL_WIDTH), DEFAULT_AI_WIDTH)
})

test('compact fallback and computeMinAiDrawerWidth stay consistent across narrow viewports', () => {
  for (const [vp, left] of [
    [1440, RAIL_WIDTH],
    [960, RAIL_WIDTH + 256],
    [720, RAIL_WIDTH],
    [640, RAIL_WIDTH],
    [560, RAIL_WIDTH],
    [420, RAIL_WIDTH],
    [420, RAIL_WIDTH + 256],
  ]) {
    const maxW = computeMaxAiDrawerWidth(vp, left)
    const minW = computeMinAiDrawerWidth(vp, left)
    assert.ok(minW <= maxW, `vp=${vp} left=${left}: minW=${minW} > maxW=${maxW}`)
    assert.equal(clampAiDrawerWidth(0, vp, left), minW)
    assert.equal(clampAiDrawerWidth(MAX_AI_WIDTH, vp, left), maxW)
    assert.equal(computeMinAiDrawerWidth(vp, left, maxW), minW)
  }

  // Ultra-narrow viewport where leftOccupiedWidth exceeds viewportWidth clamps cleanly to 0
  assert.equal(computeMaxAiDrawerWidth(200, 314), 0)
  assert.equal(computeMinAiDrawerWidth(200, 314), 0)
  assert.equal(clampAiDrawerWidth(384, 200, 314), 0)
})
