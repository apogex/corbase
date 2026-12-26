import type { ReactNode } from 'react'

export type BadgeTone = 'positive' | 'caution' | 'danger' | 'info' | 'neutral'

export const BADGE_TONE_CLS: Record<BadgeTone, string> = {
  positive: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  caution: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  danger: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
  info: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
  neutral: 'border-strong/80 bg-surface-subtle/60 text-body-muted',
}

export interface BadgeProps {
  tone?: BadgeTone
  title?: string
  className?: string
  children: ReactNode
}

export function Badge({ tone = 'neutral', title, className = '', children }: BadgeProps) {
  return (
    <span
      title={title}
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-pill border px-2 py-0.5 text-[11px] font-medium leading-tight tabular-nums ${BADGE_TONE_CLS[tone]}${className ? ` ${className}` : ''}`}
    >
      {children}
    </span>
  )
}
