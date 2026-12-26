import assert from 'node:assert/strict'
import test from 'node:test'
import { ALERT_TONE_CLS } from '../src/components/ui/Alert'
import { BADGE_TONE_CLS } from '../src/components/ui/Badge'
import { FOCUS_RING_CLS, getButtonClassName } from '../src/components/ui/Button'
import { getChoiceCardClassName } from '../src/components/ui/ChoiceCard'
import { computeDatePopoverPosition } from '../src/components/ui/DateInput'
import { FORM_FIELD_ERROR_CLS, FORM_FIELD_LABEL_CLS } from '../src/components/ui/FormField'
import { getInputClassName, getTextareaClassName } from '../src/components/ui/Input'
import {
  getSegmentedSizeClasses,
  getSegmentedTrackClassName,
} from '../src/components/ui/SegmentedControl'
import { getSelectClassName } from '../src/components/ui/Select'
import { translations } from '../src/i18n/translations'

test('Button variants, sizes, and iconOnly classes follow Quiet Precision spec', () => {
  const primary = getButtonClassName({ variant: 'primary', size: 'md' })
  assert.ok(primary.includes('bg-orange-500'))
  assert.ok(primary.includes('h-8'))
  assert.ok(primary.includes('px-3'))

  const secondary = getButtonClassName({ variant: 'secondary', size: 'lg' })
  assert.ok(secondary.includes('var(--color-btn-secondary-bg)'))
  assert.ok(secondary.includes('h-9'))

  const ghost = getButtonClassName({ variant: 'ghost', size: 'sm', iconOnly: true })
  assert.ok(ghost.includes('h-7'))
  assert.ok(ghost.includes('w-7'))

  const danger = getButtonClassName({ variant: 'danger' })
  assert.ok(danger.includes('border-rose-500/35'))
  assert.ok(danger.includes('text-rose-300'))

  const dangerSolid = getButtonClassName({ variant: 'danger-solid' })
  assert.ok(dangerSolid.includes('bg-rose-600'))
  assert.ok(dangerSolid.includes('--color-on-danger'))
  assert.ok(dangerSolid.includes(FOCUS_RING_CLS))
})

test('Input, Textarea, ChoiceCard, and Alert primitives follow Quiet Precision spec', () => {
  const input = getInputClassName({ size: 'md' })
  assert.ok(input.includes('h-8'))
  assert.ok(input.includes('bg-surface-canvas'))
  assert.ok(input.includes('focus:border-focus'))
  assert.equal(input.includes('focus:border-orange'), false)

  const inputErr = getInputClassName({ hasError: true })
  assert.ok(inputErr.includes('border-rose-500/70'))

  const textarea = getTextareaClassName()
  assert.ok(textarea.includes('rounded-panel'))
  assert.ok(textarea.includes('focus:border-focus'))

  const unselected = getChoiceCardClassName(false)
  assert.ok(unselected.includes('border-subtle'))
  assert.ok(unselected.includes('bg-surface-canvas'))

  const selected = getChoiceCardClassName(true)
  assert.ok(selected.includes('border-orange-500/75'))
  assert.ok(selected.includes('bg-surface-elevated'))
  assert.equal(selected.includes('bg-orange-500/10'), false)
  assert.ok(selected.includes(FOCUS_RING_CLS))

  assert.ok(ALERT_TONE_CLS.info.includes('sky'))
  assert.ok(ALERT_TONE_CLS.positive.includes('emerald'))
  assert.ok(ALERT_TONE_CLS.caution.includes('amber'))
  assert.ok(ALERT_TONE_CLS.danger.includes('rose'))
  assert.ok(ALERT_TONE_CLS.neutral.includes('border-subtle'))
})

test('Badge tones include positive, caution, danger, info, and neutral', () => {
  assert.ok(BADGE_TONE_CLS.positive.includes('emerald'))
  assert.ok(BADGE_TONE_CLS.caution.includes('amber'))
  assert.ok(BADGE_TONE_CLS.danger.includes('rose'))
  assert.ok(BADGE_TONE_CLS.info.includes('sky'))
  assert.ok(BADGE_TONE_CLS.neutral.includes('bg-surface-subtle'))
})

test('Select uses neutral focus border and rose error border across sizes', () => {
  const def = getSelectClassName()
  assert.ok(def.includes('appearance-none'))
  assert.ok(def.includes('bg-surface-canvas'))
  assert.ok(def.includes('focus:border-focus'))
  assert.ok(def.includes('h-9'))

  const mdErr = getSelectClassName({ size: 'md', hasError: true })
  assert.ok(mdErr.includes('h-8'))
  assert.ok(mdErr.includes('border-rose-500/70'))
  assert.equal(mdErr.includes('focus:border-orange'), false)
  assert.equal(mdErr.includes('focus:border-sky'), false)

  assert.ok(getSelectClassName({ size: 'sm' }).includes('h-7'))
})

test('FormField labels and errors are strictly left-aligned', () => {
  assert.ok(FORM_FIELD_LABEL_CLS.includes('text-left'))
  assert.equal(FORM_FIELD_LABEL_CLS.includes('text-center'), false)
  assert.ok(FORM_FIELD_ERROR_CLS.includes('text-left'))
  assert.equal(FORM_FIELD_ERROR_CLS.includes('text-center'), false)
})

test('SegmentedControl size heights and radius tokens are normalized', () => {
  assert.ok(getSegmentedSizeClasses('sm').button.includes('h-6'))
  assert.ok(getSegmentedSizeClasses('sm').track.includes('rounded-control'))
  assert.ok(getSegmentedSizeClasses('sm').button.includes('rounded-control-sm'))
  assert.ok(getSegmentedSizeClasses('md').button.includes('h-7'))
  assert.ok(getSegmentedSizeClasses('md').track.includes('rounded-control'))
  assert.ok(getSegmentedSizeClasses('lg').button.includes('h-8'))
  assert.ok(getSegmentedSizeClasses('lg').track.includes('rounded-panel'))
  assert.ok(getSegmentedSizeClasses('lg').button.includes('rounded-control'))
})

test('SegmentedControl track classes support default, fullWidth, and wrap modes', () => {
  const def = getSegmentedTrackClassName('sm')
  assert.ok(def.includes('inline-flex'))
  assert.equal(def.includes('flex-wrap'), false)
  assert.equal(def.includes('w-full'), false)

  const full = getSegmentedTrackClassName('md', { fullWidth: true })
  assert.ok(full.includes('flex w-full'))
  assert.equal(full.includes('inline-flex'), false)

  const wrapped = getSegmentedTrackClassName('sm', { wrap: true })
  assert.ok(wrapped.includes('flex-wrap'))

  const equal = getSegmentedTrackClassName('md', { equalWidth: true })
  assert.ok(equal.includes('inline-grid'))
  assert.ok(equal.includes('grid-flow-col'))
  assert.ok(equal.includes('auto-cols-[1fr]'))
  assert.equal(equal.includes('inline-flex'), false)
})

test('computeDatePopoverPosition opens below, flips above, and clamps inside short viewports', () => {
  // Plenty of space below -> opens below
  const below = computeDatePopoverPosition(
    { top: 100, bottom: 136, left: 120, right: 320 },
    { width: 1200, height: 800 },
    { width: 256, height: 336 },
  )
  assert.equal(below.top, 142)
  assert.equal(below.left, 120)

  // Tight below, plenty above -> flips above
  const above = computeDatePopoverPosition(
    { top: 500, bottom: 536, left: 120, right: 320 },
    { width: 1200, height: 700 },
    { width: 256, height: 336 },
  )
  assert.equal(above.top, 500 - 336 - 6)
  assert.ok(above.top >= 8)

  // Neither below nor above fits (e.g. high UI zoom / short viewport) -> clamped inside [8, height - h - 8]
  const clamped = computeDatePopoverPosition(
    { top: 220, bottom: 256, left: 500, right: 700 },
    { width: 640, height: 420 },
    { width: 256, height: 336 },
  )
  const effectiveH = Math.min(336, clamped.maxHeight)
  assert.ok(clamped.top >= 8)
  assert.ok(clamped.top + effectiveH <= 420 - 8)
  assert.ok(clamped.left >= 8)
  assert.ok(clamped.left + 256 <= 640 - 8)

  // Very short viewport (< popover height) -> caps maxHeight and pins top at margin
  const tiny = computeDatePopoverPosition(
    { top: 180, bottom: 216, left: 50, right: 250 },
    { width: 500, height: 300 },
    { width: 256, height: 336 },
  )
  assert.equal(tiny.maxHeight, 284)
  assert.equal(tiny.top, 8)
})

test('translations do not use em-dash (—) in user-facing copy', () => {
  for (const lang of ['en', 'ru'] as const) {
    const dict = translations[lang] as Record<string, string>
    for (const [key, value] of Object.entries(dict)) {
      if (typeof value === 'string') {
        assert.equal(
          value.includes('\u2014'),
          false,
          `Unexpected em-dash in translations.${lang}.${key}: ${value}`,
        )
      }
    }
  }
})
