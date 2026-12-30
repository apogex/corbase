import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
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
  type AiQuickPromptsPrefs,
  type AiSettingsResponse,
  type ChatMessage,
  type ChatSession,
  type SummaryResponse,
} from '../api/client'
import { useI18n } from '../i18n/context'
import { useUnits } from '../units/context'
import { buildGroupedModelOptions, shouldWarnLocalToCloudSwitch } from '../utils/aiProviders'
import {
  getMorningBriefingPrompt,
  profilePresetToBasePack,
  resolveQuickPrompts,
  unhideScopeBuiltins,
} from '../utils/aiQuickPrompts'
import type { ProfilePresetId } from '../utils/summaryLayout'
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
import type { AiSettingsModalTab } from './ai/AiSettingsModal'
import { Alert, Badge, Button, FOCUS_RING_CLS } from './ui'

const AiSettingsModal = lazy(() =>
  import('./ai/AiSettingsModal').then((m) => ({ default: m.AiSettingsModal })),
)

interface AiDrawerProps {
  open: boolean
  onClose: () => void
  summary?: SummaryResponse | null
  context: Record<string, unknown>
  profilePreset: ProfilePresetId
  pendingPrompt: string | null
  onClearPendingPrompt: () => void
  pendingAction?: 'morning_briefing' | null
  onClearPendingAction?: () => void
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

export const AiDrawer = memo(function AiDrawer({
  open,
  onClose,
  summary,
  context,
  profilePreset,
  pendingPrompt,
  onClearPendingPrompt,
  pendingAction,
  onClearPendingAction,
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
  const [settingsInitialTab, setSettingsInitialTab] = useState<AiSettingsModalTab>('providers')
  const [promptsModalAddMode, setPromptsModalAddMode] = useState(false)
  const [quickPromptsPrefs, setQuickPromptsPrefs] = useState<AiQuickPromptsPrefs | null>(null)
  const [pullSnap, setPullSnap] = useState<OllamaPullSnapshot>(() => getOllamaPullSnapshot())
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [sessionHadLocalAssistant, setSessionHadLocalAssistant] = useState(false)

  const endRef = useRef<HTMLDivElement | null>(null)
  const listContainerRef = useRef<HTMLDivElement | null>(null)
  const stickToBottomRef = useRef(true)
  const abortControllerRef = useRef<AbortController | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const modelMenuRef = useRef<HTMLDivElement | null>(null)
  const historyRef = useRef<HTMLDivElement | null>(null)
  const historyBtnRef = useRef<HTMLSpanElement | null>(null)
  const focusTimerRef = useRef<number | null>(null)
  const copiedTimerRef = useRef<number | null>(null)
  const exportedTimerRef = useRef<number | null>(null)
  const exportedChatTimerRef = useRef<number | null>(null)
  const deltaRafRef = useRef<number | null>(null)
  const pendingDeltaRef = useRef('')
  const mountedRef = useRef(true)
  const modelsReqSeqRef = useRef(0)
  const activeProviderRef = useRef<AiProviderId>(activeProvider)
  activeProviderRef.current = activeProvider
  const sendMessageRef = useRef<(textOverride?: string) => Promise<void>>(() => Promise.resolve())
  const exportCtxRef = useRef({ messages, summary, selectedModel, lang, units })
  exportCtxRef.current = { messages, summary, selectedModel, lang, units }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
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

  const refreshOllamaInstalled = useCallback(async (currentActiveProvider?: AiProviderId, currentModel?: string) => {
    try {
      const res = await api.listAiModels(false, 'ollama')
      if (!mountedRef.current) return
      const reachable = Boolean(res.reachable)
      const installed = reachable ? res.models : []
      setOllamaReachable(reachable)
      setOllamaInstalledModels(installed)
      if (
        currentActiveProvider === 'ollama' &&
        activeProviderRef.current === 'ollama' &&
        installed.length > 0 &&
        currentModel &&
        !installed.some((m) => m.id === currentModel)
      ) {
        setSelectedModel(installed[0].id)
      }
    } catch {
      if (!mountedRef.current) return
      setOllamaReachable(false)
      setOllamaInstalledModels([])
    }
  }, [])

  const refreshModels = useCallback(async (provider?: AiProviderId, force = false) => {
    const seq = ++modelsReqSeqRef.current
    const targetProvider = provider ?? activeProviderRef.current
    try {
      const res = await api.listAiModels(force, targetProvider)
      if (
        !mountedRef.current ||
        seq !== modelsReqSeqRef.current ||
        targetProvider !== activeProviderRef.current
      ) {
        return
      }
      setLiveModels(res.models)
      if (targetProvider === 'ollama') {
        const reachable = Boolean(res.reachable)
        setOllamaReachable(reachable)
        setOllamaInstalledModels(reachable ? res.models : [])
      } else if (targetProvider === 'gemini' && res.source === 'live' && res.models.length > 0) {
        const preferred = res.default_enabled?.[0] ?? res.models[0].id
        setSelectedModel((prev) =>
          !prev || !res.models.some((m) => m.id === prev) ? preferred : prev,
        )
      }
    } catch {
      if (
        !mountedRef.current ||
        seq !== modelsReqSeqRef.current ||
        targetProvider !== activeProviderRef.current
      ) {
        return
      }
      if (targetProvider === 'ollama') {
        setOllamaReachable(false)
        setOllamaInstalledModels([])
      }
    }
  }, [])

  const applySettingsState = useCallback((res: AiSettingsResponse) => {
    setAiSettings(res)
    if (res.quick_prompts) {
      setQuickPromptsPrefs(res.quick_prompts)
    }
    const pid = res.active_provider ?? 'gemini'
    activeProviderRef.current = pid
    setActiveProvider(pid)
    setSelectedModel(res.model)
    if (res.configured) {
      void refreshModels(pid, false)
    } else {
      modelsReqSeqRef.current += 1
      setLiveModels(null)
    }
    if (pid !== 'ollama') {
      void refreshOllamaInstalled(pid, res.model)
    }
  }, [refreshModels, refreshOllamaInstalled])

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

  const handleListScroll = useCallback(() => {
    const el = listContainerRef.current
    if (!el) return
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 96
  }, [])

  useEffect(() => {
    const el = listContainerRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 96
    if (nearBottom || stickToBottomRef.current) {
      if (streaming) {
        el.scrollTop = el.scrollHeight
      } else {
        endRef.current?.scrollIntoView({ behavior: 'auto' })
      }
    }
  }, [messages, streaming, activeTool])

  const effectiveQuickPromptsPrefs = quickPromptsPrefs ?? aiSettings?.quick_prompts ?? null
  const activeBasePack =
    effectiveQuickPromptsPrefs?.base_pack ?? profilePresetToBasePack(profilePreset)
  const currentViewStr = typeof context.view === 'string' ? context.view : 'summary'

  useEffect(() => {
    if (open && pendingPrompt && aiSettings && !streaming) {
      const p = pendingPrompt
      onClearPendingPrompt()
      void sendMessageRef.current(p)
    }
  }, [open, pendingPrompt, aiSettings, streaming, onClearPendingPrompt])

  useEffect(() => {
    if (open && pendingAction === 'morning_briefing' && aiSettings && !streaming) {
      onClearPendingAction?.()
      if (!aiSettings.configured) {
        setSettingsInitialTab('providers')
        setPromptsModalAddMode(false)
        setSettingsOpen(true)
        return
      }
      const resolved = getMorningBriefingPrompt(
        profilePreset,
        lang,
        effectiveQuickPromptsPrefs,
      )
      void sendMessageRef.current(resolved)
    }
  }, [
    open,
    pendingAction,
    aiSettings,
    streaming,
    profilePreset,
    lang,
    effectiveQuickPromptsPrefs,
    onClearPendingAction,
  ])

  const loadSession = async (id: string) => {
    const res = await api.getSession(id)
    stickToBottomRef.current = true
    setActiveSessionId(id)
    setMessages(res.messages)
    setSessionHadLocalAssistant(false)
    setHistoryOpen(false)
  }

  const startNewChat = () => {
    if (streaming) stopStreaming()
    stickToBottomRef.current = true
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
    setAppliedPlanKeys({})
    setPlanApplyError(null)
    startNewChat()
  }

  const removeSession = async (id: string) => {
    await api.deleteSession(id)
    const prefix = `${id}:`
    setAppliedPlanKeys((prev) => {
      let changed = false
      const next: Record<string, boolean> = {}
      for (const [k, v] of Object.entries(prev)) {
        if (k.startsWith(prefix)) {
          changed = true
        } else {
          next[k] = v
        }
      }
      return changed ? next : prev
    })
    setPlanApplyError((prev) => (prev && prev.key.startsWith(prefix) ? null : prev))
    if (activeSessionId === id) startNewChat()
    await refreshSessions()
  }

  const stopStreaming = () => {
    abortControllerRef.current?.abort()
  }

  const copyMessage = useCallback(async (idx: number, content: string) => {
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
  }, [])

  const exportMessageToObsidian = useCallback((idx: number) => {
    const ctx = exportCtxRef.current
    const { filename, content } = buildObsidianNote({
      mode: 'message',
      messages: ctx.messages,
      targetIndex: idx,
      summary: ctx.summary,
      model: ctx.selectedModel,
      lang: ctx.lang,
      units: ctx.units,
    })
    downloadMarkdownFile(filename, content)
    setExportedIdx(idx)
    if (exportedTimerRef.current !== null) window.clearTimeout(exportedTimerRef.current)
    exportedTimerRef.current = window.setTimeout(() => {
      exportedTimerRef.current = null
      setExportedIdx((prev) => (prev === idx ? null : prev))
    }, 1500)
  }, [])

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

  const handleApplyAiPlan = useCallback(async (planKey: string, plan: ParsedTrainingPlan) => {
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
  }, [onPlanApplied])

  const handleOpenSettings = useCallback(() => {
    setSettingsInitialTab('providers')
    setPromptsModalAddMode(false)
    setSettingsOpen(true)
  }, [])

  const handleCloseSettings = useCallback(() => {
    setSettingsOpen(false)
    setPromptsModalAddMode(false)
  }, [])

  const handleCustomizePrompts = useCallback(() => {
    setSettingsInitialTab('prompts')
    setPromptsModalAddMode(false)
    setSettingsOpen(true)
  }, [])

  const handleOpenAddPrompt = useCallback(() => {
    setSettingsInitialTab('prompts')
    setPromptsModalAddMode(true)
    setSettingsOpen(true)
  }, [])

  const handlePromptsUpdated = useCallback((next: AiQuickPromptsPrefs) => {
    setQuickPromptsPrefs(next)
    setAiSettings((prev) => (prev ? { ...prev, quick_prompts: next } : prev))
  }, [])

  const handleRestoreDefaultPrompts = useCallback(() => {
    const next = unhideScopeBuiltins(
      effectiveQuickPromptsPrefs,
      currentViewStr,
      activeBasePack,
    )
    void api
      .updateAiQuickPrompts(next)
      .then((res) => {
        if (!mountedRef.current) return
        handlePromptsUpdated(res.quick_prompts)
      })
      .catch(() => {
        if (!mountedRef.current) return
        setSettingsInitialTab('prompts')
        setPromptsModalAddMode(false)
        setSettingsOpen(true)
      })
  }, [effectiveQuickPromptsPrefs, currentViewStr, activeBasePack, handlePromptsUpdated])

  const handleSendPrompt = useCallback((prompt: string) => {
    void sendMessageRef.current(prompt)
  }, [])

  const handleCopyMessage = useCallback((idx: number, content: string) => {
    void copyMessage(idx, content)
  }, [copyMessage])

  const handleApplyPlan = useCallback((key: string, plan: ParsedTrainingPlan) => {
    void handleApplyAiPlan(key, plan)
  }, [handleApplyAiPlan])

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
    stickToBottomRef.current = true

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
      let streamDone = false

      try {
        while (true) {
          const { value, done } = await reader.read()
          if (done) {
            streamDone = true
            break
          }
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
            let payload: Record<string, any>
            try {
              const parsed = JSON.parse(dataStr)
              if (!parsed || typeof parsed !== 'object') continue
              payload = parsed as Record<string, any>
            } catch {
              continue
            }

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
      } finally {
        if (!streamDone) {
          await reader.cancel().catch(() => {})
        }
        reader.releaseLock()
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

  sendMessageRef.current = sendMessage

  const allModels = useMemo(() => {
    if (!open) return [] as AiModelOption[]
    return (
      liveModels ??
      (aiSettings?.available_models?.length
        ? aiSettings.available_models
        : activeProvider === 'gemini'
          ? FALLBACK_MODELS
          : [])
    )
  }, [open, liveModels, aiSettings?.available_models, activeProvider])
  const groupedSections = useMemo(() => {
    if (!open) return []
    return buildGroupedModelOptions(aiSettings, activeProvider, allModels, lang, {
      ollamaInstalled: ollamaInstalledModels,
      ollamaReachable,
    })
  }, [open, aiSettings, activeProvider, allModels, lang, ollamaInstalledModels, ollamaReachable])
  const modelById = useMemo(() => {
    const map = new Map<string, AiModelOption>()
    if (!open) return map
    for (const m of allModels) map.set(m.id, m)
    for (const sec of groupedSections) {
      for (const m of sec.models) map.set(m.id, m)
    }
    return map
  }, [open, allModels, groupedSections])

  const quickPrompts = useMemo(() => {
    if (!open) return []
    return resolveQuickPrompts({
      view: currentViewStr,
      profilePreset: activeBasePack,
      lang,
      prefs: effectiveQuickPromptsPrefs,
    })
  }, [open, currentViewStr, activeBasePack, lang, effectiveQuickPromptsPrefs])

  if (!open) return null

  const isWellnessProfile = activeBasePack === 'wellness'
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
      className="@container/drawer relative flex h-full max-w-full shrink-0 flex-col border-l border-subtle/80 bg-surface-rail"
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
      <div className="flex h-12 shrink-0 items-center justify-between gap-1.5 border-b border-subtle/80 px-3.5">
        <div className="flex min-w-0 items-center gap-2 overflow-hidden">
          <div className="relative hidden h-7 w-7 shrink-0 items-center justify-center rounded-control bg-surface-subtle/80 text-orange-400 @[320px]/drawer:flex">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0 overflow-hidden">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-xs font-semibold text-primary">
                {context.view === 'plan' ? t('aiCoach') : t('aiAnalyst')}
              </span>
              {aiSettings && (
                <Badge tone={activePrivacy === 'local' ? 'info' : activePrivacy === 'loopback_unverified' ? 'caution' : 'neutral'}>
                  {activePrivacy === 'local'
                    ? t('aiPrivacyLocalBadge')
                    : activePrivacy === 'loopback_unverified'
                      ? t('aiPrivacyLoopbackShort')
                      : t('aiPrivacyCloudBadge')}
                </Badge>
              )}
            </div>
            <div className="truncate text-[11px] text-secondary">{t('aiSubtitle')}</div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <span ref={historyBtnRef} className="inline-flex">
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={() => setHistoryOpen((prev) => !prev)}
              aria-label={t('aiHistory')}
              title={t('aiHistory')}
              className={historyOpen ? 'bg-surface-subtle text-primary' : undefined}
            >
              <History className="h-4 w-4" />
            </Button>
          </span>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={() => {
              setHistoryOpen(false)
              handleOpenSettings()
            }}
            aria-label={t('aiSettingsTitle')}
            title={t('aiSettingsTitle')}
            className="relative"
          >
            <Settings className="h-4 w-4" />
            {aiSettings && !isConfigured && (
              <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-amber-400" />
            )}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={exportChatToObsidian}
            disabled={!hasExportableReply || streaming}
            aria-label={t('aiExportChatObsidian')}
            title={t('aiExportChatObsidian')}
          >
            {exportedChat ? <Check className="h-4 w-4 text-emerald-400" /> : <FileDown className="h-4 w-4" />}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={startNewChat}
            disabled={messages.length === 0 && activeSessionId === null && !historyOpen}
            aria-label={t('newChat')}
            title={t('newChat')}
          >
            <Plus className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={onClose}
            aria-label={t('closePanel')}
            title={t('closePanel')}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {!settingsOpen && pullSnap.model && (
        <button
          type="button"
          onClick={handleOpenSettings}
          className={`flex w-full shrink-0 items-center justify-between gap-2 border-b border-subtle/80 bg-surface-canvas/70 px-4 py-2 text-left text-[11px] text-body-muted transition hover:bg-surface-subtle/60 hover:text-primary ${FOCUS_RING_CLS}`}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
            <span className="truncate font-mono">
              {t('aiDownloadingModel').replace('{model}', pullSnap.model)}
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
        scrollRef={listContainerRef}
        onScroll={handleListScroll}
        onOpenSettings={handleOpenSettings}
        onCustomizePrompts={handleCustomizePrompts}
        onOpenAddPrompt={handleOpenAddPrompt}
        onRestoreDefaultPrompts={handleRestoreDefaultPrompts}
        onSendPrompt={handleSendPrompt}
        onCopyMessage={handleCopyMessage}
        onExportMessage={exportMessageToObsidian}
        onApplyPlan={handleApplyPlan}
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
        placeholder={isWellnessProfile ? t('aiPlaceholderWellness') : t('aiPlaceholder')}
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
        onOpenManageProviders={handleOpenSettings}
      />

      {settingsOpen && (
        <Suspense fallback={null}>
          <AiSettingsModal
            open={settingsOpen}
            initialTab={settingsInitialTab}
            initialProvider={activeProvider}
            initialPromptsView={currentViewStr}
            initialPromptsAddMode={promptsModalAddMode}
            profilePreset={profilePreset}
            quickPromptsPrefs={effectiveQuickPromptsPrefs}
            settings={aiSettings}
            onClose={handleCloseSettings}
            onSettingsUpdated={applySettingsState}
            onPromptsUpdated={handlePromptsUpdated}
          />
        </Suspense>
      )}
    </aside>
  )
})
