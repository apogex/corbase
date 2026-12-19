import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Activity,
  ArchiveRestore,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  Download,
  EyeOff,
  Flame,
  Folder,
  FolderPlus,
  GripVertical,
  Heart,
  Inbox,
  Loader2,
  Lock,
  LockOpen,
  Maximize2,
  Moon,
  NotebookPen,
  Pencil,
  Pill,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Utensils,
  X,
} from 'lucide-react'
import {
  api,
  type JournalCategory,
  type JournalEntry,
  type JournalSentiment,
  type JournalStateResponse,
  type JournalTag,
} from '../api/client'
import { JournalNotesModal } from '../components/JournalNotesModal'
import { useI18n } from '../i18n/context'
import { translations, type Lang } from '../i18n/translations'
import { hasOpenModal, isEditableTarget } from '../utils/hotkeys'
import { MAX_JOURNAL_NOTE_LENGTH } from '../utils/markdownFormat'

interface JournalPageProps {
  defaultDate?: string
  keyboardDisabled?: boolean
}

const STARTER_FREQUENT_IDS = [
  'late_bedtime',
  'alcohol',
  'sauna',
  'work_stress',
  'illness',
  'early_bedtime',
  'walk',
  'healthy_eating',
]

function localTodayIso(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function parseIsoParts(iso: string): { year: number; month: number; day: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) {
    const now = new Date()
    return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() }
  }
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) }
}

function toIsoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function shiftIsoDay(iso: string, deltaDays: number): string {
  const { year, month, day } = parseIsoParts(iso)
  const dt = new Date(year, month - 1, day + deltaDays)
  return toIsoDate(dt.getFullYear(), dt.getMonth() + 1, dt.getDate())
}

function shiftMonth(year: number, month: number, deltaMonths: number): { year: number; month: number } {
  const dt = new Date(year, month - 1 + deltaMonths, 1)
  return { year: dt.getFullYear(), month: dt.getMonth() + 1 }
}

interface CalendarCell {
  iso: string
  dayNum: number
  inCurrentMonth: boolean
}

function buildMonthGrid(year: number, month: number): CalendarCell[] {
  const firstOfMonth = new Date(year, month - 1, 1)
  // Convert JS Sun=0..Sat=6 to Mon=0..Sun=6
  const startOffset = (firstOfMonth.getDay() + 6) % 7
  const daysInMonth = new Date(year, month, 0).getDate()
  const totalCells = startOffset + daysInMonth <= 35 ? 35 : 42

  const cells: CalendarCell[] = []
  for (let i = 0; i < totalCells; i++) {
    const dt = new Date(year, month - 1, 1 - startOffset + i)
    const y = dt.getFullYear()
    const m = dt.getMonth() + 1
    const d = dt.getDate()
    cells.push({
      iso: toIsoDate(y, m, d),
      dayNum: d,
      inCurrentMonth: y === year && m === month,
    })
  }
  return cells
}

const UNCATEGORIZED_ID = 'uncategorized'

function tagLabel(tag: JournalTag, lang: Lang): string {
  return lang === 'ru' ? tag.label_ru : tag.label_en
}

function categoryLabel(cat: JournalCategory, lang: Lang): string {
  return lang === 'ru' ? cat.name_ru : cat.name_en
}

function getCategoryMeta(catId: string): {
  icon: typeof Folder
  iconCls: string
  accentBorderCls: string
} {
  switch (catId) {
    case 'sleep':
      return { icon: Moon, iconCls: 'text-indigo-400', accentBorderCls: 'border-l-indigo-500/75' }
    case 'nutrition':
      return { icon: Utensils, iconCls: 'text-lime-400', accentBorderCls: 'border-l-lime-500/75' }
    case 'recovery':
      return { icon: Heart, iconCls: 'text-emerald-400', accentBorderCls: 'border-l-emerald-500/75' }
    case 'health':
      return { icon: Activity, iconCls: 'text-rose-400', accentBorderCls: 'border-l-rose-500/75' }
    case 'supplements':
      return { icon: Pill, iconCls: 'text-sky-400', accentBorderCls: 'border-l-sky-500/75' }
    case 'lifestyle':
      return { icon: Compass, iconCls: 'text-violet-400', accentBorderCls: 'border-l-violet-500/75' }
    case 'training':
      return { icon: Flame, iconCls: 'text-orange-400', accentBorderCls: 'border-l-orange-500/75' }
    case UNCATEGORIZED_ID:
      return { icon: Inbox, iconCls: 'text-zinc-400', accentBorderCls: 'border-l-zinc-500/60' }
    default:
      return { icon: Folder, iconCls: 'text-cyan-400', accentBorderCls: 'border-l-cyan-500/75' }
  }
}

function sentimentDotClass(sentiment: JournalSentiment): string {
  if (sentiment === 'positive') return 'bg-emerald-400'
  if (sentiment === 'negative') return 'bg-rose-400'
  return 'bg-sky-400'
}

function activeChipClass(sentiment: JournalSentiment): string {
  if (sentiment === 'positive') {
    return 'border-emerald-500/70 bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/20'
  }
  if (sentiment === 'negative') {
    return 'border-rose-500/70 bg-rose-500/15 text-rose-200 ring-1 ring-rose-500/20'
  }
  return 'border-sky-500/70 bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/20'
}

export function JournalPage({ defaultDate, keyboardDisabled = false }: JournalPageProps) {
  const { lang, t } = useI18n()

  const initialDay = defaultDate || localTodayIso()
  const initialParts = parseIsoParts(initialDay)

  const [state, setState] = useState<JournalStateResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [selectedDay, setSelectedDay] = useState<string>(initialDay)
  const [viewMonth, setViewMonth] = useState<{ year: number; month: number }>({
    year: initialParts.year,
    month: initialParts.month,
  })

  const [noteDraft, setNoteDraft] = useState('')
  const [editingNote, setEditingNote] = useState(false)
  const noteTextareaRef = useRef<HTMLTextAreaElement>(null)
  const [saving, setSaving] = useState(false)
  const [savedIndicator, setSavedIndicator] = useState(false)

  const [searchQuery, setSearchQuery] = useState('')
  const [manageMode, setManageMode] = useState(false)
  const [highlightTagId, setHighlightTagId] = useState<string | null>(null)

  // New tag creation inline form
  const [showNewTag, setShowNewTag] = useState(false)
  const [newTagNameEn, setNewTagNameEn] = useState('')
  const [newTagNameRu, setNewTagNameRu] = useState('')
  const [newTagCategory, setNewTagCategory] = useState('lifestyle')
  const [newTagSentiment, setNewTagSentiment] = useState<JournalSentiment>('neutral')
  const [newTagPrivate, setNewTagPrivate] = useState(false)
  const [creatingTag, setCreatingTag] = useState(false)

  // Edit existing tag inline form (Manage tags mode)
  const [editingTagId, setEditingTagId] = useState<string | null>(null)
  const [editLabelEn, setEditLabelEn] = useState('')
  const [editLabelRu, setEditLabelRu] = useState('')
  const [editCategory, setEditCategory] = useState('lifestyle')
  const [editSentiment, setEditSentiment] = useState<JournalSentiment>('neutral')
  const [editPrivate, setEditPrivate] = useState(false)
  const [savingTagEdit, setSavingTagEdit] = useState(false)

  // Category management & drag-and-drop
  const [showNewCategory, setShowNewCategory] = useState(false)
  const [newCatNameEn, setNewCatNameEn] = useState('')
  const [newCatNameRu, setNewCatNameRu] = useState('')
  const [creatingCategory, setCreatingCategory] = useState(false)

  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null)
  const [editCatNameEn, setEditCatNameEn] = useState('')
  const [editCatNameRu, setEditCatNameRu] = useState('')
  const [savingCatEdit, setSavingCatEdit] = useState(false)

  const [deletingCategory, setDeletingCategory] = useState<{
    category: JournalCategory
    tagCount: number
  } | null>(null)

  const [draggingTagId, setDraggingTagId] = useState<string | null>(null)
  const [dragOverCatId, setDragOverCatId] = useState<string | null>(null)

  // Backup/Restore modal & expanded notes modal
  const [backupOpen, setBackupOpen] = useState(false)
  const [notesModalOpen, setNotesModalOpen] = useState(false)

  useEffect(() => {
    if (keyboardDisabled || notesModalOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      if (isEditableTarget(e.target) || hasOpenModal()) return
      if (e.code === 'KeyN') {
        e.preventDefault()
        setNotesModalOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [keyboardDisabled, notesModalOpen])

  const noteTimerRef = useRef<number | null>(null)
  const dirtyNoteRef = useRef<{ day: string; note: string; tags: string[]; share: boolean } | null>(
    null,
  )

  const loadJournal = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await api.getJournal()
      setState(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load journal')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadJournal()
  }, [loadJournal])

  const currentEntry: JournalEntry = useMemo(() => {
    const found = state?.entries[selectedDay]
    return found ?? { tags: [], note: '', share_with_ai: true }
  }, [state, selectedDay])

  // Sync noteDraft when switching selectedDay or loading initial state
  useEffect(() => {
    setNoteDraft(state?.entries[selectedDay]?.note ?? '')
    setEditingNote(false)
  }, [selectedDay, state !== null]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (editingNote && noteTextareaRef.current) {
      const el = noteTextareaRef.current
      el.focus()
      const end = el.value.length
      el.setSelectionRange(end, end)
    }
  }, [editingNote])

  const persistEntry = useCallback(
    async (day: string, tags: string[], note: string, shareWithAi: boolean) => {
      setSaving(true)
      setSavedIndicator(false)
      try {
        const res = await api.saveJournalEntry(day, {
          tags,
          note,
          share_with_ai: shareWithAi,
        })
        setState((prev) => {
          if (!prev) return prev
          const nextEntries = { ...prev.entries }
          if (res.entry) {
            nextEntries[day] = res.entry
          } else {
            delete nextEntries[day]
          }
          return {
            ...prev,
            entries: nextEntries,
            frequent_tag_ids: res.frequent_tag_ids,
          }
        })
        setSavedIndicator(true)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to save entry')
      } finally {
        setSaving(false)
      }
    },
    [],
  )

  const flushPendingNote = useCallback(() => {
    if (noteTimerRef.current !== null) {
      window.clearTimeout(noteTimerRef.current)
      noteTimerRef.current = null
    }
    const pending = dirtyNoteRef.current
    if (pending) {
      dirtyNoteRef.current = null
      void persistEntry(pending.day, pending.tags, pending.note, pending.share)
    }
  }, [persistEntry])

  useEffect(() => {
    return () => {
      if (noteTimerRef.current !== null) {
        window.clearTimeout(noteTimerRef.current)
      }
      const pending = dirtyNoteRef.current
      if (pending) {
        dirtyNoteRef.current = null
        void api.saveJournalEntry(pending.day, {
          tags: pending.tags,
          note: pending.note,
          share_with_ai: pending.share,
        })
      }
    }
  }, [])

  const selectDay = useCallback(
    (nextIso: string) => {
      flushPendingNote()
      setSelectedDay(nextIso)
      const parts = parseIsoParts(nextIso)
      setViewMonth({ year: parts.year, month: parts.month })
      setNoteDraft(state?.entries[nextIso]?.note ?? '')
    },
    [flushPendingNote, state],
  )

  const handleToggleTag = useCallback(
    (tagId: string) => {
      if (!state) return
      flushPendingNote()
      const existing = state.entries[selectedDay] ?? { tags: [], note: '', share_with_ai: true }
      const has = existing.tags.includes(tagId)
      const nextTags = has
        ? existing.tags.filter((id) => id !== tagId)
        : [...existing.tags, tagId]
      const nextNote = noteDraft
      const nextShare = existing.share_with_ai

      setState((prev) => {
        if (!prev) return prev
        const nextEntries = { ...prev.entries }
        if (nextTags.length === 0 && !nextNote.trim() && nextShare) {
          delete nextEntries[selectedDay]
        } else {
          nextEntries[selectedDay] = {
            ...existing,
            tags: nextTags,
            note: nextNote,
            share_with_ai: nextShare,
          }
        }
        return { ...prev, entries: nextEntries }
      })

      void persistEntry(selectedDay, nextTags, nextNote, nextShare)
    },
    [state, flushPendingNote, selectedDay, noteDraft, persistEntry],
  )

  const handleToggleShareWithAi = useCallback(() => {
    if (!state) return
    flushPendingNote()
    const existing = state.entries[selectedDay] ?? { tags: [], note: '', share_with_ai: true }
    const nextShare = !existing.share_with_ai
    const nextTags = existing.tags
    const nextNote = noteDraft

    setState((prev) => {
      if (!prev) return prev
      const nextEntries = { ...prev.entries }
      if (nextTags.length === 0 && !nextNote.trim() && nextShare) {
        delete nextEntries[selectedDay]
      } else {
        nextEntries[selectedDay] = {
          ...existing,
          tags: nextTags,
          note: nextNote,
          share_with_ai: nextShare,
        }
      }
      return { ...prev, entries: nextEntries }
    })

    void persistEntry(selectedDay, nextTags, nextNote, nextShare)
  }, [state, flushPendingNote, selectedDay, noteDraft, persistEntry])

  const handleNoteChange = useCallback(
    (value: string) => {
      setNoteDraft(value)
      if (!state) return
      const existing = state.entries[selectedDay] ?? { tags: [], note: '', share_with_ai: true }
      dirtyNoteRef.current = {
        day: selectedDay,
        note: value,
        tags: existing.tags,
        share: existing.share_with_ai,
      }
      if (noteTimerRef.current !== null) {
        window.clearTimeout(noteTimerRef.current)
      }
      noteTimerRef.current = window.setTimeout(() => {
        noteTimerRef.current = null
        const pending = dirtyNoteRef.current
        if (pending && pending.day === selectedDay) {
          dirtyNoteRef.current = null
          void persistEntry(pending.day, pending.tags, pending.note, pending.share)
        }
      }, 500)
    },
    [state, selectedDay, persistEntry],
  )

  const handleClearDay = useCallback(async () => {
    flushPendingNote()
    setNoteDraft('')
    setState((prev) => {
      if (!prev) return prev
      const nextEntries = { ...prev.entries }
      delete nextEntries[selectedDay]
      return { ...prev, entries: nextEntries }
    })
    try {
      const res = await api.deleteJournalEntry(selectedDay)
      setState((prev) => (prev ? { ...prev, frequent_tag_ids: res.frequent_tag_ids } : prev))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear day')
    }
  }, [flushPendingNote, selectedDay])

  const handleCreateTag = useCallback(async () => {
    const en = newTagNameEn.trim()
    const ru = newTagNameRu.trim()
    if ((!en && !ru) || creatingTag) return
    setCreatingTag(true)
    setError(null)
    try {
      const res = await api.createJournalTag({
        label_en: en || ru,
        label_ru: ru || en,
        category: newTagCategory,
        sentiment: newTagSentiment,
        private: newTagPrivate,
      })
      setState((prev) => (prev ? { ...prev, tags: res.tags } : prev))
      setNewTagNameEn('')
      setNewTagNameRu('')
      setNewTagPrivate(false)
      setShowNewTag(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create tag')
    } finally {
      setCreatingTag(false)
    }
  }, [newTagNameEn, newTagNameRu, creatingTag, newTagCategory, newTagSentiment, newTagPrivate])

  const handleToggleTagPrivacy = useCallback(async (tag: JournalTag) => {
    try {
      const res = await api.updateJournalTag(tag.id, { private: !tag.private })
      setState((prev) => (prev ? { ...prev, tags: res.tags } : prev))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update tag')
    }
  }, [])

  const startEditingTag = useCallback((tag: JournalTag) => {
    setShowNewTag(false)
    setEditingTagId(tag.id)
    setEditLabelEn(tag.label_en)
    setEditLabelRu(tag.label_ru)
    setEditCategory(tag.category)
    setEditSentiment(tag.sentiment)
    setEditPrivate(tag.private)
  }, [])

  const handleSaveTagEdit = useCallback(async () => {
    if (!editingTagId || savingTagEdit) return
    const en = editLabelEn.trim()
    const ru = editLabelRu.trim()
    if (!en && !ru) return
    setSavingTagEdit(true)
    setError(null)
    try {
      const res = await api.updateJournalTag(editingTagId, {
        label_en: en || ru,
        label_ru: ru || en,
        category: editCategory,
        sentiment: editSentiment,
        private: editPrivate,
      })
      setState((prev) => (prev ? { ...prev, tags: res.tags } : prev))
      setEditingTagId(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update tag')
    } finally {
      setSavingTagEdit(false)
    }
  }, [editingTagId, savingTagEdit, editLabelEn, editLabelRu, editCategory, editSentiment, editPrivate])

  const handleDeleteTag = useCallback(
    async (tagId: string) => {
      try {
        const res = await api.deleteJournalTag(tagId, false)
        setState((prev) =>
          prev
            ? {
                ...prev,
                tags: res.tags,
                entries: res.entries,
                frequent_tag_ids: res.frequent_tag_ids,
              }
            : prev,
        )
        if (highlightTagId === tagId) {
          setHighlightTagId(null)
        }
        if (editingTagId === tagId) {
          setEditingTagId(null)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to delete tag')
      }
    },
    [highlightTagId, editingTagId],
  )

  const handleRestoreDefaultTags = useCallback(async () => {
    try {
      const res = await api.resetJournalTags(false)
      setState((prev) =>
        prev
          ? {
              ...prev,
              categories: res.categories ?? prev.categories,
              tags: res.tags,
            }
          : prev,
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore default tags')
    }
  }, [])

  const handleMoveTagCategory = useCallback(
    async (tagId: string, targetCategoryId: string) => {
      if (!state) return
      const existing = state.tags.find((t) => t.id === tagId)
      if (!existing || existing.category === targetCategoryId) return

      const previousTags = state.tags
      setState((prev) =>
        prev
          ? {
              ...prev,
              tags: prev.tags.map((t) =>
                t.id === tagId ? { ...t, category: targetCategoryId } : t,
              ),
            }
          : prev,
      )
      if (editingTagId === tagId) {
        setEditCategory(targetCategoryId)
      }
      try {
        const res = await api.updateJournalTag(tagId, { category: targetCategoryId })
        setState((prev) => (prev ? { ...prev, tags: res.tags } : prev))
      } catch (err) {
        setState((prev) => (prev ? { ...prev, tags: previousTags } : prev))
        setError(err instanceof Error ? err.message : 'Failed to move tag')
      }
    },
    [state, editingTagId],
  )

  const handleCreateCategory = useCallback(async () => {
    const en = newCatNameEn.trim()
    const ru = newCatNameRu.trim()
    if ((!en && !ru) || creatingCategory) return
    setCreatingCategory(true)
    setError(null)
    try {
      const res = await api.createJournalCategory({
        name_en: en || ru,
        name_ru: ru || en,
      })
      setState((prev) => (prev ? { ...prev, categories: res.categories } : prev))
      setNewCatNameEn('')
      setNewCatNameRu('')
      setShowNewCategory(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create category')
    } finally {
      setCreatingCategory(false)
    }
  }, [newCatNameEn, newCatNameRu, creatingCategory])

  const startEditingCategory = useCallback((cat: JournalCategory) => {
    setShowNewTag(false)
    setEditingTagId(null)
    setShowNewCategory(false)
    setEditingCategoryId(cat.id)
    setEditCatNameEn(cat.name_en)
    setEditCatNameRu(cat.name_ru)
  }, [])

  const handleSaveCategoryEdit = useCallback(async () => {
    if (!editingCategoryId || savingCatEdit) return
    const en = editCatNameEn.trim()
    const ru = editCatNameRu.trim()
    if (!en && !ru) return
    setSavingCatEdit(true)
    setError(null)
    try {
      const res = await api.updateJournalCategory(editingCategoryId, {
        name_en: en || ru,
        name_ru: ru || en,
      })
      setState((prev) => (prev ? { ...prev, categories: res.categories } : prev))
      setEditingCategoryId(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rename category')
    } finally {
      setSavingCatEdit(false)
    }
  }, [editingCategoryId, savingCatEdit, editCatNameEn, editCatNameRu])

  const executeDeleteCategory = useCallback(
    async (
      catId: string,
      opts?: { target_category_id?: string; new_name_en?: string; new_name_ru?: string },
    ) => {
      setError(null)
      const res = await api.deleteJournalCategory(catId, opts)
      setState((prev) =>
        prev ? { ...prev, categories: res.categories, tags: res.tags } : prev,
      )
      if (editingCategoryId === catId) {
        setEditingCategoryId(null)
      }
      if (newTagCategory === catId) {
        setNewTagCategory(res.categories[0]?.id ?? UNCATEGORIZED_ID)
      }
      if (editCategory === catId) {
        setEditCategory(res.target_category_id || UNCATEGORIZED_ID)
      }
    },
    [editingCategoryId, newTagCategory, editCategory],
  )

  const handleRequestDeleteCategory = useCallback(
    (cat: JournalCategory) => {
      if (!state) return
      const tagCount = state.tags.filter((tg) => tg.category === cat.id).length
      if (tagCount === 0) {
        void executeDeleteCategory(cat.id).catch((err) => {
          setError(err instanceof Error ? err.message : 'Failed to delete category')
        })
      } else {
        setDeletingCategory({ category: cat, tagCount })
      }
    },
    [state, executeDeleteCategory],
  )

  const tagById = useMemo(() => {
    const map = new Map<string, JournalTag>()
    for (const tag of state?.tags ?? []) {
      map.set(tag.id, tag)
    }
    return map
  }, [state])

  const frequentTags = useMemo(() => {
    if (!state) return []
    const ids = [...state.frequent_tag_ids]
    if (ids.length === 0) {
      for (const id of STARTER_FREQUENT_IDS) {
        if (tagById.has(id)) ids.push(id)
      }
    }
    return ids
      .map((id) => tagById.get(id))
      .filter((item): item is JournalTag => Boolean(item))
      .slice(0, 8)
  }, [state, tagById])

  const filteredCategories = useMemo(() => {
    if (!state) return []
    const q = searchQuery.trim().toLowerCase()
    const catIds = new Set(state.categories.map((c) => c.id))
    const matchesQuery = (tag: JournalTag) => {
      if (!q) return true
      return (
        tag.label_en.toLowerCase().includes(q) ||
        tag.label_ru.toLowerCase().includes(q) ||
        tag.id.toLowerCase().includes(q)
      )
    }

    const groups = state.categories
      .map((cat) => {
        const tags = state.tags.filter((tag) => tag.category === cat.id && matchesQuery(tag))
        return { category: cat, tags, isSystem: false }
      })
      .filter((group) => group.tags.length > 0 || (!q && (manageMode || draggingTagId !== null)))

    const uncategorizedTags = state.tags.filter(
      (tag) =>
        (tag.category === UNCATEGORIZED_ID || !catIds.has(tag.category)) && matchesQuery(tag),
    )

    if (uncategorizedTags.length > 0 || (!q && draggingTagId !== null)) {
      groups.push({
        category: {
          id: UNCATEGORIZED_ID,
          name_en: translations.en.journalUncategorized,
          name_ru: translations.ru.journalUncategorized,
        },
        tags: uncategorizedTags,
        isSystem: true,
      })
    }

    return groups
  }, [state, searchQuery, manageMode, draggingTagId])

  const removedTagsOnSelectedDay = useMemo(() => {
    return currentEntry.tags.filter((tid) => !tagById.has(tid))
  }, [currentEntry.tags, tagById])

  const monthCells = useMemo(
    () => buildMonthGrid(viewMonth.year, viewMonth.month),
    [viewMonth.year, viewMonth.month],
  )

  const monthSummary = useMemo(() => {
    if (!state) return { daysLogged: 0, counts: [] as { tag: JournalTag; count: number }[] }
    const prefix = `${viewMonth.year}-${String(viewMonth.month).padStart(2, '0')}-`
    let daysLogged = 0
    const tagCounts = new Map<string, number>()

    for (const [dayKey, entry] of Object.entries(state.entries)) {
      if (!dayKey.startsWith(prefix)) continue
      daysLogged += 1
      for (const tid of entry.tags) {
        if (tagById.has(tid)) {
          tagCounts.set(tid, (tagCounts.get(tid) ?? 0) + 1)
        }
      }
    }

    const counts = Array.from(tagCounts.entries())
      .map(([tid, count]) => ({ tag: tagById.get(tid)!, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8)

    return { daysLogged, counts }
  }, [state, viewMonth.year, viewMonth.month, tagById])

  const formattedSelectedDate = useMemo(() => {
    const { year, month, day } = parseIsoParts(selectedDay)
    const dt = new Date(year, month - 1, day)
    const wd = translations[lang].journalWeekdaysFull[dt.getDay()] ?? ''
    const monNames = translations[lang].journalMonthsFull
    const mon = monNames[month - 1] ?? String(month)
    return lang === 'ru' ? `${wd}, ${day} ${mon} ${year}` : `${wd}, ${mon} ${day}, ${year}`
  }, [selectedDay, lang])

  const todayIso = localTodayIso()
  const todayYear = Number(todayIso.slice(0, 4))
  const journalYearOptions = useMemo(() => {
    const minY = Math.min(2015, viewMonth.year)
    const maxY = Math.max(todayYear + 1, viewMonth.year)
    const out: number[] = []
    for (let y = minY; y <= maxY; y++) out.push(y)
    return out
  }, [todayYear, viewMonth.year])
  const hasEntryOnSelectedDay = Boolean(state?.entries[selectedDay])

  if (loading && !state) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-zinc-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-emerald-400" />
        <span>{t('loadingTelemetry')}</span>
      </div>
    )
  }

  return (
    <div className="flex h-full w-full flex-col gap-5 p-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-800/90 bg-surface-card p-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
            <NotebookPen className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">{t('journal')}</h1>
            <p className="mt-0.5 text-xs text-zinc-400">{t('journalSubtitle')}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setBackupOpen(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/80 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-emerald-500/50 hover:text-white"
        >
          <ArchiveRestore className="h-3.5 w-3.5 text-emerald-400" />
          <span>{t('journalBackupExport')}</span>
        </button>
      </div>

      {error && (
        <div className="flex items-center justify-between rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-300 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Option A 2-Column Split View */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[350px_minmax(0,1fr)] xl:grid-cols-[380px_minmax(0,1fr)]">
        {/* Left Card: Calendar & Month Summary */}
        <section className="flex flex-col rounded-xl border border-zinc-800/80 bg-surface-rail p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <div className="relative flex items-center">
                <select
                  aria-label="Select month"
                  value={viewMonth.month}
                  onChange={(e) =>
                    setViewMonth((prev) => ({ ...prev, month: Number(e.target.value) }))
                  }
                  className="h-7 appearance-none rounded-md border border-zinc-800 bg-zinc-900 pl-2 pr-6 text-xs font-semibold text-white focus:border-emerald-500/60 focus:outline-none cursor-pointer"
                >
                  {translations[lang].journalMonthsFull.map((mon, idx) => (
                    <option key={mon} value={idx + 1}>
                      {mon}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-1.5 h-3 w-3 text-zinc-400" />
              </div>
              <div className="relative flex items-center">
                <select
                  aria-label="Select year"
                  value={viewMonth.year}
                  onChange={(e) =>
                    setViewMonth((prev) => ({ ...prev, year: Number(e.target.value) }))
                  }
                  className="h-7 appearance-none rounded-md border border-zinc-800 bg-zinc-900 pl-2 pr-6 text-xs font-semibold tabular-nums text-white focus:border-emerald-500/60 focus:outline-none cursor-pointer"
                >
                  {journalYearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-1.5 h-3 w-3 text-zinc-400" />
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => selectDay(todayIso)}
                className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-zinc-700 hover:text-white"
              >
                {t('journalToday')}
              </button>
              <button
                type="button"
                onClick={() => setViewMonth((prev) => shiftMonth(prev.year, prev.month, -1))}
                className="rounded-md border border-zinc-800 bg-zinc-900 p-1 text-zinc-400 transition hover:border-zinc-700 hover:text-white"
                aria-label="Previous month"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMonth((prev) => shiftMonth(prev.year, prev.month, 1))}
                className="rounded-md border border-zinc-800 bg-zinc-900 p-1 text-zinc-400 transition hover:border-zinc-700 hover:text-white"
                aria-label="Next month"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Weekday Headers */}
          <div className="mb-1.5 grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-zinc-500">
            {translations[lang].journalWeekdaysShort.map((wd) => (
              <div key={wd} className="py-1">
                {wd}
              </div>
            ))}
          </div>

          {/* Calendar Day Cells */}
          <div className="grid grid-cols-7 gap-1">
            {monthCells.map((cell) => {
              const entry = state?.entries[cell.iso]
              const isSelected = cell.iso === selectedDay
              const isToday = cell.iso === todayIso
              const isHighlighted =
                Boolean(highlightTagId) && Boolean(entry?.tags.includes(highlightTagId!))

              // Collect unique sentiments present on the day in fixed order (never hide positive behind 3 negative tags)
              const dots: string[] = []
              if (entry) {
                const present = new Set<JournalSentiment>()
                for (const tid of entry.tags) {
                  const tg = tagById.get(tid)
                  if (tg) present.add(tg.sentiment)
                }
                if (present.has('positive')) dots.push(sentimentDotClass('positive'))
                if (present.has('negative')) dots.push(sentimentDotClass('negative'))
                if (present.has('neutral')) dots.push(sentimentDotClass('neutral'))
                if (entry.note.trim()) {
                  dots.push('bg-amber-400')
                }
              }

              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => selectDay(cell.iso)}
                  className={`relative flex h-11 flex-col items-center justify-center rounded-lg text-xs transition ${
                    isSelected
                      ? 'bg-emerald-500/15 font-semibold text-white ring-1 ring-emerald-400/80'
                      : isHighlighted
                        ? 'bg-amber-500/15 font-medium text-amber-200 ring-1 ring-amber-400/70'
                        : isToday
                          ? 'bg-zinc-800/50 font-semibold text-white ring-1 ring-zinc-600/80 hover:bg-zinc-800/80'
                          : cell.inCurrentMonth
                            ? 'text-zinc-200 hover:bg-zinc-800/70'
                            : 'text-zinc-600 hover:bg-zinc-800/40'
                  }`}
                >
                  <span>{cell.dayNum}</span>
                  <span className="mt-1 flex h-1.5 items-center gap-0.5">
                    {dots.map((cls, idx) => (
                      <span key={idx} className={`h-1 w-1 rounded-full ${cls}`} />
                    ))}
                  </span>
                  {entry && entry.share_with_ai === false && (
                    <EyeOff className="absolute top-1 right-1 h-2.5 w-2.5 text-amber-400/70" />
                  )}
                </button>
              )
            })}
          </div>

          {/* Month Summary */}
          <div className="mt-5 flex min-h-0 flex-1 flex-col border-t border-zinc-800/80 pt-4">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                {t('journalMonthSummary')}
              </h3>
              <span className="text-[11px] tabular-nums text-zinc-400">
                {monthSummary.daysLogged} {t('journalDaysLogged')}
              </span>
            </div>

            {highlightTagId && (
              <button
                type="button"
                onClick={() => setHighlightTagId(null)}
                className="mb-2 inline-flex items-center gap-1 self-start rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-200 hover:bg-amber-500/20"
              >
                <X className="h-3 w-3" />
                <span>{t('journalFilterHighlightClear')}</span>
              </button>
            )}

            {monthSummary.counts.length === 0 ? (
              <p className="text-xs text-zinc-500">{t('journalNoEntriesMonth')}</p>
            ) : (
              <div className="space-y-1.5 overflow-y-auto pr-1">
                {monthSummary.counts.map(({ tag, count }) => {
                  const isHl = highlightTagId === tag.id
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      onClick={() => setHighlightTagId((prev) => (prev === tag.id ? null : tag.id))}
                      className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                        isHl
                          ? 'border-amber-500/60 bg-amber-500/10 text-amber-100'
                          : 'border-zinc-800/80 bg-zinc-900/50 text-zinc-300 hover:border-zinc-700 hover:text-white'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${sentimentDotClass(tag.sentiment)}`}
                        />
                        <span className="truncate">{tagLabel(tag, lang)}</span>
                        {tag.private && <Lock className="h-3 w-3 shrink-0 text-amber-400/80" />}
                      </span>
                      <span className="ml-2 shrink-0 font-mono text-[11px] tabular-nums text-zinc-400">
                        {count}
                        {t('journalDayCountSuffix')}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </section>

        {/* Right Card: Selected Day Editor */}
        <section className="flex min-h-0 flex-col rounded-xl border border-zinc-800/80 bg-surface-rail p-5">
          {/* Day Header + AI Share Switch */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 pb-3.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => selectDay(shiftIsoDay(selectedDay, -1))}
                className="rounded-md border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 transition hover:border-zinc-700 hover:text-white"
                aria-label="Previous day"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <h2 className="text-base font-semibold text-white">{formattedSelectedDate}</h2>
              <button
                type="button"
                onClick={() => selectDay(shiftIsoDay(selectedDay, 1))}
                className="rounded-md border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 transition hover:border-zinc-700 hover:text-white"
                aria-label="Next day"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>

              {saving ? (
                <span className="ml-1 inline-flex items-center gap-1 text-[11px] text-zinc-400">
                  <Loader2 className="h-3 w-3 animate-spin text-emerald-400" />
                  {t('journalSaving')}
                </span>
              ) : savedIndicator ? (
                <span className="ml-1 inline-flex items-center gap-1 text-[11px] text-emerald-400">
                  <Check className="h-3 w-3" />
                  {t('journalSaved')}
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-2.5">
              {hasEntryOnSelectedDay && (
                <button
                  type="button"
                  onClick={() => void handleClearDay()}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-400 transition hover:border-rose-500/40 hover:text-rose-300"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>{t('journalClearDay')}</span>
                </button>
              )}

              <button
                type="button"
                role="switch"
                aria-checked={currentEntry.share_with_ai}
                onClick={handleToggleShareWithAi}
                className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                  currentEntry.share_with_ai
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                }`}
              >
                {currentEntry.share_with_ai ? (
                  <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5 text-amber-400" />
                )}
                <span>{t('journalShareWithAi')}</span>
                <span
                  className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition ${
                    currentEntry.share_with_ai ? 'bg-emerald-500' : 'bg-zinc-700'
                  }`}
                >
                  <span
                    className={`h-3 w-3 rounded-full bg-white transition-transform ${
                      currentEntry.share_with_ai ? 'translate-x-3' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            </div>
          </div>

          {!currentEntry.share_with_ai && (
            <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
              <EyeOff className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{t('journalHiddenFromAiHint')}</span>
            </div>
          )}

          {/* Frequent Tags */}
          {frequentTags.length > 0 && (
            <div className="mt-4">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                {t('journalFrequent')}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {frequentTags.map((tag) => {
                  const isActive = currentEntry.tags.includes(tag.id)
                  return (
                    <button
                      key={`freq-${tag.id}`}
                      type="button"
                      onClick={() => handleToggleTag(tag.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                        isActive
                          ? activeChipClass(tag.sentiment)
                          : 'border-zinc-800 bg-zinc-900/90 text-zinc-300 hover:border-zinc-700 hover:text-white'
                      }`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${sentimentDotClass(tag.sentiment)}`} />
                      <span>{tagLabel(tag, lang)}</span>
                      {tag.private && (
                        <Lock
                          className="h-3 w-3 text-amber-400/90"
                          aria-label={t('journalPrivateTagHint')}
                        />
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* Search + New Tag + Manage Tags Controls */}
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-zinc-800/80 pt-4">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('journalSearchTags')}
                className="w-full rounded-lg border border-zinc-700/80 bg-zinc-950/90 py-1.5 pr-8 pl-8 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-emerald-500/60"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-zinc-500 hover:text-zinc-300"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setEditingTagId(null)
                setShowNewCategory(false)
                setEditingCategoryId(null)
                setShowNewTag((v) => !v)
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                showNewTag
                  ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-200 hover:border-zinc-700 hover:text-white'
              }`}
            >
              <Plus className="h-3.5 w-3.5 text-emerald-400" />
              <span>{t('journalNewTag')}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setManageMode((v) => {
                  const next = !v
                  if (!next) {
                    setEditingTagId(null)
                    setShowNewCategory(false)
                    setEditingCategoryId(null)
                  }
                  return next
                })
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                manageMode
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>{manageMode ? t('journalDoneManaging') : t('journalManageTags')}</span>
            </button>

            {manageMode && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setShowNewTag(false)
                    setEditingTagId(null)
                    setEditingCategoryId(null)
                    setShowNewCategory((v) => !v)
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                    showNewCategory
                      ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                      : 'border-zinc-800 bg-zinc-900 text-zinc-200 hover:border-zinc-700 hover:text-white'
                  }`}
                >
                  <FolderPlus className="h-3.5 w-3.5 text-cyan-400" />
                  <span>{t('journalNewCategory')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleRestoreDefaultTags()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-200"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{t('journalRestoreDefaults')}</span>
                </button>
              </>
            )}
          </div>

          {manageMode && (
            <div className="mt-2 flex items-center gap-1.5 text-[11px] text-zinc-500">
              <GripVertical className="h-3 w-3 text-zinc-500" />
              <span>{t('journalDragHint')}</span>
            </div>
          )}

          {/* Inline Create Custom Tag Form */}
          {showNewTag && (
            <TagEditorCard
              accent="emerald"
              title={t('journalNewTag')}
              onClose={() => setShowNewTag(false)}
              labelEn={newTagNameEn}
              onChangeLabelEn={setNewTagNameEn}
              labelRu={newTagNameRu}
              onChangeLabelRu={setNewTagNameRu}
              category={newTagCategory}
              onChangeCategory={setNewTagCategory}
              categories={state?.categories ?? []}
              sentiment={newTagSentiment}
              onChangeSentiment={setNewTagSentiment}
              isPrivate={newTagPrivate}
              onChangePrivate={setNewTagPrivate}
              onCancel={() => setShowNewTag(false)}
              onSubmit={() => void handleCreateTag()}
              submitLabel={t('journalAddTag')}
              submitting={creatingTag}
              lang={lang}
            />
          )}

          {/* Inline Edit Existing Tag Form (Manage tags mode) */}
          {manageMode && editingTagId && (
            <TagEditorCard
              accent="amber"
              title={t('journalEditTag')}
              onClose={() => setEditingTagId(null)}
              labelEn={editLabelEn}
              onChangeLabelEn={setEditLabelEn}
              labelRu={editLabelRu}
              onChangeLabelRu={setEditLabelRu}
              category={editCategory}
              onChangeCategory={setEditCategory}
              categories={state?.categories ?? []}
              sentiment={editSentiment}
              onChangeSentiment={setEditSentiment}
              isPrivate={editPrivate}
              onChangePrivate={setEditPrivate}
              onCancel={() => setEditingTagId(null)}
              onSubmit={() => void handleSaveTagEdit()}
              submitLabel={t('journalSaveTag')}
              submitting={savingTagEdit}
              lang={lang}
            />
          )}

          {/* Inline Create Category Form */}
          {manageMode && showNewCategory && (
            <CategoryEditorCard
              accent="cyan"
              title={t('journalNewCategory')}
              onClose={() => setShowNewCategory(false)}
              nameEn={newCatNameEn}
              onChangeNameEn={setNewCatNameEn}
              nameRu={newCatNameRu}
              onChangeNameRu={setNewCatNameRu}
              onCancel={() => setShowNewCategory(false)}
              onSubmit={() => void handleCreateCategory()}
              submitLabel={t('journalCreateCategoryBtn')}
              submitting={creatingCategory}
            />
          )}

          {/* Inline Rename Category Form */}
          {manageMode && editingCategoryId && (
            <CategoryEditorCard
              accent="amber"
              title={t('journalEditCategory')}
              onClose={() => setEditingCategoryId(null)}
              nameEn={editCatNameEn}
              onChangeNameEn={setEditCatNameEn}
              nameRu={editCatNameRu}
              onChangeNameRu={setEditCatNameRu}
              onCancel={() => setEditingCategoryId(null)}
              onSubmit={() => void handleSaveCategoryEdit()}
              submitLabel={t('journalSaveTag')}
              submitting={savingCatEdit}
            />
          )}

          {/* Categorized Tag Sections (Visually Distinct Cards + Drag & Drop) */}
          <div className="mt-4 min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
            {filteredCategories.map(({ category, tags, isSystem }) => {
              const meta = getCategoryMeta(category.id)
              const CatIcon = meta.icon
              const isDropActive =
                dragOverCatId === category.id &&
                draggingTagId !== null &&
                tagById.get(draggingTagId)?.category !== category.id

              return (
                <div
                  key={category.id}
                  onDragOver={(e) => {
                    if (!draggingTagId) return
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                    if (dragOverCatId !== category.id) {
                      setDragOverCatId(category.id)
                    }
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                      setDragOverCatId((prev) => (prev === category.id ? null : prev))
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    const droppedTagId = e.dataTransfer.getData('text/plain') || draggingTagId
                    setDraggingTagId(null)
                    setDragOverCatId(null)
                    if (droppedTagId) {
                      void handleMoveTagCategory(droppedTagId, category.id)
                    }
                  }}
                  className={`rounded-xl border border-l-[3px] p-3 transition ${
                    isDropActive
                      ? 'border-emerald-400/80 border-l-emerald-400 bg-emerald-500/10 ring-1 ring-emerald-400/40'
                      : isSystem
                        ? `border-dashed border-zinc-700/80 ${meta.accentBorderCls} bg-zinc-900/35`
                        : `border-zinc-800/90 ${meta.accentBorderCls} bg-surface-elevated/80`
                  }`}
                >
                  <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-zinc-800/70 pb-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <CatIcon className={`h-3.5 w-3.5 shrink-0 ${meta.iconCls}`} />
                      <span className="truncate text-xs font-semibold tracking-wide text-zinc-100">
                        {categoryLabel(category, lang)}
                      </span>
                      <span className="shrink-0 rounded-full bg-zinc-800/90 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-zinc-400">
                        {tags.length}
                      </span>
                    </div>

                    {manageMode && !isSystem && (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => startEditingCategory(category)}
                          title={t('journalEditCategory')}
                          className={`rounded p-1 transition ${
                            editingCategoryId === category.id
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'text-zinc-400 hover:bg-zinc-800 hover:text-white'
                          }`}
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRequestDeleteCategory(category)}
                          title={t('journalDeleteCategory')}
                          className="rounded p-1 text-rose-400 transition hover:bg-rose-500/20 hover:text-rose-300"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>

                  {tags.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-zinc-800 px-3 py-2 text-center text-[11px] text-zinc-500">
                      {t('journalDropTagsHere')}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {tags.map((tag) => {
                        const isActive = currentEntry.tags.includes(tag.id)
                        const isDragging = draggingTagId === tag.id

                        if (manageMode) {
                          const isBeingEdited = editingTagId === tag.id
                          return (
                            <div
                              key={tag.id}
                              draggable
                              onDragStart={(e) => {
                                e.dataTransfer.setData('text/plain', tag.id)
                                e.dataTransfer.effectAllowed = 'move'
                                setDraggingTagId(tag.id)
                              }}
                              onDragEnd={() => {
                                setDraggingTagId(null)
                                setDragOverCatId(null)
                              }}
                              className={`inline-flex cursor-grab items-center gap-1 rounded-full border px-2.5 py-1 text-xs text-zinc-200 transition active:cursor-grabbing ${
                                isDragging
                                  ? 'opacity-45'
                                  : isBeingEdited
                                    ? 'border-amber-500/70 bg-amber-500/10'
                                    : 'border-zinc-700 bg-zinc-900 hover:border-zinc-600'
                              }`}
                            >
                              <GripVertical className="h-3 w-3 shrink-0 text-zinc-500" />
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${sentimentDotClass(tag.sentiment)}`}
                              />
                              <span>{tagLabel(tag, lang)}</span>
                              <button
                                type="button"
                                onClick={() => startEditingTag(tag)}
                                title={t('journalEditTag')}
                                className={`ml-0.5 rounded p-0.5 transition ${
                                  isBeingEdited
                                    ? 'text-amber-300'
                                    : 'text-zinc-400 hover:bg-zinc-800 hover:text-white'
                                }`}
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleToggleTagPrivacy(tag)}
                                title={t('journalPrivateTagHint')}
                                className={`rounded p-0.5 transition ${
                                  tag.private
                                    ? 'text-amber-400 hover:bg-amber-500/20'
                                    : 'text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300'
                                }`}
                              >
                                {tag.private ? (
                                  <Lock className="h-3 w-3" />
                                ) : (
                                  <LockOpen className="h-3 w-3" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteTag(tag.id)}
                                title={t('journalDeleteTagConfirm')}
                                className="rounded p-0.5 text-rose-400 transition hover:bg-rose-500/20 hover:text-rose-300"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          )
                        }

                        return (
                          <button
                            key={tag.id}
                            type="button"
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData('text/plain', tag.id)
                              e.dataTransfer.effectAllowed = 'move'
                              setDraggingTagId(tag.id)
                            }}
                            onDragEnd={() => {
                              setDraggingTagId(null)
                              setDragOverCatId(null)
                            }}
                            onClick={() => handleToggleTag(tag.id)}
                            title={tag.private ? t('journalPrivateTagHint') : undefined}
                            className={`inline-flex cursor-grab items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition active:cursor-grabbing ${
                              isDragging
                                ? 'opacity-45'
                                : isActive
                                  ? activeChipClass(tag.sentiment)
                                  : 'border-zinc-800 bg-zinc-950/75 text-zinc-300 hover:border-zinc-700 hover:text-white'
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${sentimentDotClass(tag.sentiment)}`}
                            />
                            <span>{tagLabel(tag, lang)}</span>
                            {tag.private && <Lock className="h-3 w-3 text-amber-400/90" />}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}

            {removedTagsOnSelectedDay.length > 0 && (
              <div>
                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  {t('journalRemovedTagsOnDay')}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {removedTagsOnSelectedDay.map((tid) => (
                    <button
                      key={tid}
                      type="button"
                      onClick={() => handleToggleTag(tid)}
                      className="inline-flex items-center gap-1 rounded-full border border-zinc-700 bg-zinc-900/60 px-2.5 py-1 text-xs text-zinc-400 hover:border-rose-500/50 hover:text-rose-300"
                    >
                      <span>{tid}</span>
                      <X className="h-3 w-3" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Notes Section */}
          <div className="mt-4 shrink-0 border-t border-zinc-800/80 pt-3.5">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label
                htmlFor="journal-notes"
                className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400"
              >
                {t('journalNotes')}
              </label>
              <div className="flex items-center gap-2">
                {noteDraft.length > 0 && (
                  <span
                    className={`font-mono text-[10px] tabular-nums ${
                      noteDraft.length >= MAX_JOURNAL_NOTE_LENGTH
                        ? 'text-rose-400'
                        : noteDraft.length >= Math.floor(MAX_JOURNAL_NOTE_LENGTH * 0.9)
                          ? 'text-amber-400'
                          : 'text-zinc-500'
                    }`}
                  >
                    {noteDraft.length.toLocaleString()} / {MAX_JOURNAL_NOTE_LENGTH.toLocaleString()}
                  </span>
                )}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    flushPendingNote()
                    setEditingNote(false)
                    setNotesModalOpen(true)
                  }}
                  title={`${t('journalExpandNotes')} (N)`}
                  aria-label={t('journalExpandNotes')}
                  className="inline-flex items-center gap-1 rounded-control-sm border border-zinc-800 bg-zinc-900/70 px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-400 transition hover:border-zinc-700 hover:bg-zinc-800 hover:text-zinc-100"
                >
                  <Maximize2 className="h-3 w-3" />
                  <span>{t('journalExpandBtn')}</span>
                </button>
              </div>
            </div>
            {!editingNote && noteDraft.trim().length > 0 ? (
              <div
                role="button"
                tabIndex={0}
                onClick={() => setEditingNote(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setEditingNote(true)
                  }
                }}
                className="h-[76px] w-full cursor-text overflow-y-auto break-words rounded-panel border border-zinc-800 bg-zinc-950/80 px-3.5 py-2 text-xs leading-relaxed text-zinc-100 transition hover:border-zinc-700 [&_a]:text-emerald-400 [&_a]:underline [&_code]:rounded [&_code]:bg-zinc-800 [&_code]:px-1 [&_em]:italic [&_h1]:mb-1 [&_h1]:text-sm [&_h1]:font-bold [&_h2]:mb-1 [&_h2]:text-xs [&_h2]:font-bold [&_h3]:mb-0.5 [&_h3]:text-xs [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-4 [&_p]:mb-1.5 [&_p:last-child]:mb-0 [&_strong]:font-semibold [&_strong]:text-white [&_ul]:list-disc [&_ul]:pl-4"
              >
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{noteDraft}</ReactMarkdown>
              </div>
            ) : (
              <textarea
                ref={noteTextareaRef}
                id="journal-notes"
                rows={3}
                wrap="soft"
                maxLength={MAX_JOURNAL_NOTE_LENGTH}
                value={noteDraft}
                onChange={(e) => handleNoteChange(e.target.value)}
                onFocus={() => setEditingNote(true)}
                onBlur={() => {
                  flushPendingNote()
                  setEditingNote(false)
                }}
                placeholder={t('journalNotesPlaceholder')}
                className="block h-[76px] w-full min-w-0 resize-none overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-words rounded-panel border border-zinc-800 bg-zinc-950/80 px-3.5 py-2 text-xs leading-relaxed text-zinc-100 placeholder-zinc-500 outline-none focus:border-emerald-500/60"
              />
            )}
          </div>
        </section>
      </div>

      <JournalNotesModal
        open={notesModalOpen}
        dayLabel={formattedSelectedDate}
        value={noteDraft}
        saving={saving}
        savedIndicator={savedIndicator}
        onChange={handleNoteChange}
        onFlush={flushPendingNote}
        onClose={() => setNotesModalOpen(false)}
      />

      {backupOpen && (
        <JournalBackupModal
          onClose={() => setBackupOpen(false)}
          onImported={(nextState) => {
            setState(nextState)
            setNoteDraft(nextState.entries[selectedDay]?.note ?? '')
          }}
        />
      )}

      {deletingCategory && (
        <DeleteCategoryModal
          category={deletingCategory.category}
          tagCount={deletingCategory.tagCount}
          otherCategories={(state?.categories ?? []).filter(
            (c) => c.id !== deletingCategory.category.id,
          )}
          onClose={() => setDeletingCategory(null)}
          onConfirm={async (opts) => {
            await executeDeleteCategory(deletingCategory.category.id, opts)
            setDeletingCategory(null)
          }}
        />
      )}
    </div>
  )
}

interface JournalBackupModalProps {
  onClose: () => void
  onImported: (state: JournalStateResponse) => void
}

function JournalBackupModal({ onClose, onImported }: JournalBackupModalProps) {
  const { t } = useI18n()
  const [tab, setTab] = useState<'export' | 'import'>('export')

  // Export state
  const [exportPassword, setExportPassword] = useState('')
  const [exporting, setExporting] = useState(false)
  const [modalError, setModalError] = useState<string | null>(null)
  const [modalSuccess, setModalSuccess] = useState<string | null>(null)

  // Import state
  const [importPayload, setImportPayload] = useState<Record<string, unknown> | null>(null)
  const [importFilename, setImportFilename] = useState<string>('')
  const [importEncrypted, setImportEncrypted] = useState(false)
  const [importPassword, setImportPassword] = useState('')
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge')
  const [importing, setImporting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const handleExport = async () => {
    setModalError(null)
    setModalSuccess(null)
    const pw = exportPassword.trim()
    if (pw && pw.length < 4) {
      setModalError(t('journalPasswordTooShort'))
      return
    }
    setExporting(true)
    try {
      const res = await api.exportJournal(pw || undefined)
      const blob = new Blob([JSON.stringify(res.payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = res.filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      onClose()
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Export failed')
    } finally {
      setExporting(false)
    }
  }

  const handleFileChosen = async (file: File) => {
    setModalError(null)
    setModalSuccess(null)
    try {
      const text = await file.text()
      const parsed = JSON.parse(text) as Record<string, unknown>
      setImportPayload(parsed)
      setImportFilename(file.name)
      setImportEncrypted(parsed?.format === 'hmjournal')
    } catch {
      setImportPayload(null)
      setImportFilename('')
      setImportEncrypted(false)
      setModalError('Invalid JSON or .hmjournal file')
    }
  }

  const handleImport = async () => {
    if (!importPayload) return
    setModalError(null)
    setModalSuccess(null)
    if (importEncrypted && !importPassword.trim()) {
      setModalError(t('journalPasswordRequired'))
      return
    }
    setImporting(true)
    try {
      const res = await api.importJournal(importPayload, {
        password: importEncrypted ? importPassword.trim() : undefined,
        mode: importMode,
      })
      onImported(res.state)
      setModalSuccess(t('journalImportSuccess'))
      window.setTimeout(onClose, 700)
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Import failed')
    } finally {
      setImporting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-zinc-800 bg-surface-rail p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
          <h3 className="text-sm font-semibold text-white">{t('journalBackupTitle')}</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => {
              setTab('export')
              setModalError(null)
              setModalSuccess(null)
            }}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
              tab === 'export' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Download className="h-3.5 w-3.5" />
            <span>{t('journalExportTab')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('import')
              setModalError(null)
              setModalSuccess(null)
            }}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
              tab === 'import' ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{t('journalImportTab')}</span>
          </button>
        </div>

        {modalError && (
          <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {modalError}
          </div>
        )}
        {modalSuccess && (
          <div className="mt-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
            {modalSuccess}
          </div>
        )}

        {tab === 'export' ? (
          <div className="mt-4 space-y-3">
            <p className="text-xs leading-relaxed text-zinc-400">{t('journalExportDesc')}</p>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300">
                {t('journalEncryptPassword')}
              </label>
              <input
                type="password"
                value={exportPassword}
                onChange={(e) => setExportPassword(e.target.value)}
                placeholder={t('journalEncryptPasswordPlaceholder')}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none focus:border-emerald-500"
              />
              <p className="mt-1 text-[11px] text-zinc-500">{t('journalEncryptHint')}</p>
            </div>

            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExport()}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-black transition hover:bg-emerald-400 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{t('journalDownloadBackup')}</span>
            </button>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <p className="text-xs leading-relaxed text-zinc-400">{t('journalImportDesc')}</p>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.hmjournal,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void handleFileChosen(file)
              }}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                const file = e.dataTransfer.files?.[0]
                if (file) void handleFileChosen(file)
              }}
              className="flex w-full flex-col items-center justify-center rounded-xl border border-dashed border-zinc-700 bg-zinc-900/50 px-4 py-5 text-xs text-zinc-300 transition hover:border-emerald-500/60 hover:text-white"
            >
              <Upload className="mb-1.5 h-5 w-5 text-emerald-400" />
              <span>{importFilename || t('journalImportDrop')}</span>
            </button>

            {importEncrypted && (
              <div>
                <label className="mb-1 block text-xs font-medium text-amber-300">
                  {t('journalImportPassword')}
                </label>
                <input
                  type="password"
                  value={importPassword}
                  onChange={(e) => setImportPassword(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white outline-none focus:border-emerald-500"
                />
              </div>
            )}

            <div className="space-y-1.5 pt-1 text-xs text-zinc-300">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="radio"
                  name="journal-import-mode"
                  checked={importMode === 'merge'}
                  onChange={() => setImportMode('merge')}
                  className="accent-emerald-500"
                />
                <span>{t('journalImportModeMerge')}</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="radio"
                  name="journal-import-mode"
                  checked={importMode === 'replace'}
                  onChange={() => setImportMode('replace')}
                  className="accent-rose-500"
                />
                <span>{t('journalImportModeReplace')}</span>
              </label>
            </div>

            <button
              type="button"
              disabled={!importPayload || importing}
              onClick={() => void handleImport()}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-black transition hover:bg-emerald-400 disabled:opacity-40"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{t('journalImportButton')}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

interface TagEditorCardProps {
  accent: 'emerald' | 'amber'
  title: string
  onClose: () => void
  labelEn: string
  onChangeLabelEn: (value: string) => void
  labelRu: string
  onChangeLabelRu: (value: string) => void
  category: string
  onChangeCategory: (value: string) => void
  categories: JournalCategory[]
  sentiment: JournalSentiment
  onChangeSentiment: (value: JournalSentiment) => void
  isPrivate: boolean
  onChangePrivate: (value: boolean) => void
  onCancel: () => void
  onSubmit: () => void
  submitLabel: string
  submitting: boolean
  lang: Lang
}

function TagEditorCard({
  accent,
  title,
  onClose,
  labelEn,
  onChangeLabelEn,
  labelRu,
  onChangeLabelRu,
  category,
  onChangeCategory,
  categories,
  sentiment,
  onChangeSentiment,
  isPrivate,
  onChangePrivate,
  onCancel,
  onSubmit,
  submitLabel,
  submitting,
  lang,
}: TagEditorCardProps) {
  const { t } = useI18n()
  const isAmber = accent === 'amber'
  const cardCls = isAmber
    ? 'border-amber-500/40 bg-zinc-900/75'
    : 'border-emerald-500/35 bg-zinc-900/70'
  const focusCls = isAmber ? 'focus-within:border-amber-500' : 'focus-within:border-emerald-500'
  const selectFocusCls = isAmber ? 'focus:border-amber-500' : 'focus:border-emerald-500'
  const submitBtnCls = isAmber
    ? 'bg-amber-500 hover:bg-amber-400'
    : 'bg-emerald-500 hover:bg-emerald-400'

  return (
    <div className={`mt-3 rounded-xl border p-3 ${cardCls}`}>
      <div
        className={`mb-2.5 flex items-center justify-between text-[11px] font-semibold ${
          isAmber ? 'text-amber-200' : 'text-emerald-200'
        }`}
      >
        <span>{title}</span>
        <button
          type="button"
          onClick={onClose}
          className="text-zinc-400 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Vertical EN (top) & RU (bottom) inputs with explicit language badges */}
      <div className="space-y-2">
        <div
          className={`flex items-center overflow-hidden rounded-lg border border-zinc-700 bg-zinc-950 ${focusCls}`}
        >
          <span className="w-10 shrink-0 border-r border-zinc-800 bg-zinc-900 py-1.5 text-center font-mono text-[11px] font-semibold text-zinc-400">
            EN
          </span>
          <input
            type="text"
            value={labelEn}
            onChange={(e) => onChangeLabelEn(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                onSubmit()
              }
            }}
            placeholder={t('journalTagNameEn')}
            className="min-w-0 flex-1 bg-transparent px-3 py-1.5 text-xs text-white placeholder-zinc-500 outline-none"
          />
        </div>

        <div
          className={`flex items-center overflow-hidden rounded-lg border border-zinc-700 bg-zinc-950 ${focusCls}`}
        >
          <span className="w-10 shrink-0 border-r border-zinc-800 bg-zinc-900 py-1.5 text-center font-mono text-[11px] font-semibold text-zinc-400">
            RU
          </span>
          <input
            type="text"
            value={labelRu}
            onChange={(e) => onChangeLabelRu(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                onSubmit()
              }
            }}
            placeholder={t('journalTagNameRu')}
            className="min-w-0 flex-1 bg-transparent px-3 py-1.5 text-xs text-white placeholder-zinc-500 outline-none"
          />
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
          <select
            value={category}
            onChange={(e) => onChangeCategory(e.target.value)}
            aria-label={t('journalTagCategory')}
            className={`rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 outline-none ${selectFocusCls}`}
          >
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {categoryLabel(cat, lang)}
              </option>
            ))}
            <option value={UNCATEGORIZED_ID}>{t('journalUncategorized')}</option>
          </select>

          <div className="flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 p-0.5 text-[11px]">
            {(
              [
                ['positive', t('journalSentimentPositive'), 'bg-emerald-500/20 text-emerald-300'],
                ['negative', t('journalSentimentNegative'), 'bg-rose-500/20 text-rose-300'],
                ['neutral', t('journalSentimentNeutral'), 'bg-sky-500/20 text-sky-300'],
              ] as const
            ).map(([val, lbl, activeCls]) => (
              <button
                key={val}
                type="button"
                onClick={() => onChangeSentiment(val)}
                className={`rounded-md px-2 py-1 font-medium transition ${
                  sentiment === val ? activeCls : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
          <input
            type="checkbox"
            checked={isPrivate}
            onChange={(e) => onChangePrivate(e.target.checked)}
            className="accent-amber-500"
          />
          <Lock className="h-3.5 w-3.5 text-amber-400" />
          <span>{t('journalTagPrivate')}</span>
        </label>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-zinc-800 px-3 py-1 text-xs text-zinc-400 hover:text-white"
          >
            {t('journalCancel')}
          </button>
          <button
            type="button"
            disabled={(!labelEn.trim() && !labelRu.trim()) || submitting}
            onClick={onSubmit}
            className={`rounded-lg px-3 py-1 text-xs font-semibold text-black transition disabled:opacity-40 ${submitBtnCls}`}
          >
            {submitLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

interface CategoryEditorCardProps {
  accent: 'cyan' | 'amber'
  title: string
  onClose: () => void
  nameEn: string
  onChangeNameEn: (value: string) => void
  nameRu: string
  onChangeNameRu: (value: string) => void
  onCancel: () => void
  onSubmit: () => void
  submitLabel: string
  submitting: boolean
}

function CategoryEditorCard({
  accent,
  title,
  onClose,
  nameEn,
  onChangeNameEn,
  nameRu,
  onChangeNameRu,
  onCancel,
  onSubmit,
  submitLabel,
  submitting,
}: CategoryEditorCardProps) {
  const { t } = useI18n()
  const isAmber = accent === 'amber'
  const cardCls = isAmber
    ? 'border-amber-500/40 bg-zinc-900/75'
    : 'border-cyan-500/35 bg-zinc-900/70'
  const focusCls = isAmber ? 'focus-within:border-amber-500' : 'focus-within:border-cyan-500'
  const submitBtnCls = isAmber ? 'bg-amber-500 hover:bg-amber-400' : 'bg-cyan-500 hover:bg-cyan-400'

  return (
    <div className={`mt-3 rounded-xl border p-3 ${cardCls}`}>
      <div
        className={`mb-2.5 flex items-center justify-between text-[11px] font-semibold ${
          isAmber ? 'text-amber-200' : 'text-cyan-200'
        }`}
      >
        <span>{title}</span>
        <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="space-y-2">
        <div
          className={`flex items-center overflow-hidden rounded-lg border border-zinc-700 bg-zinc-950 ${focusCls}`}
        >
          <span className="w-10 shrink-0 border-r border-zinc-800 bg-zinc-900 py-1.5 text-center font-mono text-[11px] font-semibold text-zinc-400">
            EN
          </span>
          <input
            type="text"
            value={nameEn}
            onChange={(e) => onChangeNameEn(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                onSubmit()
              }
            }}
            placeholder={t('journalCategoryNameEn')}
            className="min-w-0 flex-1 bg-transparent px-3 py-1.5 text-xs text-white placeholder-zinc-500 outline-none"
          />
        </div>

        <div
          className={`flex items-center overflow-hidden rounded-lg border border-zinc-700 bg-zinc-950 ${focusCls}`}
        >
          <span className="w-10 shrink-0 border-r border-zinc-800 bg-zinc-900 py-1.5 text-center font-mono text-[11px] font-semibold text-zinc-400">
            RU
          </span>
          <input
            type="text"
            value={nameRu}
            onChange={(e) => onChangeNameRu(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                onSubmit()
              }
            }}
            placeholder={t('journalCategoryNameRu')}
            className="min-w-0 flex-1 bg-transparent px-3 py-1.5 text-xs text-white placeholder-zinc-500 outline-none"
          />
        </div>
      </div>

      <div className="mt-2.5 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-zinc-800 px-3 py-1 text-xs text-zinc-400 hover:text-white"
        >
          {t('journalCancel')}
        </button>
        <button
          type="button"
          disabled={(!nameEn.trim() && !nameRu.trim()) || submitting}
          onClick={onSubmit}
          className={`rounded-lg px-3 py-1 text-xs font-semibold text-black transition disabled:opacity-40 ${submitBtnCls}`}
        >
          {submitLabel}
        </button>
      </div>
    </div>
  )
}

interface DeleteCategoryModalProps {
  category: JournalCategory
  tagCount: number
  otherCategories: JournalCategory[]
  onClose: () => void
  onConfirm: (opts: {
    target_category_id?: string
    new_name_en?: string
    new_name_ru?: string
  }) => Promise<void>
}

function DeleteCategoryModal({
  category,
  tagCount,
  otherCategories,
  onClose,
  onConfirm,
}: DeleteCategoryModalProps) {
  const { lang, t } = useI18n()
  const [mode, setMode] = useState<'uncategorized' | 'existing' | 'new'>('uncategorized')
  const [targetId, setTargetId] = useState<string>(otherCategories[0]?.id ?? '')
  const [newNameEn, setNewNameEn] = useState('')
  const [newNameRu, setNewNameRu] = useState('')
  const [busy, setBusy] = useState(false)
  const [modalErr, setModalErr] = useState<string | null>(null)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const handleConfirm = async () => {
    setBusy(true)
    setModalErr(null)
    try {
      if (mode === 'existing' && targetId) {
        await onConfirm({ target_category_id: targetId })
      } else if (mode === 'new') {
        const en = newNameEn.trim()
        const ru = newNameRu.trim()
        if (!en && !ru) return
        await onConfirm({ new_name_en: en || ru, new_name_ru: ru || en })
      } else {
        await onConfirm({ target_category_id: UNCATEGORIZED_ID })
      }
    } catch (err) {
      setModalErr(err instanceof Error ? err.message : 'Failed to delete category')
      setBusy(false)
    }
  }

  const canSubmit =
    !busy &&
    (mode === 'uncategorized' ||
      (mode === 'existing' && Boolean(targetId)) ||
      (mode === 'new' && (Boolean(newNameEn.trim()) || Boolean(newNameRu.trim()))))

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-zinc-800 bg-surface-rail p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
          <h3 className="text-sm font-semibold text-white">
            {t('journalDeleteCategory')}:{' '}
            <span className="text-rose-300">{categoryLabel(category, lang)}</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 text-xs text-zinc-300">
          {t('journalDeleteCatDescPrefix')}{' '}
          <span className="font-semibold text-white">{tagCount}</span>{' '}
          {t('journalDeleteCatTagsWord')}
        </p>

        {modalErr && (
          <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {modalErr}
          </div>
        )}

        <div className="mt-3 space-y-2.5 text-xs text-zinc-200">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-2">
            <input
              type="radio"
              name="del-cat-mode"
              checked={mode === 'uncategorized'}
              onChange={() => setMode('uncategorized')}
              className="accent-emerald-500"
            />
            <span>{t('journalMoveToUncategorized')}</span>
          </label>

          <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
            <label
              className={`flex items-center gap-2 ${
                otherCategories.length === 0 ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'
              }`}
            >
              <input
                type="radio"
                name="del-cat-mode"
                disabled={otherCategories.length === 0}
                checked={mode === 'existing'}
                onChange={() => setMode('existing')}
                className="accent-emerald-500"
              />
              <span>{t('journalMoveToExisting')}</span>
            </label>
            {mode === 'existing' && otherCategories.length > 0 && (
              <select
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                className="mt-2 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-emerald-500"
              >
                {otherCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {categoryLabel(c, lang)}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="radio"
                name="del-cat-mode"
                checked={mode === 'new'}
                onChange={() => setMode('new')}
                className="accent-cyan-500"
              />
              <span>{t('journalMoveToNew')}</span>
            </label>
            {mode === 'new' && (
              <div className="mt-2.5 space-y-2">
                <div className="flex items-center overflow-hidden rounded-lg border border-zinc-700 bg-zinc-950 focus-within:border-cyan-500">
                  <span className="w-10 shrink-0 border-r border-zinc-800 bg-zinc-900 py-1.5 text-center font-mono text-[11px] font-semibold text-zinc-400">
                    EN
                  </span>
                  <input
                    type="text"
                    value={newNameEn}
                    onChange={(e) => setNewNameEn(e.target.value)}
                    placeholder={t('journalCategoryNameEn')}
                    className="min-w-0 flex-1 bg-transparent px-3 py-1.5 text-xs text-white placeholder-zinc-500 outline-none"
                  />
                </div>
                <div className="flex items-center overflow-hidden rounded-lg border border-zinc-700 bg-zinc-950 focus-within:border-cyan-500">
                  <span className="w-10 shrink-0 border-r border-zinc-800 bg-zinc-900 py-1.5 text-center font-mono text-[11px] font-semibold text-zinc-400">
                    RU
                  </span>
                  <input
                    type="text"
                    value={newNameRu}
                    onChange={(e) => setNewNameRu(e.target.value)}
                    placeholder={t('journalCategoryNameRu')}
                    className="min-w-0 flex-1 bg-transparent px-3 py-1.5 text-xs text-white placeholder-zinc-500 outline-none"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-800 px-3 py-1.5 text-xs text-zinc-400 hover:text-white"
          >
            {t('journalCancel')}
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => void handleConfirm()}
            className="rounded-lg bg-rose-500 px-3.5 py-1.5 text-xs font-semibold text-[#ffffff] transition hover:bg-rose-400 disabled:opacity-40"
          >
            {t('journalDeleteCatConfirmBtn')}
          </button>
        </div>
      </div>
    </div>
  )
}
