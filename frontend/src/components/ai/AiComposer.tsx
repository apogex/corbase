import type { RefObject } from 'react'
import { Check, ChevronUp, Send, Square } from 'lucide-react'
import type { AiModelOption } from '../../api/client'
import { useI18n } from '../../i18n/context'

interface AiComposerProps {
  input: string
  onInputChange: (val: string) => void
  onSubmit: () => void
  streaming: boolean
  onStopStreaming: () => void
  inputRef: RefObject<HTMLTextAreaElement | null>
  modelMenuRef: RefObject<HTMLDivElement | null>
  modelMenuOpen: boolean
  onToggleModelMenu: () => void
  onCloseModelMenu: () => void
  selectedModel: string
  modelById: Map<string, AiModelOption>
  dropdownModels: AiModelOption[]
  hasCustomSelected: boolean
  onSelectModel: (modelId: string) => void
}

export function AiComposer({
  input,
  onInputChange,
  onSubmit,
  streaming,
  onStopStreaming,
  inputRef,
  modelMenuRef,
  modelMenuOpen,
  onToggleModelMenu,
  onCloseModelMenu,
  selectedModel,
  modelById,
  dropdownModels,
  hasCustomSelected,
  onSelectModel,
}: AiComposerProps) {
  const { t } = useI18n()

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
      className="border-t border-subtle/80 p-3"
    >
      <div className="rounded-xl border border-subtle bg-surface-panel/80 p-2.5 transition-colors focus-within:border-focus">
        <textarea
          ref={inputRef}
          rows={5}
          wrap="soft"
          value={input}
          onChange={(e) => onInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              onSubmit()
            }
          }}
          placeholder={t('aiPlaceholder')}
          className="block w-full min-w-0 resize-none overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-words bg-transparent text-xs leading-relaxed text-primary placeholder-muted focus:outline-none"
        />

        <div className="mt-2 flex items-center justify-between gap-2 border-t border-subtle/70 pt-2">
          <div ref={modelMenuRef} className="relative min-w-0">
            <button
              type="button"
              disabled={streaming}
              onClick={onToggleModelMenu}
              aria-label={t('aiModelLabel')}
              aria-expanded={modelMenuOpen}
              className="flex max-w-[210px] items-center gap-1.5 rounded-lg border border-subtle bg-surface-canvas/70 px-2.5 py-1 text-[11px] font-medium text-body-muted transition hover:border-strong hover:text-primary disabled:opacity-50"
            >
              <span className="truncate">
                {modelById.get(selectedModel)?.label ?? selectedModel}
              </span>
              <ChevronUp
                className={`h-3 w-3 shrink-0 text-secondary transition-transform ${
                  modelMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {modelMenuOpen && (
              <div className="absolute bottom-full left-0 z-30 mb-1.5 max-h-64 w-60 overflow-y-auto rounded-xl border border-strong/80 bg-surface-elevated p-1 shadow-2xl">
                {dropdownModels.map((m) => {
                  const active = m.id === selectedModel
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        onCloseModelMenu()
                        onSelectModel(m.id)
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] transition ${
                        active
                          ? 'bg-orange-500/20 font-medium text-orange-200'
                          : 'text-body-muted hover:bg-surface-subtle/80 hover:text-primary'
                      }`}
                    >
                      <span className="truncate">{m.label}</span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0 text-orange-300" />}
                    </button>
                  )
                })}
                {hasCustomSelected && (
                  <button
                    type="button"
                    onClick={() => {
                      onCloseModelMenu()
                      onSelectModel(selectedModel)
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg bg-orange-500/20 px-2.5 py-1.5 text-left text-[11.5px] font-medium text-orange-200"
                  >
                    <span className="truncate">{selectedModel}</span>
                    <Check className="h-3.5 w-3.5 shrink-0 text-orange-300" />
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {streaming ? (
              <button
                type="button"
                onClick={onStopStreaming}
                title={t('aiStop')}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-rose-600/80 text-[#ffffff] transition hover:bg-rose-500"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-orange-500 text-black transition hover:bg-orange-400 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
      <p className="mt-1.5 text-[11px] leading-snug text-muted">
        {t('medicalDisclaimerCompact')}
      </p>
    </form>
  )
}
