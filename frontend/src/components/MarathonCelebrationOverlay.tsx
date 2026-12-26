import { useEffect, useRef, useState } from 'react'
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

const CONFETTI_DURATION_MS = 4800
const CONFETTI_FADE_START_MS = 3900
const JOKER_DURATION_MS = 3600
const JOKER_FADE_START_MS = 2900
const PIECE_COUNT = 320

export function MarathonCelebrationOverlay({
  celebration,
  onDone,
}: MarathonCelebrationOverlayProps) {
  const { t } = useI18n()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const onDoneRef = useRef(onDone)
  const [fading, setFading] = useState(false)
  onDoneRef.current = onDone

  useEffect(() => {
    if (!celebration) {
      setFading(false)
      return
    }
    setFading(false)

    const showConfetti = celebration.kind === 'ambitious'
    const durationMs = showConfetti ? CONFETTI_DURATION_MS : JOKER_DURATION_MS
    const fadeStartMs = showConfetti ? CONFETTI_FADE_START_MS : JOKER_FADE_START_MS

    const fadeTimer = window.setTimeout(() => setFading(true), fadeStartMs)

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    if (!showConfetti || prefersReduced) {
      const timer = window.setTimeout(() => onDoneRef.current(), durationMs)
      return () => {
        window.clearTimeout(fadeTimer)
        window.clearTimeout(timer)
      }
    }

    const canvas = canvasRef.current
    if (!canvas) {
      const timer = window.setTimeout(() => onDoneRef.current(), durationMs)
      return () => {
        window.clearTimeout(fadeTimer)
        window.clearTimeout(timer)
      }
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      const timer = window.setTimeout(() => onDoneRef.current(), durationMs)
      return () => {
        window.clearTimeout(fadeTimer)
        window.clearTimeout(timer)
      }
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
      y: -Math.random() * 420 - 16,
      w: 8 + Math.random() * 8,
      h: 5 + Math.random() * 8,
      vx: (Math.random() - 0.5) * 120,
      vy: 150 + Math.random() * 210,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 9,
      swayAmp: 22 + Math.random() * 40,
      swayFreq: 1.4 + Math.random() * 2.6,
      swayPhase: Math.random() * Math.PI * 2,
      tiltPhase: Math.random() * Math.PI * 2,
      tiltSpeed: 3 + Math.random() * 5.5,
      color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
    }))

    let rafId = 0
    const startTime = performance.now()
    let prevTime = startTime

    const tick = (now: number) => {
      const elapsed = now - startTime
      const dt = Math.min((now - prevTime) / 1000, 0.05)
      prevTime = now

      if (elapsed >= durationMs) {
        ctx.clearRect(0, 0, width, height)
        onDoneRef.current()
        return
      }

      const globalAlpha =
        elapsed > fadeStartMs
          ? Math.max(0, 1 - (elapsed - fadeStartMs) / (durationMs - fadeStartMs))
          : 1

      ctx.clearRect(0, 0, width, height)
      const sec = elapsed / 1000

      for (const p of pieces) {
        p.vy += 175 * dt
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
      window.clearTimeout(fadeTimer)
      window.cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resize)
    }
  }, [celebration])

  if (!celebration) return null

  const isJoker = celebration.kind === 'joker'
  const showConfetti = celebration.kind === 'ambitious'
  const message = isJoker ? t('marathonJokerGoodLuck') : t('marathonWishGoodLuck')

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-0 z-[100] overflow-hidden"
    >
      {showConfetti && <canvas ref={canvasRef} className="block h-full w-full" />}
      <div
        className={`fixed inset-0 flex items-center justify-center p-6 transition-opacity duration-700 ${
          fading ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <div className="flex items-center gap-4 rounded-2xl border-2 border-orange-500/70 bg-surface-elevated/95 px-10 py-6 shadow-[0_24px_80px_rgba(0,0,0,0.75),0_0_48px_rgba(255,159,10,0.3)] backdrop-blur-md">
          {isJoker ? (
            <Sparkles className="h-10 w-10 shrink-0 text-orange-400" />
          ) : (
            <Trophy className="h-10 w-10 shrink-0 text-orange-400" />
          )}
          <span className="text-3xl font-extrabold tracking-tight text-primary sm:text-5xl">
            {message}
          </span>
        </div>
      </div>
    </div>
  )
}
