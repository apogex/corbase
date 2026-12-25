"""Configurable storage location resolver and safe move/restore for user configs."""

from __future__ import annotations

import json
import logging
import os
import re
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from app.config import get_settings
from app.ingest.sync_config import (
    get_sync_root_label,
    list_icloud_folders,
    sanitize_subfolder,
    save_sync_settings,
)

logger = logging.getLogger(__name__)

DEFAULT_SYNC_ROOT_BASE = "Corbase"
DEFAULT_SYNC_CONFIGS_SUBFOLDER = "Corbase/Configs"
DEFAULT_SYNC_DATA_SUBFOLDER = "Corbase/Sync Data"
_LEGACY_CONFIGS_SUBFOLDER = "Health Monitor/Configs"

MANAGED_CONFIG_FILES: tuple[str, ...] = (
    "athlete.yaml",
    "training_plan.json",
    "journal.json",
    "journal_tags.json",
)
LOCAL_ONLY_CONFIG_FILES: tuple[str, ...] = (
    "ai.json",
    "sync.json",
    "storage.json",
    "ui.json",
)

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

_MANAGED_CONFIG_FIELDS: dict[str, str] = {
    "athlete.yaml": "athlete_config_path",
    "journal_tags.json": "journal_tags_path",
    "journal.json": "journal_entries_path",
    "training_plan.json": "training_plan_path",
}


class StorageConflictError(Exception):
    """Raised when switching to a target folder that already contains config files."""

    def __init__(self, message: str, preview: dict[str, Any]) -> None:
        super().__init__(message)
        self.preview = preview


def safe_chmod(path: str | Path, mode: int = 0o600) -> None:
    """Best-effort chmod that ignores PermissionError/EROFS on cloud/network filesystems."""
    try:
        os.chmod(path, mode)
    except OSError:
        pass


def get_local_config_dir() -> Path:
    """Return the local config directory derived from storage_config_path."""
    return Path(get_settings().storage_config_path).parent


def get_ui_preferences_path() -> Path:
    """Return path to local-only ui.json storing theme and language preferences."""
    return get_local_config_dir() / "ui.json"


def load_ui_preferences() -> dict[str, Any]:
    """Load persisted UI preferences from ui.json, tracking whether theme and units are explicit."""
    default_units = {**DEFAULT_UI_UNITS, "metric_overrides": {}}
    path = get_ui_preferences_path()
    if not path.is_file():
        return {
            "theme": DEFAULT_UI_THEME,
            "theme_persisted": False,
            "lang": DEFAULT_UI_LANG,
            "persisted": False,
            "units": default_units,
            "units_persisted": False,
        }
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return {
                "theme": DEFAULT_UI_THEME,
                "theme_persisted": False,
                "lang": DEFAULT_UI_LANG,
                "persisted": False,
                "units": default_units,
                "units_persisted": False,
            }
        raw_theme = data.get("theme")
        raw_lang = data.get("lang")
        if raw_theme in VALID_UI_THEMES:
            theme = raw_theme
            theme_persisted = True
        else:
            theme = DEFAULT_UI_THEME
            theme_persisted = False
        lang = raw_lang if raw_lang in VALID_UI_LANGS else DEFAULT_UI_LANG
        raw_units = data.get("units")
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
    except Exception as exc:
        logger.warning("Failed to parse UI preferences from %s: %s", path, exc)
        return {
            "theme": DEFAULT_UI_THEME,
            "theme_persisted": False,
            "lang": DEFAULT_UI_LANG,
            "persisted": False,
            "units": default_units,
            "units_persisted": False,
        }


def save_ui_preferences(
    *,
    theme: Optional[str] = None,
    lang: Optional[str] = None,
    units: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Persist UI preferences atomically in local-only ui.json."""
    current = load_ui_preferences()
    next_theme = current["theme"]
    next_theme_persisted = bool(current["theme_persisted"])
    next_lang = current["lang"]
    next_units = current["units"]
    next_units_persisted = bool(current["units_persisted"])

    if theme is not None:
        if theme not in VALID_UI_THEMES:
            raise ValueError(f"Unsupported theme: {theme!r}")
        next_theme = theme
        next_theme_persisted = True
    if lang is not None:
        if lang not in VALID_UI_LANGS:
            raise ValueError(f"Unsupported language: {lang!r}")
        next_lang = lang
    if units is not None:
        next_units = normalize_ui_units(units, strict=True)
        next_units_persisted = True

    path = get_ui_preferences_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    payload: dict[str, Any] = {"lang": next_lang}
    if next_theme_persisted:
        payload["theme"] = next_theme
    if next_units_persisted:
        payload["units"] = next_units
    raw = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
    fd, tmp_name = tempfile.mkstemp(prefix=".ui_", suffix=".json.tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(raw)
            fh.flush()
            os.fsync(fh.fileno())
        safe_chmod(tmp_name, 0o600)
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise

    return {
        "theme": next_theme,
        "theme_persisted": next_theme_persisted,
        "lang": next_lang,
        "persisted": True,
        "units": next_units,
        "units_persisted": next_units_persisted,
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


def get_dashboard_config_path() -> Path:
    """Return path to local-only dashboard.json storing Summary layout and onboarding state."""
    return get_local_config_dir() / "dashboard.json"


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


def _empty_dashboard_config() -> dict[str, Any]:
    return {
        "version": DASHBOARD_SCHEMA_VERSION,
        "profile_preset": None,
        "active_dashboard_id": None,
        "dashboards": [],
        "summary_layout": None,
        "customized": False,
        "onboarding_completed": False,
    }


def load_dashboard_config() -> dict[str, Any]:
    """Load persisted multi-dashboard config (v2) with auto-migration from legacy v1 layout."""
    path = get_dashboard_config_path()
    if not path.is_file():
        return _empty_dashboard_config()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return _empty_dashboard_config()

        profile_preset = _sanitize_profile_preset(data.get("profile_preset"), strict=False)
        onboarding_completed = bool(data.get("onboarding_completed", False))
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

        # Auto-migrate v1 -> v2 from legacy summary_layout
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
    except Exception:
        return _empty_dashboard_config()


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
    """Persist multi-dashboard config (v2) atomically in local-only dashboard.json."""
    current = load_dashboard_config()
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
        next_onboarding = bool(onboarding_completed)

    next_layout: Optional[dict[str, Any]] = None
    if next_dashboards:
        tab_ids = {t["id"] for t in next_dashboards}
        if next_active_id not in tab_ids:
            next_active_id = next_dashboards[0]["id"]
        next_layout = next(t["layout"] for t in next_dashboards if t["id"] == next_active_id)
    else:
        next_active_id = None

    path = get_dashboard_config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "version": DASHBOARD_SCHEMA_VERSION,
        "profile_preset": next_profile_preset,
        "active_dashboard_id": next_active_id,
        "dashboards": next_dashboards,
        "summary_layout": next_layout,
        "onboarding_completed": next_onboarding,
    }
    raw = json.dumps(payload, indent=2) + "\n"
    fd, tmp_name = tempfile.mkstemp(prefix=".dash_", suffix=".json.tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(raw)
            fh.flush()
            os.fsync(fh.fileno())
        safe_chmod(tmp_name, 0o600)
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise

    return {
        "version": DASHBOARD_SCHEMA_VERSION,
        "profile_preset": next_profile_preset,
        "active_dashboard_id": next_active_id,
        "dashboards": next_dashboards,
        "summary_layout": next_layout,
        "customized": next_layout is not None,
        "onboarding_completed": next_onboarding,
    }


def get_custom_storage_label() -> str:
    """Return display label for the folder-picker root (CUSTOM_STORAGE_DIR, $HOME by default)."""
    raw = (get_settings().custom_storage_label or "Custom Folder").strip()
    if len(raw) > 1:
        raw = raw.rstrip("/\\")
    return raw or "Custom Folder"


def _looks_like_home_root(directory: Path) -> bool:
    """Detect OS user home directories so configs aren't saved straight into ~ root."""
    try:
        if directory.resolve() == Path.home().resolve():
            return True
    except OSError:
        pass
    markers = ("Desktop", "Documents", "Downloads", "Library")
    hits = 0
    for name in markers:
        try:
            if (directory / name).is_dir():
                hits += 1
        except OSError:
            continue
    return hits >= 2


def is_custom_storage_mounted() -> bool:
    """Return True when the folder-picker root is enabled and exists."""
    cfg = get_settings()
    enabled = str(cfg.custom_storage_enabled or "").strip().lower() in ("1", "true", "yes", "on")
    return enabled and Path(cfg.custom_storage_dir).is_dir()


def _iter_visible_subdirs(directory: Path) -> list[Path]:
    """Return sorted non-hidden child directories, skipping unreadable entries or broken links."""
    dirs: list[Path] = []
    for entry in directory.iterdir():
        if entry.name.startswith("."):
            continue
        try:
            if entry.is_dir():
                dirs.append(entry)
        except OSError:
            continue
    return sorted(dirs, key=lambda e: e.name.lower())


def list_custom_storage_folders() -> list[str]:
    """List top-level non-hidden directories inside the mounted custom storage folder."""
    if not is_custom_storage_mounted():
        return []
    root = Path(get_settings().custom_storage_dir)
    try:
        return [entry.name for entry in _iter_visible_subdirs(root)]
    except OSError:
        return []


def _sanitize_custom_subfolder(raw: str) -> str:
    s = raw.strip()
    label = get_custom_storage_label()
    for prefix in (label, "Custom Folder"):
        pattern = rf"^{re.escape(prefix)}\s*[/\\]+"
        if re.match(pattern, s, flags=re.IGNORECASE):
            s = re.sub(pattern, "", s, count=1, flags=re.IGNORECASE)
            break
        if s.lower() == prefix.lower():
            return ""
    s = s.strip("/\\")
    if not s:
        return ""
    return sanitize_subfolder(s)


def _sanitize_custom_abs_path(raw: str) -> Path:
    """Validate an explicit OS directory path selected via native desktop dialog."""
    s = raw.strip()
    if not s:
        raise ValueError("Custom folder path cannot be empty.")
    candidate = Path(s).expanduser()
    if not candidate.is_absolute():
        raise ValueError("Custom folder path must be an absolute path.")
    for part in candidate.parts:
        if part in ("/", "\\", ""):
            continue
        if part in (".", "..") or part.startswith("."):
            raise ValueError(f"Invalid folder segment: {part!r}")
    resolved = candidate.resolve()
    for part in resolved.parts:
        if part in ("/", "\\", ""):
            continue
        if part in (".", "..") or part.startswith("."):
            raise ValueError(f"Invalid resolved folder segment: {part!r}")
    if resolved == resolved.parent:
        raise ValueError("Cannot use filesystem root as config storage folder.")
    if _looks_like_home_root(resolved):
        raise ValueError("Please choose a subfolder instead of your home root directory.")
    return resolved


def resolve_custom_configs_dir(configs_subfolder: str) -> Path:
    """Resolve and validate a config directory inside the mounted custom storage directory."""
    clean = _sanitize_custom_subfolder(configs_subfolder)
    root = Path(get_settings().custom_storage_dir).resolve()
    target = (root / clean).resolve() if clean else root
    if not target.is_relative_to(root):
        raise ValueError("Folder must stay inside the custom storage directory.")
    return target


def resolve_sync_configs_dir(configs_subfolder: str) -> Path:
    """Resolve and validate a config directory strictly inside the mounted sync root."""
    clean = sanitize_subfolder(configs_subfolder)
    cfg = get_settings()
    root = Path(cfg.icloud_root_dir).resolve()
    target = (root / clean).resolve()
    if not target.is_relative_to(root):
        raise ValueError("Folder must stay inside the sync root directory.")
    return target


def load_storage_settings() -> dict[str, Any]:
    """Load persisted storage mode and sync subfolder pointer from local storage.json."""
    cfg = get_settings()
    mode = "local"
    subfolder = DEFAULT_SYNC_CONFIGS_SUBFOLDER
    custom_path: Optional[str] = None
    path = Path(cfg.storage_config_path)
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                raw_mode = data.get("mode")
                if raw_mode in ("local", "sync_root", "custom_root"):
                    mode = raw_mode
                raw_custom_path = data.get("custom_path")
                if mode == "custom_root" and isinstance(raw_custom_path, str) and raw_custom_path.strip():
                    try:
                        custom_path = str(_sanitize_custom_abs_path(raw_custom_path))
                    except ValueError:
                        custom_path = None
                raw_sub = data.get("configs_subfolder")
                if isinstance(raw_sub, str):
                    if mode == "custom_root":
                        subfolder = _sanitize_custom_subfolder(raw_sub)
                    elif raw_sub.strip():
                        subfolder = sanitize_subfolder(raw_sub)
                elif mode == "custom_root":
                    subfolder = ""
        except Exception:
            pass
    if mode == "sync_root" and subfolder.lower() == _LEGACY_CONFIGS_SUBFOLDER.lower():
        legacy_dir = Path(cfg.icloud_root_dir) / subfolder
        has_legacy_configs = legacy_dir.is_dir() and (
            any((legacy_dir / name).is_file() for name in MANAGED_CONFIG_FILES)
            or bool(_find_icloud_stubs(legacy_dir))
        )
        if not has_legacy_configs:
            subfolder = DEFAULT_SYNC_CONFIGS_SUBFOLDER
    return {
        "mode": mode,
        "configs_subfolder": subfolder,
        "custom_path": custom_path,
    }


def get_active_config_dir() -> Path:
    """Return the currently active directory holding synced user configs."""
    settings = load_storage_settings()
    cfg = get_settings()
    if settings["mode"] == "custom_root":
        raw_custom_path = settings.get("custom_path")
        if raw_custom_path:
            target = Path(raw_custom_path)
            if target.is_dir():
                return target
        if is_custom_storage_mounted():
            try:
                return resolve_custom_configs_dir(settings["configs_subfolder"])
            except ValueError:
                pass
    if settings["mode"] == "sync_root" and Path(cfg.icloud_root_dir).exists():
        try:
            return resolve_sync_configs_dir(settings["configs_subfolder"])
        except ValueError:
            pass
    return get_local_config_dir()


def _resolve_managed_config_path(filename: str) -> Path:
    """Resolve a managed config file path, honoring explicit Settings overrides."""
    cfg = get_settings()
    field_name = _MANAGED_CONFIG_FIELDS[filename]
    configured = Path(getattr(cfg, field_name))
    if configured != cfg.default_path(field_name):
        return configured
    return get_active_config_dir() / filename


def get_athlete_config_path() -> Path:
    """Resolve active athlete.yaml path, honoring explicit settings overrides."""
    return _resolve_managed_config_path("athlete.yaml")


def get_journal_tags_path() -> Path:
    """Resolve active journal_tags.json path, honoring explicit settings overrides."""
    return _resolve_managed_config_path("journal_tags.json")


def get_journal_entries_path() -> Path:
    """Resolve active journal.json path, honoring explicit settings overrides."""
    return _resolve_managed_config_path("journal.json")


def get_training_plan_path() -> Path:
    """Resolve active training_plan.json path, honoring explicit settings overrides."""
    return _resolve_managed_config_path("training_plan.json")


def get_display_config_path(filename: Optional[str] = None) -> str:
    """Return human-readable active config directory (or file) path for UI display."""
    settings = load_storage_settings()
    cfg = get_settings()
    if settings["mode"] == "custom_root":
        raw_custom_path = settings.get("custom_path")
        if raw_custom_path and Path(raw_custom_path).is_dir():
            base = str(raw_custom_path)
            return f"{base}/{filename}" if filename else base
        if is_custom_storage_mounted():
            label = get_custom_storage_label()
            sub = settings["configs_subfolder"]
            base = f"{label}/{sub}" if sub else label
            return f"{base}/{filename}" if filename else base
    if settings["mode"] == "sync_root" and Path(cfg.icloud_root_dir).exists():
        base = f"{get_sync_root_label()}/{settings['configs_subfolder']}"
        return f"{base}/{filename}" if filename else base
    return f"config/{filename}" if filename else "config"


def _list_dir_managed_files(directory: Path) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for name in MANAGED_CONFIG_FILES:
        file_path = directory / name
        if file_path.is_file():
            try:
                st = file_path.stat()
                mod_iso = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat()
                items.append(
                    {
                        "name": name,
                        "exists": True,
                        "size_bytes": int(st.st_size),
                        "modified_at": mod_iso,
                    }
                )
            except OSError:
                items.append({"name": name, "exists": True, "size_bytes": None, "modified_at": None})
        else:
            items.append({"name": name, "exists": False, "size_bytes": None, "modified_at": None})
    return items


def _find_icloud_stubs(directory: Path) -> list[str]:
    if not directory.exists():
        return []
    stubs: list[str] = []
    for name in MANAGED_CONFIG_FILES:
        stub_path = directory / f".{name}.icloud"
        if stub_path.exists():
            stubs.append(name)
    return stubs


def get_storage_status() -> dict[str, Any]:
    """Return current storage mode, mounted status, managed files, and iCloud stub alerts."""
    cfg = get_settings()
    settings = load_storage_settings()
    active_dir = get_active_config_dir()
    sync_root_mounted = Path(cfg.icloud_root_dir).exists()

    return {
        "mode": settings["mode"],
        "configs_subfolder": settings["configs_subfolder"],
        "custom_path": settings.get("custom_path"),
        "default_configs_subfolder": DEFAULT_SYNC_CONFIGS_SUBFOLDER,
        "default_sync_data_subfolder": DEFAULT_SYNC_DATA_SUBFOLDER,
        "active_display_path": get_display_config_path(),
        "sync_root_label": get_sync_root_label(),
        "sync_root_mounted": sync_root_mounted,
        "available_folders": list_icloud_folders(),
        "custom_storage_mounted": is_custom_storage_mounted(),
        "custom_storage_label": get_custom_storage_label(),
        "custom_available_folders": list_custom_storage_folders(),
        "managed_files": _list_dir_managed_files(active_dir),
        "local_only_files": list(LOCAL_ONLY_CONFIG_FILES),
        "icloud_stubs": _find_icloud_stubs(active_dir),
    }


def _resolve_target_dir(
    mode: str,
    configs_subfolder: Optional[str],
    custom_path: Optional[str] = None,
) -> tuple[Path, str, str, Optional[str]]:
    if mode not in ("local", "sync_root", "custom_root"):
        raise ValueError("Storage mode must be 'local', 'sync_root', or 'custom_root'.")
    current_settings = load_storage_settings()
    cfg = get_settings()

    if mode == "custom_root":
        if custom_path is not None and custom_path.strip():
            target_dir = _sanitize_custom_abs_path(custom_path)
            resolved_str = str(target_dir)
            return target_dir, "", resolved_str, resolved_str
        if not is_custom_storage_mounted():
            raise ValueError("Custom storage folder is not mounted.")
        if configs_subfolder is not None:
            clean_subfolder = _sanitize_custom_subfolder(configs_subfolder)
        elif current_settings["mode"] == "custom_root":
            clean_subfolder = str(current_settings["configs_subfolder"])
        else:
            clean_subfolder = ""
        target_dir = resolve_custom_configs_dir(clean_subfolder)
        label = get_custom_storage_label()
        display_path = f"{label}/{clean_subfolder}" if clean_subfolder else label
        return target_dir, clean_subfolder, display_path, None

    if mode == "sync_root":
        if not Path(cfg.icloud_root_dir).exists():
            raise ValueError("Sync root folder is not mounted.")
        fallback_sub = (
            str(current_settings["configs_subfolder"])
            if current_settings["configs_subfolder"]
            else DEFAULT_SYNC_CONFIGS_SUBFOLDER
        )
        raw_sub = configs_subfolder if configs_subfolder is not None else fallback_sub
        clean_subfolder = sanitize_subfolder(raw_sub)
        target_dir = resolve_sync_configs_dir(clean_subfolder)
        display_path = f"{get_sync_root_label()}/{clean_subfolder}"
        return target_dir, clean_subfolder, display_path, None

    clean_subfolder = (
        sanitize_subfolder(configs_subfolder)
        if configs_subfolder is not None and configs_subfolder.strip()
        else (
            str(current_settings["configs_subfolder"])
            if current_settings["configs_subfolder"]
            else DEFAULT_SYNC_CONFIGS_SUBFOLDER
        )
    )
    return get_local_config_dir(), clean_subfolder, "config", None


def inspect_storage_target(
    mode: str,
    configs_subfolder: Optional[str] = None,
    custom_path: Optional[str] = None,
) -> dict[str, Any]:
    """Inspect a candidate storage target and report whether existing config files conflict."""
    target_dir, clean_subfolder, display_path, resolved_custom_path = _resolve_target_dir(
        mode,
        configs_subfolder,
        custom_path=custom_path,
    )
    current_dir = get_active_config_dir()
    try:
        same_as_current = target_dir.resolve() == current_dir.resolve()
    except OSError:
        same_as_current = target_dir == current_dir

    target_exists = target_dir.exists()
    target_files = [item for item in _list_dir_managed_files(target_dir) if item["exists"]] if target_exists else []
    current_files = [item for item in _list_dir_managed_files(current_dir) if item["exists"]]
    stubs = _find_icloud_stubs(target_dir) if target_exists else []
    has_conflict = (not same_as_current) and (len(target_files) > 0 or len(stubs) > 0)

    return {
        "mode": mode,
        "configs_subfolder": clean_subfolder,
        "custom_path": resolved_custom_path,
        "target_display_path": display_path,
        "target_exists": target_exists,
        "same_as_current": same_as_current,
        "target_files": target_files,
        "current_files": current_files,
        "icloud_stubs": stubs,
        "has_conflict": has_conflict,
    }


def _atomic_copy_file(src: Path, dst: Path) -> None:
    data = src.read_bytes()
    dst.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{dst.stem}_", suffix=f"{dst.suffix}.tmp", dir=str(dst.parent))
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        safe_chmod(tmp_name, 0o600)
        os.replace(tmp_name, dst)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def _atomic_write_storage_settings(
    mode: str,
    configs_subfolder: str,
    custom_path: Optional[str] = None,
) -> None:
    cfg = get_settings()
    storage_path = Path(cfg.storage_config_path)
    storage_path.parent.mkdir(parents=True, exist_ok=True)
    payload: dict[str, Any] = {"mode": mode, "configs_subfolder": configs_subfolder}
    if mode == "custom_root" and custom_path:
        payload["custom_path"] = custom_path
    raw = json.dumps(payload, indent=2) + "\n"
    fd, tmp_name = tempfile.mkstemp(prefix=".storage_", suffix=".json.tmp", dir=str(storage_path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(raw)
            fh.flush()
            os.fsync(fh.fileno())
        safe_chmod(tmp_name, 0o600)
        os.replace(tmp_name, storage_path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def apply_storage_settings(
    mode: str,
    configs_subfolder: Optional[str] = None,
    strategy: str = "auto",
    set_sync_data_subfolder: Optional[str] = None,
    custom_path: Optional[str] = None,
) -> dict[str, Any]:
    """Move config storage location cleanly, removing old duplicates only after durable commit."""
    if strategy not in ("auto", "copy_to_target", "use_existing", "overwrite_target"):
        raise ValueError("Invalid migration strategy.")

    preview = inspect_storage_target(mode, configs_subfolder, custom_path=custom_path)
    if strategy == "auto" and preview["has_conflict"]:
        raise StorageConflictError(
            "Target folder already contains existing configuration files.",
            preview,
        )

    target_dir, clean_subfolder, _, resolved_custom_path = _resolve_target_dir(
        mode,
        configs_subfolder,
        custom_path=custom_path,
    )
    current_dir = get_active_config_dir()
    target_dir.mkdir(parents=True, exist_ok=True)

    copied_files: list[str] = []
    removed_source_files: list[str] = []
    should_move = False

    if preview["same_as_current"]:
        applied_strategy = "unchanged"
    elif strategy == "use_existing":
        applied_strategy = "use_existing"
    else:
        should_move = True
        applied_strategy = "overwrite_target" if strategy == "overwrite_target" else "copy_to_target"
        for name in MANAGED_CONFIG_FILES:
            src = current_dir / name
            if src.is_file():
                _atomic_copy_file(src, target_dir / name)
                copied_files.append(name)

    _atomic_write_storage_settings(mode, clean_subfolder, custom_path=resolved_custom_path)

    if should_move and copied_files:
        for name in copied_files:
            try:
                (current_dir / name).unlink(missing_ok=True)
                removed_source_files.append(name)
            except OSError:
                pass

    sync_res: Optional[dict[str, Any]] = None
    if set_sync_data_subfolder is not None and set_sync_data_subfolder.strip():
        sync_res = save_sync_settings(icloud_subfolder=set_sync_data_subfolder.strip())

    return {
        **get_storage_status(),
        "copied_files": copied_files,
        "removed_source_files": removed_source_files,
        "strategy_applied": applied_strategy,
        "sync_settings": sync_res,
    }


def _resolve_browse_root_and_dir(root_kind: str, subpath: str = "") -> tuple[Path, str, str, Path]:
    if root_kind not in ("sync_root", "custom_root"):
        raise ValueError("Browse root must be 'sync_root' or 'custom_root'.")
    cfg = get_settings()
    if root_kind == "custom_root":
        if not is_custom_storage_mounted():
            raise ValueError("Custom storage folder is not mounted.")
        root = Path(cfg.custom_storage_dir).resolve()
        label = get_custom_storage_label()
        clean_sub = _sanitize_custom_subfolder(subpath) if subpath.strip() else ""
    else:
        raw_root = Path(cfg.icloud_root_dir)
        if not raw_root.is_dir():
            raise ValueError("Sync root folder is not mounted.")
        root = raw_root.resolve()
        label = get_sync_root_label()
        clean_sub = sanitize_subfolder(subpath) if subpath.strip() else ""

    target = (root / clean_sub).resolve() if clean_sub else root
    if not target.is_relative_to(root):
        raise ValueError("Folder must stay inside the sync root directory.")
    if not target.is_dir():
        raise ValueError("Directory not found.")
    return root, label, clean_sub, target


def browse_storage_directory(root_kind: str, subpath: str = "") -> dict[str, Any]:
    """List non-hidden subfolders inside a mounted sync root or custom storage root."""
    _root, label, clean_sub, target = _resolve_browse_root_and_dir(root_kind, subpath)

    try:
        entries = _iter_visible_subdirs(target)
    except OSError as exc:
        raise ValueError(f"Unable to list directory: {exc}") from exc

    folders: list[dict[str, Any]] = []
    for entry in entries:
        child_sub = f"{clean_sub}/{entry.name}" if clean_sub else entry.name
        try:
            has_configs = any((entry / f).is_file() for f in MANAGED_CONFIG_FILES)
        except OSError:
            has_configs = False
        folders.append(
            {
                "name": entry.name,
                "subpath": child_sub,
                "has_configs": has_configs,
            }
        )

    parts = [p for p in clean_sub.split("/") if p]
    parent_subpath = "/".join(parts[:-1]) if len(parts) > 1 else ""
    current_config_files = [f for f in MANAGED_CONFIG_FILES if (target / f).is_file()]
    display_path = f"{label}/{clean_sub}" if clean_sub else label

    can_select_current = (
        not _looks_like_home_root(target)
        if (root_kind == "custom_root" and not clean_sub)
        else bool(clean_sub)
    )

    return {
        "root_kind": root_kind,
        "root_label": label,
        "subpath": clean_sub,
        "display_path": display_path,
        "parent_subpath": parent_subpath,
        "can_go_up": bool(clean_sub),
        "can_select_current": can_select_current,
        "folders": folders,
        "current_config_files": current_config_files,
    }


def create_storage_directory(root_kind: str, parent_subpath: str, folder_name: str) -> dict[str, Any]:
    """Create a new subfolder under a mounted sync root and return the refreshed listing."""
    name = folder_name.strip()
    if not name or len(name) > 100:
        raise ValueError("Folder name must be 1-100 characters.")
    if "/" in name or "\\" in name or name in (".", "..") or name.startswith("."):
        raise ValueError(f"Invalid folder name: {name!r}")

    root, _label, clean_parent, parent_dir = _resolve_browse_root_and_dir(root_kind, parent_subpath)
    new_dir = (parent_dir / name).resolve()
    if not new_dir.is_relative_to(root):
        raise ValueError("Folder must stay inside the sync root directory.")
    new_dir.mkdir(parents=True, exist_ok=True)

    new_sub = f"{clean_parent}/{name}" if clean_parent else name
    return browse_storage_directory(root_kind, new_sub)
