import {
  CalendarRange,
  LayoutDashboard,
  LineChart,
  Moon,
  NotebookPen,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react'
import type { AiQuickPromptOrderScope } from '../api/client'
import type { TranslationKey } from '../i18n/translations'

export type PrimaryNavSectionId =
  | 'summary'
  | 'metric'
  | 'plan'
  | 'journal'
  | 'sleep'
  | 'settings'

export interface PrimaryNavSection {
  id: PrimaryNavSectionId
  labelKey: TranslationKey
  hotkey: string
  icon: LucideIcon
  iconColor: string
  activeBox: string
  barColor: string
  /** Scope in ai.quick_prompts when this primary section has its own quick-prompts screen. */
  promptScope?: AiQuickPromptOrderScope
  /** Short subtitle shown in the Quick Prompts screen rail. */
  promptSubtitleKey?: TranslationKey
}

/**
 * Single source of truth for the primary navigation rail (Sidebar) and the
 * screen list inside AI Quick Prompts settings. Adding, reordering, or renaming
 * a screen here keeps both rails and scope dropdowns in exact sync.
 */
export const PRIMARY_NAV_SECTIONS: readonly PrimaryNavSection[] = [
  {
    id: 'summary',
    labelKey: 'summary',
    hotkey: '1',
    icon: LayoutDashboard,
    iconColor: 'text-orange-400',
    activeBox:
      'bg-surface-active text-orange-400 ring-1 ring-inset ring-orange-500/70 shadow-sm shadow-orange-500/15',
    barColor: 'bg-orange-400',
    promptScope: 'default',
    promptSubtitleKey: 'aiPromptsSubDefault',
  },
  {
    id: 'metric',
    labelKey: 'metrics',
    hotkey: '2',
    icon: LineChart,
    iconColor: 'text-violet-400',
    activeBox:
      'bg-surface-active text-violet-400 ring-1 ring-inset ring-violet-500/70 shadow-sm shadow-violet-500/15',
    barColor: 'bg-violet-400',
    promptScope: 'metric',
    promptSubtitleKey: 'aiPromptsSubMetric',
  },
  {
    id: 'plan',
    labelKey: 'trainingPlan',
    hotkey: '3',
    icon: CalendarRange,
    iconColor: 'text-sky-400',
    activeBox:
      'bg-surface-active text-sky-400 ring-1 ring-inset ring-sky-500/70 shadow-sm shadow-sky-500/15',
    barColor: 'bg-sky-400',
    promptScope: 'plan',
    promptSubtitleKey: 'aiPromptsSubPlan',
  },
  {
    id: 'journal',
    labelKey: 'journal',
    hotkey: '4',
    icon: NotebookPen,
    iconColor: 'text-emerald-400',
    activeBox:
      'bg-surface-active text-emerald-400 ring-1 ring-inset ring-emerald-500/70 shadow-sm shadow-emerald-500/15',
    barColor: 'bg-emerald-400',
    promptScope: 'journal',
    promptSubtitleKey: 'aiPromptsSubJournal',
  },
  {
    id: 'sleep',
    labelKey: 'sleepRhythm',
    hotkey: '5',
    icon: Moon,
    iconColor: 'text-indigo-400',
    activeBox:
      'bg-surface-active text-indigo-400 ring-1 ring-inset ring-indigo-500/70 shadow-sm shadow-indigo-500/15',
    barColor: 'bg-indigo-400',
    promptScope: 'sleep',
    promptSubtitleKey: 'aiPromptsSubSleep',
  },
  // Athlete Settings always stays as the final item of the upper navigation list
  {
    id: 'settings',
    labelKey: 'athleteSettings',
    hotkey: '6',
    icon: SlidersHorizontal,
    iconColor: 'text-amber-400',
    activeBox:
      'bg-surface-active text-amber-300 ring-1 ring-inset ring-amber-500/70 shadow-sm shadow-amber-500/15',
    barColor: 'bg-amber-400',
    promptScope: 'settings',
    promptSubtitleKey: 'aiPromptsSubSettings',
  },
]

export interface PromptScreenSection extends PrimaryNavSection {
  promptScope: AiQuickPromptOrderScope
  promptSubtitleKey: TranslationKey
}

export const PROMPT_SCREEN_SECTIONS: readonly PromptScreenSection[] = PRIMARY_NAV_SECTIONS.filter(
  (section): section is PromptScreenSection =>
    Boolean(section.promptScope && section.promptSubtitleKey),
)
