import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useTheme } from '../theme/context'
import {
  getRecoveryArcColor,
  getRecoveryTrackColor,
  resolveRecoveryColorKnots,
  type RecoveryThresholds,
} from '../pages/summary/helpers'

const GAUGE_CX = 92
const GAUGE_CY = 92
const GAUGE_R = 70
const GAUGE_START_DEG = 215
const GAUGE_SWEEP_DEG = 250
const GAUGE_TRANSITION_STEPS = 25

function gaugePolarPt(pct: number): { x: number; y: number } {
  const rad = ((GAUGE_START_DEG - (pct / 100) * GAUGE_SWEEP_DEG) * Math.PI) / 180
  return { x: GAUGE_CX + GAUGE_R * Math.cos(rad), y: GAUGE_CY - GAUGE_R * Math.sin(rad) }
}

function gaugeArcPath(fromPct: number, toPct: number): string {
  const clampedTo = Math.max(fromPct + 0.05, toPct)
  const p1 = gaugePolarPt(fromPct)
  const p2 = gaugePolarPt(clampedTo)
  const sweep = ((clampedTo - fromPct) / 100) * GAUGE_SWEEP_DEG
  const largeArc = sweep > 180 ? 1 : 0
  return `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} A ${GAUGE_R} ${GAUGE_R} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`
}

export const RecoveryGauge = memo(function RecoveryGauge({
  score,
  thresholds,
  ariaLabel,
}: {
  score: number | null
  thresholds?: RecoveryThresholds
  ariaLabel?: string
}) {
  const { theme } = useTheme()
  const isLight = theme === 'light'
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const [boxWidth, setBoxWidth] = useState(160)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    let rafId = 0
    const update = () => {
      const w = el.clientWidth
      if (w > 0) setBoxWidth((prev) => (prev === w ? prev : w))
    }
    update()
    const ro = new ResizeObserver(() => {
      if (rafId) window.cancelAnimationFrame(rafId)
      rafId = window.requestAnimationFrame(() => {
        rafId = 0
        update()
      })
    })
    ro.observe(el)
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      ro.disconnect()
    }
  }, [])

  const knots = useMemo(
    () => resolveRecoveryColorKnots(thresholds),
    [thresholds?.cautionMin, thresholds?.goMin],
  )

  const trackSegments = useMemo(() => {
    const { roseEnd, amberStart, amberEnd, emeraldStart } = knots
    const segs: { d: string; stroke: string }[] = []
    if (roseEnd > 0) {
      segs.push({
        d: gaugeArcPath(0, Math.min(100, roseEnd + 0.35)),
        stroke: getRecoveryTrackColor(0, isLight, knots),
      })
    }
    const ramp1Span = amberStart - roseEnd
    if (ramp1Span > 0) {
      const step1 = ramp1Span / GAUGE_TRANSITION_STEPS
      for (let i = 0; i < GAUGE_TRANSITION_STEPS; i++) {
        const a = roseEnd + i * step1
        const b = Math.min(amberStart + 0.35, 100, a + step1 + 0.25)
        segs.push({
          d: gaugeArcPath(a, b),
          stroke: getRecoveryTrackColor(a + step1 / 2, isLight, knots),
        })
      }
    }
    if (amberEnd > amberStart) {
      segs.push({
        d: gaugeArcPath(amberStart, Math.min(100, amberEnd + 0.35)),
        stroke: getRecoveryTrackColor((amberStart + amberEnd) / 2, isLight, knots),
      })
    }
    const ramp2Span = emeraldStart - amberEnd
    if (ramp2Span > 0) {
      const step2 = ramp2Span / GAUGE_TRANSITION_STEPS
      for (let i = 0; i < GAUGE_TRANSITION_STEPS; i++) {
        const a = amberEnd + i * step2
        const b = Math.min(emeraldStart + 0.35, 100, a + step2 + 0.25)
        segs.push({
          d: gaugeArcPath(a, b),
          stroke: getRecoveryTrackColor(a + step2 / 2, isLight, knots),
        })
      }
    }
    if (emeraldStart < 100) {
      segs.push({
        d: gaugeArcPath(emeraldStart, 100),
        stroke: getRecoveryTrackColor(100, isLight, knots),
      })
    }
    return segs
  }, [isLight, knots])

  const capStart = gaugePolarPt(0)
  const capEnd = gaugePolarPt(100)
  const clampedScore =
    score !== null && Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : null
  const progressPath = clampedScore !== null && clampedScore > 0.1 ? gaugeArcPath(0, clampedScore) : ''
  const progressColor = getRecoveryArcColor(clampedScore, thresholds)
  const effectiveSize = Math.min(boxWidth, 175)
  const height = Math.max(120, Math.min(172, Math.round(effectiveSize * 0.92)))
  const valueFill = isLight ? '#10141c' : '#f7f7fa'
  const formattedScore = clampedScore !== null ? `${clampedScore.toFixed(1)}%` : '-'
  const computedAriaLabel = ariaLabel ? `${ariaLabel}: ${formattedScore}` : formattedScore

  return (
    <div ref={wrapRef} className="flex w-full min-w-0 items-center justify-center">
      <svg
        viewBox="0 0 184 168"
        style={{ width: '100%', maxWidth: `${effectiveSize}px`, height: `${height}px` }}
        className="overflow-visible"
        role="img"
        aria-label={computedAriaLabel}
      >
        <g opacity={isLight ? 0.23 : 0.28}>
          <circle
            cx={capStart.x.toFixed(2)}
            cy={capStart.y.toFixed(2)}
            r={5.5}
            fill={getRecoveryTrackColor(0, isLight, knots)}
          />
          <circle
            cx={capEnd.x.toFixed(2)}
            cy={capEnd.y.toFixed(2)}
            r={5.5}
            fill={getRecoveryTrackColor(100, isLight, knots)}
          />
          {trackSegments.map((seg, i) => (
            <path
              key={i}
              d={seg.d}
              fill="none"
              stroke={seg.stroke}
              strokeWidth={11}
              strokeLinecap="butt"
            />
          ))}
        </g>
        {progressPath && (
          <path
            d={progressPath}
            fill="none"
            stroke={progressColor}
            strokeWidth={11}
            strokeLinecap="round"
          />
        )}
        <text
          x={GAUGE_CX}
          y={96}
          textAnchor="middle"
          dominantBaseline="middle"
          fontSize={27}
          fontWeight={700}
          fill={valueFill}
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {clampedScore !== null ? `${clampedScore.toFixed(1)}%` : '-'}
        </text>
      </svg>
    </div>
  )
})
