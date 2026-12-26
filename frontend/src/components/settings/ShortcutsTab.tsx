import { useI18n } from '../../i18n/context'

interface ShortcutsTabProps {
  isAppleOs: boolean
  inTauri: boolean
}

export function ShortcutsTab({ isAppleOs, inTauri }: ShortcutsTabProps) {
  const { t } = useI18n()
  const modKey = isAppleOs ? '⌘' : 'Ctrl+'
  const themeShortcut = isAppleOs ? '⌘⇧L' : 'Ctrl+Shift+L'

  const shortcutGroups: {
    title: string
    items: { label: string; keys: string }[]
  }[] = [
    {
      title: t('shortcutsGroupNavigation'),
      items: [
        { label: t('aboutShortcutViews'), keys: '1 - 7' },
        { label: t('aboutShortcutMetrics'), keys: `${modKey}B` },
        { label: t('shortcutMetricsTree'), keys: '↑ ↓ ← → / Enter' },
        { label: t('shortcutSearchMetrics'), keys: '/' },
      ],
    },
    {
      title: t('shortcutsGroupSummary'),
      items: [
        { label: t('shortcutSummaryEdit'), keys: `${modKey}E` },
        { label: t('shortcutSummarySwitchPreset'), keys: '[ / ]' },
      ],
    },
    {
      title: t('shortcutsGroupMetrics'),
      items: [
        { label: t('shortcutMetricRanges'), keys: 'D · W · M · Y · A' },
        { label: t('shortcutMetricRangeStep'), keys: '[ / ]' },
        { label: t('shortcutMetricInfo'), keys: 'I' },
      ],
    },
    {
      title: t('shortcutsGroupJournal'),
      items: [
        { label: t('shortcutJournalNotes'), keys: `${modKey}N` },
        { label: t('shortcutJournalBold'), keys: `${modKey}B` },
        { label: t('shortcutJournalItalic'), keys: `${modKey}I` },
      ],
    },
    {
      title: t('shortcutsGroupSystem'),
      items: [
        { label: t('aboutShortcutAi'), keys: `${modKey}K` },
        { label: t('shortcutAppSettings'), keys: `${modKey},` },
        { label: t('shortcutHelpOverlay'), keys: '?' },
        { label: t('aboutShortcutLang'), keys: `${modKey}T` },
        { label: t('aboutShortcutTheme'), keys: themeShortcut },
        ...(inTauri ? [{ label: t('aboutShortcutZoom'), keys: `${modKey}+ / − / 0` }] : []),
        { label: t('shortcutCloseDialog'), keys: 'Esc' },
      ],
    },
  ]

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {shortcutGroups.map((group) => (
        <div
          key={group.title}
          className="rounded-panel border border-subtle/80 bg-surface-canvas/60 p-3.5"
        >
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-secondary">
            {group.title}
          </div>
          <div className="space-y-1.5 text-xs text-body-muted">
            {group.items.map((item) => (
              <div key={item.label} className="flex items-center justify-between gap-2">
                <span className="truncate text-[11.5px] text-body-muted">{item.label}</span>
                <kbd className="shrink-0 rounded-control-sm bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-body-muted">
                  {item.keys}
                </kbd>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
