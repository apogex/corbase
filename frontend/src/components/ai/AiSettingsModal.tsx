import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Cpu,
  Download,
  ExternalLink,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'
import {
  api,
  type AiHardwareInfo,
  type AiModelOption,
  type AiPrivacyMode,
  type AiProviderId,
  type AiProviderPublicState,
  type AiSettingsResponse,
} from '../../api/client'
import { useI18n } from '../../i18n/context'
import { AI_PROVIDER_META, AI_PROVIDER_ORDER } from '../../utils/aiProviders'
import {
  cancelOllamaPull,
  clearOllamaPullFeedback,
  getOllamaPullSnapshot,
  startOllamaPull,
  subscribeOllamaPull,
  type OllamaPullSnapshot,
} from '../../utils/ollamaPullStore'
import { DEFAULT_PRIVACY_URL, DEFAULT_PRIVACY_URL_RU, openExternalUrl } from '../../utils/platform'
import { Alert, Badge, Button, FOCUS_RING_CLS, FormField, Input, Modal, SegmentedControl, Select } from '../ui'

interface AiSettingsModalProps {
  open: boolean
  initialProvider?: AiProviderId
  settings: AiSettingsResponse | null
  onClose: () => void
  onSettingsUpdated: (next: AiSettingsResponse) => void
}

function isLoopbackUrlInput(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim())
    const host = parsed.hostname.toLowerCase()
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.localhost')
    )
  } catch {
    return false
  }
}

function PrivacyBadge({ mode }: { mode: AiPrivacyMode }) {
  const { t } = useI18n()
  if (mode === 'local') {
    return (
      <Badge tone="info">
        <Lock className="h-3 w-3" />
        <span>{t('aiPrivacyLocalBadge')}</span>
      </Badge>
    )
  }
  if (mode === 'loopback_unverified') {
    return (
      <Badge tone="caution">
        <AlertTriangle className="h-3 w-3" />
        <span>{t('aiPrivacyLoopbackBadge')}</span>
      </Badge>
    )
  }
  return (
    <Badge tone="neutral">
      <Cloud className="h-3 w-3" />
      <span>{t('aiPrivacyCloudBadge')}</span>
    </Badge>
  )
}

function ProviderStatusDot({ state }: { state?: AiProviderPublicState }) {
  const isReady =
    state?.id === 'ollama'
      ? Boolean(state.configured && (state.model || state.enabled_models.length > 0))
      : Boolean(state?.configured)
  return (
    <span
      className={`h-2 w-2 shrink-0 rounded-full ${
        isReady ? 'bg-emerald-400' : 'bg-surface-strong'
      }`}
    />
  )
}

export function AiSettingsModal({
  open,
  initialProvider,
  settings,
  onClose,
  onSettingsUpdated,
}: AiSettingsModalProps) {
  const { lang, t } = useI18n()
  const [tab, setTab] = useState<'providers' | 'behavior'>('providers')
  const [selectedPid, setSelectedPid] = useState<AiProviderId>('gemini')

  const [apiKeyInput, setApiKeyInput] = useState('')
  const [baseUrlInput, setBaseUrlInput] = useState('')
  const [allowLan, setAllowLan] = useState(false)
  const [numCtxChoice, setNumCtxChoice] = useState<string>('auto')
  const [customModelInput, setCustomModelInput] = useState('')
  const [pinnedIds, setPinnedIds] = useState<string[]>([])
  const [liveModels, setLiveModels] = useState<AiModelOption[] | null>(null)
  const [modelsSource, setModelsSource] = useState<'live' | 'fallback'>('fallback')
  const [ollamaReachable, setOllamaReachable] = useState<boolean | null>(null)
  const [loadingModels, setLoadingModels] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)

  const [hardware, setHardware] = useState<AiHardwareInfo | null>(null)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; en: string; ru: string } | null>(null)

  // Ollama background model pull & delete state
  const [pullSnap, setPullSnap] = useState<OllamaPullSnapshot>(() => getOllamaPullSnapshot())
  const lastCompletedSeqRef = useRef(pullSnap.completedSeq)
  const onSettingsUpdatedRef = useRef(onSettingsUpdated)
  onSettingsUpdatedRef.current = onSettingsUpdated
  const pullingModel = pullSnap.model
  const pullPct = pullSnap.pct
  const pullStatusText =
    pullSnap.statusCode === 'failed'
      ? t('aiPullStatusFailed')
      : pullSnap.statusCode === 'downloading'
        ? pullSnap.statusText || t('aiPullStatusDownloading')
        : pullSnap.statusText
  const [deleteModalOpen, setDeleteModalOpen] = useState(false)
  const [deleteSelection, setDeleteSelection] = useState<string[]>([])
  const [deletingModels, setDeletingModels] = useState(false)

  useEffect(() => {
    setPullSnap(getOllamaPullSnapshot())
    return subscribeOllamaPull((next) => setPullSnap(next))
  }, [])

  const pState = settings?.providers?.[selectedPid]
  const meta = AI_PROVIDER_META[selectedPid]

  const hydrateProviderForm = (pid: AiProviderId, srcSettings: AiSettingsResponse | null) => {
    const st = srcSettings?.providers?.[pid]
    setApiKeyInput('')
    setStatusMsg(null)
    setLiveModels(null)
    setModelsSource('fallback')
    setOllamaReachable(null)
    setBaseUrlInput(st?.base_url ?? (pid === 'ollama' ? 'http://127.0.0.1:11434' : ''))
    setAllowLan(Boolean(st?.allow_lan))
    setNumCtxChoice(st?.num_ctx ? String(st.num_ctx) : 'auto')
    setCustomModelInput(st?.model ?? '')
    if (pid === 'ollama') {
      setPinnedIds(st?.enabled_models ?? [])
    } else {
      const fallbackIds = (st?.available_models ?? []).slice(0, 3).map((m) => m.id)
      setPinnedIds(st?.enabled_models?.length ? st.enabled_models : fallbackIds)
    }
    setAdvancedOpen(false)
  }

  useEffect(() => {
    if (!open) {
      // Do NOT abort Ollama pull on modal close so downloads finish in the background.
      setDeleteModalOpen(false)
      return
    }
    setTab('providers')
    const startPid = initialProvider ?? settings?.active_provider ?? 'gemini'
    setSelectedPid(startPid)
    hydrateProviderForm(startPid, settings)
    void api
      .getAiHardware()
      .then((hw) => setHardware(hw))
      .catch(() => {})
    if (startPid === 'ollama') {
      void refreshModels(startPid, false)
    }
  }, [open, initialProvider])

  const handleSelectProvider = (pid: AiProviderId) => {
    if (pid === selectedPid) return
    setSelectedPid(pid)
    hydrateProviderForm(pid, settings)
    if (pid === 'ollama' || settings?.providers?.[pid]?.configured) {
      void refreshModels(pid, false)
    }
  }

  const refreshModels = async (pid: AiProviderId = selectedPid, force = false, showFeedback = false) => {
    setLoadingModels(true)
    if (showFeedback) setStatusMsg(null)
    try {
      const res = await api.listAiModels(force, pid)
      setLiveModels(res.models)
      setModelsSource(res.source)
      if (pid === 'ollama') {
        const reachable = Boolean(res.reachable)
        setOllamaReachable(reachable)
        if (reachable) {
          const installedSet = new Set(res.models.map((m) => m.id))
          if (res.models.length === 0) {
            setPinnedIds([])
            setCustomModelInput('')
          } else {
            setPinnedIds((prev) => {
              const filtered = prev.filter((id) => installedSet.has(id))
              if (filtered.length > 0) return filtered
              return res.default_enabled?.length
                ? res.default_enabled
                : res.models.slice(0, 3).map((m) => m.id)
            })
            setCustomModelInput((prev) => (!prev || !installedSet.has(prev) ? res.models[0].id : prev))
          }
          if (showFeedback) {
            setStatusMsg({
              kind: 'ok',
              ru: `Ollama подключена: моделей ${res.models.length}`,
              en: `Ollama connected: ${res.models.length} ${res.models.length === 1 ? 'model' : 'models'}`,
            })
          }
        } else if (showFeedback) {
          setStatusMsg({
            kind: 'err',
            ru: 'Ollama не запущена или недоступна',
            en: 'Ollama is not running or unreachable',
          })
        }
      } else {
        if (res.source === 'live' && res.models.length > 0) {
          const validIds = new Set(res.models.map((m) => m.id))
          const preferred = res.default_enabled?.[0] ?? res.models[0].id
          const nextPinned =
            pinnedIds.some((id) => validIds.has(id))
              ? pinnedIds.filter((id) => validIds.has(id))
              : res.default_enabled?.length
                ? res.default_enabled
                : res.models.slice(0, 3).map((m) => m.id)
          if (!customModelInput.trim() || !validIds.has(customModelInput.trim())) {
            setCustomModelInput(preferred)
          }
          if (!pinnedIds.some((id) => validIds.has(id))) {
            setPinnedIds(nextPinned)
          }
        }
        if (showFeedback) {
          setStatusMsg({
            kind: 'ok',
            ru: `Список моделей обновлён (${res.models.length})`,
            en: `Model list refreshed (${res.models.length})`,
          })
        }
      }
      return res
    } catch {
      if (pid === 'ollama') setOllamaReachable(false)
      if (showFeedback) {
        setStatusMsg({
          kind: 'err',
          ru:
            pid === 'ollama'
              ? 'Ollama не запущена или недоступна'
              : 'Не удалось обновить список моделей',
          en:
            pid === 'ollama'
              ? 'Ollama is not running or unreachable'
              : 'Failed to refresh model list',
        })
      }
    } finally {
      setLoadingModels(false)
    }
  }

  const togglePinned = (modelId: string) => {
    setPinnedIds((prev) => {
      if (prev.includes(modelId)) {
        return prev.length <= 1 ? prev : prev.filter((id) => id !== modelId)
      }
      return [...prev, modelId]
    })
    setCustomModelInput(modelId)
  }

  const buildSavePatch = (setActive: boolean) => {
    const modelTrim = customModelInput.trim()
    const nextPinned =
      modelTrim && !pinnedIds.includes(modelTrim) ? [...pinnedIds, modelTrim] : pinnedIds
    return {
      provider: selectedPid,
      set_active: setActive,
      ...(apiKeyInput.trim() ? { api_key: apiKeyInput.trim() } : {}),
      ...(meta.supportsBaseUrl ? { base_url: baseUrlInput.trim(), allow_lan: allowLan } : {}),
      ...(selectedPid === 'ollama'
        ? numCtxChoice === 'auto'
          ? { clear_num_ctx: true }
          : { num_ctx: Number(numCtxChoice) }
        : {}),
      ...(modelTrim ? { model: modelTrim } : {}),
      ...(nextPinned.length > 0 ? { enabled_models: nextPinned } : {}),
    }
  }

  const handleSave = async (setActive: boolean) => {
    setSaving(true)
    setStatusMsg(null)
    try {
      const saved = await api.updateAiSettings(buildSavePatch(setActive))
      onSettingsUpdated(saved)
      setApiKeyInput('')
      setStatusMsg({
        kind: 'ok',
        ru: 'Настройки сохранены',
        en: 'Settings saved',
      })
      if (selectedPid === 'ollama' || saved.providers?.[selectedPid]?.configured) {
        const res = await refreshModels(selectedPid, true)
        if (selectedPid !== 'ollama' && res && res.source === 'live' && res.models.length > 0) {
          const validIds = new Set(res.models.map((m) => m.id))
          const savedModel = (saved.providers?.[selectedPid]?.model ?? saved.model ?? '').trim()
          if (!savedModel || !validIds.has(savedModel)) {
            const preferred = res.default_enabled?.[0] ?? res.models[0].id
            const nextEnabled = res.default_enabled?.length
              ? res.default_enabled
              : res.models.slice(0, 3).map((m) => m.id)
            const reconciled = await api.updateAiSettings({
              provider: selectedPid,
              set_active: setActive,
              model: preferred,
              enabled_models: nextEnabled,
            })
            onSettingsUpdated(reconciled)
            setCustomModelInput(preferred)
            setPinnedIds(nextEnabled)
          }
        }
      }
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Save failed'
      setStatusMsg({ kind: 'err', en: m, ru: m })
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    setTesting(true)
    setStatusMsg(null)
    try {
      const res = await api.testAiConnection({
        provider: selectedPid,
        ...(apiKeyInput.trim() ? { api_key: apiKeyInput.trim() } : {}),
        ...(meta.supportsBaseUrl ? { base_url: baseUrlInput.trim(), allow_lan: allowLan } : {}),
        ...(customModelInput.trim() ? { model: customModelInput.trim() } : {}),
      })
      if (selectedPid === 'ollama') {
        setOllamaReachable(res.reachable !== false)
        void refreshModels('ollama', true)
      }
      if (res.ok) {
        const latencyPart = res.latency_ms ? ` (${res.latency_ms} ms)` : ''
        const replyRu =
          selectedPid === 'ollama'
            ? `моделей: ${res.models_count ?? 0}`
            : (res.reply ?? '')
        const replyEn =
          selectedPid === 'ollama'
            ? (() => {
                const count = res.models_count ?? 0
                return `${count} ${count === 1 ? 'model' : 'models'} detected`
              })()
            : (res.reply ?? '')
        setStatusMsg({
          kind: 'ok',
          ru: `${res.model}${latencyPart}${replyRu ? `: ${replyRu}` : ''}`,
          en: `${res.model}${latencyPart}${replyEn ? `: ${replyEn}` : ''}`,
        })
      } else {
        if (selectedPid === 'ollama' && res.error_kind === 'unreachable') {
          setStatusMsg({
            kind: 'err',
            ru: 'Ollama не отвечает. Убедитесь, что приложение запущено.',
            en: 'Ollama is not reachable. Make sure the app is running.',
          })
        } else {
          setStatusMsg({
            kind: 'err',
            ru: res.error || 'Ошибка проверки подключения',
            en: res.error || 'Connection test failed',
          })
        }
      }
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Connection failed'
      setStatusMsg({ kind: 'err', en: m, ru: m })
    } finally {
      setTesting(false)
    }
  }

  const handleRemoveKey = async () => {
    setSaving(true)
    setStatusMsg(null)
    try {
      const saved = await api.updateAiSettings({ provider: selectedPid, clear_api_key: true })
      onSettingsUpdated(saved)
      setApiKeyInput('')
      setStatusMsg({
        kind: 'ok',
        ru: 'Ключ удалён',
        en: 'API key removed',
      })
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Remove failed'
      setStatusMsg({ kind: 'err', en: m, ru: m })
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    if (!open) return
    if (pullSnap.completedSeq === lastCompletedSeqRef.current) return
    lastCompletedSeqRef.current = pullSnap.completedSeq
    let cancelled = false
    void api
      .getAiSettings()
      .then((next) => {
        if (!cancelled) onSettingsUpdatedRef.current(next)
      })
      .catch(() => {})
    void refreshModels('ollama', true)
    return () => {
      cancelled = true
    }
  }, [open, pullSnap.completedSeq])

  useEffect(() => {
    if (!open) return
    if (pullSnap.completedModel) {
      const doneModel = pullSnap.completedModel
      clearOllamaPullFeedback()
      setCustomModelInput(doneModel)
      setStatusMsg({
        kind: 'ok',
        ru: `Модель ${doneModel} установлена и выбрана`,
        en: `${doneModel} installed and active`,
      })
    } else if (pullSnap.error) {
      const errText = pullSnap.error
      clearOllamaPullFeedback()
      setStatusMsg({ kind: 'err', en: errText, ru: errText })
    }
  }, [open, pullSnap.completedModel, pullSnap.error])

  const handlePullModel = (modelId: string) => {
    if (pullingModel) return
    setStatusMsg(null)
    startOllamaPull({
      model: modelId,
      baseUrl: baseUrlInput.trim() || undefined,
      allowLan,
      initialStatusText: t('aiPullStatusDownloading'),
      failedStatusText: t('aiPullStatusFailed'),
      pinnedIds,
    })
  }

  const handleBehaviorUpdate = async (patch: {
    response_style?: 'concise' | 'detailed'
    share_journal_with_ai?: boolean
    local_only_lock?: boolean
  }) => {
    try {
      const saved = await api.updateAiSettings(patch)
      onSettingsUpdated(saved)
    } catch (err) {
      const m = err instanceof Error ? err.message : 'Update failed'
      setStatusMsg({ kind: 'err', en: m, ru: m })
    }
  }

  const formatSizeMb = (mb?: number | null) => {
    if (!mb || mb <= 0) return ''
    if (mb >= 1024) return `${(mb / 1024).toFixed(1)} ${lang === 'ru' ? 'ГБ' : 'GB'}`
    return `${Math.round(mb)} ${lang === 'ru' ? 'МБ' : 'MB'}`
  }

  const handleDeleteOllamaModels = async () => {
    if (deleteSelection.length === 0 || deletingModels) return
    setDeletingModels(true)
    setStatusMsg(null)
    try {
      const res = await api.deleteOllamaModels({
        models: deleteSelection,
        base_url: baseUrlInput.trim() || undefined,
        allow_lan: allowLan,
      })
      const rem = res.remaining_models ?? []
      setLiveModels(rem)
      const remSet = new Set(rem.map((m) => m.id))
      setPinnedIds((prev) => prev.filter((id) => remSet.has(id)))
      setCustomModelInput((prev) => (prev && remSet.has(prev) ? prev : (rem[0]?.id ?? '')))
      onSettingsUpdated(res.settings)
      setDeleteModalOpen(false)
      if (res.failed.length > 0) {
        setStatusMsg({
          kind: 'err',
          ru: `Удалено: ${res.deleted.length}, ошибок: ${res.failed.length} (${res.failed[0].model}: ${res.failed[0].error})`,
          en: `Deleted: ${res.deleted.length}, failed: ${res.failed.length} (${res.failed[0].model}: ${res.failed[0].error})`,
        })
      } else {
        setStatusMsg({
          kind: 'ok',
          ru: `Удалено моделей: ${res.deleted.length}`,
          en: `Deleted ${res.deleted.length} model${res.deleted.length === 1 ? '' : 's'}`,
        })
      }
    } catch (err) {
      setDeleteModalOpen(false)
      setStatusMsg({
        kind: 'err',
        ru: err instanceof Error ? err.message : 'Не удалось удалить модели',
        en: err instanceof Error ? err.message : 'Failed to delete models',
      })
    } finally {
      setDeletingModels(false)
    }
  }

  const behaviorSegWrapCls = lang === 'ru' ? 'w-[228px] shrink-0' : 'w-[184px] shrink-0'
  const allModels = liveModels ?? pState?.available_models ?? []
  const privacyMode: AiPrivacyMode | null =
    selectedPid === 'custom'
      ? baseUrlInput.trim()
        ? isLoopbackUrlInput(baseUrlInput)
          ? 'loopback_unverified'
          : 'cloud'
        : null
      : (pState?.privacy_mode ?? (selectedPid === 'ollama' ? 'local' : 'cloud'))
  const numCtxVal = numCtxChoice === 'auto' ? hardware?.recommended_num_ctx ?? 12288 : Number(numCtxChoice)
  const shortCtxWarn = selectedPid === 'ollama' && numCtxVal < 12288

  const canSaveAndActivate =
    selectedPid === 'ollama'
      ? ollamaReachable === true && (allModels.length > 0 || Boolean(customModelInput.trim()))
      : selectedPid === 'custom'
        ? Boolean(baseUrlInput.trim())
        : Boolean(pState?.configured || apiKeyInput.trim())
  const deleteTotalMb = allModels
    .filter((m) => deleteSelection.includes(m.id))
    .reduce((sum, m) => sum + (m.size_mb ?? 0), 0)

  return (
    <>
    <Modal
      open={open}
      onClose={onClose}
      closeOnBackdrop={!deleteModalOpen}
      closeOnEscape={!deleteModalOpen}
      maxWidthClass="max-w-[760px]"
      ariaLabel={t('aiSettingsTitle')}
      className="flex max-h-[88vh] flex-col overflow-hidden p-0"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-subtle/80 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-surface-subtle/80 text-orange-400">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-primary">{t('aiSettingsTitle')}</h2>
            <p className="text-[11px] text-secondary">{t('aiSettingsSubtitle')}</p>
          </div>
        </div>
        <Button variant="ghost" size="sm" iconOnly onClick={onClose} aria-label={t('aboutClose')}>
          <X className="h-4 w-4" />
        </Button>
      </div>

      {/* Top Segmented Tabs */}
      <div className="border-b border-subtle/80 px-5 py-3">
        <SegmentedControl<'providers' | 'behavior'>
          size="lg"
          fullWidth
          ariaLabel={t('aiSettingsTitle')}
          value={tab}
          onChange={setTab}
          options={[
            { value: 'providers', label: t('aiTabProviders'), icon: <Cpu className="h-3.5 w-3.5" /> },
            { value: 'behavior', label: t('aiTabBehavior'), icon: <ShieldCheck className="h-3.5 w-3.5" /> },
          ]}
        />
      </div>

      {tab === 'providers' ? (
        <div
          className="grid min-h-[410px] flex-1 overflow-y-auto"
          style={{ gridTemplateColumns: '216px 1fr' }}
        >
          {/* Left Rail */}
          <div className="space-y-1 border-r border-subtle/80 bg-surface-canvas/45 p-3">
            <div className="px-2 pb-1 text-[11px] font-medium text-muted">
              {t('aiProvidersListLabel')}
            </div>
            {AI_PROVIDER_ORDER.map((pid) => {
              const pMeta = AI_PROVIDER_META[pid]
              const st = settings?.providers?.[pid]
              const isSelected = pid === selectedPid
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => handleSelectProvider(pid)}
                  className={`flex w-full items-center gap-2.5 rounded-panel border px-2.5 py-2 text-left transition ${FOCUS_RING_CLS} ${
                    isSelected
                      ? 'border-orange-500/75 bg-surface-elevated shadow-sm'
                      : 'border-transparent hover:bg-surface-subtle/50'
                  }`}
                >
                  <ProviderStatusDot state={st} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-primary">{pMeta.title}</div>
                    <div className="truncate text-[11px] text-muted">
                      {lang === 'ru' ? pMeta.subtitleRu : pMeta.subtitleEn}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>

          {/* Right Detail Pane */}
          <div className="flex min-w-0 flex-col gap-3.5 overflow-y-auto p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-primary">{meta.title}</h3>
                  {privacyMode && <PrivacyBadge mode={privacyMode} />}
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-secondary">
                  {privacyMode === null
                    ? t('aiPrivacyCustomUnsetDesc')
                    : privacyMode === 'local'
                      ? t('aiPrivacyLocalDesc')
                      : privacyMode === 'loopback_unverified'
                        ? t('aiPrivacyLoopbackDesc')
                        : t('aiPrivacyCloudDesc')}
                </p>
              </div>
              {selectedPid === 'ollama' ? (
                hardware && !hardware.ollama_installed ? (
                  <Button variant="secondary" size="sm" onClick={() => void openExternalUrl('https://ollama.com/download')}>
                    <Download className="h-3.5 w-3.5" />
                    <span>{t('aiOllamaDownloadBtn')}</span>
                    <ExternalLink className="h-3 w-3" />
                  </Button>
                ) : null
              ) : meta.docsUrl ? (
                <Button variant="secondary" size="sm" onClick={() => void openExternalUrl(meta.docsUrl)}>
                  <span>{t('aiGetKeyLink')}</span>
                  <ExternalLink className="h-3 w-3" />
                </Button>
              ) : null}
            </div>

            {/* Ollama Hardware Advisor + 1-click setup */}
            {selectedPid === 'ollama' && (
              <div className="space-y-2.5">
                {hardware && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-subtle/80 bg-surface-canvas/60 px-3.5 py-2.5 text-[11px]">
                    <div className="min-w-0 text-body">
                      <span className="font-medium">{t('aiHwBannerTitle')}:</span>{' '}
                      <span className="tabular-nums text-secondary">
                        {hardware.cpu_brand} · {Math.round(hardware.ram_gb)}{' '}
                        {lang === 'ru' ? 'ГБ RAM' : 'GB RAM'} · {Math.round(hardware.free_disk_gb)}{' '}
                        {lang === 'ru' ? 'ГБ свободно' : 'GB free'}
                      </span>
                    </div>
                    <Badge tone={hardware.gpu_accelerated ? 'positive' : 'caution'}>
                      <span className="tabular-nums">
                        {t('aiHwRecommended')}: {hardware.recommended_model} ·{' '}
                        {hardware.models_catalog.find((m) => m.id === hardware.recommended_model)?.size_gb ?? 4.7}{' '}
                        {lang === 'ru' ? 'ГБ' : 'GB'}
                      </span>
                    </Badge>
                  </div>
                )}

                {hardware && !hardware.gpu_accelerated && (
                  <Alert tone="caution">{t('aiHwCpuOnlyWarn')}</Alert>
                )}

                {ollamaReachable === false && (
                  <div className="rounded-panel border border-subtle bg-surface-canvas/70 p-3.5">
                    <div className="text-xs font-medium text-primary">
                      {hardware?.ollama_installed ? t('aiOllamaStoppedTitle') : t('aiOllamaMissingTitle')}
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-secondary">
                      {hardware?.ollama_installed ? t('aiOllamaStoppedDesc') : t('aiOllamaMissingDesc')}
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      {!hardware?.ollama_installed && (
                        <Button variant="secondary" size="sm" onClick={() => void openExternalUrl('https://ollama.com/download')}>
                          <Download className="h-3.5 w-3.5" />
                          <span>{t('aiOllamaDownloadBtn')}</span>
                          <ExternalLink className="h-3 w-3" />
                        </Button>
                      )}
                      <Button variant="secondary" size="sm" disabled={testing || saving} onClick={() => void handleTest()}>
                        {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                        <span>{t('aiOllamaCheckConnBtn')}</span>
                      </Button>
                    </div>
                  </div>
                )}

                {ollamaReachable === true &&
                  hardware &&
                  !allModels.some((m) => m.id === hardware.recommended_model) && (
                    <div className="rounded-panel border border-subtle bg-surface-canvas/70 p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs font-medium text-primary">
                          {allModels.length === 0
                            ? t('aiOllamaNoModelsTitle')
                            : `${t('aiHwRecommended')}: ${hardware.recommended_model}`}
                        </div>
                        {pullingModel ? (
                          <Button variant="secondary" size="sm" onClick={() => cancelOllamaPull()}>
                            {t('aiOllamaPullCancel')}
                          </Button>
                        ) : (
                          <Button variant="secondary" size="sm" onClick={() => handlePullModel(hardware.recommended_model)}>
                            <Download className="h-3.5 w-3.5 text-orange-400" />
                            <span>{t('aiOllamaPullBtn')}</span>
                          </Button>
                        )}
                      </div>
                      {pullingModel && (
                        <div className="mt-2.5 space-y-1">
                          <div className="flex items-center justify-between text-[11px] tabular-nums text-secondary">
                            <span className="truncate">{pullStatusText}</span>
                            <span>{pullPct !== null ? `${Math.round(pullPct)}%` : ''}</span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                            <div
                              className="h-full rounded-full bg-orange-500 transition-all"
                              style={{ width: `${Math.max(3, Math.min(100, pullPct ?? 10))}%` }}
                            />
                          </div>
                        </div>
                      )}
                      <p className="mt-2 text-[11px] leading-relaxed text-secondary">
                        {t('aiOllamaModelLicenseHint')}
                      </p>
                    </div>
                  )}
              </div>
            )}

            {/* Custom URL field (always visible for Custom) */}
            {selectedPid === 'custom' && (
              <FormField label={t('aiBaseUrlLabel')}>
                <Input
                  type="url"
                  value={baseUrlInput}
                  onChange={(e) => setBaseUrlInput(e.target.value)}
                  placeholder="https://api.example.com/v1"
                  className="font-mono"
                />
              </FormField>
            )}

            {/* API Key field (all except Ollama) */}
            {selectedPid !== 'ollama' && (
              <>
                <FormField
                  label={t('aiApiKeyLabel')}
                  hint={
                    pState?.key_masked
                      ? `${pState.key_source === 'ui' ? (pState.key_storage === 'keychain' ? 'Keychain' : 'secrets.json') : 'env'}: ${pState.key_masked}`
                      : undefined
                  }
                >
                  <Input
                    type="password"
                    autoComplete="off"
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder={pState?.key_masked ?? meta.keyPlaceholder}
                    className="font-mono"
                  />
                </FormField>
                <div className="rounded-panel border border-subtle/80 bg-surface-canvas/60 px-3 py-2 text-[11px] leading-relaxed text-secondary">
                  <span>{t('aiProvidersCloudPrivacyCompact')} </span>
                  <button
                    type="button"
                    onClick={() => void openExternalUrl(lang === 'ru' ? DEFAULT_PRIVACY_URL_RU : DEFAULT_PRIVACY_URL)}
                    className={`inline-flex items-center gap-1 font-medium text-orange-400 hover:underline ${FOCUS_RING_CLS}`}
                  >
                    <span>{t('aboutPrivacyPolicy')}</span>
                    <ExternalLink className="h-3 w-3" />
                  </button>
                </div>
              </>
            )}

            {/* Models */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-body-muted">
                  {selectedPid === 'ollama' ? t('aiOllamaInstalledModels') : t('aiModelLabel')}
                </label>
                <div className="flex items-center gap-2">
                  {modelsSource === 'live' && (selectedPid !== 'ollama' || allModels.length > 0) && (
                    <Badge tone="positive">
                      {selectedPid === 'ollama' ? t('aiOllamaLiveHint') : t('aiLiveModelsHint')}
                    </Badge>
                  )}
                  <button
                    type="button"
                    onClick={() => void refreshModels(selectedPid, true, true)}
                    disabled={loadingModels}
                    aria-label={lang === 'ru' ? 'Обновить список моделей' : 'Refresh model list'}
                    title={lang === 'ru' ? 'Обновить список моделей' : 'Refresh model list'}
                    className={`inline-flex h-6 w-6 items-center justify-center rounded-control text-secondary transition hover:bg-surface-subtle hover:text-primary disabled:opacity-45 ${FOCUS_RING_CLS}`}
                  >
                    <RefreshCw className={`h-3 w-3 ${loadingModels ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>
              {allModels.length > 0 && (
                <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                  {allModels.map((m) => {
                    const pinned = pinnedIds.includes(m.id)
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => togglePinned(m.id)}
                        className={`inline-flex h-7 items-center gap-1.5 rounded-control border px-2.5 text-[11px] transition ${FOCUS_RING_CLS} ${
                          pinned
                            ? 'border-focus bg-[var(--color-segment-thumb)] font-medium text-primary shadow-[var(--shadow-segment-thumb)]'
                            : 'border-subtle bg-surface-canvas text-secondary hover:border-strong hover:text-body'
                        }`}
                      >
                        {pinned && <Check className="h-3 w-3 shrink-0 text-orange-400" />}
                        <span className="font-mono">{m.label}</span>
                        {m.is_cloud && (
                          <span className="text-[11px] text-amber-300">({t('aiOllamaCloudTagWarn')})</span>
                        )}
                      </button>
                    )
                  })}
                </div>
              )}
              <Input
                type="text"
                value={customModelInput}
                onChange={(e) => setCustomModelInput(e.target.value)}
                placeholder={t('aiCustomModelPlaceholder')}
                className="font-mono"
              />
            </div>

            {/* Collapsible Advanced Section (Ollama / Custom) */}
            {meta.supportsBaseUrl && (
              <div className="rounded-panel border border-subtle/80 bg-surface-canvas/50">
                <button
                  type="button"
                  onClick={() => setAdvancedOpen((v) => !v)}
                  className={`flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-body-muted hover:text-primary ${FOCUS_RING_CLS}`}
                >
                  <span>{t('aiAdvancedLabel')}</span>
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />
                </button>
                {advancedOpen && (
                  <div className="space-y-3 border-t border-subtle/80 px-3.5 py-3">
                    {selectedPid === 'ollama' && (
                      <>
                        <FormField label={t('aiBaseUrlLabel')}>
                          <Input
                            type="url"
                            value={baseUrlInput}
                            onChange={(e) => setBaseUrlInput(e.target.value)}
                            placeholder="http://127.0.0.1:11434"
                            className="font-mono"
                          />
                        </FormField>
                        <FormField label={t('aiContextWindowLabel')}>
                          <Select
                            aria-label={t('aiContextWindowLabel')}
                            size="lg"
                            value={numCtxChoice}
                            onChange={(e) => setNumCtxChoice(e.target.value)}
                          >
                            <option value="auto">{t('aiContextWindowAuto')}</option>
                            <option value="8192">8 192</option>
                            <option value="12288">12 288</option>
                            <option value="16384">16 384</option>
                            <option value="32768">32 768</option>
                          </Select>
                        </FormField>
                        {shortCtxWarn && <Alert tone="caution">{t('aiContextShortWarn')}</Alert>}
                      </>
                    )}
                    <label className="flex cursor-pointer items-start gap-2.5 text-xs text-body">
                      <input
                        type="checkbox"
                        checked={allowLan}
                        onChange={(e) => setAllowLan(e.target.checked)}
                        className={`mt-0.5 rounded accent-orange-500 ${FOCUS_RING_CLS}`}
                      />
                      <span>
                        <span className="font-medium">{t('aiAllowLanLabel')}</span>
                        <span className="block text-[11px] text-secondary">{t('aiAllowLanHint')}</span>
                      </span>
                    </label>
                  </div>
                )}
              </div>
            )}

            {statusMsg && (
              <Alert
                tone={statusMsg.kind === 'ok' ? 'positive' : 'danger'}
                icon={
                  statusMsg.kind === 'ok' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
                  )
                }
              >
                <span className="break-words">{lang === 'ru' ? statusMsg.ru : statusMsg.en}</span>
              </Alert>
            )}
          </div>
        </div>
      ) : (
        <div className="min-h-[410px] space-y-3 p-5">
          <div className="flex items-center justify-between gap-4 rounded-panel border border-subtle/80 bg-surface-canvas/60 px-3.5 py-3">
            <div className="min-w-0">
              <div className="text-xs font-medium text-body">{t('aiResponseStyleLabel')}</div>
              <div className="text-[11px] text-secondary">{t('aiResponseStyleHint')}</div>
            </div>
            <div className={behaviorSegWrapCls}>
              <SegmentedControl<'concise' | 'detailed'>
                size="md"
                fullWidth
                ariaLabel={t('aiResponseStyleLabel')}
                value={settings?.response_style ?? 'concise'}
                onChange={(v) => void handleBehaviorUpdate({ response_style: v })}
                options={[
                  { value: 'concise', label: t('aiStyleConcise') },
                  { value: 'detailed', label: t('aiStyleDetailed') },
                ]}
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-panel border border-subtle/80 bg-surface-canvas/60 px-3.5 py-3">
            <div className="min-w-0">
              <div className="text-xs font-medium text-body">{t('aiShareJournalLabel')}</div>
              <div className="text-[11px] text-secondary">{t('aiShareJournalHint')}</div>
            </div>
            <div className={behaviorSegWrapCls}>
              <SegmentedControl<'off' | 'on'>
                size="md"
                fullWidth
                ariaLabel={t('aiShareJournalLabel')}
                value={settings?.share_journal_with_ai === false ? 'off' : 'on'}
                onChange={(v) => void handleBehaviorUpdate({ share_journal_with_ai: v === 'on' })}
                options={[
                  { value: 'off', label: t('aiShareJournalOff') },
                  { value: 'on', label: t('aiShareJournalOn') },
                ]}
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-panel border border-subtle/80 bg-surface-canvas/60 px-3.5 py-3">
            <div className="min-w-0">
              <div className="text-xs font-medium text-body">{t('aiLocalOnlyLockLabel')}</div>
              <div className="text-[11px] text-secondary">{t('aiLocalOnlyLockHint')}</div>
            </div>
            <div className={behaviorSegWrapCls}>
              <SegmentedControl<'off' | 'on'>
                size="md"
                fullWidth
                ariaLabel={t('aiLocalOnlyLockLabel')}
                value={settings?.local_only_lock ? 'on' : 'off'}
                onChange={(v) => void handleBehaviorUpdate({ local_only_lock: v === 'on' })}
                options={[
                  { value: 'off', label: t('aiLocalOnlyLockOff') },
                  { value: 'on', label: t('aiLocalOnlyLockOn') },
                ]}
              />
            </div>
          </div>

          <div className="rounded-panel border border-subtle bg-surface-canvas p-3 text-[11px] leading-relaxed text-secondary">
            <p>{t('aiPrivacyNoticeBody')}</p>
            <button
              type="button"
              onClick={() => void openExternalUrl(lang === 'ru' ? DEFAULT_PRIVACY_URL_RU : DEFAULT_PRIVACY_URL)}
              className={`mt-1.5 inline-flex items-center gap-1 font-medium text-orange-400 hover:underline ${FOCUS_RING_CLS}`}
            >
              <span>{t('aboutPrivacyPolicy')}</span>
              <ExternalLink className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      {/* Footer */}
      {tab === 'providers' && (
        <div className="flex items-center justify-between border-t border-subtle/80 px-5 py-3">
          <div>
            {selectedPid === 'ollama' &&
              ((ollamaReachable === true && allModels.length > 0) ||
                (ollamaReachable === false &&
                  Boolean(pState?.model || pState?.enabled_models?.length))) && (
                <Button
                  variant="danger"
                  size="md"
                  disabled={
                    ollamaReachable === false ||
                    saving ||
                    testing ||
                    deletingModels ||
                    Boolean(pullingModel)
                  }
                  title={
                    ollamaReachable === false
                      ? lang === 'ru'
                        ? 'Запустите Ollama, чтобы удалить локальные модели'
                        : 'Start Ollama to delete local models'
                      : undefined
                  }
                  onClick={() => {
                    setDeleteSelection(allModels.map((m) => m.id))
                    setDeleteModalOpen(true)
                  }}
                >
                  {t('aiOllamaDeleteModelsBtn')}
                </Button>
              )}
            {selectedPid !== 'ollama' && pState?.has_ui_key && (
              <Button variant="danger" size="md" disabled={saving || testing} onClick={() => void handleRemoveKey()}>
                {t('aiClearKey')}
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="md" disabled={saving || testing} onClick={() => void handleTest()}>
              {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>{testing ? t('aiTesting') : t('aiTestConnection')}</span>
            </Button>
            <Button
              variant="primary"
              size="md"
              disabled={saving || testing || !canSaveAndActivate}
              onClick={() => void handleSave(true)}
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>{t('aiSaveAndActivate')}</span>
            </Button>
          </div>
        </div>
      )}
    </Modal>

    <Modal
      open={deleteModalOpen}
      onClose={() => {
        if (!deletingModels) setDeleteModalOpen(false)
      }}
      closeOnBackdrop={!deletingModels}
      closeOnEscape={!deletingModels}
      maxWidthClass="max-w-[440px]"
      ariaLabel={t('aiOllamaDeleteTitle')}
      className="p-5"
    >
      <div className="flex items-center justify-between gap-3 border-b border-subtle/80 pb-3.5">
        <h3 className="text-sm font-semibold text-primary">{t('aiOllamaDeleteTitle')}</h3>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          disabled={deletingModels}
          onClick={() => setDeleteModalOpen(false)}
          aria-label={t('aboutClose')}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
      <div className="mt-3.5 space-y-3">
        <p className="text-xs leading-relaxed text-secondary">{t('aiOllamaDeleteDesc')}</p>
        <div className="max-h-52 space-y-1.5 overflow-y-auto rounded-panel border border-subtle/80 bg-surface-canvas/60 p-2.5">
          {allModels.map((m) => {
            const checked = deleteSelection.includes(m.id)
            const sizeTxt = formatSizeMb(m.size_mb)
            return (
              <label
                key={m.id}
                className="flex cursor-pointer items-center justify-between gap-2.5 rounded-control px-2 py-1.5 hover:bg-surface-subtle/50"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={deletingModels}
                    onChange={() =>
                      setDeleteSelection((prev) =>
                        prev.includes(m.id) ? prev.filter((id) => id !== m.id) : [...prev, m.id],
                      )
                    }
                    className={`rounded accent-orange-500 ${FOCUS_RING_CLS}`}
                  />
                  <span className="truncate font-mono text-xs text-primary">{m.label}</span>
                </span>
                {sizeTxt && (
                  <span className="shrink-0 text-[11px] tabular-nums text-secondary">{sizeTxt}</span>
                )}
              </label>
            )
          })}
        </div>
        {deleteTotalMb > 0 && (
          <div className="flex items-center justify-between text-xs text-secondary">
            <span>{t('aiOllamaDeleteTotal')}</span>
            <span className="font-medium tabular-nums text-body">{formatSizeMb(deleteTotalMb)}</span>
          </div>
        )}
      </div>
      <div className="mt-4 flex items-center justify-end gap-2 border-t border-subtle/80 pt-3.5">
        <Button variant="secondary" size="md" disabled={deletingModels} onClick={() => setDeleteModalOpen(false)}>
          {t('journalCancel')}
        </Button>
        <Button
          variant="danger-solid"
          size="md"
          disabled={deleteSelection.length === 0 || deletingModels}
          onClick={() => void handleDeleteOllamaModels()}
        >
          {deletingModels ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          <span>{t('aiOllamaDeleteConfirm')}</span>
        </Button>
      </div>
    </Modal>
    </>
  )
}
