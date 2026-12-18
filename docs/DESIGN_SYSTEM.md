# Corbase Design System

A concise reference for keeping new views, modals, and controls visually consistent across Dark and Light themes.

## Surface & Color Tokens (`frontend/src/index.css`)

| Token | Dark | Light | Usage |
| :--- | :--- | :--- | :--- |
| `--color-surface-canvas` | `#060608` | `#f3f5f8` | App canvas & inset backgrounds |
| `--color-surface-rail` | `#09090c` | `#eaeef4` | Left icon rail, top bar, AI drawer |
| `--color-surface-panel` | `#0b0b0f` | `#f6f8fb` | Contextual panels (Metrics sidebar) |
| `--color-surface-card` | `#0e0e13` | `#ffffff` | Cards & centered modals |
| `--color-surface-elevated` | `#14141c` | `#ffffff` | Popovers, tooltips, active states |
| `--color-zinc-800` | `#2a2a32` | `#dde2eb` | Default hairline borders & dividers |
| `--color-orange-500` | `#ff9f0a` | `#f08800` | Primary brand accent |

## Radius Tokens & Concentricity

Outer containers must always have a radius equal to or larger than `inner_radius + padding`:

- `--radius-modal` (`1rem` / `16px`) - centered dialogs (`Modal`)
- `--radius-card` (`1rem` / `16px`) - page cards & toolbars (`Card`, `Toolbar`)
- `--radius-panel` (`0.75rem` / `12px`) - nested panels, popovers, textareas
- `--radius-control` (`0.5rem` / `8px`) - buttons, inputs, segmented tracks
- `--radius-control-sm` (`0.375rem` / `6px`) - items nested inside `p-0.5` tracks
- `--radius-pill` (`9999px`) - status badges, tag chips

## Typography & Iconography

- **Section & category headings:** `text-xs font-semibold uppercase tracking-wider text-zinc-300` (or `text-[11px]` for compact subheaders).
- **Numeric telemetry:** always apply `tabular-nums` so numbers never jitter on updates.
- **Keyboard hints:** `<kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">`.
- **Icons:** Lucide React (`lucide-react`) or `SportIcon` only - never use emojis in UI chrome.

## Reusable UI Primitives (`frontend/src/components/ui/`)

- `Modal`: backdrop + centered `role="dialog" aria-modal="true"` + `Escape` dismissal.
- `SegmentedControl`: `role="group"` pill/tab switcher (`accent="orange"` for active period filters, `accent="active"` for neutral tabs/toggles).
- `Card` / `Toolbar`: standard bordered `bg-surface-card` containers.

## Keyboard Shortcuts Convention

- Bind single-letter and symbol shortcuts to `KeyboardEvent.code` (e.g., `KeyD`, `Slash`, `BracketLeft`, `KeyI`) so hotkeys work identically on EN and RU keyboard layouts.
- Always ignore events when `e.defaultPrevented`, modifier keys conflict, `isEditableTarget(e.target)` is true, or `hasOpenModal()` is true (except modal-local handlers like `Escape` or `⌘B`/`⌘I` in the notes editor).

## Migration Policy

New components and touched screens should adopt `Modal`, `SegmentedControl`, `Card`, `Toolbar`, and `rounded-*` tokens incrementally; unrelated existing screens do not need sweeping rewrites.
