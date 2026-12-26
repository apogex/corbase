import type { RefObject } from 'react'
import {
  Bot,
  CalendarCheck2,
  CalendarRange,
  Check,
  Copy,
  FileDown,
  KeyRound,
  Loader2,
  Wrench,
} from 'lucide-react'
import type { AiSettingsResponse, ChatMessage } from '../../api/client'
import { useI18n } from '../../i18n/context'
import { translations } from '../../i18n/translations'
import { formatDateRange, formatDurationHM } from '../../utils/format'
import {
  enumeratePlanDays,
  extractTrainingPlanBlock,
  type ParsedTrainingPlan,
} from '../../utils/trainingPlanParser'
import { SportIcon } from '../SportIcon'
import { Alert, Button } from '../ui'
import { SafeMarkdown } from '../ui/SafeMarkdown'

interface AiMessageListProps {
  messages: ChatMessage[]
  activeSessionId: string | null
  contextView: unknown
  aiSettings: AiSettingsResponse | null
  isConfigured: boolean
  settingsOpen: boolean
  streaming: boolean
  activeTool: string | null
  quickPrompts: readonly string[]
  copiedIdx: number | null
  exportedIdx: number | null
  applyingPlanKey: string | null
  appliedPlanKeys: Record<string, boolean>
  planApplyError: { key: string; message: string } | null
  endRef: RefObject<HTMLDivElement | null>
  onOpenSettings: () => void
  onSendPrompt: (prompt: string) => void
  onCopyMessage: (idx: number, content: string) => void
  onExportMessage: (idx: number) => void
  onApplyPlan: (planKey: string, plan: ParsedTrainingPlan) => void
  onOpenPlan?: () => void
}

export function AiMessageList({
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
  onOpenSettings,
  onSendPrompt,
  onCopyMessage,
  onExportMessage,
  onApplyPlan,
  onOpenPlan,
}: AiMessageListProps) {
  const { lang, t } = useI18n()

  return (
    <div className="flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
      {messages.length === 0 ? (
        <div className="space-y-3">
          {aiSettings && !isConfigured && !settingsOpen && (
            <Alert
              tone="caution"
              icon={<KeyRound className="h-3.5 w-3.5 text-amber-300" />}
              title={t('aiNotConfiguredTitle')}
              className="p-3"
            >
              <p className="text-[11px] leading-relaxed text-amber-200/80">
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

          <div className="rounded-xl border border-subtle bg-surface-panel/50 p-3 text-body-muted">
            <div className="mb-1 flex items-center gap-1.5 font-medium text-primary">
              <Bot className="h-3.5 w-3.5 text-orange-400" />
              <span>{t('aiIntroTitle')}</span>
            </div>
            <p className="text-[11.5px] leading-relaxed text-secondary">{t('aiIntroDesc')}</p>
          </div>
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted">
              {t('quickPrompts')}
            </div>
            {quickPrompts.map((q) => (
              <button
                key={q}
                onClick={() => onSendPrompt(q)}
                className="w-full rounded-lg border border-subtle/80 bg-surface-panel/40 px-3 py-2 text-left text-[11.5px] text-body-muted transition hover:border-orange-500/40 hover:bg-surface-subtle/70 hover:text-primary"
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      ) : (
        messages.map((m, i) => {
          const isLast = i === messages.length - 1
          const isMsgDone = m.role === 'assistant' && Boolean(m.content) && (!streaming || !isLast)
          const parsedPlan =
            m.role === 'assistant'
              ? extractTrainingPlanBlock(m.content, isLast && streaming)
              : null
          const planDraft = parsedPlan?.planDraft ?? null
          const planMsgKey = `${activeSessionId ?? 'live'}:${i}:${planDraft?.week_start ?? ''}`
          const isPlanApplied = Boolean(appliedPlanKeys[planMsgKey])
          const isApplyingPlan = applyingPlanKey === planMsgKey
          const totalPlanMin = planDraft
            ? planDraft.sessions.reduce((acc, s) => acc + s.duration_min, 0)
            : 0
          const totalPlanTrimp = planDraft
            ? planDraft.sessions.reduce((acc, s) => acc + s.trimp, 0)
            : 0
          const draftDays = planDraft
            ? enumeratePlanDays(planDraft.week_start, planDraft.week_end)
            : []
          const weekdayShort = translations[lang].journalWeekdaysShort

          return (
            <div
              key={i}
              className={`group rounded-xl px-3.5 py-2.5 ${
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
                      className="inline-flex items-center gap-1 rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] text-orange-300"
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
                      <SafeMarkdown>
                        {parsedPlan?.displayMarkdown ?? m.content}
                      </SafeMarkdown>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-secondary">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        {activeTool ? `${t('queryingTool')} ${activeTool}...` : t('analyzing')}
                      </span>
                    )}
                  </div>
                  {isLast && streaming && parsedPlan?.isStreamingPlan && (
                    <div className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-orange-500/30 bg-surface-canvas px-2.5 py-1 text-[11px] text-orange-300">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      <span>{t('planPreparingAi')}</span>
                    </div>
                  )}
                  {isMsgDone && planDraft && (
                    <div className="mt-2.5 space-y-2 rounded-xl border border-orange-500/45 bg-surface-canvas p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-orange-400">
                            <CalendarRange className="h-3.5 w-3.5 shrink-0" />
                            <span>{formatDateRange(planDraft.week_start, planDraft.week_end, lang)}</span>
                          </div>
                          <div className="mt-0.5 text-[11px] tabular-nums text-secondary">
                            {planDraft.sessions.length} {t('planSessionsUnit')} ·{' '}
                            {formatDurationHM(totalPlanMin, lang)} · {totalPlanTrimp} TRIMP
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isApplyingPlan}
                            onClick={() => onApplyPlan(planMsgKey, planDraft)}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] transition disabled:opacity-60 ${
                              isPlanApplied
                                ? 'border border-emerald-500/45 bg-surface-card font-medium text-emerald-400 hover:border-emerald-400'
                                : 'bg-orange-500 font-semibold text-black hover:bg-orange-400'
                            }`}
                          >
                            {isApplyingPlan ? (
                              <>
                                <Loader2 className="h-3 w-3 animate-spin" />
                                <span>{t('planApplyingAiBtn')}</span>
                              </>
                            ) : isPlanApplied ? (
                              <>
                                <CalendarCheck2 className="h-3.5 w-3.5" />
                                <span>{t('planAppliedAiBtn')}</span>
                              </>
                            ) : (
                              <>
                                <Check className="h-3.5 w-3.5" />
                                <span>{t('planApplyAiBtn')}</span>
                              </>
                            )}
                          </button>
                          {isPlanApplied && onOpenPlan && contextView !== 'plan' && (
                            <button
                              type="button"
                              onClick={onOpenPlan}
                              className="rounded-lg border border-strong bg-surface-card px-2 py-1 text-[11px] font-medium text-body transition hover:border-orange-500/50 hover:text-primary"
                            >
                              {t('planOpenCalendarBtn')}
                            </button>
                          )}
                        </div>
                      </div>

                      {draftDays.length > 0 && (
                        <div className="flex flex-wrap gap-1">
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
                                  className="rounded border border-subtle/80 bg-surface-card px-1.5 py-0.5 text-[11px] text-muted"
                                >
                                  {wdLbl}: {t('planRestShort')}
                                </span>
                              )
                            }
                            return (
                              <span
                                key={dIso}
                                className="inline-flex items-center gap-1 rounded border border-strong/80 bg-surface-card px-1.5 py-0.5 text-[11px] text-body"
                              >
                                <SportIcon sport={items[0].sport} className="h-2.5 w-2.5 shrink-0" />
                                <span>
                                  {wdLbl}:{' '}
                                  {items
                                    .map((it) => `${it.sport} ${it.duration_min}${lang === 'ru' ? 'м' : 'm'}`)
                                    .join(' + ')}
                                </span>
                              </span>
                            )
                          })}
                        </div>
                      )}

                      {planApplyError && planApplyError.key === planMsgKey && (
                        <div className="text-[11px] text-rose-400">{planApplyError.message}</div>
                      )}
                    </div>
                  )}
                  {isLast && streaming && m.content && activeTool && (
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
                        <button
                          type="button"
                          onClick={() => onExportMessage(i)}
                          title={t('aiExportObsidianHint')}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition ${
                            exportedIdx === i
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                              : 'border-subtle bg-surface-canvas/60 text-body-muted hover:border-orange-500/40 hover:bg-surface-subtle hover:text-primary'
                          }`}
                        >
                          {exportedIdx === i ? (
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
                        </button>
                        <button
                          type="button"
                          onClick={() => onCopyMessage(i, m.content)}
                          className="inline-flex items-center gap-1 rounded-md border border-subtle bg-surface-canvas/60 px-2 py-0.5 text-[11px] text-body-muted transition hover:border-strong hover:bg-surface-subtle hover:text-primary"
                        >
                          {copiedIdx === i ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-400" />
                              <span className="text-emerald-400">{t('aiCopied')}</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>{t('aiCopy')}</span>
                            </>
                          )}
                        </button>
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
      )}
      <div ref={endRef} />
    </div>
  )
}
