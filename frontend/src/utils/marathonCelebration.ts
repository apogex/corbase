export type MarathonCelebrationKind = 'ambitious' | 'joker'

const SUB_TWO_HOURS_SEC = 2 * 3600

/** Parse H:MM:SS or MM:SS into positive total seconds, returning null when invalid or empty. */
export function parseDurationToSeconds(raw: string | null | undefined): number | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed)
  if (!match) return null

  const p1 = Number(match[1])
  const p2 = Number(match[2])
  const p3 = match[3] !== undefined ? Number(match[3]) : null

  if (p3 !== null) {
    if (p2 >= 60 || p3 >= 60) return null
    const total = p1 * 3600 + p2 * 60 + p3
    return total > 0 ? total : null
  }
  if (p2 >= 60) return null
  const total = p1 * 60 + p2
  return total > 0 ? total : null
}

/** Decide whether a newly saved marathon goal triggers confetti or the sub-2-hour easter egg. */
export function evaluateMarathonGoalCelebration(
  prevGoal: string | null | undefined,
  nextGoal: string | null | undefined,
): MarathonCelebrationKind | null {
  const nextSec = parseDurationToSeconds(nextGoal)
  if (nextSec === null) return null

  const prevSec = parseDurationToSeconds(prevGoal)
  if (prevSec === nextSec) return null

  if (nextSec < SUB_TWO_HOURS_SEC) {
    return 'joker'
  }
  if (prevSec !== null && nextSec < prevSec) {
    return 'ambitious'
  }
  return null
}
