# Changelog

All notable changes to **Corbase** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.1.3] - 2026-12-30

### Added

- **Smart & Customizable AI Quick Prompts:** added context-aware quick-prompt chips in the AI Analyst drawer (tailored to active view and telemetry) plus full quick-prompt management in unified **AI Settings** (create, edit, pin, reorder, reset to defaults, synced via `preferences.json` with backup/restore sanitization).

### Changed

- **Unified AI Settings & Adaptive AI Drawer Width:** consolidated AI provider, model, privacy, and quick-prompt controls into a single tabbed AI Settings modal, and added adaptive `AiDrawer` width clamping for narrow and tiled desktop windows.
- **Preference Locking & AI Provider Hardening:** serialized `preferences.json` writes with thread locking, sanitized backup restores, and hardened tool-call handling across Ollama, Anthropic, and OpenAI-compatible providers.

### Fixed

- **Linux Tiling Window Cursor & Hitbox Alignment:** fixed cursor and hitbox offsets on Linux tiling window managers (including Wayland/Hyprland) with tiling environment detection, scale-factor deduplication, and monitor work-area validation.
- **Local Ollama CPU Timeouts & Tool-Round Budget:** added adaptive timeouts and bounded tool-output budgets for CPU-only local Ollama runs so multi-tool responses finish reliably without hitting hard 180s cutoffs.

## [2.1.2] - 2026-12-28

### Added

- **NSF/AASM Sleep Goal Slider Zones (`SleepGoalSlider`):** added color-coded NSF/AASM guidance zones (`5h-11h` range, `7h-9h` optimal zone) with accessible ticks and keyboard/focus polish across Sleep Rhythm and Athlete Settings.
- **Methodology & Documentation Quick Links:** added direct links to `corbase.app/docs/methodology/` in Athlete Settings and `corbase.app/docs/` in **App Settings -> About**, plus larger Corbase Sync App Store QR codes (`140px`/`228px` with click-to-enlarge modal) in Import & Sync and Onboarding.

### Changed

- **Seamless macOS Overlay Titlebar & Unified Header:** integrated macOS `Overlay` titlebar style with a unified `48px` header bar, slim `58px` icon rail, fullscreen IPC throttling, and refined focus rings across Light and Dark themes.
- **Unified Russian Sleep Stage Terminology:** standardized Russian sleep stage labels across Sleep Rhythm, Metrics catalog, Athlete Settings, and AI context to Russian names (`Бодрствование`, `Базовый сон`, `Глубокий сон`, `Быстрый сон`); English labels remain unchanged.
- **Backend Aggregation & Query Performance:** optimized daily revision reconciliation, migration `003`, and sargable DuckDB metrics queries.

### Fixed

- **Local-Day `samples_daily` Bucketing & Revised RHR/WalkingHR Deduplication:** bucketed `samples_daily` by local calendar day (respecting `tz_offset_min`) instead of UTC, reconciled Apple Health daily `RestingHeartRate` / `WalkingHeartRateAverage` revisions across all importers (`corbase-*.zip`, `export.zip`, legacy HealthSave), and added automatic DuckDB migration `003`.
- **macOS Auto-Update Dock Relaunch:** relaunched the updated macOS `.app` bundle via LaunchServices (`/usr/bin/open`) with hardened `PATH`/symlink handling to prevent a duplicate Corbase icon in the Dock after in-app updates.
- **AI Chat Session Titles:** preserved full AI chat session titles on word boundaries and widened the AI chat history popover.

## [2.1.1] - 2026-12-28

### Fixed

- **Linux GPU/VRAM Detection & Cross-Platform Ollama Hardware Advisor:** added stdlib-only Linux GPU and dedicated VRAM detection for local Ollama (NVIDIA CUDA via `nvidia-smi`, AMD ROCm/Vulkan via DRM `mem_info_vram_total` excluding GTT aperture, and discrete Intel Arc via `lmem_total_bytes` / `mem_info_vram_total`, keeping low-VRAM integrated GPUs `< 3.5 GB` in `cpu_only` mode), added standard Linux Ollama binary paths, exposed additive `gpu_name`, `gpu_vram_gb`, and `gpu_backend` fields on `/api/ai/hardware`, replaced the macOS-specific CPU-only warning with cross-platform EN/RU wording, and displayed detected discrete GPU and VRAM in the AI Settings hardware banner.

### Changed

- **Dependencies & Documentation:** updated minor/patch frontend and Rust dependencies and added **Import & Sync** and **Athlete Settings** EN/RU `2x` Retina screenshots to the README gallery.

## [2.1.0] - 2026-12-27

### Added

- **Multi-Provider AI Analyst & Offline Local LLM (Ollama):** BYOK support for Google Gemini, OpenAI, Anthropic, OpenRouter, and Custom OpenAI-compatible endpoints alongside 100% offline local Ollama models with a hardware advisor, one-click recommended model download/deletion, and **Local-Only Lock** to block all external AI requests.
- **Daytime Naps in Sleep Debt:** tracks daytime naps in Sleep Rhythm cumulative sleep debt without skewing morning readiness or overnight sleep architecture scores.
- **Athlete Settings v2, Import & Sync v2, and Onboarding Wizard v2:** redesigned Basic/Advanced Athlete Settings with full threshold propagation to Readiness, Summary, and Metrics; refreshed Import & Sync with local Corbase Sync App Store QR code (now live on the App Store); Config Architecture v2 (`preferences.json`, `device.json`, `desktop.json`, `athlete.json`); and a standalone Onboarding Wizard v2.
- **Gender-Aware RU Localization & Full Dynamic HealthKit Translation:** gender-aware Russian copy driven by `personal.gender`, full localized labels without abbreviations, Cycle Tracking and Symptom translations, event-count formatting (`1 событие` / `2 события` / `5 событий`, `1 event` / `2 events`), and curated `Apple Stand Hour` (`77` catalog metrics).
- **Styled macOS DMG & Third-Party Licenses:** custom Retina macOS DMG installer layout and an in-app Third-Party Licenses viewer in **App Settings → About**.

### Changed

- **Quiet Precision UI & Semantic Color Tokens:** migrated the entire frontend to semantic Tailwind `@theme` tokens (removing `zinc-*` inversion), aligned Daily Journal, Training Plan, Sleep Rhythm, Metrics, and App Settings modals with Quiet Precision, extracted a shared `DateRangeStepper` unifying period pills across Metrics and Sleep Rhythm, and improved Dark/Light WCAG AA contrast.
- **Security & Privacy Hardening:** OS Keychain (macOS) / `libsecret` (Linux) API key storage with `0o600` `secrets.json` fallback explicitly excluded from `.corbase` backups and legacy `.zip` auto-restores; DuckDB `BEGIN TRANSACTION READ ONLY ... ROLLBACK` AI SQL sandbox with hardened blocklist; SSRF and DNS-pinning (`url_guard.py`) with strict `Local-Only Lock` enforcement on model listing; and expanded privacy, Free Tier, and trademark disclosures across the app, `README`, and `SECURITY.md`.
- **Backend & Frontend Performance:** deferred heavy sidecar imports for faster cold start, consolidated Summary/Metrics/Categories DuckDB queries (pushing Stand Hour and category aggregation to SQL), non-blocking batched ingest, inline SVG sparklines, streaming ZIP/backup I/O, and memoized AI streaming with proper SSE reader cleanup.

### Fixed

- **Apple Stand Hour, Cycle/Category Metrics, Charts & AI Races:** fixed Apple Stand Hour counting only `Stood` hours merged with `ActivitySummary`, fixed generic `HKCategory` event-count parsing, unified multi-year X-axis labels and Y-axis scaling across Blood Pressure, composite, and metric charts, fixed Sleep Rhythm Gantt right-column alignment with naps, localized Daily Journal tags for AI context, and resolved model-refresh/first-prompt races and Gemini default model (`gemini-3.8-flash`).

## [2.0.1] - 2026-12-25

### Added

- **System Theme Auto-Detection (`System | Light | Dark`):** automatically follows your OS light/dark appearance on first launch, with a dedicated `System | Light | Dark` selector in **App Settings → Interface** (while keeping `⌘⇧L` / `Ctrl+Shift+L` quick toggling).
- **Global AI Journal Sharing Toggle & Gemini Transparency:** added a global toggle to disable sending Daily Journal entries to AI, plus an explicit Gemini API data-processing notice in AI Analyst settings.
- **AppImageUpdate (`.zsync`) Support (Linux):** embedded `gh-releases-zsync` update metadata in Linux `.AppImage` builds and published companion `.AppImage.zsync` files alongside Tauri's signed updater.
- **Bundled License & Security Docs:** bundled `LICENSE` and generated `THIRD_PARTY_LICENSES.txt` across all desktop release artifacts, added `SECURITY.md`, updated `CLA.md` to v1.1, and added a static Quiet Precision design-system audit to frontend tests.

### Changed

- **Redesigned Recovery Score Card & Readiness Gate:** refreshed the `Recovery Score` card with a smooth 3-zone SVG arc, status pills, `50%` component markers, and a color-coded `(i)` breakdown tooltip; kept `ACWR` in the main `Readiness Gate` row when data is pending and refined `Daily Journal` quick-add chips.
- **Encrypted-Only Backups & OS Trash Deletion:** backups now always use password-encrypted `.corbase` archives (minimum 8-character password; restoring legacy `.zip` / `.duckdb` snapshots remains supported), and processed import files are moved to the OS Trash instead of permanently unlinked.
- **Non-Diagnostic Terminology & Running-Focused Goals:** replaced diagnostic illness/fever wording across algorithms and UI with sports-physiology terminology, added non-medical disclaimers in Onboarding, About, and AI Analyst, and streamlined race goals to running distances (`5K`, `10K`, `Half Marathon`, `Marathon`, and `Custom`; legacy triathlon configs safely degrade to custom events).
- **Security & Performance Hardening:** switched desktop sidecar authentication token passing to `--token-stdin`, added symlink guards in the file watcher and Trash helper, removed unused speech-recognition code, lazy-loaded Markdown/Journal editor chunks (~168 kB removed from initial preload), added cyclic `M` range switching (`1M -> 3M -> 6M`), and refreshed all 12 EN & RU `2x` Retina screenshots.

### Fixed

- **UI & Packaging Fixes:** fixed `Modal` backdrop closing during text drag-selection, removed the stray indicator dot on the AI chat history button, hardened sidecar orphan cleanup on spawn errors, fixed `custom_event` distance units, and hardened release/CLA workflows with pinned `appimagetool 1.9.1` SHA-256 verification and least-privilege permissions.

## [2.0.0] - 2026-12-24

### Added

- **Apple Developer ID Signing & Notarization (macOS):** official macOS `.dmg`, `.app`, and signed updater builds are now code-signed with Developer ID and notarized by Apple with Hardened Runtime - no `xattr -cr` Gatekeeper workaround required. *(Note: users upgrading from unsigned `v1.1.x` may be prompted once by macOS to re-allow folder access due to the new Developer ID signature.)*
- **Display Units System (`Metric` / `Imperial` / `Custom`):** instant client-side unit conversion across all 25 convertible metrics, Summary KPIs, workouts, training plan, settings, AI Analyst context, and Obsidian exports, with per-metric overrides, locale-aware defaults, and inverted running pace Y-axis (`min/km` / `min/mi`).
- **Smart Dashboard Presets & Multi-Dashboard Tabs:** 4 built-in presets (`Health & Sleep`, `Active Fitness`, `Running & Endurance`, `Pro Lab`) and up to 5 customizable Summary tabs with `[` / `]` switching, inline renaming, and seamless `dashboard.json` v1-to-v2 migration.
- **Expandable Sport & Race Goals (`5K`..`Ironman`):** replaced marathon-only goals with configurable Running (`5K`, `10K`, `Half Marathon`, `Marathon`, `Custom`) and Triathlon (`Ironman 70.3`, `Ironman`) targets using Run-VDOT for distances up to 42.2 km and Event Readiness & Countdown for ultra/triathlon events.
- **Cycle-Aware Baselines:** phase-aware wrist temperature baselines using Apple Health Cycle Tracking data to prevent false `CAUTION` / `NO-GO` readiness alerts during the luteal phase.
- **Smart Metric Y-Axis Scale Bounds:** unified physiological scale calibration across all 76 catalog metrics, Sleep Rhythm, and Summary sparklines with `clip_and_badge` outlier indicators (without modifying raw DuckDB records).
- **Native `corbase-*.zip` Ingest:** built-in parser and folder watcher auto-detection for the open `corbase-*.zip` sync archive format (including samples, sleep, workouts, activity summaries, and optional GPX routes).

### Changed

- **Quiet Precision UI Unification & Refreshed Icon:** unified the interface across all views and modals around the 90/8/2 Quiet Precision visual system with shared UI primitives, neutral segmented controls, updated brand icon, and refreshed `docs/DESIGN_SYSTEM.md`.
- **Redesigned Summary Cards & Status Badges:** unified 4-zone anatomy across all 16 Summary widgets, unified `<SummaryBadge />` indicators, upgraded `Daily Activity` card with step-goal progress bar and completed-day sparklines, and vendor-neutral copy.
- **Smaller & Faster Desktop Bundles:** enabled Rust release size optimizations (`lto`, `opt-level = "s"`, `strip`), separated dev test requirements from production sidecar packaging, and preserved `Python.framework` symlinks in macOS bundles.
- **Localized EN & RU Retina Screenshots:** updated README and documentation galleries with fresh `2x` Retina screenshots in both English and Russian.

### Fixed

- **Desktop Security Hardening:** restricted Tauri URL opener capabilities to `https://` and `http://`, tightened CSP (`form-action 'none'; frame-ancestors 'none'`), gated dev path overrides behind `debug_assertions`, and hardened updater semver URL validation.
- **Short-Distance VDOT & Widget Fixes:** lowered `daniels_race_minutes` bisection floor for sub-60-minute `5K`/`10K` predictions, fixed `body_weight` widget navigation, updated Journal Notes shortcut to `⌘N` / `Ctrl+N`, and made macOS Downloads permission prompt vendor-neutral.

## [1.1.1] - 2026-12-20

### Added

- **Effort Cost (`sRPE / TRIMP`) Summary widget:** optional `extra` widget comparing your 14-day average effort-to-TRIMP ratio against your 60-day personal baseline (`elevated` / `normal` / `easy` status, delta %, recent workout sparkline, and a clean empty state when watchOS 11+ effort ratings are unavailable).
- **Interactive Daily Quick Check-in (`Recent Journal` widget):** upgraded the optional `Recent Journal` Summary widget into a two-layer quick check-in showing today's selected tags at the top and up to 6 non-private suggestions below (combining day-level telemetry hints, frequent 30-day tags, and starter tags) with one-click tag toggles and a `+ note` shortcut.
- **Contributor License Agreement & Contributing Guide:** added `CLA.md`, `CONTRIBUTING.md`, and an automated GitHub Actions CLA check storing signatures on a dedicated `cla-signatures` branch while verifying commit and co-author attribution.

### Changed

- **Auto-Maximized Desktop Startup:** the main desktop window now maximizes to the available workspace automatically on normal launch (without entering native macOS fullscreen space) while preserving the compact centered Onboarding Wizard window on first run.
- **App Settings & Backup UX Polish:** added a confirmation warning when creating an unencrypted backup archive (explaining that plain `.zip` snapshots include `ai.json` and recommending a password for cloud storage or transfers), replaced the duplicate `Software Updates` label in **About** with a direct **Check for Updates** button, and aligned card edges and segmented controls across all four Settings tabs.
- **Summary & Sync Visual Polish:** switched the top-bar Summary edit button icon to a Save icon while editing is active, and improved contrast on the **Apply storage location** button in **Import & Sync** across both dark and light themes.
- **Frontend Architecture Refactor:** decomposed `SettingsPage.tsx` and `SummaryPage.tsx` into modular subcomponents and hooks (`frontend/src/pages/settings/`, `frontend/src/pages/summary/`).

### Fixed

- **Effort Cost & Quick Check-in Hardening:** guarded `sRPE / TRIMP` aggregation against malformed or non-finite values (`NaN`/`Inf`/invalid dates), ensured live local-date resolution in the Quick Check-in widget across midnight rollovers, and hardened Tauri window/sidecar startup edge cases.

## [1.1.0] - 2026-12-19

### Added

- **Sleep Rhythm & Sleep Debt tab (`5`):** dedicated sleep analytics screen with Stages/Window Gantt timeline, live sleep goal slider (`6h-10h`) with steppers, cumulative sleep debt curve, bedtime consistency (`SD`), weekday vs weekend social jetlag comparison, and side-by-side selected night inspector.
- **Customizable Summary Dashboard:** edit mode in the top bar to hide/show cards, reorder widgets via smooth pointer drag-and-drop (FLIP animation), add widgets, reset to default layout, and persist layout locally in `dashboard.json`.
- **First-Run Onboarding Wizard:** standalone guided setup window on fresh launches covering language, athlete basics (with runner / non-runner mode), AI reply style, config storage folder, and step-by-step Apple Health `export.zip` and HealthSave import guides.
- **Unified Full Backups (`.zip` with optional AES-256-GCM encryption) & Delete All Data:** manual backup/restore panel for portable snapshots bundling `health.duckdb` and all config files (`athlete.yaml`, `training_plan.json`, `journal.json`, `journal_tags.json`, `ui.json`, `dashboard.json`, optional `ai.json`), plus a **Delete All Data** action that preserves backups by default with optional synced config cleanup.
- **Manual Signed In-App Updates (Tauri v2 Updater):** dedicated Software Updates card in **App Settings → About** to check for and install cryptographically signed desktop releases (macOS & Linux AppImage) via CI-generated `latest.json` manifests.

### Changed

- **Refreshed Brand Icon (`#ff9f0a`):** updated desktop app bundle icons and UI brand mark to match Corbase's primary `#ff9f0a` accent color, and added the `corbase.app` website link to **App Settings → About**.
- **Athlete Settings Split & Input Validation:** separated **Athlete Settings** into **Basic** and **Advanced** sections with `ⓘ` parameter tooltips, made `marathon_goal` optional for non-runners, added dropdown `H:MM:SS` time input, localized date input, adaptive numeric steppers, and an unsaved-changes navigation guard.
- **Journal, Localization & Layout Polish:** added month/year picker and Markdown rendering in Daily Journal, full Russian Apple Health workout names and readiness statuses, expanded abbreviations, responsive Settings modal height, and clean alignment across Summary, Sync, and Settings grids.

### Fixed

- **Desktop Drag-and-Drop Import (`.zip` / `.csv`):** fixed file drag-and-drop into **Import & Sync** in the Tauri desktop app using native Tauri `drag-drop` events with live import status feedback.
- **Multi-Month AI Analyst Reports & Non-Runner Context:** fixed AI Analyst failures on 3-month (`90d`) health report queries, removed hardcoded marathon goal prompts for non-runners, added configurable AI reply style (concise vs detailed), enriched athlete snapshot context, and added RMSSD / full RU workout mapping.
- **Security & Stability Hardening:** sanitized Markdown links against unsafe protocols, bounded config file restoration from backup archives, and tracked background ingest tasks cleanly.

## [1.0.5] - 2026-12-18

### Added

- **App Settings modal (`⌘,` / `Ctrl+,` & bottom-left gear) with compact About tab:** separated app-level preferences (**Interface** for language, theme, and UI zoom; **Folders & Data** with Open/Copy paths; **Keyboard Shortcuts** cheat sheet opened via `?`; and compact **About** tab also triggered by clicking the top-left Corbase brand icon) from **Athlete Settings**.
- **Expandable Journal Notes modal with Markdown toolbar & Preview:** added an expand button (`Maximize2`) and `N` shortcut in **Daily Journal** opening a centered Markdown editor (`H1`-`H3`, bold/italic via `⌘B`/`⌘I`, lists, checkboxes, quote, link) with Edit/Preview toggle, raised the `journal.json` note limit, and preserved the orange note dot in the calendar even when tags are attached.
- **Metrics timeframe & search keyboard shortcuts:** layout-independent (`e.code`) hotkeys `D`/`W`/`M`/`Y`/`A`, `[`/`]` period stepping, `/` to focus the Metrics search bar, and `I` to toggle the metric info popover.
- **Metric info popover (`ⓘ`):** moved metric description and methodology from the bottom card into an on-demand popover button next to "Ask AI", keeping the Metrics screen compact without vertical scrolling.
- **Design System tokens & UI primitives:** added semantic radius tokens (`--radius-modal`, `--radius-panel`, `--radius-card`, `--radius-control`, `--radius-pill`) in `index.css`, reusable primitives in `frontend/src/components/ui/` (`Modal`, `Card`, `SegmentedControl`), and `docs/DESIGN_SYSTEM.md`.
- **iPhone export options table:** documented Apple Health `export.zip`, [HealthSave](https://healthsave.app), and the planned Corbase iOS Companion in `README.md` and `README.ru.md`.

### Changed

- **Sidebar navigation, resize divider & smart auto-fit width:** moved **Import & Sync** into the main rail with important-only status indicator, placed **App Settings** in the bottom-left utility slot, unified the Metrics resize divider with the AI drawer's double-line style, and made double-clicking the divider auto-fit to the widest visible metric label.
- **Top utility bar & Training Plan polish:** removed the standalone `ⓘ` button from the top bar, aligned top-bar control heights, and right-aligned the `TODAY` / `СЕГОДНЯ` badge in day cards.

## [1.0.4] - 2026-12-18

### Added

- **Light Theme + top-bar toggle & shortcut:** introduced a full high-contrast Light Theme across all views, modals, markdown AI responses, ECharts visualizations, and native desktop window titlebars, with a compact icon-only segmented Dark/Light toggle in the top bar and keyboard shortcut `⌘⇧L` / `Ctrl+Shift+L`.
- **Persistent UI preferences (`config/ui.json`):** interface theme and language (`EN` / `RU`) default to **Dark** + **English** on fresh setups, while user changes are saved durably to local-only `config/ui.json` (via `GET/PUT /api/config/ui`) and restored automatically on next launch.

### Changed

- **Distinct Sidebar icons for Training Plan and Daily Journal:** updated the **Daily Journal** icon to `NotebookPen` (keeping `CalendarRange` for **Training Plan**) so the two adjacent views are immediately distinguishable at a glance.
- **UI & typography polish:** unified main section and category headings to uppercase across views, placed **Preferred Language** at the top of Settings, expanded Daily Journal notes to 5 rows, unified the Metrics period stepper capsule, and added spacing between Training Plan week-stepper arrows and the `Today` button.
- **License migrated from `MIT` to `GNU AGPLv3` (`AGPL-3.0-only`):** replaced `LICENSE` with the full GNU Affero General Public License v3 and updated package, desktop bundle, AUR, and documentation metadata.

## [1.0.3] - 2026-12-17

### Changed

- **Interface & Language selector moved to Settings:** removed the `EN | RU` segmented toggle from the top bar for a cleaner layout and added an extensible **Interface & Language** selector in **Settings** (`SettingsPage.tsx`), while keeping the instant `⌘T` / `Ctrl+T` shortcut.
- **Documentation & screenshots refresh:** split the Russian documentation into [`README.ru.md`](README.ru.md) so [`README.md`](README.md) stays focused and global, added `CHANGELOG.md` links, and updated all app screenshots with fresh synthetic demo telemetry.
- **Automated release notes in CI:** `.github/workflows/release.yml` now extracts the matching `## [X.Y.Z]` section from `CHANGELOG.md` via `scripts/extract_changelog.py` directly into each GitHub Release body.

### Fixed

- **Legacy `Health Monitor` folder recreation in sync root:** `load_storage_settings()` and `load_sync_settings()` now automatically normalize legacy `Health Monitor/Configs` and `Health Monitor/Sync Data` pointers back to `Corbase/Configs` and `Corbase/Sync Data` when the legacy folder is missing or empty, preventing Corbase from recreating empty `Health Monitor` directories in iCloud Drive / Sync Folder (while preserving populated legacy folders).
- **Native folder dialog options sanitization:** trimmed and omitted empty `title` / `defaultPath` options before calling Tauri's `plugin-dialog` in `pickNativeDirectory()`.

## [1.0.2] - 2026-12-17

### Fixed

- **Apple Health `export.zip` with ECG CSVs:** prioritize `export.xml` over `.csv` entries inside uploaded `.zip` archives and skip `electrocardiograms/*.csv`, preventing `Invalid HealthSave CSV: missing required Date/Metric columns` on Apple Watch exports.
- **Linux AMD/Intel Wayland UI & chart performance:** restrict automatic `WEBKIT_DISABLE_DMABUF_RENDERER=1` to NVIDIA Wayland setups (`/dev/nvidia0` / `/proc/driver/nvidia`) in `main.rs` and `packaging/linux/corbase.sh`, keeping hardware-accelerated compositing enabled on AMD/Intel Mesa (such as Arch Linux / Omarchy).
- **Training Plan `TODAY` / `СЕГОДНЯ` badge overflow:** wrap and constrain the day-card header in `TrainingPlanPage.tsx` so the badge never bleeds over the neighboring day column on narrow viewports.
- **Desktop sync-root hint & log noise:** replace the legacy `.env` `ICLOUD_ROOT_DIR` reference in `storageNotMountedHint` (EN/RU) with desktop `~/Sync` / Custom Folder guidance, and log the missing `athlete.yaml` default-config notice once per path.

## [1.0.1] - 2026-12-17

### Added

- **Support on Ko-fi** link button in the **About** modal (`AboutModal.tsx`), alongside GitHub Sponsors & Ko-fi funding metadata (`.github/FUNDING.yml`, `README.md`).
- Official Homebrew Tap (`apogex/homebrew-tap`).

### Fixed

- Fixed an infinite `exec` loop in `packaging/linux/corbase.sh` when installed as `/usr/bin/corbase` (AUR `corbase-bin`) by resolving canonical paths with `readlink -f` before falling through to `/usr/lib/corbase/corbase`.
- Fixed Homebrew Cask `depends_on macos: :monterey` syntax deprecation warning and updated install instructions for Homebrew 5+/7+ (dropped removed `--no-quarantine` flag, added `caveats` with `xattr -cr`).

## [1.0.0] - 2026-12-16

First public standalone desktop release of **Corbase** — local-first recovery, readiness, and endurance analytics for Apple Health (from Latin *cor* — heart + *base* — your local database and rolling baselines).

### Highlights

- **Standalone Native Desktop App (Tauri v2)** — zero Docker, zero manual terminal setup, and zero cloud lock-in. Packages a native desktop shell (`WKWebView` on macOS, `WebKitGTK` on Linux) with an embedded Python + FastAPI + DuckDB sidecar (`corbase-backend`) running locally on `127.0.0.1` over a per-launch `X-Corbase-Token` authenticated channel.
- **macOS Apple Silicon (`aarch64`) & Linux (`x86_64`) Releases** — ships as `Corbase_1.0.0_aarch64.dmg` (plus Homebrew Cask formula), `corbase_1.0.0_amd64.deb`, `Corbase_1.0.0_amd64.AppImage`, `corbase_1.0.0_linux_x86_64.tar.gz`, and Arch/Omarchy AUR (`corbase-bin`), with `SHA256SUMS.txt` verification and `WEBKIT_DISABLE_DMABUF_RENDERER=1` / `GTK_USE_PORTAL=1` defaults for Wayland/Hyprland.

### Sports Science & Analytics

- **Recovery Score & Readiness Gate** — composite morning recovery score (`HRV 45%`, `Resting HR 30%`, `Sleep 25%`) anchored to rolling baselines (`baseline 50%`), paired with an actionable `GO` / `CAUTION` / `NO-GO` readiness decision.
- **Endurance Load Modeling** — Banister TRIMP, CTL (fitness), ATL (fatigue), TSB (form), EWMA ACWR (acute:chronic workload ratio), Monotony & Strain, Monday–Sunday weekly load budget, plus VO2Max and Run-VDOT marathon finish-time predictions.
- **Metrics Catalog & Baselines** — interactive tree browser across `1D`..`1Y` and `ALL` windows with rolling baselines, trend lines, and full keyboard navigation (`ArrowUp` / `ArrowDown` / `ArrowLeft` / `ArrowRight` / `Enter`).
- **Multi-Sport Training Plan & Apple Health Matching** — build and track multi-sport training blocks with automatic matching against imported Apple Health workouts, plus one-click Apple Health `export.zip` ingestion and backup exports.
- **Daily Journal & Encrypted Sync** — quick subjective notes stored as plain JSON outside DuckDB, optional private tag locks, and AES-256-GCM encrypted `.hmjournal` export/import bundles.

### AI Analyst & Desktop UX

- **Optional Gemini AI Analyst (`⌘K` / `Ctrl+K`)** — query your metrics and training history in natural language using your own Gemini API key; reads DuckDB inside a strict read-only `BEGIN ... ROLLBACK` SQL sandbox and supports one-click Obsidian `.md` exports.
- **Keyboard-First Navigation & Polish** — `⌘B` / `Ctrl+B` toggles the Metrics sidebar from anywhere, `⌘T` / `Ctrl+T` switches `EN` / `RU` (with `EN` as the default), `⌘+` / `⌘-` / `⌘0` (`Ctrl+` / `Ctrl-` / `Ctrl0`) zoom the interface, and `1`–`6` switch main tabs.
- **OS-Native Storage & Safe Migration** — uses `~/Library/Application Support/Corbase/` on macOS and `~/.local/share/corbase/` + `~/.config/corbase/` on Linux, with automatic one-time migration from legacy `Health Monitor` / `health-monitor` folders, an About modal with copyable paths, and optional custom/iCloud sync paths.

### Installation Notes

- **macOS (unsigned / non-notarized build):** drag `Corbase.app` to `/Applications`, then clear the Gatekeeper quarantine flag with `xattr -cr "/Applications/Corbase.app"` (or allow via **System Settings → Privacy & Security → Open Anyway**). Homebrew users can run `brew install --cask --no-quarantine apogex/tap/corbase`.
- **Linux (`x86_64`):** install via AUR (`corbase-bin`), `.deb`, `.AppImage`, or `.tar.gz`.

[2.1.3]: https://github.com/apogex/corbase/compare/v2.1.2...v2.1.3
[2.1.2]: https://github.com/apogex/corbase/compare/v2.1.1...v2.1.2
[2.1.1]: https://github.com/apogex/corbase/compare/v2.1.0...v2.1.1
[2.1.0]: https://github.com/apogex/corbase/compare/v2.0.1...v2.1.0
[2.0.1]: https://github.com/apogex/corbase/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/apogex/corbase/compare/v1.1.1...v2.0.0
[1.1.1]: https://github.com/apogex/corbase/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/apogex/corbase/compare/v1.0.5...v1.1.0
[1.0.5]: https://github.com/apogex/corbase/compare/v1.0.4...v1.0.5
[1.0.4]: https://github.com/apogex/corbase/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/apogex/corbase/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/apogex/corbase/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/apogex/corbase/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/apogex/corbase/releases/tag/v1.0.0
