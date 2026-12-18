import type { CategoryGroup } from '../api/client'

export const DEFAULT_SIDEBAR_WIDTH = 256
export const MIN_SIDEBAR_WIDTH = 210
export const MAX_SIDEBAR_WIDTH = 520

const CATEGORY_FONT =
  '500 12px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif'
const METRIC_FONT =
  '500 11.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif'

// Horizontal chrome inside Sidebar: outer padding, tree indent, icon, count pill, chevron, scrollbar.
const CATEGORY_CHROME_PX = 118
const METRIC_CHROME_PX = 74

let sharedCanvasCtx: CanvasRenderingContext2D | null | undefined

function defaultMeasureText(text: string, font: string): number {
  if (typeof document !== 'undefined') {
    if (sharedCanvasCtx === undefined) {
      const canvas = document.createElement('canvas')
      sharedCanvasCtx = canvas.getContext('2d')
    }
    if (sharedCanvasCtx) {
      sharedCanvasCtx.font = font
      return sharedCanvasCtx.measureText(text).width
    }
  }
  return text.length * 6.8
}

/** Compute the viewport-aware upper width limit for the Metrics sidebar. */
export function computeMaxSidebarWidth(viewportWidth: number): number {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return MAX_SIDEBAR_WIDTH
  }
  return Math.max(
    MIN_SIDEBAR_WIDTH,
    Math.min(MAX_SIDEBAR_WIDTH, Math.floor(viewportWidth * 0.45)),
  )
}

export interface VisibleSidebarGroup {
  cat: CategoryGroup
  filteredMetrics: CategoryGroup['metrics']
  isOpen: boolean
}

/**
 * Compute the narrowest sidebar width that fits all currently visible
 * category titles and expanded metric names without truncation.
 */
export function computeAutoFitSidebarWidth(
  groups: ReadonlyArray<VisibleSidebarGroup>,
  opts: {
    viewportWidth: number
    measureText?: (text: string, font: string) => number
  },
): number {
  const measure = opts.measureText ?? defaultMeasureText
  let required = MIN_SIDEBAR_WIDTH

  for (const group of groups) {
    const catWidth = measure(group.cat.name, CATEGORY_FONT) + CATEGORY_CHROME_PX
    if (catWidth > required) required = catWidth

    if (!group.isOpen) continue
    for (const metric of group.filteredMetrics) {
      const metricWidth = measure(metric.display_name, METRIC_FONT) + METRIC_CHROME_PX
      if (metricWidth > required) required = metricWidth
    }
  }

  const maxAllowed = computeMaxSidebarWidth(opts.viewportWidth)
  return Math.min(maxAllowed, Math.max(MIN_SIDEBAR_WIDTH, Math.ceil(required)))
}
