import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, Check, Loader2, NotebookPen, Plus, Sparkles } from 'lucide-react'
import {
  api,
  type JournalEntry,
  type JournalSentiment,
  type JournalStateResponse,
  type JournalTag,
  type SummaryResponse,
} from '../../../api/client'
import { FOCUS_RING_CLS } from '../../../components/ui'
import { useI18n } from '../../../i18n/context'
import { formatDate } from '../../../utils/format'
import {
  computeQuickCheckinSuggestions,
  localTodayIso,
} from '../../../utils/quickCheckin'

const LazyJournalNotesModal = lazy(() =>
  import('../../../components/JournalNotesModal').then((m) => ({
    default: m.JournalNotesModal,
  })),
)

const LazySafeMarkdown = lazy(() =>
  import('../../../components/ui/SafeMarkdown').then((m) => ({
    default: m.SafeMarkdown,
  })),
)

interface RecentJournalWidgetProps {
  data: SummaryResponse
  editing: boolean
}

function sentimentDotCls(sentiment: JournalSentiment): string {
  if (sentiment === 'positive') return 'bg-emerald-400'
  if (sentiment === 'negative') return 'bg-rose-400'
  return 'bg-sky-400'
}

function activeTagChipCls(sentiment: JournalSentiment): string {
  if (sentiment === 'positive') {
    return 'border-emerald-500/65 bg-emerald-500/15 text-emerald-200'
  }
  if (sentiment === 'negative') {
    return 'border-rose-500/65 bg-rose-500/15 text-rose-200'
  }
  return 'border-sky-500/65 bg-sky-500/15 text-sky-200'
}

export function RecentJournalWidget({ data, editing }: RecentJournalWidgetProps) {
  const { lang, t } = useI18n()
  const todayIso = localTodayIso()
  const [journalState, setJournalState] = useState<JournalStateResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savedIndicator, setSavedIndicator] = useState(false)
  const [notesModalOpen, setNotesModalOpen] = useState(false)
  const [draftNote, setDraftNote] = useState('')
  const draftNoteRef = useRef('')
  const noteTimerRef = useRef<number | null>(null)
  const savedTimerRef = useRef<number | null>(null)
  const pendingNoteRef = useRef<string | null>(null)
  const mountedRef = useRef(true)
  const saveSeqRef = useRef(0)

  const todayEntry: JournalEntry | undefined = journalState?.entries[todayIso]
  const todayTags = todayEntry?.tags ?? []
  const shareWithAi = todayEntry?.share_with_ai ?? true

  useEffect(() => {
    if (editing) return
    let cancelled = false
    setLoading(true)
    api
      .getJournal()
      .then((res) => {
        if (cancelled) return
        setJournalState(res)
        const existingNote = res.entries[todayIso]?.note ?? ''
        setDraftNote(existingNote)
        draftNoteRef.current = existingNote
      })
      .catch(() => {
        // Keep preview state gracefully if journal endpoint fails transiently
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [editing, data.as_of, todayIso])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (noteTimerRef.current !== null) window.clearTimeout(noteTimerRef.current)
      if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current)
    }
  }, [])

  const flashSaved = useCallback(() => {
    if (!mountedRef.current) return
    setSavedIndicator(true)
    if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current)
    savedTimerRef.current = window.setTimeout(() => {
      if (!mountedRef.current) return
      setSavedIndicator(false)
    }, 1500)
  }, [])

  const persistEntry = useCallback(
    async (nextTags: string[], nextNote: string, nextShare: boolean) => {
      const seq = ++saveSeqRef.current
      if (mountedRef.current) setSaving(true)
      try {
        const res = await api.saveJournalEntry(todayIso, {
          tags: nextTags,
          note: nextNote,
          share_with_ai: nextShare,
        })
        if (!mountedRef.current || seq !== saveSeqRef.current) return
        setJournalState((prev) => {
          if (!prev) return prev
          const nextEntries = { ...prev.entries }
          if (res.entry) {
            nextEntries[todayIso] = res.entry
          } else {
            delete nextEntries[todayIso]
          }
          return {
            ...prev,
            entries: nextEntries,
            frequent_tag_ids: res.frequent_tag_ids,
          }
        })
        flashSaved()
      } catch {
        if (!mountedRef.current || seq !== saveSeqRef.current) return
        // Refetch authoritative server state on failure
        api
          .getJournal()
          .then((fresh) => {
            if (!mountedRef.current || seq !== saveSeqRef.current) return
            setJournalState(fresh)
            const freshNote = fresh.entries[todayIso]?.note ?? ''
            setDraftNote(freshNote)
            draftNoteRef.current = freshNote
          })
          .catch(() => {})
      } finally {
        if (mountedRef.current && seq === saveSeqRef.current) {
          setSaving(false)
        }
      }
    },
    [todayIso, flashSaved],
  )

  const handleToggleTag = useCallback(
    (tagId: string) => {
      if (!journalState) return
      if (noteTimerRef.current !== null) {
        window.clearTimeout(noteTimerRef.current)
        noteTimerRef.current = null
      }
      pendingNoteRef.current = null
      const exists = todayTags.includes(tagId)
      const nextTags = exists
        ? todayTags.filter((id) => id !== tagId)
        : [...todayTags, tagId]
      setJournalState((prev) => {
        if (!prev) return prev
        const nextEntries = { ...prev.entries }
        if (nextTags.length === 0 && !draftNoteRef.current.trim()) {
          delete nextEntries[todayIso]
        } else {
          nextEntries[todayIso] = {
            tags: nextTags,
            note: draftNoteRef.current,
            share_with_ai: shareWithAi,
          }
        }
        return { ...prev, entries: nextEntries }
      })
      void persistEntry(nextTags, draftNoteRef.current, shareWithAi)
    },
    [journalState, todayTags, todayIso, shareWithAi, persistEntry],
  )

  const flushNoteSave = useCallback(() => {
    if (noteTimerRef.current !== null) {
      window.clearTimeout(noteTimerRef.current)
      noteTimerRef.current = null
    }
    const pending = pendingNoteRef.current
    if (pending === null) return
    pendingNoteRef.current = null
    void persistEntry(todayTags, pending, shareWithAi)
  }, [persistEntry, todayTags, shareWithAi])

  const handleNoteChange = useCallback(
    (next: string) => {
      setDraftNote(next)
      draftNoteRef.current = next
      pendingNoteRef.current = next
      if (noteTimerRef.current !== null) {
        window.clearTimeout(noteTimerRef.current)
      }
      noteTimerRef.current = window.setTimeout(() => {
        flushNoteSave()
      }, 450)
    },
    [flushNoteSave],
  )

  const allTags = journalState?.tags ?? []
  const tagMap = useMemo(() => {
    const map = new Map<string, JournalTag>()
    for (const tg of allTags) map.set(tg.id, tg)
    return map
  }, [allTags])

  const loggedTodayTags = useMemo(() => {
    const result: JournalTag[] = []
    const seen = new Set<string>()
    for (const id of todayTags) {
      if (seen.has(id)) continue
      const tg = tagMap.get(id)
      if (!tg || tg.private) continue
      seen.add(id)
      result.push(tg)
    }
    return result
  }, [todayTags, tagMap])

  const todayTagSet = useMemo(() => new Set(todayTags), [todayTags])

  const quickSuggestions = useMemo(
    () =>
      journalState
        ? computeQuickCheckinSuggestions(
            data,
            journalState.entries,
            allTags,
            todayTagSet,
            todayIso,
            6,
          )
        : [],
    [journalState, data, allTags, todayTagSet, todayIso],
  )

  const tagLabel = (tg: JournalTag) => (lang === 'ru' ? tg.label_ru || tg.label_en : tg.label_en)

  if (editing) {
    const j = data.widgets?.recent_journal
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="flex items-center gap-1.5 font-medium text-zinc-300">
            <BookOpen className="h-3.5 w-3.5 shrink-0 text-orange-400" />
            <span>{t('wTitleJournal')}</span>
          </span>
          {j && <span className="text-[11px] text-zinc-400">{formatDate(j.day, lang)}</span>}
        </div>
        {j && j.tags.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {j.tags.slice(0, 6).map((lbl) => (
              <span
                key={lbl}
                className="rounded-pill border border-zinc-700 bg-surface-canvas px-2 py-0.5 text-[11px] text-zinc-200"
              >
                {lbl}
              </span>
            ))}
          </div>
        ) : (
          <div className="py-3 text-xs text-zinc-500">{t('wJournalCheckinHint')}</div>
        )}
      </div>
    )
  }

  const todayNoteTrimmed = draftNote.trim()
  const hasAnyTodayLog = loggedTodayTags.length > 0 || todayNoteTrimmed.length > 0

  return (
    <>
      <div className="flex flex-1 flex-col gap-2.5">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="flex min-w-0 items-center gap-1.5 font-medium text-zinc-300">
            <BookOpen className="h-3.5 w-3.5 shrink-0 text-orange-400" />
            <span className="truncate">{t('wTitleJournal')}</span>
            <span className="shrink-0 text-[11px] font-normal text-zinc-500">
              · {t('wJournalTodayLabel')}
            </span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            {saving ? (
              <Loader2 className="h-3 w-3 animate-spin text-zinc-400" />
            ) : savedIndicator ? (
              <Check className="h-3 w-3 text-emerald-400" />
            ) : null}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setNotesModalOpen(true)
              }}
              className="inline-flex items-center gap-1 rounded-control-sm border border-zinc-700/80 bg-zinc-900/90 px-2 py-0.5 text-[11px] font-medium text-zinc-200 transition hover:border-orange-500/50 hover:text-white"
            >
              <NotebookPen className="h-2.5 w-2.5 text-orange-400" />
              <span>{todayNoteTrimmed ? t('wJournalEditNoteBtn') : t('wJournalAddNoteBtn')}</span>
            </button>
          </div>
        </div>

        {loading && !journalState ? (
          <div className="flex items-center gap-1.5 py-3 text-[11px] text-zinc-500">
            <Loader2 className="h-3 w-3 animate-spin" />
          </div>
        ) : (
          <>
            {/* Row 1: ONLY tags logged today */}
            {loggedTodayTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {loggedTodayTags.map((tg) => (
                  <button
                    key={tg.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleToggleTag(tg.id)
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-pill border px-2 py-0.5 text-[11px] font-medium transition ${activeTagChipCls(
                      tg.sentiment,
                    )}`}
                  >
                    <Check className="h-2.5 w-2.5 shrink-0" />
                    <span>{tagLabel(tg)}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Row 2: Unselected quick-add suggestions (uniform dashed style) */}
            {quickSuggestions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-[11px] text-zinc-500">
                  <Sparkles className="h-2.5 w-2.5 text-orange-400/80" />
                  <span>{t('wJournalSuggestedLabel')}:</span>
                </span>
                {quickSuggestions.map((tg) => {
                  const label = tagLabel(tg)
                  const actionLabel = `${t('wJournalSuggestedLabel')}: ${label}`
                  return (
                    <button
                      key={tg.id}
                      type="button"
                      title={actionLabel}
                      aria-label={actionLabel}
                      onClick={(e) => {
                        e.stopPropagation()
                        handleToggleTag(tg.id)
                      }}
                      className={`inline-flex items-center gap-1 rounded-pill border border-dashed border-zinc-700 bg-surface-canvas px-2 py-0.5 text-[11px] font-medium text-zinc-300 transition hover:border-zinc-500 hover:text-zinc-100 ${FOCUS_RING_CLS}`}
                    >
                      <Plus className="h-2.5 w-2.5 shrink-0 text-zinc-500" aria-hidden="true" />
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${sentimentDotCls(tg.sentiment)}`}
                      />
                      <span>{label}</span>
                    </button>
                  )
                })}
              </div>
            )}

            {/* Row 3: Note preview or quiet check-in prompt */}
            {todayNoteTrimmed ? (
              <div className="max-h-14 overflow-hidden text-[11px] leading-relaxed text-zinc-300 [&_a]:text-orange-400 [&_a]:underline [&_code]:rounded [&_code]:bg-zinc-800 [&_code]:px-1 [&_code]:text-[11px] [&_em]:italic [&_ol]:list-decimal [&_ol]:pl-4 [&_p]:mb-0.5 [&_p:last-child]:mb-0 [&_strong]:font-semibold [&_strong]:text-zinc-100 [&_ul]:list-disc [&_ul]:pl-4">
                <Suspense fallback={<div className="whitespace-pre-wrap">{draftNote}</div>}>
                  <LazySafeMarkdown>{draftNote}</LazySafeMarkdown>
                </Suspense>
              </div>
            ) : !hasAnyTodayLog ? (
              <div className="text-[11px] text-zinc-500">{t('wJournalCheckinHint')}</div>
            ) : null}
          </>
        )}
      </div>

      {/* Stop bubbling clicks/keys from modal back to outer widget card */}
      {notesModalOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <Suspense fallback={null}>
            <LazyJournalNotesModal
              open={notesModalOpen}
              dayLabel={`${t('wJournalTodayLabel')} · ${formatDate(todayIso, lang)}`}
              value={draftNote}
              saving={saving}
              savedIndicator={savedIndicator}
              onChange={handleNoteChange}
              onFlush={flushNoteSave}
              onClose={() => setNotesModalOpen(false)}
            />
          </Suspense>
        </div>
      )}
    </>
  )
}
