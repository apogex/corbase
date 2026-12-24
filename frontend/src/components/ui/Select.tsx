import type { SelectHTMLAttributes } from 'react'
import { ChevronDown } from 'lucide-react'

export type SelectSize = 'sm' | 'md' | 'lg'

export const SELECT_SIZE_CLS: Record<SelectSize, string> = {
  sm: 'h-7 pl-2.5 pr-7 text-xs',
  md: 'h-8 pl-3 pr-8 text-xs',
  lg: 'h-9 pl-3 pr-8 text-xs',
}

export function getSelectClassName(opts?: {
  size?: SelectSize
  hasError?: boolean
  className?: string
}): string {
  const size = opts?.size ?? 'lg'
  const borderCls = opts?.hasError
    ? 'border-rose-500/70 focus:border-rose-400'
    : 'border-zinc-800 focus:border-zinc-500'
  const extra = opts?.className ? ` ${opts.className}` : ''
  return `w-full appearance-none rounded-control border bg-surface-canvas font-medium text-zinc-100 transition focus:outline-none disabled:cursor-not-allowed disabled:opacity-45 ${SELECT_SIZE_CLS[size]} ${borderCls}${extra}`
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  size?: SelectSize
  hasError?: boolean
  wrapperClassName?: string
}

export function Select({
  size = 'lg',
  hasError = false,
  className = '',
  wrapperClassName = '',
  children,
  ...rest
}: SelectProps) {
  return (
    <div className={`relative${wrapperClassName ? ` ${wrapperClassName}` : ''}`}>
      <select className={getSelectClassName({ size, hasError, className })} {...rest}>
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400"
      />
    </div>
  )
}
