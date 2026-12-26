import { memo, useId, useMemo } from 'react'
import type { MetricYScale } from '../api/client'
import { useI18n } from '../i18n/context'
import { computeYAxisBounds } from '../utils/chartScale'

export interface SparklinePoint {
  day: string
  value: number
}

export interface SparklineGeometry {
  linePath: string
  areaPath: string
  points: { x: number; y: number }[]
  minY: number
  maxY: number
}

const PAD_TOP = 4
const PAD_BOTTOM = 4
const PAD_LEFT = 2
const PAD_RIGHT = 2
const VIEWBOX_WIDTH = 240
const SMOOTH_TENSION = 0.3

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

function fmtCoord(v: number): string {
  return v.toFixed(2)
}

export function buildSparklineGeometry(
  data: SparklinePoint[],
  width: number,
  height: number,
  scale?: MetricYScale | null,
): SparklineGeometry | null {
  if (!data || data.length < 2) return null

  const finiteVals = data
    .map((d) => d.value)
    .filter((v) => typeof v === 'number' && Number.isFinite(v))

  if (finiteVals.length < 2) return null

  const rawMin = Math.min(...finiteVals)
  const rawMax = Math.max(...finiteVals)

  let minY: number
  let maxY: number
  if (scale) {
    const b = computeYAxisBounds(rawMin, rawMax, scale)
    minY = b.min
    maxY = b.max
  } else {
    minY = rawMin
    maxY = rawMax
  }

  const plotW = Math.max(1, width - PAD_LEFT - PAD_RIGHT)
  const plotH = Math.max(1, height - PAD_TOP - PAD_BOTTOM)
  const bottomY = height - PAD_BOTTOM
  const span = maxY - minY

  const validPoints = data
    .map((d, idx) => ({ idx, val: d.value }))
    .filter((item) => typeof item.val === 'number' && Number.isFinite(item.val))

  const lastIdx = Math.max(1, data.length - 1)
  const points = validPoints.map(({ idx, val }) => {
    const x = PAD_LEFT + (idx / lastIdx) * plotW
    const y =
      span < 1e-9
        ? height / 2
        : clamp(PAD_TOP + (1 - (val - minY) / span) * plotH, PAD_TOP, bottomY)
    return { x, y }
  })

  let linePath = `M ${fmtCoord(points[0].x)} ${fmtCoord(points[0].y)}`
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[Math.min(points.length - 1, i + 2)]

    const cp1x = clamp(p1.x + ((p2.x - p0.x) * SMOOTH_TENSION) / 2, p1.x, p2.x)
    const cp1y = clamp(p1.y + ((p2.y - p0.y) * SMOOTH_TENSION) / 2, PAD_TOP, bottomY)
    const cp2x = clamp(p2.x - ((p3.x - p1.x) * SMOOTH_TENSION) / 2, p1.x, p2.x)
    const cp2y = clamp(p2.y - ((p3.y - p1.y) * SMOOTH_TENSION) / 2, PAD_TOP, bottomY)

    linePath += ` C ${fmtCoord(cp1x)} ${fmtCoord(cp1y)}, ${fmtCoord(cp2x)} ${fmtCoord(cp2y)}, ${fmtCoord(p2.x)} ${fmtCoord(p2.y)}`
  }

  const firstX = fmtCoord(points[0].x)
  const lastX = fmtCoord(points[points.length - 1].x)
  const areaPath = `${linePath} L ${lastX} ${fmtCoord(bottomY)} L ${firstX} ${fmtCoord(bottomY)} Z`

  return { linePath, areaPath, points, minY, maxY }
}

export const Sparkline = memo(function Sparkline({
  data,
  color = '#fb7185',
  height = 44,
  scale,
}: {
  data: SparklinePoint[]
  color?: string
  height?: number
  scale?: MetricYScale | null
}) {
  const { t } = useI18n()
  const rawId = useId()
  const gradId = `sparkline-grad-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`

  const geometry = useMemo(
    () => buildSparklineGeometry(data, VIEWBOX_WIDTH, height, scale),
    [data, height, scale],
  )

  if (!geometry) {
    return (
      <div style={{ height }} className="flex items-center text-[11px] text-faint">
        {t('noTrend')}
      </div>
    )
  }

  return (
    <svg
      viewBox={`0 0 ${VIEWBOX_WIDTH} ${height}`}
      preserveAspectRatio="none"
      style={{ width: '100%', height }}
      className="block overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.27} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={geometry.areaPath} fill={`url(#${gradId})`} stroke="none" />
      <path
        d={geometry.linePath}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
})
