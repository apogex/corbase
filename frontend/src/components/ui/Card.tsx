import type { ReactNode } from 'react'

interface ContainerProps {
  className?: string
  children: ReactNode
}

/** Standard surface card container. */
export function Card({ className = '', children }: ContainerProps) {
  return (
    <div className={`rounded-card border border-zinc-800/90 bg-surface-card ${className}`}>
      {children}
    </div>
  )
}

/** Standard horizontal toolbar container matching card styling. */
export function Toolbar({ className = '', children }: ContainerProps) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 rounded-card border border-zinc-800/90 bg-surface-card px-4 py-2.5 ${className}`}
    >
      {children}
    </div>
  )
}
