# Corbase

[English](#corbase) | [Русская версия](#corbase-ru)

> **Corbase** *(from Latin **cor** — heart + **base** — local DuckDB database & rolling physiological baselines)* — a local-first Apple Health & endurance training analytics app powered by **DuckDB**, **FastAPI**, **React + ECharts**, **Tauri v2**, and an optional **Gemini AI Analyst**. Runs natively on macOS and Linux as a single local process — no Docker, no database server, no mandatory config files.

## Features

- **Readiness & Recovery**: Pure-physiology Recovery Score (`HRV 45%`, `Resting HR 30%`, `Sleep 25%`, `baseline 50%`) and Training Readiness Gate (`GO` / `CAUTION` / `NO-GO`) watching HRV z-score, elevated RHR, sleeping wrist temperature, respiratory rate, and walking asymmetry.
- **Training Load & Marathon Forecast**: Banister TRIMP impulse, CTL / ATL / TSB, EWMA ACWR, Monotony & Strain, weekly Mon–Sun TRIMP budget, plus Apple VO2Max and Run-VDOT marathon predictions calibrated from an optional reference race.
- **Unified Health Telemetry**: Categorized metrics (`1D`..`1Y` + `ALL`) with rolling baselines, keyboard tree navigation, deduplicated steps/sleep, unified Apple Health Blood Pressure chart, and Overnight Vitals Overview.
- **Daily Journal & Training Plan**: Calendar + customizable tag catalog and daily logs stored as plain JSON files (outside the database), with per-tag privacy locks (`private`), per-day AI visibility toggle, and optional **AES-256-GCM** encrypted `.hmjournal` backups.
- **Gemini AI Analyst**: Compact telemetry + non-private journal context with read-only analytical tools, live model discovery, and streaming replies (`⌘K` / `Ctrl+K`).
- **Desktop UX**: Native macOS `.app` / `.dmg` and Linux Tauri v2 build with `⌘B`/`Ctrl+B` metrics drawer, persistent UI zoom (`⌘+`/`⌘-`/`⌘0`), `⌘T`/`Ctrl+T` instant **EN / RU** switcher, and clean DuckDB `CHECKPOINT` shutdown.

## Installation

Pre-built binaries are published on [GitHub Releases](https://github.com/apogex/corbase/releases).

### macOS (Apple Silicon)
- **DMG installer**: download `Corbase_<version>_aarch64.dmg` and drag **Corbase** to *Applications*. Because the app is not notarized with a paid Apple Developer certificate yet, on first launch choose **Open Anyway** in *System Settings → Privacy & Security*, or run:
  ```bash
  xattr -cr "/Applications/Corbase.app"
  ```
- **Homebrew Cask** (when published via tap, using `packaging/homebrew/corbase.rb`):
  ```bash
  brew install --cask --no-quarantine apogex/tap/corbase
  ```

### Linux (`x86_64`)
- **Arch Linux / Omarchy (AUR)**:
  ```bash
  yay -S corbase-bin   # or paru -S corbase-bin (packaging/aur/PKGBUILD)
  ```
- **Debian / Ubuntu**: install `corbase_<version>_amd64.deb` via `sudo apt install ./corbase_<version>_amd64.deb`.
- **Portable `.AppImage` / `.tar.gz`**: run `Corbase_<version>_amd64.AppImage` or extract `corbase_<version>_linux_x86_64.tar.gz` and launch `./corbase.sh` (automatically sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` and `GTK_USE_PORTAL=1` on Wayland unless already overridden).

## Stack

- **Desktop Shell**: **Tauri v2** (`WKWebView` on macOS, `WebKitGTK` on Linux with `WEBKIT_DISABLE_DMABUF_RENDERER=1` + `GTK_USE_PORTAL=1` support), native OS dialogs & file opener, single-instance lock, and automatic sidecar process-group lifecycle management.
- **Runtime & HTTP Server**: **Python 3.12**, **FastAPI**, **Uvicorn** (`uvicorn[standard]`), and **pydantic-settings** packaged via PyInstaller (`--onedir`) or run directly (`python -m app.server`). Serves `/api/*` and the built `frontend/dist` React SPA with optional per-launch `X-Corbase-Token` local API auth middleware.
- **Embedded Database & Backups**: **DuckDB** (`health.duckdb`) managed via a thread-safe single read-write connection with concurrent read-only cursors (`enable_external_access=false`), precomputed `samples_daily` and `samples_hourly` aggregate tables, and atomic `CHECKPOINT` + stream-copied backups with 14-copy rotation and read-only integrity-checked restore.
- **Ingestion & Analytics Engine**: streaming Apple Health `export.xml` importer (`lxml.etree.iterparse` with XXE neutralization), background HealthSave `.csv`/`.zip` watcher (`~/Downloads`, iCloud Drive / Syncthing), and a sports-science pipeline (`pandas`, `numpy`) computing Banister TRIMP, CTL/ATL/TSB, EWMA ACWR, Recovery Score, Readiness Gate, sleep stages, and VO2Max / Run-VDOT marathon predictions.
- **Local Configs, Journal & Encryption**: **PyYAML** (`athlete.yaml`), JSON Daily Journal and Training Plan stored outside DuckDB with `0600` permissions, optional **AES-256-GCM** encrypted `.hmjournal` export/import (`cryptography`), and OS-native paths (macOS `Application Support`, Linux XDG, or `CORBASE_DATA_DIR` override).
- **AI Analyst (optional)**: Google Gemini (`google-genai`) via unbuffered SSE streaming, live model discovery, compact telemetry + privacy-filtered journal snapshots, and read-only SQL/analytical tools (`BEGIN ... ROLLBACK` + keyword blocklist).
- **Frontend**: **React 19**, **TypeScript 5.7**, **Vite 6**, **Tailwind CSS 4**, **Apache ECharts 5**, `lucide-react` / `@tabler/icons-react`, `react-markdown` + `remark-gfm`, with instant **EN / RU** i18n.
- **Testing**: **pytest**, Node test runner (`frontend/tests/`), Rust unit tests (`cargo test`), and cold-start sidecar smoke tests.

## Requirements

- **Desktop build**: Python **3.12**, Node.js **20+**, Rust toolchain (`cargo` / `rustc`)
- **macOS or Linux** (Web/CLI mode needs only Python 3.12 + Node.js 20+)

## Quickstart

```bash
make install      # create .venv, install Python + npm dependencies
make frontend     # build the web UI into frontend/dist
make run          # start local web server on http://127.0.0.1:8080  (PORT=9000 make run to change)
make tauri-dev    # or launch the native desktop app in dev mode
make tauri-build  # or build sidecar + native macOS (.app / .dmg) / Linux desktop bundles
```

Open **Athlete Settings** in the sidebar to set your age, `max_hr`, sleep/marathon goals, and optional reference race (`athlete.yaml` is created from defaults on first open).

No `.env` is required: the timezone is detected from the OS and all data goes to standard per-user folders. See [.env.example](.env.example) for optional overrides.

### Where your data lives

| | macOS | Linux |
| :--- | :--- | :--- |
| Database, inbox, backups | `~/Library/Application Support/Corbase/` | `~/.local/share/corbase/` (`$XDG_DATA_HOME`) |
| Configs (`ai.json`, `sync.json`, `storage.json`, journal, plan) | `~/Library/Application Support/Corbase/config/` | `~/.config/corbase/` (`$XDG_CONFIG_HOME`) |

> Existing `Health Monitor` data/config folders from earlier builds are automatically migrated to `Corbase` / `corbase` on first launch (only when the new folder does not exist or is empty).

Set `CORBASE_DATA_DIR=/some/path` to keep everything in one custom folder (handy for development or a portable install). Legacy `HEALTH_MONITOR_*` environment variables and `X-HM-Token` headers remain accepted as fallbacks.

## Importing Data

Open **Import & Sync** in the bottom-left sidebar:
- **Supported iPhone apps**: Incremental CSV/ZIP sync and manual upload are built and tested for **HealthSave: Export Health Data** (iOS) using its default CSV export format.
- **Drag & drop / File picker**: Upload Apple Health `export.zip` / `export.xml` (up to 4 GB) or HealthSave `.csv` / `.zip` exports directly in the app. You can enable overwrite-by-window (`30`–`365` days or all history) for XML re-imports.
- **Auto-sync (detected automatically)**:
  - **Downloads folder**: `~/Downloads` is watched — send HealthSave exports via **AirDrop**, **LocalSend**, **Taildrop**, or browser download; matching files (`healthsave*.csv` / `.zip`) are imported and deleted automatically.
  - **Synced folder**: on macOS **iCloud Drive**, on Linux `~/Sync` (**Syncthing**) is used as the sync root; exports dropped into `<Sync Root>/Corbase/Sync Data` are imported automatically. Use another provider (Nextcloud, Dropbox…) via `ICLOUD_ROOT_DIR` + `SYNC_ROOT_LABEL` in `.env`.
  - **Config & notes location**: Choose where to store `athlete.yaml`, `training_plan.json`, `journal.json`, and `journal_tags.json` — locally, in `<Sync Root>/Corbase/Configs`, or any folder inside your home directory (hidden dot-folders are blocked) — with conflict detection and 1-click restore on a new machine. `ai.json`, `sync.json`, and `storage.json` always stay local only.

## Enabling Gemini AI

1. Open the **AI Analyst** drawer (`⌘K` / `Ctrl+K`) → click the gear icon.
2. Paste your Gemini API key (saved locally with `0600` permissions in `ai.json`) and pick which models appear in the chat dropdown.

## Maintenance

```bash
make test                     # backend pytest suite
make tauri-test               # Rust unit tests in src-tauri/
make backup                   # checkpointed copy of health.duckdb into backups/ (last 14 kept)
make backups                  # list backups
make restore FILE=<backup>    # restore a backup (stop the server first; a safety backup is made)
make recompute                # recompute daily_analytics & workout_analytics
make import-xml XML_PATH=...  # import an Apple Health export.xml from the command line
make dev                      # backend with auto-reload on :8000; run `npm run dev` in frontend/
```

Backups can also be created, downloaded, and restored over the API (`/api/backups`).

## Privacy, Security & Limitations

- **Local-only binding**: The server listens on `127.0.0.1` with no built-in user login. Do **not** expose it to the internet or untrusted LANs without an authenticating reverse proxy. When `CORBASE_TOKEN` is set (automatic in the desktop app), every `/api/*` request must carry a matching `X-Corbase-Token` header.
- **Your data stays on disk you control**: the database, configs, and journal live in your user folders (see above), outside the repository. `.env`, exports, and backups are ignored by Git.
- **Cloud boundary**: If Gemini AI is enabled, compact telemetry and **non-private** journal entries (where `Share with AI` is on and tags are not locked) are sent to Google's Gemini API when you chat. Tags marked with a lock (`private`) and days toggled off are never transmitted.
- **Platform notes**: `iCloud Drive` auto-sync relies on macOS keeping files downloaded locally (right-click the `Corbase` folder in Finder → *Keep Downloaded*). Large Apple Health `export.xml` archives (hundreds of MB / GB) take time to stream-import on the first load.
- **Disclaimer**: Informational sports-science tool only — not medical advice.

## License

[MIT License](LICENSE) © 2026 apogex

---

<a id="corbase-ru"></a>
# Corbase (RU)

[English](#corbase) | [Русская версия](#corbase-ru)

> **Corbase** *(от лат. **cor** — сердце + **base** — локальная база DuckDB и скользящие базовые линии / baselines)* — локальное десктоп-приложение для анализа данных Apple Health и тренировок на выносливость: **DuckDB**, **FastAPI**, **React + ECharts**, **Tauri v2** и опциональный **ИИ-аналитик на базе Gemini**. Работает нативно на macOS и Linux одним локальным процессом — без Docker, без сервера БД и без обязательных конфиг-файлов.

## Основные возможности

- **Восстановление и готовность**: чистая физиологическая оценка восстановления (`HRV 45%`, `пульс покоя 30%`, `сон 25%`, норма `50%`) и индикатор готовности **Readiness Gate** (`GO` / `CAUTION` / `NO-GO`) с учётом z-оценки HRV, повышенного пульса покоя, температуры запястья во сне, частоты дыхания и асимметрии походки.
- **Нагрузка и прогноз на марафон**: TRIMP по Банистеру, CTL / ATL / TSB, EWMA ACWR, монотонность и напряжение (Monotony & Strain), недельный бюджет TRIMP (Пн–Вс), а также прогноз марафона по Apple VO2Max и беговому VDOT с калибровкой по эталонному забегу.
- **Вся телеметрия в одном месте**: метрики по категориям (`1Д`..`1Г` и `Всё`) со скользящими базами, навигация по дереву метрик с клавиатуры, дедупликация шагов и сна, объединённый график давления (Blood Pressure) и ночные показатели Vitals.
- **Дневник и план тренировок**: календарь, настраиваемый каталог тегов и записи по дням в обычных JSON-файлах (отдельно от базы), с замком приватности для отдельных тегов, переключателем отправки в ИИ и экспортом/импортом с шифрованием **AES-256-GCM** (`.hmjournal`).
- **ИИ-аналитик (Gemini)**: компактный срез телеметрии + открытые записи дневника, read-only инструменты к БД, автозагрузка доступных моделей и потоковые ответы (`⌘K` / `Ctrl+K`).
- **Десктоп-оболочка**: нативные `.app` / `.dmg` для macOS и сборка под Linux на **Tauri v2**, панель метрик по `⌘B` / `Ctrl+B`, сохраняемый масштаб интерфейса (`⌘+`/`⌘-`/`⌘0`), мгновенная смена языка **EN / RU** (`⌘T` / `Ctrl+T`) и чистое закрытие БД с `CHECKPOINT`.

## Установка

Готовые сборки публикуются в [GitHub Releases](https://github.com/apogex/corbase/releases).

### macOS (Apple Silicon)
- **Образ `.dmg`**: скачайте `Corbase_<версия>_aarch64.dmg` и перетащите **Corbase** в *Программы*. Поскольку сборка не подписана платным сертификатом Apple, при первом запуске откройте *Системные настройки → Конфиденциальность и безопасность → Всё равно открыть* или выполните:
  ```bash
  xattr -cr "/Applications/Corbase.app"
  ```
- **Homebrew Cask** (формула подготовлена в `packaging/homebrew/corbase.rb`):
  ```bash
  brew install --cask --no-quarantine apogex/tap/corbase
  ```

### Linux (`x86_64`)
- **Arch Linux / Omarchy (AUR)**:
  ```bash
  yay -S corbase-bin   # или paru -S corbase-bin (файл в packaging/aur/PKGBUILD)
  ```
- **Debian / Ubuntu**: установите `corbase_<версия>_amd64.deb` командой `sudo apt install ./corbase_<версия>_amd64.deb`.
- **Универсальные `.AppImage` / `.tar.gz`**: запустите `Corbase_<версия>_amd64.AppImage` или распакуйте `corbase_<версия>_linux_x86_64.tar.gz` и запустите `./corbase.sh` (автоматически включает `WEBKIT_DISABLE_DMABUF_RENDERER=1` и `GTK_USE_PORTAL=1` под Wayland, если вы не задали свои значения).

## Стек

- **Нативная оболочка**: **Tauri v2** (`WKWebView` на macOS, `WebKitGTK` на Linux с поддержкой `WEBKIT_DISABLE_DMABUF_RENDERER=1` + `GTK_USE_PORTAL=1`), нативные системные диалоги, single-instance блокировка и гарантированное завершение sidecar-процессов без зомби.
- **Рантайм и HTTP-сервер**: **Python 3.12**, **FastAPI**, **Uvicorn** (`uvicorn[standard]`) и **pydantic-settings**, упакованные в PyInstaller (`--onedir`) или запускаемые напрямую (`python -m app.server`). Одновременно обслуживает `/api/*` и собранную React SPA из `frontend/dist` с защитой локального API через `X-Corbase-Token`.
- **Встроенная БД и бэкапы**: **DuckDB** (`health.duckdb`) через потокобезопасное единое RW-соединение с конкурентными read-only курсорами (`enable_external_access=false`), предрасчитанные таблицы агрегатов `samples_daily` и `samples_hourly`, а также атомарные бэкапы (`CHECKPOINT` + потоковое копирование) с ротацией последних 14 копий и проверкой целостности перед восстановлением.
- **Импорт и аналитический движок**: потоковый импорт Apple Health `export.xml` (`lxml.etree.iterparse` с защитой от XXE), фоновый watcher для HealthSave `.csv`/`.zip` (`~/Downloads`, iCloud Drive / Syncthing) и пайплайн спортивной аналитики (`pandas`, `numpy`): TRIMP по Банистеру, CTL/ATL/TSB, EWMA ACWR, Recovery Score, Readiness Gate, стадии сна и прогнозы марафона по VO2Max / Run-VDOT.
- **Локальные конфиги, дневник и шифрование**: **PyYAML** (`athlete.yaml`), JSON-файлы дневника и плана тренировок вне DuckDB с правами `0600`, опциональный шифрованный экспорт/импорт `.hmjournal` на базе **AES-256-GCM** (`cryptography`) и нативные пути ОС (macOS `Application Support`, Linux XDG или override через `CORBASE_DATA_DIR`).
- **ИИ-аналитик (опционально)**: Google Gemini (`google-genai`) через небуферизованный SSE-стрим, автозагрузка списка моделей, компактный срез телеметрии с фильтрацией приватных записей дневника и read-only SQL/аналитические инструменты (`BEGIN ... ROLLBACK` + блок-лист опасных конструкций).
- **Фронтенд**: **React 19**, **TypeScript 5.7**, **Vite 6**, **Tailwind CSS 4**, **Apache ECharts 5**, `lucide-react` / `@tabler/icons-react`, `react-markdown` + `remark-gfm` со встроенным переключением **EN / RU**.
- **Тестирование**: **pytest**, Node test runner (`frontend/tests/`), Rust unit-тесты (`cargo test`) и cold-start smoke-тест sidecar-бинарника.

## Требования

- **Для сборки десктоп-версии**: Python **3.12**, Node.js **20+**, Rust toolchain (`cargo` / `rustc`)
- **macOS или Linux** (для веб-режима достаточно Python 3.12 + Node.js 20+)

## Быстрый старт

```bash
make install      # создать .venv, поставить зависимости Python и npm
make frontend     # собрать веб-интерфейс в frontend/dist
make run          # запустить веб-сервер на http://127.0.0.1:8080  (PORT=9000 make run — другой порт)
make tauri-dev    # или запустить нативное приложение в dev-режиме
make tauri-build  # или собрать sidecar + нативные бандлы macOS (.app / .dmg) / Linux
```

Откройте **Настройки атлета**, чтобы задать возраст, `HRmax`, цели сна, марафонскую цель и при желании эталонный забег (`athlete.yaml` создаётся автоматически при первом открытии).

Файл `.env` не нужен: часовой пояс определяется из системы, а данные хранятся в стандартных папках пользователя. Необязательные переопределения — в [.env.example](.env.example).

### Где хранятся данные

| | macOS | Linux |
| :--- | :--- | :--- |
| База, inbox, бэкапы | `~/Library/Application Support/Corbase/` | `~/.local/share/corbase/` (`$XDG_DATA_HOME`) |
| Конфиги (`ai.json`, `sync.json`, `storage.json`, дневник, план) | `~/Library/Application Support/Corbase/config/` | `~/.config/corbase/` (`$XDG_CONFIG_HOME`) |

> Прежние папки `Health Monitor` от ранних сборок автоматически переносятся в `Corbase` / `corbase` при первом запуске (если новая папка ещё не создана или пуста).

`CORBASE_DATA_DIR=/путь` складывает всё в одну выбранную папку (удобно для разработки или переносной установки). Прежние переменные `HEALTH_MONITOR_*` и заголовок `X-HM-Token` также сохранены как резервный fallback.

## Импорт данных

Откройте **Импорт и синхронизация** внизу левой панели:
- **Приложения для iPhone**: регулярная CSV/ZIP-синхронизация и загрузка сделаны и проверены под **HealthSave: Export Health Data** (iOS) в его формате CSV по умолчанию.
- **Drag & drop / выбор файла**: загружайте `export.zip` / `export.xml` из Apple Health (до 4 ГБ) или `.csv` / `.zip` из HealthSave прямо в окно приложения. Для XML доступна перезапись выбранного окна (`30`–`365` дней или вся история).
- **Авто-импорт (определяется автоматически)**:
  - **Папка Загрузок**: отслеживается `~/Downloads` — передавайте файлы из HealthSave через **AirDrop**, **LocalSend**, **Taildrop** или браузер; подходящие файлы (`healthsave*.csv` / `.zip`) импортируются и удаляются автоматически.
  - **Папка синхронизации**: на macOS корнем служит **iCloud Drive**, на Linux — `~/Sync` (**Syncthing**); выгрузки в `<Sync Root>/Corbase/Sync Data` подхватываются автоматически. Другой сервис (Nextcloud, Dropbox…) — через `ICLOUD_ROOT_DIR` и `SYNC_ROOT_LABEL` в `.env`.
  - **Где хранить настройки и дневник**: `athlete.yaml`, `training_plan.json`, `journal.json` и `journal_tags.json` можно хранить локально, в `<Sync Root>/Corbase/Configs` или в любой папке внутри домашней директории (скрытые dot-папки заблокированы) — с проверкой конфликтов и восстановлением в 1 клик на новом компьютере. `ai.json`, `sync.json` и `storage.json` всегда остаются только локально.

## Подключение Gemini ИИ

1. Откройте панель **ИИ-аналитик** (`⌘K` / `Ctrl+K`) → нажмите на шестерёнку.
2. Вставьте ключ Gemini API (сохраняется локально с правами `0600` в `ai.json`) и отметьте модели для выпадающего списка в чате.

## Обслуживание

```bash
make test                     # тесты бэкенда
make tauri-test               # Rust unit-тесты в src-tauri/
make backup                   # копия health.duckdb с CHECKPOINT в backups/ (хранятся 14 последних)
make backups                  # список бэкапов
make restore FILE=<бэкап>     # восстановить бэкап (сначала остановите сервер; создаётся страховочная копия)
make recompute                # пересчитать daily_analytics и workout_analytics
make import-xml XML_PATH=...  # импортировать export.xml из командной строки
make dev                      # бэкенд с автоперезагрузкой на :8000; во frontend/ — `npm run dev`
```

Бэкапы также можно создавать, скачивать и восстанавливать через API (`/api/backups`).

## Приватность, безопасность и ограничения

- **Только localhost**: сервер слушает `127.0.0.1`, встроенной авторизации нет. Не открывайте его наружу без обратного прокси с аутентификацией. Когда задан `CORBASE_TOKEN` (в десктоп-версии всегда), каждый запрос к `/api/*` должен содержать совпадающий заголовок `X-Corbase-Token`.
- **Данные на вашем диске**: база, конфиги и дневник лежат в папках пользователя (см. выше), вне репозитория. `.env`, выгрузки и бэкапы исключены из Git.
- **Граница облака**: при использовании Gemini в Google API уходят только агрегированная сводка и открытые записи дневника. Теги с замочком и дни с выключенным «Передавать в ИИ» никогда не отправляются.
- **Ограничения**: авто-синк с iCloud Drive рассчитан на macOS с включённым локальным хранением файлов (правой кнопкой по папке `Corbase` в Finder → *Сохранять загруженным*); первый импорт большого `export.xml` может занять несколько минут.
- **Дисклеймер**: инструмент носит информационный спортивно-аналитический характер и не является медицинской рекомендацией.

## Лицензия

[MIT License](LICENSE) © 2026 apogex
