# Health Monitor

[English](#health-monitor) | [Русская версия](#health-monitor-ru)

Local-first Apple Health & endurance training analytics dashboard powered by **TimescaleDB**, **FastAPI**, **React + ECharts**, and an optional **Gemini AI Analyst**.

## Features

- **Readiness & Recovery**: Pure-physiology Recovery Score (`HRV 45%`, `Resting HR 30%`, `Sleep 25%`, `baseline 50%`) and Training Readiness Gate (`GO` / `CAUTION` / `NO-GO`) watching HRV z-score, elevated RHR, sleeping wrist temperature, respiratory rate, and walking asymmetry.
- **Training Load & Marathon Forecast**: Banister TRIMP impulse, CTL / ATL / TSB, EWMA ACWR, Monotony & Strain, weekly Mon–Sun TRIMP budget, plus Apple VO2Max and Run-VDOT marathon predictions calibrated from an optional reference race.
- **Unified Health Telemetry**: Categorized metrics (`1D`..`1Y` + `ALL`) with rolling baselines, deduplicated steps/sleep, unified Apple Health Blood Pressure chart, and Overnight Vitals Overview.
- **Daily Journal**: Calendar + customizable tag catalog (`config/journal_tags.json`) and daily logs (`config/journal.json`) stored locally outside PostgreSQL, with per-tag privacy locks (`private`), per-day AI visibility toggle, and optional **AES-256-GCM** encrypted `.hmjournal` backups.
- **Gemini AI Analyst**: Compact telemetry + non-private journal context with read-only analytical tools, live model discovery, and streaming replies (`⌘K` / `Ctrl+K`).
- **Bilingual UI**: Instant **EN / RU** switcher.

## Stack

- **`db`**: PostgreSQL 17 + TimescaleDB (hypertables, continuous aggregates, read-only `health_ro` role).
- **`backend`**: FastAPI (`http://127.0.0.1:8000`) — XML/HealthSave ingestion, analytics pipeline, journal storage, Gemini SSE proxy.
- **`web`**: React + TypeScript + Tailwind CSS + Apache ECharts served by Nginx (`http://localhost:8080`).

## Quickstart

1. **Create environment config**:
   ```bash
   cp .env.example .env
   ```
   Edit `.env` and set strong `POSTGRES_*` passwords plus your `USER_TZ` (for example `Europe/Berlin` or `America/New_York`). On Linux, also set `APP_UID` and `APP_GID` (from `id -u` and `id -g`, defaulting to `1000`) so files written under `config/` belong to your user.

2. **Start containers**:
   ```bash
   docker compose up -d --build
   ```

3. **Open the dashboard**:
   - `http://localhost:8080`
   - Click **Athlete Settings** in the sidebar to set your age, `max_hr`, sleep/marathon goals, and optional reference race (`config/athlete.yaml` is created automatically from defaults on first open).

## Importing Data

Open **Import & Sync** in the bottom-left sidebar:
- **Supported iPhone apps**: Incremental CSV/ZIP sync and manual upload are built and tested for **HealthSave: Export Health Data** (iOS) using its default CSV export format.
- **Drag & drop / File picker**: Upload Apple Health `export.zip` / `export.xml` or HealthSave `.csv` / `.zip` exports directly in the browser. You can enable overwrite-by-window (`30`–`365` days or all history) for XML re-imports.
- **Cross-platform auto-sync (Linux / macOS / Windows WSL2)**:
  - **Downloads folder**: Set `DOWNLOADS_HOST_DIR="$HOME/Downloads"` in `.env` and send HealthSave exports via **LocalSend**, **Taildrop**, **AirDrop**, or browser download — matching files (`healthsave*.csv` / `.zip`) are imported and deleted automatically.
  - **Synced folder (Syncthing / Nextcloud / iCloud Drive)**: Set `SYNC_ROOT_HOST_DIR` (e.g. `$HOME/Sync` on Linux/Windows or `$HOME/Library/Mobile Documents/com~apple~CloudDocs` on macOS) and optionally `SYNC_ROOT_LABEL` (e.g. `"Syncthing"` or `"iCloud Drive"`), then recreate `backend` (`docker compose up -d backend`). Legacy `ICLOUD_ROOT_HOST_DIR` is still supported as a fallback.
  - **Config & notes backup (Sync tab `6`)**: Choose where to store `athlete.yaml`, `training_plan.json`, `journal.json`, and `journal_tags.json` — locally in `config/`, in `<Sync Root>/Health Monitor/Configs` (paired with `Health Monitor/Sync Data` for exports), or anywhere inside your home directory (`$HOME` / `%USERPROFILE%`, mounted by default for the UI Folder Picker with hidden dot-folders blocked; restrict or disable via `CUSTOM_STORAGE_HOST_DIR` / `CUSTOM_STORAGE_ENABLED=false` in `.env`), with conflict detection and 1-click restore on a new machine. `ai.json`, `sync.json`, and `storage.json` always stay local only.

## Enabling Gemini AI

1. Open the **AI Analyst** drawer (`⌘K` / `Ctrl+K`) → click the gear icon.
2. Paste your Gemini API key (saved locally with `0600` permissions in `config/ai.json`) and pick which models appear in the chat dropdown.

## Tests & Maintenance

```bash
make test      # Run backend pytest suite
make backup    # Dump TimescaleDB into backups/ (14-day retention)
make restore DUMP=backups/<file>.dump # Restore a TimescaleDB dump
make recompute # Recompute all daily_analytics & workout_analytics
```

## Privacy, Security & Limitations

- **Local-only binding**: Both web (`127.0.0.1:8080`) and API (`127.0.0.1:8000`) bind strictly to localhost with no built-in user login. Do **not** expose these ports directly to the internet or untrusted LANs without an authenticating reverse proxy.
- **Git safety**: Personal configs (`config/ai.json`, `config/athlete.yaml`, `config/sync.json`, `config/storage.json`, `config/journal.json`, `config/journal_tags.json`, `config/training_plan.json`), `.env`, exports, backups, and `pgdata/` are ignored in `.gitignore`.
- **Cloud boundary**: If Gemini AI is enabled, compact telemetry and **non-private** journal entries (where `Share with AI` is on and tags are not locked) are sent to Google's Gemini API when you chat. Tags marked with a lock (`private`) and days toggled off are never transmitted.
- **Platform notes**: `iCloud Drive` auto-sync relies on macOS Finder keeping files downloaded locally. Large Apple Health `export.xml` archives (hundreds of MB / GB) take time to stream-import on the first load.
- **Disclaimer**: Informational sports-science tool only — not medical advice.

---

<a id="health-monitor-ru"></a>
# Health Monitor (RU)

[English](#health-monitor) | [Русская версия](#health-monitor-ru)

Локальная аналитическая платформа для данных Apple Health и тренировок на выносливость: **TimescaleDB**, **FastAPI**, **React + ECharts** и опциональный **ИИ-аналитик на базе Gemini**.

## Основные возможности

- **Восстановление и готовность**: чистая физиологическая оценка восстановления (`HRV 45%`, `пульс покоя 30%`, `сон 25%`, норма `50%`) и индикатор готовности **Readiness Gate** (`GO` / `CAUTION` / `NO-GO`) с учётом z-оценки HRV, повышенного пульса покоя, температуры запястья во сне, частоты дыхания и асимметрии походки.
- **Нагрузка и прогноз на марафон**: TRIMP по Банистеру, CTL / ATL / TSB, EWMA ACWR, монотонность и напряжение (Monotony & Strain), недельный бюджет TRIMP (Пн–Вс), а также прогноз марафона по Apple VO2Max и беговому VDOT с калибровкой по эталонному забегу.
- **Вся телеметрия в одном месте**: метрики по категориям (`1Д`..`1Г` и `Всё`) со скользящими базами, дедупликация шагов и сна, объединённый график давления (Blood Pressure) и ночные показатели Vitals.
- **Дневник (Daily Journal)**: календарь, настраиваемый каталог тегов (`config/journal_tags.json`) и записи по дням (`config/journal.json`), хранящиеся локально отдельно от PostgreSQL, с замком приватности для отдельных тегов, переключателем отправки в ИИ и экспортом/импортом с шифрованием **AES-256-GCM** (`.hmjournal`).
- **ИИ-аналитик (Gemini)**: компактный срез телеметрии + открытые записи дневника, read-only инструменты к БД, автозагрузка доступных моделей и потоковые ответы (`⌘K` / `Ctrl+K`).
- **Два языка**: мгновенное переключение **EN / RU**.

## Стек

- **`db`**: PostgreSQL 17 + TimescaleDB (гипертаблицы, непрерывные агрегаты, read-only роль `health_ro`).
- **`backend`**: FastAPI (`http://127.0.0.1:8000`) — импорт XML/HealthSave, аналитический движок, хранилище дневника, SSE-прокси для Gemini.
- **`web`**: React + TypeScript + Tailwind CSS + Apache ECharts за Nginx (`http://localhost:8080`).

## Быстрый старт

1. **Создайте файл окружения**:
   ```bash
   cp .env.example .env
   ```
   Укажите свои пароли `POSTGRES_*` и часовой пояс `USER_TZ` (например, `Europe/Moscow` или `Europe/Berlin`). На Linux также задайте `APP_UID` и `APP_GID` (`id -u` и `id -g`, по умолчанию `1000`), чтобы файлы в `config/` принадлежали вашему пользователю.

2. **Запустите контейнеры**:
   ```bash
   docker compose up -d --build
   ```

3. **Откройте дашборд**:
   - `http://localhost:8080`.
   - Перейдите в **Настройки атлета** в левом меню и задайте возраст, `HRmax`, цели сна, марафонскую цель и при желании эталонный забег (`config/athlete.yaml` создаётся автоматически при первом открытии).

## Импорт данных

Откройте **Импорт и синхронизация** внизу левой панели:
- **Приложения для iPhone**: регулярная CSV/ZIP-синхронизация и загрузка сделаны и проверены под **HealthSave: Export Health Data** (iOS) в его формате CSV по умолчанию.
- **Drag & drop / выбор файла**: загружайте `export.zip` / `export.xml` из Apple Health или `.csv` / `.zip` из HealthSave прямо через браузер. Для XML доступна перезапись выбранного окна (`30`–`365` дней или вся история).
- **Кроссплатформенный авто-импорт (Linux / macOS / Windows WSL2)**:
  - **Папка Загрузок**: задайте `DOWNLOADS_HOST_DIR="$HOME/Downloads"` в `.env` и передавайте файлы из HealthSave через **LocalSend**, **Taildrop**, **AirDrop** или браузер — подходящие файлы (`healthsave*.csv` / `.zip`) подбираются и удаляются автоматически.
  - **Папка синхронизации (Syncthing / Nextcloud / iCloud Drive)**: задайте `SYNC_ROOT_HOST_DIR` (например, `$HOME/Sync` на Linux/Windows или `$HOME/Library/Mobile Documents/com~apple~CloudDocs` на macOS) и при желании `SYNC_ROOT_LABEL` (`"Syncthing"` или `"iCloud Drive"`), затем пересоздайте `backend` (`docker compose up -d backend`). Прежняя переменная `ICLOUD_ROOT_HOST_DIR` также поддерживается.
  - **Хранение настроек и дневника (вкладка `6` — Импорт и синк)**: можно хранить `athlete.yaml`, `training_plan.json`, `journal.json` и `journal_tags.json` локально в `config/`, в `<Sync Root>/Health Monitor/Configs` (вместе с `Health Monitor/Sync Data` для выгрузок) или в любой папке внутри домашней директории пользователя (`$HOME` / `%USERPROFILE%` подключается в проводнике по умолчанию со скрытием dot-папок; ограничить или отключить можно через `CUSTOM_STORAGE_HOST_DIR` / `CUSTOM_STORAGE_ENABLED=false` в `.env`) — с проверкой конфликтов и восстановлением в 1 клик на новом компьютере. `ai.json`, `sync.json` и `storage.json` всегда остаются только локально.

## Подключение Gemini ИИ

1. Откройте панель **ИИ-аналитик** (`⌘K` / `Ctrl+K`) → нажмите на шестерёнку.
2. Вставьте ключ Gemini API (сохраняется локально с правами `0600` в `config/ai.json`) и отметьте модели для выпадающего списка в чате.

## Тесты и обслуживание

```bash
make test      # Запустить pytest в контейнере backend
make backup    # Снять дамп TimescaleDB в backups/ (хранение 14 дней)
make restore DUMP=backups/<file>.dump # Восстановить дамп TimescaleDB
make recompute # Пересчитать daily_analytics и workout_analytics
```

## Приватность, безопасность и ограничения

- **Только localhost**: веб-интерфейс (`127.0.0.1:8080`) и API (`127.0.0.1:8000`) слушают только локальный интерфейс; встроенной авторизации нет. Не открывайте порты наружу без обратного прокси с аутентификацией.
- **Изоляция от Git**: личные конфиги (`config/ai.json`, `config/athlete.yaml`, `config/sync.json`, `config/storage.json`, `config/journal.json`, `config/journal_tags.json`, `config/training_plan.json`), `.env`, выгрузки, дампы и том `pgdata/` исключены через `.gitignore`.
- **Граница облака**: при использовании Gemini в Google API уходят только агрегированная сводка и открытые записи дневника. Теги с замочком и дни с выключенным «Передавать в ИИ» никогда не отправляются.
- **Ограничения**: авто-синк с iCloud Drive рассчитан на macOS с включённым локальным хранением файлов в Finder; первый импорт большого `export.xml` может занять несколько минут.
- **Дисклеймер**: инструмент носит информационный спортивно-аналитический характер и не является медицинской рекомендацией.
