import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Info } from 'lucide-react'
import { FOCUS_RING_CLS } from './Button'
import { computeDatePopoverPosition, type DatePopoverPosition } from './DateInput'

const TOOLTIP_WIDTH = 240
const TOOLTIP_EST_HEIGHT = 88

export function InfoTooltip({ text, width = TOOLTIP_WIDTH }: { text: ReactNode; width?: number }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<DatePopoverPosition | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const tooltipId = useId()

  useLayoutEffect(() => {
    if (!open || !btnRef.current) {
      setPos(null)
      return
    }
    const update = () => {
      if (!btnRef.current) return
      const rect = btnRef.current.getBoundingClientRect()
      const tipW = tipRef.current?.offsetWidth || width
      const tipH = tipRef.current?.offsetHeight || TOOLTIP_EST_HEIGHT
      const computed = computeDatePopoverPosition(
        { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right },
        { width: window.innerWidth, height: window.innerHeight },
        { width: tipW, height: tipH },
        8,
        6,
      )
      setPos(computed)
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open, text, width])

  useEffect(() => {
    if (!open) return
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node
      if (btnRef.current?.contains(target) || tipRef.current?.contains(target)) return
      setOpen(false)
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
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        ref={btnRef}
        type="button"
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setOpen((v) => !v)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        aria-label="More information"
        aria-describedby={open ? tooltipId : undefined}
        className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-200 ${FOCUS_RING_CLS}`}
      >
        <Info className="h-3.5 w-3.5" />
      </button>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={tipRef}
            id={tooltipId}
            role="tooltip"
            style={{
              position: 'fixed',
              top: pos ? `${pos.top}px` : -9999,
              left: pos ? `${pos.left}px` : -9999,
              maxHeight: pos ? `${pos.maxHeight}px` : undefined,
              width: `${width}px`,
            }}
            className="z-[90] overflow-y-auto whitespace-pre-line rounded-panel border border-zinc-700/80 bg-surface-elevated p-2.5 text-left text-[11px] font-normal normal-case leading-relaxed tracking-normal text-zinc-300 shadow-xl"
          >
            {text}
          </div>,
          document.body,
        )}
    </span>
  )
}
