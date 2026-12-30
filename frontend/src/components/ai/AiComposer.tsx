import type { RefObject } from 'react'
import { Check, ChevronUp, Cloud, Cpu, Send, Settings, Square } from 'lucide-react'
import type { AiModelOption, AiProviderId } from '../../api/client'
import { useI18n } from '../../i18n/context'
import type { GroupedSwitcherSection } from '../../utils/aiProviders'
import { Button, FOCUS_RING_CLS } from '../ui'

interface AiComposerProps {
  input: string
  onInputChange: (val: string) => void
  onSubmit: () => void
  streaming: boolean
  onStopStreaming: () => void
  placeholder?: string
  inputRef: RefObject<HTMLTextAreaElement | null>
  modelMenuRef: RefObject<HTMLDivElement | null>
  modelMenuOpen: boolean
  onToggleModelMenu: () => void
  onCloseModelMenu: () => void
  activeProvider: AiProviderId
  selectedModel: string
  modelById: Map<string, AiModelOption>
  groupedSections: GroupedSwitcherSection[]
  onSelectProviderModel: (provider: AiProviderId, modelId: string) => void
  onOpenManageProviders: () => void
}

export function AiComposer({
  input,
  onInputChange,
  onSubmit,
  streaming,
  onStopStreaming,
  placeholder,
  inputRef,
  modelMenuRef,
  modelMenuOpen,
  onToggleModelMenu,
  onCloseModelMenu,
  activeProvider,
  selectedModel,
  modelById,
  groupedSections,
  onSelectProviderModel,
  onOpenManageProviders,
}: AiComposerProps) {
  const { t } = useI18n()

  const activeIsLocal =
    groupedSections.find((s) => s.provider === activeProvider)?.privacyMode === 'local' ||
    activeProvider === 'ollama'

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
      className="border-t border-subtle/80 p-3"
    >
      <div className="rounded-panel border border-subtle bg-surface-panel/80 p-2.5 transition-colors focus-within:border-focus">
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
          placeholder={placeholder ?? t('aiPlaceholder')}
          className="block w-full min-w-0 resize-none overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-words bg-transparent text-xs leading-relaxed text-primary placeholder-muted focus:outline-none"
        />

        <div className="relative mt-2 flex items-center justify-between gap-2 border-t border-subtle/70 pt-2">
          <div ref={modelMenuRef} className="min-w-0 flex-1">
            <button
              type="button"
              disabled={streaming}
              onClick={onToggleModelMenu}
              aria-label={t('aiModelLabel')}
              aria-expanded={modelMenuOpen}
              className={`flex h-7 max-w-[min(225px,100%)] items-center gap-1.5 rounded-control border border-subtle bg-surface-canvas/70 px-2.5 text-[11px] font-medium text-body-muted transition hover:border-strong hover:text-primary disabled:opacity-50 ${FOCUS_RING_CLS}`}
            >
              {activeIsLocal ? (
                <Cpu className="h-3 w-3 shrink-0 text-sky-400" />
              ) : (
                <Cloud className="h-3 w-3 shrink-0 text-emerald-400" />
              )}
              <span className="truncate">
                {modelById.get(selectedModel)?.label ?? (selectedModel || t('aiModelLabel'))}
              </span>
              <ChevronUp
                className={`h-3 w-3 shrink-0 text-secondary transition-transform ${
                  modelMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {modelMenuOpen && (
              <div className="absolute bottom-full left-0 z-30 mb-1.5 max-h-72 w-[min(16rem,calc(100vw-3rem))] max-w-full overflow-y-auto rounded-panel border border-strong/80 bg-surface-elevated p-1.5 shadow-2xl">
                {groupedSections.map((sec, sIdx) => (
                  <div key={sec.provider}>
                    {sIdx > 0 && <div className="my-1 border-t border-subtle/80" />}
                    <div className="px-2 py-1 text-[11px] font-medium text-muted">
                      {sec.title}
                    </div>
                    {sec.models.map((m) => {
                      const active = sec.provider === activeProvider && m.id === selectedModel
                      return (
                        <button
                          key={`${sec.provider}:${m.id}`}
                          type="button"
                          onClick={() => {
                            onCloseModelMenu()
                            onSelectProviderModel(sec.provider, m.id)
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-control border px-2 py-1.5 text-left text-xs transition ${FOCUS_RING_CLS} ${
                            active
                              ? 'border-focus/80 bg-[var(--color-segment-thumb)] font-medium text-primary shadow-[var(--shadow-segment-thumb)]'
                              : 'border-transparent text-body-muted hover:bg-surface-subtle/80 hover:text-primary'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            {sec.privacyMode === 'local' ? (
                              <Cpu className="h-3 w-3 shrink-0 text-sky-400" />
                            ) : (
                              <Cloud className="h-3 w-3 shrink-0 text-emerald-400" />
                            )}
                            <span className="truncate">{m.label}</span>
                          </span>
                          {active && <Check className="h-3.5 w-3.5 shrink-0 text-orange-400" />}
                        </button>
                      )
                    })}
                  </div>
                ))}

                {groupedSections.length > 0 && <div className="my-1 border-t border-subtle/80" />}
                <button
                  type="button"
                  onClick={() => {
                    onCloseModelMenu()
                    onOpenManageProviders()
                  }}
                  className={`flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-left text-xs font-medium text-secondary transition hover:bg-surface-subtle/80 hover:text-primary ${FOCUS_RING_CLS}`}
                >
                  <Settings className="h-3.5 w-3.5 shrink-0" />
                  <span>{t('aiManageProvidersBtn')}</span>
                </button>
              </div>
            )}
          </div>

          {streaming ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              iconOnly
              onClick={onStopStreaming}
              title={t('aiStop')}
              aria-label={t('aiStop')}
            >
              <Square className="h-3 w-3 fill-current" />
            </Button>
          ) : (
            <Button
              type="submit"
              variant="primary"
              size="sm"
              iconOnly
              disabled={!input.trim()}
              title={t('aiSend')}
              aria-label={t('aiSend')}
            >
              <Send className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>
      <p className="mt-1.5 text-[11px] leading-snug text-muted">
        {t('medicalDisclaimerCompact')}
      </p>
    </form>
  )
}
