import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from './Button'

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

let openModalCount = 0
let prevBodyOverflow = ''

interface ModalProps {
  open: boolean
  onClose: () => void
  ariaLabel: string
  maxWidthClass?: string
  className?: string
  closeOnBackdrop?: boolean
  closeOnEscape?: boolean
  children: ReactNode
}

/** Centered backdrop dialog shell with Escape, focus trap, scroll lock, and focus restore. */
export function Modal({
  open,
  onClose,
  ariaLabel,
  maxWidthClass = 'max-w-xl',
  className = '',
  closeOnBackdrop = true,
  closeOnEscape = true,
  children,
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLElement | null>(null)
  const backdropMouseDownRef = useRef(false)
  const onCloseRef = useRef(onClose)
  const closeOnEscapeRef = useRef(closeOnEscape)
  onCloseRef.current = onClose
  closeOnEscapeRef.current = closeOnEscape

  useEffect(() => {
    if (!open) return
    triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null

    if (openModalCount === 0) {
      prevBodyOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
    }
    openModalCount += 1

    const dialogEl = dialogRef.current
    if (dialogEl && !dialogEl.contains(document.activeElement)) {
      const firstFocusable = dialogEl.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)
      if (firstFocusable) {
        firstFocusable.focus({ preventScroll: true })
      } else {
        dialogEl.focus({ preventScroll: true })
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && closeOnEscapeRef.current) {
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
        return
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const nodes = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => el.offsetParent !== null)
        if (nodes.length === 0) {
          e.preventDefault()
          return
        }
        const first = nodes[0]
        const last = nodes[nodes.length - 1]
        const active = document.activeElement
        if (e.shiftKey) {
          if (active === first || !dialogRef.current.contains(active)) {
            e.preventDefault()
            last.focus()
          }
        } else if (active === last || !dialogRef.current.contains(active)) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)

    return () => {
      window.removeEventListener('keydown', onKeyDown)
      openModalCount = Math.max(0, openModalCount - 1)
      if (openModalCount === 0) {
        document.body.style.overflow = prevBodyOverflow
      }
      const prev = triggerRef.current
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true })
      }
    }
  }, [open])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        const startedOnBackdrop = backdropMouseDownRef.current
        backdropMouseDownRef.current = false
        if (closeOnBackdrop && startedOnBackdrop && e.target === e.currentTarget) {
          onClose()
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        tabIndex={-1}
        className={`w-full ${maxWidthClass} rounded-modal border border-zinc-800 bg-surface-card shadow-2xl focus:outline-none ${className}`}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}

export interface ModalHeaderProps {
  title: ReactNode
  subtitle?: ReactNode
  onClose?: () => void
  closeAriaLabel?: string
  className?: string
  children?: ReactNode
}

export function ModalHeader({
  title,
  subtitle,
  onClose,
  closeAriaLabel = 'Close',
  className = '',
  children,
}: ModalHeaderProps) {
  return (
    <div
      className={`flex items-start justify-between gap-3 border-b border-zinc-800/80 pb-3.5${className ? ` ${className}` : ''}`}
    >
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-zinc-100">{title}</h2>
        {subtitle && <p className="mt-0.5 text-[11px] text-zinc-400">{subtitle}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {children}
        {onClose && (
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={onClose}
            aria-label={closeAriaLabel}
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>
    </div>
  )
}

export interface ModalFooterProps {
  className?: string
  children: ReactNode
}

export function ModalFooter({ className = '', children }: ModalFooterProps) {
  return (
    <div
      className={`flex items-center justify-end gap-2 border-t border-zinc-800/80 pt-3.5${className ? ` ${className}` : ''}`}
    >
      {children}
    </div>
  )
}
