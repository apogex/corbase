"""Local machine-scoped configuration stored in <config_dir>/device.json."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any, Optional

from app.config import get_settings
from app.config_store.registry import CONFIG_VERSION
from app.fs_atomic import atomic_write_json

logger = logging.getLogger(__name__)

DEFAULT_SYNC_ROOT_BASE = "Corbase"
DEFAULT_SYNC_CONFIGS_SUBFOLDER = "Corbase/Configs"
DEFAULT_SYNC_DATA_SUBFOLDER = "Corbase/Sync Data"


def get_local_config_dir() -> Path:
    """Return the local OS config directory rooted at Settings.config_dir."""
    return Path(get_settings().config_dir)


def get_device_config_path() -> Path:
    """Return path to local-only device.json."""
    return get_local_config_dir() / "device.json"


def _default_storage_section() -> dict[str, Any]:
    return {
        "mode": "local",
        "configs_subfolder": DEFAULT_SYNC_CONFIGS_SUBFOLDER,
        "custom_path": None,
    }


def _default_sync_section() -> dict[str, Any]:
    cfg = get_settings()
    return {
        "icloud_subfolder": str(cfg.default_icloud_subfolder or DEFAULT_SYNC_DATA_SUBFOLDER).strip()
        or DEFAULT_SYNC_DATA_SUBFOLDER,
        "watch_icloud": bool(cfg.default_watch_icloud),
        "watch_custom_folder": bool(cfg.default_watch_custom_folder),
        "custom_sync_path": str(cfg.default_custom_sync_path or ""),
        "watch_downloads": bool(cfg.default_watch_downloads),
        "downloads_prefix": str(cfg.default_downloads_prefix or "corbase-"),
        "xml_replace_window": False,
        "xml_replace_window_days": 90,
    }


def _default_layout_section() -> dict[str, Any]:
    return {
        "sidebar_collapsed": False,
        "sidebar_width": 260,
        "ai_drawer_width": 384,
    }


VALID_AI_PROVIDERS = ("gemini", "ollama", "openai", "anthropic", "openrouter", "custom")


def _default_ai_device_section() -> dict[str, Any]:
    return {
        "active_provider": "gemini",
        "local_only_lock": False,
        "providers": {
            "ollama": {"base_url": "http://127.0.0.1:11434", "num_ctx": None, "allow_lan": False},
            "custom": {"base_url": "", "allow_lan": False},
        },
    }


def _normalize_ai_device_section(raw_ai: Any) -> dict[str, Any]:
    defaults = _default_ai_device_section()
    out: dict[str, Any] = {
        "active_provider": defaults["active_provider"],
        "local_only_lock": False,
        "providers": {
            "ollama": dict(defaults["providers"]["ollama"]),
            "custom": dict(defaults["providers"]["custom"]),
        },
    }
    if not isinstance(raw_ai, dict):
        return out
    ap = raw_ai.get("active_provider")
    if isinstance(ap, str) and ap in VALID_AI_PROVIDERS:
        out["active_provider"] = ap
    if isinstance(raw_ai.get("local_only_lock"), bool):
        out["local_only_lock"] = raw_ai["local_only_lock"]
    raw_provs = raw_ai.get("providers")
    if isinstance(raw_provs, dict):
        raw_ol = raw_provs.get("ollama")
        if isinstance(raw_ol, dict):
            if isinstance(raw_ol.get("base_url"), str):
                out["providers"]["ollama"]["base_url"] = raw_ol["base_url"].strip() or "http://127.0.0.1:11434"
            nc = raw_ol.get("num_ctx")
            if isinstance(nc, int) and not isinstance(nc, bool) and 2048 <= nc <= 131072:
                out["providers"]["ollama"]["num_ctx"] = nc
            elif nc is None:
                out["providers"]["ollama"]["num_ctx"] = None
            if isinstance(raw_ol.get("allow_lan"), bool):
                out["providers"]["ollama"]["allow_lan"] = raw_ol["allow_lan"]
        raw_cu = raw_provs.get("custom")
        if isinstance(raw_cu, dict):
            if isinstance(raw_cu.get("base_url"), str):
                out["providers"]["custom"]["base_url"] = raw_cu["base_url"].strip()
            if isinstance(raw_cu.get("allow_lan"), bool):
                out["providers"]["custom"]["allow_lan"] = raw_cu["allow_lan"]
    return out


def default_device_config() -> dict[str, Any]:
    return {
        "version": CONFIG_VERSION,
        "onboarding_completed": False,
        "storage": _default_storage_section(),
        "sync": _default_sync_section(),
        "layout": _default_layout_section(),
        "ai": _default_ai_device_section(),
    }


def _read_device_file(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception as exc:
        logger.warning("Failed to parse device config from %s: %s", path, exc)
        return {}


def load_device_config() -> dict[str, Any]:
    """Load device.json merged with safe defaults."""
    raw = _read_device_file(get_device_config_path())
    storage_defaults = _default_storage_section()
    raw_storage = raw.get("storage")
    storage: dict[str, Any] = {**storage_defaults}
    if isinstance(raw_storage, dict):
        if raw_storage.get("mode") in ("local", "sync_root", "custom_root"):
            storage["mode"] = raw_storage["mode"]
        if isinstance(raw_storage.get("configs_subfolder"), str):
            storage["configs_subfolder"] = raw_storage["configs_subfolder"]
        if isinstance(raw_storage.get("custom_path"), str) and raw_storage["custom_path"].strip():
            storage["custom_path"] = raw_storage["custom_path"].strip()
        elif raw_storage.get("custom_path") is None:
            storage["custom_path"] = None

    sync_defaults = _default_sync_section()
    raw_sync = raw.get("sync")
    sync: dict[str, Any] = {**sync_defaults}
    if isinstance(raw_sync, dict):
        for key in (
            "icloud_subfolder",
            "watch_icloud",
            "watch_custom_folder",
            "custom_sync_path",
            "watch_downloads",
            "downloads_prefix",
            "xml_replace_window",
            "xml_replace_window_days",
        ):
            if key in raw_sync:
                sync[key] = raw_sync[key]

    layout_defaults = _default_layout_section()
    raw_layout = raw.get("layout")
    layout: dict[str, Any] = {**layout_defaults}
    if isinstance(raw_layout, dict):
        if isinstance(raw_layout.get("sidebar_collapsed"), bool):
            layout["sidebar_collapsed"] = raw_layout["sidebar_collapsed"]
        for num_key, lo, hi in (("sidebar_width", 180, 520), ("ai_drawer_width", 320, 720)):
            val = raw_layout.get(num_key)
            if isinstance(val, (int, float)) and not isinstance(val, bool):
                layout[num_key] = max(lo, min(hi, int(round(val))))

    return {
        "version": CONFIG_VERSION,
        "onboarding_completed": bool(raw.get("onboarding_completed", False)),
        "storage": storage,
        "sync": sync,
        "layout": layout,
        "ai": _normalize_ai_device_section(raw.get("ai")),
    }


def save_device_config(
    *,
    onboarding_completed: Optional[bool] = None,
    storage: Optional[dict[str, Any]] = None,
    sync: Optional[dict[str, Any]] = None,
    layout: Optional[dict[str, Any]] = None,
    ai: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Atomically update device.json (always version: 1, mode 0o600)."""
    current = load_device_config()
    if onboarding_completed is not None:
        current["onboarding_completed"] = bool(onboarding_completed)
    if storage is not None:
        current["storage"] = {
            "mode": storage.get("mode", "local"),
            "configs_subfolder": storage.get("configs_subfolder", DEFAULT_SYNC_CONFIGS_SUBFOLDER),
            "custom_path": storage.get("custom_path") if storage.get("mode") == "custom_root" else None,
        }
    if sync is not None:
        # Never persist runtime sync timestamps in device.json
        cleaned_sync = {k: v for k, v in sync.items() if k != "corbase_ios_last_sync_at"}
        current["sync"] = {**_default_sync_section(), **cleaned_sync}
    if layout is not None:
        current["layout"] = {**_default_layout_section(), **layout}
    if ai is not None:
        current["ai"] = _normalize_ai_device_section(ai)
    current["version"] = CONFIG_VERSION

    atomic_write_json(get_device_config_path(), current, mode=0o600)
    return current


def get_onboarding_completed() -> bool:
    return bool(load_device_config()["onboarding_completed"])


def set_onboarding_completed(completed: bool) -> bool:
    return bool(save_device_config(onboarding_completed=bool(completed))["onboarding_completed"])


def load_device_sync_section() -> dict[str, Any]:
    return dict(load_device_config()["sync"])


def save_device_sync_section(sync_section: dict[str, Any]) -> dict[str, Any]:
    return dict(save_device_config(sync=sync_section)["sync"])


def load_device_ai_config() -> dict[str, Any]:
    return _normalize_ai_device_section(load_device_config().get("ai"))


def save_device_ai_config(
    *,
    active_provider: Optional[str] = None,
    local_only_lock: Optional[bool] = None,
    provider_id: Optional[str] = None,
    base_url: Optional[str] = None,
    num_ctx: Optional[int] = None,
    clear_num_ctx: bool = False,
    allow_lan: Optional[bool] = None,
) -> dict[str, Any]:
    current = load_device_ai_config()
    if active_provider is not None:
        if active_provider not in VALID_AI_PROVIDERS:
            raise ValueError(f"Invalid AI provider: {active_provider!r}.")
        current["active_provider"] = active_provider
    if local_only_lock is not None:
        current["local_only_lock"] = bool(local_only_lock)
    if provider_id in ("ollama", "custom"):
        p_cfg = dict(current["providers"][provider_id])
        if base_url is not None:
            p_cfg["base_url"] = base_url.strip()
        if allow_lan is not None:
            p_cfg["allow_lan"] = bool(allow_lan)
        if provider_id == "ollama":
            if clear_num_ctx:
                p_cfg["num_ctx"] = None
            elif num_ctx is not None:
                p_cfg["num_ctx"] = int(num_ctx)
        current["providers"][provider_id] = p_cfg
    return dict(save_device_config(ai=current)["ai"])


def save_device_storage_section(
    mode: str,
    configs_subfolder: str,
    custom_path: Optional[str] = None,
) -> dict[str, Any]:
    return dict(
        save_device_config(
            storage={
                "mode": mode,
                "configs_subfolder": configs_subfolder,
                "custom_path": custom_path if mode == "custom_root" else None,
            }
        )["storage"]
    )
