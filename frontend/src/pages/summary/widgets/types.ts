import type { ReactNode } from 'react'
import type { SummaryResponse, TimeRange, UnitPreferences } from '../../../api/client'
import type { Lang, TranslationKey } from '../../../i18n/translations'

export interface SummaryWidgetRenderResult {
  onClick: () => void
  hoverCls: string
  interactive?: boolean
  body: ReactNode
}

export interface SummaryWidgetContext {
  data: SummaryResponse
  lang: Lang
  t: (key: TranslationKey) => string
  isLight: boolean
  units: UnitPreferences
  editing: boolean
  onSelectMetric: (shortKey: string, initialRange?: TimeRange) => void
  onOpenSleepRhythm: () => void
  onOpenJournal: () => void
  onOpenPlan: () => void
}
