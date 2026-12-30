"""Synced user preferences (UI, units, dashboard v2, AI prefs without secret key) in preferences.json."""

from __future__ import annotations

import json
import logging
import re
import threading
from pathlib import Path
from typing import Any, Optional

from app.config import get_settings
from app.config_store.device import get_onboarding_completed, set_onboarding_completed
from app.config_store.registry import CONFIG_VERSION
from app.config_store.storage import (
    StorageConflictError,
    get_preferences_config_path,
    trigger_icloud_download,
)
from app.fs_atomic import atomic_write_json

logger = logging.getLogger(__name__)
_LOCK = threading.RLock()

DEFAULT_UI_THEME = "system"
DEFAULT_UI_LANG = "en"
VALID_UI_THEMES = ("system", "dark", "light")
VALID_UI_LANGS = ("en", "ru")

VALID_UNIT_PRESETS = ("metric", "imperial", "custom")
VALID_TEMP_UNITS = ("°C", "°F")
VALID_DISTANCE_UNITS = ("km", "mi")
VALID_WEIGHT_UNITS = ("kg", "lb", "st")
VALID_LENGTH_SYSTEMS = ("metric", "imperial")
VALID_ENERGY_UNITS = ("kcal", "kJ")
VALID_VOLUME_UNITS = ("mL", "L", "fl_oz")
VALID_DISPLAY_UNIT_IDS = (
    "°C", "°F",
    "km", "mi", "m", "yd",
    "kg", "lb", "st",
    "cm", "in", "ft", "ft_in",
    "km/h", "mph", "min/km", "min/mi", "m/s", "ft/s",
    "kcal", "kJ",
    "mL", "L", "fl_oz",
    "g", "oz",
)

DEFAULT_UI_UNITS: dict[str, Any] = {
    "preset": "metric",
    "temperature": "°C",
    "distance": "km",
    "weight": "kg",
    "length": "metric",
    "energy": "kcal",
    "volume": "mL",
    "metric_overrides": {},
}

IMPERIAL_UI_UNITS: dict[str, Any] = {
    "preset": "imperial",
    "temperature": "°F",
    "distance": "mi",
    "weight": "lb",
    "length": "imperial",
    "energy": "kcal",
    "volume": "fl_oz",
    "metric_overrides": {},
}

_VALID_SUMMARY_WIDGET_IDS = {
    "recovery",
    "budget",
    "marathon",
    "hrv",
    "rhr",
    "sleep",
    "acwr",
    "vitals",
    "steps",
    "sleep_rhythm",
    "vo2max",
    "blood_pressure",
    "body_weight",
    "recent_journal",
    "training_plan",
    "effort_cost",
}

DASHBOARD_SCHEMA_VERSION = 2
MAX_DASHBOARD_TABS = 5
MAX_TAB_NAME_LEN = 28
_TAB_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,40}$")

VALID_PROFILE_PRESETS: frozenset[str] = frozenset({
    "wellness",
    "fitness",
    "endurance",
    "pro_lab",
})
VALID_TAB_PRESET_KEYS: frozenset[str] = frozenset({
    "wellness_today",
    "wellness_body",
    "fitness_main",
    "fitness_plan",
    "endurance_overview",
    "endurance_load",
    "endurance_sleep",
    "pro_command",
    "pro_load",
    "pro_sleep",
})


def _compute_unit_preset(units: dict[str, Any]) -> str:
    dims = ("temperature", "distance", "weight", "length", "energy", "volume")
    if all(units.get(d) == DEFAULT_UI_UNITS[d] for d in dims):
        return "metric"
    if all(units.get(d) == IMPERIAL_UI_UNITS[d] for d in dims):
        return "imperial"
    return "custom"


def normalize_ui_units(raw: Any, *, strict: bool = False) -> dict[str, Any]:
    """Validate and normalize a UI units preferences dict."""
    if not isinstance(raw, dict):
        if strict:
            raise ValueError("units must be a JSON object")
        return {**DEFAULT_UI_UNITS, "metric_overrides": {}}

    checks = (
        ("temperature", VALID_TEMP_UNITS),
        ("distance", VALID_DISTANCE_UNITS),
        ("weight", VALID_WEIGHT_UNITS),
        ("length", VALID_LENGTH_SYSTEMS),
        ("energy", VALID_ENERGY_UNITS),
        ("volume", VALID_VOLUME_UNITS),
    )
    out: dict[str, Any] = {}
    for field, allowed in checks:
        val = raw.get(field)
        if val is None and not strict:
            out[field] = DEFAULT_UI_UNITS[field]
        elif val in allowed:
            out[field] = val
        elif strict:
            raise ValueError(f"Unsupported unit for {field}: {val!r}")
        else:
            out[field] = DEFAULT_UI_UNITS[field]

    raw_overrides = raw.get("metric_overrides")
    overrides: dict[str, str] = {}
    if raw_overrides is not None:
        if not isinstance(raw_overrides, dict):
            if strict:
                raise ValueError("metric_overrides must be an object")
        else:
            for k, v in raw_overrides.items():
                if not isinstance(k, str) or not k.strip() or len(k) > 80:
                    if strict:
                        raise ValueError(f"Invalid metric override key: {k!r}")
                    continue
                if v not in VALID_DISPLAY_UNIT_IDS:
                    if strict:
                        raise ValueError(f"Unsupported display unit override for {k}: {v!r}")
                    continue
                overrides[k.strip()] = v

    raw_preset = raw.get("preset")
    if strict and raw_preset is not None and raw_preset not in VALID_UNIT_PRESETS:
        raise ValueError(f"Unsupported unit preset: {raw_preset!r}")

    out["metric_overrides"] = overrides
    out["preset"] = _compute_unit_preset(out)
    return out


def _read_preferences_raw(path: Optional[Path] = None) -> tuple[dict[str, Any], bool]:
    target = path or get_preferences_config_path()
    if not target.is_file():
        return {}, False
    try:
        data = json.loads(target.read_text(encoding="utf-8"))
        return (data, True) if isinstance(data, dict) else ({}, False)
    except Exception as exc:
        logger.warning("Failed to parse preferences from %s: %s", target, exc)
        return {}, False


def _read_preferences_for_write(path: Optional[Path] = None) -> tuple[dict[str, Any], bool]:
    """Read preferences.json before mutating; fail closed with StorageConflictError if evicted or unreadable."""
    target = path or get_preferences_config_path()
    if not target.is_file():
        stub = target.parent / f".{target.name}.icloud"
        if stub.exists():
            trigger_icloud_download(target.parent, ["preferences.json"])
            raise StorageConflictError(
                "Preferences file is currently stored in iCloud and downloading. Please retry in a moment.",
                preview={"reason": "icloud_evicted", "icloud_stubs": ["preferences.json"]},
            )
        return {}, False
    try:
        data = json.loads(target.read_text(encoding="utf-8"))
    except Exception as exc:
        logger.warning("Failed to read/parse preferences from %s before write: %s", target, exc)
        raise StorageConflictError(
            "Existing preferences.json could not be read or parsed. Refusing to overwrite.",
            preview={"reason": "unreadable_preferences", "file": target.name},
        ) from exc
    if not isinstance(data, dict):
        logger.warning("Invalid non-object preferences in %s before write", target)
        raise StorageConflictError(
            "Existing preferences.json is not a JSON object. Refusing to overwrite.",
            preview={"reason": "invalid_preferences", "file": target.name},
        )
    return data, True


_ALLOWED_AI_PREF_KEYS = frozenset(
    {
        "model",
        "enabled_models",
        "response_style",
        "share_journal_with_ai",
        "provider_models",
        "quick_prompts",
    }
)

QUICK_PROMPTS_SCHEMA_VERSION = 1
MAX_CUSTOM_QUICK_PROMPTS = 10
QUICK_PROMPT_TITLE_MIN_LEN = 1
QUICK_PROMPT_TITLE_MAX_LEN = 48
QUICK_PROMPT_TEXT_MIN_LEN = 5
QUICK_PROMPT_TEXT_MAX_LEN = 1000
_MAX_RAW_PROMPT_FIELD_CHARS = 4096
_CUSTOM_PROMPT_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{2,39}$")
_RESERVED_CUSTOM_PROMPT_IDS: frozenset[str] = frozenset(
    {"__proto__", "constructor", "prototype"}
)
_LINE_BREAK_RE = re.compile(r"[\r\n]+")

VALID_QUICK_PROMPT_BASE_PACKS: frozenset[str] = frozenset(
    {"wellness", "fitness", "endurance"}
)
VALID_QUICK_PROMPT_ORDER_SCOPES: frozenset[str] = frozenset(
    {"default", "metric", "sleep", "journal", "plan", "settings"}
)
VALID_QUICK_PROMPT_CUSTOM_SCOPES: frozenset[str] = frozenset(
    {"all", "default", "metric", "sleep", "journal", "plan", "settings"}
)
BUILTIN_QUICK_PROMPT_IDS: frozenset[str] = frozenset(
    {
        "wellness_morning",
        "wellness_week",
        "wellness_vitals",
        "wellness_journal_link",
        "fitness_morning",
        "fitness_week",
        "fitness_recovery_habits",
        "fitness_strain",
        "endurance_morning",
        "endurance_week",
        "endurance_strain",
        "endurance_efficiency",
        "metric_trend",
        "sleep_debt",
        "sleep_rhythm",
        "sleep_triggers",
        "journal_impact",
        "journal_patterns",
        "journal_blind_spots",
        "plan_next_week",
        "plan_adjust_week",
        "plan_double_day",
        "plan_compliance",
        "settings_explain",
        "settings_audit",
        "settings_weights",
    }
)


def _default_quick_prompts() -> dict[str, Any]:
    return {
        "version": QUICK_PROMPTS_SCHEMA_VERSION,
        "base_pack": None,
        "hidden_builtin_ids": [],
        "builtin_overrides": {},
        "custom": [],
        "order_by_scope": {},
    }


def _clean_prompt_title(raw: Any, *, strict: bool, field_label: str = "title") -> Optional[str]:
    if not isinstance(raw, str):
        if strict:
            raise ValueError(f"{field_label} must be a string.")
        return None
    if len(raw) > _MAX_RAW_PROMPT_FIELD_CHARS:
        if strict:
            raise ValueError(
                f"Label must be between {QUICK_PROMPT_TITLE_MIN_LEN} and {QUICK_PROMPT_TITLE_MAX_LEN} characters."
            )
        return None
    title = _LINE_BREAK_RE.sub(" ", raw).strip()
    if not (QUICK_PROMPT_TITLE_MIN_LEN <= len(title) <= QUICK_PROMPT_TITLE_MAX_LEN):
        if strict:
            raise ValueError(
                f"Label must be between {QUICK_PROMPT_TITLE_MIN_LEN} and {QUICK_PROMPT_TITLE_MAX_LEN} characters."
            )
        return None
    return title


def _clean_prompt_text(raw: Any, *, strict: bool, field_label: str = "prompt") -> Optional[str]:
    if not isinstance(raw, str):
        if strict:
            raise ValueError(f"{field_label} must be a string.")
        return None
    if len(raw) > _MAX_RAW_PROMPT_FIELD_CHARS:
        if strict:
            raise ValueError(
                f"Prompt text must be between {QUICK_PROMPT_TEXT_MIN_LEN} and {QUICK_PROMPT_TEXT_MAX_LEN} characters."
            )
        return None
    text = raw.strip()
    if not (QUICK_PROMPT_TEXT_MIN_LEN <= len(text) <= QUICK_PROMPT_TEXT_MAX_LEN):
        if strict:
            raise ValueError(
                f"Prompt text must be between {QUICK_PROMPT_TEXT_MIN_LEN} and {QUICK_PROMPT_TEXT_MAX_LEN} characters."
            )
        return None
    return text


def normalize_ai_quick_prompts(raw: Any, *, strict: bool = False) -> dict[str, Any]:
    """Validate and normalize ai.quick_prompts for preferences.json."""
    if raw is None:
        if strict:
            raise ValueError("quick_prompts payload cannot be null.")
        return _default_quick_prompts()
    if not isinstance(raw, dict):
        if strict:
            raise ValueError("quick_prompts must be a JSON object.")
        return _default_quick_prompts()

    # 0. base_pack (optional explicit user override: wellness | fitness | endurance | null)
    raw_base_pack = raw.get("base_pack")
    base_pack: Optional[str] = None
    if raw_base_pack is not None:
        if isinstance(raw_base_pack, str):
            bp = raw_base_pack.strip().lower()
            if not bp:
                base_pack = None
            elif bp in VALID_QUICK_PROMPT_BASE_PACKS:
                base_pack = bp
            elif strict:
                raise ValueError(
                    f"Invalid base_pack {raw_base_pack!r}. Expected one of: {', '.join(sorted(VALID_QUICK_PROMPT_BASE_PACKS))}."
                )
        elif strict:
            raise ValueError("base_pack must be a string or null.")

    # 1. hidden_builtin_ids
    raw_hidden = raw.get("hidden_builtin_ids")
    hidden_builtin_ids: list[str] = []
    if raw_hidden is not None:
        if not isinstance(raw_hidden, list):
            if strict:
                raise ValueError("hidden_builtin_ids must be a list of built-in prompt IDs.")
        else:
            seen_hidden: set[str] = set()
            for item in raw_hidden:
                if not isinstance(item, str) or item not in BUILTIN_QUICK_PROMPT_IDS:
                    if strict:
                        raise ValueError(f"Unknown built-in prompt id in hidden_builtin_ids: {item!r}.")
                    continue
                if item not in seen_hidden:
                    seen_hidden.add(item)
                    hidden_builtin_ids.append(item)

    # 2. builtin_overrides
    raw_overrides = raw.get("builtin_overrides")
    builtin_overrides: dict[str, dict[str, str]] = {}
    if raw_overrides is not None:
        if not isinstance(raw_overrides, dict):
            if strict:
                raise ValueError("builtin_overrides must be an object.")
        else:
            for bid, entry in raw_overrides.items():
                if not isinstance(bid, str) or bid not in BUILTIN_QUICK_PROMPT_IDS:
                    if strict:
                        raise ValueError(f"Unknown built-in prompt id in builtin_overrides: {bid!r}.")
                    continue
                if not isinstance(entry, dict):
                    if strict:
                        raise ValueError(f"Override for {bid!r} must be an object with title and prompt.")
                    continue
                title = _clean_prompt_title(entry.get("title"), strict=strict, field_label=f"override[{bid}].title")
                prompt = _clean_prompt_text(entry.get("prompt"), strict=strict, field_label=f"override[{bid}].prompt")
                if title is None or prompt is None:
                    continue
                builtin_overrides[bid] = {"title": title, "prompt": prompt}

    # 3. custom prompts
    raw_custom = raw.get("custom")
    custom_list: list[dict[str, str]] = []
    seen_custom_ids: set[str] = set()
    if raw_custom is not None:
        if not isinstance(raw_custom, list):
            if strict:
                raise ValueError("custom must be a list of prompt objects.")
        else:
            if strict and len(raw_custom) > MAX_CUSTOM_QUICK_PROMPTS:
                raise ValueError(f"You can add up to {MAX_CUSTOM_QUICK_PROMPTS} custom prompts.")
            for item in raw_custom:
                if len(custom_list) >= MAX_CUSTOM_QUICK_PROMPTS:
                    break
                if not isinstance(item, dict):
                    if strict:
                        raise ValueError("Each custom prompt must be an object.")
                    continue
                raw_id = item.get("id")
                cid = raw_id.strip() if isinstance(raw_id, str) else ""
                if not cid or not _CUSTOM_PROMPT_ID_RE.match(cid) or cid in _RESERVED_CUSTOM_PROMPT_IDS:
                    if strict:
                        raise ValueError(
                            f"Invalid custom prompt id {raw_id!r}. Use 3-40 lowercase letters, digits, '_' or '-' starting with a letter or digit."
                        )
                    continue
                if cid in BUILTIN_QUICK_PROMPT_IDS:
                    if strict:
                        raise ValueError(f"Custom prompt id {cid!r} collides with a built-in prompt id.")
                    continue
                if cid in seen_custom_ids:
                    if strict:
                        raise ValueError(f"Duplicate custom prompt id: {cid!r}.")
                    continue
                title = _clean_prompt_title(item.get("title"), strict=strict, field_label=f"custom[{cid}].title")
                prompt = _clean_prompt_text(item.get("prompt"), strict=strict, field_label=f"custom[{cid}].prompt")
                if title is None or prompt is None:
                    continue
                raw_scope = item.get("scope")
                scope = raw_scope.strip() if isinstance(raw_scope, str) else ""
                if scope not in VALID_QUICK_PROMPT_CUSTOM_SCOPES:
                    if strict:
                        raise ValueError(
                            f"Invalid custom prompt scope {raw_scope!r}. Expected one of: {', '.join(sorted(VALID_QUICK_PROMPT_CUSTOM_SCOPES))}."
                        )
                    continue
                seen_custom_ids.add(cid)
                custom_list.append(
                    {
                        "id": cid,
                        "title": title,
                        "prompt": prompt,
                        "scope": scope,
                    }
                )

    # 4. order_by_scope
    raw_order = raw.get("order_by_scope")
    order_by_scope: dict[str, list[str]] = {}
    valid_ids = BUILTIN_QUICK_PROMPT_IDS | seen_custom_ids
    if raw_order is not None:
        if not isinstance(raw_order, dict):
            if strict:
                raise ValueError("order_by_scope must be an object.")
        else:
            for scope_key, raw_ids in raw_order.items():
                if not isinstance(scope_key, str) or scope_key not in VALID_QUICK_PROMPT_ORDER_SCOPES:
                    if strict:
                        raise ValueError(
                            f"Invalid order_by_scope key {scope_key!r}. Expected one of: {', '.join(sorted(VALID_QUICK_PROMPT_ORDER_SCOPES))}."
                        )
                    continue
                if not isinstance(raw_ids, list):
                    if strict:
                        raise ValueError(f"order_by_scope[{scope_key!r}] must be a list of prompt ids.")
                    continue
                cleaned_ids: list[str] = []
                seen_scope_ids: set[str] = set()
                for pid in raw_ids:
                    if not isinstance(pid, str):
                        if strict:
                            raise ValueError(f"Invalid prompt id in order_by_scope[{scope_key!r}]: {pid!r}.")
                        continue
                    if pid not in valid_ids or pid in seen_scope_ids:
                        continue
                    seen_scope_ids.add(pid)
                    cleaned_ids.append(pid)
                if cleaned_ids:
                    order_by_scope[scope_key] = cleaned_ids

    return {
        "version": QUICK_PROMPTS_SCHEMA_VERSION,
        "base_pack": base_pack,
        "hidden_builtin_ids": hidden_builtin_ids,
        "builtin_overrides": builtin_overrides,
        "custom": custom_list,
        "order_by_scope": order_by_scope,
    }


def _default_ai_section() -> dict[str, Any]:
    cfg = get_settings()
    default_model = (cfg.gemini_model or "gemini-3.8-flash").strip() or "gemini-3.8-flash"
    return {
        "model": default_model,
        "enabled_models": [],
        "response_style": "concise",
        "share_journal_with_ai": True,
        "provider_models": {},
        "quick_prompts": _default_quick_prompts(),
    }


def _default_dashboard_section() -> dict[str, Any]:
    return {
        "version": DASHBOARD_SCHEMA_VERSION,
        "profile_preset": None,
        "active_dashboard_id": None,
        "dashboards": [],
    }


def _build_preferences_payload(
    *,
    lang: str,
    theme: Optional[str],
    units: Optional[dict[str, Any]],
    dashboard: dict[str, Any],
    ai: dict[str, Any],
    quick_prompts_normalized: bool = False,
) -> dict[str, Any]:
    # Strict allowlist: never allow any API key, token, or local endpoint URL in synced preferences.json
    clean_ai: dict[str, Any] = {}
    for k, v in ai.items():
        if k not in _ALLOWED_AI_PREF_KEYS:
            continue
        if k == "provider_models" and isinstance(v, dict):
            clean_pm: dict[str, dict[str, Any]] = {}
            for pid, pval in v.items():
                if not isinstance(pid, str) or not isinstance(pval, dict):
                    continue
                entry: dict[str, Any] = {}
                if isinstance(pval.get("model"), str):
                    entry["model"] = pval["model"]
                if isinstance(pval.get("enabled_models"), list):
                    entry["enabled_models"] = [x for x in pval["enabled_models"] if isinstance(x, str)]
                if entry:
                    clean_pm[pid] = entry
            clean_ai["provider_models"] = clean_pm
        elif k == "quick_prompts":
            clean_ai["quick_prompts"] = (
                v
                if (quick_prompts_normalized and isinstance(v, dict))
                else normalize_ai_quick_prompts(v, strict=False)
            )
        else:
            clean_ai[k] = v
    payload: dict[str, Any] = {
        "version": CONFIG_VERSION,
        "lang": lang if lang in VALID_UI_LANGS else DEFAULT_UI_LANG,
    }
    if theme in VALID_UI_THEMES:
        payload["theme"] = theme
    if isinstance(units, dict):
        payload["units"] = units
    payload["dashboard"] = dashboard
    payload["ai"] = clean_ai
    return payload


def _write_preferences_raw(payload: dict[str, Any], path: Optional[Path] = None) -> None:
    target = path or get_preferences_config_path()
    payload["version"] = CONFIG_VERSION
    atomic_write_json(target, payload, mode=0o600)


# ── UI Preferences ────────────────────────────────────────────────────────────


def get_ui_preferences_path() -> Path:
    """Return path to synced preferences.json (legacy name kept for compatibility)."""
    return get_preferences_config_path()


def _extract_ui_preferences(raw: dict[str, Any], exists: bool) -> dict[str, Any]:
    default_units = {**DEFAULT_UI_UNITS, "metric_overrides": {}}
    if not exists:
        return {
            "theme": DEFAULT_UI_THEME,
            "theme_persisted": False,
            "lang": DEFAULT_UI_LANG,
            "persisted": False,
            "units": default_units,
            "units_persisted": False,
        }

    raw_theme = raw.get("theme")
    raw_lang = raw.get("lang")
    if raw_theme in VALID_UI_THEMES:
        theme = raw_theme
        theme_persisted = True
    else:
        theme = DEFAULT_UI_THEME
        theme_persisted = False

    lang = raw_lang if raw_lang in VALID_UI_LANGS else DEFAULT_UI_LANG
    raw_units = raw.get("units")
    if isinstance(raw_units, dict):
        units = normalize_ui_units(raw_units, strict=False)
        units_persisted = True
    else:
        units = default_units
        units_persisted = False

    return {
        "theme": theme,
        "theme_persisted": theme_persisted,
        "lang": lang,
        "persisted": True,
        "units": units,
        "units_persisted": units_persisted,
    }


def load_ui_preferences() -> dict[str, Any]:
    """Load UI preferences (lang, theme, units) from preferences.json."""
    data, exists = _read_preferences_raw()
    return _extract_ui_preferences(data, exists)


def save_ui_preferences(
    *,
    theme: Optional[str] = None,
    lang: Optional[str] = None,
    units: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Persist UI preferences atomically in synced preferences.json."""
    if theme is not None and theme not in VALID_UI_THEMES:
        raise ValueError(f"Unsupported theme: {theme!r}")
    if lang is not None and lang not in VALID_UI_LANGS:
        raise ValueError(f"Unsupported language: {lang!r}")
    validated_units = normalize_ui_units(units, strict=True) if units is not None else None

    with _LOCK:
        target = get_preferences_config_path()
        raw, exists = _read_preferences_for_write(target)
        current = _extract_ui_preferences(raw, exists)
        next_theme: Optional[str] = current["theme"] if current["theme_persisted"] else None
        next_theme_persisted = bool(current["theme_persisted"])
        next_lang = current["lang"]
        next_units: Optional[dict[str, Any]] = current["units"] if current["units_persisted"] else None
        next_units_persisted = bool(current["units_persisted"])

        if theme is not None:
            next_theme = theme
            next_theme_persisted = True
        if lang is not None:
            next_lang = lang
        if validated_units is not None:
            next_units = validated_units
            next_units_persisted = True

        dashboard_sec = (
            raw.get("dashboard")
            if isinstance(raw.get("dashboard"), dict)
            else _default_dashboard_section()
        )
        ai_sec = raw.get("ai") if isinstance(raw.get("ai"), dict) else _default_ai_section()

        payload = _build_preferences_payload(
            lang=next_lang,
            theme=next_theme if next_theme_persisted else None,
            units=next_units if next_units_persisted else None,
            dashboard=dashboard_sec,
            ai=ai_sec,
        )
        _write_preferences_raw(payload, path=target)

        return {
            "theme": next_theme if next_theme is not None else DEFAULT_UI_THEME,
            "theme_persisted": next_theme_persisted,
            "lang": next_lang,
            "persisted": True,
            "units": next_units if next_units is not None else {**DEFAULT_UI_UNITS, "metric_overrides": {}},
            "units_persisted": next_units_persisted,
        }


# ── AI Non-Secret Preferences ─────────────────────────────────────────────────


def _extract_ai_preferences(
    raw: dict[str, Any],
    include_quick_prompts: bool = False,
) -> dict[str, Any]:
    sec = raw.get("ai") if isinstance(raw.get("ai"), dict) else {}
    defaults = _default_ai_section()
    raw_pm = sec.get("provider_models")
    provider_models: dict[str, dict[str, Any]] = {}
    if isinstance(raw_pm, dict):
        for pid, pval in raw_pm.items():
            if not isinstance(pid, str) or not isinstance(pval, dict):
                continue
            entry: dict[str, Any] = {}
            if isinstance(pval.get("model"), str):
                entry["model"] = pval["model"]
            if isinstance(pval.get("enabled_models"), list):
                entry["enabled_models"] = [x for x in pval["enabled_models"] if isinstance(x, str)]
            provider_models[pid] = entry
    out: dict[str, Any] = {
        "model": sec.get("model") if isinstance(sec.get("model"), str) else defaults["model"],
        "enabled_models": sec.get("enabled_models") if isinstance(sec.get("enabled_models"), list) else [],
        "response_style": sec.get("response_style") if isinstance(sec.get("response_style"), str) else "concise",
        "share_journal_with_ai": sec.get("share_journal_with_ai")
        if isinstance(sec.get("share_journal_with_ai"), bool)
        else True,
        "provider_models": provider_models,
    }
    if include_quick_prompts:
        out["quick_prompts"] = normalize_ai_quick_prompts(sec.get("quick_prompts"), strict=False)
    return out


def load_ai_preferences(include_quick_prompts: bool = True) -> dict[str, Any]:
    """Load non-secret AI preferences from preferences.json['ai']."""
    raw, _ = _read_preferences_raw()
    return _extract_ai_preferences(raw, include_quick_prompts=include_quick_prompts)


def _save_ai_preferences_locked(
    *,
    model: Optional[str] = None,
    enabled_models: Optional[list[str]] = None,
    response_style: Optional[str] = None,
    share_journal_with_ai: Optional[bool] = None,
    provider_id: Optional[str] = None,
    provider_model: Optional[str] = None,
    provider_enabled_models: Optional[list[str]] = None,
    quick_prompts: Optional[dict[str, Any]] = None,
    quick_prompts_normalized: bool = False,
) -> dict[str, Any]:
    target = get_preferences_config_path()
    raw, exists = _read_preferences_for_write(target)
    ui_current = _extract_ui_preferences(raw, exists)
    ai_sec = _extract_ai_preferences(raw, include_quick_prompts=(quick_prompts is None))
    pm = {k: dict(v) for k, v in (ai_sec.get("provider_models") or {}).items()}

    if enabled_models is not None:
        ai_sec["enabled_models"] = list(enabled_models)
    if model is not None:
        ai_sec["model"] = model
    if response_style is not None:
        ai_sec["response_style"] = response_style
    if share_journal_with_ai is not None:
        ai_sec["share_journal_with_ai"] = bool(share_journal_with_ai)
    if quick_prompts is not None:
        ai_sec["quick_prompts"] = (
            quick_prompts
            if quick_prompts_normalized
            else normalize_ai_quick_prompts(quick_prompts, strict=True)
        )
    if provider_id is not None:
        entry = dict(pm.get(provider_id) or {})
        if provider_model is not None:
            entry["model"] = provider_model
        if provider_enabled_models is not None:
            entry["enabled_models"] = list(provider_enabled_models)
        pm[provider_id] = entry
        ai_sec["provider_models"] = pm
        if provider_id == "gemini":
            if provider_model is not None:
                ai_sec["model"] = provider_model
            if provider_enabled_models is not None:
                ai_sec["enabled_models"] = list(provider_enabled_models)

    dashboard_sec = (
        raw.get("dashboard")
        if isinstance(raw.get("dashboard"), dict)
        else _default_dashboard_section()
    )
    payload = _build_preferences_payload(
        lang=ui_current["lang"],
        theme=ui_current["theme"] if ui_current["theme_persisted"] else None,
        units=ui_current["units"] if ui_current["units_persisted"] else None,
        dashboard=dashboard_sec,
        ai=ai_sec,
        quick_prompts_normalized=True,
    )
    _write_preferences_raw(payload, path=target)
    return ai_sec


def save_ai_preferences(
    *,
    model: Optional[str] = None,
    enabled_models: Optional[list[str]] = None,
    response_style: Optional[str] = None,
    share_journal_with_ai: Optional[bool] = None,
    provider_id: Optional[str] = None,
    provider_model: Optional[str] = None,
    provider_enabled_models: Optional[list[str]] = None,
    quick_prompts: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Persist non-secret AI preferences atomically in preferences.json['ai']."""
    normalized_qp = (
        normalize_ai_quick_prompts(quick_prompts, strict=True)
        if quick_prompts is not None
        else None
    )
    with _LOCK:
        return _save_ai_preferences_locked(
            model=model,
            enabled_models=enabled_models,
            response_style=response_style,
            share_journal_with_ai=share_journal_with_ai,
            provider_id=provider_id,
            provider_model=provider_model,
            provider_enabled_models=provider_enabled_models,
            quick_prompts=normalized_qp,
            quick_prompts_normalized=normalized_qp is not None,
        )


def save_ai_quick_prompts(raw: Any) -> dict[str, Any]:
    """Strictly validate and atomically persist ai.quick_prompts in preferences.json."""
    normalized = normalize_ai_quick_prompts(raw, strict=True)
    with _LOCK:
        saved_ai = _save_ai_preferences_locked(
            quick_prompts=normalized,
            quick_prompts_normalized=True,
        )
        return saved_ai["quick_prompts"]


def reset_ai_builtin_quick_prompts() -> dict[str, Any]:
    """Reset hidden, overridden, and reordered built-in prompts while preserving custom prompts and base_pack."""
    with _LOCK:
        target = get_preferences_config_path()
        raw, exists = _read_preferences_for_write(target)
        ui_current = _extract_ui_preferences(raw, exists)
        ai_sec = _extract_ai_preferences(raw, include_quick_prompts=True)
        current_qp = ai_sec["quick_prompts"]
        next_qp = {
            "version": QUICK_PROMPTS_SCHEMA_VERSION,
            "base_pack": current_qp.get("base_pack"),
            "hidden_builtin_ids": [],
            "builtin_overrides": {},
            "custom": list(current_qp.get("custom") or []),
            "order_by_scope": {},
        }
        ai_sec["quick_prompts"] = next_qp
        dashboard_sec = (
            raw.get("dashboard")
            if isinstance(raw.get("dashboard"), dict)
            else _default_dashboard_section()
        )
        payload = _build_preferences_payload(
            lang=ui_current["lang"],
            theme=ui_current["theme"] if ui_current["theme_persisted"] else None,
            units=ui_current["units"] if ui_current["units_persisted"] else None,
            dashboard=dashboard_sec,
            ai=ai_sec,
            quick_prompts_normalized=True,
        )
        _write_preferences_raw(payload, path=target)
        return next_qp


# ── Dashboard Layout (v2) ─────────────────────────────────────────────────────


def get_dashboard_config_path() -> Path:
    """Return path to synced preferences.json (legacy name kept for compatibility)."""
    return get_preferences_config_path()


def _sanitize_summary_layout(raw: Any) -> Optional[dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    seen: set[str] = set()

    def _clean_list(key: str) -> list[str]:
        items = raw.get(key)
        if not isinstance(items, list):
            return []
        out: list[str] = []
        for item in items:
            if isinstance(item, str) and item in _VALID_SUMMARY_WIDGET_IDS and item not in seen:
                seen.add(item)
                out.append(item)
        return out

    hero = _clean_list("hero")
    kpi = _clean_list("kpi")
    extra = _clean_list("extra")
    if len(hero) > 3:
        kpi = hero[3:] + kpi
        hero = hero[:3]
    show_workouts = bool(raw.get("show_workouts", True))
    return {
        "hero": hero,
        "kpi": kpi,
        "extra": extra,
        "show_workouts": show_workouts,
    }


def _sanitize_profile_preset(raw: Any, *, strict: bool = False) -> Optional[str]:
    if raw is None:
        return None
    if isinstance(raw, str):
        s = raw.strip()
        if not s:
            return None
        if s in VALID_PROFILE_PRESETS:
            return s
    if strict:
        raise ValueError(
            f"Invalid profile_preset. Expected one of: {', '.join(sorted(VALID_PROFILE_PRESETS))}."
        )
    return None


def _sanitize_dashboard_tab(
    raw: Any,
    used_ids: set[str],
    *,
    strict: bool = False,
) -> Optional[dict[str, Any]]:
    if not isinstance(raw, dict):
        if strict:
            raise ValueError("Invalid dashboard tab payload.")
        return None

    raw_id = raw.get("id")
    tab_id = raw_id.strip() if isinstance(raw_id, str) else ""
    if not tab_id or not _TAB_ID_RE.match(tab_id):
        if strict:
            raise ValueError(f"Invalid dashboard tab id: {raw_id!r}.")
        return None
    if tab_id in used_ids:
        if strict:
            raise ValueError(f"Duplicate dashboard tab id: {tab_id!r}.")
        return None

    raw_preset = raw.get("preset_key")
    preset_key: Optional[str] = None
    if raw_preset is not None:
        if isinstance(raw_preset, str):
            pk = raw_preset.strip()
            if pk:
                if pk in VALID_TAB_PRESET_KEYS:
                    preset_key = pk
                elif strict:
                    raise ValueError(f"Invalid dashboard tab preset_key: {pk!r}.")
        elif strict:
            raise ValueError("Invalid dashboard tab preset_key.")

    raw_name = raw.get("name")
    name: Optional[str] = None
    if isinstance(raw_name, str):
        trimmed = raw_name.strip()
        if trimmed:
            name = trimmed[:MAX_TAB_NAME_LEN]
    elif raw_name is not None and strict:
        raise ValueError("Invalid dashboard tab name.")

    layout = _sanitize_summary_layout(raw.get("layout"))
    if layout is None:
        if strict:
            raise ValueError(f"Invalid layout for dashboard tab {tab_id!r}.")
        return None

    used_ids.add(tab_id)
    return {
        "id": tab_id,
        "preset_key": preset_key,
        "name": name,
        "layout": layout,
    }


def _sanitize_dashboards(raw: Any, *, strict: bool = False) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        if strict:
            raise ValueError("dashboards must be a list of 1 to 5 tabs.")
        return []
    if strict and not (1 <= len(raw) <= MAX_DASHBOARD_TABS):
        raise ValueError(f"dashboards must contain between 1 and {MAX_DASHBOARD_TABS} tabs.")
    used_ids: set[str] = set()
    tabs: list[dict[str, Any]] = []
    for item in raw:
        if len(tabs) >= MAX_DASHBOARD_TABS:
            if strict:
                raise ValueError(f"dashboards must contain at most {MAX_DASHBOARD_TABS} tabs.")
            break
        tab = _sanitize_dashboard_tab(item, used_ids, strict=strict)
        if tab is not None:
            tabs.append(tab)
    if strict and not tabs:
        raise ValueError("dashboards must contain at least 1 valid tab.")
    return tabs


def _extract_dashboard_config(
    raw: dict[str, Any],
    exists: bool,
    onboarding_completed: bool,
) -> dict[str, Any]:
    if not exists:
        return {
            "version": DASHBOARD_SCHEMA_VERSION,
            "profile_preset": None,
            "active_dashboard_id": None,
            "dashboards": [],
            "summary_layout": None,
            "customized": False,
            "onboarding_completed": onboarding_completed,
        }

    data = raw.get("dashboard") if isinstance(raw.get("dashboard"), dict) else {}
    profile_preset = _sanitize_profile_preset(data.get("profile_preset"), strict=False)
    dashboards = _sanitize_dashboards(data.get("dashboards"), strict=False)

    if dashboards:
        raw_active = data.get("active_dashboard_id")
        tab_ids = {t["id"] for t in dashboards}
        active_id = (
            raw_active
            if isinstance(raw_active, str) and raw_active in tab_ids
            else dashboards[0]["id"]
        )
        active_tab = next(t for t in dashboards if t["id"] == active_id)
        return {
            "version": DASHBOARD_SCHEMA_VERSION,
            "profile_preset": profile_preset,
            "active_dashboard_id": active_id,
            "dashboards": dashboards,
            "summary_layout": active_tab["layout"],
            "customized": True,
            "onboarding_completed": onboarding_completed,
        }

    legacy_layout = _sanitize_summary_layout(data.get("summary_layout"))
    if legacy_layout is not None:
        migrated_tabs = [
            {
                "id": "default",
                "preset_key": None,
                "name": None,
                "layout": legacy_layout,
            }
        ]
        return {
            "version": DASHBOARD_SCHEMA_VERSION,
            "profile_preset": profile_preset,
            "active_dashboard_id": "default",
            "dashboards": migrated_tabs,
            "summary_layout": legacy_layout,
            "customized": True,
            "onboarding_completed": onboarding_completed,
        }

    return {
        "version": DASHBOARD_SCHEMA_VERSION,
        "profile_preset": profile_preset,
        "active_dashboard_id": None,
        "dashboards": [],
        "summary_layout": None,
        "customized": False,
        "onboarding_completed": onboarding_completed,
    }


def load_dashboard_config() -> dict[str, Any]:
    """Load dashboard v2 layout from preferences.json + onboarding_completed from device.json."""
    raw, exists = _read_preferences_raw()
    return _extract_dashboard_config(raw, exists, get_onboarding_completed())


def save_dashboard_config(
    *,
    summary_layout: Optional[dict[str, Any]] = None,
    clear_summary_layout: bool = False,
    onboarding_completed: Optional[bool] = None,
    dashboards: Optional[list[dict[str, Any]]] = None,
    active_dashboard_id: Optional[str] = None,
    profile_preset: Optional[str] = None,
    clear_profile_preset: bool = False,
) -> dict[str, Any]:
    """Persist dashboard layout in synced preferences.json and onboarding flag in device.json."""
    with _LOCK:
        target = get_preferences_config_path()
        raw, exists = _read_preferences_for_write(target)
        current = _extract_dashboard_config(raw, exists, get_onboarding_completed())
        ui_current = _extract_ui_preferences(raw, exists)

        next_dashboards: list[dict[str, Any]] = [
            {
                "id": t["id"],
                "preset_key": t["preset_key"],
                "name": t["name"],
                "layout": {
                    "hero": list(t["layout"]["hero"]),
                    "kpi": list(t["layout"]["kpi"]),
                    "extra": list(t["layout"]["extra"]),
                    "show_workouts": bool(t["layout"]["show_workouts"]),
                },
            }
            for t in current["dashboards"]
        ]
        next_active_id: Optional[str] = current["active_dashboard_id"]
        next_profile_preset: Optional[str] = current["profile_preset"]
        next_onboarding = bool(current["onboarding_completed"])

        if clear_profile_preset:
            next_profile_preset = None
        elif profile_preset is not None:
            next_profile_preset = _sanitize_profile_preset(profile_preset, strict=True)

        if clear_summary_layout:
            next_dashboards = []
            next_active_id = None
        elif dashboards is not None:
            next_dashboards = _sanitize_dashboards(dashboards, strict=True)
            tab_ids = {t["id"] for t in next_dashboards}
            if active_dashboard_id is not None:
                if active_dashboard_id not in tab_ids:
                    raise ValueError(f"active_dashboard_id {active_dashboard_id!r} not found in dashboards.")
                next_active_id = active_dashboard_id
            elif next_active_id not in tab_ids:
                next_active_id = next_dashboards[0]["id"]
        elif summary_layout is not None:
            cleaned = _sanitize_summary_layout(summary_layout)
            if cleaned is None:
                raise ValueError("Invalid summary_layout payload.")
            if next_dashboards:
                target_id = (
                    active_dashboard_id
                    if active_dashboard_id is not None
                    else next_active_id or next_dashboards[0]["id"]
                )
                tab_ids = {t["id"] for t in next_dashboards}
                if target_id not in tab_ids:
                    raise ValueError(f"active_dashboard_id {target_id!r} not found in dashboards.")
                next_active_id = target_id
                for tab in next_dashboards:
                    if tab["id"] == next_active_id:
                        tab["layout"] = cleaned
                        break
            else:
                next_dashboards = [
                    {
                        "id": "default",
                        "preset_key": None,
                        "name": None,
                        "layout": cleaned,
                    }
                ]
                next_active_id = "default"
        elif active_dashboard_id is not None:
            tab_ids = {t["id"] for t in next_dashboards}
            if active_dashboard_id not in tab_ids:
                raise ValueError(f"active_dashboard_id {active_dashboard_id!r} not found in dashboards.")
            next_active_id = active_dashboard_id

        if onboarding_completed is not None:
            next_onboarding = set_onboarding_completed(bool(onboarding_completed))

        next_layout: Optional[dict[str, Any]] = None
        if next_dashboards:
            tab_ids = {t["id"] for t in next_dashboards}
            if next_active_id not in tab_ids:
                next_active_id = next_dashboards[0]["id"]
            next_layout = next(t["layout"] for t in next_dashboards if t["id"] == next_active_id)
        else:
            next_active_id = None

        ai_sec = raw.get("ai") if isinstance(raw.get("ai"), dict) else _default_ai_section()
        dashboard_payload = {
            "version": DASHBOARD_SCHEMA_VERSION,
            "profile_preset": next_profile_preset,
            "active_dashboard_id": next_active_id,
            "dashboards": next_dashboards,
        }
        payload = _build_preferences_payload(
            lang=ui_current["lang"],
            theme=ui_current["theme"] if ui_current["theme_persisted"] else None,
            units=ui_current["units"] if ui_current["units_persisted"] else None,
            dashboard=dashboard_payload,
            ai=ai_sec,
        )
        _write_preferences_raw(payload, path=target)

        return {
            "version": DASHBOARD_SCHEMA_VERSION,
            "profile_preset": next_profile_preset,
            "active_dashboard_id": next_active_id,
            "dashboards": next_dashboards,
            "summary_layout": next_layout,
            "customized": next_layout is not None,
            "onboarding_completed": next_onboarding,
        }
