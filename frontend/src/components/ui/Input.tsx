import type { InputHTMLAttributes, TextareaHTMLAttributes } from 'react'

export type InputSize = 'sm' | 'md' | 'lg'

export const INPUT_SIZE_CLS: Record<InputSize, string> = {
  sm: 'h-7 px-2.5 text-xs',
  md: 'h-8 px-3 text-xs',
  lg: 'h-9 px-3 text-xs',
}

export function getInputClassName(opts?: {
  size?: InputSize
  hasError?: boolean
  className?: string
}): string {
  const size = opts?.size ?? 'lg'
  const borderCls = opts?.hasError
    ? 'border-rose-500/70 focus:border-rose-400'
    : 'border-zinc-800 focus:border-zinc-500'
  const extra = opts?.className ? ` ${opts.className}` : ''
  return `w-full rounded-control border bg-surface-canvas text-zinc-100 placeholder-zinc-500 transition focus:outline-none disabled:cursor-not-allowed disabled:opacity-45 ${INPUT_SIZE_CLS[size]} ${borderCls}${extra}`
}

export function getTextareaClassName(opts?: {
  hasError?: boolean
  className?: string
}): string {
  const borderCls = opts?.hasError
    ? 'border-rose-500/70 focus:border-rose-400'
    : 'border-zinc-800 focus:border-zinc-500'
  const extra = opts?.className ? ` ${opts.className}` : ''
  return `w-full rounded-panel border bg-surface-canvas px-3 py-2 text-xs leading-relaxed text-zinc-100 placeholder-zinc-500 transition focus:outline-none disabled:cursor-not-allowed disabled:opacity-45 ${borderCls}${extra}`
}

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: InputSize
  hasError?: boolean
}

export function Input({ size = 'lg', hasError = false, className = '', ...rest }: InputProps) {
  return <input className={getInputClassName({ size, hasError, className })} {...rest} />
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  hasError?: boolean
}

export function Textarea({ hasError = false, className = '', ...rest }: TextareaProps) {
  return <textarea className={getTextareaClassName({ hasError, className })} {...rest} />
}
