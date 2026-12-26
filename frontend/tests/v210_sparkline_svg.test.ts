import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSparklineGeometry } from '../src/components/Sparkline'

test('buildSparklineGeometry returns null for fewer than 2 finite points', () => {
  assert.equal(buildSparklineGeometry([], 240, 44), null)
  assert.equal(buildSparklineGeometry([{ day: '2026-12-01', value: 50 }], 240, 44), null)
  assert.equal(
    buildSparklineGeometry(
      [
        { day: '2026-12-01', value: Number.NaN },
        { day: '2026-12-02', value: 42 },
      ],
      240,
      44,
    ),
    null,
  )
})

test('buildSparklineGeometry centers a flat series vertically', () => {
  const geom = buildSparklineGeometry(
    [
      { day: '2026-12-01', value: 60 },
      { day: '2026-12-02', value: 60 },
      { day: '2026-12-03', value: 60 },
    ],
    240,
    44,
  )
  assert.ok(geom)
  assert.equal(geom.points.length, 3)
  for (const pt of geom.points) {
    assert.equal(pt.y, 22)
  }
  assert.match(geom.linePath, /^M .+ C .+/)
  assert.match(geom.areaPath, /Z$/)
})

test('buildSparklineGeometry respects strict MetricYScale bounds without Bezier overshoot', () => {
  const geom = buildSparklineGeometry(
    [
      { day: '2026-12-01', value: 0 },
      { day: '2026-12-02', value: 100 },
      { day: '2026-12-03', value: 0 },
      { day: '2026-12-04', value: 100 },
    ],
    240,
    44,
    {
      hard_min: 0,
      hard_max: 100,
      clamp_mode: 'strict',
      min_span: 10,
      soft_min: null,
      soft_max: null,
      start_at_zero: false,
      integer_ticks: false,
      nice_steps: [],
      outlier_policy: 'clip_and_badge',
    },
  )
  assert.ok(geom)
  assert.equal(geom.minY, 0)
  assert.equal(geom.maxY, 100)
  // Every Y coordinate in the path (anchors and cubic Bezier control points) stays within [4, 40].
  const nums = geom.linePath.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? []
  assert.ok(nums.length >= 8)
  for (let i = 1; i < nums.length; i += 2) {
    assert.ok(nums[i] >= 4 && nums[i] <= 40, `Expected y=${nums[i]} within [4, 40]`)
  }
})

test('buildSparklineGeometry respects hard_min and hard_max clipping on out-of-range values', () => {
  const geom = buildSparklineGeometry(
    [
      { day: '2026-12-01', value: -5 },
      { day: '2026-12-02', value: 50 },
      { day: '2026-12-03', value: 120 },
    ],
    240,
    44,
    {
      hard_min: 0,
      hard_max: 100,
      clamp_mode: 'strict',
      min_span: 10,
      soft_min: null,
      soft_max: null,
      start_at_zero: false,
      integer_ticks: false,
      nice_steps: [],
      outlier_policy: 'clip_and_badge',
    },
  )
  assert.ok(geom)
  assert.equal(geom.points[0].y, 40)
  assert.equal(geom.points[2].y, 4)
})
