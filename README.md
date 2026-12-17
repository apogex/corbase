<div align="center">
  <img src="frontend/src/assets/brand-icon.png" alt="Corbase icon" width="84" height="84" />
  <h1>Corbase</h1>
  <p>
    <strong>Local-first recovery, readiness & endurance analytics for Apple Health.</strong><br />
    <em>From Latin <strong>cor</strong> (heart) + <strong>base</strong> (your local DuckDB database and rolling physiological baselines).</em>
  </p>
  <p>
    <a href="https://github.com/apogex/corbase/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/apogex/corbase/ci.yml?branch=main&label=CI" alt="CI" height="20" /></a>&nbsp;<a href="https://github.com/apogex/corbase/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-orange.svg" alt="MIT License" height="20" /></a>&nbsp;<a href="https://github.com/apogex/corbase/releases"><img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-52525b.svg" alt="macOS and Linux" height="20" /></a>
  </p>
  <p>
    <a href="#corbase">English</a> · <a href="#corbase-ru">Русская версия</a> · <a href="#installation">Install</a> · <a href="#screenshots">Screenshots</a>
  </p>
</div>

<a id="corbase"></a>

<p align="center">
  <img src="docs/screenshots/summary.png" alt="Corbase Summary Dashboard" width="680" />
</p>

## Why Corbase?

If you wear an Apple Watch for running, cycling, or endurance training, Apple Health already records years of rich physiology — overnight HRV, resting heart rate, sleep stages, wrist temperature, respiratory rate, workouts, and VO2Max. Yet inspecting that history means squinting at isolated phone charts, or paying monthly subscriptions to upload your personal biometric history to third-party clouds.

**Corbase puts everything on your own desktop in a single local DuckDB database:**
- No Docker, no external database servers, no accounts, and no telemetry leaving your machine.
- Your data stays in plain local files under your OS user folder — and you can optionally sync your athlete profile, training plan, and daily journal through your own **iCloud Drive** or **Syncthing** folder without touching external servers.
- Built-in **Gemini AI Analyst** is completely optional: bring your own API key, decide which journal tags stay private (locked), and ask questions grounded directly in your local numbers.

## What You Get

- **Recovery Score & Readiness Gate**: Transparent physiological weighting (`HRV 45%`, `Resting HR 30%`, `Sleep 25%`, `baseline 50%`) paired with a daily `GO` / `CAUTION` / `NO-GO` gate watching HRV z-score, elevated RHR, wrist temperature spikes, respiratory rate, and walking asymmetry.
- **Training Load & Marathon Predictions**: Banister TRIMP, `CTL` / `ATL` / `TSB`, EWMA `ACWR`, Monotony & Strain, weekly Mon–Sun safe TRIMP budget, and marathon finish predictions from both Apple VO2Max and Run-VDOT calibrated against an optional reference race.
- **Deep Telemetry Explorer**: Full Apple Health catalog across `1D`..`1Y` + `ALL` with rolling personal baselines, deduplicated steps/sleep, unified Blood Pressure charts, and full keyboard tree navigation (`↑` `↓` `←` `→` `Enter`).
- **Multi-Sport Training Plan**: Drag-and-drop weekly workout calendar with automatic Apple Health workout matching (`Done`, `Partial / Over`, `Missed`, `Bonus`).
- **Daily Journal & AES-256-GCM Backups**: Plain JSON logs and custom tag catalog stored outside DuckDB with per-tag privacy locks (`private`), per-day AI sharing toggles, and password-encrypted `.hmjournal` exports.
- **Optional Gemini AI Analyst (`⌘K` / `Ctrl+K`)**: Compact physiological snapshot + read-only DuckDB query tools (`ROLLBACK`-sandboxed) with streaming answers and one-click Obsidian `.md` export.

## Screenshots

<table>
  <tr>
    <td width="50%">
      <strong>Metrics Catalog & Rolling Baselines</strong><br />
      Inspect any metric across <code>1D</code> to <code>ALL</code> against your personal rolling baseline, with full keyboard tree navigation.
      <br /><br />
      <p align="center">
        <img src="docs/screenshots/metrics.png" alt="Corbase Metrics and Rolling Baseline" width="400" />
      </p>
    </td>
    <td width="50%">
      <strong>Multi-Sport Training Plan</strong><br />
      Schedule workouts, monitor weekly TRIMP budget and ACWR, and match planned sessions against real Apple Health workouts.
      <br /><br />
      <p align="center">
        <img src="docs/screenshots/plan.png" alt="Corbase Weekly Training Plan" width="400" />
      </p>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <strong>Gemini AI Analyst Side Panel</strong> — Ask questions grounded in your live readiness, HRV trends, sleep architecture, and non-private journal context:<br /><br />
      <img src="docs/screenshots/ai-analyst.png" alt="Corbase AI Analyst Drawer" width="680" />
    </td>
  </tr>
</table>

<a id="installation"></a>

## Installation

Download pre-built desktop installers from [**GitHub Releases**](https://github.com/apogex/corbase/releases).

### macOS (Apple Silicon `aarch64`)

**Option A — DMG Installer**
1. Download `Corbase_<version>_aarch64.dmg` from [GitHub Releases](https://github.com/apogex/corbase/releases).
2. Open the `.dmg` and drag **Corbase** into **Applications**.
3. **Important — First Launch (macOS Quarantine / Gatekeeper):**
   Corbase is open-source and currently distributed without a paid Apple Developer notarization certificate, so macOS adds a quarantine flag (`com.apple.quarantine`) to downloaded binaries and may say *"Corbase cannot be opened"* or *"Corbase is damaged"*. That just means it is unsigned — you can clear the quarantine flag safely in two ways:
   - **Via Terminal (fastest):**
     ```bash
     xattr -cr "/Applications/Corbase.app"
     ```
   - **Via System Settings:** try opening Corbase once → open **System Settings → Privacy & Security** → scroll down and click **Open Anyway**.

**Option B — Homebrew Cask** *(via [`apogex/homebrew-tap`](https://github.com/apogex/homebrew-tap))*
```bash
brew install --cask apogex/tap/corbase
xattr -cr "/Applications/Corbase.app"
```
> Homebrew 5+ removed `--no-quarantine`, so run `xattr -cr` once after installing an unsigned build (subsequent `brew upgrade --cask corbase` preserves approval).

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
  - **AppImage:** `chmod +x Corbase_<version>_amd64.AppImage && ./Corbase_<version>_amd64.AppImage`
  - **Portable tarball:** extract `corbase_<version>_linux_x86_64.tar.gz` and launch `./corbase.sh`.

> **Wayland / Hyprland note:** On Linux Wayland sessions (including Hyprland / Omarchy), `corbase` and `corbase.sh` automatically enable `GTK_USE_PORTAL=1` for native file dialogs and apply `WEBKIT_DISABLE_DMABUF_RENDERER=1` on NVIDIA GPUs (while keeping hardware acceleration enabled on AMD/Intel Mesa setups; explicit env overrides are always respected).

## Getting Started & Importing Apple Health Data

1. Open **Athlete Settings** (`5`) to fill in your age, max heart rate (`HRmax`), sleep targets, marathon goal, and optional reference race.
2. Open **Import & Sync** (`6`) to load your history:
   - **Initial full history:** On iPhone, go to **Health app → Profile → Export All Health Data** (`export.zip`) and drop the archive right into Corbase.
   - **Ongoing automatic sync:** Corbase works seamlessly with **HealthSave: Export Health Data** (iOS):
     - **Downloads watcher:** Drop `healthsave*.csv` / `.zip` files into `~/Downloads` via AirDrop, LocalSend, or Taildrop — Corbase imports and cleans them up automatically.
     - **Cloud folder watcher:** Drop exports into `<Sync Root>/Corbase/Sync Data` (**iCloud Drive** on macOS, `~/Sync` / **Syncthing** on Linux, or any custom folder configured in Settings).
   - **Syncing settings & journal across machines:** In **Import & Sync → User Configs & Backup Location**, keep `athlete.yaml`, `training_plan.json`, `journal.json`, and `journal_tags.json` in `Corbase/Configs` inside iCloud Drive / Syncthing while keeping `ai.json` (your Gemini key), `sync.json`, and `storage.json` strictly local.

### Where Your Data Lives

| Data | macOS | Linux |
| :--- | :--- | :--- |
| DuckDB database, inbox, backups | `~/Library/Application Support/Corbase/` | `~/.local/share/corbase/` (`$XDG_DATA_HOME`) |
| Local configs (`ai.json`, `sync.json`, `storage.json`, notes) | `~/Library/Application Support/Corbase/config/` | `~/.config/corbase/` (`$XDG_CONFIG_HOME`) |

> Upgrading from an earlier **Health Monitor** build? Corbase automatically migrates `~/Library/Application Support/Health Monitor` (macOS) and `~/.local/share/health-monitor` + `~/.config/health-monitor` (Linux) on first launch when the new `Corbase` / `corbase` folder is empty or does not exist yet. Set `CORBASE_DATA_DIR=/custom/path` to use a portable folder instead (legacy `HEALTH_MONITOR_*` env vars remain supported as fallbacks).

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `⌘K` / `Ctrl+K` | Open or close the AI Analyst drawer |
| `⌘B` / `Ctrl+B` | Jump to Metrics or toggle the Metrics catalog drawer |
| `⌘T` / `Ctrl+T` | Switch language instantaneously (**EN ↔ RU**) |
| `⌘+` / `⌘−` / `⌘0` *(or `Ctrl+` on Linux)* | Zoom UI in / out / reset to 100% |
| `1` – `6` | Switch between Summary, Metrics, Training Plan, Journal, Settings, Sync |
| `↑` `↓` `←` `→` `Enter` *(in Metrics)* | Navigate categories and metrics from the keyboard |

## Privacy & Cloud Boundary

- The local FastAPI sidecar binds exclusively to `127.0.0.1` on an ephemeral port and requires a per-launch cryptographic `X-Corbase-Token` header on `/api/*`.
- If you enable Gemini AI, only a compact physiological summary and **non-private** journal entries (days with *Share with AI* enabled and unlocked tags) are sent to Google's Gemini API during chat. Read-only AI SQL queries run inside a strict keyword blocklist and an explicit `BEGIN ... ROLLBACK` transaction.
- **Disclaimer:** Corbase is an informational sports-science and telemetry tool, not medical advice.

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

Corbase is free, open-source, and has no subscriptions or telemetry. If it helps your training, you can optionally support development via [**GitHub Sponsors**](https://github.com/sponsors/apogex) or [**Ko-fi**](https://ko-fi.com/apogex).

## License

[MIT License](LICENSE) © 2026 apogex

---

<a id="corbase-ru"></a>
# Corbase (RU)

[English](#corbase) | [Русская версия](#corbase-ru)

> **Corbase** *(от лат. **cor** — сердце + **base** — локальная база DuckDB и скользящие базовые показатели / baselines)* — локальное десктоп-приложение для анализа восстановления, готовности и выносливости по данным **Apple Health**. Работает нативно на **macOS** и **Linux** без Docker, облачных аккаунтов и обязательных конфигов.

<p align="center">
  <img src="docs/screenshots/summary.png" alt="Главный экран Corbase" width="680" />
</p>

## Зачем это нужно

Apple Watch отлично собирают физиологию — ночной HRV, пульс покоя, стадии сна, температуру запястья во сне, частоту дыхания, тренировки и VO2Max. Но смотреть всё это удобно на большом экране, а не щурясь в графики на iPhone, и при этом не хочется каждый месяц платить за подписку и отдавать свои медицинские данные в чужое облако.

**Corbase хранит всю историю у вас на диске в одной локальной базе DuckDB:**
- Всё работает локально на вашем компьютере: никаких серверов БД, докер-контейнеров и скрытой телеметрии.
- Профиль, тренировочный план и дневник можно прозрачно синхронизировать между устройствами через ваш собственный **iCloud Drive** или **Syncthing**, не доверяя их сторонним сервисам.
- **Gemini ИИ-аналитик** полностью опционален: вы сами решаете, добавлять ли ключ API и какие теги дневника оставлять приватными под замком.

## Что внутри

- **Оценка восстановления и Readiness Gate**: прозрачная физиологическая модель (`HRV 45%`, `пульс покоя 30%`, `сон 25%`, норма `50%`) и ежедневный светофор готовности `GO` / `CAUTION` / `NO-GO` с учётом z-оценки HRV, повышенного пульса покоя, скачков температуры запястья, дыхания и асимметрии ходьбы.
- **Нагрузка и прогноз на марафон**: TRIMP по Банистеру, `CTL` / `ATL` / `TSB`, EWMA `ACWR`, монотонность и напряжение (Monotony & Strain), безопасный недельный бюджет TRIMP (Пн–Вс) и прогноз времени на марафон по Apple VO2Max и беговому VDOT (с калибровкой по эталонному забегу).
- **Каталог всех метрик**: графики от `1Д` до `Всего` со скользящими персональными базами, дедупликацией шагов и сна, объединённым графиком давления и полной навигацией с клавиатуры (`↑` `↓` `←` `→` `Enter`).
- **План тренировок**: недельный календарь с drag & drop и автоматическим сопоставлением запланированных тренировок с реальными записями Apple Health (`Выполнено`, `Частично / Перебор`, `Пропуск`, `Бонус`).
- **Дневник и шифрованные бэкапы**: записи в обычных JSON-файлах (вне БД), замки приватности на отдельные теги, переключатель отправки в ИИ и экспорт/импорт в формате `.hmjournal` с шифрованием **AES-256-GCM**.
- **ИИ-аналитик на Gemini (`⌘K` / `Ctrl+K`)**: компактный срез телеметрии + read-only SQL-инструменты к DuckDB (`ROLLBACK`-песочница), стриминг ответов и экспорт разборов в Markdown (Obsidian `.md`).

## Скриншоты

<table>
  <tr>
    <td width="50%">
      <strong>Каталог метрик и скользящие базы</strong><br />
      Любая метрика от <code>1Д</code> до <code>Всего</code> на фоне вашей персональной скользящей базы + быстрая навигация стрелками с клавиатуры.
      <br /><br />
      <p align="center">
        <img src="docs/screenshots/metrics.png" alt="График HRV и базовая линия в Corbase" width="400" />
      </p>
    </td>
    <td width="50%">
      <strong>План тренировок на неделю</strong><br />
      Планирование мультиспорт-недели, контроль бюджета TRIMP и ACWR, автоматическая сверка с тренировками из Apple Health.
      <br /><br />
      <p align="center">
        <img src="docs/screenshots/plan.png" alt="Недельный план тренировок в Corbase" width="400" />
      </p>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <strong>Панель ИИ-аналитика (Gemini)</strong> — разборы тренировок и готовности на базе реальных метрик и открытых заметок дневника:<br /><br />
      <img src="docs/screenshots/ai-analyst.png" alt="Панель ИИ-аналитика в Corbase" width="680" />
    </td>
  </tr>
</table>

## Установка

Готовые сборки лежат в разделе [**GitHub Releases**](https://github.com/apogex/corbase/releases).

### macOS (Apple Silicon `aarch64`)

**Способ 1 — Образ `.dmg`**
1. Скачайте `Corbase_<версия>_aarch64.dmg` из [GitHub Releases](https://github.com/apogex/corbase/releases).
2. Откройте `.dmg` и перетащите **Corbase** в папку **Программы** (*Applications*).
3. **Важно — первый запуск и карантин macOS (Gatekeeper):**
   Приложение полностью открытое и пока распространяется без платного сертификата Apple Developer, поэтому macOS автоматически вешает на скачанный файл флаг карантина (`com.apple.quarantine`) и при первом запуске может написать *«Не удаётся открыть Corbase»* или *«Файл повреждён»*. Это стандартная реакция на неподписанные приложения — снять карантин можно одним из двух способов:
   - **Через Терминал (самый быстрый):**
     ```bash
     xattr -cr "/Applications/Corbase.app"
     ```
   - **Через Системные настройки:** попробуйте открыть Corbase один раз → зайдите в **Системные настройки → Конфиденциальность и безопасность** → прокрутите вниз и нажмите **Всё равно открыть**.

**Способ 2 — Homebrew Cask** *(через [`apogex/homebrew-tap`](https://github.com/apogex/homebrew-tap))*
```bash
brew install --cask apogex/tap/corbase
xattr -cr "/Applications/Corbase.app"
```
> Начиная с Homebrew 5 флаг `--no-quarantine` удалён, поэтому после первой установки неподписанной сборки выполните `xattr -cr` (последующие обновления через `brew upgrade --cask corbase` сохраняют разрешение).

---

### Linux (`x86_64`)

- **Arch Linux / Omarchy (`PKGBUILD` / `corbase-bin`):**
  ```bash
  git clone --depth 1 https://github.com/apogex/corbase.git
  cd corbase/packaging/aur && makepkg -sic
  ```
  *(Устанавливает готовый релизный бинарник через [`packaging/aur/PKGBUILD`](packaging/aur/PKGBUILD); публикация `corbase-bin` в AUR для `yay` / `paru` запланирована сразу после возобновления регистрации новых аккаунтов на `aur.archlinux.org`.)*

- **Debian / Ubuntu (`.deb`):**
  Скачайте `corbase_<версия>_amd64.deb` из [GitHub Releases](https://github.com/apogex/corbase/releases) и установите вместе с зависимостями:
  ```bash
  sudo apt install ./corbase_<версия>_amd64.deb
  ```

- **Универсальные `.AppImage` и `.tar.gz`:**
  - **AppImage:** `chmod +x Corbase_<версия>_amd64.AppImage && ./Corbase_<версия>_amd64.AppImage`
  - **Портативный архив:** распакуйте `corbase_<версия>_linux_x86_64.tar.gz` и запустите `./corbase.sh`.

> **Для Wayland / Hyprland (Omarchy):** под Wayland бинарник и скрипт `corbase.sh` автоматически выставляют `GTK_USE_PORTAL=1` для нативного выбора папок через `xdg-desktop-portal` и включают `WEBKIT_DISABLE_DMABUF_RENDERER=1` на GPU NVIDIA (сохраняя аппаратное ускорение на AMD/Intel Mesa; ваши явные переменные окружения всегда имеют приоритет).

## Первые шаги и импорт из Apple Health

1. Откройте **Настройки атлета** (`5`) и задайте возраст, `HRmax`, цели сна, марафонскую цель и при желании эталонный забег.
2. Откройте **Импорт и синхронизация** (`6`):
   - **Вся история сразу:** на iPhone откройте **Здоровье → Профиль → Экспортировать все медданные** (`export.zip`) и перетащите архив в окно Corbase.
   - **Ежедневная автосинхронизация:** протестировано с iOS-приложением **HealthSave: Export Health Data**:
     - **Через Загрузки:** отправляйте `healthsave*.csv` / `.zip` с телефона через AirDrop, LocalSend или Taildrop в `~/Downloads` — Corbase подхватит файл и удалит его после импорта.
     - **Через облачную папку:** сохраняйте выгрузки в `<Sync Root>/Corbase/Sync Data` (**iCloud Drive** на macOS, `~/Sync` / **Syncthing** на Linux или любую выбранную папку).
   - **Синхронизация настроек между Mac и Linux:** в разделе **Хранилище настроек и бэкапов** перенесите `athlete.yaml`, `training_plan.json`, `journal.json` и `journal_tags.json` в `Corbase/Configs` внутри iCloud Drive / Syncthing. Ключ Gemini (`ai.json`), `sync.json` и `storage.json` при этом всегда остаются только локально на каждом устройстве.

### Где хранятся данные

| Данные | macOS | Linux |
| :--- | :--- | :--- |
| База DuckDB, inbox, бэкапы | `~/Library/Application Support/Corbase/` | `~/.local/share/corbase/` (`$XDG_DATA_HOME`) |
| Локальные конфиги (`ai.json`, `sync.json`, `storage.json`, дневник) | `~/Library/Application Support/Corbase/config/` | `~/.config/corbase/` (`$XDG_CONFIG_HOME`) |

> Если вы пользовались более ранней сборкой под названием **Health Monitor**, при первом запуске Corbase автоматически перенесёт прежние папки (`~/Library/Application Support/Health Monitor` на macOS и `~/.local/share/health-monitor` + `~/.config/health-monitor` на Linux), если новая папка ещё не создана или пуста. Для переносной папки можно задать `CORBASE_DATA_DIR=/путь` (старые переменные `HEALTH_MONITOR_*` тоже поддерживаются).

## Горячие клавиши

| Комбинация | Действие |
| :--- | :--- |
| `⌘K` / `Ctrl+K` | Открыть / скрыть панель ИИ-аналитика |
| `⌘B` / `Ctrl+B` | Перейти к метрикам / скрыть панель каталога метрик |
| `⌘T` / `Ctrl+T` | Мгновенно переключить язык (**EN ↔ RU**) |
| `⌘+` / `⌘−` / `⌘0` *(на Linux через `Ctrl`)* | Масштаб интерфейса (увеличить / уменьшить / 100%) |
| `1` – `6` | Переключение между разделами (Сводка, Метрики, План, Дневник, Настройки, Импорт) |
| `↑` `↓` `←` `→` `Enter` *(в разделе Метрики)* | Навигация по дереву категорий и метрик с клавиатуры |

## Приватность и безопасность

- Локальный сервер слушает только `127.0.0.1` на случайном свободном порту и защищает все маршруты `/api/*` одноразовым криптотокеном `X-Corbase-Token`.
- Если вы включили Gemini ИИ, в Google API передаются только компактная сводка показателей и открытые записи дневника. Теги с замочком (`private`) и дни с выключенным «Передавать в ИИ» никогда не покидают компьютер. Read-only SQL-запросы от ИИ проходят проверку блок-листа и оборачиваются в `BEGIN ... ROLLBACK`.
- **Дисклеймер:** приложение носит информационный спортивно-аналитический характер и не является медицинской рекомендацией.

## Сборка из исходников

Нужны **Python 3.12**, **Node.js 20+** и **Rust toolchain** (`cargo` / `rustc`):

```bash
make install      # создать .venv и поставить зависимости Python + npm
make frontend     # собрать React UI в frontend/dist
make test         # запустить тесты бэкенда (pytest)
make tauri-test   # запустить Rust-тесты
make tauri-dev    # запустить десктоп-приложение в dev-режиме
make tauri-build  # собрать PyInstaller sidecar + бандлы macOS (.app / .dmg) или Linux
make run          # или запустить локальный веб-сервер на http://127.0.0.1:8080
```

Необязательные переменные окружения описаны в [`.env.example`](.env.example) (для работы `.env` не требуется).

## Поддержка проекта

Corbase полностью бесплатен, открыт и работает без подписок и телеметрии. Если приложение полезно в тренировках, поддержать разработку можно через [**GitHub Sponsors**](https://github.com/sponsors/apogex) или [**Ko-fi**](https://ko-fi.com/apogex).

## Лицензия

[MIT License](LICENSE) © 2026 apogex
