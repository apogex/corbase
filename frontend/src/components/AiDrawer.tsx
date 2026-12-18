import { useEffect, useRef, useState, type MouseEvent } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  AlertTriangle,
  Bot,
  CalendarCheck2,
  CalendarRange,
  Check,
  CheckCircle2,
  ChevronUp,
  Copy,
  FileDown,
  History,
  KeyRound,
  Loader2,
  Mic,
  Plus,
  RefreshCw,
  Send,
  Settings,
  Sparkles,
  Square,
  Trash2,
  Wrench,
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
import { translations } from '../i18n/translations'
import { formatDateRange, formatDateTime, formatDurationHM } from '../utils/format'
import { buildObsidianNote, downloadMarkdownFile } from '../utils/obsidianExport'
import {
  enumeratePlanDays,
  extractTrainingPlanBlock,
  type ParsedTrainingPlan,
} from '../utils/trainingPlanParser'
import { SportIcon } from './SportIcon'
import { SegmentedControl } from './ui'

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

interface BrowserSpeechRecognitionAlternative {
  transcript: string
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean
  length: number
  [index: number]: BrowserSpeechRecognitionAlternative
}

interface BrowserSpeechRecognitionResultList {
  length: number
  [index: number]: BrowserSpeechRecognitionResult
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number
  results: BrowserSpeechRecognitionResultList
}

interface BrowserSpeechRecognitionErrorEvent {
  error: string
}

interface BrowserSpeechRecognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognition

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const win = window as Window & {
    SpeechRecognition?: BrowserSpeechRecognitionCtor
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor
  }
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null
}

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
  const [listening, setListening] = useState(false)
  const [voiceError, setVoiceError] = useState<string | null>(null)

  const endRef = useRef<HTMLDivElement | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const modelMenuRef = useRef<HTMLDivElement | null>(null)
  const historyRef = useRef<HTMLDivElement | null>(null)
  const historyBtnRef = useRef<HTMLButtonElement | null>(null)
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null)
  const voiceBaseInputRef = useRef('')
  const voiceFinalTextRef = useRef('')
  const voiceSupported = Boolean(getSpeechRecognitionCtor())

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
    } else {
      stopVoiceInput()
    }
  }, [open])

  useEffect(() => {
    return () => {
      stopVoiceInput()
    }
  }, [])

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

  const stopVoiceInput = () => {
    const rec = recognitionRef.current
    recognitionRef.current = null
    if (rec) {
      rec.onresult = null
      rec.onerror = null
      rec.onend = null
      try {
        rec.stop()
      } catch {
        // ignore stop errors when already inactive
      }
    }
    setListening(false)
  }

  const toggleVoiceInput = () => {
    if (listening) {
      stopVoiceInput()
      return
    }
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) {
      setVoiceError(t('aiVoiceUnsupported'))
      return
    }

    setVoiceError(null)
    voiceBaseInputRef.current = input
    voiceFinalTextRef.current = ''

    const rec = new Ctor()
    rec.lang = lang === 'ru' ? 'ru-RU' : 'en-US'
    rec.continuous = true
    rec.interimResults = true

    rec.onresult = (event) => {
      let interim = ''
      for (let idx = event.resultIndex; idx < event.results.length; idx += 1) {
        const res = event.results[idx]
        const transcript = res[0]?.transcript ?? ''
        if (res.isFinal) {
          const piece = transcript.trim()
          if (piece) {
            voiceFinalTextRef.current = voiceFinalTextRef.current
              ? `${voiceFinalTextRef.current} ${piece}`
              : piece
          }
        } else {
          interim += transcript
        }
      }

      const spoken = [voiceFinalTextRef.current, interim.trim()].filter(Boolean).join(' ')
      const base = voiceBaseInputRef.current
      if (!spoken) {
        setInput(base)
        return
      }
      const needsSpace = base.length > 0 && !/\s$/.test(base)
      setInput(needsSpace ? `${base} ${spoken}` : `${base}${spoken}`)
    }

    rec.onerror = (event) => {
      recognitionRef.current = null
      setListening(false)
      if (event.error !== 'aborted' && event.error !== 'no-speech') {
        const denied = event.error === 'not-allowed' || event.error === 'service-not-allowed'
        setVoiceError(denied ? t('aiVoicePermissionDenied') : t('aiVoiceError'))
      }
    }

    rec.onend = () => {
      recognitionRef.current = null
      setListening(false)
    }

    try {
      recognitionRef.current = rec
      rec.start()
      setListening(true)
      inputRef.current?.focus()
    } catch {
      recognitionRef.current = null
      setListening(false)
      setVoiceError(t('aiVoiceError'))
    }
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
    if (listening) stopVoiceInput()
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
      className="relative flex h-full shrink-0 flex-col border-l border-zinc-800/80 bg-surface-rail"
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
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-zinc-800/80 px-4">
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
                  ? 'bg-zinc-500'
                  : isConfigured
                    ? 'bg-emerald-400'
                    : 'bg-amber-400'
              }`}
            />
          </div>
          <div>
            <div className="text-xs font-semibold text-white">
              Gemini {context.view === 'plan' ? t('aiCoach') : t('aiAnalyst')}
            </div>
            <div className="text-[10.5px] text-zinc-400">{t('aiSubtitle')}</div>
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
            className={`relative rounded-lg p-1.5 transition ${
              historyOpen
                ? 'bg-orange-500/20 text-orange-200'
                : 'text-zinc-400 hover:bg-zinc-800 hover:text-white'
            }`}
          >
            <History className="h-4 w-4" />
            {sessions.length > 0 && !historyOpen && (
              <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-zinc-500" />
            )}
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
                : 'text-zinc-400 hover:bg-zinc-800 hover:text-white'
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
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-white disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-zinc-400"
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
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-white disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-zinc-400"
          >
            <Plus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title={t('closePanel')}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Floating Vertical Chat History Dropdown */}
      {historyOpen && (
        <div
          ref={historyRef}
          className="absolute top-14 right-3 left-3 z-30 rounded-xl border border-zinc-700/80 bg-surface-elevated p-2.5 shadow-2xl"
        >
          <div className="mb-2 flex items-center justify-between gap-2 px-1">
            <span className="text-[11px] font-semibold text-zinc-200">
              {t('aiHistory')}{' '}
              <span className="font-normal text-zinc-500">({sessions.length})</span>
            </span>
            {sessions.length > 0 && (
              <button
                type="button"
                onClick={() => void clearAllSessions()}
                className="rounded px-1.5 py-0.5 text-[10.5px] text-rose-300 transition hover:bg-rose-500/15 hover:text-rose-200"
              >
                {t('aiClearAllHistory')}
              </button>
            )}
          </div>
          {sessions.length === 0 ? (
            <div className="py-4 text-center text-[11px] text-zinc-500">{t('aiNoHistory')}</div>
          ) : (
            <div className="max-h-72 space-y-1 overflow-y-auto">
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className={`group flex items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition ${
                    activeSessionId === s.id
                      ? 'bg-orange-500/20 text-orange-100 ring-1 ring-orange-500/40'
                      : 'bg-zinc-900/60 text-zinc-300 hover:bg-zinc-800/80 hover:text-white'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void loadSession(s.id)}
                    className="min-w-0 flex-1 text-left"
                    title={s.title}
                  >
                    <div className="line-clamp-2 text-[11.5px] leading-snug font-medium">
                      {s.title}
                    </div>
                    <div className="mt-0.5 text-[10px] text-zinc-500">
                      {formatDateTime(s.updated_at, lang)}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeSession(s.id)}
                    className="mt-0.5 shrink-0 rounded p-1 text-zinc-500 opacity-0 transition group-hover:opacity-100 hover:bg-zinc-800 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Collapsible Inline AI Settings */}
      {settingsOpen && (
        <div className="space-y-2.5 border-b border-zinc-800/80 bg-zinc-900/70 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-zinc-200">
              <KeyRound className="h-3.5 w-3.5 text-orange-400" />
              <span>{t('aiSettingsTitle')}</span>
            </div>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                isConfigured
                  ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border border-amber-500/30 bg-amber-500/10 text-amber-300'
              }`}
            >
              {isConfigured ? t('aiConfiguredBadge') : t('aiNotConfiguredBadge')}
            </span>
          </div>

          {aiSettings?.key_masked && (
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>
                {aiSettings.key_source === 'ui' ? t('aiApiKeySavedHint') : t('aiEnvKeyHint')}
              </span>
              <code className="rounded bg-zinc-950/80 px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-300">
                {aiSettings.key_masked}
              </code>
            </div>
          )}

          <div>
            <label className="mb-1 block text-[10.5px] text-zinc-400">{t('aiApiKeyLabel')}</label>
            <input
              type="password"
              autoComplete="off"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={
                aiSettings?.key_masked ? `${aiSettings.key_masked} (${t('aiApiKeyPlaceholder')})` : t('aiApiKeyPlaceholder')
              }
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950/80 px-2.5 py-1.5 font-mono text-[11.5px] text-zinc-100 placeholder-zinc-500 focus:border-orange-500/60 focus:outline-none"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="text-[10.5px] text-zinc-400">
                {t('aiModelLabel')}{' '}
                <span className="text-zinc-500">
                  ({pinnedIds.length}/{allModels.length})
                </span>
              </label>
              <div className="flex items-center gap-1.5">
                {modelsSource === 'live' && (
                  <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[9.5px] text-emerald-300">
                    {t('aiLiveModelsHint')}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void refreshModels(true)}
                  disabled={loadingModels}
                  title={t('aiRefreshModels')}
                  className="rounded p-0.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingModels ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>
            <p className="mb-1.5 text-[10px] text-zinc-500">{t('aiModelsToggleHint')}</p>
            <div className="mb-1.5 flex max-h-36 flex-wrap gap-1 overflow-y-auto">
              {allModels.map((m) => {
                const pinned = pinnedIds.includes(m.id)
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => void handleTogglePinnedModel(m.id)}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] transition ${
                      pinned
                        ? 'border-orange-500/50 bg-orange-500/20 text-orange-200'
                        : 'border-zinc-700/80 bg-zinc-950/50 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {pinned && <Check className="h-2.5 w-2.5 shrink-0 text-orange-300" />}
                    <span>{m.label}</span>
                  </button>
                )
              })}
            </div>
            <input
              type="text"
              value={customModelInput}
              onChange={(e) => setCustomModelInput(e.target.value)}
              placeholder={t('aiCustomModelPlaceholder')}
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950/80 px-2.5 py-1 font-mono text-[11px] text-zinc-200 placeholder-zinc-500 focus:border-orange-500/60 focus:outline-none"
            />
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="text-[10.5px] text-zinc-400">{t('aiResponseStyleLabel')}</label>
              <SegmentedControl
                size="sm"
                accent="orange"
                ariaLabel={t('aiResponseStyleLabel')}
                value={aiSettings?.response_style ?? 'concise'}
                onChange={(val) => void handleSelectResponseStyle(val)}
                options={[
                  { value: 'concise' as const, label: t('aiStyleConcise') },
                  { value: 'detailed' as const, label: t('aiStyleDetailed') },
                ]}
              />
            </div>
            <p className="text-[10px] leading-snug text-zinc-500">{t('aiResponseStyleHint')}</p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => void handleSaveSettings()}
              disabled={savingSettings || testingConn}
              className="rounded-lg bg-orange-500 px-2.5 py-1 text-[11px] font-semibold text-black transition hover:bg-orange-400 disabled:opacity-50"
            >
              {savingSettings ? '...' : t('aiSaveKey')}
            </button>
            <button
              type="button"
              onClick={() => void handleTestConnection()}
              disabled={savingSettings || testingConn}
              className="rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition hover:bg-zinc-700 disabled:opacity-50"
            >
              {testingConn ? t('aiTesting') : t('aiTestConnection')}
            </button>
            {aiSettings?.has_ui_key && (
              <button
                type="button"
                onClick={() => void handleClearUiKey()}
                disabled={savingSettings || testingConn}
                className="ml-auto rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
              >
                {t('aiClearKey')}
              </button>
            )}
          </div>

          {settingsMsg && (
            <div
              className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                settingsMsg.kind === 'ok'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-red-500/30 bg-red-500/10 text-red-300'
              }`}
            >
              {settingsMsg.kind === 'ok' ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              )}
              <span className="break-words">{settingsMsg.text}</span>
            </div>
          )}
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
        {messages.length === 0 ? (
          <div className="space-y-3">
            {aiSettings && !isConfigured && !settingsOpen && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-amber-200">
                <div className="mb-1 flex items-center gap-1.5 font-medium text-amber-100">
                  <KeyRound className="h-3.5 w-3.5 text-amber-300" />
                  <span>{t('aiNotConfiguredTitle')}</span>
                </div>
                <p className="text-[11px] leading-relaxed text-amber-200/80">
                  {t('aiNotConfiguredDesc')}
                </p>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  className="mt-2 rounded-lg border border-amber-400/40 bg-amber-500/20 px-2.5 py-1 text-[11px] font-medium text-amber-100 transition hover:bg-amber-500/30"
                >
                  {t('aiConfigureNow')}
                </button>
              </div>
            )}

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3 text-zinc-300">
              <div className="mb-1 flex items-center gap-1.5 font-medium text-white">
                <Bot className="h-3.5 w-3.5 text-orange-400" />
                <span>{t('aiIntroTitle')}</span>
              </div>
              <p className="text-[11.5px] leading-relaxed text-zinc-400">{t('aiIntroDesc')}</p>
            </div>
            <div className="space-y-1.5">
              <div className="text-[10.5px] font-medium uppercase tracking-wider text-zinc-500">
                {t('quickPrompts')}
              </div>
              {quickPrompts.map((q) => (
                <button
                  key={q}
                  onClick={() => void sendMessage(q)}
                  className="w-full rounded-lg border border-zinc-800/80 bg-zinc-900/40 px-3 py-2 text-left text-[11.5px] text-zinc-300 transition hover:border-orange-500/40 hover:bg-zinc-800/70 hover:text-white"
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
                    ? 'ml-6 bg-surface-canvas text-white ring-1 ring-zinc-800'
                    : 'bg-surface-card text-zinc-100 ring-1 ring-zinc-800'
                }`}
              >
                {m.tool_calls && m.tool_calls.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1">
                    {m.tool_calls.map((tc, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center gap-1 rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-orange-300"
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
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>
                          {parsedPlan?.displayMarkdown ?? m.content}
                        </ReactMarkdown>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-zinc-400">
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
                            <div className="mt-0.5 text-[10.5px] tabular-nums text-zinc-400">
                              {planDraft.sessions.length} {t('planSessionsUnit')} ·{' '}
                              {formatDurationHM(totalPlanMin, lang)} · {totalPlanTrimp} TRIMP
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isApplyingPlan}
                              onClick={() => void handleApplyAiPlan(planMsgKey, planDraft)}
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
                            {isPlanApplied && onOpenPlan && context.view !== 'plan' && (
                              <button
                                type="button"
                                onClick={onOpenPlan}
                                className="rounded-lg border border-zinc-700 bg-surface-card px-2 py-1 text-[10.5px] font-medium text-zinc-200 transition hover:border-orange-500/50 hover:text-white"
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
                                    className="rounded border border-zinc-800/80 bg-surface-card px-1.5 py-0.5 text-[10px] text-zinc-500"
                                  >
                                    {wdLbl}: {t('planRestShort')}
                                  </span>
                                )
                              }
                              return (
                                <span
                                  key={dIso}
                                  className="inline-flex items-center gap-1 rounded border border-zinc-700/80 bg-surface-card px-1.5 py-0.5 text-[10px] text-zinc-200"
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
                          <div className="text-[10.5px] text-rose-400">{planApplyError.message}</div>
                        )}
                      </div>
                    )}
                    {isLast && streaming && m.content && activeTool && (
                      <div className="mt-1.5 inline-flex items-center gap-1.5 text-[10.5px] text-zinc-400">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        <span>{`${t('queryingTool')} ${activeTool}...`}</span>
                      </div>
                    )}
                    {isMsgDone && (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/60 pt-2">
                        {m.usage ? (
                          <span className="font-mono text-[9.5px] text-zinc-500">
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
                            onClick={() => exportMessageToObsidian(i)}
                            title={t('aiExportObsidianHint')}
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] transition ${
                              exportedIdx === i
                                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                                : 'border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:border-orange-500/40 hover:bg-zinc-800 hover:text-white'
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
                            onClick={() => void copyMessage(i, m.content)}
                            className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950/60 px-2 py-0.5 text-[10.5px] text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800 hover:text-white"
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

      {/* Input & Upward Model Selector */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void sendMessage()
        }}
        className="border-t border-zinc-800/80 p-3"
      >
        <div
          className={`rounded-xl border bg-zinc-900/80 p-2.5 transition-colors ${
            listening
              ? 'border-rose-500/60 focus-within:border-rose-500/70'
              : 'border-zinc-800 focus-within:border-orange-500/50'
          }`}
        >
          <textarea
            ref={inputRef}
            rows={5}
            wrap="soft"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void sendMessage()
              }
            }}
            placeholder={t('aiPlaceholder')}
            className="block w-full min-w-0 resize-none overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-words bg-transparent text-xs leading-relaxed text-zinc-100 placeholder-zinc-500 focus:outline-none"
          />

          {(listening || voiceError) && (
            <div className="mt-1.5 flex items-center gap-1.5 text-[11px]">
              {listening ? (
                <>
                  <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-rose-400" />
                  <span className="text-rose-300">
                    {t('aiVoiceListening')} ({lang.toUpperCase()})
                  </span>
                </>
              ) : (
                <span className="text-rose-400">{voiceError}</span>
              )}
            </div>
          )}

          <div className="mt-2 flex items-center justify-between gap-2 border-t border-zinc-800/70 pt-2">
            <div ref={modelMenuRef} className="relative min-w-0">
              <button
                type="button"
                disabled={streaming}
                onClick={() => setModelMenuOpen((prev) => !prev)}
                aria-label={t('aiModelLabel')}
                aria-expanded={modelMenuOpen}
                className="flex max-w-[210px] items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-zinc-700 hover:text-white disabled:opacity-50"
              >
                <span className="truncate">
                  {modelById.get(selectedModel)?.label ?? selectedModel}
                </span>
                <ChevronUp
                  className={`h-3 w-3 shrink-0 text-zinc-400 transition-transform ${
                    modelMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {modelMenuOpen && (
                <div className="absolute bottom-full left-0 z-30 mb-1.5 max-h-64 w-60 overflow-y-auto rounded-xl border border-zinc-700/80 bg-surface-elevated p-1 shadow-2xl">
                  {dropdownModels.map((m) => {
                    const active = m.id === selectedModel
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setModelMenuOpen(false)
                          void handleSelectModel(m.id)
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] transition ${
                          active
                            ? 'bg-orange-500/20 font-medium text-orange-200'
                            : 'text-zinc-300 hover:bg-zinc-800/80 hover:text-white'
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
                        setModelMenuOpen(false)
                        void handleSelectModel(selectedModel)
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
              <button
                type="button"
                onClick={toggleVoiceInput}
                disabled={!voiceSupported || streaming}
                aria-label={listening ? t('aiVoiceStop') : t('aiVoiceStart')}
                aria-pressed={listening}
                title={
                  !voiceSupported
                    ? t('aiVoiceUnsupported')
                    : listening
                      ? t('aiVoiceStop')
                      : t('aiVoiceStart')
                }
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  listening
                    ? 'border-rose-500/70 bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                    : 'border-zinc-800 bg-zinc-950/70 text-zinc-300 hover:border-zinc-700 hover:text-white'
                }`}
              >
                <Mic className={`h-3.5 w-3.5 ${listening ? 'animate-pulse' : ''}`} />
              </button>

              {streaming ? (
                <button
                  type="button"
                  onClick={stopStreaming}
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
      </form>
    </aside>
  )
}
