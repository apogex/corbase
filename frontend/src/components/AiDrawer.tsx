import { useEffect, useRef, useState, type MouseEvent } from 'react'
import {
  Check,
  FileDown,
  History,
  Plus,
  Settings,
  Sparkles,
  X,
} from 'lucide-react'
import {
  api,
  type AiModelOption,
  type AiSettingsResponse,
  type ChatMessage,
  type ChatSession,
  type SummaryResponse,
} from '../api/client'
import { useI18n } from '../i18n/context'
import { useUnits } from '../units/context'
import { translations } from '../i18n/translations'
import { buildObsidianNote, downloadMarkdownFile } from '../utils/obsidianExport'
import type { ParsedTrainingPlan } from '../utils/trainingPlanParser'
import { AiComposer } from './ai/AiComposer'
import { AiHistoryPopover } from './ai/AiHistoryPopover'
import { AiMessageList } from './ai/AiMessageList'
import { AiSettingsPanel } from './ai/AiSettingsPanel'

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

const FALLBACK_MODELS = [
  { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview', tier: 'pro' },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview', tier: 'flash' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', tier: 'pro' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', tier: 'flash' },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', tier: 'lite' },
]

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
  const [activeTool, setActiveTool] = useState<string | null>(null)
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null)
  const [exportedIdx, setExportedIdx] = useState<number | null>(null)
  const [exportedChat, setExportedChat] = useState(false)
  const [applyingPlanKey, setApplyingPlanKey] = useState<string | null>(null)
  const [appliedPlanKeys, setAppliedPlanKeys] = useState<Record<string, boolean>>({})
  const [planApplyError, setPlanApplyError] = useState<{ key: string; message: string } | null>(null)

  const [aiSettings, setAiSettings] = useState<AiSettingsResponse | null>(null)
  const [liveModels, setLiveModels] = useState<AiModelOption[] | null>(null)
  const [defaultEnabledIds, setDefaultEnabledIds] = useState<string[] | null>(null)
  const [modelsSource, setModelsSource] = useState<'live' | 'fallback'>('fallback')
  const [loadingModels, setLoadingModels] = useState(false)
  const [selectedModel, setSelectedModel] = useState('gemini-2.5-pro')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [customModelInput, setCustomModelInput] = useState('gemini-2.5-pro')
  const [savingSettings, setSavingSettings] = useState(false)
  const [testingConn, setTestingConn] = useState(false)
  const [settingsMsg, setSettingsMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)

  const endRef = useRef<HTMLDivElement | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const modelMenuRef = useRef<HTMLDivElement | null>(null)
  const historyRef = useRef<HTMLDivElement | null>(null)
  const historyBtnRef = useRef<HTMLButtonElement | null>(null)

  const refreshSessions = async () => {
    try {
      const res = await api.listSessions()
      setSessions(res.sessions)
    } catch {
      // ignore on boot
    }
  }

  const refreshModels = async (force = false) => {
    setLoadingModels(true)
    try {
      const res = await api.listAiModels(force)
      setLiveModels(res.models)
      setDefaultEnabledIds(res.default_enabled ?? null)
      setModelsSource(res.source)
    } catch {
      // keep existing preset list on transient error
    } finally {
      setLoadingModels(false)
    }
  }

  const refreshAiSettings = async () => {
    try {
      const res = await api.getAiSettings()
      setAiSettings(res)
      setSelectedModel(res.model)
      setCustomModelInput(res.model)
      if (res.configured) {
        void refreshModels()
      } else {
        setLiveModels(null)
        setDefaultEnabledIds(null)
        setModelsSource('fallback')
      }
    } catch {
      // ignore transient error
    }
  }

  useEffect(() => {
    if (open) {
      void refreshSessions()
      void refreshAiSettings()
    }
  }, [open])

  useEffect(() => {
    if (!open || (!settingsOpen && !modelMenuOpen && !historyOpen)) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        if (modelMenuOpen) setModelMenuOpen(false)
        else if (historyOpen) setHistoryOpen(false)
        else setSettingsOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, settingsOpen, modelMenuOpen, historyOpen])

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
    if (open && pendingPrompt) {
      const p = pendingPrompt
      onClearPendingPrompt()
      void sendMessage(p)
    }
  }, [open, pendingPrompt])

  const loadSession = async (id: string) => {
    const res = await api.getSession(id)
    setActiveSessionId(id)
    setMessages(res.messages)
    setHistoryOpen(false)
  }

  const startNewChat = () => {
    if (streaming) stopStreaming()
    setSettingsOpen(false)
    setHistoryOpen(false)
    setActiveSessionId(null)
    setMessages([])
    window.setTimeout(() => inputRef.current?.focus(), 0)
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
      window.setTimeout(() => {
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
    window.setTimeout(() => {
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
    window.setTimeout(() => setExportedChat(false), 1500)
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

  const handleSelectResponseStyle = async (nextStyle: 'concise' | 'detailed') => {
    setAiSettings((prev) => (prev ? { ...prev, response_style: nextStyle } : prev))
    try {
      const saved = await api.updateAiSettings({ response_style: nextStyle })
      setAiSettings(saved)
    } catch (err) {
      setSettingsMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to save response style',
      })
    }
  }

  const handleSelectShareJournal = async (val: 'on' | 'off') => {
    const enabled = val === 'on'
    setAiSettings((prev) => (prev ? { ...prev, share_journal_with_ai: enabled } : prev))
    try {
      const saved = await api.updateAiSettings({ share_journal_with_ai: enabled })
      setAiSettings(saved)
    } catch (err) {
      setSettingsMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to save journal sharing setting',
      })
    }
  }

  const handleSelectModel = async (nextModel: string) => {
    setSelectedModel(nextModel)
    setCustomModelInput(nextModel)
    try {
      const saved = await api.updateAiSettings({ model: nextModel })
      setAiSettings(saved)
      setSelectedModel(saved.model)
      setCustomModelInput(saved.model)
    } catch (err) {
      setSettingsMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to save model' })
    }
  }

  const handleSaveSettings = async () => {
    setSavingSettings(true)
    setSettingsMsg(null)
    try {
      const trimmedKey = apiKeyInput.trim()
      const trimmedModel = customModelInput.trim() || selectedModel
      const saved = await api.updateAiSettings({
        api_key: trimmedKey || undefined,
        model: trimmedModel,
      })
      setAiSettings(saved)
      setSelectedModel(saved.model)
      setCustomModelInput(saved.model)
      setApiKeyInput('')
      setSettingsMsg({
        kind: 'ok',
        text: saved.configured
          ? `${t('aiConfiguredBadge')} (${saved.model})`
          : saved.model,
      })
      if (saved.configured) {
        void refreshModels()
      }
    } catch (err) {
      setSettingsMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to save settings' })
    } finally {
      setSavingSettings(false)
    }
  }

  const handleClearUiKey = async () => {
    setSavingSettings(true)
    setSettingsMsg(null)
    try {
      const saved = await api.updateAiSettings({ clear_api_key: true })
      setAiSettings(saved)
      setApiKeyInput('')
      setSettingsMsg({
        kind: 'ok',
        text: saved.configured ? t('aiEnvKeyHint') : t('aiNotConfiguredBadge'),
      })
      if (saved.configured) {
        void refreshModels()
      } else {
        setLiveModels(null)
        setDefaultEnabledIds(null)
        setModelsSource('fallback')
      }
    } catch (err) {
      setSettingsMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to clear key' })
    } finally {
      setSavingSettings(false)
    }
  }

  const handleTestConnection = async () => {
    setTestingConn(true)
    setSettingsMsg(null)
    try {
      const trimmedKey = apiKeyInput.trim()
      const trimmedModel = customModelInput.trim() || selectedModel
      const res = await api.testAiConnection({
        api_key: trimmedKey || undefined,
        model: trimmedModel,
      })
      if (res.ok) {
        setSettingsMsg({
          kind: 'ok',
          text: `${t('aiConfiguredBadge')}: ${res.model} (${res.latency_ms ?? 0} ms)`,
        })
      } else {
        setSettingsMsg({ kind: 'err', text: res.error || 'Connection test failed' })
      }
    } catch (err) {
      setSettingsMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Connection test failed' })
    } finally {
      setTestingConn(false)
    }
  }

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim()
    if (!text || streaming) return
    if (!textOverride) setInput('')

    const controller = new AbortController()
    abortControllerRef.current = controller

    setStreaming(true)
    setActiveTool(null)
    setMessages((prev) => [
      ...prev,
      { role: 'user', content: text },
      { role: 'assistant', content: '', tool_calls: [] },
    ])

    try {
      const res = await api.streamAiChat(
        {
          session_id: activeSessionId,
          message: text,
          context,
          lang,
          model: selectedModel,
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
          } else if (evType === 'tool') {
            if (payload.status === 'running') {
              setActiveTool(payload.name)
            } else {
              setActiveTool(null)
              if (payload.name) {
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
            setMessages((prev) => {
              const next = [...prev]
              const last = next[next.length - 1]
              if (last && last.role === 'assistant') {
                next[next.length - 1] = { ...last, content: last.content + (payload.text ?? '') }
              }
              return next
            })
          } else if (evType === 'done') {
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
      abortControllerRef.current = null
      setStreaming(false)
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
    (aiSettings?.available_models?.length ? aiSettings.available_models : FALLBACK_MODELS)
  const pinnedIds = aiSettings?.enabled_models?.length
    ? aiSettings.enabled_models
    : defaultEnabledIds?.length
      ? defaultEnabledIds
      : allModels.map((m) => m.id)
  const modelById = new Map(allModels.map((m) => [m.id, m]))
  const dropdownModels: AiModelOption[] = pinnedIds.map(
    (id) => modelById.get(id) ?? { id, label: id, tier: 'custom' },
  )
  const hasCustomSelected = !dropdownModels.some((m) => m.id === selectedModel)
  const isConfigured = aiSettings?.configured ?? false
  const hasExportableReply = messages.some((m) => m.role === 'assistant' && Boolean(m.content.trim()))

  const handleTogglePinnedModel = async (modelId: string) => {
    const isPinned = pinnedIds.includes(modelId)
    if (isPinned && pinnedIds.length <= 1) return
    const nextPinned = isPinned
      ? pinnedIds.filter((id) => id !== modelId)
      : [...pinnedIds, modelId]
    setAiSettings((prev) => (prev ? { ...prev, enabled_models: nextPinned } : prev))
    try {
      const saved = await api.updateAiSettings({ enabled_models: nextPinned })
      setAiSettings(saved)
      setSelectedModel(saved.model)
      setCustomModelInput(saved.model)
    } catch (err) {
      setSettingsMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to update models' })
    }
  }

  return (
    <aside
      style={{ width }}
      className="relative flex h-full shrink-0 flex-col border-l border-subtle/80 bg-surface-rail"
    >
      {/* Left-edge separator: single border at rest, double line on hover/resize */}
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
        <div className="flex items-center gap-2">
          <div className="relative flex h-7 w-7 items-center justify-center rounded-lg bg-orange-500/20 text-orange-300">
            <Sparkles className="h-4 w-4" />
            <span
              title={
                aiSettings
                  ? isConfigured
                    ? t('aiConfiguredBadge')
                    : t('aiNotConfiguredBadge')
                  : undefined
              }
              className={`absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-2 ring-surface-rail ${
                aiSettings === null
                  ? 'bg-ink-muted'
                  : isConfigured
                    ? 'bg-emerald-400'
                    : 'bg-amber-400'
              }`}
            />
          </div>
          <div>
            <div className="text-xs font-semibold text-primary">
              Gemini {context.view === 'plan' ? t('aiCoach') : t('aiAnalyst')}
            </div>
            <div className="text-[11px] text-secondary">{t('aiSubtitle')}</div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            ref={historyBtnRef}
            type="button"
            onClick={() => {
              setSettingsOpen(false)
              setHistoryOpen((prev) => !prev)
            }}
            title={t('aiHistory')}
            className={`rounded-lg p-1.5 transition ${
              historyOpen
                ? 'bg-orange-500/20 text-orange-200'
                : 'text-secondary hover:bg-surface-subtle hover:text-primary'
            }`}
          >
            <History className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setHistoryOpen(false)
              setSettingsMsg(null)
              setSettingsOpen((prev) => !prev)
            }}
            title={t('aiSettingsTitle')}
            className={`relative rounded-lg p-1.5 transition ${
              settingsOpen
                ? 'bg-orange-500/20 text-orange-200'
                : 'text-secondary hover:bg-surface-subtle hover:text-primary'
            }`}
          >
            <Settings className="h-4 w-4" />
            {aiSettings && !isConfigured && !settingsOpen && (
              <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-amber-400" />
            )}
          </button>
          <button
            type="button"
            onClick={exportChatToObsidian}
            disabled={!hasExportableReply || streaming}
            title={t('aiExportChatObsidian')}
            className="rounded-lg p-1.5 text-secondary transition hover:bg-surface-subtle hover:text-primary disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-secondary"
          >
            {exportedChat ? (
              <Check className="h-4 w-4 text-emerald-400" />
            ) : (
              <FileDown className="h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            onClick={startNewChat}
            disabled={messages.length === 0 && activeSessionId === null && !settingsOpen && !historyOpen}
            title={t('newChat')}
            className="rounded-lg p-1.5 text-secondary transition hover:bg-surface-subtle hover:text-primary disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-secondary"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title={t('closePanel')}
            className="rounded-lg p-1.5 text-secondary hover:bg-surface-subtle hover:text-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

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

      {settingsOpen && (
        <AiSettingsPanel
          aiSettings={aiSettings}
          isConfigured={isConfigured}
          apiKeyInput={apiKeyInput}
          onApiKeyInputChange={setApiKeyInput}
          allModels={allModels}
          pinnedIds={pinnedIds}
          modelsSource={modelsSource}
          loadingModels={loadingModels}
          onRefreshModels={() => void refreshModels(true)}
          onTogglePinnedModel={(modelId) => void handleTogglePinnedModel(modelId)}
          customModelInput={customModelInput}
          onCustomModelInputChange={setCustomModelInput}
          onSelectResponseStyle={(style) => void handleSelectResponseStyle(style)}
          onSelectShareJournal={(val) => void handleSelectShareJournal(val)}
          savingSettings={savingSettings}
          testingConn={testingConn}
          onSaveSettings={() => void handleSaveSettings()}
          onTestConnection={() => void handleTestConnection()}
          onClearUiKey={() => void handleClearUiKey()}
          settingsMsg={settingsMsg}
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
        selectedModel={selectedModel}
        modelById={modelById}
        dropdownModels={dropdownModels}
        hasCustomSelected={hasCustomSelected}
        onSelectModel={(modelId) => void handleSelectModel(modelId)}
      />
    </aside>
  )
}
