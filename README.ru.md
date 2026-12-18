<div align="center">
  <img src="frontend/src/assets/brand-icon.png" alt="Corbase icon" width="84" height="84" />
  <h1>Corbase</h1>
  <p>
    <strong>Локальная аналитика восстановления, готовности и выносливости для Apple Health.</strong><br />
    <em>От лат. <strong>cor</strong> (сердце) + <strong>base</strong> (локальная база DuckDB и скользящие физиологические базы).</em>
  </p>
  <p>
    <a href="https://github.com/apogex/corbase/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/apogex/corbase/ci.yml?branch=main&label=CI" alt="CI" height="20" /></a>&nbsp;<a href="https://github.com/apogex/corbase/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-AGPLv3-orange.svg" alt="GNU AGPLv3 License" height="20" /></a>&nbsp;<a href="https://github.com/apogex/corbase/releases"><img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux-52525b.svg" alt="macOS and Linux" height="20" /></a>
  </p>
  <p>
    <a href="https://corbase.app/ru/"><strong>corbase.app</strong></a> · <a href="README.md">English</a> · <strong>Русский</strong> · <a href="#установка">Установка</a> · <a href="#скриншоты">Скриншоты</a> · <a href="CHANGELOG.md">Changelog</a>
  </p>
</div>

<p align="center">
  <img src="docs/screenshots/summary.png" alt="Главный экран Corbase" width="760" />
</p>

## Зачем это нужно

Apple Watch отлично собирают физиологию - ночной HRV, пульс покоя, стадии сна, температуру запястья во сне, частоту дыхания, тренировки и VO2Max. Но смотреть всё это удобно на большом экране, а не щурясь в графики на iPhone, и при этом не хочется каждый месяц платить за подписку и отдавать свои медицинские данные в чужое облако.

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
        <img src="docs/screenshots/metrics.png" alt="График HRV и базовая линия в Corbase" width="420" />
      </p>
    </td>
    <td width="50%">
      <strong>План тренировок на неделю</strong><br />
      Планирование мультиспорт-недели, контроль бюджета TRIMP и ACWR, автоматическая сверка с тренировками из Apple Health.
      <br /><br />
      <p align="center">
        <img src="docs/screenshots/plan.png" alt="Недельный план тренировок в Corbase" width="420" />
      </p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Дневник и календарь</strong><br />
      Отмечайте привычки, симптомы и заметки в Markdown с замками приватности на тегах и цветовым календарём месяца.
      <br /><br />
      <p align="center">
        <img src="docs/screenshots/journal.png" alt="Дневник и календарь в Corbase" width="420" />
      </p>
    </td>
    <td width="50%">
      <strong>Панель ИИ-аналитика (Gemini)</strong><br />
      Разборы тренировок и готовности на базе реальных метрик, сна и открытых заметок дневника.
      <br /><br />
      <p align="center">
        <img src="docs/screenshots/ai-analyst.png" alt="Панель ИИ-аналитика в Corbase" width="420" />
      </p>
    </td>
  </tr>
</table>

<a id="установка"></a>

## Установка

Готовые сборки лежат в разделе [**GitHub Releases**](https://github.com/apogex/corbase/releases) (список изменений - в [CHANGELOG.md](CHANGELOG.md)).

### macOS (Apple Silicon `aarch64`)

**Способ 1 - Образ `.dmg`**
1. Скачайте `Corbase_<версия>_aarch64.dmg` из [GitHub Releases](https://github.com/apogex/corbase/releases).
2. Откройте `.dmg` и перетащите **Corbase** в папку **Программы** (*Applications*).
3. **Важно - первый запуск и карантин macOS (Gatekeeper):**
   Приложение полностью открытое и пока распространяется без платного сертификата Apple Developer, поэтому macOS автоматически вешает на скачанный файл флаг карантина (`com.apple.quarantine`) и при первом запуске может написать *«Не удаётся открыть Corbase»* или *«Файл повреждён»*. Это стандартная реакция на неподписанные приложения - снять карантин можно одним из двух способов:
   - **Через Терминал (самый быстрый):**
     ```bash
     xattr -cr "/Applications/Corbase.app"
     ```
   - **Через Системные настройки:** попробуйте открыть Corbase один раз → зайдите в **Системные настройки → Конфиденциальность и безопасность** → прокрутите вниз и нажмите **Всё равно открыть**.

**Способ 2 - Homebrew Cask** *(через [`apogex/homebrew-tap`](https://github.com/apogex/homebrew-tap))*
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

1. Откройте **Настройки приложения** (`⌘,` / `Ctrl+,` или иконка шестерёнки), чтобы выбрать язык, тему и масштаб интерфейса, а в **Настройках атлета** (`5`) задайте возраст, `HRmax`, цели сна, марафонскую цель и при желании эталонный забег.
2. Откройте **Импорт и синхронизация** (`6`), чтобы загрузить данные с iPhone:

### Способы выгрузки данных с iPhone

| Способ | Сценарий | Цена | Плюсы / Минусы |
| :--- | :--- | :--- | :--- |
| **Apple Health `export.zip`** *(встроенное приложение «Здоровье»)* | Разовая загрузка всей истории за все годы | Бесплатно | **Плюсы:** полный сырой архив без сторонних приложений.<br>**Минусы:** ручной экспорт, крупный размер `.zip` при долгой истории. |
| **[HealthSave: Export Health Data](https://healthsave.app)** | Быстрая регулярная выгрузка за последние дни | Бесплатно до 7 дней *(есть разовый Pro)* | **Плюсы:** лёгкий CSV/ZIP через AirDrop, LocalSend, Taildrop, iCloud Drive или Syncthing; без подписки.<br>**Минусы:** бесплатная версия выгружает до 7 дней за раз. |
| **Нативный iOS-компаньон Corbase** *(в плане)* | Автоматический и однотапный экспорт прямо в папку синхронизации Corbase | - | **Плюсы:** прямая интеграция с iCloud Drive / Syncthing без лишних шагов.<br>**Минусы:** запланирован после вехи Apple Developer Program. |

- **Вся история сразу:** на iPhone откройте **Здоровье → Профиль → Экспортировать все медданные** (`export.zip`) и перетащите архив в окно Corbase.
- **Ежедневная автосинхронизация:** протестировано с iOS-приложением **HealthSave: Export Health Data**:
  - **Через Загрузки:** отправляйте `healthsave*.csv` / `.zip` с телефона через AirDrop, LocalSend или Taildrop в `~/Downloads` - Corbase подхватит файл и удалит его после импорта.
  - **Через облачную папку:** сохраняйте выгрузки в `<Sync Root>/Corbase/Sync Data` (**iCloud Drive** на macOS, `~/Sync` / **Syncthing** на Linux или любую выбранную папку).
- **Синхронизация настроек между Mac и Linux:** в разделе **Хранилище настроек и бэкапов** перенесите `athlete.yaml`, `training_plan.json`, `journal.json` и `journal_tags.json` в `Corbase/Configs` внутри iCloud Drive / Syncthing. Ключ Gemini (`ai.json`), `sync.json` и `storage.json` при этом всегда остаются только локально на каждом устройстве.

### Где хранятся данные

| Данные | macOS | Linux |
| :--- | :--- | :--- |
| База DuckDB, inbox, бэкапы | `~/Library/Application Support/Corbase/` | `~/.local/share/corbase/` (`$XDG_DATA_HOME`) |
| Локальные конфиги (`ai.json`, `sync.json`, `storage.json`, `ui.json`, дневник) | `~/Library/Application Support/Corbase/config/` | `~/.config/corbase/` (`$XDG_CONFIG_HOME`) |

> Если вы пользовались более ранней сборкой под названием **Health Monitor**, при первом запуске Corbase автоматически перенесёт прежние папки (`~/Library/Application Support/Health Monitor` на macOS и `~/.local/share/health-monitor` + `~/.config/health-monitor` на Linux), если новая папка ещё не создана или пуста. Для переносной папки можно задать `CORBASE_DATA_DIR=/путь` (старые переменные `HEALTH_MONITOR_*` тоже поддерживаются).

## Горячие клавиши

| Комбинация | Действие |
| :--- | :--- |
| `⌘K` / `Ctrl+K` | Открыть / скрыть панель ИИ-аналитика |
| `⌘B` / `Ctrl+B` | Перейти к метрикам / скрыть панель каталога метрик |
| `⌘,` / `Ctrl+,` | Открыть **Настройки приложения** (Интерфейс, Папки и данные, Горячие клавиши) |
| `?` | Открыть шпаргалку **Горячие клавиши** |
| `⌘T` / `Ctrl+T` | Мгновенно переключить язык (**EN ↔ RU**) *(или выбрать в **Настройках приложения**)* |
| `⌘⇧L` / `Ctrl+Shift+L` | Переключить тему (**Тёмная ↔ Светлая**) |
| `⌘+` / `⌘−` / `⌘0` *(на Linux через `Ctrl`)* | Масштаб интерфейса (увеличить / уменьшить / 100%) |
| `1` – `6` | Переключение между разделами (Сводка, Метрики, План, Дневник, Настройки атлета, Импорт) |
| `↑` `↓` `←` `→` `Enter` *(в разделе Метрики)* | Навигация по дереву категорий и метрик с клавиатуры |
| `/` *(в разделе Метрики)* | Фокус в поиск по дереву метрик |
| `D` `W` `M` `Y` `A` / `[` `]` *(в Метриках)* | Срез периода (`1Д`, `1Н`, `1М`, `1Г`, `Все`) или шаг короче / длиннее |
| `I` *(в Метриках)* | Описание и методология выбранного показателя |
| `N` *(в Дневнике)* | Открыть редактор заметок за выбранный день |
| `⌘B` / `⌘I` *(в редакторе заметок дневника)* | Жирный / курсив (Markdown) |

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

Corbase полностью бесплатен, открыт (GNU AGPLv3) и работает без подписок и телеметрии. Если приложение полезно в тренировках, поддержать разработку можно через [**GitHub Sponsors**](https://github.com/sponsors/apogex) или [**Ko-fi**](https://ko-fi.com/apogex) - поддержка идёт на самоокупаемые вехи проекта: аккаунт Apple Developer (нативная нотаризация macOS и минималистичный iPhone-экспортёр) и будущую версию под Windows / Microsoft Store (Linux остаётся бесплатным всегда).

## Лицензия

[GNU AGPLv3](LICENSE) © 2026 apogex
