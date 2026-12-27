"""Thread-safe local JSON storage for Daily Journal tags and daily entries."""

from __future__ import annotations

import copy
import json
import re
import secrets
import threading
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

from app.storage import (
    get_display_config_path,
    get_journal_entries_path,
    get_journal_tags_path,
)

_LOCK = threading.RLock()

VALID_SENTIMENTS = ("positive", "negative", "neutral")

UNCATEGORIZED_CATEGORY_ID = "uncategorized"
UNCATEGORIZED_CATEGORY: dict[str, Any] = {
    "id": UNCATEGORIZED_CATEGORY_ID,
    "name_en": "Uncategorized",
    "name_ru": "Без категории",
    "system": True,
}

DEFAULT_JOURNAL_CATEGORIES: list[dict[str, str]] = [
    {"id": "sleep", "name_en": "Sleep & Routine", "name_ru": "Сон и режим"},
    {"id": "nutrition", "name_en": "Nutrition & Substances", "name_ru": "Питание и вещества"},
    {"id": "recovery", "name_en": "Recovery & Habits", "name_ru": "Восстановление и привычки"},
    {"id": "health", "name_en": "Health & Symptoms", "name_ru": "Здоровье и самочувствие"},
    {"id": "supplements", "name_en": "Supplements", "name_ru": "Добавки"},
    {"id": "lifestyle", "name_en": "Stress, Travel & Life", "name_ru": "Стресс, поездки и жизнь"},
    {"id": "training", "name_en": "Training Context", "name_ru": "Контекст тренировок"},
]

JOURNAL_CATEGORIES = DEFAULT_JOURNAL_CATEGORIES
DEFAULT_CATEGORY_IDS = {c["id"] for c in DEFAULT_JOURNAL_CATEGORIES}


def _tag(
    tag_id: str,
    label_en: str,
    label_ru: str,
    category: str,
    sentiment: str,
    private: bool = False,
) -> dict[str, Any]:
    return {
        "id": tag_id,
        "label_en": label_en,
        "label_ru": label_ru,
        "category": category,
        "sentiment": sentiment,
        "private": private,
    }


DEFAULT_JOURNAL_TAGS: list[dict[str, Any]] = [
    # Sleep & Routine
    _tag("early_bedtime", "Early bedtime", "Ранний отбой", "sleep", "positive"),
    _tag("nap", "Nap", "Дневной сон", "sleep", "positive"),
    _tag("no_screens", "No screens before bed", "Без экранов перед сном", "sleep", "positive"),
    _tag("cool_room", "Cool bedroom", "Прохладная спальня", "sleep", "positive"),
    _tag("sleep_mask", "Mask / earplugs", "Маска / беруши", "sleep", "positive"),
    _tag("late_bedtime", "Late bedtime", "Поздний отбой", "sleep", "negative"),
    _tag("early_wake", "Short sleep / early wake", "Недосып / ранний подъём", "sleep", "negative"),
    _tag("fragmented_sleep", "Fragmented sleep", "Прерывистый сон", "sleep", "negative"),
    _tag("late_screens", "Screens before bed", "Экраны перед сном", "sleep", "negative"),
    _tag("hot_room", "Hot bedroom", "Жарко в спальне", "sleep", "negative"),
    _tag("late_workout", "Late workout", "Поздняя тренировка", "sleep", "negative"),
    # Nutrition & Substances
    _tag("healthy_eating", "Healthy eating", "Здоровое питание", "nutrition", "positive"),
    _tag("hydration", "Hydration", "Много воды", "nutrition", "positive"),
    _tag("carb_loading", "Carb loading", "Углеводная загрузка", "nutrition", "positive"),
    _tag("fasting", "Intermittent fasting", "Интервальное голодание", "nutrition", "positive"),
    _tag("alcohol", "Alcohol", "Алкоголь", "nutrition", "negative"),
    _tag("late_caffeine", "Late caffeine", "Поздний кофеин", "nutrition", "negative"),
    _tag("late_dinner", "Late dinner", "Поздний ужин", "nutrition", "negative"),
    _tag("overeating", "Overeating", "Переедание", "nutrition", "negative"),
    _tag("fast_food", "Fast food", "Фастфуд", "nutrition", "negative"),
    _tag("high_sugar", "High sugar", "Много сахара", "nutrition", "negative"),
    _tag("dehydration", "Dehydration", "Обезвоживание", "nutrition", "negative"),
    # Recovery & Habits
    _tag("sauna", "Sauna", "Сауна / баня", "recovery", "positive"),
    _tag("cold_shower", "Cold shower", "Холодный душ", "recovery", "positive"),
    _tag("massage", "Massage", "Массаж", "recovery", "positive"),
    _tag("stretching", "Stretching / foam roll", "Растяжка / ролл", "recovery", "positive"),
    _tag("breathwork", "Meditation", "Медитация", "recovery", "positive"),
    _tag("walk", "Walk", "Прогулка", "recovery", "positive"),
    _tag("rest_day", "Full rest day", "День полного отдыха", "recovery", "positive"),
    # Health & Symptoms
    _tag("feeling_great", "Feeling great", "Отличное самочувствие", "health", "positive"),
    _tag("illness", "Illness", "Болезнь", "health", "negative"),
    _tag("fever", "Fever", "Температура", "health", "negative"),
    _tag("sore_throat", "Sore throat / runny nose", "Боль в горле / насморк", "health", "negative"),
    _tag("headache", "Headache", "Головная боль", "health", "negative"),
    _tag("allergy", "Allergy", "Аллергия", "health", "negative"),
    _tag("gi_issues", "GI issues", "Проблемы с ЖКТ", "health", "negative"),
    _tag("fatigue", "Fatigue / low energy", "Упадок сил", "health", "negative"),
    _tag("muscle_soreness", "Muscle soreness", "Крепатура", "health", "negative"),
    _tag("injury", "Injury", "Травма", "health", "negative"),
    _tag("joint_pain", "Joint pain", "Боль в суставе", "health", "negative"),
    _tag("painkiller", "Painkiller / NSAID", "Обезболивающее (НПВС)", "health", "negative"),
    _tag("medication", "Medication", "Лекарства", "health", "negative"),
    _tag("antibiotics", "Antibiotics", "Антибиотики", "health", "negative"),
    # Supplements
    _tag("vitamin_c", "Vitamin C", "Витамин C", "supplements", "neutral"),
    _tag("vitamin_d", "Vitamin D", "Витамин D", "supplements", "neutral"),
    _tag("iron", "Iron", "Железо", "supplements", "neutral"),
    _tag("creatine", "Creatine", "Креатин", "supplements", "neutral"),
    _tag("protein", "Protein", "Протеин", "supplements", "neutral"),
    # Stress, Travel & Life
    _tag("vacation", "Vacation", "Отпуск", "lifestyle", "positive"),
    _tag("work_stress", "Stress", "Стресс", "lifestyle", "negative"),
    _tag("overtime", "Overtime / crunch", "Аврал / переработка", "lifestyle", "negative"),
    _tag("business_trip", "Business trip", "Командировка", "lifestyle", "negative"),
    _tag("flight", "Flight", "Перелёт", "lifestyle", "negative"),
    _tag("jet_lag", "Jet lag", "Джетлаг", "lifestyle", "negative"),
    _tag("hot_weather", "Hot / humid weather", "Жара / духота", "lifestyle", "negative"),
    _tag("sex", "Sex", "Секс", "lifestyle", "neutral", private=True),
    _tag("high_altitude", "High altitude", "Горы / высота", "lifestyle", "neutral"),
    # Training Context
    _tag("race_day", "Race day", "Старт / забег", "training", "neutral"),
    _tag("new_shoes", "New running shoes", "Новые кроссовки", "training", "neutral"),
    _tag("tough_weather_run", "Run in heat", "Бег по жаре", "training", "neutral"),
    _tag("treadmill", "Treadmill", "Беговая дорожка", "training", "neutral"),
]

_CYRILLIC_MAP: dict[str, str] = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e",
    "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "kh", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "shch",
    "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
}


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _atomic_write_json(path: Path, payload: dict[str, Any], mode: int = 0o600) -> None:
    from app.fs_atomic import atomic_write_json

    atomic_write_json(path, payload, mode=mode, ensure_ascii=False)


def _sanitize_category_dict(raw: Any) -> Optional[dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    cat_id = str(raw.get("id") or "").strip()
    if (
        not cat_id
        or cat_id == UNCATEGORIZED_CATEGORY_ID
        or len(cat_id) > 80
        or not re.match(r"^[A-Za-z0-9_-]+$", cat_id)
    ):
        return None
    name_en = str(raw.get("name_en") or "").strip()[:80]
    name_ru = str(raw.get("name_ru") or "").strip()[:80]
    if not name_en and not name_ru:
        return None
    if not name_en:
        name_en = name_ru
    if not name_ru:
        name_ru = name_en
    return {
        "id": cat_id,
        "name_en": name_en,
        "name_ru": name_ru,
    }


def _sanitize_tag_dict(
    raw: Any,
    valid_category_ids: Optional[set[str]] = None,
) -> Optional[dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    tag_id = str(raw.get("id") or "").strip()
    if not tag_id or len(tag_id) > 80 or not re.match(r"^[A-Za-z0-9_-]+$", tag_id):
        return None
    label_en = str(raw.get("label_en") or "").strip()
    label_ru = str(raw.get("label_ru") or "").strip()
    if not label_en and not label_ru:
        return None
    if not label_en:
        label_en = label_ru
    if not label_ru:
        label_ru = label_en
    allowed_cats = valid_category_ids if valid_category_ids is not None else DEFAULT_CATEGORY_IDS
    category = str(raw.get("category") or UNCATEGORIZED_CATEGORY_ID).strip()
    if category != UNCATEGORIZED_CATEGORY_ID and category not in allowed_cats:
        category = UNCATEGORIZED_CATEGORY_ID
    sentiment = str(raw.get("sentiment") or "neutral").strip().lower()
    if sentiment not in VALID_SENTIMENTS:
        sentiment = "neutral"
    return {
        "id": tag_id,
        "label_en": label_en[:80],
        "label_ru": label_ru[:80],
        "category": category,
        "sentiment": sentiment,
        "private": bool(raw.get("private", False)),
    }


def _slugify_tag_id(label_en: str, label_ru: str, existing_ids: set[str]) -> str:
    source = (label_en or label_ru).strip().lower()
    translit = "".join(_CYRILLIC_MAP.get(ch, ch) for ch in source)
    slug = re.sub(r"[^a-z0-9]+", "_", translit).strip("_")[:48]
    if not slug:
        slug = f"custom_{secrets.token_hex(3)}"
    candidate = slug
    idx = 2
    while candidate in existing_ids:
        candidate = f"{slug}_{idx}"
        idx += 1
    return candidate


def _validate_day(day: str) -> str:
    s = day.strip()
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", s):
        raise ValueError("Invalid date format; expected YYYY-MM-DD.")
    date.fromisoformat(s)
    return s


MAX_NOTE_LENGTH = 16000


def _clean_entry_dict(raw: Any) -> Optional[dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    raw_tags = raw.get("tags") or []
    cleaned_tags: list[str] = []
    seen: set[str] = set()
    if isinstance(raw_tags, list):
        for item in raw_tags:
            tid = str(item or "").strip()
            if tid and tid not in seen:
                seen.add(tid)
                cleaned_tags.append(tid)
    note = str(raw.get("note") or "").strip()[:MAX_NOTE_LENGTH]
    share_with_ai = bool(raw.get("share_with_ai", True))
    if not cleaned_tags and not note and share_with_ai:
        return None
    updated_at = str(raw.get("updated_at") or _utc_now_iso())
    return {
        "tags": cleaned_tags,
        "note": note,
        "share_with_ai": share_with_ai,
        "updated_at": updated_at,
    }


def load_catalog() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Load editable categories & tags catalog; seed defaults once on first run."""
    path = get_journal_tags_path()
    with _LOCK:
        if not path.exists():
            seeded_cats = copy.deepcopy(DEFAULT_JOURNAL_CATEGORIES)
            seeded_tags = copy.deepcopy(DEFAULT_JOURNAL_TAGS)
            _atomic_write_json(
                path,
                {"version": 1, "categories": seeded_cats, "tags": seeded_tags},
                mode=0o600,
            )
            return seeded_cats, seeded_tags
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return copy.deepcopy(DEFAULT_JOURNAL_CATEGORIES), copy.deepcopy(DEFAULT_JOURNAL_TAGS)

        if not isinstance(data, dict):
            return copy.deepcopy(DEFAULT_JOURNAL_CATEGORIES), copy.deepcopy(DEFAULT_JOURNAL_TAGS)

        raw_cats = data.get("categories")
        if isinstance(raw_cats, list):
            cleaned_cats: list[dict[str, Any]] = []
            seen_cats: set[str] = set()
            for item in raw_cats:
                c = _sanitize_category_dict(item)
                if c and c["id"] not in seen_cats:
                    seen_cats.add(c["id"])
                    cleaned_cats.append(c)
        else:
            cleaned_cats = copy.deepcopy(DEFAULT_JOURNAL_CATEGORIES)
            seen_cats = {c["id"] for c in cleaned_cats}

        raw_tags = data.get("tags")
        if not isinstance(raw_tags, list):
            cleaned_tags = copy.deepcopy(DEFAULT_JOURNAL_TAGS)
        else:
            cleaned_tags = []
            seen_tags: set[str] = set()
            for item in raw_tags:
                t = _sanitize_tag_dict(item, valid_category_ids=seen_cats)
                if t and t["id"] not in seen_tags:
                    seen_tags.add(t["id"])
                    cleaned_tags.append(t)

        return cleaned_cats, cleaned_tags


def save_catalog(
    categories: list[dict[str, Any]],
    tags: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    path = get_journal_tags_path()
    with _LOCK:
        cleaned_cats: list[dict[str, Any]] = []
        seen_cats: set[str] = set()
        for item in categories:
            c = _sanitize_category_dict(item)
            if c and c["id"] not in seen_cats:
                seen_cats.add(c["id"])
                cleaned_cats.append(c)

        cleaned_tags: list[dict[str, Any]] = []
        seen_tags: set[str] = set()
        for item in tags:
            t = _sanitize_tag_dict(item, valid_category_ids=seen_cats)
            if t and t["id"] not in seen_tags:
                seen_tags.add(t["id"])
                cleaned_tags.append(t)

        _atomic_write_json(
            path,
            {"version": 1, "categories": cleaned_cats, "tags": cleaned_tags},
            mode=0o600,
        )
        return cleaned_cats, cleaned_tags


def load_tags() -> list[dict[str, Any]]:
    """Load editable tag catalog."""
    _, tags = load_catalog()
    return tags


def save_tags(tags: list[dict[str, Any]]) -> list[dict[str, Any]]:
    with _LOCK:
        cats, _ = load_catalog()
        _, saved_tags = save_catalog(cats, tags)
        return saved_tags


def add_category(
    name_en: str = "",
    name_ru: str = "",
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    en = name_en.strip()[:80]
    ru = name_ru.strip()[:80]
    if not en and not ru:
        raise ValueError("Category name must not be empty.")
    if not en:
        en = ru
    if not ru:
        ru = en

    with _LOCK:
        cats, tags = load_catalog()
        existing_ids = {c["id"] for c in cats} | {UNCATEGORIZED_CATEGORY_ID}
        cat_id = _slugify_tag_id(en, ru, existing_ids)
        new_cat = {"id": cat_id, "name_en": en, "name_ru": ru}
        cats.append(new_cat)
        saved_cats, _ = save_catalog(cats, tags)
        return new_cat, saved_cats


def update_category(
    cat_id: str,
    name_en: Optional[str] = None,
    name_ru: Optional[str] = None,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    if cat_id == UNCATEGORIZED_CATEGORY_ID:
        raise ValueError("Built-in 'Uncategorized' group cannot be modified.")
    with _LOCK:
        cats, tags = load_catalog()
        target: Optional[dict[str, Any]] = None
        for c in cats:
            if c["id"] == cat_id:
                target = c
                break
        if target is None:
            raise KeyError(f"Category '{cat_id}' not found.")

        if name_en is not None:
            val = name_en.strip()[:80]
            if not val:
                raise ValueError("Category name_en must not be empty.")
            target["name_en"] = val
        if name_ru is not None:
            val = name_ru.strip()[:80]
            if not val:
                raise ValueError("Category name_ru must not be empty.")
            target["name_ru"] = val

        saved_cats, _ = save_catalog(cats, tags)
        updated = next(c for c in saved_cats if c["id"] == cat_id)
        return updated, saved_cats


def delete_category(
    cat_id: str,
    target_category_id: Optional[str] = None,
    new_name_en: Optional[str] = None,
    new_name_ru: Optional[str] = None,
) -> dict[str, Any]:
    if cat_id == UNCATEGORIZED_CATEGORY_ID:
        raise ValueError("Built-in 'Uncategorized' group cannot be deleted.")
    with _LOCK:
        cats, tags = load_catalog()
        remaining_cats = [c for c in cats if c["id"] != cat_id]
        if len(remaining_cats) == len(cats):
            raise KeyError(f"Category '{cat_id}' not found.")

        new_en = (new_name_en or "").strip()[:80]
        new_ru = (new_name_ru or "").strip()[:80]
        dest_id = UNCATEGORIZED_CATEGORY_ID

        if new_en or new_ru:
            if not new_en:
                new_en = new_ru
            if not new_ru:
                new_ru = new_en
            existing_ids = {c["id"] for c in remaining_cats} | {UNCATEGORIZED_CATEGORY_ID}
            dest_id = _slugify_tag_id(new_en, new_ru, existing_ids)
            remaining_cats.append({"id": dest_id, "name_en": new_en, "name_ru": new_ru})
        elif target_category_id is not None and target_category_id.strip():
            cand = target_category_id.strip()
            if cand == cat_id:
                raise ValueError("Target category cannot be the category being deleted.")
            remaining_ids = {c["id"] for c in remaining_cats}
            if cand != UNCATEGORIZED_CATEGORY_ID and cand not in remaining_ids:
                raise ValueError(f"Target category '{cand}' does not exist.")
            dest_id = cand

        moved_count = 0
        for tag in tags:
            if tag.get("category") == cat_id:
                tag["category"] = dest_id
                moved_count += 1

        saved_cats, saved_tags = save_catalog(remaining_cats, tags)
        return {
            "deleted": True,
            "moved_count": moved_count,
            "target_category_id": dest_id,
            "categories": saved_cats,
            "tags": saved_tags,
        }


def add_tag(
    label_en: str = "",
    label_ru: str = "",
    category: str = "lifestyle",
    sentiment: str = "neutral",
    private: bool = False,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    en = label_en.strip()[:80]
    ru = label_ru.strip()[:80]
    if not en and not ru:
        raise ValueError("Tag name must not be empty.")
    if not en:
        en = ru
    if not ru:
        ru = en
    sent = sentiment.strip().lower()
    if sent not in VALID_SENTIMENTS:
        raise ValueError(f"Invalid sentiment '{sent}'.")

    with _LOCK:
        cats, tags = load_catalog()
        cat = category.strip()
        valid_cats = {c["id"] for c in cats} | {UNCATEGORIZED_CATEGORY_ID}
        if cat not in valid_cats:
            raise ValueError(f"Unknown category '{cat}'.")
        existing_ids = {t["id"] for t in tags}
        tag_id = _slugify_tag_id(en, ru, existing_ids)
        new_tag = _tag(tag_id, en, ru, cat, sent, private=bool(private))
        tags.append(new_tag)
        _, saved = save_catalog(cats, tags)
        return new_tag, saved


def update_tag(tag_id: str, patch: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    with _LOCK:
        cats, tags = load_catalog()
        valid_cats = {c["id"] for c in cats} | {UNCATEGORIZED_CATEGORY_ID}
        target: Optional[dict[str, Any]] = None
        for t in tags:
            if t["id"] == tag_id:
                target = t
                break
        if target is None:
            raise KeyError(f"Tag '{tag_id}' not found.")

        if "label_en" in patch and patch["label_en"] is not None:
            val = str(patch["label_en"]).strip()[:80]
            if not val:
                raise ValueError("Tag label_en must not be empty.")
            target["label_en"] = val
        if "label_ru" in patch and patch["label_ru"] is not None:
            val = str(patch["label_ru"]).strip()[:80]
            if not val:
                raise ValueError("Tag label_ru must not be empty.")
            target["label_ru"] = val
        if "category" in patch and patch["category"] is not None:
            cat = str(patch["category"]).strip()
            if cat not in valid_cats:
                raise ValueError(f"Unknown category '{cat}'.")
            target["category"] = cat
        if "sentiment" in patch and patch["sentiment"] is not None:
            sent = str(patch["sentiment"]).strip().lower()
            if sent not in VALID_SENTIMENTS:
                raise ValueError(f"Invalid sentiment '{sent}'.")
            target["sentiment"] = sent
        if "private" in patch and patch["private"] is not None:
            target["private"] = bool(patch["private"])

        _, saved = save_catalog(cats, tags)
        updated = next(t for t in saved if t["id"] == tag_id)
        return updated, saved


def delete_tag(tag_id: str, purge_entries: bool = False) -> dict[str, Any]:
    with _LOCK:
        tags = load_tags()
        remaining = [t for t in tags if t["id"] != tag_id]
        if len(remaining) == len(tags):
            raise KeyError(f"Tag '{tag_id}' not found.")
        saved_tags = save_tags(remaining)

        entries = load_entries()
        if purge_entries:
            changed = False
            cleaned_entries: dict[str, dict[str, Any]] = {}
            for day_key, entry in entries.items():
                old_tags = entry.get("tags") or []
                if tag_id in old_tags:
                    changed = True
                    next_tags = [tid for tid in old_tags if tid != tag_id]
                    cleaned = _clean_entry_dict({**entry, "tags": next_tags})
                    if cleaned is not None:
                        cleaned_entries[day_key] = cleaned
                else:
                    cleaned_entries[day_key] = entry
            if changed:
                entries = _save_entries(cleaned_entries)

        freq = compute_frequent_tags(entries, saved_tags)
        return {
            "deleted": True,
            "tags": saved_tags,
            "entries": entries,
            "frequent_tag_ids": freq,
        }


def reset_default_tags(replace: bool = False) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    with _LOCK:
        if replace:
            return save_catalog(
                copy.deepcopy(DEFAULT_JOURNAL_CATEGORIES),
                copy.deepcopy(DEFAULT_JOURNAL_TAGS),
            )
        cats, current_tags = load_catalog()
        existing_cats = {c["id"] for c in cats}
        for default_cat in DEFAULT_JOURNAL_CATEGORIES:
            if default_cat["id"] not in existing_cats:
                cats.append(copy.deepcopy(default_cat))
                existing_cats.add(default_cat["id"])

        existing_tags = {t["id"] for t in current_tags}
        for default_tag in DEFAULT_JOURNAL_TAGS:
            if default_tag["id"] not in existing_tags:
                current_tags.append(copy.deepcopy(default_tag))
                existing_tags.add(default_tag["id"])
        return save_catalog(cats, current_tags)


def load_entries() -> dict[str, dict[str, Any]]:
    path = get_journal_entries_path()
    with _LOCK:
        if not path.exists():
            return {}
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return {}
        raw_entries = data.get("entries") if isinstance(data, dict) else None
        if not isinstance(raw_entries, dict):
            return {}
        cleaned: dict[str, dict[str, Any]] = {}
        for day_key, raw_entry in raw_entries.items():
            try:
                norm_day = _validate_day(str(day_key))
            except ValueError:
                continue
            entry = _clean_entry_dict(raw_entry)
            if entry is not None:
                cleaned[norm_day] = entry
        return dict(sorted(cleaned.items()))


def _save_entries(entries: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    path = get_journal_entries_path()
    ordered = dict(sorted(entries.items()))
    _atomic_write_json(path, {"version": 1, "entries": ordered}, mode=0o600)
    return ordered


def upsert_entry(
    day: str,
    tags: list[str],
    note: str = "",
    share_with_ai: bool = True,
) -> dict[str, Any]:
    norm_day = _validate_day(day)
    with _LOCK:
        entries = load_entries()
        cleaned = _clean_entry_dict(
            {
                "tags": tags,
                "note": note,
                "share_with_ai": share_with_ai,
                "updated_at": _utc_now_iso(),
            }
        )
        if cleaned is None:
            entries.pop(norm_day, None)
        else:
            entries[norm_day] = cleaned
        saved_entries = _save_entries(entries)
        tag_catalog = load_tags()
        freq = compute_frequent_tags(saved_entries, tag_catalog)
        return {
            "day": norm_day,
            "entry": saved_entries.get(norm_day),
            "frequent_tag_ids": freq,
        }


def delete_entry(day: str) -> dict[str, Any]:
    norm_day = _validate_day(day)
    with _LOCK:
        entries = load_entries()
        existed = norm_day in entries
        if existed:
            entries.pop(norm_day, None)
            entries = _save_entries(entries)
        tag_catalog = load_tags()
        freq = compute_frequent_tags(entries, tag_catalog)
        return {
            "deleted": existed,
            "frequent_tag_ids": freq,
        }


def compute_frequent_tags(
    entries: dict[str, dict[str, Any]],
    tags: list[dict[str, Any]],
    limit: int = 10,
) -> list[str]:
    order_index = {t["id"]: idx for idx, t in enumerate(tags)}
    counts: dict[str, int] = {}
    for entry in entries.values():
        for tid in entry.get("tags") or []:
            if tid in order_index:
                counts[tid] = counts.get(tid, 0) + 1
    ranked = sorted(counts.keys(), key=lambda tid: (-counts[tid], order_index[tid]))
    return ranked[:limit]


def get_journal_state() -> dict[str, Any]:
    with _LOCK:
        cats, tags = load_catalog()
        entries = load_entries()
        freq = compute_frequent_tags(entries, tags)
        return {
            "categories": cats,
            "tags": tags,
            "entries": entries,
            "frequent_tag_ids": freq,
            "tags_path": get_display_config_path("journal_tags.json"),
            "entries_path": get_display_config_path("journal.json"),
        }


def export_journal_bundle() -> dict[str, Any]:
    with _LOCK:
        cats, tags = load_catalog()
        return {
            "format": "corbase-journal-plain",
            "version": 1,
            "exported_at": _utc_now_iso(),
            "categories": cats,
            "tags": tags,
            "entries": load_entries(),
        }


def import_journal_bundle(bundle: dict[str, Any], mode: str = "merge") -> dict[str, Any]:
    if not isinstance(bundle, dict):
        raise ValueError("Invalid journal backup file.")
    raw_categories = bundle.get("categories")
    raw_tags = bundle.get("tags")
    raw_entries = bundle.get("entries")
    if raw_categories is not None and not isinstance(raw_categories, list):
        raise ValueError("Invalid 'categories' section in backup file.")
    if raw_tags is not None and not isinstance(raw_tags, list):
        raise ValueError("Invalid 'tags' section in backup file.")
    if raw_entries is not None and not isinstance(raw_entries, dict):
        raise ValueError("Invalid 'entries' section in backup file.")
    if raw_categories is None and raw_tags is None and raw_entries is None:
        raise ValueError("Backup file does not contain journal categories, tags, or entries.")

    with _LOCK:
        if mode == "replace":
            current_cats, current_tags = load_catalog()
            next_cats = raw_categories if raw_categories is not None else current_cats
            next_tags = raw_tags if raw_tags is not None else current_tags
            if raw_categories is not None or raw_tags is not None:
                save_catalog(next_cats, next_tags)
            if raw_entries is not None:
                cleaned_entries: dict[str, dict[str, Any]] = {}
                for day_key, raw_entry in raw_entries.items():
                    norm_day = _validate_day(str(day_key))
                    cleaned = _clean_entry_dict(raw_entry)
                    if cleaned is not None:
                        cleaned_entries[norm_day] = cleaned
                _save_entries(cleaned_entries)
        elif mode == "merge":
            current_cats, current_tags = load_catalog()
            if raw_categories is not None:
                cat_by_id = {c["id"]: c for c in current_cats}
                for raw_c in raw_categories:
                    sanitized_cat = _sanitize_category_dict(raw_c)
                    if not sanitized_cat:
                        continue
                    if sanitized_cat["id"] in cat_by_id:
                        idx = next(
                            i for i, item in enumerate(current_cats) if item["id"] == sanitized_cat["id"]
                        )
                        current_cats[idx] = sanitized_cat
                    else:
                        current_cats.append(sanitized_cat)
                    cat_by_id[sanitized_cat["id"]] = sanitized_cat
                save_catalog(current_cats, current_tags)
                current_cats, current_tags = load_catalog()

            if raw_tags is not None:
                valid_cat_ids = {c["id"] for c in current_cats}
                by_id = {t["id"]: t for t in current_tags}
                for raw_t in raw_tags:
                    sanitized = _sanitize_tag_dict(raw_t, valid_category_ids=valid_cat_ids)
                    if not sanitized:
                        continue
                    if sanitized["id"] in by_id:
                        idx = next(i for i, item in enumerate(current_tags) if item["id"] == sanitized["id"])
                        current_tags[idx] = sanitized
                    else:
                        current_tags.append(sanitized)
                    by_id[sanitized["id"]] = sanitized
                save_catalog(current_cats, current_tags)

            if raw_entries is not None:
                current_entries = load_entries()
                for day_key, raw_entry in raw_entries.items():
                    norm_day = _validate_day(str(day_key))
                    cleaned = _clean_entry_dict(raw_entry)
                    if cleaned is not None:
                        current_entries[norm_day] = cleaned
                _save_entries(current_entries)
        else:
            raise ValueError("Invalid import mode; expected 'merge' or 'replace'.")

        return get_journal_state()


def get_latest_shareable_entry(lang: str = "en") -> Optional[dict[str, Any]]:
    """Return the most recent shareable journal entry without sorting/copying all entries."""
    eff_lang = str(lang or "en").strip().lower()
    label_key = "label_ru" if eff_lang == "ru" else "label_en"
    path = get_journal_entries_path()
    with _LOCK:
        if not path.exists():
            return None
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return None
        raw_entries = data.get("entries") if isinstance(data, dict) else None
        if not isinstance(raw_entries, dict) or not raw_entries:
            return None
        tags = load_tags()

    tag_map = {t["id"]: t for t in tags}
    private_ids = {t["id"] for t in tags if t.get("private")}

    best_day: Optional[str] = None
    best_result: Optional[dict[str, Any]] = None
    for day_key, raw_entry in raw_entries.items():
        raw_day = str(day_key).strip()
        if best_day is not None and raw_day <= best_day:
            continue
        try:
            norm_day = _validate_day(raw_day)
        except ValueError:
            continue
        if best_day is not None and norm_day <= best_day:
            continue
        entry = _clean_entry_dict(raw_entry)
        if entry is None or entry.get("share_with_ai") is False:
            continue
        labels: list[str] = []
        for tid in entry.get("tags") or []:
            if tid in private_ids:
                continue
            tag_obj = tag_map.get(tid)
            if tag_obj is None:
                continue
            labels.append(str(tag_obj.get(label_key) or tag_obj.get("label_en") or tid))
        note_txt = str(entry.get("note") or "").strip()
        if not labels and not note_txt:
            continue
        best_day = norm_day
        best_result = {
            "day": norm_day,
            "tags": labels[:6],
            "note_preview": (note_txt[:260] + "...") if len(note_txt) > 260 else note_txt,
        }
    return best_result


def get_ai_safe_entries(
    days: int = 14,
    end_day: Optional[date] = None,
    max_items: int = 30,
    lang: Optional[str] = None,
) -> list[dict[str, Any]]:
    """
    Return AI-safe journal entries within the requested trailing window.
    Strictly respects the global share_journal_with_ai toggle, excludes days
    marked share_with_ai=False, and omits private or unknown tags.
    """
    from app.config_store.preferences import load_ai_preferences, load_ui_preferences

    if load_ai_preferences().get("share_journal_with_ai", True) is False:
        return []

    if lang is not None and lang.strip():
        eff_lang = lang.strip().lower()
    else:
        try:
            eff_lang = str(load_ui_preferences().get("lang") or "en").strip().lower()
        except Exception:
            eff_lang = "en"

    with _LOCK:
        tags = load_tags()
        entries = load_entries()

    if not entries:
        return []

    tag_map = {t["id"]: t for t in tags}
    private_ids = {t["id"] for t in tags if t.get("private")}

    anchor = end_day
    if anchor is None:
        try:
            max_entry_day = date.fromisoformat(max(entries.keys()))
            today = date.today()
            anchor = max(max_entry_day, today)
        except Exception:
            anchor = date.today()

    cutoff = anchor - timedelta(days=max(1, days) - 1)
    safe_rows: list[dict[str, Any]] = []

    for day_str in sorted(entries.keys(), reverse=True):
        try:
            d = date.fromisoformat(day_str)
        except ValueError:
            continue
        if d > anchor or d < cutoff:
            continue

        entry = entries[day_str]
        if entry.get("share_with_ai") is False:
            continue

        visible_labels: list[str] = []
        for tid in entry.get("tags") or []:
            if tid in private_ids:
                continue
            tag_obj = tag_map.get(tid)
            if tag_obj is None:
                # Never risk leaking a deleted private tag
                continue
            if eff_lang == "ru":
                label = tag_obj.get("label_ru") or tag_obj.get("label_en") or tid
            else:
                label = tag_obj.get("label_en") or tag_obj.get("label_ru") or tid
            visible_labels.append(str(label))

        note = (entry.get("note") or "").strip()
        if not visible_labels and not note:
            continue

        safe_rows.append(
            {
                "day": day_str,
                "tags": visible_labels,
                "note": note,
            }
        )
        if len(safe_rows) >= max_items:
            break

    return safe_rows


def format_ai_journal_block(
    end_day: Optional[date] = None,
    days: int = 14,
    max_days: int = 10,
    lang: Optional[str] = None,
) -> str:
    """Format compact plain-text Journal(Nd) block for AI snapshot injection."""
    safe_rows = get_ai_safe_entries(days=days, end_day=end_day, max_items=max_days, lang=lang)
    if not safe_rows:
        return ""
    lines = [f"Journal({days}d):"]
    for row in safe_rows:
        parts: list[str] = []
        if row["tags"]:
            parts.append("[" + ", ".join(row["tags"]) + "]")
        note = row["note"].replace("\n", " ").strip()
        if note:
            if len(note) > 160:
                note = note[:159].rstrip() + "…"
            parts.append(f'"{note}"')
        lines.append(f"  {row['day']}: {' '.join(parts)}")
    return "\n".join(lines)
