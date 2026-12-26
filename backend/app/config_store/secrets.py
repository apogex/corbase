"""Local-only secret credentials stored in <config_dir>/secrets.json (strict 0o600)."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any, Optional

from app.config import get_settings
from app.config_store.device import get_local_config_dir
from app.config_store.registry import CONFIG_VERSION
from app.fs_atomic import atomic_write_json

logger = logging.getLogger(__name__)


def get_secrets_config_path() -> Path:
    """Return path to local-only secrets.json."""
    return get_local_config_dir() / "secrets.json"


def _read_secrets_file(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception as exc:
        logger.warning("Failed to parse secrets config from %s: %s", path, exc)
        return {}


def load_secrets() -> dict[str, Any]:
    """Load secrets.json merged with safe defaults."""
    raw = _read_secrets_file(get_secrets_config_path())
    raw_key = raw.get("gemini_api_key")
    gemini_key = raw_key.strip() if isinstance(raw_key, str) else ""
    return {
        "version": CONFIG_VERSION,
        "gemini_api_key": gemini_key,
    }


def load_gemini_key_info() -> dict[str, Any]:
    """Resolve effective Gemini API key (secrets.json overrides .env GEMINI_API_KEY)."""
    cfg = get_settings()
    ui_key_clean = load_secrets()["gemini_api_key"]
    env_key_clean = (cfg.gemini_api_key or "").strip()

    if ui_key_clean:
        api_key = ui_key_clean
        key_source = "ui"
    elif env_key_clean:
        api_key = env_key_clean
        key_source = "env"
    else:
        api_key = ""
        key_source = "none"

    return {
        "api_key": api_key,
        "key_source": key_source,
        "has_ui_key": bool(ui_key_clean),
        "has_env_key": bool(env_key_clean),
    }


def save_gemini_api_key(api_key: Optional[str] = None, *, clear: bool = False) -> dict[str, Any]:
    """Persist or clear gemini_api_key in secrets.json with strict 0o600 permissions."""
    current = load_secrets()
    if clear:
        current["gemini_api_key"] = ""
    elif api_key is not None:
        cleaned = api_key.strip()
        if not cleaned:
            raise ValueError("API key cannot be empty.")
        current["gemini_api_key"] = cleaned

    payload = {
        "version": CONFIG_VERSION,
        "gemini_api_key": current["gemini_api_key"],
    }
    atomic_write_json(get_secrets_config_path(), payload, mode=0o600)
    return load_gemini_key_info()
