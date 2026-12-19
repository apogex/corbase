import { useEffect, useRef } from 'react'
import { Sparkles, Trophy } from 'lucide-react'
import { useI18n } from '../i18n/context'
import type { MarathonCelebrationKind } from '../utils/marathonCelebration'

interface MarathonCelebrationOverlayProps {
  celebration: { id: number; kind: MarathonCelebrationKind } | null
  onDone: () => void
}

interface ConfettiPiece {
  x: number
  y: number
  w: number
  h: number
  vx: number
  vy: number
  rot: number
  vrot: number
  swayAmp: number
  swayFreq: number
  swayPhase: number
  tiltPhase: number
  tiltSpeed: number
  color: string
}

const CONFETTI_COLORS = [
  '#ff9f0a',
  '#fbbf24',
  '#34d399',
  '#38bdf8',
  '#f472b6',
  '#a78bfa',
  '#f8fafc',
]

const DURATION_MS = 4200
const FADE_START_MS = 3400
const PIECE_COUNT = 140

export function MarathonCelebrationOverlay({
  celebration,
  onDone,
}: MarathonCelebrationOverlayProps) {
  const { t } = useI18n()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone

  useEffect(() => {
    if (!celebration) return

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    if (prefersReduced) {
      const timer = window.setTimeout(() => onDoneRef.current(), 3200)
      return () => window.clearTimeout(timer)
    }

    const canvas = canvasRef.current
    if (!canvas) {
      const timer = window.setTimeout(() => onDoneRef.current(), 3200)
      return () => window.clearTimeout(timer)
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      const timer = window.setTimeout(() => onDoneRef.current(), 3200)
      return () => window.clearTimeout(timer)
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    let width = window.innerWidth
    let height = window.innerHeight

    const resize = () => {
      width = window.innerWidth
      height = window.innerHeight
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    const pieces: ConfettiPiece[] = Array.from({ length: PIECE_COUNT }, () => ({
      x: Math.random() * width,
      y: -Math.random() * 180 - 12,
      w: 6 + Math.random() * 6,
      h: 4 + Math.random() * 6,
      vx: (Math.random() - 0.5) * 95,
      vy: 140 + Math.random() * 160,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 8,
      swayAmp: 18 + Math.random() * 34,
      swayFreq: 1.5 + Math.random() * 2.5,
      swayPhase: Math.random() * Math.PI * 2,
      tiltPhase: Math.random() * Math.PI * 2,
      tiltSpeed: 3 + Math.random() * 5,
      color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
    }))

    let rafId = 0
    const startTime = performance.now()
    let prevTime = startTime

    const tick = (now: number) => {
      const elapsed = now - startTime
      const dt = Math.min((now - prevTime) / 1000, 0.05)
      prevTime = now

      if (elapsed >= DURATION_MS) {
        ctx.clearRect(0, 0, width, height)
        onDoneRef.current()
        return
      }

      const globalAlpha =
        elapsed > FADE_START_MS
          ? Math.max(0, 1 - (elapsed - FADE_START_MS) / (DURATION_MS - FADE_START_MS))
          : 1

      ctx.clearRect(0, 0, width, height)
      const sec = elapsed / 1000

      for (const p of pieces) {
        p.vy += 170 * dt
        p.vx *= 1 - 0.35 * dt
        p.x += (p.vx + Math.sin(sec * p.swayFreq + p.swayPhase) * p.swayAmp) * dt
        p.y += p.vy * dt
        p.rot += p.vrot * dt
        p.tiltPhase += p.tiltSpeed * dt

        if (p.y > height + 40) continue

        ctx.save()
        ctx.globalAlpha = globalAlpha
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        const scaleY = Math.max(0.2, Math.abs(Math.cos(p.tiltPhase)))
        ctx.scale(1, scaleY)
        ctx.fillStyle = p.color
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h)
        ctx.restore()
      }

      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)

    return () => {
      window.cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resize)
    }
  }, [celebration])

  if (!celebration) return null

  const isJoker = celebration.kind === 'joker'
  const message = isJoker ? t('marathonJokerGoodLuck') : t('marathonWishGoodLuck')

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-0 z-[100] overflow-hidden"
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
      <div className="fixed top-20 left-1/2 -translate-x-1/2">
        <div className="flex items-center gap-2.5 rounded-full border border-orange-500/50 bg-surface-elevated/95 px-5 py-2.5 text-sm font-bold text-white shadow-2xl backdrop-blur">
          {isJoker ? (
            <Sparkles className="h-4 w-4 shrink-0 text-orange-400" />
          ) : (
            <Trophy className="h-4 w-4 shrink-0 text-orange-400" />
          )}
          <span>{message}</span>
        </div>
      </div>
    </div>
  )
}
