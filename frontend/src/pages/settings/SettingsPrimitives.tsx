import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Info } from 'lucide-react'

export function InfoTooltip({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!open) return
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <span
      ref={wrapRef}
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setOpen((v) => !v)
        }}
        aria-label={text}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200 focus:outline-none"
      >
        <Info className="h-3.5 w-3.5" />
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute bottom-full left-1/2 z-30 mb-1.5 w-60 -translate-x-1/2 rounded-panel border border-zinc-700/80 bg-surface-elevated p-2.5 text-left text-[11px] font-normal normal-case leading-relaxed tracking-normal text-zinc-300 shadow-xl"
        >
          {text}
        </span>
      )}
    </span>
  )
}

export function Field({
  label,
  hint,
  tooltip,
  error,
  children,
}: {
  label: string
  hint?: string
  tooltip?: string
  error?: string
  children: ReactNode
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300">
          <span>{label}</span>
          {tooltip && <InfoTooltip text={tooltip} />}
        </span>
        {hint && <span className="text-[10.5px] text-zinc-500">{hint}</span>}
      </div>
      {children}
      {error && <p className="text-[10.5px] leading-snug text-rose-400">{error}</p>}
    </div>
  )
}

export function settingsInputClass(hasError?: boolean): string {
  return `h-9 w-full rounded-control border bg-zinc-900/80 px-3 text-xs tabular-nums text-zinc-100 placeholder-zinc-500 focus:outline-none ${
    hasError
      ? 'border-rose-500/70 focus:border-rose-400'
      : 'border-zinc-800 focus:border-sky-500/60'
  }`
}
