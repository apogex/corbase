export { FormField as Field, InfoTooltip } from '../../components/ui'

export function settingsInputClass(hasError?: boolean): string {
  return `h-9 w-full rounded-control border bg-surface-canvas px-3 text-xs tabular-nums text-zinc-100 placeholder-zinc-500 transition focus:outline-none ${
    hasError
      ? 'border-rose-500/70 focus:border-rose-400'
      : 'border-zinc-800 focus:border-zinc-500'
  }`
}
