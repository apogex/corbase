import {
  Activity,
  Check,
  Footprints,
  Gauge,
  HeartPulse,
  Info,
  Sparkles,
  Thermometer,
  TrendingUp,
  Wind,
} from 'lucide-react'
import type {
  ReadinessSignal,
  ReadinessSignalId,
  ReadinessSignalSeverity,
  SummaryResponse,
  TimeRange,
} from '../../api/client'
import { Button, FOCUS_RING_CLS } from '../../components/ui'
import { useI18n } from '../../i18n/context'
import { useUnits } from '../../units/context'
import type { SummaryWidgetId } from '../../utils/summaryLayout'
import { parseStatusDot } from './helpers'
import {
  asSummaryWidgetId,
  computeGaugeLayout,
  formatReadinessGaugeTicks,
  formatReadinessSignalShortValue,
  formatReadinessSignalState,
  formatReadinessSignalValue,
  formatReadinessThresholdCaption,
  getSignalLabelKey,
  partitionReadinessSignals,
  resolveReadinessVerdictKey,
} from './readinessHelpers'

export interface ReadinessHighlightTarget {
  widgetId: SummaryWidgetId
  severity: ReadinessSignalSeverity
}

interface ReadinessGateBannerProps {
  readiness: NonNullable<SummaryResponse['readiness']>
  onSelectMetric?: (shortKey: string, initialRange?: TimeRange) => void
  onAskAi?: (prompt: string) => void
  onHighlightWidget?: (target: ReadinessHighlightTarget | null) => void
}

function SignalIcon({ id, className }: { id: ReadinessSignalId; className?: string }) {
  const cls = className ?? 'h-3.5 w-3.5 shrink-0'
  switch (id) {
    case 'recovery':
      return <Gauge className={cls} />
    case 'temp':
      return <Thermometer className={cls} />
    case 'acwr':
      return <TrendingUp className={cls} />
    case 'hrv':
      return <Activity className={cls} />
    case 'gait':
      return <Footprints className={cls} />
    case 'rhr':
      return <HeartPulse className={cls} />
    case 'rr':
      return <Wind className={cls} />
    case 'cycle':
      return <Info className={cls} />
  }
}

export function severityDotCls(sev: ReadinessSignalSeverity): string {
  switch (sev) {
    case 'danger':
      return 'bg-rose-500'
    case 'caution':
      return 'bg-[var(--color-caution-graphic)]'
    case 'positive':
      return 'bg-emerald-400'
    case 'info':
      return 'bg-sky-400'
    default:
      return 'bg-zinc-500'
  }
}

export function severityIconTextCls(sev: ReadinessSignalSeverity): string {
  switch (sev) {
    case 'danger':
      return 'text-rose-400'
    case 'caution':
      return 'text-amber-400'
    case 'positive':
      return 'text-emerald-400'
    case 'info':
      return 'text-sky-400'
    default:
      return 'text-zinc-500'
  }
}

export function severityStateTextCls(sev: ReadinessSignalSeverity): string {
  switch (sev) {
    case 'danger':
      return 'text-rose-300'
    case 'caution':
      return 'text-[var(--color-caution-subtext)]'
    case 'positive':
      return 'text-zinc-500'
    case 'info':
      return 'text-sky-300'
    default:
      return 'text-zinc-500'
  }
}

export function ReadinessGateBanner({
  readiness,
  onSelectMetric,
  onAskAi,
  onHighlightWidget,
}: ReadinessGateBannerProps) {
  const { lang, t } = useI18n()
  const { units } = useUnits()

  const gateTone =
    readiness.status === 'GO'
      ? {
          rail: 'bg-emerald-400',
          dot: 'bg-emerald-400',
          text: 'text-emerald-300',
          glow: 'var(--readiness-glow-emerald)',
          label: t('readinessGo'),
          pulse: false,
        }
      : readiness.status === 'CAUTION'
        ? {
            rail: 'bg-[var(--color-caution-graphic)]',
            dot: 'bg-[var(--color-caution-graphic)]',
            text: 'text-[var(--color-caution-headline)]',
            glow: 'var(--readiness-glow-amber)',
            label: t('readinessCaution'),
            pulse: true,
          }
        : {
            rail: 'bg-rose-500',
            dot: 'bg-rose-500',
            text: 'text-rose-300',
            glow: 'var(--readiness-glow-rose)',
            label: readiness.status === 'NO-GO' ? t('readinessNoGo') : readiness.status,
            pulse: true,
          }

  const signals = readiness.signals ?? []

  const handleAskDay = () => {
    if (!onAskAi) return
    const prompts = t('quickPromptList')
    if (Array.isArray(prompts) && prompts.length > 0) {
      onAskAi(prompts[0])
    }
  }

  const bindHighlight = (sig: ReadinessSignal) => {
    const widgetId = asSummaryWidgetId(sig.widget_id)
    if (!widgetId || !onHighlightWidget) return {}
    return {
      onMouseEnter: () => onHighlightWidget({ widgetId, severity: sig.severity }),
      onFocus: () => onHighlightWidget({ widgetId, severity: sig.severity }),
      onMouseLeave: () => onHighlightWidget(null),
      onBlur: () => onHighlightWidget(null),
    }
  }

  // Legacy fallback if backend did not provide structured signals
  if (signals.length === 0) {
    return (
      <div className="relative overflow-hidden rounded-card border border-zinc-800 bg-surface-card">
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: `radial-gradient(390px 160px at 0% 0%, ${gateTone.glow}, transparent 68%)`,
          }}
        />
        <div className={`pointer-events-none absolute inset-y-0 left-0 w-[3px] ${gateTone.rail}`} />
        <div className="relative p-4 pl-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-zinc-400">
                {t('readinessGate')}
              </span>
              <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${gateTone.text}`}>
                <span className={`h-2 w-2 rounded-full ${gateTone.dot}`} />
                {gateTone.label}
              </span>
            </div>
            {onAskAi && (
              <Button variant="secondary" size="sm" onClick={handleAskDay}>
                <Sparkles className="h-3.5 w-3.5 text-orange-400" />
                <span>{t('readinessAnalyzeDay')}</span>
              </Button>
            )}
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-zinc-200">
            {readiness.reasons.map((r, idx) => {
              const { dotClass, text } = parseStatusDot(r)
              return (
                <span key={idx} className="inline-flex items-center gap-1.5">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                  <span>{text}</span>
                </span>
              )
            })}
          </div>
        </div>
      </div>
    )
  }

  const { primary, footerOk, footerMeta } = partitionReadinessSignals(signals)
  const verdict = t(resolveReadinessVerdictKey(readiness.status, signals))

  return (
    <div
      data-count={Math.min(primary.length, 7)}
      className="readiness-banner relative overflow-hidden rounded-card border border-zinc-800 bg-surface-card"
    >
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background: `radial-gradient(390px 160px at 0% 0%, ${gateTone.glow}, transparent 68%)`,
        }}
      />
      <div className={`pointer-events-none absolute inset-y-0 left-0 w-[3px] ${gateTone.rail}`} />

      <div className="relative flex flex-col">
        <div className="readiness-strip">
          {/* Verdict Column (compact header bar when stacked; equal 1fr column in single-row mode) */}
          <div
            className={`readiness-verdict-col min-w-0 overflow-hidden ${
              primary.length >= 5 ? 'px-3 py-3 pl-4' : 'px-3.5 py-3.5 pl-5'
            }`}
          >
            <div className="readiness-verdict-head">
              <span className="truncate text-[11px] font-medium uppercase tracking-[0.08em] text-zinc-500">
                {t('readinessGate')}
              </span>
              <div className="readiness-verdict-status-row mt-1.5">
                <span className="inline-flex items-center gap-2">
                  <span className="relative inline-flex h-2.5 w-2.5 shrink-0 items-center justify-center">
                    {gateTone.pulse && (
                      <span
                        className={`readiness-pulse-ring absolute inset-0 rounded-full ${gateTone.dot}`}
                      />
                    )}
                    <span className={`relative h-2.5 w-2.5 rounded-full ${gateTone.dot}`} />
                  </span>
                  <span className={`text-[17px] font-semibold leading-none tracking-tight ${gateTone.text}`}>
                    {gateTone.label}
                  </span>
                </span>
                <p className="text-[13px] font-medium leading-snug text-zinc-100">{verdict}</p>
              </div>
            </div>

            {onAskAi && (
              <div className="readiness-ai-inline">
                <Button variant="secondary" size="sm" onClick={handleAskDay}>
                  <Sparkles className="h-3.5 w-3.5 text-orange-400" />
                  <span>{t('readinessAnalyzeDay')}</span>
                </Button>
              </div>
            )}

            {onAskAi && (
              <div className="readiness-ai-stacked mt-2.5">
                <Button variant="secondary" size="sm" onClick={handleAskDay}>
                  <Sparkles className="h-3.5 w-3.5 text-orange-400" />
                  <span>{t('readinessAnalyzeDay')}</span>
                </Button>
              </div>
            )}
          </div>

          {/* Primary Telemetry Matrix with Precision Micro-Gauges */}
          {primary.length > 0 && (
            <div className="readiness-cells-wrap">
              <div className="readiness-cells">
              {primary.map((sig) => {
                const isOk = sig.severity === 'positive'
                const cellPad = primary.length >= 5 ? 'px-3 py-3.5' : 'px-3.5 py-3.5'
                const layout = sig.gauge ? computeGaugeLayout(sig.gauge, sig.severity) : null
                const ticks = layout ? formatReadinessGaugeTicks(sig, layout, units) : []
                const valueStr = formatReadinessSignalValue(sig, lang, units)
                const shortVal = formatReadinessSignalShortValue(sig, units)
                const interactive = Boolean(sig.target_metric && onSelectMetric)
                const bridgeColor =
                  layout?.bridgeTone === 'rose'
                    ? 'var(--readiness-dev-rose)'
                    : 'var(--readiness-dev-amber)'

                return (
                  <button
                    key={sig.id}
                    type="button"
                    disabled={!interactive}
                    onClick={() => {
                      if (sig.target_metric && onSelectMetric) {
                        onSelectMetric(sig.target_metric)
                      }
                    }}
                    {...bindHighlight(sig)}
                    className="readiness-cell readiness-flip-cell cursor-pointer disabled:cursor-default"
                  >
                    <div className="readiness-flip-inner">
                      {/* Front face */}
                      <div className={`readiness-flip-face readiness-flip-front ${cellPad}`}>
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className={severityIconTextCls(sig.severity)}>
                            <SignalIcon id={sig.id} className="h-3.5 w-3.5 shrink-0" />
                          </span>
                          <span className="truncate text-[11px] font-medium uppercase tracking-[0.05em] text-zinc-500">
                            {t(getSignalLabelKey(sig.id))}
                          </span>
                          <span
                            className={`ml-auto h-1.5 w-1.5 shrink-0 rounded-full ${severityDotCls(sig.severity)} ${
                              isOk ? 'opacity-65' : ''
                            }`}
                          />
                        </div>

                        <div
                          className={`mt-1 whitespace-nowrap ${
                            primary.length >= 5 ? 'text-[15.5px]' : 'text-[17px]'
                          } font-semibold leading-tight tracking-tight tabular-nums ${
                            isOk ? 'text-zinc-200' : 'text-zinc-100'
                          }`}
                        >
                          {valueStr}
                        </div>

                        {layout && (
                          <div className="mt-2.5">
                            <div
                              className="relative h-[5px] w-full rounded-full"
                              style={{ background: 'var(--readiness-gauge-track)' }}
                            >
                              <div
                                className="absolute inset-y-0 rounded-full"
                                style={{
                                  left: `${layout.zoneLeft}%`,
                                  width: `${layout.zoneWidth}%`,
                                  background: 'var(--readiness-zone-ok)',
                                }}
                              />
                              {layout.bridgeTone && layout.bridgeWidth > 0 && (
                                <div
                                  className="absolute inset-y-0 rounded-full"
                                  style={{
                                    left: `${layout.bridgeLeft}%`,
                                    width: `${layout.bridgeWidth}%`,
                                    background: bridgeColor,
                                  }}
                                />
                              )}
                              {layout.hasMinTick && (
                                <span
                                  aria-hidden="true"
                                  className="absolute top-1/2 h-[9px] w-px -translate-x-1/2 -translate-y-1/2 rounded-full"
                                  style={{
                                    left: `${layout.zoneLeft}%`,
                                    background: 'var(--readiness-zone-tick)',
                                  }}
                                />
                              )}
                              {layout.hasMaxTick && (
                                <span
                                  aria-hidden="true"
                                  className="absolute top-1/2 h-[9px] w-px -translate-x-1/2 -translate-y-1/2 rounded-full"
                                  style={{
                                    left: `${layout.zoneLeft + layout.zoneWidth}%`,
                                    background: 'var(--readiness-zone-tick)',
                                  }}
                                />
                              )}
                              <span
                                className={`absolute top-1/2 h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full ${severityDotCls(sig.severity)}`}
                                style={{
                                  left: `${layout.valPct}%`,
                                  boxShadow: '0 0 0 2px var(--color-surface-card)',
                                }}
                              />
                            </div>

                            {ticks.length > 0 && (
                              <div className="relative mt-1.5 h-[13px] text-[11px] leading-none tabular-nums text-zinc-500">
                                {ticks.map((tick) => {
                                  const posCls =
                                    tick.align === 'edge-left'
                                      ? 'left-0'
                                      : tick.align === 'edge-right'
                                        ? 'right-0'
                                        : tick.align === 'before-tick'
                                          ? '-translate-x-[85%]'
                                          : tick.align === 'after-tick'
                                            ? '-translate-x-[15%]'
                                            : '-translate-x-1/2'
                                  const posStyle =
                                    tick.align === 'edge-left' || tick.align === 'edge-right'
                                      ? undefined
                                      : { left: `${tick.pct}%` }
                                  return (
                                    <span
                                      key={tick.key}
                                      className={`absolute top-0 whitespace-nowrap ${posCls}`}
                                      style={posStyle}
                                    >
                                      {tick.text}
                                    </span>
                                  )
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Back face: crisp reason on hover/focus */}
                      <div className={`readiness-flip-face readiness-flip-back ${cellPad}`}>
                        <span
                          aria-hidden="true"
                          className={`readiness-flip-accent ${severityDotCls(sig.severity)} ${
                            isOk ? 'opacity-55' : 'opacity-90'
                          }`}
                        />
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-semibold tabular-nums text-zinc-100">
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${severityDotCls(sig.severity)}`}
                            />
                            <span className="truncate">{t(getSignalLabelKey(sig.id))}</span>
                            <span
                              className={`shrink-0 ${
                                isOk ? 'text-zinc-300' : severityStateTextCls(sig.severity)
                              }`}
                            >
                              {shortVal}
                            </span>
                          </span>
                        </div>
                        <p className="line-clamp-4 text-[11px] leading-[1.38] text-zinc-300">
                          {sig.detail}
                        </p>
                      </div>
                    </div>
                  </button>
                )
              })}
              </div>
            </div>
          )}
        </div>

        {(footerOk.length > 0 || footerMeta.length > 0) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[var(--readiness-divider)] bg-[var(--readiness-recessed)] px-4 py-2 pl-5">
              {footerOk.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-zinc-500">
                    {t('readinessInNormLabel')}
                  </span>
                  {footerOk.map((sig) => (
                    <button
                      key={sig.id}
                      type="button"
                      title={sig.detail}
                      onClick={() => {
                        if (sig.target_metric && onSelectMetric) {
                          onSelectMetric(sig.target_metric)
                        }
                      }}
                      {...bindHighlight(sig)}
                      className={`readiness-chip relative inline-flex items-center rounded-pill border border-zinc-800/75 bg-[var(--readiness-chip-bg)] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-zinc-300 transition hover:border-zinc-700 hover:bg-[var(--readiness-chip-hover)] hover:text-zinc-100 ${FOCUS_RING_CLS}`}
                    >
                      <span className="readiness-chip-swap">
                        <span className="readiness-chip-front">
                          <Check className="h-3 w-3 shrink-0 text-emerald-400" />
                          <span>{t(getSignalLabelKey(sig.id))}</span>
                          <span className="text-zinc-100">
                            {formatReadinessSignalShortValue(sig, units)}
                          </span>
                        </span>
                        <span className="readiness-chip-back text-emerald-300">
                          {formatReadinessThresholdCaption(sig, lang, units) ||
                            formatReadinessSignalState(sig, t)}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {footerMeta.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {footerOk.length === 0 && (
                    <span className="text-[11px] font-medium text-zinc-400">
                      {t('readinessOtherSignals')}
                    </span>
                  )}
                  {footerMeta.map((sig) => (
                    <button
                      key={sig.id}
                      type="button"
                      title={sig.detail}
                      disabled={!sig.target_metric || !onSelectMetric}
                      onClick={() => {
                        if (sig.target_metric && onSelectMetric) {
                          onSelectMetric(sig.target_metric)
                        }
                      }}
                      {...bindHighlight(sig)}
                      className={`readiness-chip relative inline-flex items-center rounded-pill border border-zinc-800/75 bg-[var(--readiness-chip-bg)] px-2.5 py-0.5 text-[11px] font-medium text-zinc-400 transition hover:border-zinc-700 hover:bg-[var(--readiness-chip-hover)] hover:text-zinc-200 disabled:cursor-default ${FOCUS_RING_CLS}`}
                    >
                      <span className="readiness-chip-swap">
                        <span className="readiness-chip-front">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${severityDotCls(sig.severity)}`}
                          />
                          <span>{t(getSignalLabelKey(sig.id))}</span>
                          <span className={severityStateTextCls(sig.severity)}>
                            {formatReadinessSignalState(sig, t)}
                          </span>
                        </span>
                        <span
                          className={`readiness-chip-back max-w-[180px] truncate ${severityStateTextCls(sig.severity)}`}
                        >
                          {sig.detail}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
      </div>
    </div>
  )
}
