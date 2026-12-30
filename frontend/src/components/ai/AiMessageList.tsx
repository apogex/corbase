import { memo, useMemo, useRef, type RefObject } from 'react'
import {
  CalendarCheck2,
  CalendarRange,
  Check,
  Copy,
  FileDown,
  KeyRound,
  Loader2,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Wrench,
} from 'lucide-react'
import type { AiSettingsResponse, ChatMessage } from '../../api/client'
import { useI18n } from '../../i18n/context'
import { translations, type Lang, type TranslationKey } from '../../i18n/translations'
import type { ResolvedQuickPrompt } from '../../utils/aiQuickPrompts'
import { formatDateRange, formatDurationHM, formatSessionsCount } from '../../utils/format'
import {
  enumeratePlanDays,
  extractTrainingPlanBlock,
  type ParsedTrainingPlan,
} from '../../utils/trainingPlanParser'
import { SportIcon } from '../SportIcon'
import { Alert, Button, FOCUS_RING_CLS } from '../ui'
import { SafeMarkdown } from '../ui/SafeMarkdown'

interface AiMessageRowProps {
  message: ChatMessage
  index: number
  isLast: boolean
  streaming: boolean
  isLatestDraft: boolean
  activeTool: string | null
  activeSessionId: string | null
  contextView: unknown
  isCopied: boolean
  isExported: boolean
  applyingPlanKey: string | null
  isPlanAppliedForPrefix: boolean
  planApplyErrorKey: string | null
  planApplyErrorMessage: string | null
  lang: Lang
  t: (key: TranslationKey) => string
  onCopyMessage: (idx: number, content: string) => void
  onExportMessage: (idx: number) => void
  onApplyPlan: (planKey: string, plan: ParsedTrainingPlan) => void
  onOpenPlan?: () => void
}

const AiMessageRow = memo(function AiMessageRow({
  message: m,
  index: i,
  isLast,
  streaming,
  isLatestDraft,
  activeTool,
  activeSessionId,
  contextView,
  isCopied,
  isExported,
  applyingPlanKey,
  isPlanAppliedForPrefix,
  planApplyErrorKey,
  planApplyErrorMessage,
  lang,
  t,
  onCopyMessage,
  onExportMessage,
  onApplyPlan,
  onOpenPlan,
}: AiMessageRowProps) {
  const isStreamingRow = isLast && streaming
  const isMsgDone = m.role === 'assistant' && Boolean(m.content) && !isStreamingRow

  const parsedPlan = useMemo(
    () =>
      m.role === 'assistant' ? extractTrainingPlanBlock(m.content, isStreamingRow) : null,
    [m.role, m.content, isStreamingRow],
  )

  const planDraft = parsedPlan?.planDraft ?? null
  const planMsgKey = `${activeSessionId ?? 'live'}:${i}:${planDraft?.week_start ?? ''}`
  const isPlanApplied = isPlanAppliedForPrefix
  const isApplyingPlan = applyingPlanKey === planMsgKey

  const { totalPlanMin, totalPlanTrimp, draftDays } = useMemo(() => {
    if (!planDraft) {
      return { totalPlanMin: 0, totalPlanTrimp: 0, draftDays: [] as string[] }
    }
    return {
      totalPlanMin: planDraft.sessions.reduce((acc, s) => acc + s.duration_min, 0),
      totalPlanTrimp: planDraft.sessions.reduce((acc, s) => acc + s.trimp, 0),
      draftDays: enumeratePlanDays(planDraft.week_start, planDraft.week_end),
    }
  }, [planDraft])

  const weekdayShort = translations[lang].journalWeekdaysShort
  const showPlanError = planApplyErrorKey !== null && planApplyErrorKey === planMsgKey && planApplyErrorMessage

  return (
    <div
      className={`group rounded-panel px-3.5 py-2.5 ${
        m.role === 'user'
          ? 'ml-6 bg-surface-canvas text-primary ring-1 ring-subtle'
          : 'bg-surface-card text-primary ring-1 ring-subtle'
      }`}
    >
      {m.tool_calls && m.tool_calls.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {m.tool_calls.map((tc, idx) => (
            <span
              key={idx}
              className="inline-flex items-center gap-1 rounded-control-sm bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] text-orange-300"
            >
              <Wrench className="h-2.5 w-2.5" />
              {tc.name}
            </span>
          ))}
        </div>
      )}
      {m.role === 'assistant' ? (
        <>
          <div className="prose-ai leading-relaxed">
            {m.content ? (
              <SafeMarkdown>{parsedPlan?.displayMarkdown ?? m.content}</SafeMarkdown>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-secondary">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {activeTool ? `${t('queryingTool')} ${activeTool}...` : t('analyzing')}
              </span>
            )}
          </div>
          {isStreamingRow && parsedPlan?.isStreamingPlan && (
            <div className="mt-2 inline-flex items-center gap-1.5 rounded-control border border-orange-500/30 bg-surface-canvas px-2.5 py-1 text-[11px] text-orange-300">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>{t('planPreparingAi')}</span>
            </div>
          )}
          {isMsgDone && planDraft && (
            <div className="mt-2.5 space-y-2 rounded-panel border border-orange-500/45 bg-surface-canvas p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-orange-400">
                    <CalendarRange className="h-3.5 w-3.5 shrink-0" />
                    <span>{formatDateRange(planDraft.week_start, planDraft.week_end, lang)}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] tabular-nums text-secondary">
                    {formatSessionsCount(planDraft.sessions.length, lang)} ·{' '}
                    {formatDurationHM(totalPlanMin, lang)} · {totalPlanTrimp} TRIMP
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant={!isPlanApplied && isLatestDraft ? 'primary' : 'secondary'}
                    size="sm"
                    disabled={isApplyingPlan}
                    onClick={() => onApplyPlan(planMsgKey, planDraft)}
                  >
                    {isApplyingPlan ? (
                      <>
                        <Loader2 className="h-3 w-3 animate-spin" />
                        <span>{t('planApplyingAiBtn')}</span>
                      </>
                    ) : isPlanApplied ? (
                      <>
                        <CalendarCheck2 className="h-3.5 w-3.5 text-emerald-400" />
                        <span>{t('planAppliedAiBtn')}</span>
                      </>
                    ) : (
                      <>
                        <Check
                          className={`h-3.5 w-3.5 ${isLatestDraft ? '' : 'text-orange-400'}`}
                        />
                        <span>{t('planApplyAiBtn')}</span>
                      </>
                    )}
                  </Button>
                  {isPlanApplied && onOpenPlan && contextView !== 'plan' && (
                    <Button type="button" variant="secondary" size="sm" onClick={onOpenPlan}>
                      {t('planOpenCalendarBtn')}
                    </Button>
                  )}
                </div>
              </div>

              {draftDays.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {draftDays.map((dIso) => {
                    const [yy, mm, dd] = dIso.split('-').map(Number)
                    const utc = new Date(Date.UTC(yy, mm - 1, dd))
                    const wdIdx = (utc.getUTCDay() + 6) % 7
                    const wdLbl = weekdayShort[wdIdx] ?? dIso.slice(8)
                    const items = planDraft.sessions.filter((s) => s.day === dIso)
                    if (items.length === 0) {
                      return (
                        <span
                          key={dIso}
                          className="inline-flex flex-auto items-center justify-center rounded-control-sm border border-subtle/80 bg-surface-card px-2 py-1 text-[11px] whitespace-nowrap text-muted"
                        >
                          {wdLbl}: {t('planRestShort')}
                        </span>
                      )
                    }
                    const summaryText = `${wdLbl}: ${items
                      .map((it) => `${it.sport} ${it.duration_min}${lang === 'ru' ? 'м' : 'm'}`)
                      .join(' + ')}`
                    return (
                      <span
                        key={dIso}
                        title={summaryText}
                        className="inline-flex min-w-0 max-w-full flex-auto items-center justify-center gap-1 rounded-control-sm border border-strong/80 bg-surface-card px-2 py-1 text-[11px] tabular-nums text-body"
                      >
                        <SportIcon sport={items[0].sport} className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">{summaryText}</span>
                      </span>
                    )
                  })}
                </div>
              )}

              {showPlanError && (
                <div className="text-[11px] text-rose-400">{planApplyErrorMessage}</div>
              )}
            </div>
          )}
          {isStreamingRow && m.content && activeTool && (
            <div className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-secondary">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>{`${t('queryingTool')} ${activeTool}...`}</span>
            </div>
          )}
          {isMsgDone && (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-subtle/60 pt-2">
              {m.usage ? (
                <span className="font-mono text-[11px] text-muted">
                  {m.usage.api_calls} req ·{' '}
                  {m.usage.input_tokens >= 1000
                    ? `${(m.usage.input_tokens / 1000).toFixed(1)}k`
                    : m.usage.input_tokens}{' '}
                  in ·{' '}
                  {m.usage.output_tokens >= 1000
                    ? `${(m.usage.output_tokens / 1000).toFixed(1)}k`
                    : m.usage.output_tokens}{' '}
                  out
                  {m.usage.thoughts_tokens && m.usage.thoughts_tokens > 0
                    ? ` · ${
                        m.usage.thoughts_tokens >= 1000
                          ? `${(m.usage.thoughts_tokens / 1000).toFixed(1)}k`
                          : m.usage.thoughts_tokens
                      } think`
                    : ''}
                </span>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => onExportMessage(i)}
                  title={t('aiExportObsidianHint')}
                >
                  {isExported ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      <span>{t('aiExportedMd')}</span>
                    </>
                  ) : (
                    <>
                      <FileDown className="h-3 w-3 text-orange-400" />
                      <span>{t('aiExportMd')}</span>
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => onCopyMessage(i, m.content)}
                >
                  {isCopied ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      <span>{t('aiCopied')}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>{t('aiCopy')}</span>
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="leading-relaxed">{m.content}</div>
      )}
    </div>
  )
})

interface AiMessageListProps {
  messages: ChatMessage[]
  activeSessionId: string | null
  contextView: unknown
  aiSettings: AiSettingsResponse | null
  isConfigured: boolean
  settingsOpen: boolean
  streaming: boolean
  activeTool: string | null
  quickPrompts: readonly ResolvedQuickPrompt[]
  copiedIdx: number | null
  exportedIdx: number | null
  applyingPlanKey: string | null
  appliedPlanKeys: Record<string, boolean>
  planApplyError: { key: string; message: string } | null
  endRef: RefObject<HTMLDivElement | null>
  scrollRef?: RefObject<HTMLDivElement | null>
  onScroll?: () => void
  onOpenSettings: () => void
  onCustomizePrompts?: () => void
  onOpenAddPrompt?: () => void
  onRestoreDefaultPrompts?: () => void
  onSendPrompt: (prompt: string) => void
  onCopyMessage: (idx: number, content: string) => void
  onExportMessage: (idx: number) => void
  onApplyPlan: (planKey: string, plan: ParsedTrainingPlan) => void
  onOpenPlan?: () => void
}

export const AiMessageList = memo(function AiMessageList({
  messages,
  activeSessionId,
  contextView,
  aiSettings,
  isConfigured,
  settingsOpen,
  streaming,
  activeTool,
  quickPrompts,
  copiedIdx,
  exportedIdx,
  applyingPlanKey,
  appliedPlanKeys,
  planApplyError,
  endRef,
  scrollRef,
  onScroll,
  onOpenSettings,
  onCustomizePrompts,
  onOpenAddPrompt,
  onRestoreDefaultPrompts,
  onSendPrompt,
  onCopyMessage,
  onExportMessage,
  onApplyPlan,
  onOpenPlan,
}: AiMessageListProps) {
  const { lang, t } = useI18n()
  const draftCheckCacheRef = useRef<WeakMap<ChatMessage, boolean>>(new WeakMap())

  const lastDraftIdx = useMemo(() => {
    const cache = draftCheckCacheRef.current
    for (let idx = messages.length - 1; idx >= 0; idx--) {
      const msg = messages[idx]
      if (msg.role !== 'assistant' || !msg.content.includes('```')) continue
      const isLastRow = idx === messages.length - 1
      if (isLastRow && streaming) continue
      let hasDraft = cache.get(msg)
      if (hasDraft === undefined) {
        hasDraft = Boolean(extractTrainingPlanBlock(msg.content, false)?.planDraft)
        cache.set(msg, hasDraft)
      }
      if (hasDraft) {
        return idx
      }
    }
    return -1
  }, [messages, streaming])

  const appliedByIdx = useMemo(() => {
    const prefix = `${activeSessionId ?? 'live'}:`
    const map = new Map<number, boolean>()
    for (const [key, val] of Object.entries(appliedPlanKeys)) {
      if (!val || !key.startsWith(prefix)) continue
      const rest = key.slice(prefix.length)
      const sep = rest.indexOf(':')
      if (sep <= 0) continue
      const idxNum = Number(rest.slice(0, sep))
      if (Number.isInteger(idxNum)) map.set(idxNum, true)
    }
    return map
  }, [activeSessionId, appliedPlanKeys])

  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      className="flex-1 space-y-3 overflow-y-auto p-3.5 text-xs"
    >
      {messages.length === 0 ? (
        <div className="space-y-3">
          {aiSettings && !isConfigured && !settingsOpen && (
            <Alert
              tone="caution"
              icon={<KeyRound className="h-3.5 w-3.5 text-amber-300" />}
              title={t('aiNotConfiguredTitle')}
              className="p-3"
            >
              <p className="text-[11px] leading-relaxed text-amber-200">
                {t('aiNotConfiguredDesc')}
              </p>
              <Button
                variant="secondary"
                size="sm"
                onClick={onOpenSettings}
                className="mt-2"
              >
                {t('aiConfigureNow')}
              </Button>
            </Alert>
          )}

          {contextView === 'sync' ? (
            <div className="rounded-panel border border-subtle/80 bg-surface-panel/50 p-3 text-[11px] leading-relaxed text-secondary">
              {t('aiSyncEmptyHint')}
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
                  {t('quickPrompts')}
                </span>
                {onCustomizePrompts && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={onCustomizePrompts}
                  >
                    <SlidersHorizontal className="h-3 w-3" />
                    <span>{t('aiPromptsEditBtn')}</span>
                  </Button>
                )}
              </div>
              {quickPrompts.length === 0 ? (
                <div className="rounded-panel border border-subtle/80 bg-surface-panel/40 px-3 py-3 text-center">
                  <p className="text-[11px] text-secondary">{t('aiPromptsEmptyState')}</p>
                  <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5">
                    {onRestoreDefaultPrompts && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={onRestoreDefaultPrompts}
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>{t('aiPromptsShowHiddenBtn')}</span>
                      </Button>
                    )}
                    {onOpenAddPrompt && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={onOpenAddPrompt}
                      >
                        <Plus className="h-3 w-3" />
                        <span>{t('aiPromptsAddBtn')}</span>
                      </Button>
                    )}
                  </div>
                </div>
              ) : (
                quickPrompts.map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    disabled={!isConfigured}
                    title={q.prompt}
                    onClick={() => onSendPrompt(q.prompt)}
                    className={`w-full rounded-control border border-subtle/80 bg-surface-panel/40 px-3 py-2 text-left transition hover:border-strong hover:bg-surface-subtle/70 hover:text-primary disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-subtle/80 disabled:hover:bg-surface-panel/40 ${FOCUS_RING_CLS}`}
                  >
                    <div className="truncate text-xs font-medium text-primary">{q.title}</div>
                    <div className="mt-0.5 truncate text-[11px] text-secondary">{q.prompt}</div>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      ) : (
        messages.map((m, i) => {
          const isLast = i === messages.length - 1
          const rowPrefix = `${activeSessionId ?? 'live'}:${i}:`
          const rowApplyingKey =
            applyingPlanKey && applyingPlanKey.startsWith(rowPrefix) ? applyingPlanKey : null
          const rowError =
            planApplyError && planApplyError.key.startsWith(rowPrefix) ? planApplyError : null

          return (
            <AiMessageRow
              key={i}
              message={m}
              index={i}
              isLast={isLast}
              streaming={streaming}
              isLatestDraft={i === lastDraftIdx}
              activeTool={isLast ? activeTool : null}
              activeSessionId={activeSessionId}
              contextView={contextView}
              isCopied={copiedIdx === i}
              isExported={exportedIdx === i}
              applyingPlanKey={rowApplyingKey}
              isPlanAppliedForPrefix={Boolean(appliedByIdx.get(i))}
              planApplyErrorKey={rowError?.key ?? null}
              planApplyErrorMessage={rowError?.message ?? null}
              lang={lang}
              t={t}
              onCopyMessage={onCopyMessage}
              onExportMessage={onExportMessage}
              onApplyPlan={onApplyPlan}
              onOpenPlan={onOpenPlan}
            />
          )
        })
      )}
      <div ref={endRef} />
    </div>
  )
})
