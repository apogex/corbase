"""Thread-safe local JSON storage for Daily Journal tags and daily entries."""

from __future__ import annotations

import copy
import json
import os
import re
import secrets
import tempfile
import threading
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

from app.config import get_settings

_LOCK = threading.RLock()

VALID_SENTIMENTS = ("positive", "negative", "neutral")

JOURNAL_CATEGORIES: list[dict[str, str]] = [
    {"id": "sleep", "name_en": "Sleep & Routine", "name_ru": "Сон и режим"},
    {"id": "nutrition", "name_en": "Nutrition & Substances", "name_ru": "Питание и вещества"},
    {"id": "recovery", "name_en": "Recovery & Habits", "name_ru": "Восстановление и привычки"},
    {"id": "health", "name_en": "Health & Symptoms", "name_ru": "Здоровье и самочувствие"},
    {"id": "supplements", "name_en": "Supplements", "name_ru": "Добавки"},
    {"id": "lifestyle", "name_en": "Stress, Travel & Life", "name_ru": "Стресс, поездки и жизнь"},
    {"id": "training", "name_en": "Training Context", "name_ru": "Контекст тренировок"},
]

VALID_CATEGORY_IDS = {c["id"] for c in JOURNAL_CATEGORIES}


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
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(payload, indent=2, ensure_ascii=False)
    fd, tmp_name = tempfile.mkstemp(prefix=".journal_", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(raw)
        os.chmod(tmp_name, mode)
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def _sanitize_tag_dict(raw: Any) -> Optional[dict[str, Any]]:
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
    category = str(raw.get("category") or "lifestyle").strip()
    if category not in VALID_CATEGORY_IDS:
        category = "lifestyle"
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
    note = str(raw.get("note") or "").strip()[:4000]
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


def load_tags() -> list[dict[str, Any]]:
    """Load editable tag catalog; auto-seed defaults only if file does not exist."""
    cfg = get_settings()
    path = Path(cfg.journal_tags_path)
    with _LOCK:
        if not path.exists():
            seeded = copy.deepcopy(DEFAULT_JOURNAL_TAGS)
            _atomic_write_json(path, {"version": 1, "tags": seeded}, mode=0o600)
            return seeded
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return copy.deepcopy(DEFAULT_JOURNAL_TAGS)
        raw_tags = data.get("tags") if isinstance(data, dict) else None
        if not isinstance(raw_tags, list):
            return copy.deepcopy(DEFAULT_JOURNAL_TAGS)
        cleaned: list[dict[str, Any]] = []
        seen: set[str] = set()
        for item in raw_tags:
            t = _sanitize_tag_dict(item)
            if t and t["id"] not in seen:
                seen.add(t["id"])
                cleaned.append(t)
        return cleaned


def save_tags(tags: list[dict[str, Any]]) -> list[dict[str, Any]]:
    cfg = get_settings()
    path = Path(cfg.journal_tags_path)
    with _LOCK:
        cleaned: list[dict[str, Any]] = []
        seen: set[str] = set()
        for item in tags:
            t = _sanitize_tag_dict(item)
            if t and t["id"] not in seen:
                seen.add(t["id"])
                cleaned.append(t)
        _atomic_write_json(path, {"version": 1, "tags": cleaned}, mode=0o600)
        return cleaned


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
    cat = category.strip()
    if cat not in VALID_CATEGORY_IDS:
        raise ValueError(f"Unknown category '{cat}'.")
    sent = sentiment.strip().lower()
    if sent not in VALID_SENTIMENTS:
        raise ValueError(f"Invalid sentiment '{sent}'.")

    with _LOCK:
        tags = load_tags()
        existing_ids = {t["id"] for t in tags}
        tag_id = _slugify_tag_id(en, ru, existing_ids)
        new_tag = _tag(tag_id, en, ru, cat, sent, private=bool(private))
        tags.append(new_tag)
        saved = save_tags(tags)
        return new_tag, saved


def update_tag(tag_id: str, patch: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    with _LOCK:
        tags = load_tags()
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
            if cat not in VALID_CATEGORY_IDS:
                raise ValueError(f"Unknown category '{cat}'.")
            target["category"] = cat
        if "sentiment" in patch and patch["sentiment"] is not None:
            sent = str(patch["sentiment"]).strip().lower()
            if sent not in VALID_SENTIMENTS:
                raise ValueError(f"Invalid sentiment '{sent}'.")
            target["sentiment"] = sent
        if "private" in patch and patch["private"] is not None:
            target["private"] = bool(patch["private"])

        saved = save_tags(tags)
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


def reset_default_tags(replace: bool = False) -> list[dict[str, Any]]:
    with _LOCK:
        if replace:
            return save_tags(copy.deepcopy(DEFAULT_JOURNAL_TAGS))
        current = load_tags()
        existing_ids = {t["id"] for t in current}
        for default_tag in DEFAULT_JOURNAL_TAGS:
            if default_tag["id"] not in existing_ids:
                current.append(copy.deepcopy(default_tag))
                existing_ids.add(default_tag["id"])
        return save_tags(current)


def load_entries() -> dict[str, dict[str, Any]]:
    cfg = get_settings()
    path = Path(cfg.journal_entries_path)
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
    cfg = get_settings()
    path = Path(cfg.journal_entries_path)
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
    cfg = get_settings()
    with _LOCK:
        tags = load_tags()
        entries = load_entries()
        freq = compute_frequent_tags(entries, tags)
        return {
            "categories": JOURNAL_CATEGORIES,
            "tags": tags,
            "entries": entries,
            "frequent_tag_ids": freq,
            "tags_path": str(cfg.journal_tags_path),
            "entries_path": str(cfg.journal_entries_path),
        }


def export_journal_bundle() -> dict[str, Any]:
    with _LOCK:
        return {
            "format": "hmjournal-plain",
            "version": 1,
            "exported_at": _utc_now_iso(),
            "tags": load_tags(),
            "entries": load_entries(),
        }


def import_journal_bundle(bundle: dict[str, Any], mode: str = "merge") -> dict[str, Any]:
    if not isinstance(bundle, dict):
        raise ValueError("Invalid journal backup file.")
    raw_tags = bundle.get("tags")
    raw_entries = bundle.get("entries")
    if raw_tags is not None and not isinstance(raw_tags, list):
        raise ValueError("Invalid 'tags' section in backup file.")
    if raw_entries is not None and not isinstance(raw_entries, dict):
        raise ValueError("Invalid 'entries' section in backup file.")
    if raw_tags is None and raw_entries is None:
        raise ValueError("Backup file does not contain journal tags or entries.")

    with _LOCK:
        if mode == "replace":
            if raw_tags is not None:
                save_tags(raw_tags)
            if raw_entries is not None:
                cleaned_entries: dict[str, dict[str, Any]] = {}
                for day_key, raw_entry in raw_entries.items():
                    norm_day = _validate_day(str(day_key))
                    cleaned = _clean_entry_dict(raw_entry)
                    if cleaned is not None:
                        cleaned_entries[norm_day] = cleaned
                _save_entries(cleaned_entries)
        elif mode == "merge":
            if raw_tags is not None:
                current_tags = load_tags()
                by_id = {t["id"]: t for t in current_tags}
                for raw_t in raw_tags:
                    sanitized = _sanitize_tag_dict(raw_t)
                    if not sanitized:
                        continue
                    if sanitized["id"] in by_id:
                        idx = next(i for i, item in enumerate(current_tags) if item["id"] == sanitized["id"])
                        current_tags[idx] = sanitized
                    else:
                        current_tags.append(sanitized)
                    by_id[sanitized["id"]] = sanitized
                save_tags(current_tags)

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


def get_ai_safe_entries(
    days: int = 14,
    end_day: Optional[date] = None,
    max_items: int = 30,
) -> list[dict[str, Any]]:
    """
    Return AI-safe journal entries within the requested trailing window.
    Strictly excludes days marked share_with_ai=False and omits private or unknown tags.
    """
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
            visible_labels.append(tag_obj["label_en"])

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
) -> str:
    """Format compact plain-text Journal(Nd) block for Gemini snapshot injection."""
    safe_rows = get_ai_safe_entries(days=days, end_day=end_day, max_items=max_days)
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
