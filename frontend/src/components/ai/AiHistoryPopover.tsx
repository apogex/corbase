import type { RefObject } from 'react'
import { Trash2 } from 'lucide-react'
import type { ChatSession } from '../../api/client'
import { useI18n } from '../../i18n/context'
import { formatDateTime } from '../../utils/format'

interface AiHistoryPopoverProps {
  historyRef: RefObject<HTMLDivElement | null>
  sessions: ChatSession[]
  activeSessionId: string | null
  onSelectSession: (id: string) => void
  onRemoveSession: (id: string) => void
  onClearAll: () => void
}

export function AiHistoryPopover({
  historyRef,
  sessions,
  activeSessionId,
  onSelectSession,
  onRemoveSession,
  onClearAll,
}: AiHistoryPopoverProps) {
  const { lang, t } = useI18n()

  return (
    <div
      ref={historyRef}
      className="absolute top-14 right-3 left-3 z-30 rounded-xl border border-strong/80 bg-surface-elevated p-2.5 shadow-2xl"
    >
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <span className="text-[11px] font-semibold text-body">
          {t('aiHistory')}{' '}
          <span className="font-normal text-muted">({sessions.length})</span>
        </span>
        {sessions.length > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="rounded px-1.5 py-0.5 text-[11px] text-rose-300 transition hover:bg-rose-500/15 hover:text-rose-200"
          >
            {t('aiClearAllHistory')}
          </button>
        )}
      </div>
      {sessions.length === 0 ? (
        <div className="py-4 text-center text-[11px] text-muted">{t('aiNoHistory')}</div>
      ) : (
        <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
          {sessions.map((s) => (
            <div
              key={s.id}
              className={`group flex items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition ${
                activeSessionId === s.id
                  ? 'border border-orange-500/40 bg-orange-500/20 text-orange-100'
                  : 'border border-transparent bg-surface-panel/60 text-body-muted hover:bg-surface-subtle/80 hover:text-primary'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectSession(s.id)}
                className="min-w-0 flex-1 text-left"
                title={s.title}
              >
                <div className="line-clamp-2 text-[11.5px] leading-snug font-medium">
                  {s.title}
                </div>
                <div className="mt-0.5 text-[11px] text-muted">
                  {formatDateTime(s.updated_at, lang)}
                </div>
              </button>
              <button
                type="button"
                onClick={() => onRemoveSession(s.id)}
                className="mt-0.5 shrink-0 rounded p-1 text-muted opacity-0 transition group-hover:opacity-100 hover:bg-surface-subtle hover:text-rose-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
