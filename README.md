# Health Monitor

[English](#health-monitor) | [Русская версия](#health-monitor-ru)

Local-first Apple Health & endurance training analytics dashboard powered by **DuckDB**, **FastAPI**, **React + ECharts**, and an optional **Gemini AI Analyst**. Runs natively on macOS and Linux as a single local process — no Docker, no database server, no mandatory config files.

## Features

- **Readiness & Recovery**: Pure-physiology Recovery Score (`HRV 45%`, `Resting HR 30%`, `Sleep 25%`, `baseline 50%`) and Training Readiness Gate (`GO` / `CAUTION` / `NO-GO`) watching HRV z-score, elevated RHR, sleeping wrist temperature, respiratory rate, and walking asymmetry.
- **Training Load & Marathon Forecast**: Banister TRIMP impulse, CTL / ATL / TSB, EWMA ACWR, Monotony & Strain, weekly Mon–Sun TRIMP budget, plus Apple VO2Max and Run-VDOT marathon predictions calibrated from an optional reference race.
- **Unified Health Telemetry**: Categorized metrics (`1D`..`1Y` + `ALL`) with rolling baselines, deduplicated steps/sleep, unified Apple Health Blood Pressure chart, and Overnight Vitals Overview.
- **Daily Journal & Training Plan**: Calendar + customizable tag catalog and daily logs stored as plain JSON files (outside the database), with per-tag privacy locks (`private`), per-day AI visibility toggle, and optional **AES-256-GCM** encrypted `.hmjournal` backups.
- **Gemini AI Analyst**: Compact telemetry + non-private journal context with read-only analytical tools, live model discovery, and streaming replies (`⌘K` / `Ctrl+K`).
- **Bilingual UI**: Instant **EN / RU** switcher.

## Stack

- **Database**: embedded **DuckDB** — a single `health.duckdb` file.
- **Server**: **FastAPI + Uvicorn** in one process: XML/HealthSave ingestion, analytics pipeline, journal storage, Gemini SSE proxy, and serving the built web UI.
- **Web UI**: React + TypeScript + Tailwind CSS + Apache ECharts (built into `frontend/dist`).

## Requirements

- Python **3.12**
- Node.js **20+** (only to build the web UI)
- macOS or Linux

## Quickstart

```bash
make install    # create .venv, install Python + npm dependencies
make frontend   # build the web UI into frontend/dist
make run        # start on http://127.0.0.1:8080  (PORT=9000 make run to change)
```

Open `http://127.0.0.1:8080`, then **Athlete Settings** in the sidebar to set your age, `max_hr`, sleep/marathon goals, and optional reference race (`athlete.yaml` is created from defaults on first open).

No `.env` is required: the timezone is detected from the OS and all data goes to standard per-user folders. See [.env.example](.env.example) for optional overrides.

### Where your data lives

| | macOS | Linux |
| :--- | :--- | :--- |
| Database, inbox, backups | `~/Library/Application Support/Health Monitor/` | `~/.local/share/health-monitor/` (`$XDG_DATA_HOME`) |
| Configs (`ai.json`, `sync.json`, `storage.json`, journal, plan) | `~/Library/Application Support/Health Monitor/config/` | `~/.config/health-monitor/` (`$XDG_CONFIG_HOME`) |

Set `HEALTH_MONITOR_DATA_DIR=/some/path` to keep everything in one custom folder (handy for development or a portable install).

## Importing Data

Open **Import & Sync** in the bottom-left sidebar:
- **Supported iPhone apps**: Incremental CSV/ZIP sync and manual upload are built and tested for **HealthSave: Export Health Data** (iOS) using its default CSV export format.
- **Drag & drop / File picker**: Upload Apple Health `export.zip` / `export.xml` (up to 4 GB) or HealthSave `.csv` / `.zip` exports directly in the browser. You can enable overwrite-by-window (`30`–`365` days or all history) for XML re-imports.
- **Auto-sync (detected automatically)**:
  - **Downloads folder**: `~/Downloads` is watched — send HealthSave exports via **AirDrop**, **LocalSend**, **Taildrop**, or browser download; matching files (`healthsave*.csv` / `.zip`) are imported and deleted automatically.
  - **Synced folder**: on macOS **iCloud Drive**, on Linux `~/Sync` (**Syncthing**) is used as the sync root; exports dropped into `<Sync Root>/Health Monitor/Sync Data` are imported automatically. Use another provider (Nextcloud, Dropbox…) via `ICLOUD_ROOT_DIR` + `SYNC_ROOT_LABEL` in `.env`.
  - **Config & notes location**: Choose where to store `athlete.yaml`, `training_plan.json`, `journal.json`, and `journal_tags.json` — locally, in `<Sync Root>/Health Monitor/Configs`, or any folder inside your home directory (hidden dot-folders are blocked) — with conflict detection and 1-click restore on a new machine. `ai.json`, `sync.json`, and `storage.json` always stay local only.

## Enabling Gemini AI

1. Open the **AI Analyst** drawer (`⌘K` / `Ctrl+K`) → click the gear icon.
2. Paste your Gemini API key (saved locally with `0600` permissions in `ai.json`) and pick which models appear in the chat dropdown.

## Maintenance

```bash
make test                     # backend pytest suite
make backup                   # checkpointed copy of health.duckdb into backups/ (last 14 kept)
make backups                  # list backups
make restore FILE=<backup>    # restore a backup (stop the server first; a safety backup is made)
make recompute                # recompute daily_analytics & workout_analytics
make import-xml XML_PATH=...  # import an Apple Health export.xml from the command line
make dev                      # backend with auto-reload on :8000; run `npm run dev` in frontend/
```

Backups can also be created, downloaded, and restored over the API (`/api/backups`).

### Migrating from the old Docker / TimescaleDB version

With the old `db` container still running, import everything (configs from `./config` + the database, read-only) into the new native location:

```bash
make migrate-native ARGS="--from-postgres --dry-run"   # preview
make migrate-native ARGS="--from-postgres"
```

Existing target files are never overwritten unless you pass `--overwrite` (the previous database is backed up first). See [scripts/migrate_to_native_paths.py](scripts/migrate_to_native_paths.py).

## Privacy, Security & Limitations

- **Local-only binding**: The server listens on `127.0.0.1` with no built-in user login. Do **not** expose it to the internet or untrusted LANs without an authenticating reverse proxy. When `HEALTH_MONITOR_TOKEN` is set, every `/api/*` request must carry a matching `X-HM-Token` header.
- **Your data stays on disk you control**: the database, configs, and journal live in your user folders (see above), outside the repository. `.env`, exports, and backups are ignored by Git.
- **Cloud boundary**: If Gemini AI is enabled, compact telemetry and **non-private** journal entries (where `Share with AI` is on and tags are not locked) are sent to Google's Gemini API when you chat. Tags marked with a lock (`private`) and days toggled off are never transmitted.
- **Platform notes**: `iCloud Drive` auto-sync relies on macOS keeping files downloaded locally. Large Apple Health `export.xml` archives (hundreds of MB / GB) take time to stream-import on the first load.
- **Disclaimer**: Informational sports-science tool only — not medical advice.

---

<a id="health-monitor-ru"></a>
# Health Monitor (RU)

[English](#health-monitor) | [Русская версия](#health-monitor-ru)

Локальная аналитическая платформа для данных Apple Health и тренировок на выносливость: **DuckDB**, **FastAPI**, **React + ECharts** и опциональный **ИИ-аналитик на базе Gemini**. Работает нативно на macOS и Linux одним локальным процессом — без Docker, без сервера БД и без обязательных конфиг-файлов.

## Основные возможности

- **Восстановление и готовность**: чистая физиологическая оценка восстановления (`HRV 45%`, `пульс покоя 30%`, `сон 25%`, норма `50%`) и индикатор готовности **Readiness Gate** (`GO` / `CAUTION` / `NO-GO`) с учётом z-оценки HRV, повышенного пульса покоя, температуры запястья во сне, частоты дыхания и асимметрии походки.
- **Нагрузка и прогноз на марафон**: TRIMP по Банистеру, CTL / ATL / TSB, EWMA ACWR, монотонность и напряжение (Monotony & Strain), недельный бюджет TRIMP (Пн–Вс), а также прогноз марафона по Apple VO2Max и беговому VDOT с калибровкой по эталонному забегу.
- **Вся телеметрия в одном месте**: метрики по категориям (`1Д`..`1Г` и `Всё`) со скользящими базами, дедупликация шагов и сна, объединённый график давления (Blood Pressure) и ночные показатели Vitals.
- **Дневник и план тренировок**: календарь, настраиваемый каталог тегов и записи по дням в обычных JSON-файлах (отдельно от базы), с замком приватности для отдельных тегов, переключателем отправки в ИИ и экспортом/импортом с шифрованием **AES-256-GCM** (`.hmjournal`).
- **ИИ-аналитик (Gemini)**: компактный срез телеметрии + открытые записи дневника, read-only инструменты к БД, автозагрузка доступных моделей и потоковые ответы (`⌘K` / `Ctrl+K`).
- **Два языка**: мгновенное переключение **EN / RU**.

## Стек

- **База данных**: встроенная **DuckDB** — один файл `health.duckdb`.
- **Сервер**: **FastAPI + Uvicorn** в одном процессе: импорт XML/HealthSave, аналитический движок, хранилище дневника, SSE-прокси для Gemini и раздача собранного веб-интерфейса.
- **Веб-интерфейс**: React + TypeScript + Tailwind CSS + Apache ECharts (собирается в `frontend/dist`).

## Требования

- Python **3.12**
- Node.js **20+** (только для сборки веб-интерфейса)
- macOS или Linux

## Быстрый старт

```bash
make install    # создать .venv, поставить зависимости Python и npm
make frontend   # собрать веб-интерфейс в frontend/dist
make run        # запустить на http://127.0.0.1:8080  (PORT=9000 make run — другой порт)
```

Откройте `http://127.0.0.1:8080` и перейдите в **Настройки атлета**, чтобы задать возраст, `HRmax`, цели сна, марафонскую цель и при желании эталонный забег (`athlete.yaml` создаётся автоматически при первом открытии).

Файл `.env` не нужен: часовой пояс определяется из системы, а данные хранятся в стандартных папках пользователя. Необязательные переопределения — в [.env.example](.env.example).

### Где хранятся данные

| | macOS | Linux |
| :--- | :--- | :--- |
| База, inbox, бэкапы | `~/Library/Application Support/Health Monitor/` | `~/.local/share/health-monitor/` (`$XDG_DATA_HOME`) |
| Конфиги (`ai.json`, `sync.json`, `storage.json`, дневник, план) | `~/Library/Application Support/Health Monitor/config/` | `~/.config/health-monitor/` (`$XDG_CONFIG_HOME`) |

`HEALTH_MONITOR_DATA_DIR=/путь` складывает всё в одну выбранную папку (удобно для разработки или переносной установки).

## Импорт данных

Откройте **Импорт и синхронизация** внизу левой панели:
- **Приложения для iPhone**: регулярная CSV/ZIP-синхронизация и загрузка сделаны и проверены под **HealthSave: Export Health Data** (iOS) в его формате CSV по умолчанию.
- **Drag & drop / выбор файла**: загружайте `export.zip` / `export.xml` из Apple Health (до 4 ГБ) или `.csv` / `.zip` из HealthSave прямо через браузер. Для XML доступна перезапись выбранного окна (`30`–`365` дней или вся история).
- **Авто-импорт (определяется автоматически)**:
  - **Папка Загрузок**: отслеживается `~/Downloads` — передавайте файлы из HealthSave через **AirDrop**, **LocalSend**, **Taildrop** или браузер; подходящие файлы (`healthsave*.csv` / `.zip`) импортируются и удаляются автоматически.
  - **Папка синхронизации**: на macOS корнем служит **iCloud Drive**, на Linux — `~/Sync` (**Syncthing**); выгрузки в `<Sync Root>/Health Monitor/Sync Data` подхватываются автоматически. Другой сервис (Nextcloud, Dropbox…) — через `ICLOUD_ROOT_DIR` и `SYNC_ROOT_LABEL` в `.env`.
  - **Где хранить настройки и дневник**: `athlete.yaml`, `training_plan.json`, `journal.json` и `journal_tags.json` можно хранить локально, в `<Sync Root>/Health Monitor/Configs` или в любой папке внутри домашней директории (скрытые dot-папки заблокированы) — с проверкой конфликтов и восстановлением в 1 клик на новом компьютере. `ai.json`, `sync.json` и `storage.json` всегда остаются только локально.

## Подключение Gemini ИИ

1. Откройте панель **ИИ-аналитик** (`⌘K` / `Ctrl+K`) → нажмите на шестерёнку.
2. Вставьте ключ Gemini API (сохраняется локально с правами `0600` в `ai.json`) и отметьте модели для выпадающего списка в чате.

## Обслуживание

```bash
make test                     # тесты бэкенда
make backup                   # копия health.duckdb с CHECKPOINT в backups/ (хранятся 14 последних)
make backups                  # список бэкапов
make restore FILE=<бэкап>     # восстановить бэкап (сначала остановите сервер; создаётся страховочная копия)
make recompute                # пересчитать daily_analytics и workout_analytics
make import-xml XML_PATH=...  # импортировать export.xml из командной строки
make dev                      # бэкенд с автоперезагрузкой на :8000; во frontend/ — `npm run dev`
```

Бэкапы также можно создавать, скачивать и восстанавливать через API (`/api/backups`).

### Переход со старой Docker / TimescaleDB версии

Пока старый контейнер `db` запущен, перенесите всё (конфиги из `./config` и базу, только чтение) в новое место:

```bash
make migrate-native ARGS="--from-postgres --dry-run"   # предпросмотр
make migrate-native ARGS="--from-postgres"
```

Существующие файлы не перезаписываются без `--overwrite` (при этом прежняя база сначала сохраняется в бэкап). Подробнее — [scripts/migrate_to_native_paths.py](scripts/migrate_to_native_paths.py).

## Приватность, безопасность и ограничения

- **Только localhost**: сервер слушает `127.0.0.1`, встроенной авторизации нет. Не открывайте его наружу без обратного прокси с аутентификацией. Если задан `HEALTH_MONITOR_TOKEN`, каждый запрос к `/api/*` должен содержать совпадающий заголовок `X-HM-Token`.
- **Данные на вашем диске**: база, конфиги и дневник лежат в папках пользователя (см. выше), вне репозитория. `.env`, выгрузки и бэкапы исключены из Git.
- **Граница облака**: при использовании Gemini в Google API уходят только агрегированная сводка и открытые записи дневника. Теги с замочком и дни с выключенным «Передавать в ИИ» никогда не отправляются.
- **Ограничения**: авто-синк с iCloud Drive рассчитан на macOS с включённым локальным хранением файлов; первый импорт большого `export.xml` может занять несколько минут.
- **Дисклеймер**: инструмент носит информационный спортивно-аналитический характер и не является медицинской рекомендацией.
