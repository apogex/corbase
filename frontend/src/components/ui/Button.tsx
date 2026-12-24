import type { ButtonHTMLAttributes } from 'react'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-solid'
export type ButtonSize = 'sm' | 'md' | 'lg'

export const FOCUS_RING_CLS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-500/70 focus-visible:ring-offset-1 focus-visible:ring-offset-surface-card'

export const BUTTON_VARIANT_CLS: Record<ButtonVariant, string> = {
  primary: 'bg-orange-500 font-semibold text-black hover:bg-orange-400',
  secondary:
    'border border-[var(--color-btn-secondary-border)] bg-[var(--color-btn-secondary-bg)] font-medium text-zinc-200 hover:bg-[var(--color-btn-secondary-hover)] hover:text-zinc-100',
  ghost: 'font-medium text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-100',
  danger:
    'border border-rose-500/35 bg-rose-500/10 font-medium text-rose-300 hover:bg-rose-500/20',
  'danger-solid':
    'bg-rose-600 font-semibold text-[var(--color-on-danger)] hover:bg-rose-500',
}

export const BUTTON_SIZE_CLS: Record<ButtonSize, { default: string; iconOnly: string }> = {
  sm: { default: 'h-7 px-2.5 text-xs', iconOnly: 'h-7 w-7 px-0 text-xs' },
  md: { default: 'h-8 px-3 text-xs', iconOnly: 'h-8 w-8 px-0 text-xs' },
  lg: { default: 'h-9 px-3.5 text-xs', iconOnly: 'h-9 w-9 px-0 text-xs' },
}

export function getButtonClassName(opts?: {
  variant?: ButtonVariant
  size?: ButtonSize
  iconOnly?: boolean
  className?: string
}): string {
  const variant = opts?.variant ?? 'secondary'
  const size = opts?.size ?? 'md'
  const iconOnly = Boolean(opts?.iconOnly)
  const sizeCls = iconOnly ? BUTTON_SIZE_CLS[size].iconOnly : BUTTON_SIZE_CLS[size].default
  const extra = opts?.className ? ` ${opts.className}` : ''
  return `inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-control transition ${FOCUS_RING_CLS} disabled:cursor-not-allowed disabled:opacity-45 ${BUTTON_VARIANT_CLS[variant]} ${sizeCls}${extra}`
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  iconOnly?: boolean
}

export function Button({
  variant = 'secondary',
  size = 'md',
  iconOnly = false,
  type = 'button',
  className = '',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={getButtonClassName({ variant, size, iconOnly, className })}
      {...rest}
    >
      {children}
    </button>
  )
}
