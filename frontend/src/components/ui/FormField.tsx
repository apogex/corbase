import { useId, type ReactNode } from 'react'
import { InfoTooltip } from './InfoTooltip'

export const FORM_FIELD_LABEL_CLS = 'text-left text-xs font-medium text-zinc-300'
export const FORM_FIELD_ERROR_CLS = 'text-left text-[11px] leading-snug text-rose-400'

export interface FormFieldProps {
  label: string
  htmlFor?: string
  hint?: ReactNode
  tooltip?: string
  error?: string
  className?: string
  children: ReactNode
}

export function FormField({
  label,
  htmlFor,
  hint,
  tooltip,
  error,
  className = '',
  children,
}: FormFieldProps) {
  const autoErrId = useId()
  const errId = error ? `ff-err-${autoErrId}` : undefined

  return (
    <div className={`space-y-1.5${className ? ` ${className}` : ''}`}>
      <div className="flex items-center justify-between gap-2">
        <span className={`inline-flex min-w-0 items-center gap-1 ${FORM_FIELD_LABEL_CLS}`}>
          {htmlFor ? (
            <label htmlFor={htmlFor} className="truncate cursor-pointer">
              {label}
            </label>
          ) : (
            <label className="truncate">{label}</label>
          )}
          {tooltip && <InfoTooltip text={tooltip} />}
        </span>
        {hint !== undefined && hint !== null && (
          <span className="shrink-0 whitespace-nowrap text-right text-[11px] text-zinc-500">
            {hint}
          </span>
        )}
      </div>
      {children}
      {error && (
        <p id={errId} role="alert" className={FORM_FIELD_ERROR_CLS}>
          {error}
        </p>
      )}
    </div>
  )
}
