import { Globe, Minus, Monitor, Moon, Plus, RotateCcw, Ruler, Sun, ZoomIn } from 'lucide-react'
import type { ThemePreference } from '../../api/client'
import { SUPPORTED_LANGUAGES, useI18n } from '../../i18n/context'
import type { Lang } from '../../i18n/translations'
import { useTheme } from '../../theme/context'
import { useUnits } from '../../units/context'
import type {
  DistanceUnit,
  EnergyUnit,
  LengthSystem,
  TempUnit,
  VolumeUnit,
  WeightUnit,
} from '../../utils/units'
import { Badge, Button, FOCUS_RING_CLS, SegmentedControl, Select } from '../ui'

const MIN_ZOOM = 0.7
const MAX_ZOOM = 1.6

interface InterfaceTabProps {
  inTauri: boolean
  zoom: number
  onZoomStep: (action: 'in' | 'out' | 'reset') => void
}

export function InterfaceTab({ inTauri, zoom, onZoomStep }: InterfaceTabProps) {
  const { lang, setLang, t } = useI18n()
  const { themePreference, setThemePreference } = useTheme()
  const { units, setPreset, setDimension, resetAllOverrides } = useUnits()
  const zoomPct = Math.round(zoom * 100)

  return (
    <>
      {/* Language */}
      <div className="flex items-center justify-between gap-4 rounded-panel border border-subtle/80 bg-surface-canvas/60 p-3.5">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-sky-500/15 text-sky-400">
            <Globe className="h-4 w-4" />
          </div>
          <div className="min-w-0 text-xs font-medium text-body">{t('interfaceLanguage')}</div>
        </div>
        <Select
          aria-label={t('interfaceLanguage')}
          size="md"
          wrapperClassName="min-w-[132px] shrink-0"
          value={lang}
          onChange={(e) => setLang(e.target.value as Lang)}
        >
          {SUPPORTED_LANGUAGES.map((item) => (
            <option key={item.code} value={item.code}>
              {item.label}
            </option>
          ))}
        </Select>
      </div>

      {/* Theme */}
      <div className="flex items-center justify-between gap-4 rounded-panel border border-subtle/80 bg-surface-canvas/60 p-3.5">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-orange-500/15 text-orange-400">
            {themePreference === 'system' ? (
              <Monitor className="h-4 w-4" />
            ) : themePreference === 'light' ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0 text-xs font-medium text-body">{t('interfaceTheme')}</div>
        </div>
        <SegmentedControl<ThemePreference>
          ariaLabel={t('interfaceTheme')}
          size="md"
          className="shrink-0"
          value={themePreference}
          onChange={setThemePreference}
          options={[
            {
              value: 'system',
              title: t('themeSystem'),
              ariaLabel: t('themeSystem'),
              icon: <Monitor className="h-4 w-4" />,
            },
            {
              value: 'light',
              title: t('themeLight'),
              ariaLabel: t('themeLight'),
              icon: <Sun className="h-4 w-4" />,
            },
            {
              value: 'dark',
              title: t('themeDark'),
              ariaLabel: t('themeDark'),
              icon: <Moon className="h-4 w-4" />,
            },
          ]}
        />
      </div>

      {/* UI Scale */}
      {inTauri && (
        <div className="flex items-center justify-between gap-4 rounded-panel border border-subtle/80 bg-surface-canvas/60 p-3.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-violet-500/15 text-violet-400">
              <ZoomIn className="h-4 w-4" />
            </div>
            <div className="min-w-0 text-xs font-medium text-body">{t('interfaceScale')}</div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <div className="inline-flex h-[34px] items-center gap-0.5 rounded-control border border-subtle/70 bg-[var(--color-segment-track)] p-0.5">
              <button
                type="button"
                onClick={() => onZoomStep('out')}
                disabled={zoom <= MIN_ZOOM + 0.01}
                aria-label={t('zoomOutLabel')}
                title={t('zoomOutLabel')}
                className={`flex h-7 w-7 items-center justify-center rounded-control-sm text-body-muted transition hover:bg-surface-subtle hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_RING_CLS}`}
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[48px] text-center text-xs font-medium tabular-nums text-body">
                {zoomPct}%
              </span>
              <button
                type="button"
                onClick={() => onZoomStep('in')}
                disabled={zoom >= MAX_ZOOM - 0.01}
                aria-label={t('zoomInLabel')}
                title={t('zoomInLabel')}
                className={`flex h-7 w-7 items-center justify-center rounded-control-sm text-body-muted transition hover:bg-surface-subtle hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_RING_CLS}`}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            <Button
              variant="secondary"
              size="md"
              onClick={() => onZoomStep('reset')}
              disabled={Math.abs(zoom - 1) < 0.01}
              title={t('zoomResetLabel')}
              className="h-[34px] gap-1 px-2.5"
            >
              <RotateCcw className="h-3 w-3" />
              <span>100%</span>
            </Button>
          </div>
        </div>
      )}

      {/* Display Units */}
      <div className="space-y-3 rounded-panel border border-subtle/80 bg-surface-canvas/60 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-emerald-500/15 text-emerald-400">
              <Ruler className="h-4 w-4" />
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <span className="text-xs font-medium text-body">{t('unitsTitle')}</span>
              {units.preset === 'custom' && (
                <Badge tone="neutral">{t('unitsPresetCustom')}</Badge>
              )}
            </div>
          </div>
          <SegmentedControl<'metric' | 'imperial'>
            ariaLabel={t('unitsTitle')}
            size="md"
            className="shrink-0"
            value={units.preset === 'imperial' ? 'imperial' : 'metric'}
            onChange={setPreset}
            options={[
              { value: 'metric', label: t('unitsPresetMetric') },
              { value: 'imperial', label: t('unitsPresetImperial') },
            ]}
          />
        </div>

        <div className="grid grid-cols-1 gap-2.5 border-t border-subtle/80 pt-3 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-2 rounded-control border border-subtle/70 bg-surface-card/70 px-2.5 py-2">
            <span className="text-[11.5px] font-medium text-body-muted">{t('unitsDimTemperature')}</span>
            <SegmentedControl<TempUnit>
              ariaLabel={t('unitsDimTemperature')}
              size="sm"
              value={units.temperature}
              onChange={(v) => setDimension('temperature', v)}
              options={[
                { value: '°C', label: '°C' },
                { value: '°F', label: '°F' },
              ]}
            />
          </div>
          <div className="flex items-center justify-between gap-2 rounded-control border border-subtle/70 bg-surface-card/70 px-2.5 py-2">
            <span className="text-[11.5px] font-medium text-body-muted">{t('unitsDimDistance')}</span>
            <SegmentedControl<DistanceUnit>
              ariaLabel={t('unitsDimDistance')}
              size="sm"
              value={units.distance}
              onChange={(v) => setDimension('distance', v)}
              options={[
                { value: 'km', label: lang === 'ru' ? 'км' : 'km' },
                { value: 'mi', label: lang === 'ru' ? 'миль' : 'mi' },
              ]}
            />
          </div>
          <div className="flex items-center justify-between gap-2 rounded-control border border-subtle/70 bg-surface-card/70 px-2.5 py-2">
            <span className="text-[11.5px] font-medium text-body-muted">{t('unitsDimWeight')}</span>
            <SegmentedControl<WeightUnit>
              ariaLabel={t('unitsDimWeight')}
              size="sm"
              value={units.weight}
              onChange={(v) => setDimension('weight', v)}
              options={[
                { value: 'kg', label: lang === 'ru' ? 'кг' : 'kg' },
                { value: 'lb', label: lang === 'ru' ? 'фунт' : 'lb' },
                { value: 'st', label: lang === 'ru' ? 'ст' : 'st' },
              ]}
            />
          </div>
          <div className="flex items-center justify-between gap-2 rounded-control border border-subtle/70 bg-surface-card/70 px-2.5 py-2">
            <span className="text-[11.5px] font-medium text-body-muted">{t('unitsDimLength')}</span>
            <SegmentedControl<LengthSystem>
              ariaLabel={t('unitsDimLength')}
              size="sm"
              value={units.length}
              onChange={(v) => setDimension('length', v)}
              options={[
                { value: 'metric', label: lang === 'ru' ? 'см/м' : 'cm/m' },
                { value: 'imperial', label: lang === 'ru' ? 'фт/дюйм' : 'ft/in' },
              ]}
            />
          </div>
          <div className="flex items-center justify-between gap-2 rounded-control border border-subtle/70 bg-surface-card/70 px-2.5 py-2">
            <span className="text-[11.5px] font-medium text-body-muted">{t('unitsDimEnergy')}</span>
            <SegmentedControl<EnergyUnit>
              ariaLabel={t('unitsDimEnergy')}
              size="sm"
              value={units.energy}
              onChange={(v) => setDimension('energy', v)}
              options={[
                { value: 'kcal', label: lang === 'ru' ? 'ккал' : 'kcal' },
                { value: 'kJ', label: lang === 'ru' ? 'кДж' : 'kJ' },
              ]}
            />
          </div>
          <div className="flex items-center justify-between gap-2 rounded-control border border-subtle/70 bg-surface-card/70 px-2.5 py-2">
            <span className="text-[11.5px] font-medium text-body-muted">{t('unitsDimVolume')}</span>
            <SegmentedControl<VolumeUnit>
              ariaLabel={t('unitsDimVolume')}
              size="sm"
              value={units.volume}
              onChange={(v) => setDimension('volume', v)}
              options={[
                { value: 'mL', label: lang === 'ru' ? 'мл' : 'mL' },
                { value: 'L', label: lang === 'ru' ? 'л' : 'L' },
                { value: 'fl_oz', label: lang === 'ru' ? 'унц' : 'fl oz' },
              ]}
            />
          </div>
        </div>

        {Object.keys(units.metric_overrides).length > 0 && (
          <div className="flex items-center justify-between gap-2 border-t border-subtle/80 pt-2.5 text-[11px] text-secondary">
            <span>
              {t('unitsOverridesCount')}{' '}
              <span className="font-semibold tabular-nums text-body">
                {Object.keys(units.metric_overrides).length}
              </span>
            </span>
            <Button variant="secondary" size="sm" onClick={resetAllOverrides}>
              <RotateCcw className="h-3 w-3" />
              <span>{t('unitsResetOverrides')}</span>
            </Button>
          </div>
        )}
      </div>
    </>
  )
}
