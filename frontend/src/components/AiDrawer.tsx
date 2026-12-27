import { memo, useEffect, useRef, useState, type MouseEvent } from 'react'
import {
  Check,
  FileDown,
  History,
  Loader2,
  Plus,
  Settings,
  Sparkles,
  X,
} from 'lucide-react'
import {
  api,
  type AiModelOption,
  type AiPrivacyMode,
  type AiProviderId,
  type AiSettingsResponse,
  type ChatMessage,
  type ChatSession,
  type SummaryResponse,
} from '../api/client'
import { useI18n } from '../i18n/context'
import { useUnits } from '../units/context'
import { translations } from '../i18n/translations'
import { buildGroupedModelOptions, shouldWarnLocalToCloudSwitch } from '../utils/aiProviders'
import {
  clearOllamaPullFeedback,
  getOllamaPullSnapshot,
  subscribeOllamaPull,
  type OllamaPullSnapshot,
} from '../utils/ollamaPullStore'
import { buildObsidianNote, downloadMarkdownFile } from '../utils/obsidianExport'
import type { ParsedTrainingPlan } from '../utils/trainingPlanParser'
import { AiComposer } from './ai/AiComposer'
import { AiHistoryPopover } from './ai/AiHistoryPopover'
import { AiMessageList } from './ai/AiMessageList'
import { AiSettingsModal } from './ai/AiSettingsModal'
import { Alert, Badge, Button, FOCUS_RING_CLS } from './ui'

interface AiDrawerProps {
  open: boolean
  onClose: () => void
  summary?: SummaryResponse | null
  context: Record<string, unknown>
  pendingPrompt: string | null
  onClearPendingPrompt: () => void
  onPlanApplied?: (weekStart?: string) => void
  onOpenPlan?: () => void
  width: number
  resizing: boolean
  onResizeStart: (e: MouseEvent<HTMLDivElement>) => void
  onResizeReset: () => void
}

const FALLBACK_MODELS: AiModelOption[] = [
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', tier: 'flash' },
  { id: 'gemini-3.7-flash', label: 'Gemini 3.7 Flash', tier: 'flash' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', tier: 'lite' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', tier: 'flash' },
]

const StreamElapsedTimer = memo(function StreamElapsedTimer() {
  const [elapsedSec, setElapsedSec] = useState(0)

  useEffect(() => {
    const startedAt = Date.now()
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000))
    }, 500)
    return () => window.clearInterval(id)
  }, [])

  return <span className="shrink-0 font-mono tabular-nums text-muted">{elapsedSec}s</span>
})

export function AiDrawer({
  open,
  onClose,
  summary,
  context,
  pendingPrompt,
  onClearPendingPrompt,
  onPlanApplied,
  onOpenPlan,
  width,
  resizing,
  onResizeStart,
  onResizeReset,
}: AiDrawerProps) {
  const { lang, t } = useI18n()
  const { units } = useUnits()
  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamPhase, setStreamPhase] = useState<string | null>(null)
  const [activeTool, setActiveTool] = useState<string | null>(null)
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null)
  const [exportedIdx, setExportedIdx] = useState<number | null>(null)
  const [exportedChat, setExportedChat] = useState(false)
  const [applyingPlanKey, setApplyingPlanKey] = useState<string | null>(null)
  const [appliedPlanKeys, setAppliedPlanKeys] = useState<Record<string, boolean>>({})
  const [planApplyError, setPlanApplyError] = useState<{ key: string; message: string } | null>(null)

  const [aiSettings, setAiSettings] = useState<AiSettingsResponse | null>(null)
  const [liveModels, setLiveModels] = useState<AiModelOption[] | null>(null)
  const [ollamaInstalledModels, setOllamaInstalledModels] = useState<AiModelOption[] | null>(null)
  const [ollamaReachable, setOllamaReachable] = useState<boolean | null>(null)
  const [activeProvider, setActiveProvider] = useState<AiProviderId>('gemini')
  const [selectedModel, setSelectedModel] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [pullSnap, setPullSnap] = useState<OllamaPullSnapshot>(() => getOllamaPullSnapshot())
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [sessionHadLocalAssistant, setSessionHadLocalAssistant] = useState(false)

  const endRef = useRef<HTMLDivElement | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const modelMenuRef = useRef<HTMLDivElement | null>(null)
  const historyRef = useRef<HTMLDivElement | null>(null)
  const historyBtnRef = useRef<HTMLButtonElement | null>(null)
  const focusTimerRef = useRef<number | null>(null)
  const copiedTimerRef = useRef<number | null>(null)
  const exportedTimerRef = useRef<number | null>(null)
  const exportedChatTimerRef = useRef<number | null>(null)
  const deltaRafRef = useRef<number | null>(null)
  const pendingDeltaRef = useRef('')

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
      if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current)
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
      if (exportedTimerRef.current !== null) window.clearTimeout(exportedTimerRef.current)
      if (exportedChatTimerRef.current !== null) window.clearTimeout(exportedChatTimerRef.current)
      if (deltaRafRef.current !== null) window.cancelAnimationFrame(deltaRafRef.current)
      pendingDeltaRef.current = ''
    }
  }, [])

  const refreshSessions = async () => {
    try {
      const res = await api.listSessions()
      setSessions(res.sessions)
    } catch {
      // ignore on boot
    }
  }

  const refreshOllamaInstalled = async (currentActiveProvider?: AiProviderId, currentModel?: string) => {
    try {
      const res = await api.listAiModels(false, 'ollama')
      const reachable = Boolean(res.reachable)
      const installed = reachable ? res.models : []
      setOllamaReachable(reachable)
      setOllamaInstalledModels(installed)
      if (
        currentActiveProvider === 'ollama' &&
        installed.length > 0 &&
        currentModel &&
        !installed.some((m) => m.id === currentModel)
      ) {
        setSelectedModel(installed[0].id)
      }
    } catch {
      setOllamaReachable(false)
      setOllamaInstalledModels([])
    }
  }

  const refreshModels = async (provider?: AiProviderId, force = false) => {
    try {
      const res = await api.listAiModels(force, provider)
      setLiveModels(res.models)
      if (provider === 'ollama') {
        const reachable = Boolean(res.reachable)
        setOllamaReachable(reachable)
        setOllamaInstalledModels(reachable ? res.models : [])
      } else if (provider === 'gemini' && res.source === 'live' && res.models.length > 0) {
        const preferred = res.default_enabled?.[0] ?? res.models[0].id
        setSelectedModel((prev) =>
          !prev || !res.models.some((m) => m.id === prev) ? preferred : prev,
        )
      }
    } catch {
      if (provider === 'ollama') {
        setOllamaReachable(false)
        setOllamaInstalledModels([])
      }
    }
  }

  const applySettingsState = (res: AiSettingsResponse) => {
    setAiSettings(res)
    const pid = res.active_provider ?? 'gemini'
    setActiveProvider(pid)
    setSelectedModel(res.model)
    if (res.configured) {
      void refreshModels(pid, false)
    } else {
      setLiveModels(null)
    }
    if (pid !== 'ollama') {
      void refreshOllamaInstalled(pid, res.model)
    }
  }

  const refreshAiSettings = async () => {
    try {
      const res = await api.getAiSettings()
      applySettingsState(res)
    } catch {
      // ignore transient error
    }
  }

  useEffect(() => {
    setPullSnap(getOllamaPullSnapshot())
    return subscribeOllamaPull((next) => setPullSnap(next))
  }, [])

  useEffect(() => {
    if (!pullSnap.completedModel || settingsOpen) return
    clearOllamaPullFeedback()
    void refreshAiSettings()
  }, [pullSnap.completedModel, settingsOpen])

  useEffect(() => {
    if (open) {
      void refreshSessions()
      void refreshAiSettings()
    }
  }, [open])

  useEffect(() => {
    if (!open || (!modelMenuOpen && !historyOpen)) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        if (modelMenuOpen) setModelMenuOpen(false)
        else if (historyOpen) setHistoryOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, modelMenuOpen, historyOpen])

  useEffect(() => {
    if (!modelMenuOpen) return
    const onMouseDown = (e: globalThis.MouseEvent) => {
      if (modelMenuRef.current && !modelMenuRef.current.contains(e.target as Node)) {
        setModelMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', onMouseDown)
    return () => window.removeEventListener('mousedown', onMouseDown)
  }, [modelMenuOpen])

  useEffect(() => {
    if (!historyOpen) return
    const onMouseDown = (e: globalThis.MouseEvent) => {
      const target = e.target as Node
      if (
        historyRef.current &&
        !historyRef.current.contains(target) &&
        !historyBtnRef.current?.contains(target)
      ) {
        setHistoryOpen(false)
      }
    }
    window.addEventListener('mousedown', onMouseDown)
    return () => window.removeEventListener('mousedown', onMouseDown)
  }, [historyOpen])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, streaming, activeTool])

  useEffect(() => {
    if (open && pendingPrompt && aiSettings) {
      const p = pendingPrompt
      onClearPendingPrompt()
      void sendMessage(p)
    }
  }, [open, pendingPrompt, aiSettings])

  const loadSession = async (id: string) => {
    const res = await api.getSession(id)
    setActiveSessionId(id)
    setMessages(res.messages)
    setSessionHadLocalAssistant(false)
    setHistoryOpen(false)
  }

  const startNewChat = () => {
    if (streaming) stopStreaming()
    setHistoryOpen(false)
    setActiveSessionId(null)
    setMessages([])
    setSessionHadLocalAssistant(false)
    if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current)
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null
      inputRef.current?.focus()
    }, 0)
  }

  const clearAllSessions = async () => {
    await api.deleteAllSessions()
    setSessions([])
    startNewChat()
  }

  const removeSession = async (id: string) => {
    await api.deleteSession(id)
    if (activeSessionId === id) startNewChat()
    await refreshSessions()
  }

  const stopStreaming = () => {
    abortControllerRef.current?.abort()
  }

  const copyMessage = async (idx: number, content: string) => {
    try {
      await navigator.clipboard.writeText(content)
      setCopiedIdx(idx)
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null
        setCopiedIdx((prev) => (prev === idx ? null : prev))
      }, 1500)
    } catch {
      // ignore clipboard errors
    }
  }

  const exportMessageToObsidian = (idx: number) => {
    const { filename, content } = buildObsidianNote({
      mode: 'message',
      messages,
      targetIndex: idx,
      summary,
      model: selectedModel,
      lang,
      units,
    })
    downloadMarkdownFile(filename, content)
    setExportedIdx(idx)
    if (exportedTimerRef.current !== null) window.clearTimeout(exportedTimerRef.current)
    exportedTimerRef.current = window.setTimeout(() => {
      exportedTimerRef.current = null
      setExportedIdx((prev) => (prev === idx ? null : prev))
    }, 1500)
  }

  const exportChatToObsidian = () => {
    const { filename, content } = buildObsidianNote({
      mode: 'chat',
      messages,
      summary,
      model: selectedModel,
      lang,
      units,
    })
    downloadMarkdownFile(filename, content)
    setExportedChat(true)
    if (exportedChatTimerRef.current !== null) window.clearTimeout(exportedChatTimerRef.current)
    exportedChatTimerRef.current = window.setTimeout(() => {
      exportedChatTimerRef.current = null
      setExportedChat(false)
    }, 1500)
  }

  const handleApplyAiPlan = async (planKey: string, plan: ParsedTrainingPlan) => {
    setApplyingPlanKey(planKey)
    setPlanApplyError(null)
    try {
      await api.applyTrainingPlan({
        sessions: plan.sessions,
        replace_start: plan.week_start,
        replace_end: plan.week_end,
        mode: 'replace_range',
      })
      setAppliedPlanKeys((prev) => ({ ...prev, [planKey]: true }))
      onPlanApplied?.(plan.week_start)
    } catch (err) {
      setPlanApplyError({
        key: planKey,
        message: err instanceof Error ? err.message : 'Failed to apply training plan',
      })
    } finally {
      setApplyingPlanKey(null)
    }
  }

  const handleSelectProviderModel = async (provider: AiProviderId, nextModel: string) => {
    setActiveProvider(provider)
    setSelectedModel(nextModel)
    try {
      const saved = await api.updateAiSettings({
        provider,
        set_active: true,
        model: nextModel,
      })
      applySettingsState(saved)
    } catch {
      // ignore transient error
    }
  }

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim()
    if (!text || streaming) return
    if (!textOverride) setInput('')

    const controller = new AbortController()
    abortControllerRef.current = controller

    const activePrivacy: AiPrivacyMode =
      aiSettings?.providers?.[activeProvider]?.privacy_mode ??
      aiSettings?.privacy_mode ??
      (activeProvider === 'ollama' ? 'local' : 'cloud')

    setStreaming(true)
    setStreamPhase(activeProvider === 'ollama' ? 'loading_model' : null)
    setActiveTool(null)
    setMessages((prev) => [
      ...prev,
      { role: 'user', content: text },
      { role: 'assistant', content: '', tool_calls: [] },
    ])

    pendingDeltaRef.current = ''
    const flushPendingDelta = () => {
      if (deltaRafRef.current !== null) {
        window.cancelAnimationFrame(deltaRafRef.current)
        deltaRafRef.current = null
      }
      const chunk = pendingDeltaRef.current
      if (!chunk) return
      pendingDeltaRef.current = ''
      setMessages((prev) => {
        const next = [...prev]
        const last = next[next.length - 1]
        if (last && last.role === 'assistant') {
          next[next.length - 1] = { ...last, content: last.content + chunk }
        }
        return next
      })
    }

    try {
      const res = await api.streamAiChat(
        {
          session_id: activeSessionId,
          message: text,
          context,
          lang,
          provider: aiSettings ? activeProvider : undefined,
          model: selectedModel || undefined,
        },
        controller.signal,
      )

      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`)
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const events = buffer.split('\n\n')
        buffer = events.pop() ?? ''

        for (const rawEv of events) {
          const lines = rawEv.split('\n')
          let evType = 'message'
          let dataStr = ''
          for (const ln of lines) {
            if (ln.startsWith('event: ')) evType = ln.slice(7).trim()
            else if (ln.startsWith('data: ')) dataStr += ln.slice(6)
          }
          if (!dataStr) continue
          const payload = JSON.parse(dataStr)

          if (evType === 'session' && payload.session_id) {
            setActiveSessionId(payload.session_id)
          } else if (evType === 'status' && payload.phase) {
            setStreamPhase(String(payload.phase))
          } else if (evType === 'tool') {
            if (payload.status === 'running') {
              setActiveTool(payload.name)
            } else {
              setActiveTool(null)
              if (payload.name) {
                flushPendingDelta()
                setMessages((prev) => {
                  const next = [...prev]
                  const last = next[next.length - 1]
                  if (last && last.role === 'assistant') {
                    const existing = last.tool_calls ?? []
                    next[next.length - 1] = {
                      ...last,
                      tool_calls: [...existing, { name: payload.name, args: payload.args }],
                    }
                  }
                  return next
                })
              }
            }
          } else if (evType === 'delta') {
            setStreamPhase('generating')
            pendingDeltaRef.current += payload.text ?? ''
            if (deltaRafRef.current === null) {
              deltaRafRef.current = window.requestAnimationFrame(flushPendingDelta)
            }
          } else if (evType === 'done') {
            flushPendingDelta()
            if (activePrivacy === 'local') {
              setSessionHadLocalAssistant(true)
            }
            setMessages((prev) => {
              const next = [...prev]
              const last = next[next.length - 1]
              if (last && last.role === 'assistant') {
                next[next.length - 1] = {
                  ...last,
                  content: payload.content ?? last.content,
                  tool_calls: payload.tool_calls ?? last.tool_calls ?? [],
                  usage: payload.usage ?? last.usage,
                }
              }
              return next
            })
          } else if (evType === 'error') {
            flushPendingDelta()
            setMessages((prev) => {
              const next = [...prev]
              const last = next[next.length - 1]
              if (last && last.role === 'assistant') {
                next[next.length - 1] = {
                  ...last,
                  content: `Error: ${payload.message ?? 'Unknown error'}`,
                }
              }
              return next
            })
          }
        }
      }
      await refreshSessions()
    } catch (err) {
      flushPendingDelta()
      if (err instanceof DOMException && err.name === 'AbortError') {
        setMessages((prev) => {
          const next = [...prev]
          const last = next[next.length - 1]
          if (last && last.role === 'assistant' && !last.content) {
            next[next.length - 1] = { ...last, content: t('aiStoppedNotice') }
          }
          return next
        })
      } else {
        setMessages((prev) => {
          const next = [...prev]
          const last = next[next.length - 1]
          if (last && last.role === 'assistant') {
            next[next.length - 1] = {
              ...last,
              content: `Request failed: ${err instanceof Error ? err.message : 'Unknown error'}`,
            }
          }
          return next
        })
      }
    } finally {
      if (deltaRafRef.current !== null) {
        window.cancelAnimationFrame(deltaRafRef.current)
        deltaRafRef.current = null
      }
      pendingDeltaRef.current = ''
      abortControllerRef.current = null
      setStreaming(false)
      setStreamPhase(null)
      setActiveTool(null)
    }
  }

  if (!open) return null

  const quickPrompts =
    context.view === 'plan'
      ? translations[lang].aiPlanQuickPrompts
      : translations[lang].quickPromptList
  const allModels =
    liveModels ??
    (aiSettings?.available_models?.length
      ? aiSettings.available_models
      : activeProvider === 'gemini'
        ? FALLBACK_MODELS
        : [])
  const groupedSections = buildGroupedModelOptions(aiSettings, activeProvider, allModels, lang, {
    ollamaInstalled: ollamaInstalledModels,
    ollamaReachable,
  })
  const modelById = new Map<string, AiModelOption>()
  for (const m of allModels) modelById.set(m.id, m)
  for (const sec of groupedSections) {
    for (const m of sec.models) modelById.set(m.id, m)
  }

  const activePrivacy: AiPrivacyMode =
    aiSettings?.providers?.[activeProvider]?.privacy_mode ??
    aiSettings?.privacy_mode ??
    (activeProvider === 'ollama' ? 'local' : 'cloud')
  const isConfigured = aiSettings?.configured ?? false
  const hasExportableReply = messages.some((m) => m.role === 'assistant' && Boolean(m.content.trim()))
  const warnLocalToCloud =
    messages.length > 0 && shouldWarnLocalToCloudSwitch(sessionHadLocalAssistant, activePrivacy)
  const lastMsgEmpty = messages.length > 0 && !messages[messages.length - 1]?.content

  return (
    <aside
      style={{ width }}
      className="relative flex h-full shrink-0 flex-col border-l border-subtle/80 bg-surface-rail"
    >
      {/* Left-edge separator */}
      <div
        role="separator"
        aria-orientation="vertical"
        onMouseDown={onResizeStart}
        onDoubleClick={onResizeReset}
        className={`group absolute top-0 left-0 z-20 flex h-full w-[5px] -translate-x-1/2 cursor-col-resize justify-between transition-colors before:absolute before:-inset-x-1 before:inset-y-0 before:content-[''] ${
          resizing ? 'bg-surface-canvas' : 'bg-transparent hover:bg-surface-canvas'
        }`}
      >
        <div
          className={`h-full w-px transition-colors ${
            resizing ? 'bg-orange-500/80' : 'bg-transparent group-hover:bg-orange-500/80'
          }`}
        />
        <div
          className={`h-full w-px transition-colors ${
            resizing ? 'bg-orange-500/80' : 'bg-transparent group-hover:bg-orange-500/80'
          }`}
        />
      </div>

      {/* Header */}
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-subtle/80 px-4">
        <div className="flex min-w-0 items-center gap-2">
          <div className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-control bg-surface-subtle/80 text-orange-400">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-xs font-semibold text-primary">
                {context.view === 'plan' ? t('aiCoach') : t('aiAnalyst')}
              </span>
              {aiSettings && (
                <Badge tone={activePrivacy === 'local' ? 'info' : activePrivacy === 'loopback_unverified' ? 'caution' : 'neutral'}>
                  {activePrivacy === 'local'
                    ? t('aiPrivacyLocalBadge')
                    : activePrivacy === 'loopback_unverified'
                      ? 'Loopback'
                      : t('aiPrivacyCloudBadge')}
                </Badge>
              )}
            </div>
            <div className="truncate text-[11px] text-secondary">{t('aiSubtitle')}</div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            ref={historyBtnRef}
            type="button"
            onClick={() => setHistoryOpen((prev) => !prev)}
            title={t('aiHistory')}
            className={`rounded-control p-1.5 transition ${FOCUS_RING_CLS} ${
              historyOpen
                ? 'bg-surface-subtle text-primary'
                : 'text-secondary hover:bg-surface-subtle hover:text-primary'
            }`}
          >
            <History className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setHistoryOpen(false)
              setSettingsOpen(true)
            }}
            title={t('aiSettingsTitle')}
            className={`relative rounded-control p-1.5 text-secondary transition hover:bg-surface-subtle hover:text-primary ${FOCUS_RING_CLS}`}
          >
            <Settings className="h-4 w-4" />
            {aiSettings && !isConfigured && (
              <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-amber-400" />
            )}
          </button>
          <button
            type="button"
            onClick={exportChatToObsidian}
            disabled={!hasExportableReply || streaming}
            title={t('aiExportChatObsidian')}
            className={`rounded-control p-1.5 text-secondary transition hover:bg-surface-subtle hover:text-primary disabled:cursor-default disabled:opacity-35 ${FOCUS_RING_CLS}`}
          >
            {exportedChat ? <Check className="h-4 w-4 text-emerald-400" /> : <FileDown className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={startNewChat}
            disabled={messages.length === 0 && activeSessionId === null && !historyOpen}
            title={t('newChat')}
            className={`rounded-control p-1.5 text-secondary transition hover:bg-surface-subtle hover:text-primary disabled:cursor-default disabled:opacity-35 ${FOCUS_RING_CLS}`}
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title={t('closePanel')}
            className={`rounded-control p-1.5 text-secondary hover:bg-surface-subtle hover:text-primary ${FOCUS_RING_CLS}`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {!settingsOpen && pullSnap.model && (
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className={`flex w-full shrink-0 items-center justify-between gap-2 border-b border-subtle/80 bg-surface-canvas/70 px-4 py-2 text-left text-[11px] text-body-muted transition hover:bg-surface-subtle/60 hover:text-primary ${FOCUS_RING_CLS}`}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
            <span className="truncate font-mono">
              {lang === 'ru' ? `Загрузка ${pullSnap.model}` : `Downloading ${pullSnap.model}`}
            </span>
          </span>
          <span className="shrink-0 tabular-nums text-secondary">
            {pullSnap.pct !== null ? `${Math.round(pullSnap.pct)}%` : ''}
          </span>
        </button>
      )}

      {historyOpen && (
        <AiHistoryPopover
          historyRef={historyRef}
          sessions={sessions}
          activeSessionId={activeSessionId}
          onSelectSession={(id) => void loadSession(id)}
          onRemoveSession={(id) => void removeSession(id)}
          onClearAll={() => void clearAllSessions()}
        />
      )}

      <AiMessageList
        messages={messages}
        activeSessionId={activeSessionId}
        contextView={context.view}
        aiSettings={aiSettings}
        isConfigured={isConfigured}
        settingsOpen={settingsOpen}
        streaming={streaming}
        activeTool={activeTool}
        quickPrompts={quickPrompts}
        copiedIdx={copiedIdx}
        exportedIdx={exportedIdx}
        applyingPlanKey={applyingPlanKey}
        appliedPlanKeys={appliedPlanKeys}
        planApplyError={planApplyError}
        endRef={endRef}
        onOpenSettings={() => setSettingsOpen(true)}
        onSendPrompt={(prompt) => void sendMessage(prompt)}
        onCopyMessage={(idx, content) => void copyMessage(idx, content)}
        onExportMessage={exportMessageToObsidian}
        onApplyPlan={(key, plan) => void handleApplyAiPlan(key, plan)}
        onOpenPlan={onOpenPlan}
      />

      {streaming && lastMsgEmpty && (streamPhase === 'loading_model' || streamPhase === 'tool_fallback') && (
        <div className="mx-3 mb-2 flex items-center gap-2 rounded-panel border border-subtle/80 bg-surface-canvas/70 px-3 py-2 text-[11px] text-secondary">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
          <span className="min-w-0 flex-1 truncate">
            {streamPhase === 'tool_fallback' ? t('aiPhaseToolFallback') : t('aiPhaseLoadingModel')}
          </span>
          <StreamElapsedTimer />
        </div>
      )}

      {warnLocalToCloud && (
        <div className="mx-3 mb-2">
          <Alert tone="caution" title={t('aiLocalToCloudWarnTitle')}>
            <p className="text-[11px] leading-relaxed">{t('aiLocalToCloudWarnBody')}</p>
            <Button variant="secondary" size="sm" onClick={startNewChat} className="mt-2">
              {t('aiStartNewCloudChat')}
            </Button>
          </Alert>
        </div>
      )}

      <AiComposer
        input={input}
        onInputChange={setInput}
        onSubmit={() => void sendMessage()}
        streaming={streaming}
        onStopStreaming={stopStreaming}
        inputRef={inputRef}
        modelMenuRef={modelMenuRef}
        modelMenuOpen={modelMenuOpen}
        onToggleModelMenu={() => setModelMenuOpen((prev) => !prev)}
        onCloseModelMenu={() => setModelMenuOpen(false)}
        activeProvider={activeProvider}
        selectedModel={selectedModel}
        modelById={modelById}
        groupedSections={groupedSections}
        onSelectProviderModel={(pid, modelId) => void handleSelectProviderModel(pid, modelId)}
        onOpenManageProviders={() => setSettingsOpen(true)}
      />

      <AiSettingsModal
        open={settingsOpen}
        initialProvider={activeProvider}
        settings={aiSettings}
        onClose={() => setSettingsOpen(false)}
        onSettingsUpdated={(next) => applySettingsState(next)}
      />
    </aside>
  )
}
