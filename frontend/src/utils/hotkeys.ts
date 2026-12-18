import type { TimeRange } from '../api/client'

export const METRIC_TIME_RANGES: readonly TimeRange[] = [
  '1D',
  '1W',
  '1M',
  '3M',
  '6M',
  '1Y',
  'ALL',
]

export const TIME_RANGE_CODE_MAP: Partial<Record<string, TimeRange>> = {
  KeyD: '1D',
  KeyW: '1W',
  KeyM: '1M',
  KeyY: '1Y',
  KeyA: 'ALL',
}

/** Return true if event target is an input, textarea, select, or contentEditable element. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined') return false
  if (!(target instanceof HTMLElement)) return false
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  )
}

/** Return true when a modal dialog is currently mounted in the DOM. */
export function hasOpenModal(): boolean {
  if (typeof document === 'undefined') return false
  return Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'))
}

/**
 * Resolve a keyboard `e.code` into the next timeframe slice using direct keys or `[` / `]` stepping.
 * Returns null if the code does not map or stepping hits the boundary.
 */
export function resolveRangeHotkey<T extends string>(
  code: string,
  availableRanges: readonly T[],
  currentRange: T,
  directMap?: Partial<Record<string, T>>,
): T | null {
  if (availableRanges.length === 0) return null

  if (code === 'BracketLeft') {
    const idx = availableRanges.indexOf(currentRange)
    if (idx > 0) return availableRanges[idx - 1]
    return null
  }

  if (code === 'BracketRight') {
    const idx = availableRanges.indexOf(currentRange)
    if (idx >= 0 && idx < availableRanges.length - 1) return availableRanges[idx + 1]
    return null
  }

  const mapped = directMap?.[code]
  if (mapped && availableRanges.includes(mapped)) {
    return mapped
  }

  return null
}
