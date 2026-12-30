import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react'
import {
  ApiHttpError,
  api,
  type AiQuickPromptBasePack,
  type AiQuickPromptOrderScope,
  type AiQuickPromptScope,
  type AiQuickPromptsPrefs,
} from '../../api/client'
import { useI18n } from '../../i18n/context'
import {
  MAX_CUSTOM_QUICK_PROMPTS,
  QUICK_PROMPT_TEXT_MAX_LEN,
  QUICK_PROMPT_TITLE_MAX_LEN,
  cleanSingleLineTitle,
  clearBuiltinOverride,
  countVisiblePromptsByScope,
  deleteCustomPrompt,
  generateCustomPromptId,
  movePromptInScope,
  normalizeQuickPromptsPrefs,
  profilePresetToBasePack,
  resolveActivePromptScope,
  resolveScopePromptsForEditor,
  setQuickPromptsBasePack,
  toggleBuiltinHidden,
  upsertBuiltinOverride,
  upsertCustomPrompt,
  validatePromptDraft,
  type ResolvedQuickPrompt,
} from '../../utils/aiQuickPrompts'
import { PROMPT_SCREEN_SECTIONS } from '../../utils/navigationSections'
import type { ProfilePresetId } from '../../utils/summaryLayout'
import { Alert, Badge, Button, FOCUS_RING_CLS, FormField, Input, Select, Textarea } from '../ui'

interface AiQuickPromptsTabProps {
  currentView: string
  profilePreset: ProfilePresetId
  initialPrefs?: AiQuickPromptsPrefs | null
  initialAddMode?: boolean
  hasPendingTabSwitch?: boolean
  onConfirmPendingTabSwitch?: () => void
  onCancelPendingTabSwitch?: () => void
  onDirtyChange?: (dirty: boolean) => void
  onPromptsUpdated: (next: AiQuickPromptsPrefs) => void
  onClose: () => void
}

type PendingLocalIntent =
  | { type: 'scope'; scope: AiQuickPromptOrderScope }
  | { type: 'edit'; itemId: string }
  | { type: 'base_pack'; pack: AiQuickPromptBasePack }
  | { type: 'reset' }

type EditorFormState =
  | {
      mode: 'add'
      title: string
      prompt: string
      scope: AiQuickPromptScope
      origTitle: string
      origPrompt: string
      origScope: AiQuickPromptScope
    }
  | {
      mode: 'edit_builtin'
      id: string
      title: string
      prompt: string
      origTitle: string
      origPrompt: string
    }
  | {
      mode: 'edit_custom'
      id: string
      title: string
      prompt: string
      scope: AiQuickPromptScope
      origTitle: string
      origPrompt: string
      origScope: AiQuickPromptScope
    }

function isFormModified(form: EditorFormState | null): boolean {
  if (!form) return false
  if (form.title !== form.origTitle || form.prompt !== form.origPrompt) return true
  if (form.mode !== 'edit_builtin' && form.scope !== form.origScope) return true
  return false
}

export function AiQuickPromptsTab({
  currentView,
  profilePreset,
  initialPrefs,
  initialAddMode = false,
  hasPendingTabSwitch = false,
  onConfirmPendingTabSwitch,
  onCancelPendingTabSwitch,
  onDirtyChange,
  onPromptsUpdated,
  onClose,
}: AiQuickPromptsTabProps) {
  const { lang, t } = useI18n()
  const [prefs, setPrefs] = useState<AiQuickPromptsPrefs>(() =>
    normalizeQuickPromptsPrefs(initialPrefs),
  )
  const [selectedScope, setSelectedScope] = useState<AiQuickPromptOrderScope>(() =>
    resolveActivePromptScope(currentView),
  )
  const [form, setForm] = useState<EditorFormState | null>(() => {
    if (!initialAddMode) return null
    const startScope = resolveActivePromptScope(currentView)
    const defaultScope: AiQuickPromptScope = startScope === 'default' ? 'all' : startScope
    return {
      mode: 'add',
      title: '',
      prompt: '',
      scope: defaultScope,
      origTitle: '',
      origPrompt: '',
      origScope: defaultScope,
    }
  })
  const [formErrors, setFormErrors] = useState<{
    title?: string
    prompt?: string
    limit?: string
  }>({})
  const [saveError, setSaveError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [confirmDeleteAllItem, setConfirmDeleteAllItem] = useState<ResolvedQuickPrompt | null>(null)
  const [pendingLocalIntent, setPendingLocalIntent] = useState<PendingLocalIntent | null>(null)
  const rightPaneRef = useRef<HTMLDivElement>(null)
  const inlineEditRef = useRef<HTMLDivElement>(null)
  const discardBannerRef = useRef<HTMLDivElement>(null)
  const deleteBannerRef = useRef<HTMLDivElement>(null)
  const resetBannerRef = useRef<HTMLDivElement>(null)
  const mountedRef = useRef(true)
  const busyRef = useRef(false)
  const lastInitialPrefsRef = useRef<AiQuickPromptsPrefs | null | undefined>(initialPrefs)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const scrollPaneToTop = () => {
    rightPaneRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const editingItemId = form && form.mode !== 'add' ? form.id : null

  useEffect(() => {
    if (editingItemId) {
      inlineEditRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }, [editingItemId])

  useEffect(() => {
    if (hasPendingTabSwitch) {
      scrollPaneToTop()
    }
  }, [hasPendingTabSwitch])

  useEffect(() => {
    if (initialPrefs === lastInitialPrefsRef.current) return
    lastInitialPrefsRef.current = initialPrefs
    setPrefs(normalizeQuickPromptsPrefs(initialPrefs))
  }, [initialPrefs])

  const dirty = isFormModified(form)
  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  useEffect(() => {
    if (!dirty) {
      setPendingLocalIntent(null)
      onCancelPendingTabSwitch?.()
    }
  }, [dirty, onCancelPendingTabSwitch])

  useEffect(() => {
    return () => {
      onDirtyChange?.(false)
    }
  }, [onDirtyChange])

  const activeBasePack: AiQuickPromptBasePack =
    prefs.base_pack ?? profilePresetToBasePack(profilePreset)

  const visibleCountByScope = useMemo(
    () => countVisiblePromptsByScope(prefs, activeBasePack),
    [prefs, activeBasePack],
  )

  const scopeItems = useMemo(
    () =>
      resolveScopePromptsForEditor({
        scope: selectedScope,
        profilePreset: activeBasePack,
        lang,
        prefs,
      }),
    [selectedScope, activeBasePack, lang, prefs],
  )

  useEffect(() => {
    if (form && form.mode !== 'add' && !scopeItems.some((item) => item.id === form.id)) {
      setForm(null)
      setFormErrors({})
    }
  }, [form, scopeItems])

  const activeRailMeta =
    PROMPT_SCREEN_SECTIONS.find((it) => it.promptScope === selectedScope) ??
    PROMPT_SCREEN_SECTIONS[0]

  const persistPrefs = async (next: AiQuickPromptsPrefs): Promise<boolean> => {
    if (busyRef.current) return false
    busyRef.current = true
    setBusy(true)
    setSaveError(null)
    try {
      const res = await api.updateAiQuickPrompts(next)
      if (!mountedRef.current) return false
      const normalized = normalizeQuickPromptsPrefs(res.quick_prompts)
      lastInitialPrefsRef.current = normalized
      setPrefs(normalized)
      onPromptsUpdated(normalized)
      return true
    } catch (err) {
      if (!mountedRef.current) return false
      if (err instanceof ApiHttpError && err.status === 409) {
        setSaveError(t('aiPromptsErrConflict'))
      } else if (err instanceof ApiHttpError && err.detail) {
        setSaveError(err.detail)
      } else {
        setSaveError(err instanceof Error ? err.message : 'Failed to save quick prompts')
      }
      return false
    } finally {
      busyRef.current = false
      if (mountedRef.current) {
        setBusy(false)
      }
    }
  }

  const applyBasePack = async (nextPack: AiQuickPromptBasePack) => {
    if (nextPack === activeBasePack && prefs.base_pack === nextPack) return
    setForm(null)
    setFormErrors({})
    setConfirmDeleteAllItem(null)
    setConfirmReset(false)
    const next = setQuickPromptsBasePack(prefs, nextPack)
    await persistPrefs(next)
  }

  const openEditForItem = (item: ResolvedQuickPrompt) => {
    setSaveError(null)
    setFormErrors({})
    setConfirmReset(false)
    setConfirmDeleteAllItem(null)
    setPendingLocalIntent(null)
    onCancelPendingTabSwitch?.()
    if (item.isBuiltin) {
      setForm({
        mode: 'edit_builtin',
        id: item.id,
        title: item.title,
        prompt: item.prompt,
        origTitle: item.title,
        origPrompt: item.prompt,
      })
    } else {
      setForm({
        mode: 'edit_custom',
        id: item.id,
        title: item.title,
        prompt: item.prompt,
        scope: item.scope,
        origTitle: item.title,
        origPrompt: item.prompt,
        origScope: item.scope,
      })
    }
  }

  const handleSelectScope = (nextScope: AiQuickPromptOrderScope) => {
    if (busyRef.current || nextScope === selectedScope) return
    if (dirty) {
      onCancelPendingTabSwitch?.()
      setPendingLocalIntent({ type: 'scope', scope: nextScope })
      scrollPaneToTop()
      return
    }
    setForm(null)
    setFormErrors({})
    setConfirmDeleteAllItem(null)
    setConfirmReset(false)
    setSelectedScope(nextScope)
    scrollPaneToTop()
  }

  const handleDiscardAndContinue = () => {
    const intent = pendingLocalIntent
    setPendingLocalIntent(null)
    setForm(null)
    setFormErrors({})
    if (intent) {
      if (intent.type === 'scope') {
        setConfirmDeleteAllItem(null)
        setConfirmReset(false)
        setSelectedScope(intent.scope)
        scrollPaneToTop()
      } else if (intent.type === 'edit') {
        const target = scopeItems.find((it) => it.id === intent.itemId)
        if (target) {
          openEditForItem(target)
        }
      } else if (intent.type === 'base_pack') {
        void applyBasePack(intent.pack)
      } else if (intent.type === 'reset') {
        setConfirmDeleteAllItem(null)
        setConfirmReset(true)
        scrollPaneToTop()
      }
      return
    }
    if (hasPendingTabSwitch) {
      onConfirmPendingTabSwitch?.()
    }
  }

  const handleCancelDiscard = () => {
    setPendingLocalIntent(null)
    onCancelPendingTabSwitch?.()
    if (editingItemId) {
      inlineEditRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }

  const handleMove = async (idx: number, delta: -1 | 1) => {
    if (busyRef.current) return
    const ids = scopeItems.map((item) => item.id)
    const next = movePromptInScope(prefs, selectedScope, ids, idx, delta)
    await persistPrefs(next)
  }

  const handleChangeBasePack = (nextPack: AiQuickPromptBasePack) => {
    if (busyRef.current) return
    if (nextPack === activeBasePack && prefs.base_pack === nextPack) return
    if (dirty) {
      onCancelPendingTabSwitch?.()
      setPendingLocalIntent({ type: 'base_pack', pack: nextPack })
      scrollPaneToTop()
      return
    }
    void applyBasePack(nextPack)
  }

  const handleToggleHide = async (builtinId: string) => {
    if (busyRef.current) return
    const next = toggleBuiltinHidden(prefs, builtinId)
    await persistPrefs(next)
  }

  const handleResetSingle = async (builtinId: string) => {
    if (busyRef.current) return
    const next = clearBuiltinOverride(prefs, builtinId)
    await persistPrefs(next)
  }

  const handleDeleteCustom = async (item: ResolvedQuickPrompt) => {
    if (busyRef.current || form) return
    if (item.scope === 'all') {
      setConfirmReset(false)
      setConfirmDeleteAllItem(item)
      scrollPaneToTop()
      return
    }
    const next = deleteCustomPrompt(prefs, item.id)
    await persistPrefs(next)
  }

  const handleConfirmDeleteEverywhere = async () => {
    if (!confirmDeleteAllItem || busyRef.current) return
    const next = deleteCustomPrompt(prefs, confirmDeleteAllItem.id)
    const ok = await persistPrefs(next)
    if (ok && mountedRef.current) {
      setConfirmDeleteAllItem(null)
    }
  }

  const handleOpenAddForm = () => {
    if (busyRef.current) return
    setSaveError(null)
    setFormErrors({})
    setConfirmReset(false)
    setConfirmDeleteAllItem(null)
    setPendingLocalIntent(null)
    onCancelPendingTabSwitch?.()
    const defaultScope: AiQuickPromptScope = selectedScope === 'default' ? 'all' : selectedScope
    setForm({
      mode: 'add',
      title: '',
      prompt: '',
      scope: defaultScope,
      origTitle: '',
      origPrompt: '',
      origScope: defaultScope,
    })
    scrollPaneToTop()
  }

  const handleOpenEditForm = (item: ResolvedQuickPrompt) => {
    if (busyRef.current) return
    if (dirty) {
      onCancelPendingTabSwitch?.()
      setPendingLocalIntent({ type: 'edit', itemId: item.id })
      scrollPaneToTop()
      return
    }
    openEditForItem(item)
  }

  const handleRequestResetBuiltins = () => {
    if (busyRef.current || !hasAnyBuiltinChanges) return
    if (dirty) {
      onCancelPendingTabSwitch?.()
      setPendingLocalIntent({ type: 'reset' })
      scrollPaneToTop()
      return
    }
    setForm(null)
    setFormErrors({})
    setConfirmDeleteAllItem(null)
    setConfirmReset(true)
    scrollPaneToTop()
  }

  const handleSubmitForm = async () => {
    if (!form || busyRef.current) return
    if (form.mode === 'edit_builtin' && !dirty) {
      setForm(null)
      setFormErrors({})
      setPendingLocalIntent(null)
      onCancelPendingTabSwitch?.()
      return
    }
    const isNewCustom = form.mode === 'add'
    const validation = validatePromptDraft({
      title: form.title,
      prompt: form.prompt,
      isNewCustom,
      currentCustomCount: prefs.custom.length,
    })
    if (validation.titleError || validation.promptError || validation.limitError) {
      setFormErrors({
        title: validation.titleError ? t('aiPromptsErrTitleLen') : undefined,
        prompt: validation.promptError ? t('aiPromptsErrPromptLen') : undefined,
        limit: validation.limitError ? t('aiPromptsErrLimit') : undefined,
      })
      return
    }
    setFormErrors({})

    let next: AiQuickPromptsPrefs
    if (form.mode === 'add') {
      const id = generateCustomPromptId(prefs.custom.map((c) => c.id))
      next = upsertCustomPrompt(prefs, {
        id,
        title: cleanSingleLineTitle(form.title),
        prompt: form.prompt.trim(),
        scope: form.scope,
      })
    } else if (form.mode === 'edit_builtin') {
      next = upsertBuiltinOverride(prefs, form.id, form.title, form.prompt)
    } else {
      next = upsertCustomPrompt(prefs, {
        id: form.id,
        title: cleanSingleLineTitle(form.title),
        prompt: form.prompt.trim(),
        scope: form.scope,
      })
    }

    const ok = await persistPrefs(next)
    if (ok && mountedRef.current) {
      setForm(null)
      setPendingLocalIntent(null)
      onCancelPendingTabSwitch?.()
    }
  }

  const handleConfirmResetBuiltins = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setSaveError(null)
    try {
      const res = await api.resetAiQuickPrompts()
      if (!mountedRef.current) return
      const normalized = normalizeQuickPromptsPrefs(res.quick_prompts)
      lastInitialPrefsRef.current = normalized
      setPrefs(normalized)
      onPromptsUpdated(normalized)
      setForm(null)
      setFormErrors({})
      setConfirmReset(false)
    } catch (err) {
      if (!mountedRef.current) return
      if (err instanceof ApiHttpError && err.status === 409) {
        setSaveError(t('aiPromptsErrConflict'))
      } else if (err instanceof ApiHttpError && err.detail) {
        setSaveError(err.detail)
      } else {
        setSaveError(err instanceof Error ? err.message : 'Failed to reset built-in prompts')
      }
    } finally {
      busyRef.current = false
      if (mountedRef.current) {
        setBusy(false)
      }
    }
  }

  const customLimitReached = prefs.custom.length >= MAX_CUSTOM_QUICK_PROMPTS
  const hasAnyBuiltinChanges =
    prefs.hidden_builtin_ids.length > 0 ||
    Object.keys(prefs.builtin_overrides).length > 0 ||
    Object.keys(prefs.order_by_scope).length > 0
  const showDiscardPrompt = Boolean(dirty && (pendingLocalIntent || hasPendingTabSwitch))

  useEffect(() => {
    if (showDiscardPrompt) {
      discardBannerRef.current
        ?.querySelector<HTMLButtonElement>('button[data-safe-action="true"]')
        ?.focus({ preventScroll: true })
    }
  }, [showDiscardPrompt])

  useEffect(() => {
    if (confirmDeleteAllItem) {
      deleteBannerRef.current
        ?.querySelector<HTMLButtonElement>('button[data-safe-action="true"]')
        ?.focus({ preventScroll: true })
    }
  }, [confirmDeleteAllItem])

  useEffect(() => {
    if (confirmReset) {
      resetBannerRef.current
        ?.querySelector<HTMLButtonElement>('button[data-safe-action="true"]')
        ?.focus({ preventScroll: true })
    }
  }, [confirmReset])

  const escapeStateRef = useRef({
    showDiscardPrompt,
    confirmDeleteAllItem,
    confirmReset,
    form,
    dirty,
    handleCancelDiscard,
  })
  escapeStateRef.current = {
    showDiscardPrompt,
    confirmDeleteAllItem,
    confirmReset,
    form,
    dirty,
    handleCancelDiscard,
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const st = escapeStateRef.current
      if (st.showDiscardPrompt) {
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()
        st.handleCancelDiscard()
        return
      }
      if (st.confirmDeleteAllItem) {
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()
        if (!busyRef.current) setConfirmDeleteAllItem(null)
        return
      }
      if (st.confirmReset) {
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()
        if (!busyRef.current) setConfirmReset(false)
        return
      }
      if (st.form && !st.dirty) {
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()
        if (!busyRef.current) {
          setForm(null)
          setFormErrors({})
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  const renderEditorForm = () => {
    if (!form) return null
    return (
      <div className="space-y-3 rounded-panel border border-strong/80 bg-surface-elevated p-4">
        <div className="text-xs font-semibold text-primary">
          {form.mode === 'add' ? t('aiPromptsAddFormTitle') : t('aiPromptsEditFormTitle')}
        </div>

        {formErrors.limit && (
          <Alert tone="danger">
            <p className="text-[11px]">{formErrors.limit}</p>
          </Alert>
        )}

        <FormField
          label={t('aiPromptsFieldTitle')}
          htmlFor="ai-prompt-title-input"
          hint={
            <span className="tabular-nums">
              {cleanSingleLineTitle(form.title).length}/{QUICK_PROMPT_TITLE_MAX_LEN}
            </span>
          }
          error={formErrors.title}
        >
          <Input
            id="ai-prompt-title-input"
            size="lg"
            maxLength={QUICK_PROMPT_TITLE_MAX_LEN}
            value={form.title}
            hasError={Boolean(formErrors.title)}
            aria-invalid={Boolean(formErrors.title)}
            placeholder={t('aiPromptsFieldTitlePlaceholder')}
            onChange={(e) => {
              const val = e.target.value
              setForm((prev) => (prev ? { ...prev, title: val } : prev))
            }}
          />
        </FormField>

        <FormField
          label={t('aiPromptsFieldPrompt')}
          htmlFor="ai-prompt-text-input"
          hint={
            <span className="tabular-nums">
              {form.prompt.trim().length}/{QUICK_PROMPT_TEXT_MAX_LEN}
            </span>
          }
          error={formErrors.prompt}
        >
          <Textarea
            id="ai-prompt-text-input"
            rows={4}
            maxLength={QUICK_PROMPT_TEXT_MAX_LEN}
            value={form.prompt}
            hasError={Boolean(formErrors.prompt)}
            aria-invalid={Boolean(formErrors.prompt)}
            className="resize-y"
            placeholder={t('aiPromptsFieldPromptPlaceholder')}
            onChange={(e) => {
              const val = e.target.value
              setForm((prev) => (prev ? { ...prev, prompt: val } : prev))
            }}
          />
        </FormField>

        {form.mode !== 'edit_builtin' && (
          <FormField label={t('aiPromptsFieldScope')} htmlFor="ai-prompt-scope-select">
            <Select
              id="ai-prompt-scope-select"
              size="lg"
              value={form.scope}
              onChange={(e) => {
                const nextScope = e.target.value as AiQuickPromptScope
                setForm((prev) =>
                  prev && prev.mode !== 'edit_builtin' ? { ...prev, scope: nextScope } : prev,
                )
              }}
            >
              <option value="all">{t('aiPromptsScopeAll')}</option>
              {PROMPT_SCREEN_SECTIONS.map((sec) => (
                <option key={sec.promptScope} value={sec.promptScope}>
                  {t(sec.labelKey)}
                </option>
              ))}
            </Select>
          </FormField>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={busy}
            onClick={() => {
              setForm(null)
              setFormErrors({})
              setPendingLocalIntent(null)
              onCancelPendingTabSwitch?.()
            }}
          >
            {t('aiPromptsCancelBtn')}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            disabled={busy}
            onClick={() => void handleSubmitForm()}
          >
            {busy ? t('aiPromptsSaving') : t('aiPromptsSaveBtn')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <>
      <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] overflow-hidden sm:grid-cols-[180px_minmax(0,1fr)] sm:grid-rows-1 md:grid-cols-[216px_minmax(0,1fr)]">
        {/* Left Vertical Rail: Screens synced directly from PRIMARY_NAV_SECTIONS */}
        <nav
          aria-label={t('aiPromptsScreensLabel')}
          className="max-h-36 space-y-1 overflow-y-auto border-b border-subtle/80 bg-surface-canvas/45 p-3 sm:max-h-none sm:border-r sm:border-b-0"
        >
          <div className="px-2 pb-1 text-[11px] font-medium text-muted">
            {t('aiPromptsScreensLabel')}
          </div>
          {PROMPT_SCREEN_SECTIONS.map((item) => {
            const Icon = item.icon
            const isSelected = item.promptScope === selectedScope
            const visibleCount = visibleCountByScope[item.promptScope]
            return (
              <button
                key={item.promptScope}
                type="button"
                disabled={busy}
                aria-current={isSelected ? 'page' : undefined}
                onClick={() => handleSelectScope(item.promptScope)}
                className={`flex w-full items-center gap-2.5 rounded-panel border px-2.5 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING_CLS} ${
                  isSelected
                    ? 'border-orange-500/75 bg-surface-elevated shadow-sm'
                    : 'border-transparent hover:bg-surface-subtle/50'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 shrink-0 ${item.iconColor}`} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-primary">
                    {t(item.labelKey)}
                  </div>
                  <div className="truncate text-[11px] text-muted">
                    {t(item.promptSubtitleKey)}
                  </div>
                </div>
                <span className="shrink-0 text-[11px] tabular-nums text-muted">
                  {visibleCount}
                </span>
              </button>
            )
          })}
        </nav>

        {/* Right Detail Pane: Spacious Prompts List & Editor */}
        <div
          ref={rightPaneRef}
          className="flex min-w-0 flex-col gap-3.5 overflow-y-scroll py-5 pl-5 pr-3.5"
        >
          {/* Screen Header + Base Set Select on Summary */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-semibold text-primary">{t(activeRailMeta.labelKey)}</h3>
              <p className="mt-0.5 text-[11px] leading-relaxed text-secondary">
                {selectedScope === 'metric'
                  ? t('aiPromptsMetricNote')
                  : t(activeRailMeta.promptSubtitleKey)}
              </p>
            </div>
            {selectedScope === 'default' && (
              <div className="flex shrink-0 items-center gap-2">
                <label
                  htmlFor="ai-prompts-base-pack-select"
                  className="text-xs font-medium whitespace-nowrap text-body-muted"
                >
                  {t('aiPromptsBasePackLabel')}
                </label>
                <Select
                  id="ai-prompts-base-pack-select"
                  aria-label={t('aiPromptsBasePackLabel')}
                  size="md"
                  disabled={busy}
                  wrapperClassName="min-w-[160px]"
                  value={activeBasePack}
                  onChange={(e) =>
                    handleChangeBasePack(e.target.value as AiQuickPromptBasePack)
                  }
                >
                  <option value="wellness">{t('aiPromptsPackWellness')}</option>
                  <option value="fitness">{t('aiPromptsPackFitness')}</option>
                  <option value="endurance">{t('aiPromptsPackEndurance')}</option>
                </Select>
              </div>
            )}
          </div>

          {saveError && (
            <Alert tone="danger">
              <p className="text-[11px] leading-relaxed">{saveError}</p>
            </Alert>
          )}

          {showDiscardPrompt && (
            <div
              ref={discardBannerRef}
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-amber-500/40 bg-surface-canvas px-3.5 py-2.5"
            >
              <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-body">
                {t('aiPromptsUnsavedDraftWarn')}
              </p>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-safe-action="true"
                  onClick={handleCancelDiscard}
                >
                  {t('aiPromptsStayBtn')}
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={handleDiscardAndContinue}
                >
                  {t('aiPromptsDiscardDraftBtn')}
                </Button>
              </div>
            </div>
          )}

          {confirmDeleteAllItem && (
            <div
              ref={deleteBannerRef}
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-rose-500/35 bg-surface-canvas px-3.5 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium text-primary">
                  {confirmDeleteAllItem.title}
                </div>
                <p className="mt-0.5 text-[11px] text-secondary">
                  {t('aiPromptsDeleteEverywhereConfirm')}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-safe-action="true"
                  disabled={busy}
                  onClick={() => setConfirmDeleteAllItem(null)}
                >
                  {t('aiPromptsCancelBtn')}
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleConfirmDeleteEverywhere()}
                >
                  {t('aiPromptsDeleteEverywhere')}
                </Button>
              </div>
            </div>
          )}

          {confirmReset && (
            <div
              ref={resetBannerRef}
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-panel border border-rose-500/35 bg-surface-canvas px-3.5 py-2.5"
            >
              <p className="min-w-0 flex-1 text-[11px] leading-relaxed text-body-muted">
                {t('aiPromptsResetBuiltinConfirm')}
              </p>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-safe-action="true"
                  disabled={busy}
                  onClick={() => setConfirmReset(false)}
                >
                  {t('aiPromptsCancelBtn')}
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleConfirmResetBuiltins()}
                >
                  {t('aiPromptsResetBuiltinBtn')}
                </Button>
              </div>
            </div>
          )}

          {/* New Prompt Form (at top only when adding a new prompt) */}
          {form?.mode === 'add' && renderEditorForm()}

          {/* Prompts List for Selected Screen (editing replaces the card in-place) */}
          <div className="space-y-2">
            {scopeItems.map((item, idx) =>
              form && form.mode !== 'add' && form.id === item.id ? (
                <div key={item.id} ref={inlineEditRef}>
                  {renderEditorForm()}
                </div>
              ) : (
              <div
                key={item.id}
                className="flex items-start justify-between gap-3 rounded-panel border border-subtle/80 bg-surface-canvas/60 px-4 py-3 transition"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`truncate text-xs font-medium ${
                        item.isHidden ? 'text-secondary' : 'text-primary'
                      }`}
                    >
                      {item.title}
                    </span>
                    <Badge tone="neutral">
                      {item.isBuiltin
                        ? item.isEdited
                          ? t('aiPromptsBadgeEdited')
                          : t('aiPromptsBadgeBuiltin')
                        : t('aiPromptsBadgeCustom')}
                    </Badge>
                    {item.isHidden && (
                      <Badge tone="neutral">{t('aiPromptsBadgeHidden')}</Badge>
                    )}
                    {!item.isBuiltin && item.scope === 'all' && (
                      <Badge tone="neutral">{t('aiPromptsBadgeAllViews')}</Badge>
                    )}
                  </div>
                  <p
                    className={`mt-1 line-clamp-2 text-[11px] leading-relaxed ${
                      item.isHidden ? 'text-muted' : 'text-secondary'
                    }`}
                    title={item.prompt}
                  >
                    {item.prompt}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    iconOnly
                    disabled={busy || idx === 0}
                    onClick={() => void handleMove(idx, -1)}
                    title={t('aiPromptsMoveUp')}
                    aria-label={t('aiPromptsMoveUp')}
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    iconOnly
                    disabled={busy || idx === scopeItems.length - 1}
                    onClick={() => void handleMove(idx, 1)}
                    title={t('aiPromptsMoveDown')}
                    aria-label={t('aiPromptsMoveDown')}
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    iconOnly
                    disabled={busy}
                    onClick={() => handleOpenEditForm(item)}
                    title={t('aiPromptsEditItemBtn')}
                    aria-label={t('aiPromptsEditItemBtn')}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  {item.isBuiltin && item.isEdited && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      iconOnly
                      disabled={busy}
                      onClick={() => void handleResetSingle(item.id)}
                      title={t('aiPromptsResetSingleBtn')}
                      aria-label={t('aiPromptsResetSingleBtn')}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  {item.isBuiltin ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      iconOnly
                      disabled={busy}
                      onClick={() => void handleToggleHide(item.id)}
                      title={item.isHidden ? t('aiPromptsShowBtn') : t('aiPromptsHideBtn')}
                      aria-label={item.isHidden ? t('aiPromptsShowBtn') : t('aiPromptsHideBtn')}
                    >
                      {item.isHidden ? (
                        <EyeOff className="h-3.5 w-3.5 text-secondary" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      iconOnly
                      disabled={busy || Boolean(form)}
                      onClick={() => void handleDeleteCustom(item)}
                      title={
                        item.scope === 'all'
                          ? t('aiPromptsDeleteEverywhere')
                          : t('aiPromptsDeleteBtn')
                      }
                      aria-label={
                        item.scope === 'all'
                          ? t('aiPromptsDeleteEverywhere')
                          : t('aiPromptsDeleteBtn')
                      }
                      className="hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Footer matching Providers tab footer */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-subtle/80 px-5 py-3">
        <Button
          type="button"
          variant="danger"
          size="md"
          disabled={busy || !hasAnyBuiltinChanges || Boolean(form)}
          onClick={handleRequestResetBuiltins}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>{t('aiPromptsResetBuiltinBtn')}</span>
        </Button>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="pr-1 text-[11px] tabular-nums text-muted">
            {prefs.custom.length}/{MAX_CUSTOM_QUICK_PROMPTS}
          </span>
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={busy || customLimitReached || Boolean(form)}
            onClick={handleOpenAddForm}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t('aiPromptsAddBtn')}</span>
          </Button>
          <Button type="button" variant="secondary" size="md" disabled={busy} onClick={onClose}>
            {t('aiPromptsCloseBtn')}
          </Button>
        </div>
      </div>
    </>
  )
}
