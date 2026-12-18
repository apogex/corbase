import { useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Bold,
  Check,
  Eye,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Loader2,
  NotebookPen,
  Pencil,
  Quote,
  X,
} from 'lucide-react'
import { useI18n } from '../i18n/context'
import {
  MAX_JOURNAL_NOTE_LENGTH,
  applyMarkdownAction,
  type MarkdownAction,
} from '../utils/markdownFormat'
import { MOD_KEY } from '../utils/platform'
import { Modal, SegmentedControl } from './ui'

interface JournalNotesModalProps {
  open: boolean
  dayLabel: string
  value: string
  saving: boolean
  savedIndicator: boolean
  onChange: (next: string) => void
  onFlush: () => void
  onClose: () => void
}

export function JournalNotesModal({
  open,
  dayLabel,
  value,
  saving,
  savedIndicator,
  onChange,
  onFlush,
  onClose,
}: JournalNotesModalProps) {
  const { t } = useI18n()
  const [mode, setMode] = useState<'edit' | 'preview'>('edit')
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const handleClose = () => {
    onFlush()
    onClose()
  }

  const runAction = (action: MarkdownAction) => {
    const el = textareaRef.current
    const selStart = el?.selectionStart ?? value.length
    const selEnd = el?.selectionEnd ?? value.length
    const res = applyMarkdownAction(value, selStart, selEnd, action)
    const clipped = res.value.slice(0, MAX_JOURNAL_NOTE_LENGTH)
    onChange(clipped)

    window.requestAnimationFrame(() => {
      const target = textareaRef.current
      if (!target) return
      target.focus()
      const nextStart = Math.min(res.selectionStart, clipped.length)
      const nextEnd = Math.min(res.selectionEnd, clipped.length)
      target.setSelectionRange(nextStart, nextEnd)
    })
  }

  const toolbarButtons: {
    action: MarkdownAction
    icon: typeof Bold
    label: string
    shortcut?: string
  }[] = [
    { action: 'bold', icon: Bold, label: t('journalMdBold'), shortcut: `${MOD_KEY}B` },
    { action: 'italic', icon: Italic, label: t('journalMdItalic'), shortcut: `${MOD_KEY}I` },
    { action: 'h1', icon: Heading1, label: t('journalMdH1') },
    { action: 'h2', icon: Heading2, label: t('journalMdH2') },
    { action: 'h3', icon: Heading3, label: t('journalMdH3') },
    { action: 'link', icon: Link2, label: t('journalMdLink') },
    { action: 'bullet', icon: List, label: t('journalMdBullet') },
    { action: 'ordered', icon: ListOrdered, label: t('journalMdOrdered') },
    { action: 'checklist', icon: ListChecks, label: t('journalMdChecklist') },
    { action: 'quote', icon: Quote, label: t('journalMdQuote') },
  ]

  const count = value.length
  const counterTone =
    count >= MAX_JOURNAL_NOTE_LENGTH
      ? 'text-rose-400'
      : count >= Math.floor(MAX_JOURNAL_NOTE_LENGTH * 0.9)
        ? 'text-amber-400'
        : 'text-zinc-500'

  return (
    <Modal
      open={open}
      onClose={handleClose}
      ariaLabel={t('journalNotes')}
      maxWidthClass="max-w-3xl"
      className="flex max-h-[85vh] flex-col p-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 pb-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-panel bg-emerald-500/15 text-emerald-400">
            <NotebookPen className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-100">
              {t('journalNotes')}
            </h2>
            <p className="truncate text-[11px] text-zinc-400">{dayLabel}</p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <SegmentedControl<'edit' | 'preview'>
            ariaLabel={t('journalNotes')}
            size="sm"
            accent="active"
            value={mode}
            onChange={setMode}
            options={[
              {
                value: 'edit',
                label: t('journalNotesEdit'),
                icon: <Pencil className="h-3 w-3" />,
              },
              {
                value: 'preview',
                label: t('journalNotesPreview'),
                icon: <Eye className="h-3 w-3" />,
              },
            ]}
          />
          <button
            type="button"
            onClick={handleClose}
            aria-label={t('aboutClose')}
            className="rounded-control p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Markdown Toolbar (Edit mode) */}
      {mode === 'edit' && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-control border border-zinc-800/80 bg-zinc-950/60 px-2 py-1.5">
          <div className="flex flex-wrap items-center gap-1">
            {toolbarButtons.map((btn) => {
              const Icon = btn.icon
              const tooltip = btn.shortcut ? `${btn.label} (${btn.shortcut})` : btn.label
              return (
                <button
                  key={btn.action}
                  type="button"
                  onClick={() => runAction(btn.action)}
                  title={tooltip}
                  aria-label={btn.label}
                  className="flex h-7 w-7 items-center justify-center rounded-control-sm text-zinc-400 transition hover:bg-zinc-800 hover:text-white"
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              )
            })}
          </div>
          <span className="px-1.5 text-[10.5px] text-zinc-500">Markdown</span>
        </div>
      )}

      {/* Body */}
      <div className="mt-3 min-h-0 flex-1">
        {mode === 'edit' ? (
          <textarea
            ref={textareaRef}
            autoFocus
            value={value}
            maxLength={MAX_JOURNAL_NOTE_LENGTH}
            onChange={(e) => onChange(e.target.value)}
            onBlur={onFlush}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
                if (e.code === 'KeyB') {
                  e.preventDefault()
                  e.stopPropagation()
                  runAction('bold')
                } else if (e.code === 'KeyI') {
                  e.preventDefault()
                  e.stopPropagation()
                  runAction('italic')
                }
              }
            }}
            placeholder={t('journalNotesPlaceholder')}
            className="h-[46vh] min-h-[260px] w-full resize-none rounded-panel border border-zinc-800 bg-zinc-950/80 px-4 py-3 text-xs leading-relaxed text-zinc-100 placeholder-zinc-500 outline-none focus:border-emerald-500/60"
          />
        ) : (
          <div className="h-[calc(46vh+42px)] min-h-[302px] overflow-y-auto rounded-panel border border-zinc-800 bg-zinc-950/60 px-4 py-3 text-xs leading-relaxed text-zinc-200">
            {value.trim() ? (
              <div className="prose-ai">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{value}</ReactMarkdown>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                {t('journalNotesEmptyPreview')}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="mt-3.5 flex items-center justify-between gap-3 border-t border-zinc-800/80 pt-3">
        <div className="flex items-center gap-3 text-[11px]">
          <span className={`font-mono tabular-nums ${counterTone}`}>
            {count.toLocaleString()} / {MAX_JOURNAL_NOTE_LENGTH.toLocaleString()}
          </span>
          {saving ? (
            <span className="inline-flex items-center gap-1 text-zinc-400">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>{t('journalSaving')}</span>
            </span>
          ) : savedIndicator ? (
            <span className="inline-flex items-center gap-1 text-emerald-400">
              <Check className="h-3 w-3" />
              <span>{t('journalSaved')}</span>
            </span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={handleClose}
          className="rounded-control bg-zinc-800 px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
        >
          {t('journalNotesDone')}
        </button>
      </div>
    </Modal>
  )
}
