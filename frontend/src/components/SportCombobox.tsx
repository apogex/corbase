import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronUp } from 'lucide-react'
import { SportIcon } from './SportIcon'

interface SportComboboxProps {
  value: string
  onChange: (value: string) => void
  suggestions: string[]
  required?: boolean
  placeholder?: string
  inputBgClass?: string
}

export function SportCombobox({
  value,
  onChange,
  suggestions,
  required = false,
  placeholder,
  inputBgClass = 'bg-surface-card',
}: SportComboboxProps) {
  const [open, setOpen] = useState(false)
  const [hasTyped, setHasTyped] = useState(false)
  const [highlightIdx, setHighlightIdx] = useState(-1)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
        setHighlightIdx(-1)
      }
    }
    window.addEventListener('mousedown', onMouseDown)
    return () => window.removeEventListener('mousedown', onMouseDown)
  }, [open])

  const filtered = useMemo(() => {
    const q = hasTyped ? value.trim().toLowerCase() : ''
    if (!q) return suggestions
    return suggestions.filter((sp) => sp.toLowerCase().includes(q))
  }, [suggestions, value, hasTyped])

  const selectOption = (sport: string) => {
    onChange(sport)
    setHasTyped(false)
    setHighlightIdx(-1)
    setOpen(false)
  }

  return (
    <div ref={containerRef} className="relative w-full">
      <div
        className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 transition ${inputBgClass} ${
          open
            ? 'border-orange-500/70'
            : 'border-zinc-800 focus-within:border-orange-500/60'
        }`}
      >
        <SportIcon sport={value} className="h-3.5 w-3.5 shrink-0" />
        <input
          ref={inputRef}
          type="text"
          value={value}
          required={required}
          placeholder={placeholder}
          autoComplete="off"
          onFocus={() => {
            setHasTyped(false)
            setHighlightIdx(-1)
            setOpen(true)
          }}
          onClick={() => {
            if (!open) {
              setHasTyped(false)
              setOpen(true)
            }
          }}
          onChange={(e) => {
            onChange(e.target.value)
            setHasTyped(true)
            setHighlightIdx(-1)
            setOpen(true)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              if (!open) {
                setOpen(true)
                return
              }
              if (filtered.length === 0) return
              e.preventDefault()
              setHighlightIdx((prev) => (prev + 1) % filtered.length)
            } else if (e.key === 'ArrowUp') {
              if (!open) {
                setOpen(true)
                return
              }
              if (filtered.length === 0) return
              e.preventDefault()
              setHighlightIdx((prev) => (prev <= 0 ? filtered.length - 1 : prev - 1))
            } else if (e.key === 'Enter' && open && highlightIdx >= 0 && filtered[highlightIdx]) {
              e.preventDefault()
              selectOption(filtered[highlightIdx])
            } else if (e.key === 'Escape' && open) {
              e.preventDefault()
              setOpen(false)
              setHighlightIdx(-1)
            }
          }}
          className="w-full min-w-0 bg-transparent text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none"
        />
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={(e) => {
            e.preventDefault()
            if (open) {
              setOpen(false)
              setHighlightIdx(-1)
            } else {
              setHasTyped(false)
              setHighlightIdx(-1)
              setOpen(true)
              inputRef.current?.focus()
            }
          }}
          className="shrink-0 rounded p-0.5 text-zinc-400 transition hover:text-white"
        >
          <ChevronUp
            className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180 text-orange-400' : ''}`}
          />
        </button>
      </div>

      {open && filtered.length > 0 && (
        <div className="absolute bottom-full left-0 z-40 mb-1.5 max-h-60 w-full min-w-[210px] overflow-y-auto rounded-xl border border-zinc-700/80 bg-surface-elevated p-1 shadow-2xl shadow-black/80">
          {filtered.map((sp, idx) => {
            const isSelected = sp.toLowerCase() === value.trim().toLowerCase()
            const isHighlighted = idx === highlightIdx
            return (
              <button
                key={sp}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault()
                  selectOption(sp)
                }}
                onMouseEnter={() => setHighlightIdx(idx)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                  isSelected
                    ? 'bg-orange-500/20 font-medium text-orange-200'
                    : isHighlighted
                      ? 'bg-zinc-800/90 text-white'
                      : 'text-zinc-200 hover:bg-zinc-800/80 hover:text-white'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <SportIcon sport={sp} className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{sp}</span>
                </span>
                {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-orange-400" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
