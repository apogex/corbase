import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { translations } from '../src/i18n/translations'
import {
  buildGroupedModelOptions,
  shouldWarnLocalToCloudSwitch,
} from '../src/utils/aiProviders'
import type { AiSettingsResponse } from '../src/api/client'

test('buildGroupedModelOptions orders local providers first and respects local_only_lock', () => {
  const settings: AiSettingsResponse = {
    active_provider: 'ollama',
    privacy_mode: 'local',
    local_only_lock: false,
    configured: true,
    key_source: 'none',
    key_masked: null,
    has_ui_key: false,
    has_env_key: false,
    model: 'qwen2.5:7b',
    response_style: 'concise',
    enabled_models: ['qwen2.5:7b'],
    available_models: [{ id: 'qwen2.5:7b', label: 'Qwen 2.5 7B', tier: 'balanced' }],
    providers: {
      gemini: {
        id: 'gemini',
        configured: true,
        privacy_mode: 'cloud',
        key_source: 'ui',
        key_masked: 'AIza...1234',
        has_ui_key: true,
        has_env_key: false,
        base_url: '',
        num_ctx: null,
        allow_lan: false,
        model: 'gemini-2.5-pro',
        enabled_models: ['gemini-2.5-pro', 'gemini-2.5-flash'],
        available_models: [
          { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', tier: 'pro' },
          { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', tier: 'flash' },
        ],
      },
      ollama: {
        id: 'ollama',
        configured: true,
        privacy_mode: 'local',
        key_source: 'none',
        key_masked: null,
        has_ui_key: false,
        has_env_key: false,
        base_url: 'http://127.0.0.1:11434',
        num_ctx: null,
        allow_lan: false,
        model: 'qwen2.5:7b',
        enabled_models: ['qwen2.5:7b', 'qwen2.5:3b'],
        available_models: [
          { id: 'qwen2.5:7b', label: 'qwen2.5:7b', tier: 'balanced' },
          { id: 'qwen2.5:3b', label: 'qwen2.5:3b', tier: 'fast' },
        ],
      },
      openai: {
        id: 'openai',
        configured: false,
        privacy_mode: 'cloud',
        key_source: 'none',
        key_masked: null,
        has_ui_key: false,
        has_env_key: false,
        base_url: '',
        num_ctx: null,
        allow_lan: false,
        model: 'gpt-4.1',
        enabled_models: [],
        available_models: [],
      },
      anthropic: {
        id: 'anthropic',
        configured: false,
        privacy_mode: 'cloud',
        key_source: 'none',
        key_masked: null,
        has_ui_key: false,
        has_env_key: false,
        base_url: '',
        num_ctx: null,
        allow_lan: false,
        model: 'claude-sonnet-4-20250514',
        enabled_models: [],
        available_models: [],
      },
      openrouter: {
        id: 'openrouter',
        configured: false,
        privacy_mode: 'cloud',
        key_source: 'none',
        key_masked: null,
        has_ui_key: false,
        has_env_key: false,
        base_url: '',
        num_ctx: null,
        allow_lan: false,
        model: '',
        enabled_models: [],
        available_models: [],
      },
      custom: {
        id: 'custom',
        configured: false,
        privacy_mode: 'cloud',
        key_source: 'none',
        key_masked: null,
        has_ui_key: false,
        has_env_key: false,
        base_url: '',
        num_ctx: null,
        allow_lan: false,
        model: '',
        enabled_models: [],
        available_models: [],
      },
    },
  }

  const sections = buildGroupedModelOptions(settings, 'ollama', [], 'ru')
  assert.equal(sections.length, 2)
  assert.equal(sections[0].provider, 'ollama')
  assert.equal(sections[1].provider, 'gemini')

  const locked = buildGroupedModelOptions({ ...settings, local_only_lock: true }, 'ollama', [], 'en')
  assert.equal(locked.length, 1)
  assert.equal(locked[0].provider, 'ollama')

  // Uninstalled Ollama models must be hidden when live installed list is known
  const withStalePins: AiSettingsResponse = {
    ...settings,
    providers: {
      ...settings.providers,
      ollama: {
        ...settings.providers.ollama,
        model: 'llama3.2:3b',
        enabled_models: ['qwen2.5:7b', 'qwen2.5:3b', 'llama3.2:3b'],
      },
    },
  }
  const filtered = buildGroupedModelOptions(withStalePins, 'ollama', [], 'ru', {
    ollamaInstalled: [{ id: 'qwen2.5:7b', label: 'qwen2.5:7b', tier: 'balanced' }],
  })
  assert.equal(filtered[0].provider, 'ollama')
  assert.deepEqual(filtered[0].models.map((m) => m.id), ['qwen2.5:7b'])

  const noneInstalled = buildGroupedModelOptions(withStalePins, 'ollama', [], 'ru', {
    ollamaInstalled: [],
  })
  assert.equal(noneInstalled.some((s) => s.provider === 'ollama'), false)

  // Offline active Ollama keeps its active model pill visible with "(не запущена)" header
  const offlineActive = buildGroupedModelOptions(withStalePins, 'ollama', [], 'ru', {
    ollamaInstalled: [],
    ollamaReachable: false,
  })
  assert.equal(offlineActive[0].provider, 'ollama')
  assert.ok(offlineActive[0].title.includes('не запущена'))
  assert.deepEqual(offlineActive[0].models.map((m) => m.id), ['llama3.2:3b'])

  // Offline inactive Ollama stays hidden
  const offlineInactive = buildGroupedModelOptions(withStalePins, 'gemini', [], 'en', {
    ollamaInstalled: [],
    ollamaReachable: false,
  })
  assert.equal(offlineInactive.some((s) => s.provider === 'ollama'), false)
})

test('shouldWarnLocalToCloudSwitch warns only when moving away from local history', () => {
  assert.equal(shouldWarnLocalToCloudSwitch(false, 'cloud'), false)
  assert.equal(shouldWarnLocalToCloudSwitch(true, 'local'), false)
  assert.equal(shouldWarnLocalToCloudSwitch(true, 'cloud'), true)
  assert.equal(shouldWarnLocalToCloudSwitch(true, 'loopback_unverified'), true)
})

test('FEAT-15 translations obey Quiet Precision & UI-29 (zero em-dashes, no Вкл/Выкл)', () => {
  assert.equal(translations.ru.aiShareJournalOn, 'Включено')
  assert.equal(translations.ru.aiShareJournalOff, 'Выключено')
  assert.equal(translations.en.aiHwCpuOnlyWarn.includes('Apple Silicon'), false)
  assert.equal(translations.ru.aiHwCpuOnlyWarn.includes('Apple Silicon'), false)
  assert.ok(translations.en.aiHwVramUnit.length > 0)
  assert.ok(translations.ru.aiHwVramUnit.length > 0)
  assert.ok(!String(translations.ru.aiSettingsTitle).includes('Gemini'))
  assert.ok(!String(translations.en.aiSettingsTitle).includes('Gemini'))
  assert.ok(String(translations.ru.backupsNoSecretsWarn).length > 10)
  assert.ok(String(translations.en.backupsNoSecretsWarn).length > 10)

  const composerSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ai/AiComposer.tsx'),
    'utf-8',
  )
  assert.equal(composerSrc.includes('bg-orange-500/20'), false, 'AiComposer must not use orange wash')
  assert.equal(composerSrc.includes('medicalDisclaimerCompact'), true, 'AiComposer must display medical disclaimer')
})

test('Pass-2 AI/i18n invariants: exact EN/RU key symmetry, zero em-dashes, removed aiOllamaPulling, trimmed RU parentheticals', () => {
  const enKeys = Object.keys(translations.en).sort()
  const ruKeys = Object.keys(translations.ru).sort()
  assert.deepEqual(ruKeys, enKeys, 'EN and RU translation keys must match exactly')

  const translationsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/i18n/translations.ts'),
    'utf-8',
  )
  assert.equal(translationsSrc.includes('\u2014'), false, 'translations.ts must contain zero em-dashes')
  assert.equal('aiOllamaPulling' in translations.en, false)
  assert.equal('aiOllamaPulling' in translations.ru, false)

  assert.equal(translations.en.bpPulsePressureFormula, 'Sys - Dia')
  assert.equal(translations.ru.bpPulsePressureFormula, 'Сис - Диас')
  assert.equal(translations.ru.coreSleep, 'Базовый сон')
  assert.equal(translations.ru.chartStrain, 'Напряжение')
  assert.equal(translations.ru.sleepWeight, 'Вес сна')
  assert.equal(translations.ru.updatesManualReadonlyHint.includes('(Applications)'), false)
  assert.ok(translations.ru.updatesManualReadonlyHint.includes('«Программы»'))

  const drawerSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AiDrawer.tsx'),
    'utf-8',
  )
  assert.ok(drawerSrc.includes('reader.cancel()'))
  assert.ok(drawerSrc.includes('reader.releaseLock()'))
  assert.ok(drawerSrc.includes('modelsReqSeqRef'))
  assert.ok(drawerSrc.includes('{settingsOpen && ('))
  assert.equal(drawerSrc.includes("'Loopback'"), false)
  assert.equal(drawerSrc.includes("lang === 'ru'"), false)

  const modalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ai/AiSettingsModal.tsx'),
    'utf-8',
  )
  assert.ok(modalSrc.includes('modelsReqSeqRef'))
  assert.ok(modalSrc.includes('selectedPidRef'))
  assert.equal(modalSrc.includes('statusMsg.ru'), false)
  assert.equal(modalSrc.includes('pMeta.subtitleRu'), false)
})
