# Дорожная карта: миграция Corbase (ранее Health Monitor) в Standalone Desktop-приложение

> [!IMPORTANT]
> Этот документ — мастер-план для поэтапного выполнения в **отдельных чатах**. Каждый этап оформлен как изолированный трек с конкретными файлами, техническими нюансами, чек-листом, критериями приёмки (Definition of Done) и готовым стартовым промптом для нового чата.

---

## Целевая архитектура

Переход от 3-контейнерного Docker-стека (`timescale/timescaledb:latest-pg17` + `backend` + `web` Nginx) к нативному однопроцессному десктоп-приложению **Corbase** (от лат. *cor* — сердце + *base* — локальная база DuckDB и базовые линии) для **macOS** (`.dmg` + Homebrew Cask, без платной подписи Apple) и **Linux / Arch / Omarchy** (пакет `corbase-bin` в AUR, `.AppImage`, `.deb`), с сохранением опции сборки в 1 лёгкий Docker-контейнер для self-host.

```mermaid
flowchart LR
    subgraph Before["Было: Docker Compose (3 контейнера)"]
        BWeb["web (Nginx :8080)"] --> BApi["backend (FastAPI :8000)"]
        BApi --> BDb[("TimescaleDB PG17 (:5432)")]
        BApi -. "mount /data/*" .-> BHost["Host FS (.env + UID/GID)"]
    end

    subgraph After["Станет: Standalone Desktop App (Tauri v2)"]
        Tauri["Tauri v2 Shell (WKWebView / WebKitGTK)"] -->|"HTTP 127.0.0.1:&lt;port&gt; + X-Corbase-Token"| Sidecar["Python Sidecar (FastAPI + React dist)"]
        Sidecar --> Duck[("DuckDB (health.duckdb)")]
        Sidecar --> NativeFS["OS Data/Config Dirs + Downloads / iCloud / Syncthing"]
        Tauri -->|"Native Dialog / Opener / Tray"| NativeFS
    end
```

### Ключевые принципы перехода
- **Python-бэкенд сохраняем**: ~14.6 тыс. строк аналитики (`pandas`/`numpy`), парсинга (`lxml`), дневника и Gemini AI переписывать на Rust нецелесообразно — в Tauri v2 бэкенд идёт как `sidecar`.
- **Один файл БД**: встроенная **DuckDB** заменяет отдельный сервер PostgreSQL + TimescaleDB.
- **Один порт, без Nginx**: FastAPI раздаёт собранный `frontend/dist` напрямую.
- **Безопасность локального запуска**: случайный свободный порт + per-launch токен `CORBASE_TOKEN` (`X-Corbase-Token`), изоляция AI SQL через `enable_external_access=false` и транзакционный `ROLLBACK`.

---

## Сводная таблица прогресса

| Этап | Название | Статус | Ключевой результат (Definition of Done) | Зависимости |
| :--- | :--- | :---: | :--- | :--- |
| **Этап 1** | Миграция БД: TimescaleDB → DuckDB | `[x]` | `psycopg` удалён, все миграции/роутеры/аналитика/AI работают на `health.duckdb`, `pytest` полностью зелёный, есть скрипт переноса из PG | Нет |
| **Этап 2** | Самодостаточный сервер и нативные пути ОС | `[x]` | FastAPI сам раздаёт `frontend/dist`, убраны `/app/*` и `/data/*`, нативные пути macOS/Linux, `server.py` со случайным портом и токеном | Этап 1 |
| **Этап 3** | Python-sidecar и адаптация фронтенда | `[x]` | Собран бинарь бэкенда (`PyInstaller --onedir`), фронтенд умеет динамический base URL, `X-Corbase-Token` и нативный выбор папок | Этап 2 |
| **Этап 4** | Нативная оболочка Tauri v2 (macOS + Linux/Omarchy) | `[x]` | Окно Tauri v2, `.app`/`.dmg`, жизненный цикл sidecar без зомби-процессов, macOS меню (`⌘C`/`⌘V`), ребрендинг в Corbase, Wayland/WebKitGTK конфиги готовы *(живая проверка на Linux перенесена в Этап 5)* | Этап 3 |
| **Этап 5** | Дистрибуция, AUR, Homebrew и релизный CI | `[~]` | Релизы `v1.0.0`–`v1.0.2` опубликованы, SHA-256 обновлены, `README`/скриншоты/`CHANGELOG`, Ko-fi, GitHub Sponsors, `apogex/homebrew-tap` и живой тест `v1.0.2` на Linux/Omarchy (`makepkg -sic`) пройдены; остаётся только публикация `corbase-bin` на `aur.archlinux.org` *(ожидает открытия регистрации на AUR)* | Этап 4 |

---

## Этап 1 — Миграция БД: TimescaleDB/PostgreSQL → встроенная DuckDB

### Цель и результат
Полностью убрать зависимость от внешнего сервера PostgreSQL/TimescaleDB и `psycopg`. Вся база живёт в одном файле `health.duckdb`, все существующие тесты в `tests/` проходят на изолированной временной DuckDB, а личные данные из текущей TimescaleDB можно перенести скриптом без повторного парсинга гигабайтного `export.xml`.

### Детальный план работ и затрагиваемые файлы

1. **Зависимости и слой подключений**
   - [backend/requirements.txt](../backend/requirements.txt): убрать `psycopg[binary,pool]`, добавить `duckdb>=1.1.0`.
   - [backend/app/db.py](../backend/app/db.py): заменить `ConnectionPool` (`_writer_pool` / `_ro_pool`) на единый потокобезопасный менеджер поверх одного `duckdb.DuckDBPyConnection`.
     - **Важно**: DuckDB запрещает одновременно открывать один и тот же `.duckdb`-файл в `read_only=True` и `read_only=False` режимах из одного процесса. Поэтому держим **одно RW-соединение** с `threading.RLock` для операций записи/миграций и `conn.cursor()` для параллельных чтений, возвращая `dict`-строки (совместимо с текущим `dict_row`).
     - При открытии соединения задать безопасную настройку для локального приложения (или отдельного AI-курсора/коннекта, см. ниже).

2. **Новые SQL-миграции под DuckDB (`db/duckdb_migrations/`)**
   - Создать каталог `db/duckdb_migrations/` (параллельно со старым `db/migrations/` на период миграции) на базе [001_core_schema.sql](../db/migrations/001_core_schema.sql), [002_continuous_aggs.sql](../db/migrations/002_continuous_aggs.sql), [003_analytics_tables.sql](../db/migrations/003_analytics_tables.sql), `004_cleanup_healthsave_workout_samples.sql`, `005_prune_ingest_log.sql`:
     - Убрать `CREATE EXTENSION timescaledb`, `CREATE EXTENSION pgcrypto`, `create_hypertable`, `add_continuous_aggregate_policy`, `GRANT ... TO health_ro / health_writer`.
     - `BIGSERIAL` → `CREATE SEQUENCE` + `DEFAULT nextval(...)` (для `workouts`, `ingest_log`, `chat_messages`).
     - `UUID DEFAULT gen_random_uuid()` в `chat_sessions` → проверить поддержку в установленной версии DuckDB или генерировать `uuid.uuid4()` явно в Python.
     - `JSONB` → `JSON` (и проверить явную десериализацию JSON-строк при чтении из `daily_analytics.readiness_reasons`, `daily_analytics.forecast_json`, `workouts.stats_json`, `chat_messages.tool_calls`).
     - > [!WARNING]
       > **Критическая особенность DuckDB**: `ON DELETE CASCADE` (в частности в `workout_analytics.workout_id` и `chat_messages.session_id`) в DuckDB **не поддерживается**! Необходимо убрать `ON DELETE CASCADE` из DDL и реализовать явное каскадное удаление дочерних строк перед удалением родительской в коде (`routers/ai.py` и везде, где удаляются `workouts` или `chat_sessions`).
   - **Замена Continuous Aggregates (`samples_daily`, `samples_hourly`)**:
     - Вместо материализованных представлений TimescaleDB сделать обычные таблицы `samples_daily` и `samples_hourly` с первичным ключом `(bucket, metric_code)`.
     - Добавить функцию `refresh_sample_aggregates(conn, start_at, end_at)`: удаляет бакеты в затронутом диапазоне дат/часов и пересчитывает их через `INSERT INTO ... SELECT time_bucket(...) FROM health_samples WHERE ... GROUP BY 1, 2`. Вызывать её в конце импорта вместо `CALL refresh_continuous_aggregate(...)`.

3. **Импорт данных (Ingest)**
   - [backend/app/ingest/xml_import.py](../backend/app/ingest/xml_import.py) (22 PG-специфичных места):
     - Заменить Postgres `COPY staging_samples` на прямую регистрацию Pandas DataFrame / PyArrow в DuckDB + пакетную дедуплицирующую вставку (`INSERT INTO health_samples SELECT ... FROM staging_df ANTI JOIN health_samples ...` или `WHERE NOT EXISTS`). На миллионах строк это работает в разы быстрее построчного `ON CONFLICT`.
   - [backend/app/ingest/healthsave.py](../backend/app/ingest/healthsave.py):
     - Заменить `ON CONFLICT`, `%s`-плейсхолдеры и `CALL refresh_continuous_aggregate(...)` на DuckDB-запросы + `refresh_sample_aggregates(...)`.

4. **Роутеры, аналитика, каталог, дневник**
   - Перевести SQL-плейсхолдеры `%s` → `?` и проверить совместимость `AT TIME ZONE`, `::date`, `INTERVAL`, `FILTER (WHERE ...)`, `DISTINCT ON`, `ANY(...)`, `RETURNING` во всех затронутых модулях:
     - Роутеры: [metrics.py](../backend/app/routers/metrics.py), [categories.py](../backend/app/routers/categories.py), [summary.py](../backend/app/routers/summary.py), [workouts.py](../backend/app/routers/workouts.py), [ingest.py](../backend/app/routers/ingest.py), [plan.py](../backend/app/routers/plan.py), [ai.py](../backend/app/routers/ai.py).
     - Аналитика и сидер: [pipeline.py](../backend/app/analytics/pipeline.py), `backend/app/analytics/engine/` (`training_load.py`, `recovery.py`, `sleep.py`, `marathon.py`), [seed.py](../backend/app/catalog/seed.py), [journal/store.py](../backend/app/journal/store.py), [main.py](../backend/app/main.py).

5. **Безопасность `run_readonly_sql` для AI-аналитика**
   - В [backend/app/ai/tools.py](../backend/app/ai/tools.py):
     - Поскольку XML и CSV парсятся в Python, а не средствами DuckDB, на уровне соединения DuckDB можно (и нужно) отключить внешний файловый доступ: `SET enable_external_access = false;` (или `lock_configuration = true` после инициализации, если совместимо с работой).
     - Расширить блок-лист ключевых слов в `run_readonly_sql`: блокировать `ATTACH`, `DETACH`, `COPY`, `PRAGMA`, `SET`, `LOAD`, `INSTALL`, `EXPORT`, `IMPORT`, `CALL`, `CREATE`, `DROP`, `ALTER`, `INSERT`, `UPDATE`, `DELETE`, `MERGE`, `read_csv`, `read_parquet`, `read_json`, `read_text`, `read_blob`, `glob`, `duckdb_settings`, `duckdb_secrets`.
     - Оборачивать выполнение AI-запроса в `BEGIN TRANSACTION; ...; ROLLBACK;` как дополнительный предохранитель.
     - Обновить docstring инструмента `run_readonly_sql` и системный промпт Gemini под диалект DuckDB (упоминание DuckDB вместо PostgreSQL).

6. **Миграция данных автора и тесты**
   - Написать одноразовый скрипт `scripts/migrate_pg_to_duckdb.py`, который подключается к живому TimescaleDB и переносит таблицы (`metric_catalog`, `health_samples`, `sleep_segments`, `workouts`, `activity_summaries`, `ingest_log`, `chat_sessions`, `chat_messages`, `daily_analytics`, `workout_analytics`), а затем пересчитывает `samples_daily` и `samples_hourly`.
   - Перевести [tests/conftest.py](../tests/conftest.py) и все 13 файлов `tests/test_*.py` на временный `health.duckdb` в `tmp_path` (без поднятого Postgres).

### Чек-лист Этапа 1
- [x] Создана ветка `feature/duckdb-migration`
- [x] Обновлены `backend/requirements.txt` и `backend/app/db.py`
- [x] Написаны и проверены миграции `db/duckdb_migrations/` (с явным каскадным удалением в коде вместо `ON DELETE CASCADE`)
- [x] Реализована функция `refresh_sample_aggregates` для `samples_daily` и `samples_hourly`
- [x] Переведены `xml_import.py` и `healthsave.py` (bulk insert через DataFrame/Arrow + дедупликация)
- [x] Переведены все роутеры, `analytics/`, `catalog/seed.py`, `journal/store.py`, `main.py`
- [x] Обновлён и защищён `run_readonly_sql` в `backend/app/ai/tools.py`
- [x] Написан `scripts/migrate_pg_to_duckdb.py` и проверен перенос реальной БД автора
- [x] Все тесты `pytest` проходят на чистой DuckDB без Postgres

### Критерии приёмки (Definition of Done)
- В `backend/app/` нет ни одного импорта `psycopg`.
- `pytest` проходит на 100% на локальной машине без запущенного Docker/PostgreSQL.
- Реальный импорт `healthsave*.csv` и `export.xml` в локальный `health.duckdb` + дашборд + AI-чат работают без ошибок.

### Стартовый промпт для нового чата (Этап 1)
> Мы начинаем **Этап 1** из дорожной карты `standalone_app_roadmap.md` — миграцию БД с TimescaleDB/PostgreSQL на встроенную DuckDB (в новой ветке `feature/duckdb-migration`).
> Изучи план Этапа 1 (включая нюансы `ON DELETE CASCADE`, один RW-коннект + курсоры, `samples_daily`/`samples_hourly`, `xml_import.py` через DataFrame/Arrow и защиту `run_readonly_sql`). Сначала проверь, что в `tests/` сейчас падает/работает, затем последовательно реализуй Этап 1, не трогая Docker/Tauri-упаковку (они в следующих этапах).

---

## Этап 2 — Самодостаточный локальный сервер и нативные пути ОС

### Цель и результат
Приложение запускается нативно на macOS и Linux одной командой (`python -m app.server`) без Docker, Nginx и обязательного ручного `.env`. FastAPI сам отдаёт собранный фронтенд и хранит данные в стандартных системных директориях ОС.

### Детальный план работ и затрагиваемые файлы

1. **Нативные пути ОС и автодетект окружения**
   - [backend/app/config.py](../backend/app/config.py) и [backend/app/storage.py](../backend/app/storage.py):
     - Убрать хардкод `/app/config/...` и `/data/...` в дефолтных значениях.
     - Реализовать резолвер базовых директорий (с поддержкой override через переменную окружения `CORBASE_DATA_DIR` / legacy `HEALTH_MONITOR_DATA_DIR` для dev/тестов/Docker):
       - **macOS**: `~/Library/Application Support/Corbase/` (`db/health.duckdb`, `config/`, `inbox/`, `backups/`).
       - **Linux (XDG)**: `$XDG_DATA_HOME/corbase` (по умолчанию `~/.local/share/corbase`) для БД/бэкапов/inbox и `$XDG_CONFIG_HOME/corbase` (`~/.config/corbase`) для конфигов и дневника.
     - Автодетект системных папок:
       - `downloads_dir` → `~/Downloads` (если существует).
       - `icloud_root_dir` / `sync_root`: на macOS по умолчанию `~/Library/Mobile Documents/com~apple~CloudDocs` (если существует); на Linux — `~/Sync` (Syncthing, если существует).
       - `custom_storage_dir` → `$HOME` (с текущими фильтрами безопасности от dot-папок).
     - Автодетект локальной таймзоны ОС (через `tzlocal` или `zoneinfo` + системную зону), чтобы `USER_TZ` в `.env` больше не был обязательным.

2. **Раздача React SPA из FastAPI (убираем зависимость от Nginx)**
   - [backend/app/main.py](../backend/app/main.py) (перенос логики из [frontend/nginx.conf](../frontend/nginx.conf)):
     - Найти собранный `frontend/dist` (через `CORBASE_STATIC_DIR` или относительный путь в пакете/репо).
     - Смонтировать `/assets` (с `Cache-Control: public, max-age=31536000, immutable`) и SPA fallback для всех не-`/api/*` маршрутов на `index.html` (с `no-cache`).
     - Перенести безопасные HTTP-заголовки (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`). *Примечание*: `X-Frame-Options: DENY` не должен мешать WebView внутри Tauri.
     - Проверить напрямую через Uvicorn: загрузку больших `export.zip` (до 4 ГБ) на `/api/ingest/upload` и SSE-стриминг на `/api/ai/chat` без буферизации.

3. **Новый entrypoint `backend/app/server.py` и защита локального API**
   - Создать `backend/app/server.py` для запуска Uvicorn:
     - Аргументы `--host 127.0.0.1 --port 0` (при `port=0` ОС выделяет свободный порт, сервер биндит сокет и печатает в `stdout` строку вида `CORBASE_READY port=<N>` для Tauri).
     - Поддержка `CORBASE_TOKEN`: если переменная задана, middleware на `/api/*` требует заголовок `X-Corbase-Token` (или legacy `X-HM-Token`).
     - Корректная обработка `SIGTERM`/`SIGINT` с выполнением DuckDB `CHECKPOINT` и закрытием соединения при остановке.

4. **Встроенный бэкап / восстановление DuckDB и совместимость с Docker**
   - Добавить API-эндпоинты (и UI-кнопки в настройках/импорте при желании) для безопасного бэкапа `health.duckdb` (`CHECKPOINT` + атомарное копирование в `backups/` с ротацией).
   - Обновить (опционально) `Dockerfile` / `docker-compose.yml` до **1 лёгкого контейнера** (FastAPI + статика + DuckDB на volume), чтобы не терять self-host сценарий для NAS/серверов.

### Чек-лист Этапа 2
- [x] Реализованы OS-native пути для macOS и Linux (`CORBASE_DATA_DIR` override)
- [x] Добавлен автодетект системной таймзоны, `~/Downloads` и `iCloud Drive` / `~/Sync`
- [x] FastAPI раздаёт `frontend/dist` со SPA fallback и security headers
- [x] Создан `backend/app/server.py` с `--port 0`, `CORBASE_READY` и `X-Corbase-Token`
- [x] Реализован нативный бэкап `health.duckdb` и проверен graceful shutdown с `CHECKPOINT`
- [x] Проверены загрузка крупного файла и SSE-стрим Gemini без Nginx

### Критерии приёмки (Definition of Done)
- После `cd frontend && npm run build` запуск `python -m app.server --port 8080` поднимает полностью рабочее приложение на `http://127.0.0.1:8080` без Docker и без `.env`.
- Все данные сохраняются в `~/Library/Application Support/Corbase/` (macOS) или `~/.local/share/corbase/` (Linux).

### Уборка старого Docker-стека (после проверки новой выгрузки)
- [x] После успешного импорта свежей утренней выгрузки HealthSave удалить остановленные Docker-контейнеры и том `pgdata` в OrbStack (`docker compose down -v` из старого `main` или через интерфейс OrbStack)
- [x] Удалить неиспользуемые локальные файлы в корне репо: `.env` и `config/{ai,sync,storage}.json` (актуальные копии уже перенесены в пользовательскую папку приложения)

### Стартовый промпт для нового чата (Этап 2)
> Продолжаем проект по дорожной карте `standalone_app_roadmap.md` — переходим к **Этапу 2 (Самодостаточный локальный сервер и нативные пути ОС)** в ветке `feat/standalone-server`.
> Этап 1 (DuckDB) завершён. Нужно перенести раздачу `frontend/dist` в FastAPI, убрать хардкод `/app/*` и `/data/*` в `config.py`/`storage.py` в пользу нативных путей macOS/Linux (`HEALTH_MONITOR_DATA_DIR` override), добавить автодетект таймзоны и `backend/app/server.py` с поддержкой `--port 0` и `X-HM-Token`.

---

## Этап 3 — Упаковка Python-sidecar и адаптация фронтенда под Desktop

### Цель и результат
Бэкенд упакован в переносимый бинарь, который запускается на чистой системе без установленного Python. Фронтенд одинаково корректно работает и как обычное веб-приложение, и внутри WebView Tauri (`tauri://localhost` → `http://127.0.0.1:<port>`).

### Детальный план работ и затрагиваемые файлы

1. **Сборка Python-sidecar через PyInstaller**
   - Выбрать режим `--onedir` (рекомендуется для десктопа): при `--onefile` самораспаковка ~200 МБ в `/tmp` замедляет каждый старт на 3–5 секунд и иногда триггерит антивирусы/проверки. В `--onedir` старт мгновенный.
   - Написать `backend/corbase.spec` (включить данные: `db/duckdb_migrations/*.sql`, `tzdata`; скрытые импорты: `duckdb`, `uvicorn.*`, `lxml.*`, `cryptography.*`, `google.genai`, `yaml`).
   - Проверить холодный запуск собранного бинаря на чистом окружении (без активированного `.venv`): `/api/health`, миграции, импорт XML/CSV, расчёт аналитики, Gemini AI.

2. **Адаптация API-клиента на фронтенде**
   - [frontend/src/api/client.ts](../frontend/src/api/client.ts):
     - Ввести единую инициализацию конфигурации бэкенда (`initBackendClient()`):
       - Внутри Tauri запрашивает у Rust-слоя `invoke('get_backend_config')` → `{ apiBase: 'http://127.0.0.1:<port>', token: '<secret>' }`.
       - В обычном браузере использует `apiBase = ''` и пустой токен.
     - Проверить **все** вызовы `fetch` и клиент SSE-чата, чтобы везде подставлялись `apiBase` и заголовок `X-Corbase-Token`.
   - Обновить CORS в [backend/app/main.py](../backend/app/main.py): разрешить origin Tauri (`tauri://localhost`, `http://tauri.localhost`, `https://tauri.localhost`) — но при включённом `X-Corbase-Token` доступ всё равно есть только у самого приложения.

3. **Абстракция выбора папок (`frontend/src/utils/platform.ts`)**
   - В веб-режиме: оставить текущий UI-диалог выбора папок на бэкенде.
   - В Tauri-режиме: использовать нативный системный диалог ОС (`@tauri-apps/plugin-dialog` → `open({ directory: true })`) и передавать выбранный путь в настройки синхронизации/хранилища.

4. *(Опциональный трек оптимизации — не блокер)* **Уменьшение веса бинаря**
   - В [backend/app/analytics/engine/](../backend/app/analytics/engine) заменить `pandas`/`numpy` в 7 модулях на DuckDB SQL + стандартный Python → размер дистрибутива уменьшится примерно со ~180–250 МБ до ~45–60 МБ. Делать только при желании после рабочего релиза.

### Чек-лист Этапа 3
- [x] Настроен `backend/corbase.spec` и скрипт сборки sidecar под macOS и Linux
- [x] Собранный бинарь стартует без системного Python, применяет миграции и проходит smoke-тест API
- [x] Обновлён `frontend/src/api/client.ts` (динамический `apiBase`, `X-Corbase-Token`, SSE, все `fetch`)
- [x] Добавлена платформенная обёртка `frontend/src/utils/platform.ts` с fallback для браузера
- [x] CORS в `main.py` совместим с `tauri://localhost` и `http://tauri.localhost`

### Критерии приёмки (Definition of Done)
- Бинарь `corbase-backend` запускается в изолированном окружении, отдаёт UI и работает с `health.duckdb`.
- `npm run build` успешно собирает фронтенд как для веба, так и для Tauri (через `isTauri()`).

### Стартовый промпт для нового чата (Этап 3)
> Продолжаем по `standalone_app_roadmap.md` — **Этап 3 (Python-sidecar и адаптация фронтенда)** в ветке `feat/sidecar-packaging`.
> Нужно настроить сборку бэкенда через PyInstaller (`--onedir`), а также обновить `frontend/src/api/client.ts` и выбор папок для поддержки динамического порта/токена из Tauri с сохранением обратной совместимости для обычного браузера.

---

## Этап 4 — Нативная Desktop-оболочка на Tauri v2 (macOS + Linux / Omarchy)

### Цель и результат
Полноценное нативное окно приложения с управлением жизненным циклом sidecar, системным треем, нативным меню macOS и проверенной работой под **Omarchy (Arch + Hyprland + Wayland)**.

### Детальный план работ и затрагиваемые файлы

1. **Инициализация Tauri v2 (`src-tauri/`)**
   - Инициализировать `src-tauri/` (`Cargo.toml`, `tauri.conf.json`, `capabilities/default.json`, `src/main.rs` / `src/lib.rs`).
   - Логика запуска на Rust (~100–150 строк):
     - Сгенерировать криптостойкий `CORBASE_TOKEN`.
     - Запустить Python-sidecar с `--host 127.0.0.1 --port 0`, прочитать из `stdout` строку `CORBASE_READY port=<N>` (и/или пропинговать `/api/health`).
     - Зарегистрировать Tauri-команды `get_backend_config` и `open_data_folder`.
   - **Защита от зомби-процессов**:
     - Помещать sidecar в отдельную process group (Unix `setpgid`).
     - Перехватывать закрытие окна, выход из трея, `Cmd+Q`, `SIGINT`/`SIGTERM` и гарантированно отправлять sidecar `SIGTERM` (давая время на DuckDB `CHECKPOINT`), а по таймауту (например, 3 сек) — `SIGKILL`.
   - Плагины Tauri v2:
     - `tauri-plugin-single-instance` — запретить запуск второго окна поверх уже открытой базы `health.duckdb` (при повторном запуске фокусирует существующее окно).
     - `tauri-plugin-dialog` — нативный выбор папок/файлов.
     - `tauri-plugin-opener` — открытие ссылок (GitHub, «Купи мне кофе») и локальных папок в Finder / файловом менеджере.

2. **Специфика macOS**
   - > [!IMPORTANT]
     > Обязательно подключить стандартное нативное меню macOS (**Edit**: Cut, Copy, Paste, Select All, Undo, Redo; **Window**; **Quit**). Без явного Edit-меню в Tauri на macOS перестают работать `⌘C` / `⌘V` / `⌘A` (например, при вставке Gemini API ключа).
   - Подготовить иконку `.icns` (из [frontend/public/icon.svg](../frontend/public/icon.svg)), проверить `⌘K` (открытие AI-аналитика), проверить доступ к `~/Downloads` и `iCloud Drive` с системными запросами macOS.

3. **Специфика Linux / Omarchy (Arch + Hyprland + Wayland)**
   - > [!TIP]
     > У `WebKitGTK` на Wayland/Hyprland (особенно с GPU/NVIDIA) часто встречается пустой белый экран или артефакты рендеринга из-за DMABUF. Wrapper-скрипт запуска на Linux должен поддерживать/применять `WEBKIT_DISABLE_DMABUF_RENDERER=1` (или включать по умолчанию с возможностью переопределить).
   - Задать явный `identifier` / `WM_CLASS`, совпадающий со `StartupWMClass` в `.desktop`-файле — чтобы окно правильно распознавалось в Hyprland и лаунчерах (Walker/Rofi).
   - Проверить на реальном Omarchy: отрисовку графиков Apache ECharts, HiDPI/дробное масштабирование на Wayland, нативные диалоги выбора файлов через `xdg-desktop-portal` (`xdg-desktop-portal-hyprland` / `gtk`).

4. **Вкладка «О приложении» и ребрендинг в Corbase**
   - Приложение переименовано в **Corbase** (автомиграция старых папок `Health Monitor` → `Corbase` / `corbase`).
   - В UI: версия приложения, ссылка на GitHub, кнопки открытия и копирования путей данных / конфигов / бэкапов.

### Чек-лист Этапа 4
- [x] Инициализирован `src-tauri/` (Tauri v2) + подключены `single-instance`, `dialog`, `opener`
- [x] Реализованы запуск sidecar на случайном порту, передача токена и чистое завершение без зомби-процессов
- [x] На macOS настроены Edit-меню (`⌘C`/`⌘V`/`⌘A`/`⌘Z`), `⌘K`, `⌘B`, `⌘T`, масштаб UI, иконка `.icns`, нативный выбор папок, `Info.plist` доступ к `~/Downloads` / `iCloud Drive`, и собраны `.app`/`.dmg`
- [x] Подготовлена поддержка Linux/Omarchy (Hyprland + Wayland): `WEBKIT_DISABLE_DMABUF_RENDERER=1`, `GTK_USE_PORTAL=1`, `StartupWMClass=corbase`, `packaging/linux/` *(живая проверка перенесена в Этап 5)*
- [x] Повторный запуск бинаря фокусирует уже открытое окно (single-instance)

### Критерии приёмки (Definition of Done)
- На macOS собирается рабочий `.app` / `.dmg` (`tauri build`), который открывается, импортирует данные и корректно завершает sidecar при `Cmd+Q`.
- На Omarchy собранный бинарь запускается из лаунчера, не оставляет висящих Python-процессов после закрытия окна и нормально рендерит все графики.

### Стартовый промпт для нового чата (Этап 4)
> Продолжаем по `standalone_app_roadmap.md` — **Этап 4 (Нативная оболочка Tauri v2)** в ветке `feat/tauri-desktop`.
> Sidecar и фронтенд из Этапа 3 готовы. Нужно инициализировать `src-tauri/`, реализовать жизненный цикл Python-sidecar (случайный порт, `X-Corbase-Token`, process-group cleanup), подключить `single-instance`/`dialog`/`opener`, нативное Edit-меню для macOS и проверить запуск под Wayland/Hyprland (Omarchy).

---

## Этап 5 — Дистрибуция: GitHub Releases, Homebrew Cask, AUR и «Купи мне кофе»

### Цель и результат
Полностью автоматизированный релизный пайплайн на GitHub Actions, установка в 1 шаг на macOS (через `.dmg` или Homebrew Cask без платной подписи Apple) и на Arch Linux / Omarchy (через AUR `corbase-bin`), а также оформленная страница проекта с кнопкой поддержки.

### Детальный план работ и затрагиваемые файлы

1. **CI/CD сборка релизов (`.github/workflows/release.yml`)**
   - Триггер: push git-тега `v*.*.*` (или ручной `workflow_dispatch`).
   - Матрица сборки:
     - **macOS** (`macos-latest` для Apple Silicon `aarch64`, при желании `macos-13` / Intel runner для `x86_64`): сборка фронтенда → сборка Python-sidecar (PyInstaller `--onedir`) → `tauri build --bundles dmg` (без `APPLE_SIGNING_IDENTITY`).
     - **Linux** (`ubuntu-22.04` / `ubuntu-24.04`, `x86_64`): сборка фронтенда → сборка Python-sidecar → сборка Tauri → упаковка в `.tar.gz` (готовый prebuilt-архив для AUR `corbase-bin`), `.AppImage` и `.deb`.
   - Генерация `SHA256SUMS.txt` и публикация релиза на GitHub Releases с авто-заметками.

2. **Дистрибуция для macOS (без Gatekeeper-подписи)**
   - Создать отдельный репозиторий `homebrew-tap` (или документировать Cask-файл `Casks/corbase.rb`) для установки одной командой:
     `brew install --cask --no-quarantine <user>/tap/corbase`
   - В `README.md` добавить понятный блок **«Установка на macOS»**:
     - Способ 1 (рекомендуемый): Homebrew с `--no-quarantine`.
     - Способ 2: скачать `.dmg`, перетащить в *Программы*, при первом запуске нажать *«Всё равно открыть»* в *Настройки → Конфиденциальность и безопасность* или выполнить `xattr -cr "/Applications/Corbase.app"`.

3. **Дистрибуция для Arch Linux / Omarchy (`corbase-bin` в AUR)**
   - Создать в репозитории директорию `packaging/aur/`:
     - `PKGBUILD` (пакет `corbase-bin`, скачивает релизный `.tar.gz` с GitHub Releases и проверяет `sha256sums`).
     - `.SRCINFO` (генерируется через `makepkg --printsrcinfo > .SRCINFO`).
     - `corbase.desktop` (с корректным `StartupWMClass`, категорией `Utility;Sports;` и иконкой) + установка PNG-иконок в `/usr/share/icons/hicolor/*/apps/corbase.png`.
     - Wrapper-скрипт `/usr/bin/corbase` (при необходимости выставляет `WEBKIT_DISABLE_DMABUF_RENDERER=1` на Wayland, если пользователь явно не задал другое значение).
     - Зависимости `depends` (`webkit2gtk-4.1`, `gtk3`, `libayatana-appindicator`, `xdg-utils` — проверить точные имена в Arch перед публикацией).
   - Зарегистрировать пакет `corbase-bin` на `aur.archlinux.org`, настроить SSH-ключ и (по желанию) авто-обновление `PKGBUILD`/`.SRCINFO` из GitHub Actions или локальным скриптом после релиза.
   - Проверить установку на Omarchy через `makepkg -si`, затем через `yay -S corbase-bin` / `paru -S corbase-bin`.

4. **Поддержка автора (GitHub Sponsors + Ko-fi) и публичный GitHub**
   - Завести и подключить аккаунты **GitHub Sponsors** (`apogex`) и **Ko-fi**.
   - Добавить `.github/FUNDING.yml` (`github: [apogex]` и `ko_fi: <handle>`) — включает нативную кнопку **♥ Sponsor** вверху страницы репозитория.
   - Добавить ненавязчивую ссылку поддержки в `README.md` (EN и RU) и кнопку/ссылку поддержки в окно **About** приложения (`frontend/src/components/AboutModal.tsx`, через `openExternalUrl`).
   - Добавить `LICENSE` (MIT), `CHANGELOG.md` и скриншоты интерфейса в `README.md`.

### Чек-лист Этапа 5
- [x] Настроены `.github/workflows/ci.yml` и `.github/workflows/release.yml`; опубликован GitHub Release `v1.0.0`
- [x] Добавлен `LICENSE` (MIT), переписан `README.md` со скриншотами и добавлен `CHANGELOG.md`
- [x] Подготовлен Homebrew Cask `packaging/homebrew/corbase.rb` (с `caveats` для Gatekeeper) и обновлена инструкция установки для macOS в `README.md`
- [x] Подготовлены файлы `packaging/aur/` (`PKGBUILD`, `.SRCINFO`) + скрипт обновления хэшей `scripts/update_packaging_checksums.py`
- [x] Обновлены SHA-256 в `packaging/homebrew/corbase.rb` и `packaging/aur/PKGBUILD` (`.SRCINFO`) из `SHA256SUMS.txt` релиза `v1.0.0`
- [x] Настроен **Ko-fi** (`ko-fi.com/apogex`), добавлены `.github/FUNDING.yml`, секция поддержки в `README.md` и кнопка поддержки в окне **About** (`AboutModal.tsx`)
- [x] Подключён **GitHub Sponsors** (`github.com/sponsors/apogex`, добавлен `github: [apogex]` в `.github/FUNDING.yml` и `README.md`)
- [x] Проведена живая проверка на Linux / Omarchy (Hyprland + Wayland, `v1.0.2`): `makepkg -sic`, запуск из лаунчера и терминала, импорт `export.xml` (2.59 GB / 6M+ записей), плавный рендеринг ECharts и ресайза панели ИИ на Mesa, `xdg-desktop-portal`, *About* + *Support on Ko-fi* и чистое завершение `corbase-backend` без зомби-процессов
- [ ] Опубликовать пакет `corbase-bin` в AUR (`aur.archlinux.org`) и проверить установку через `yay -S corbase-bin` / `paru -S corbase-bin` *(локальная сборка `makepkg -sic` проверена на `v1.0.2`; публикация заблокирована временным закрытием регистрации новых аккаунтов на `aur.archlinux.org`)*
- [x] Создать репозиторий `apogex/homebrew-tap`, выложить `Casks/corbase.rb` (из `packaging/homebrew/corbase.rb`) и проверить установку `brew install --cask apogex/tap/corbase` + `xattr -cr "/Applications/Corbase.app"`
- [x] Выпустить патч-релиз `v1.0.1` (фикс рекурсивного `exec` в `corbase.sh`, `depends_on macos: :monterey` в Cask, кнопка **Support on Ko-fi** в *About*), обновить `CHANGELOG.md` и SHA-256 в Homebrew/AUR

### Критерии приёмки (Definition of Done)
- Новый тег `v1.0.0` автоматически создаёт GitHub Release со всеми бинарниками и контрольными суммами.
- На чистом Mac приложение ставится по инструкции с GitHub Releases или через Homebrew.
- На Omarchy приложение ставится командой `yay -S corbase-bin` / `paru -S corbase-bin`, запускается из лаунчера, нормально рендерит графики и чисто завершает sidecar.
- На странице репозитория отображается кнопка Sponsor (`GitHub Sponsors` + `Ko-fi`).

### Стартовый промпт для нового чата (Этап 5)
> Продолжаем проект **Corbase** в `/Users/dima/Documents/Git/corbase` по `docs/STANDALONE_ROADMAP.md` — добиваем оставшиеся пункты **Этапа 5**.
> Релиз `v1.0.2`, `README.md` со скриншотами, `CHANGELOG.md`, `SHA-256`, `.github/FUNDING.yml`, **Ko-fi** (`ko-fi.com/apogex`), **GitHub Sponsors** (`github.com/sponsors/apogex`), **`apogex/homebrew-tap`** и живая проверка на Linux / Omarchy (`makepkg -sic`) уже завершены.
> Осталась только публикация `corbase-bin` на `aur.archlinux.org` (`PKGBUILD` / `.SRCINFO` готовы под `v1.0.2`) и проверка `yay -S corbase-bin` / `paru -S corbase-bin`, как только AUR снова откроет регистрацию новых аккаунтов.

---

## Найденные баги и полировка (бэклог после `v1.0.1`)

- [x] **Планировщик тренировок (`frontend/src/pages/TrainingPlanPage.tsx`, ~L707):** бейдж `СЕГОДНЯ` / `TODAY` в заголовке карточки дня выезжает за правую границу колонки при узкой ширине *(исправлено в `v1.0.2`: `min-w-0`, `flex-wrap`, `overflow-hidden`)*.
- [x] **Импорт `export.zip` с ЭКГ (`backend/app/routers/ingest.py`):** архив с `electrocardiograms/*.csv` ошибочно уходил в HealthSave CSV ветку вместо `export.xml` *(исправлено в `v1.0.2` + регрессионный тест)*.
- [x] **Производительность WebKitGTK на AMD/Intel Wayland (`src-tauri/src/main.rs`, `packaging/linux/corbase.sh`):** `WEBKIT_DISABLE_DMABUF_RENDERER=1` теперь включается только при наличии NVIDIA (`/dev/nvidia0` / `/proc/driver/nvidia`), сохраняя аппаратное ускорение на AMD/Intel Mesa *(исправлено в `v1.0.2`)*.
- [x] **Текст `storageNotMountedHint` и шум в логах (`translations.ts`, `helpers.py`):** убрано упоминание `.env` (`ICLOUD_ROOT_DIR`) в подсказке про `~/Sync` и подавлен повторный `WARNING` об отсутствии `athlete.yaml` *(исправлено в `v1.0.2`)*.

---

## Как вести работу по чатам

1. **Один этап — одна ветка и один чат**: открывайте новый чат под конкретный этап и создавайте отдельную git-ветку (`feature/duckdb-migration`, `feat/standalone-server`, `feat/sidecar-packaging`, `feat/tauri-desktop`, `feat/release-packaging`), чтобы не ломать рабочий `main`.
2. **Доступ к этому файлу из новых чатов**: этот документ хранится прямо в репозитории (`docs/STANDALONE_ROADMAP.md`), чтобы любой новый чат видел общий план, прогресс и актуальные чекбоксы `[x]`.
3. **Завершение этапа**: перед переходом к следующему этапу отмечайте выполненные пункты чек-листа и проверяйте блок **Definition of Done** — это страхует от накопления багов между слоями (БД → сервер → sidecar → Tauri → релиз).
