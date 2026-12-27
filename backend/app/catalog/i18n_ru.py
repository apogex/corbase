"""Russian localization catalog for categories, metrics (with English abbreviations), workouts, and readiness signals."""

from __future__ import annotations

import re
from typing import Any, Optional

RU_CATEGORIES: dict[str, str] = {
    "Training & Readiness": "Тренировки и готовность",
    "Activity": "Активность",
    "Body Measurements": "Измерения тела",
    "Cycle Tracking": "Отслеживание цикла",
    "Hearing": "Слух",
    "Heart": "Сердце",
    "Medications": "Лекарства",
    "Mental Wellbeing": "Ментальное благополучие",
    "Mobility": "Подвижность",
    "Nutrition": "Питание",
    "Respiratory": "Дыхание",
    "Sleep": "Сон",
    "Symptoms": "Симптомы",
    "Vitals": "Основные показатели",
    "Other Data": "Другие данные",
}

# short_key -> (display_name_ru, description_ru, methodology_ru)
RU_METRICS: dict[str, tuple[str, str, Optional[str]]] = {
    # ── Training & Readiness ──────────────────────────────────────────────────
    "recovery-score": (
        "Оценка восстановления",
        "Чистая физиологическая оценка готовности по шкале 0–100%, где 50% - ваша персональная норма. Объединяет скользящие z-оценки ночного HRV (45%), пульса в покое (30%) и сна относительно цели (25%). Тренировочная нагрузка (TSB) учитывается отдельно.",
        "Рассчитывается по скользящим базовым линиям без учёта оцениваемого дня. Значения ≥45% - ГОТОВ; 35–45% - ОСТОРОЖНО; устойчивое снижение <35% (≥3 из 4 дней) или скачок температуры дают СТОП. Повышенный пульс покоя (+3 уд/мин), лёгкий подъём температуры запястья (+0.35°C) и скачок дыхания добавляют предупреждения о повышенной физиологической нагрузке.",
    ),
    "training-load-trimp": (
        "Тренировочная нагрузка (TRIMP)",
        "Импульс тренировки Банистера (TRIMP) количественно оценивает дневной кардиостресс, экспоненциально взвешивая длительность сессии по резерву пульса.",
        "TRIMP = длительность × ΔHR × 0.64 × exp(1.92 × ΔHR) с учётом вашего пульса покоя и заданного максимального пульса. Сессии без пульса оцениваются по калиброванным коэффициентам.",
    ),
    "fitness-fatigue": (
        "Форма и усталость (CTL / ATL / TSB)",
        "Импульсная модель Банистера: хроническая нагрузка / фитнес (CTL, 42-дневная EWMA), острая нагрузка / усталость (ATL, 7-дневная EWMA) и баланс тренировочного стресса / форма (TSB = CTL − ATL).",
        "Начальная инициализация по среднему за первые 28 дней убирает эффект холодного старта. Положительный TSB означает свежесть перед стартом, отрицательный - накопленную нагрузку.",
    ),
    "workload-ratio-acwr": (
        "Соотношение нагрузок (EWMA ACWR)",
        "Экспоненциально взвешенное соотношение острой и хронической нагрузки (ATL / CTL) для контроля риска травм и перетренированности.",
        "Оптимальная зона: 0.80–1.30. Повышенная: 1.30–1.50 (приоритет лёгкому аэробному объёму). Опасная зона: >1.50 (СТОП). Ниже 0.80 - недостаточный тренировочный стимул.",
    ),
    "monotony-strain": (
        "Монотонность и напряжение (Monotony & Strain)",
        "7-дневная монотонность по Фостеру (среднее / стандартное отклонение дневной нагрузки) и индекс напряжения (недельный TRIMP × Монотонность), отражающие нехватку контраста между лёгкими и тяжёлыми днями.",
        "Высокая монотонность (>2.0) в сочетании с высоким недельным объёмом повышает индекс напряжения и риск переутомления.",
    ),
    "sleep-score": (
        "Качество и регулярность сна (Sleep Score)",
        "Ночная оценка архитектуры сна относительно ваших целей по общей длительности, глубокому сну и фазе REM в связке с 7-дневной регулярностью режима.",
        "60% × min(сон/480м, 1) + 20% × min(глубокий/60м, 1) + 20% × min(REM/90м, 1). Пересекающиеся интервалы с Apple Watch и iPhone дедуплицируются до расчёта.",
    ),
    "marathon-prediction": (
        "Прогноз на марафон (VO2Max & Run-VDOT)",
        "Двойной прогноз финишного времени марафона по оценке Apple Watch (VO2Max) и независимому беговому VDOT (темп к резерву пульса на уличных пробежках).",
        "Обе модели используют формулу Дэниелса–Гилберта с автоматической калибровкой по эталонному забегу и ориентиром на вашу цель из настроек атлета.",
    ),
    "workouts-efficiency": (
        "Тренировки и эффективность (EF / Drift / HRR1)",
        "Детальная телеметрия по каждой тренировке: фактор эффективности (EF), аэробный дрейф пульса (Decoupling %), восстановление пульса за 1 минуту (HRR1), пульсовые зоны Z1–Z5 и sRPE.",
        "EF = мощность (Вт) или скорость (м/мин) / средний пульс. Дрейф сравнивает 1-ю и 2-ю половины кардиосессии (после 5 мин разминки); значения <5% говорят о крепкой аэробной базе.",
    ),

    # ── Heart ─────────────────────────────────────────────────────────────────
    "heart-rate": (
        "Пульс (HR)",
        "Непрерывные и тренировочные замеры частоты сердечных сокращений (уд/мин) с Apple Watch и нагрудных датчиков.",
        "Отображается как интервалы min–max по часам (День) или по дням (Неделя–Год) со средним значением.",
    ),
    "hrv": (
        "Вариабельность сердечного ритма (HRV SDNN)",
        "Стандартное отклонение нормальных межпульсовых интервалов (SDNN). Более высокий ночной HRV отражает лучшее парасимпатическое восстановление.",
        "Модель отдаёт приоритет ночным замерам (22:00–09:00) по 7-дневному скользящему среднему ln(SDNN) относительно 60-дневной личной базы.",
    ),
    "resting-heart-rate": (
        "Пульс в покое (RHR)",
        "Минимальный устойчивый пульс в состоянии покоя и сна. Резкий рост относительно нормы часто сигнализирует о недовосстановлении, обезвоживании или повышенной физиологической нагрузке.",
        "Сравнивается с 30-дневной базовой линией и используется как HRrest при расчёте Banister TRIMP.",
    ),
    "walking-heart-rate": (
        "Средний пульс при ходьбе (Walking HR)",
        "Средняя частота сердечных сокращений во время спокойной ходьбы в течение дня.",
        None,
    ),
    "vo2-max": (
        "Максимальное потребление кислорода (VO2 Max)",
        "Оценка максимального потребления кислорода во время уличного бега, ходьбы или походов.",
        "Используется наряду с беговым VDOT для прогноза времени на марафоне по Дэниелсу–Гилберту.",
    ),
    "heart-rate-recovery": (
        "Восстановление пульса за 1 мин (HRR1)",
        "Снижение частоты пульса в первые 60 секунд после завершения тренировки. Быстрое падение говорит о хорошей тренированности сердца.",
        None,
    ),
    "blood-pressure": (
        "Артериальное давление (BP)",
        "Единый график систолического (верхнего) и диастолического (нижнего) давления в стиле Apple Health с диапазонами за день и пульсовым давлением.",
        "Нормальный ориентир в покое: <120 мм рт. ст. (систолическое) и <80 мм рт. ст. (диастолическое). Пульсовое давление = Систолическое − Диастолическое.",
    ),
    "blood-pressure-systolic": (
        "Систолическое давление (SBP)",
        "Верхнее артериальное давление в момент сокращения желудочков сердца (мм рт. ст.).",
        None,
    ),
    "blood-pressure-diastolic": (
        "Диастолическое давление (DBP)",
        "Нижнее артериальное давление в паузе между сердечными сокращениями (мм рт. ст.).",
        None,
    ),

    # ── Sleep ─────────────────────────────────────────────────────────────────
    "sleep": (
        "Анализ сна (Sleep)",
        "Длительность ночного сна с разбивкой на фазы Deep, Core, REM и пробуждения, отнесённая к дате утреннего пробуждения.",
        "В режиме День показана точная гипнограмма; на периодах от Недели до Года - ночные стеки фаз относительно цели 8 ч.",
    ),
    "wrist-temperature": (
        "Температура запястья во сне (Wrist Temp)",
        "Отклонение температуры кожи запястья во время сна по данным Apple Watch. Устойчивый скачок ≥ +0.5 °C к 30-дневной норме - сигнал повышенной физиологической нагрузки.",
        "Привязана к дате пробуждения; превышение порога +0.5 °C переводит Readiness Gate в СТОП.",
    ),

    # ── Respiratory ───────────────────────────────────────────────────────────
    "respiratory-rate": (
        "Частота дыхания (RR)",
        "Ночная частота дыхания (вдохов/мин). Подъём ≥ +1.5 вдоха/мин выше 14-дневной базы включает предупреждение «ОСТОРОЖНО» и штраф к восстановлению.",
        None,
    ),
    "blood-oxygen": (
        "Кислород в крови (SpO2)",
        "Процент насыщения гемоглобина кислородом по пассивным и ночным замерам Apple Watch.",
        None,
    ),
    "breathing-disturbances": (
        "Нарушения дыхания во сне (BD)",
        "Количество эпизодов учащённого или нарушенного дыхания в час во время ночного сна.",
        None,
    ),

    # ── Vitals ────────────────────────────────────────────────────────────────
    "vitals-overview": (
        "Сводка ночных виталов (Vitals)",
        "Единая панель ночных показателей Apple Vitals: отклонение температуры запястья и скачки частоты дыхания для отслеживания повышенной физиологической нагрузки.",
        None,
    ),

    # ── Activity ──────────────────────────────────────────────────────────────
    "steps": (
        "Шаги (Steps)",
        "Дневное количество шагов с дедупликацией пересекающихся записей от iPhone и Apple Watch через 10-секундные интервалы.",
        "Перекрывающиеся интервалы с разных устройств сводятся в 10-секундных бакетах без двойного счёта.",
    ),
    "active-energy": (
        "Активная энергия (Active Energy)",
        "Калории, сожжённые за счёт движения и тренировок сверх базового обмена.",
        None,
    ),
    "resting-energy": (
        "Энергия покоя (Basal Energy)",
        "Оценка базового метаболизма - калорий, затраченных организмом в состоянии покоя.",
        None,
    ),
    "exercise-minutes": (
        "Минуты упражнений (Exercise Min)",
        "Минуты активного движения, засчитанные в зелёное кольцо упражнений Apple Watch.",
        None,
    ),
    "stand-minutes": (
        "Время с разминкой (Stand Time)",
        "Суммарные минуты, проведённые стоя и в движении в течение дня.",
        None,
    ),
    "walking-running-distance": (
        "Дистанция ходьбы и бега (Distance)",
        "Суммарная суточная дистанция, пройденная пешком и бегом.",
        None,
    ),
    "cycling-distance": (
        "Дистанция на велосипеде (Cycling Dist)",
        "Дистанция уличных велозаездов и тренировок на велостанке.",
        None,
    ),
    "swimming-distance": (
        "Дистанция плавания (Swim Dist)",
        "Дистанция тренировок в бассейне и на открытой воде.",
        None,
    ),
    "swimming-stroke-count": (
        "Количество гребков (Swim Strokes)",
        "Суммарное число гребков за тренировки по плаванию.",
        None,
    ),
    "flights-climbed": (
        "Пройдено пролётов (Flights)",
        "Эквивалентное число лестничных пролётов (~3 метра набора высоты на пролёт).",
        None,
    ),
    "cycling-ftp": (
        "Функциональная пороговая мощность (FTP)",
        "Оценка пороговой мощности велосипедиста (Вт) по данным Apple Watch и мощемера.",
        None,
    ),
    "cycling-power": (
        "Мощность на велосипеде (Cycling Power)",
        "Мгновенная мощность педалирования в ваттах во время велотренировок.",
        None,
    ),
    "cycling-cadence": (
        "Каденс на велосипеде (Cadence)",
        "Частота вращения педалей (об/мин) во время велотренировок.",
        None,
    ),
    "cycling-speed": (
        "Скорость на велосипеде (Cycling Speed)",
        "Текущая скорость движения на уличных и станочных велосессиях.",
        None,
    ),
    "running-power": (
        "Мощность бега (Running Power)",
        "Оценка механической мощности бега в ваттах по данным Apple Watch.",
        None,
    ),
    "running-speed": (
        "Скорость бега (Running Speed)",
        "Скорость бега на улице и на беговой дорожке.",
        None,
    ),
    "running-stride-length": (
        "Длина бегового шага (Stride Length)",
        "Среднее расстояние между последовательными касаниями земли стопами при беге.",
        None,
    ),
    "vertical-oscillation": (
        "Вертикальные колебания (VO)",
        "Вертикальный подскок корпуса во время бега (см); меньшие значения обычно отражают лучшую экономичность.",
        None,
    ),
    "ground-contact-time": (
        "Время контакта с землёй (GCT)",
        "Длительность опоры стопы о поверхность на каждом шаге (мс).",
        None,
    ),
    "workout-effort": (
        "Субъективное усилие (Effort RPE)",
        "Оценка тяжести тренировки от 1 до 10, выставленная вручную на Apple Watch.",
        None,
    ),
    "estimated-workout-effort": (
        "Расчётное усилие (Est. Effort RPE)",
        "Автоматическая оценка тяжести тренировки (1–10), если ручная оценка не была задана.",
        None,
    ),
    "physical-effort": (
        "Физическое усилие (Physical Effort)",
        "Расчётная удельная интенсивность энергозатрат относительно массы тела (ккал/ч·кг).",
        None,
    ),
    "apple-stand-hour": (
        "Часы с разминкой (Stand Hours)",
        "Количество часов за день с выполненной минутой разминки (синее кольцо Apple).",
        None,
    ),

    # ── Body Measurements ─────────────────────────────────────────────────────
    "weight": (
        "Вес (Weight)",
        "Масса тела по данным умных весов или ручных записей (кг).",
        None,
    ),
    "body-fat": (
        "Процент жира (Body Fat %)",
        "Расчётная доля жировой ткани от общей массы тела.",
        None,
    ),
    "lean-body-mass": (
        "Сухая масса тела (Lean Mass)",
        "Общий вес за вычетом расчётной жировой массы (кг).",
        None,
    ),
    "bmi": (
        "Индекс массы тела (BMI)",
        "Отношение массы тела (кг) к квадрату роста (м²).",
        None,
    ),
    "height": (
        "Рост (Height)",
        "Записанный рост в сантиметрах.",
        None,
    ),
    "body-temperature": (
        "Температура тела (Body Temp)",
        "Измерения температуры тела в °C.",
        None,
    ),

    # ── Mobility ──────────────────────────────────────────────────────────────
    "walking-asymmetry": (
        "Асимметрия ходьбы (Asymmetry)",
        "Доля шагов, в которых одна нога опирается дольше другой. Пороги: ≥3.0% - ОСТОРОЖНО, ≥5.0% - СТОП.",
        None,
    ),
    "walking-speed": (
        "Скорость ходьбы (Walking Speed)",
        "Средняя скорость ходьбы по ровной поверхности по данным iPhone.",
        None,
    ),
    "walking-double-support": (
        "Фаза двойной опоры (Double Support)",
        "Доля цикла шага, когда обе стопы одновременно касаются земли.",
        None,
    ),
    "walking-steadiness": (
        "Устойчивость ходьбы (Steadiness)",
        "Оценка стабильности походки и баланса от iPhone.",
        None,
    ),
    "walking-step-length": (
        "Длина шага при ходьбе (Step Length)",
        "Средняя длина шага во время обычной ходьбы.",
        None,
    ),
    "stair-ascent-speed": (
        "Скорость подъёма по лестнице (Stair Up)",
        "Вертикальная скорость при подъёме вверх по ступеням (м/с).",
        None,
    ),
    "stair-descent-speed": (
        "Скорость спуска по лестнице (Stair Down)",
        "Вертикальная скорость при спуске вниз по ступеням (м/с).",
        None,
    ),
    "six-minute-walk-test-distance": (
        "Тест 6-минутной ходьбы (6MWT)",
        "Оценка дистанции, которую можно пройти за 6 минут - показатель функциональной выносливости.",
        None,
    ),

    # ── Mental Wellbeing ──────────────────────────────────────────────────────
    "time-in-daylight": (
        "Время на дневном свете (Daylight)",
        "Минуты на открытом воздухе при естественном освещении по датчику Apple Watch.",
        None,
    ),
    "mindful-minutes": (
        "Осознанность и дыхание (Mindful)",
        "Длительность сеансов дыхательных практик и медитации.",
        None,
    ),

    # ── Hearing ───────────────────────────────────────────────────────────────
    "headphone-audio": (
        "Громкость в наушниках (Headphone Audio)",
        "Уровень звукового воздействия (дБА) через наушники.",
        None,
    ),
    "environmental-sound": (
        "Окружающий шум (Env. Sound)",
        "Фоновый уровень шума окружающей среды по микрофону Apple Watch.",
        None,
    ),
    "environmental-sound-reduction": (
        "Шумоподавление (Sound Reduction)",
        "Снижение окружающего шума (дБА), обеспечиваемое наушниками с активным шумоподавлением.",
        None,
    ),
    "audio-exposure-event": (
        "Уведомления о шуме (Audio Events)",
        "События превышения безопасного порога громкости окружающей среды.",
        None,
    ),
    "headphone-audio-exposure-event": (
        "Громкие события в наушниках (Headphone Events)",
        "События длительного превышения безопасной громкости в наушниках.",
        None,
    ),

    # ── Nutrition ─────────────────────────────────────────────────────────────
    "dietary-energy": ("Калорийность рациона (Calories)", "Суточное потребление калорий с пищей.", None),
    "protein": ("Белок (Protein)", "Суточное потребление белка (г).", None),
    "carbohydrates": ("Углеводы (Carbs)", "Суточное потребление углеводов (г).", None),
    "total-fat": ("Жиры (Fat)", "Суточное потребление жиров (г).", None),
    "water": ("Вода (Water)", "Суточный объём выпитой жидкости (мл).", None),
    "caffeine": ("Кофеин (Caffeine)", "Суточное потребление кофеина (мг).", None),

    # ── Cycle Tracking ────────────────────────────────────────────────────────
    "menstrual-flow": (
        "Менструальный цикл (Menstrual Flow)",
        "Записи о днях менструации для расчёта фазовых базовых линий температуры запястья, HRV и пульса покоя.",
        None,
    ),
    "ovulation-test-result": (
        "Тест на овуляцию (Ovulation Test)",
        "Результаты тестов на овуляцию (пик ЛГ) для точного определения перехода из фолликулярной в лютеиновую фазу.",
        None,
    ),
    "contraceptive": (
        "Контрацепция (Contraceptive)",
        "Записи о гормональной контрацепции: в этот период используются обычные скользящие базовые линии вместо фазовых.",
        None,
    ),
    "pregnancy": (
        "Беременность (Pregnancy)",
        "Записи о беременности: на этот период расчёт переходит на обычные скользящие базовые линии.",
        None,
    ),
    "lactation": (
        "Лактация (Lactation)",
        "Записи о лактации: на этот период расчёт переходит на обычные скользящие базовые линии.",
        None,
    ),
    "intermenstrual-bleeding": (
        "Межменструальные выделения (Intermenstrual)",
        "Записи о межменструальных выделениях из Apple Health.",
        None,
    ),
    "cervical-mucus-quality": (
        "Цервикальная слизь (Cervical Mucus)",
        "Записи о качестве цервикальной слизи из Apple Health.",
        None,
    ),
    "sexual-activity": (
        "Сексуальная активность (Sexual Activity)",
        "Записи о сексуальной активности из Apple Health.",
        None,
    ),
    "basal-body-temperature": (
        "Базальная температура (Basal Temp)",
        "Базальная температура тела (°C) для отслеживания овуляции и фаз цикла.",
        None,
    ),
    "progesterone-test-result": (
        "Тест на прогестерон (Progesterone Test)",
        "Результаты тестов на уровень прогестерона.",
        None,
    ),
    "infrequent-menstrual-cycles": (
        "Редкие циклы (Infrequent Cycles)",
        "Уведомления Apple Health о редких менструальных циклах.",
        None,
    ),
    "irregular-menstrual-cycles": (
        "Нерегулярные циклы (Irregular Cycles)",
        "Уведомления Apple Health о нерегулярных менструальных циклах.",
        None,
    ),
    "persistent-intermenstrual-bleeding": (
        "Постоянные выделения (Persistent Bleeding)",
        "Уведомления Apple Health о регулярных межменструальных выделениях.",
        None,
    ),
    "prolonged-menstrual-periods": (
        "Длительные менструации (Prolonged Periods)",
        "Уведомления Apple Health о длительных менструациях.",
        None,
    ),

    # ── Symptoms (Apple Health dynamic categories) ────────────────────────────
    "abdominal-cramps": ("Спазмы в животе (Abdominal Cramps)", "Записи о спазмах в животе из Apple Health.", None),
    "headache": ("Головная боль (Headache)", "Записи о головной боли из Apple Health.", None),
    "fatigue": ("Усталость (Fatigue)", "Записи о повышенной усталости из Apple Health.", None),
    "nausea": ("Тошнота (Nausea)", "Записи о тошноте из Apple Health.", None),
    "mood-changes": ("Перепады настроения (Mood Changes)", "Записи об изменениях настроения из Apple Health.", None),
    "bloating": ("Вздутие живота (Bloating)", "Записи о вздутии живота из Apple Health.", None),
    "lower-back-pain": ("Боль в пояснице (Lower Back Pain)", "Записи о боли в пояснице из Apple Health.", None),
    "breast-pain": ("Боль в груди (Breast Pain)", "Записи о болезненности груди из Apple Health.", None),
    "acne": ("Акне (Acne)", "Записи о высыпаниях из Apple Health.", None),
    "pelvic-pain": ("Тазовая боль (Pelvic Pain)", "Записи о тазовой боли из Apple Health.", None),
    "dizziness": ("Головокружение (Dizziness)", "Записи о головокружении из Apple Health.", None),
    "hot-flashes": ("Приливы (Hot Flashes)", "Записи о приливах жара из Apple Health.", None),
    "fever": ("Повышенная температура (Fever)", "Записи о лихорадке / жаре из Apple Health.", None),
    "coughing": ("Кашель (Coughing)", "Записи о кашле из Apple Health.", None),
    "sore-throat": ("Боль в горле (Sore Throat)", "Записи о боли в горле из Apple Health.", None),
    "chills": ("Озноб (Chills)", "Записи об ознобе из Apple Health.", None),
    "appetite-changes": ("Изменение аппетита (Appetite Changes)", "Записи об изменениях аппетита из Apple Health.", None),
    "sleep-changes": ("Изменения сна (Sleep Changes)", "Записи об изменениях сна из Apple Health.", None),
    "constipation": ("Запор (Constipation)", "Записи о запоре из Apple Health.", None),
    "diarrhea": ("Диарея (Diarrhea)", "Записи о диарее из Apple Health.", None),
    "generalized-body-ache": ("Ломота в теле (Body Ache)", "Записи о ломоте в теле из Apple Health.", None),
    "runny-nose": ("Насморк (Runny Nose)", "Записи о насморке из Apple Health.", None),
    "sinus-congestion": ("Заложенность носа (Sinus Congestion)", "Записи о заложенности носа из Apple Health.", None),
    "shortness-of-breath": ("Одышка (Shortness of Breath)", "Записи об одышке из Apple Health.", None),
    "vomiting": ("Рвота (Vomiting)", "Записи о рвоте из Apple Health.", None),
    "night-sweats": ("Ночная потливость (Night Sweats)", "Записи о ночной потливости из Apple Health.", None),
    "vaginal-dryness": ("Сухость (Vaginal Dryness)", "Записи о сухости из Apple Health.", None),
    "hair-loss": ("Выпадение волос (Hair Loss)", "Записи о выпадении волос из Apple Health.", None),
    "dry-skin": ("Сухость кожи (Dry Skin)", "Записи о сухости кожи из Apple Health.", None),
    "memory-lapse": ("Провалы в памяти (Memory Lapse)", "Записи о снижении концентрации / памяти из Apple Health.", None),

    # ── Heart events & additional dynamic HealthKit metrics ───────────────────
    "high-heart-rate-event": ("Высокий пульс в покое (High HR Event)", "Уведомления Apple Watch о повышенном пульсе в состоянии покоя дольше 10 минут.", None),
    "low-heart-rate-event": ("Низкий пульс в покое (Low HR Event)", "Уведомления Apple Watch о сниженном пульсе в состоянии покоя дольше 10 минут.", None),
    "irregular-heart-rhythm-event": ("Нерегулярный ритм (Irregular Rhythm)", "Уведомления Apple Watch о признаках нерегулярного сердечного ритма.", None),
    "low-cardio-fitness-event": ("Низкий VO2 max (Low Cardio Fitness)", "Уведомления Apple Health о низком уровне кардиореспираторной выносливости.", None),
    "atrial-fibrillation-burden": ("Нагрузка ФП (AFib Burden)", "Оценка доли времени с признаками фибрилляции предсердий (%).", None),
    "peripheral-perfusion-index": ("Индекс перфузии (Perfusion Index)", "Показатель кровотока на уровне периферических сосудов (%).", None),
    "electrocardiogram": ("ЭКГ (ECG)", "Записи электрокардиограммы, снятые с помощью Apple Watch.", None),

    # ── Sleep & wellbeing dynamic metrics ─────────────────────────────────────
    "sleep-duration-goal": ("Цель длительности сна (Sleep Goal)", "Целевая продолжительность сна, заданная в Apple Health (ч).", None),
    "sleep-apnea-event": ("События апноэ сна (Sleep Apnea)", "Уведомления Apple Health о возможных эпизодах апноэ во сне.", None),
    "apple-sleeping-breathing-disturbances": ("Нарушения дыхания во сне (Breathing Disturb.)", "Показатель нарушений дыхания во сне по данным Apple Watch.", None),
    "toothbrushing-event": ("Чистка зубов (Toothbrushing)", "Записи о чистке зубов из Apple Health.", None),
    "handwashing-event": ("Мытьё рук (Handwashing)", "События мытья рук, зафиксированные Apple Watch.", None),
    "state-of-mind": ("Эмоциональное состояние (State of Mind)", "Оценка настроения и эмоционального состояния из Apple Health.", None),

    # ── Mobility, hearing & activity dynamic metrics ──────────────────────────
    "apple-walking-steadiness-event": ("Уведомления об устойчивости (Steadiness Event)", "Уведомления Apple Health о снижении устойчивости ходьбы.", None),
    "environmental-audio-exposure-event": ("Уведомления о шуме (Env. Audio Event)", "События превышения безопасного порога громкости окружающей среды.", None),
    "distance-downhill-snow-sports": ("Дистанция: зимний спорт (Snow Distance)", "Пройденная дистанция на горных лыжах или сноуборде.", None),
    "distance-wheelchair": ("Дистанция: коляска (Wheelchair Dist.)", "Пройденная дистанция на инвалидной коляске.", None),
    "push-count": ("Количество толчков (Push Count)", "Число толчков руками при движении на инвалидной коляске.", None),
    "cycling-functional-threshold-power": ("ФПМ вело (Cycling FTP)", "Функциональная пороговая мощность при езде на велосипеде (Вт).", None),
    "cross-country-skiing-speed": ("Скорость: беговые лыжи (XC Ski Speed)", "Скорость передвижения на беговых лыжах.", None),
    "paddle-sports-speed": ("Скорость: гребля стоя/байдарка (Paddle Speed)", "Скорость в водных гребных видах спорта.", None),
    "rowing-speed": ("Скорость: гребля (Rowing Speed)", "Скорость гребли.", None),
    "underwater-depth": ("Глубина погружения (Underwater Depth)", "Глубина под водой по датчику Apple Watch Ultra.", None),
    "water-temperature": ("Температура воды (Water Temp)", "Измеренная температура воды во время плавания или дайвинга.", None),
    "nike-fuel": ("NikeFuel (Nike Fuel)", "Баллы активности NikeFuel из архивных записей Apple Health.", None),
    "uv-exposure": ("УФ-индекс (UV Exposure)", "Оценка воздействия ультрафиолетового излучения.", None),

    # ── Body, vitals, respiratory & nutrition dynamic metrics ─────────────────
    "body-mass-index": ("Индекс массы тела (BMI)", "Отношение массы тела к квадрату роста (кг/м²).", None),
    "waist-circumference": ("Обхват талии (Waist)", "Измерение обхвата талии (см).", None),
    "blood-glucose": ("Глюкоза в крови (Blood Glucose)", "Уровень глюкозы в крови из Apple Health.", None),
    "blood-alcohol-content": ("Алкоголь в крови (BAC)", "Расчётная или измеренная концентрация алкоголя в крови (%).", None),
    "electrodermal-activity": ("Электродермальная активность (EDA)", "Изменения электрической проводимости кожи.", None),
    "forced-expiratory-volume1": ("ОФВ1 (FEV1)", "Объём форсированного выдоха за первую секунду.", None),
    "forced-vital-capacity": ("ФЖЕЛ (FVC)", "Форсированная жизненная ёмкость лёгких.", None),
    "peak-expiratory-flow-rate": ("Пиковая скорость выдоха (PEFR)", "Максимальная скорость воздушного потока при выдохе.", None),
    "inhaler-usage": ("Ингалятор (Inhaler Usage)", "Записи об использовании ингалятора.", None),
    "insulin-delivery": ("Введение инсулина (Insulin Delivery)", "Записи о дозах введённого инсулина.", None),
    "dietary-fiber": ("Клетчатка (Fiber)", "Суточное потребление пищевых волокон (г).", None),
    "dietary-sugar": ("Сахар (Sugar)", "Суточное потребление сахара (г).", None),
    "dietary-sodium": ("Натрий (Sodium)", "Суточное потребление натрия (мг).", None),
    "dietary-cholesterol": ("Холестерин (Cholesterol)", "Суточное потребление холестерина (мг).", None),
    "dietary-fat-saturated": ("Насыщенные жиры (Saturated Fat)", "Суточное потребление насыщенных жиров (г).", None),
    "dietary-fat-monounsaturated": ("Мононенасыщенные жиры (Mono Fat)", "Суточное потребление мононенасыщенных жиров (г).", None),
    "dietary-fat-polyunsaturated": ("Полиненасыщенные жиры (Poly Fat)", "Суточное потребление полиненасыщенных жиров (г).", None),
    "dietary-calcium": ("Кальций (Calcium)", "Суточное потребление кальция (мг).", None),
    "dietary-iron": ("Железо (Iron)", "Суточное потребление железа (мг).", None),
    "dietary-potassium": ("Калий (Potassium)", "Суточное потребление калия (мг).", None),
    "dietary-magnesium": ("Магний (Magnesium)", "Суточное потребление магния (мг).", None),
    "dietary-zinc": ("Цинк (Zinc)", "Суточное потребление цинка (мг).", None),
    "dietary-vitamin-a": ("Витамин A (Vitamin A)", "Суточное потребление витамина A.", None),
    "dietary-vitamin-b6": ("Витамин B6 (Vitamin B6)", "Суточное потребление витамина B6.", None),
    "dietary-vitamin-b12": ("Витамин B12 (Vitamin B12)", "Суточное потребление витамина B12.", None),
    "dietary-vitamin-c": ("Витамин C (Vitamin C)", "Суточное потребление витамина C.", None),
    "dietary-vitamin-d": ("Витамин D (Vitamin D)", "Суточное потребление витамина D.", None),
    "dietary-vitamin-e": ("Витамин E (Vitamin E)", "Суточное потребление витамина E.", None),
    "dietary-vitamin-k": ("Витамин K (Vitamin K)", "Суточное потребление витамина K.", None),

    # ── Other Data ────────────────────────────────────────────────────────────
    "number-of-times-fallen": (
        "Зафиксированные падения (Falls)",
        "Количество событий падения, зафиксированных датчиками Apple Watch.",
        None,
    ),
}

RU_WORKOUT_TYPES: dict[str, str] = {
    "Outdoor Run": "Бег на улице",
    "Indoor Run": "Беговая дорожка",
    "Run": "Бег",
    "Outdoor Cycling": "Велосипед на улице",
    "Indoor Cycling": "Велотренажёр",
    "Cycling": "Велосипед",
    "Outdoor Walk": "Ходьба на улице",
    "Indoor Walk": "Ходьба в помещении",
    "Walk": "Ходьба",
    "Swim": "Плавание",
    "Strength Training": "Силовая тренировка",
    "Functional Strength": "Функциональная тренировка",
    "HIIT": "ВИИТ (HIIT)",
    "Core Training": "Кор-тренировка",
    "Yoga": "Йога",
    "Hike": "Поход",
    "Rowing": "Гребля",
    "Elliptical": "Эллипс",
    "Stair Climbing": "Подъём по лестнице",
    "Mixed Cardio": "Смешанное кардио",
    "Cooldown": "Заминка",
    "Flexibility": "Растяжка",
    "Cross Training": "Кросс-тренинг",
    "Mobility": "Мобильность",
    "Table Tennis": "Настольный теннис",
    "Soccer": "Футбол",
    "Basketball": "Баскетбол",
    "Paddle Sports": "Водные виды (SUP / каяк)",
    "Jump Rope": "Скакалка",
    "Snow Sports": "Зимний спорт",
    "Skating Sports": "Коньки / ролики",
    "Mind and Body": "Разум и тело",
    "Pilates": "Пилатес",
    "Barre": "Барре",
    "Dance": "Танцы",
    "Cardio Dance": "Кардиотанцы",
    "Social Dance": "Танцы",
    "Tennis": "Теннис",
    "Badminton": "Бадминтон",
    "Pickleball": "Пиклбол",
    "Squash": "Сквош",
    "Boxing": "Бокс",
    "Kickboxing": "Кикбоксинг",
    "Martial Arts": "Единоборства",
    "Climbing": "Скалолазание",
    "Golf": "Гольф",
    "Downhill Skiing": "Горные лыжи",
    "Cross Country Skiing": "Беговые лыжи",
    "Snowboarding": "Сноуборд",
    "Surfing Sports": "Сёрфинг",
    "Sailing": "Парусный спорт",
    "Volleyball": "Волейбол",
    "Baseball": "Бейсбол",
    "Softball": "Софтбол",
    "American Football": "Американский футбол",
    "Australian Football": "Австралийский футбол",
    "Rugby": "Регби",
    "Hockey": "Хоккей",
    "Lacrosse": "Лакросс",
    "Cricket": "Крикет",
    "Fencing": "Фехтование",
    "Archery": "Стрельба из лука",
    "Gymnastics": "Гимнастика",
    "Track and Field": "Лёгкая атлетика",
    "Play": "Активные игры",
    "Preparation and Recovery": "Разминка и восстановление",
    "Step Training": "Степ-аэробика",
    "Stairs": "Лестница",
    "Tai Chi": "Тай-чи",
    "Water Fitness": "Аквааэробика",
    "Water Polo": "Водное поло",
    "Water Sports": "Водные виды спорта",
    "Wrestling": "Борьба",
    "Fitness Gaming": "Фитнес-игры",
    "Swim Bike Run": "Триатлон",
    "Transition": "Транзитная зона",
    "Underwater Diving": "Дайвинг",
    "Disc Sports": "Фрисби",
    "Equestrian Sports": "Конный спорт",
    "Fishing": "Рыбалка",
    "Handball": "Гандбол",
    "Hunting": "Охота",
    "Bowling": "Боулинг",
    "Curling": "Кёрлинг",
    "Racquetball": "Ракетбол",
    "Hand Cycling": "Хэндбайк",
    "Wheelchair Walk Pace": "Коляска (ходьба)",
    "Wheelchair Run Pace": "Коляска (бег)",
    "Outdoor Swim": "Плавание на открытой воде",
    "Indoor Swim": "Плавание в бассейне",
    "Open Water Swim": "Плавание на открытой воде",
    "Pool Swim": "Плавание в бассейне",
    "Strength": "Силовая тренировка",
    "Trainer": "Велостанок",
    "Treadmill": "Беговая дорожка",
    "Other Workout": "Другая тренировка",
}

_RU_WORKOUT_TYPES_LOWER: dict[str, str] = {k.lower(): v for k, v in RU_WORKOUT_TYPES.items()}

RU_ACWR_RISK: dict[str, str] = {
    "Insufficient data": "Недостаточно данных",
    "⚠️ Danger": "⚠️ Риск перегрузки",
    "🟡 High": "🟡 Повышенная",
    "✅ Sweet Spot": "✅ Оптимум",
    "🔵 Low": "🔵 Низкая",
    "⬇️ Detraining": "⬇️ Детренированность",
}


def localize_category_name(name: str, lang: str) -> str:
    if lang != "ru":
        return name
    return RU_CATEGORIES.get(name, name)


def _normalize_gender(gender: Optional[str]) -> str:
    return "female" if (gender or "").strip().lower() == "female" else "male"


def _apply_ru_gender(text: str, gender: str) -> str:
    if _normalize_gender(gender) != "female":
        return text
    out = re.sub(r"\bГОТОВ\b", "ГОТОВА", text)
    out = re.sub(r"\bГотов\b", "Готова", out)
    out = re.sub(r"\bготов\b", "готова", out)
    return out


_RMSSD_FALLBACK: tuple[str, str, Optional[str]] = (
    "Вариабельность сердечного ритма (HRV RMSSD)",
    "Корень из среднего квадрата разностей соседних межпульсовых интервалов (RMSSD) - чувствительный маркер парасимпатического восстановления.",
    None,
)


_HEALTHKIT_FALLBACK_DESC_RE = re.compile(
    r"^Apple HealthKit metric \(([^)]+)\) imported from health records\.$"
)


def localize_metric(metric: dict[str, Any], lang: str, gender: str = "male") -> dict[str, Any]:
    if lang != "ru":
        return metric
    out = dict(metric)
    out["category"] = localize_category_name(str(out.get("category", "")), lang)
    sk = str(out.get("short_key", ""))
    code_lower = str(out.get("code", "")).lower()
    if sk in RU_METRICS:
        title, desc, meth = RU_METRICS[sk]
        out["display_name"] = title
        if "description" in out:
            out["description"] = _apply_ru_gender(desc, gender)
        if "methodology" in out and meth is not None:
            out["methodology"] = _apply_ru_gender(meth, gender)
    elif "rmssd" in sk.lower() or "rmssd" in code_lower:
        title, desc, _ = _RMSSD_FALLBACK
        out["display_name"] = title
        if "description" in out and not out.get("description"):
            out["description"] = _apply_ru_gender(desc, gender)
    elif "description" in out and isinstance(out.get("description"), str):
        m_desc = _HEALTHKIT_FALLBACK_DESC_RE.match(out["description"].strip())
        if m_desc:
            out["description"] = f"Показатель Apple HealthKit ({m_desc.group(1)}), импортированный из истории здоровья."
    return out


def localize_workout_type(display_type: str, lang: str) -> str:
    if lang != "ru":
        return display_type
    return RU_WORKOUT_TYPES.get(display_type) or _RU_WORKOUT_TYPES_LOWER.get(
        display_type.lower(), display_type
    )


def localize_acwr_risk(risk: Optional[str], lang: str) -> Optional[str]:
    if lang != "ru" or risk is None:
        return risk
    return RU_ACWR_RISK.get(risk, risk)


def localize_readiness_reason(reason: str, lang: str, gender: str = "male") -> str:
    r = reason.replace("\u2014", "-")
    if lang != "ru":
        return r

    r = re.sub(
        r"Resting HR elevated: (\d+) bpm \((\+[\d.]+) vs ([\d.]+) baseline\) - elevated physiological strain or incomplete recovery",
        r"Повышенный пульс покоя: \1 уд/мин (\2 к базе \3) - повышенная физиологическая нагрузка или недовосстановление",
        r,
    )
    r = re.sub(
        r"Wrist temperature mildly elevated \((\+[\d.]+°C) vs baseline\) - monitor recovery and how you feel",
        r"Умеренно повышена температура запястья (\1 к базе) - следите за восстановлением и самочувствием",
        r,
    )
    replacements = [
        ("(Normal / well recovered)", "(Норма / хорошее восстановление)"),
        ("(Slightly below baseline)", "(Чуть ниже базового уровня)"),
        ("(Sustained fatigue / impaired recovery)", "(Устойчивая усталость / сниженное восстановление)"),
        ("isolated low day:", "разовый провал:"),
        ("recent days below threshold", "недавних дней ниже порога"),
        ("recent days low", "недавних дней ниже нормы"),
        ("Recovery Score", "Оценка восстановления"),
        ("HRV 7-day trend below normal range", "7-дневный тренд HRV ниже нормы"),
        ("HRV 7-day trend within normal range", "7-дневный тренд HRV в норме"),
        ("ACWR not available (baseline building)", "ACWR пока недоступен (набор базы)"),
        ("(Spike in acute load / elevated injury risk)", "(Скачок острой нагрузки / повышенный риск травм)"),
        ("in optimal zone", "в оптимальной зоне"),
        ("elevated", "повышен"),
        ("- prioritize easy aerobic volume", "- приоритет лёгкому аэробному объёму"),
        ("(Low acute training stimulus)", "(Низкий текущий тренировочный стимул)"),
        ("Asymmetry data not available", "Нет данных по асимметрии"),
        ("Gait Asymmetry", "Асимметрия ходьбы"),
        ("- High biomechanical risk", "- высокий биомеханический риск"),
        ("- Monitor running mechanics", "- следите за техникой бега"),
        (
            "Wrist temperature spike above baseline - elevated physiological strain (consider rest and monitor how you feel)",
            "Скачок температуры запястья выше базы - повышенная физиологическая нагрузка (рассмотрите отдых и следите за самочувствием)",
        ),
        (
            "Respiratory rate spike above baseline - elevated physiological strain or high fatigue",
            "Скачок частоты дыхания выше базы - повышенная физиологическая нагрузка или высокая усталость",
        ),
        (
            "Cycle-aware baselines active (luteal phase)",
            "Учитываются фазовые базовые линии цикла (лютеиновая фаза)",
        ),
        (
            "Cycle-aware baselines active (follicular phase)",
            "Учитываются фазовые базовые линии цикла (фолликулярная фаза)",
        ),
    ]
    for src, dst in replacements:
        r = r.replace(src, dst)
    r = re.sub(r"on (\d+/\d+) days", r"за \1 дней", r)
    return _apply_ru_gender(r, gender)
