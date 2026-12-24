import { useEffect, useRef, useState } from 'react'
import { Pencil, Plus, Sparkles, X } from 'lucide-react'
import { useI18n } from '../../i18n/context'
import type { TranslationKey } from '../../i18n/translations'
import {
  MAX_DASHBOARD_TABS,
  MAX_TAB_NAME_LEN,
  TAB_PRESET_TRANSLATION_KEY,
  countTabWidgets,
  isDuplicatePresetName,
  type DashboardTabConfig,
} from '../../utils/summaryLayout'

interface DashboardTabsBarProps {
  dashboards: DashboardTabConfig[]
  activeDashboardId: string
  editing: boolean
  renamingId: string | null
  onSetRenamingId: (id: string | null) => void
  onSelectTab: (id: string) => void
  onRenameTab: (id: string, name: string | null) => void
  onDeleteTab: (id: string) => void
  onAddNewTab: () => void
  onOpenPresets: () => void
}

export function getTabDisplayName(
  tab: DashboardTabConfig,
  t: (key: TranslationKey) => string,
): string {
  if (tab.name && tab.name.trim()) return tab.name.trim()
  if (tab.preset_key && TAB_PRESET_TRANSLATION_KEY[tab.preset_key]) {
    return t(TAB_PRESET_TRANSLATION_KEY[tab.preset_key] as TranslationKey)
  }
  return tab.id === 'default' ? t('tabDefaultOverview') : t('tabCustomNew')
}

export function DashboardTabsBar({
  dashboards,
  activeDashboardId,
  editing,
  renamingId,
  onSetRenamingId,
  onSelectTab,
  onRenameTab,
  onDeleteTab,
  onAddNewTab,
  onOpenPresets,
}: DashboardTabsBarProps) {
  const { t } = useI18n()
  const [draftName, setDraftName] = useState('')
  const [renameError, setRenameError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!renamingId) {
      setRenameError(null)
      return
    }
    const target = dashboards.find((d) => d.id === renamingId)
    if (!target) {
      onSetRenamingId(null)
      setRenameError(null)
      return
    }
    setDraftName(getTabDisplayName(target, t))
    setRenameError(null)
    const timer = window.setTimeout(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [dashboards, onSetRenamingId, renamingId, t])

  // Auto-hide outside edit mode when there is only 1 preset
  if (dashboards.length <= 1 && !editing) {
    return null
  }

  const checkRenameDuplicate = (id: string, rawDraft: string): { trimmed: string; duplicate: boolean } => {
    const trimmed = rawDraft.trim().slice(0, MAX_TAB_NAME_LEN)
    const target = dashboards.find((d) => d.id === id)
    if (!target) return { trimmed, duplicate: false }
    const effectiveName =
      trimmed || getTabDisplayName({ ...target, name: null }, t)
    const otherNames = dashboards
      .filter((d) => d.id !== id)
      .map((d) => getTabDisplayName(d, t))
    return { trimmed, duplicate: isDuplicatePresetName(effectiveName, otherNames) }
  }

  const commitRename = (id: string, mode: 'enter' | 'blur') => {
    const { trimmed, duplicate } = checkRenameDuplicate(id, draftName)
    if (duplicate) {
      if (mode === 'enter') {
        setRenameError(t('sumTabDuplicateError'))
        inputRef.current?.focus()
        return
      }
      setRenameError(null)
      onSetRenamingId(null)
      return
    }
    setRenameError(null)
    onRenameTab(id, trimmed || null)
    onSetRenamingId(null)
  }

  const maxReached = dashboards.length >= MAX_DASHBOARD_TABS

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <div
        className="flex min-w-0 items-center gap-1.5 overflow-x-auto pb-0.5"
        role="tablist"
        aria-label={t('sumPresetsBtn')}
      >
        {dashboards.map((tab) => {
          const isActive = tab.id === activeDashboardId
          const isRenaming = editing && renamingId === tab.id
          const label = getTabDisplayName(tab, t)
          const count = countTabWidgets(tab.layout)

          return (
            <div
              key={tab.id}
              className={`inline-flex shrink-0 items-center rounded-control border text-xs transition ${
                isRenaming && renameError
                  ? 'border-rose-500/80 bg-surface-card font-semibold text-zinc-100'
                  : isActive
                    ? 'border-orange-500/70 bg-surface-card font-semibold text-zinc-100'
                    : 'border-zinc-800 bg-surface-card/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
              }`}
            >
              {isRenaming ? (
                <input
                  ref={inputRef}
                  type="text"
                  maxLength={MAX_TAB_NAME_LEN}
                  value={draftName}
                  title={renameError ?? undefined}
                  aria-invalid={Boolean(renameError)}
                  onChange={(e) => {
                    setDraftName(e.target.value)
                    if (renameError) setRenameError(null)
                  }}
                  onBlur={() => commitRename(tab.id, 'blur')}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commitRename(tab.id, 'enter')
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      setRenameError(null)
                      onSetRenamingId(null)
                    }
                  }}
                  aria-label={t('sumTabRenameTitle')}
                  className="h-8 w-36 rounded-control bg-surface-canvas px-2.5 text-xs font-medium text-zinc-100 focus:outline-none"
                />
              ) : (
                <>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => {
                      onSelectTab(tab.id)
                      onSetRenamingId(null)
                    }}
                    className="inline-flex h-8 items-center gap-1.5 px-3"
                  >
                    <span className="whitespace-nowrap">{label}</span>
                    <span className="text-[11px] font-normal tabular-nums text-zinc-500">
                      {count}
                    </span>
                  </button>
                  {editing && isActive && (
                    <>
                      <button
                        type="button"
                        title={t('sumTabRenameTitle')}
                        aria-label={t('sumTabRenameTitle')}
                        onClick={(e) => {
                          e.stopPropagation()
                          onSetRenamingId(tab.id)
                        }}
                        className="flex h-8 items-center px-1.5 text-zinc-400 transition hover:text-orange-400"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      {dashboards.length > 1 && (
                        <button
                          type="button"
                          title={t('sumTabDeleteTitle')}
                          aria-label={t('sumTabDeleteTitle')}
                          onClick={(e) => {
                            e.stopPropagation()
                            onDeleteTab(tab.id)
                          }}
                          className="flex h-8 items-center pl-0.5 pr-2 text-zinc-400 transition hover:text-rose-400"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          )
        })}
      </div>

      {editing && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {renameError && (
            <span className="text-[11px] font-medium text-rose-400">{renameError}</span>
          )}
          <button
            type="button"
            disabled={maxReached}
            onClick={onAddNewTab}
            className="inline-flex h-8 items-center gap-1.5 rounded-control border border-zinc-800 bg-surface-card px-2.5 text-xs font-medium text-zinc-200 transition hover:border-orange-500/60 disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5 text-orange-400" />
            <span>{maxReached ? t('sumMaxTabsReached') : t('sumNewTabBtn')}</span>
          </button>
          <button
            type="button"
            onClick={onOpenPresets}
            className="inline-flex h-8 items-center gap-1.5 rounded-control border border-zinc-800 bg-surface-card px-2.5 text-xs font-medium text-zinc-200 transition hover:border-orange-500/60"
          >
            <Sparkles className="h-3.5 w-3.5 text-orange-400" />
            <span>{t('sumPresetsBtn')}</span>
          </button>
        </div>
      )}
    </div>
  )
}
