export const DEFAULT_AI_WIDTH = 384
export const MIN_AI_WIDTH = 320
export const COMPACT_MIN_AI_WIDTH = 280
export const MAX_AI_WIDTH = 720

export const MAX_AI_VIEWPORT_RATIO = 0.45
export const MIN_MAIN_CONTENT_WIDTH = 380

/**
 * Compute the viewport-aware upper width limit for AiDrawer so it never crushes
 * main content on narrow or tiled windows (e.g. half-screen Hyprland / Split View).
 */
export function computeMaxAiDrawerWidth(
  viewportWidth: number,
  leftOccupiedWidth: number = 58,
): number {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return MAX_AI_WIDTH
  }
  const safeLeft =
    Number.isFinite(leftOccupiedWidth) && leftOccupiedWidth > 0 ? leftOccupiedWidth : 0
  const byRatio = Math.floor(viewportWidth * MAX_AI_VIEWPORT_RATIO)
  const byMainSpace = Math.floor(viewportWidth - safeLeft - MIN_MAIN_CONTENT_WIDTH)
  const preferredMax = Math.min(MAX_AI_WIDTH, byRatio, byMainSpace)
  if (preferredMax >= COMPACT_MIN_AI_WIDTH) {
    return preferredMax
  }
  const availableHalf = Math.floor(Math.max(0, viewportWidth - safeLeft) * 0.5)
  return Math.max(0, Math.min(byRatio, COMPACT_MIN_AI_WIDTH, availableHalf))
}

/** Compute the effective lower drag bound for AiDrawer on the current viewport. */
export function computeMinAiDrawerWidth(
  viewportWidth: number,
  leftOccupiedWidth: number = 58,
  maxAllowed?: number,
): number {
  const effectiveMax =
    maxAllowed !== undefined && Number.isFinite(maxAllowed)
      ? maxAllowed
      : computeMaxAiDrawerWidth(viewportWidth, leftOccupiedWidth)
  return Math.min(MIN_AI_WIDTH, effectiveMax)
}

/**
 * Clamp a desired AiDrawer width into the safe viewport range without mutating
 * the user's persisted desktop preference.
 */
export function clampAiDrawerWidth(
  desiredWidth: number,
  viewportWidth: number,
  leftOccupiedWidth: number = 58,
): number {
  const maxAllowed = computeMaxAiDrawerWidth(viewportWidth, leftOccupiedWidth)
  const minAllowed = computeMinAiDrawerWidth(viewportWidth, leftOccupiedWidth, maxAllowed)
  const raw = Number.isFinite(desiredWidth) ? Math.round(desiredWidth) : DEFAULT_AI_WIDTH
  return Math.min(maxAllowed, Math.max(minAllowed, raw))
}
