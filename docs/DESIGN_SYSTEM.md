# Corbase Design System — Quiet Precision

A concise reference for keeping views, modals, and controls visually cohesive across Dark and Light themes.

## Color Budget (90 / 8 / 2)

| Share | Role | Tokens / Examples |
| :--- | :--- | :--- |
| **90%** | Neutral chrome, surfaces, borders, text | `surface-canvas`, `surface-card`, `surface-elevated`, `border-subtle`, `text-primary` / `text-body` / `text-secondary` / `text-muted` |
| **8%** | Semantic meaning in data & icons only | Status `<Badge />`, chart series, small colored Lucide icons inside neutral buttons/rows |
| **2%** | Brand orange (`#ff9f0a` / `#f08800`) | **Primary CTA button** (max 1 per view/modal), brand mark, active dot, range slider accent |

Avoid flooding backgrounds of buttons, tabs, segmented controls, or choice cards with saturated or translucent orange, blue, green, or indigo washes.

**Semantic Signal Icon Symmetry:** In status signal matrices and rows (for example, `ReadinessGateBanner`), color icons symmetrically across every evaluated severity: `positive` → `text-emerald-400`, `caution` → `text-amber-400`, `danger` → `text-rose-400`, and `info` → `text-sky-400`. Use neutral `text-muted` only for `neutral`, unevaluated, or missing states so healthy signals never look accidentally unstyled beside colored warnings.

## Surface & Color Tokens (`frontend/src/index.css`)

| Token | Dark | Light | Usage |
| :--- | :--- | :--- | :--- |
| `--color-surface-canvas` | `#060608` | `#f3f5f8` | App canvas & recessed form inputs inside cards |
| `--color-surface-rail` | `#09090c` | `#eaeef4` | Left icon rail, top bar, AI drawer |
| `--color-surface-panel` | `#0b0b0f` | `#f6f8fb` | Contextual panels (Metrics sidebar) |
| `--color-surface-card` | `#0e0e13` | `#ffffff` | Cards, toolbars, centered modals |
| `--color-surface-elevated` | `#14141c` | `#ffffff` | Popovers, tooltips, active choice cards |
| `--text-color-primary` | `#f7f7fa` | `#10141c` | Primary headings & hero values (`text-primary`) |
| `--text-color-body` | `#ededf2` | `#1e2430` | Standard readable text (`text-body`) |
| `--text-color-body-muted` | `#d6d6de` | `#313847` | Supporting copy & labels (`text-body-muted`) |
| `--text-color-secondary` | `#a4a4b0` | `#495264` | Subtitles, inactive controls (`text-secondary`) |
| `--text-color-muted` | `#7c7c8b` | `#626b7c` | Muted metadata & placeholders (4.65:1 on Dark card, `text-muted`) |
| `--border-color-subtle` | `#2a2a32` | `#dde2eb` | Default hairline borders & dividers (`border-subtle`, `divide-subtle`) |
| `--border-color-strong` | `#3d3d47` | `#c5cddb` | Hover / emphasized borders (`border-strong`) |
| `--border-color-focus` | `#7c7c8b` | `#626b7c` | Unified neutral focus border & ring (`border-focus`, `ring-focus`) |
| `--background-color-surface-subtle` | `#2a2a32` | `#dde2eb` | Neutral pill/hover surface (`bg-surface-subtle`) |
| `--color-on-danger` | `#ffffff` | `#ffffff` | Protected foreground text on `danger-solid` (`bg-rose-600`, 4.70:1) |
| `--color-accent-text` | `#ffb340` | `#b45309` | Accessible orange link/text token (5.02:1 on Light white) |
| `--color-caution-graphic` | `#fbbf24` | `#eab308` | Pure yellow caution graphics (rail, dots, gauge markers) — visually distinct from brand orange `#f08800` in Light |
| `--color-caution-headline` | `#fcd34d` | `#ca8a04` | Gold-yellow large `CAUTION` verdict heading without brownish cast on white |
| `--color-caution-subtext` | `#fcd34d` | `#495264` | Small caution state captions (`Below base`, `Elevated`) — neutral slate on white to avoid muddy brown text |
| `--color-segment-track` | `#09090d` | `#e6ebf2` | Recessed `SegmentedControl` track |
| `--color-segment-thumb` | `#23232c` | `#ffffff` | Elevated neutral active segment / chip |
| `--color-segment-thumb-border` | `rgba(255,255,255,0.10)` | `rgba(15,23,42,0.12)` | Subtle ring defining the active segment thumb |
| `--shadow-elevated` | `0 8px 24px rgba(0,0,0,0.48)` | `0 6px 20px rgba(15,23,42,0.09), 0 1px 3px rgba(15,23,42,0.06)` | Popover/tooltip/active ChoiceCard depth in Light & Dark |
| `--color-btn-secondary-bg` | `#1a1a22` | `#f1f4f9` | Secondary button surface |
| `--color-btn-secondary-hover` | `#24242e` | `#e4e9f2` | Secondary button hover surface |
| `--color-btn-secondary-border` | `#343440` | `#cdd5e2` | Secondary button border |
| `--color-orange-500` | `#ff9f0a` | `#f08800` | Primary brand accent |

## Radius Tokens & Concentricity

Outer containers must always have a radius equal to or larger than `inner_radius + padding`:

- `--radius-modal` (`1rem` / `16px`) — centered dialogs (`Modal`)
- `--radius-card` (`1rem` / `16px`) — page cards & toolbars (`Card`, `Toolbar`)
- `--radius-panel` (`0.75rem` / `12px`) — nested panels, settings rows, popovers, textareas
- `--radius-control` (`0.5rem` / `8px`) — buttons, inputs, selects, steppers, segmented tracks
- `--radius-control-sm` (`0.375rem` / `6px`) — items nested inside `p-0.5` tracks
- `--radius-pill` (`9999px`) — status badges & tag chips

## Typography & Iconography

- **Type scale:**
  - `10px`: `<kbd>` keyboard shortcuts and chart axis ticks only
  - `11px`: minimum readable UI text (subtitles, hints, badges, validation errors)
  - `12px` (`text-xs`): buttons, labels, inputs, selects, tabs, section headings
  - `14px` (`text-sm`): modal and card titles
  - `16-20px` (`text-base` - `text-xl`): page and section headers
  - `24-32px`: hero KPI values
- **Numeric telemetry:** always apply `tabular-nums`.
- **Keyboard hints:** `<kbd className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-body-muted">`.
- **Icons:** Lucide React (`lucide-react`) or `SportIcon` only — zero emojis in UI chrome.

## Reusable UI Primitives (`frontend/src/components/ui/`)

- **`Button`**: 4 standard variants (`primary`, `secondary`, `ghost`, `danger`) plus modal-only `danger-solid`. Fixed heights `sm` (`h-7`), `md` (`h-8`), `lg` (`h-9`), with `iconOnly` support. Max 1 `primary` button per view/modal; add semantic cue on `secondary` buttons by coloring only the leading icon.
- **`SegmentedControl`**: single neutral elevated-thumb style everywhere (`--color-segment-thumb`), single-line `whitespace-nowrap`, sizes `sm` (`h-6`), `md` (`h-7`), `lg` (`h-8`). No orange accent fills.
  - **Single-select rule:** any mutually exclusive single-select control (mode switch, time window, race distance, single-value filter) must use `<SegmentedControl />` rather than custom orange pills or bordered buttons.
  - Use `value: T | null` when two sibling segmented controls represent mutually exclusive halves of one choice.
  - Use `wrap` when the option count can exceed one row.
  - Individual bordered chips/buttons with checkmarks are reserved strictly for **multi-select** tag clouds (e.g., journal symptom or recovery tags).
- **`FormField`**: left-aligned label + optional `InfoTooltip`, optional right-aligned `hint`, and left-aligned validation `error` below the control.
- **`Select`**: unified `appearance-none` dropdown with Lucide `ChevronDown`, `bg-surface-canvas`, and neutral `focus:border-focus` (`sm` `h-7`, `md` `h-8`, `lg` `h-9`).
- **`Badge`**: shared capsule pill (`rounded-pill`, `11px`, `tabular-nums`) with tones `positive`, `caution`, `danger`, `info`, `neutral`.
- **`InfoTooltip`**: hover/click popover info button.
- **`NumericStepper` / `DateInput` / `TimeHMSInput`**: shared recessed `bg-surface-canvas` inputs with neutral `focus-within:border-focus` (error: `border-rose-500/70 focus-within:border-rose-400`).
- **`Modal` / `ModalHeader` / `ModalFooter` / `Card` / `Toolbar` / `SafeMarkdown`**: standard layout containers (Modal includes focus trap, focus restore, and body scroll lock) and safe markdown renderer.
- **`Input` / `Textarea` / `ChoiceCard` / `SettingsRow` / `Alert`**: form controls, outline-only choice cards, standard recessed settings rows, and inline status/error callouts (`role="status"` / `role="alert"`).

## Spacing, Elevation, Layers & Motion

- **Spacing scale:** `4px` (`gap-1`) icon/badge micro gaps, `8px` (`gap-2`) control groups, `12px` (`gap-3` / `p-3.5`) settings rows & choice cards, `16px` (`p-4` / `gap-4`) card & modal padding, `20-24px` (`gap-5..6`) page section rhythm.
- **Z-index layers:** `z-10` sticky headers/controls, `z-30` local floating controls, `z-40` drawers (`AiDrawer`), `z-50` centered modals (`Modal`), `z-[90]` portaled popovers/tooltips (`DateInput`, `InfoTooltip`).
- **Elevation (Light Mode):** `bg-surface-card` carries a subtle `0 1px 2px` hairline shadow; `bg-surface-elevated` uses `--shadow-elevated` so popovers, tooltips, and selected Choice Cards separate cleanly from white cards.
- **Motion & Reduced Motion:** standard control transitions use `transition` (`150ms ease`); brand hover heartbeat honors `@media (prefers-reduced-motion: reduce)` by disabling keyframe animation.
- **Loading, Empty & Error States:** use neutral `Skeleton` shimmer blocks (`bg-surface-subtle/60 animate-pulse rounded-control`), calm `EmptyState` copy with a single optional `secondary` CTA, and `<Alert />` inline callouts (`info`, `positive`, `caution`, `danger`, `neutral`) instead of ad-hoc colored divs.

## Choice Cards (Radio Cards)

- Unselected: `rounded-panel border border-subtle bg-surface-canvas hover:border-strong`
- Selected: `rounded-panel border border-orange-500/75 bg-surface-elevated shadow-sm` (neutral elevated surface without an orange background wash) with an orange `Check` icon indicator.

## Keyboard Shortcuts Convention

- Bind single-letter and symbol shortcuts to `KeyboardEvent.code` (e.g., `KeyD`, `Slash`, `BracketLeft`, `KeyI`) so hotkeys work identically on EN and RU keyboard layouts.
- Ignore events when `e.defaultPrevented`, modifier keys conflict, `isEditableTarget(e.target)` is true, or `hasOpenModal()` is true (except modal-local handlers like `Escape` or `⌘B`/`⌘I` in the notes editor).

## Theme Verification

Always verify new and refactored UI in both **Dark** and **Light** themes (`:root[data-theme="light"]`), ensuring neutral `border-focus` focus borders, crisp `secondary` button contrast, and recessed `bg-surface-canvas` controls inside `bg-surface-card`.
