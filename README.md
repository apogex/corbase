<div align="center">
  <img src="frontend/src/assets/brand-icon.png" alt="Corbase icon" width="84" height="84" />
  <h1>Corbase</h1>
  <p>
    <strong>Local-first recovery, sleep, readiness & endurance analytics for Apple Health.</strong><br />
    <em>From Latin <strong>cor</strong> (heart) + <strong>base</strong> (your local DuckDB database and rolling physiological baselines).</em>
  </p>
  <p>
    <a href="https://github.com/apogex/corbase/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/apogex/corbase/ci.yml?branch=main&label=CI" alt="CI" height="20" /></a>&nbsp;<a href="https://github.com/apogex/corbase/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-AGPLv3-orange.svg" alt="GNU AGPLv3 License" height="20" /></a>&nbsp;<a href="https://github.com/apogex/corbase/releases"><img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-52525b.svg" alt="macOS and Linux" height="20" /></a>
  </p>
  <p>
    <a href="https://corbase.app"><strong>corbase.app</strong></a> · <a href="https://corbase.app/docs/"><strong>Docs</strong></a> · <a href="https://corbase.app/privacy/"><strong>Privacy</strong></a> · <a href="https://apps.apple.com/app/id6850810423"><strong>iOS App</strong></a> · <strong>English</strong> · <a href="README.ru.md">Русский</a> · <a href="#installation">Install</a> · <a href="#screenshots">Screenshots</a> · <a href="CHANGELOG.md">Changelog</a>
  </p>
</div>

<a id="corbase"></a>

<p align="center">
  <img src="docs/screenshots/summary.png" alt="Corbase Summary Dashboard" width="760" />
</p>

## Why Corbase?

If you wear an Apple Watch to track sleep, recovery, running, or endurance training, Apple Health already records years of rich physiology - overnight HRV, resting heart rate, sleep stages, wrist temperature, respiratory rate, workouts, and VO2Max. Yet inspecting that history means squinting at isolated phone charts, or paying monthly subscriptions to upload your personal biometric history to third-party clouds.

**Corbase puts everything on your own desktop in a single local DuckDB database:**
- No Docker, no external database servers, no accounts, and no telemetry leaving your machine.
- Your data stays in plain local files under your OS user folder - and you can optionally sync your athlete profile, training plan, and daily journal through **iCloud Drive** or any custom synced folder without touching external servers.
- Built-in **Multi-Provider AI Analyst (Cloud BYOK & Local Ollama)** is completely optional: connect your own API key (Google Gemini, OpenAI, Anthropic, OpenRouter, or a custom OpenAI-compatible server) or run 100% offline local models via **Ollama** with **Local-Only Lock**, decide which journal tags stay private (locked), and ask questions grounded directly in your local numbers.

## What You Get

- **Smart Dashboards, Quiet Precision UI & Refreshed Icon**: 4 built-in presets (`Health & Sleep`, `Active Fitness`, `Running & Endurance`, `Pro Lab`), up to 5 customizable Summary tabs (`[` / `]` switching, drag-and-drop cards, reset to default), redesigned 16-card 4-zone anatomy with unified status badges, and a calm 90/8/2 Quiet Precision visual system (`docs/DESIGN_SYSTEM.md`).
- **Recovery Score, Readiness Gate & Cycle-Aware Baselines**: Transparent physiological weighting (`HRV 45%`, `Resting HR 30%`, `Sleep 25%`, `baseline 50%`) paired with a daily `GO` / `CAUTION` / `NO-GO` gate watching HRV z-score, elevated RHR, wrist temperature spikes (with Cycle Tracking luteal-phase awareness), respiratory rate, and walking asymmetry.
- **Sleep Rhythm & Sleep Debt**: Dedicated Gantt timeline for sleep stages (`Deep`, `Core`, `REM`, `Awake`) or sleep windows, daytime naps factored into cumulative sleep debt (without skewing morning readiness or overnight sleep architecture scores), live sleep goal slider (`5h-11h` with NSF/AASM guidance zones), bedtime consistency (`SD`), weekday vs weekend social jetlag, and side-by-side night inspector.
- **Training Load & Expandable Running Race Goals (`5K`..`Marathon` & Custom)**: Banister TRIMP, `CTL` / `ATL` / `TSB`, EWMA `ACWR`, Monotony & Strain, weekly Mon-Sun safe TRIMP budget, Run-VDOT predictions for `5K`, `10K`, `Half Marathon`, `Marathon`, and custom distances up to 42.2 km, plus Event Readiness & Countdown for ultra (`> 42.2 km`) and custom endurance targets.
- **Display Units (`Metric` / `Imperial` / `Custom`) & Smart Y-Axis Scales**: Instant client-side unit conversion across 25 convertible metrics, Summary KPIs, workouts, training plan, settings, AI context, and Obsidian exports (with inverted running pace Y-axis), plus physiological Y-axis bounds across all 77 catalog metrics with non-destructive outlier badges.
- **Deep Telemetry Explorer & Multi-Sport Training Plan**: Full Apple Health catalog across `1D`..`1Y` + `ALL` with rolling personal baselines, deduplicated steps/sleep, unified Blood Pressure charts, keyboard tree navigation (`↑` `↓` `←` `→` `Enter`), and a drag-and-drop weekly workout calendar matched against real workouts (`Done`, `Partial / Over`, `Missed`, `Bonus`).
- **Daily Journal, `corbase-*.zip` Ingest & Encrypted Backups**: Plain JSON logs outside DuckDB with per-tag privacy locks (`private`), Markdown notes (`⌘N` / `Ctrl+N`), native `corbase-*.zip` sync archive ingestion (plus `export.zip`), and unified full **AES-256-GCM** encrypted `.corbase` snapshots (DuckDB + all configs, password required; backward-compatible restore for legacy `.zip`, `.duckdb`, and `.corbase-journal` journal archives).
- **Optional Multi-Provider AI Analyst (`⌘K` / `Ctrl+K`) & Signed Notarized Builds**: Cloud BYOK (`Google Gemini`, `OpenAI`, `Anthropic`, `OpenRouter`, `Custom OpenAI-compatible`) or offline local **Ollama** with **Local-Only Lock**, hardware advisor, and one-click recommended model download/deletion; API keys stored in OS Keychain / `libsecret` (`secrets.json` `0o600` fallback, excluded from backups); compact physiological snapshot + read-only DuckDB query tools (`BEGIN TRANSACTION READ ONLY ... ROLLBACK`), smart customizable quick prompts, streaming answers, Obsidian `.md` export, guided first-run onboarding, manual signed in-app updates and **Third-Party Licenses** viewer in **App Settings → About**, and Developer ID signed + Apple notarized macOS releases.

> Full setup guides, sports-science formulas, and privacy details live at [**corbase.app/docs**](https://corbase.app/docs/) ([Methodology](https://corbase.app/docs/methodology/), [Import & Sync](https://corbase.app/docs/import-and-sync/), [AI & Privacy](https://corbase.app/docs/ai-and-privacy/)).

## Screenshots

<table>
  <tr>
    <td width="50%">
      <strong>Sleep Rhythm & Sleep Debt</strong><br />
      Inspect overnight sleep stages on a Gantt timeline, adjust your live sleep goal, and track sleep debt, bedtime consistency, and social jetlag.
      <br /><br />
      <p align="center">
        <img src="docs/screenshots/sleep-rhythm.png" alt="Corbase Sleep Rhythm and Sleep Debt" width="420" />
      </p>
    </td>
    <td width="50%">
      <strong>Metrics Catalog & Rolling Baselines</strong><br />
      Inspect any metric across <code>1D</code> to <code>ALL</code> against your personal rolling baseline, with full keyboard tree navigation.
      <br /><br />
      <p align="center">
        <img src="docs/screenshots/metrics.png" alt="Corbase Metrics and Rolling Baseline" width="420" />
      </p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Multi-Sport Training Plan</strong><br />
      Schedule workouts, monitor weekly TRIMP budget and ACWR, and match planned sessions against real Apple Health workouts.
      <br /><br />
      <p align="center">
        <img src="docs/screenshots/plan.png" alt="Corbase Weekly Training Plan" width="420" />
      </p>
    </td>
    <td width="50%">
      <strong>Daily Journal & Calendar</strong><br />
      Log daily habits, symptoms, and Markdown notes with per-tag privacy locks and a color-coded monthly calendar.
      <br /><br />
      <p align="center">
        <img src="docs/screenshots/journal.png" alt="Corbase Daily Journal and Calendar" width="420" />
      </p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Import & Sync & Corbase Sync QR</strong><br />
      Auto-import <code>corbase-*.zip</code> via iCloud Drive, custom folder, or Downloads, scan the local QR code for Corbase Sync on iPhone, or drop Apple Health <code>export.zip</code> manually.
      <br /><br />
      <p align="center">
        <img src="docs/screenshots/sync.png" alt="Corbase Import and Sync with Corbase Sync QR" width="420" />
      </p>
    </td>
    <td width="50%">
      <strong>Athlete Settings (Basic & Expert)</strong><br />
      Configure heart rate, daily sleep and step goals, race targets, and advanced analytics thresholds in <code>config/athlete.json</code>.
      <br /><br />
      <p align="center">
        <img src="docs/screenshots/settings.png" alt="Corbase Athlete Settings" width="420" />
      </p>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <strong>AI Analyst Side Panel (Cloud BYOK & Local Ollama)</strong> - Ask questions grounded in your live readiness, HRV trends, sleep architecture, and non-private journal context:<br /><br />
      <img src="docs/screenshots/ai-analyst.png" alt="Corbase AI Analyst Drawer" width="680" />
    </td>
  </tr>
</table>

<a id="installation"></a>

## Installation

Download pre-built desktop installers from [**GitHub Releases**](https://github.com/apogex/corbase/releases) (see [**CHANGELOG.md**](CHANGELOG.md) for release notes).

### macOS (Apple Silicon)

Official macOS builds are **code-signed with Developer ID and notarized by Apple** - no Gatekeeper workarounds required.

**Option A - DMG Installer**
1. Download `Corbase_<version>.dmg` from [GitHub Releases](https://github.com/apogex/corbase/releases).
2. Open the `.dmg`, drag **Corbase** into **Applications**, and launch it normally.

**Option B - Homebrew Cask** *(via [`apogex/homebrew-tap`](https://github.com/apogex/homebrew-tap))*
```bash
brew install --cask apogex/tap/corbase
```
> Upgrading from an unsigned `v1.1.x` build? macOS may prompt you once to re-allow folder access (`Downloads` / `iCloud Drive`) because the app now uses a Developer ID signature.

---

### Linux (`x86_64`)

- **Arch Linux / Omarchy (`PKGBUILD` / `corbase-bin`):**
  ```bash
  git clone --depth 1 https://github.com/apogex/corbase.git
  cd corbase/packaging/aur && makepkg -sic
  ```
  *(Installs the pre-built release binary via [`packaging/aur/PKGBUILD`](packaging/aur/PKGBUILD); publishing `corbase-bin` to AUR for `yay` / `paru` is queued pending `aur.archlinux.org` reopening new account registrations.)*

- **Debian / Ubuntu (`.deb`):**
  Download `corbase_<version>_amd64.deb` from [GitHub Releases](https://github.com/apogex/corbase/releases) and install with dependencies:
  ```bash
  sudo apt install ./corbase_<version>_amd64.deb
  ```

- **Universal `.AppImage` or `.tar.gz`:**
  - **AppImage:** `chmod +x Corbase_<version>_amd64.AppImage && ./Corbase_<version>_amd64.AppImage` *(includes `.zsync` metadata for **AppImageUpdate**)*
  - **Portable tarball:** extract `corbase_<version>_linux_x86_64.tar.gz` and launch `./corbase.sh`.

> **Wayland / Hyprland note:** On Linux Wayland sessions (including Hyprland / Omarchy), `corbase` and `corbase.sh` automatically enable `GTK_USE_PORTAL=1` for native file dialogs and apply `WEBKIT_DISABLE_DMABUF_RENDERER=1` on NVIDIA GPUs (while keeping hardware acceleration enabled on AMD/Intel Mesa setups; explicit env overrides are always respected).

## Getting Started & Importing Apple Health Data

1. On first launch, the **Onboarding Wizard** walks you through language, athlete basics (including runner / non-runner mode), AI reply style, config storage, and importing your first Apple Health export. You can adjust preferences later in **App Settings** (`⌘,` / `Ctrl+,` or the gear icon) and **Athlete Settings** (`6`, split into Basic and Advanced sections).
2. Open **Import & Sync** (`7`) to load your history from iPhone (includes a built-in App Store QR code for **Corbase Sync**):

### iPhone Export Options

| Method | Best for | Price | Pros / Cons |
| :--- | :--- | :--- | :--- |
| **[Corbase Sync](https://apps.apple.com/app/id6850810423)** | Native one-tap & automated sync directly to iCloud Drive, `~/Downloads`, or a custom folder | Free (`Apache-2.0`) | **Pros:** minimalist native HealthKit exporter built for Corbase (`corbase-*.zip`), Apple Shortcuts support, zero network requests or tracking. |
| **Apple Health `export.zip`** *(built-in Health app)* | One-time full historical import (all years & workouts) | Free | **Pros:** complete raw archive, zero third-party apps.<br>**Cons:** manual export, large `.zip` file over multiple years. |

- **Initial full history:** On iPhone, go to **Health app → Profile → Export All Health Data** (`export.zip`) and drop the archive right into Corbase.
- **Ongoing automatic sync:** Use **[Corbase Sync](https://apps.apple.com/app/id6850810423)** on iPhone:
  - **iCloud Drive / Custom folder:** Export `corbase-*.zip` directly into iCloud Drive or any folder you choose on your computer.
  - **Downloads watcher:** Send `corbase-*.zip` files into `~/Downloads` - Corbase imports and moves them to Trash automatically.
- **Syncing settings & journal across machines:** In **Import & Sync → User Configs & Backup Location**, keep `athlete.json`, `preferences.json`, `training_plan.json`, `journal.json`, and `journal_tags.json` in `Corbase/Configs` inside iCloud Drive or any custom folder you choose while keeping `device.json` and `desktop.json` strictly local. AI API keys are stored in your OS Keychain (macOS) or `libsecret` (Linux), with a local `secrets.json` (`0o600`) fallback when unavailable, and are strictly local and excluded from backup archives.

### Where Your Data Lives

| Data | macOS | Linux |
| :--- | :--- | :--- |
| DuckDB database, inbox, backups | `~/Library/Application Support/Corbase/` | `~/.local/share/corbase/` (`$XDG_DATA_HOME`) |
| Local configs (`device.json`, `desktop.json`, `secrets.json`, and synced files when local) | `~/Library/Application Support/Corbase/config/` | `~/.config/corbase/` (`$XDG_CONFIG_HOME`) |

> Set `CORBASE_DATA_DIR=/custom/path` to use a portable data folder.

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `⌘K` / `Ctrl+K` | Open or close the AI Analyst drawer |
| `⌘B` / `Ctrl+B` | Jump to Metrics or toggle the Metrics catalog drawer |
| `⌘,` / `Ctrl+,` | Open **App Settings** (Interface, Folders & Data, Keyboard Shortcuts, About & Updates) |
| `?` | Open the **Keyboard Shortcuts** cheat sheet |
| `⌘T` / `Ctrl+T` | Switch language instantaneously (**EN ↔ RU**) *(or choose in **App Settings → Interface**)* |
| `⌘⇧L` / `Ctrl+Shift+L` | Switch theme (**Dark ↔ Light**) *(or `System | Light | Dark` in **App Settings → Interface**)* |
| `⌘+` / `⌘-` / `⌘0` *(or `Ctrl+` on Linux)* | Zoom UI in / out / reset to 100% |
| `1`-`7` | Switch between Summary, Metrics, Training Plan, Journal, Sleep Rhythm, Athlete Settings, Sync |
| `⌘E` / `Ctrl+E` *(in Summary)* | Toggle dashboard edit layout mode |
| `[` `]` *(in Summary)* | Switch between Summary dashboard tabs |
| `↑` `↓` `←` `→` `Enter` *(in Metrics)* | Navigate categories and metrics from the keyboard |
| `/` *(in Metrics)* | Focus the Metrics search box |
| `D` `W` `M` `Y` `A` / `[` `]` *(in Metrics)* | Switch chart timeframe (`1D`, `1W`, `1M -> 3M -> 6M` on `M`, `1Y`, `ALL`) or step shorter / longer |
| `I` *(in Metrics)* | Toggle metric description & methodology popover |
| `⌘N` / `Ctrl+N` *(in Journal)* | Open notes editor for selected day |
| `⌘B` / `⌘I` *(in Journal Notes modal)* | Bold / Italic Markdown formatting |

## Privacy & Cloud Boundary

- The local FastAPI sidecar binds exclusively to `127.0.0.1` on an ephemeral port and requires a per-launch cryptographic `X-Corbase-Token` header on `/api/*`.
- If you enable a cloud BYOK AI provider (`Google Gemini`, `OpenAI`, `Anthropic`, `OpenRouter`, or a custom OpenAI-compatible server), a compact health snapshot, chat messages, **non-private** journal entries (days with *Share with AI* enabled and unlocked tags), and read-only tool results are sent over HTTPS directly to the selected provider under its own privacy policy. Through the read-only SQL tool (`run_readonly_sql`), the model can query any analytical table/metric in your local DuckDB database (private journal tags and unshared days are excluded). Queries run inside a strict keyword blocklist and an explicit `BEGIN TRANSACTION READ ONLY ... ROLLBACK` transaction.
- Local **Ollama** models run 100% locally on this machine with no external network requests (except Ollama `:cloud` models and optional unencrypted `http://` LAN servers). Enable **Local-Only Lock** in AI settings to block all external cloud requests.
- Custom and local AI endpoint URLs are validated with SSRF and DNS-pinning protection (`url_guard.py`). AI API keys are stored in your OS Keychain (macOS) or `libsecret` (Linux), with a local `secrets.json` (`0o600`) fallback when unavailable, and are always excluded from `.corbase` backup archives.
- Note that free tiers - including **Google AI Studio Free Tier**, free **OpenRouter** routes, and other free tiers - may use submitted data to train or improve models.
- Full details: [**Privacy Policy**](https://corbase.app/privacy/) · [**Security Policy**](SECURITY.md).
- **Disclaimer:** Corbase is an informational sports-science and wellness telemetry tool, not a medical device and not medical advice, diagnosis, or treatment. Cycle-Aware Baselines must not be used for contraception or fertility planning.
- **Trademarks:** Corbase is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Apple Inc., Google LLC, OpenAI, Anthropic, OpenRouter, Ollama, or other trademark holders. Apple Health, Apple Watch, iCloud, Gemini, OpenAI, Anthropic, Claude, OpenRouter, and Ollama are trademarks of their respective owners.

## Building from Source

Requires **Python 3.12**, **Node.js 20+**, and the **Rust toolchain** (`cargo` / `rustc`):

```bash
make install      # create .venv and install Python + npm dependencies
make frontend     # build React UI into frontend/dist
make test         # run backend pytest suite
make tauri-test   # run Rust unit tests
make tauri-dev    # launch native desktop app in dev mode
make tauri-build  # build PyInstaller sidecar + macOS (.app / .dmg) or Linux bundles
make run          # alternatively run standalone local web server on http://127.0.0.1:8080
```

See [`.env.example`](.env.example) for optional overrides (no `.env` file is required).

## Support

Corbase is free, open-source (GNU AGPLv3), and has no subscriptions or telemetry. If it helps your training, you can optionally make a voluntary donation to support development via [**GitHub Sponsors**](https://github.com/sponsors/apogex) or [**Ko-fi**](https://ko-fi.com/apogex) - donations carry no goods, services, or guaranteed timelines/features in return, and help cover ongoing Apple Developer program renewals and future platform builds (including Linux and Windows).

## License

[GNU AGPLv3](LICENSE) © 2026 apogex
