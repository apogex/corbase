import type { MetricYScale } from '../api/client'

export interface YAxisBounds {
  min: number
  max: number
  interval: number
}

export function minMaxFinite(values: readonly number[]): [number, number] | null {
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i]
    if (!Number.isFinite(v)) continue
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return lo === Infinity ? null : [lo, hi]
}

function getStepDecimals(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 0
  if (Math.abs(step - Math.round(step)) < 1e-10) return 0
  const s = step.toExponential(8)
  const match = /^([0-9]+(?:\.([0-9]+))?)e([+-]?[0-9]+)$/i.exec(s)
  if (!match) return 2
  const frac = (match[2] ?? '').replace(/0+$/, '')
  const exp = Number(match[3])
  return Math.max(0, frac.length - exp)
}

export function roundToStepPrecision(val: number, step: number): number {
  if (!Number.isFinite(val)) return 0
  const decimals = Math.min(6, Math.max(0, getStepDecimals(step)))
  const factor = 10 ** decimals
  const rounded = Math.round(val * factor) / factor
  return Object.is(rounded, -0) || Math.abs(rounded) < 1e-12 ? 0 : rounded
}

export function formatAxisValue(val: number, step?: number): string {
  if (!Number.isFinite(val)) return ''
  const cleaned =
    step !== undefined && Number.isFinite(step) && step > 0
      ? roundToStepPrecision(val, step)
      : Number(val.toFixed(6))
  const normalized = Object.is(cleaned, -0) || Math.abs(cleaned) < 1e-12 ? 0 : cleaned
  if (Math.abs(normalized - Math.round(normalized)) < 1e-9) {
    return String(Math.round(normalized))
  }
  return normalized.toFixed(6).replace(/\.?0+$/, '')
}

export function isWithinStrictScale(
  val: number,
  scale: MetricYScale | null | undefined,
): boolean {
  if (!Number.isFinite(val)) return false
  if (!scale || scale.clamp_mode !== 'strict') return true
  if (scale.hard_min !== null && val < scale.hard_min) return false
  if (scale.hard_max !== null && val > scale.hard_max) return false
  return true
}

function pickNiceStep(span: number, scale: MetricYScale): number {
  const safeSpan = Math.max(span, 1e-6)
  if (scale.nice_steps && scale.nice_steps.length > 0) {
    const sorted = [...scale.nice_steps].filter((s) => Number.isFinite(s) && s > 0).sort((a, b) => a - b)
    if (sorted.length > 0) {
      const target = safeSpan / 6
      const picked = sorted.find((s) => s >= target - 1e-12) ?? sorted[sorted.length - 1]
      return scale.integer_ticks ? Math.max(1, Math.ceil(picked)) : picked
    }
  }

  const rawStep = safeSpan / 5
  const mag = 10 ** Math.floor(Math.log10(rawStep))
  const norm = rawStep / mag
  let mult = 10
  if (norm <= 1 + 1e-9) mult = 1
  else if (norm <= 2 + 1e-9) mult = 2
  else if (norm <= 2.5 + 1e-9) mult = 2.5
  else if (norm <= 5 + 1e-9) mult = 5
  const step = mult * mag
  if (scale.integer_ticks) {
    return Math.max(1, Math.ceil(step - 1e-9))
  }
  return roundToStepPrecision(step, step)
}

export function computeYAxisBounds(
  rawMin: number,
  rawMax: number,
  scale: MetricYScale,
  extraValues?: Array<number | null | undefined>,
): YAxisBounds {
  const finiteInputs: number[] = []
  if (Number.isFinite(rawMin)) finiteInputs.push(rawMin)
  if (Number.isFinite(rawMax)) finiteInputs.push(rawMax)
  if (extraValues) {
    for (const v of extraValues) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        finiteInputs.push(v)
      }
    }
  }

  const bounds = minMaxFinite(finiteInputs)
  if (!bounds) {
    const fbMin = scale.soft_min ?? scale.hard_min ?? 0
    const fbMax = scale.soft_max ?? scale.hard_max ?? 100
    const fbStep = pickNiceStep(Math.max(fbMax - fbMin, 1), scale)
    return {
      min: roundToStepPrecision(fbMin, fbStep),
      max: roundToStepPrecision(fbMax, fbStep),
      interval: fbStep,
    }
  }

  let [dataLo, dataHi] = bounds

  // Step 2: start_at_zero & soft_min / soft_max
  if (scale.start_at_zero && dataLo >= 0) {
    dataLo = 0
  }
  let lo = dataLo
  let hi = dataHi
  if (scale.soft_min !== null) lo = Math.min(lo, scale.soft_min)
  if (scale.soft_max !== null) hi = Math.max(hi, scale.soft_max)

  // Step 3: strict hard clipping prior to span enforcement
  if (scale.clamp_mode === 'strict') {
    if (scale.hard_min !== null) {
      lo = Math.max(lo, scale.hard_min)
      dataLo = Math.max(dataLo, scale.hard_min)
    }
    if (scale.hard_max !== null) {
      hi = Math.min(hi, scale.hard_max)
      dataHi = Math.min(dataHi, scale.hard_max)
    }
    if (lo > hi || dataLo > dataHi) {
      const fbMin = scale.hard_min ?? 0
      const fbMax = scale.hard_max ?? fbMin + (scale.min_span ?? 100)
      const fbStep = pickNiceStep(Math.max(fbMax - fbMin, 1), scale)
      return {
        min: roundToStepPrecision(fbMin, fbStep),
        max: roundToStepPrecision(fbMax, fbStep),
        interval: fbStep,
      }
    }
  }

  // Step 4: guarantee min_span with overflow away from hard boundaries
  if (scale.min_span !== null && scale.min_span > 0 && hi - lo < scale.min_span - 1e-12) {
    const span = scale.min_span
    if (scale.start_at_zero && lo === 0) {
      hi = span
    } else {
      const mid = (lo + hi) / 2
      lo = mid - span / 2
      hi = mid + span / 2
    }

    if (scale.hard_min !== null && lo < scale.hard_min) {
      lo = scale.hard_min
      hi = scale.hard_min + span
    }
    if (scale.hard_max !== null && hi > scale.hard_max) {
      hi = scale.hard_max
      lo = scale.hard_max - span
    }
    if (scale.hard_min !== null && lo < scale.hard_min) lo = scale.hard_min
    if (scale.hard_max !== null && hi > scale.hard_max) hi = scale.hard_max
  }

  // Step 5: choose nice tick step
  const step = pickNiceStep(hi - lo, scale)

  // Step 6: pad actual data range and snap to step multiples
  const spanNow = Math.max(hi - lo, step)
  const pad = Math.max(step * 0.25, spanNow * 0.08)
  const lockZero = scale.start_at_zero && lo >= 0
  const targetLo = lockZero ? 0 : Math.min(lo, dataLo - pad)
  const targetHi = Math.max(hi, dataHi + pad)

  let boundMin = lockZero
    ? 0
    : roundToStepPrecision(Math.floor(targetLo / step + 1e-9) * step, step)
  let boundMax = roundToStepPrecision(Math.ceil(targetHi / step - 1e-9) * step, step)

  // Step 7: final clamp
  if (scale.clamp_mode === 'strict') {
    if (scale.hard_min !== null) boundMin = Math.max(boundMin, scale.hard_min)
    if (scale.hard_max !== null) boundMax = Math.min(boundMax, scale.hard_max)
  } else if (
    scale.clamp_mode === 'soft_expand' &&
    scale.hard_min !== null &&
    Number.isFinite(rawMin) &&
    rawMin >= scale.hard_min
  ) {
    boundMin = Math.max(scale.hard_min, boundMin)
  }

  if (boundMax <= boundMin) {
    if (scale.hard_max === null || boundMin + step <= scale.hard_max) {
      boundMax = roundToStepPrecision(boundMin + step, step)
    } else if (scale.hard_min === null || boundMax - step >= scale.hard_min) {
      boundMin = roundToStepPrecision(boundMax - step, step)
    } else {
      boundMin = scale.hard_min ?? boundMin
      boundMax = scale.hard_max ?? boundMin + step
    }
  }

  return {
    min: roundToStepPrecision(boundMin, step),
    max: roundToStepPrecision(boundMax, step),
    interval: roundToStepPrecision(step, step),
  }
}

// Phase 2: Shared scale for Sleep Rhythm cumulative debt chart (in minutes).
export const SLEEP_DEBT_Y_SCALE: MetricYScale = {
  hard_min: null,
  hard_max: null,
  clamp_mode: 'soft_expand',
  min_span: 120,
  soft_min: -60,
  soft_max: 60,
  start_at_zero: false,
  integer_ticks: false,
  nice_steps: [30, 60, 120, 180, 240, 360, 480],
  outlier_policy: 'expand',
}

// Phase 2: Compact scale presets for Summary page sparklines.
export const SPARKLINE_Y_SCALES = {
  hrv: {
    hard_min: 0,
    hard_max: null,
    clamp_mode: 'soft_expand',
    min_span: 10,
    soft_min: null,
    soft_max: null,
    start_at_zero: false,
    integer_ticks: false,
    nice_steps: [],
    outlier_policy: 'expand',
  },
  rhr: {
    hard_min: 25,
    hard_max: null,
    clamp_mode: 'soft_expand',
    min_span: 6,
    soft_min: null,
    soft_max: null,
    start_at_zero: false,
    integer_ticks: false,
    nice_steps: [],
    outlier_policy: 'expand',
  },
  sleep: {
    hard_min: 0,
    hard_max: 1440,
    clamp_mode: 'strict',
    min_span: 120,
    soft_min: null,
    soft_max: null,
    start_at_zero: false,
    integer_ticks: false,
    nice_steps: [],
    outlier_policy: 'clip_and_badge',
  },
  acwr: {
    hard_min: 0,
    hard_max: null,
    clamp_mode: 'soft_expand',
    min_span: 0.6,
    soft_min: 0,
    soft_max: null,
    start_at_zero: true,
    integer_ticks: false,
    nice_steps: [],
    outlier_policy: 'expand',
  },
  steps: {
    hard_min: 0,
    hard_max: null,
    clamp_mode: 'strict',
    min_span: 1000,
    soft_min: null,
    soft_max: null,
    start_at_zero: true,
    integer_ticks: true,
    nice_steps: [],
    outlier_policy: 'clip_and_badge',
  },
  vo2max: {
    hard_min: 10,
    hard_max: null,
    clamp_mode: 'soft_expand',
    min_span: 4,
    soft_min: null,
    soft_max: null,
    start_at_zero: false,
    integer_ticks: false,
    nice_steps: [],
    outlier_policy: 'expand',
  },
  body_weight: {
    hard_min: 20,
    hard_max: null,
    clamp_mode: 'soft_expand',
    min_span: 2,
    soft_min: null,
    soft_max: null,
    start_at_zero: false,
    integer_ticks: false,
    nice_steps: [],
    outlier_policy: 'expand',
  },
  effort_cost: {
    hard_min: 0,
    hard_max: null,
    clamp_mode: 'soft_expand',
    min_span: 0.5,
    soft_min: null,
    soft_max: null,
    start_at_zero: false,
    integer_ticks: false,
    nice_steps: [],
    outlier_policy: 'expand',
  },
} satisfies Record<string, MetricYScale>
