import { AlertTriangle, Check, CheckCircle2, KeyRound, RefreshCw } from 'lucide-react'
import type { AiModelOption, AiSettingsResponse } from '../../api/client'
import { useI18n } from '../../i18n/context'
import { DEFAULT_PRIVACY_URL, DEFAULT_PRIVACY_URL_RU, openExternalUrl } from '../../utils/platform'
import { SegmentedControl } from '../ui'

interface AiSettingsPanelProps {
  aiSettings: AiSettingsResponse | null
  isConfigured: boolean
  apiKeyInput: string
  onApiKeyInputChange: (val: string) => void
  allModels: AiModelOption[]
  pinnedIds: string[]
  modelsSource: 'live' | 'fallback'
  loadingModels: boolean
  onRefreshModels: () => void
  onTogglePinnedModel: (modelId: string) => void
  customModelInput: string
  onCustomModelInputChange: (val: string) => void
  onSelectResponseStyle: (style: 'concise' | 'detailed') => void
  onSelectShareJournal: (val: 'on' | 'off') => void
  savingSettings: boolean
  testingConn: boolean
  onSaveSettings: () => void
  onTestConnection: () => void
  onClearUiKey: () => void
  settingsMsg: { kind: 'ok' | 'err'; text: string } | null
}

export function AiSettingsPanel({
  aiSettings,
  isConfigured,
  apiKeyInput,
  onApiKeyInputChange,
  allModels,
  pinnedIds,
  modelsSource,
  loadingModels,
  onRefreshModels,
  onTogglePinnedModel,
  customModelInput,
  onCustomModelInputChange,
  onSelectResponseStyle,
  onSelectShareJournal,
  savingSettings,
  testingConn,
  onSaveSettings,
  onTestConnection,
  onClearUiKey,
  settingsMsg,
}: AiSettingsPanelProps) {
  const { lang, t } = useI18n()

  return (
    <div className="space-y-2.5 border-b border-subtle/80 bg-surface-panel/70 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-body">
          <KeyRound className="h-3.5 w-3.5 text-orange-400" />
          <span>{t('aiSettingsTitle')}</span>
        </div>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
            isConfigured
              ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border border-amber-500/30 bg-amber-500/10 text-amber-300'
          }`}
        >
          {isConfigured ? t('aiConfiguredBadge') : t('aiNotConfiguredBadge')}
        </span>
      </div>

      {aiSettings?.key_masked && (
        <div className="flex items-center justify-between text-[11px] text-secondary">
          <span>
            {aiSettings.key_source === 'ui'
              ? aiSettings.key_storage === 'keychain'
                ? t('aiApiKeySavedKeychainHint')
                : t('aiApiKeySavedHint')
              : t('aiEnvKeyHint')}
          </span>
          <code className="rounded bg-surface-canvas/80 px-1.5 py-0.5 font-mono text-[11px] text-body-muted">
            {aiSettings.key_masked}
          </code>
        </div>
      )}

      <div>
        <label className="mb-1 block text-[11px] text-secondary">{t('aiApiKeyLabel')}</label>
        <input
          type="password"
          autoComplete="off"
          value={apiKeyInput}
          onChange={(e) => onApiKeyInputChange(e.target.value)}
          placeholder={
            aiSettings?.key_masked ? `${aiSettings.key_masked} (${t('aiApiKeyPlaceholder')})` : t('aiApiKeyPlaceholder')
          }
          className="w-full rounded-control border border-subtle bg-surface-canvas px-2.5 py-1.5 font-mono text-[11.5px] text-primary placeholder-muted focus:border-focus focus:outline-none"
        />
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label className="text-[11px] text-secondary">
            {t('aiModelLabel')}{' '}
            <span className="text-muted">
              ({pinnedIds.length}/{allModels.length})
            </span>
          </label>
          <div className="flex items-center gap-1.5">
            {modelsSource === 'live' && (
              <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[11px] text-emerald-300">
                {t('aiLiveModelsHint')}
              </span>
            )}
            <button
              type="button"
              onClick={onRefreshModels}
              disabled={loadingModels}
              title={t('aiRefreshModels')}
              className="rounded p-0.5 text-secondary transition hover:bg-surface-subtle hover:text-body disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${loadingModels ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
        <p className="mb-1.5 text-[11px] text-muted">{t('aiModelsToggleHint')}</p>
        <div className="mb-1.5 flex max-h-36 flex-wrap gap-1 overflow-y-auto">
          {allModels.map((m) => {
            const pinned = pinnedIds.includes(m.id)
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onTogglePinnedModel(m.id)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition ${
                  pinned
                    ? 'border-focus bg-[var(--color-segment-thumb)] text-primary shadow-[var(--shadow-segment-thumb)]'
                    : 'border-subtle bg-surface-canvas text-secondary hover:border-strong hover:text-body'
                }`}
              >
                {pinned && <Check className="h-2.5 w-2.5 shrink-0 text-orange-400" />}
                <span>{m.label}</span>
              </button>
            )
          })}
        </div>
        <input
          type="text"
          value={customModelInput}
          onChange={(e) => onCustomModelInputChange(e.target.value)}
          placeholder={t('aiCustomModelPlaceholder')}
          className="w-full rounded-control border border-subtle bg-surface-canvas px-2.5 py-1 font-mono text-[11px] text-body placeholder-muted focus:border-focus focus:outline-none"
        />
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label className="text-[11px] text-secondary">{t('aiResponseStyleLabel')}</label>
          <SegmentedControl
            size="sm"
            equalWidth
            className={lang === 'ru' ? 'w-[168px] shrink-0' : 'w-[148px] shrink-0'}
            ariaLabel={t('aiResponseStyleLabel')}
            value={aiSettings?.response_style ?? 'concise'}
            onChange={onSelectResponseStyle}
            options={[
              { value: 'concise' as const, label: t('aiStyleConcise') },
              { value: 'detailed' as const, label: t('aiStyleDetailed') },
            ]}
          />
        </div>
        <p className="text-[11px] leading-snug text-muted">{t('aiResponseStyleHint')}</p>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label className="text-[11px] text-secondary">{t('aiShareJournalLabel')}</label>
          <SegmentedControl
            size="sm"
            equalWidth
            className={lang === 'ru' ? 'w-[168px] shrink-0' : 'w-[148px] shrink-0'}
            ariaLabel={t('aiShareJournalLabel')}
            value={aiSettings?.share_journal_with_ai === false ? 'off' : 'on'}
            onChange={onSelectShareJournal}
            options={[
              { value: 'off' as const, label: t('aiShareJournalOff') },
              { value: 'on' as const, label: t('aiShareJournalOn') },
            ]}
          />
        </div>
        <p className="text-[11px] leading-snug text-muted">{t('aiShareJournalHint')}</p>
      </div>

      <div className="rounded-panel border border-subtle bg-surface-canvas p-2.5 text-[11px] leading-relaxed text-secondary">
        <p>{t('aiPrivacyNoticeBody')}</p>
        <button
          type="button"
          onClick={() => void openExternalUrl(lang === 'ru' ? DEFAULT_PRIVACY_URL_RU : DEFAULT_PRIVACY_URL)}
          className="mt-1 inline-flex items-center font-medium text-orange-400 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/70"
        >
          {t('aboutPrivacyPolicy')}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <button
          type="button"
          onClick={onSaveSettings}
          disabled={savingSettings || testingConn}
          className="rounded-lg bg-orange-500 px-2.5 py-1 text-[11px] font-semibold text-black transition hover:bg-orange-400 disabled:opacity-50"
        >
          {savingSettings ? '...' : t('aiSaveKey')}
        </button>
        <button
          type="button"
          onClick={onTestConnection}
          disabled={savingSettings || testingConn}
          className="rounded-lg border border-strong bg-surface-subtle px-2.5 py-1 text-[11px] font-medium text-body transition hover:bg-surface-strong disabled:opacity-50"
        >
          {testingConn ? t('aiTesting') : t('aiTestConnection')}
        </button>
        {aiSettings?.has_ui_key && (
          <button
            type="button"
            onClick={onClearUiKey}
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
  )
}
