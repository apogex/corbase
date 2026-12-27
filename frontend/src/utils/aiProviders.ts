import type {
  AiModelOption,
  AiPrivacyMode,
  AiProviderId,
  AiSettingsResponse,
} from '../api/client'
import type { Lang } from '../i18n/translations'

export const AI_PROVIDER_ORDER: AiProviderId[] = [
  'gemini',
  'ollama',
  'openai',
  'anthropic',
  'openrouter',
  'custom',
]

export interface AiProviderMeta {
  id: AiProviderId
  title: string
  subtitleEn: string
  subtitleRu: string
  requiresKey: boolean
  supportsBaseUrl: boolean
  isLocalPreset: boolean
  keyPlaceholder: string
  docsUrl: string
}

export const AI_PROVIDER_META: Record<AiProviderId, AiProviderMeta> = {
  gemini: {
    id: 'gemini',
    title: 'Google Gemini',
    subtitleEn: 'Cloud API (AI Studio)',
    subtitleRu: 'Облако (AI Studio)',
    requiresKey: true,
    supportsBaseUrl: false,
    isLocalPreset: false,
    keyPlaceholder: 'AIza...',
    docsUrl: 'https://aistudio.google.com/apikey',
  },
  ollama: {
    id: 'ollama',
    title: 'Ollama (Local)',
    subtitleEn: 'On this device, offline',
    subtitleRu: 'На устройстве, офлайн',
    requiresKey: false,
    supportsBaseUrl: true,
    isLocalPreset: true,
    keyPlaceholder: '',
    docsUrl: 'https://ollama.com/download',
  },
  openai: {
    id: 'openai',
    title: 'OpenAI',
    subtitleEn: 'Cloud API (GPT-5)',
    subtitleRu: 'Облако (GPT-5)',
    requiresKey: true,
    supportsBaseUrl: false,
    isLocalPreset: false,
    keyPlaceholder: 'sk-...',
    docsUrl: 'https://platform.openai.com/api-keys',
  },
  anthropic: {
    id: 'anthropic',
    title: 'Anthropic Claude',
    subtitleEn: 'Native Messages API',
    subtitleRu: 'Нативный Messages API',
    requiresKey: true,
    supportsBaseUrl: false,
    isLocalPreset: false,
    keyPlaceholder: 'sk-ant-...',
    docsUrl: 'https://console.anthropic.com/settings/keys',
  },
  openrouter: {
    id: 'openrouter',
    title: 'OpenRouter',
    subtitleEn: 'Free and multi-model hub',
    subtitleRu: 'Бесплатные и разные модели',
    requiresKey: true,
    supportsBaseUrl: false,
    isLocalPreset: false,
    keyPlaceholder: 'sk-or-...',
    docsUrl: 'https://openrouter.ai/keys',
  },
  custom: {
    id: 'custom',
    title: 'Custom Endpoint',
    subtitleEn: 'OpenAI-compatible API',
    subtitleRu: 'Совместимый с OpenAI',
    requiresKey: false,
    supportsBaseUrl: true,
    isLocalPreset: false,
    keyPlaceholder: 'sk-...',
    docsUrl: '',
  },
}

export interface GroupedSwitcherSection {
  provider: AiProviderId
  title: string
  privacyMode: AiPrivacyMode
  models: AiModelOption[]
}

export function buildGroupedModelOptions(
  settings: AiSettingsResponse | null,
  activeProvider: AiProviderId,
  activeModels: AiModelOption[],
  lang: Lang,
  opts?: { ollamaInstalled?: AiModelOption[] | null; ollamaReachable?: boolean | null },
): GroupedSwitcherSection[] {
  const providersMap = settings?.providers
  if (!providersMap) {
    if (activeModels.length === 0) return []
    const meta = AI_PROVIDER_META[activeProvider]
    return [
      {
        provider: activeProvider,
        title: meta.title,
        privacyMode: settings?.privacy_mode ?? (activeProvider === 'ollama' ? 'local' : 'cloud'),
        models: activeModels,
      },
    ]
  }

  const sections: GroupedSwitcherSection[] = []
  const orderedIds: AiProviderId[] = [
    ...AI_PROVIDER_ORDER.filter((id) => providersMap[id]?.privacy_mode === 'local'),
    ...AI_PROVIDER_ORDER.filter((id) => providersMap[id]?.privacy_mode !== 'local'),
  ]

  for (const pid of orderedIds) {
    const pState = providersMap[pid]
    if (!pState || !pState.configured) continue
    if (settings?.local_only_lock && pState.privacy_mode !== 'local') continue

    const isActive = pid === activeProvider
    const models: AiModelOption[] = []
    const seen = new Set<string>()
    let ollamaOfflineActive = false

    if (pid === 'ollama' && opts?.ollamaInstalled != null) {
      if (opts.ollamaInstalled.length === 0) {
        if (isActive && opts.ollamaReachable === false && pState.model) {
          ollamaOfflineActive = true
          models.push({ id: pState.model, label: pState.model, tier: 'custom' })
        } else {
          continue
        }
      } else {
        const installedById = new Map(opts.ollamaInstalled.map((m) => [m.id, m]))
        const pinnedInstalled = pState.enabled_models.filter((id) => installedById.has(id))
        const pickList =
          pinnedInstalled.length > 0
            ? pinnedInstalled.map((id) => installedById.get(id)!)
            : opts.ollamaInstalled
        for (const m of pickList) {
          if (!m.id || seen.has(m.id)) continue
          seen.add(m.id)
          models.push(m)
        }
      }
    } else {
      const sourceModels = isActive && activeModels.length > 0 ? activeModels : pState.available_models
      const byId = new Map(sourceModels.map((m) => [m.id, m]))
      const pinnedIds =
        pState.enabled_models.length > 0
          ? pState.enabled_models
          : pState.model
            ? [pState.model]
            : sourceModels.slice(0, 3).map((m) => m.id)

      for (const id of pinnedIds) {
        if (!id || seen.has(id)) continue
        seen.add(id)
        models.push(byId.get(id) ?? { id, label: id, tier: 'custom' })
      }
      if (pState.model && !seen.has(pState.model)) {
        models.unshift(byId.get(pState.model) ?? { id: pState.model, label: pState.model, tier: 'custom' })
      }
    }

    if (models.length === 0) continue

    const meta = AI_PROVIDER_META[pid]
    const title =
      pid === 'ollama' && ollamaOfflineActive
        ? lang === 'ru'
          ? 'На устройстве · Ollama (не запущена)'
          : 'On this device · Ollama (not running)'
        : pid === 'ollama' && pState.privacy_mode === 'local'
          ? lang === 'ru'
            ? 'На устройстве · Ollama'
            : 'On this device · Ollama'
          : meta.title
    sections.push({
      provider: pid,
      title,
      privacyMode: pState.privacy_mode,
      models,
    })
  }

  return sections
}

export function shouldWarnLocalToCloudSwitch(
  sessionHadLocalAssistant: boolean,
  nextPrivacyMode: AiPrivacyMode,
): boolean {
  return sessionHadLocalAssistant && nextPrivacyMode !== 'local'
}
