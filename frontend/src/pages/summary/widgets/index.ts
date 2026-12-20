import type { SummaryWidgetId } from '../../../utils/summaryLayout'
import { renderExtraWidget } from './ExtraWidgets'
import { renderHeroWidget } from './HeroWidgets'
import { renderKpiWidget } from './KpiWidgets'
import type { SummaryWidgetContext, SummaryWidgetRenderResult } from './types'

export type { SummaryWidgetContext, SummaryWidgetRenderResult } from './types'

export function renderSummaryWidget(
  id: SummaryWidgetId,
  ctx: SummaryWidgetContext,
): SummaryWidgetRenderResult {
  switch (id) {
    case 'recovery':
    case 'budget':
    case 'marathon':
      return renderHeroWidget(id, ctx)
    case 'hrv':
    case 'rhr':
    case 'sleep':
    case 'acwr':
    case 'vitals':
    case 'steps':
      return renderKpiWidget(id, ctx)
    case 'sleep_rhythm':
    case 'vo2max':
    case 'blood_pressure':
    case 'body_weight':
    case 'recent_journal':
    case 'training_plan':
    case 'effort_cost':
      return renderExtraWidget(id, ctx)
  }
}
