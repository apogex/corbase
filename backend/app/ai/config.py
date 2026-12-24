"""Persistent AI settings (Gemini API key & model) with .env fallback."""

from __future__ import annotations

import json
import os
import re
import tempfile
from pathlib import Path
from typing import Any, Optional

from app.config import get_settings

_MODEL_RE = re.compile(r"^(?:models/)?[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")
VALID_RESPONSE_STYLES = ("concise", "detailed")


def sanitize_response_style(raw: str) -> str:
    """Validate AI response style preference ('concise' or 'detailed')."""
    s = (raw or "").strip().lower()
    if s not in VALID_RESPONSE_STYLES:
        raise ValueError("Invalid response_style. Use 'concise' or 'detailed'.")
    return s

AVAILABLE_MODELS: list[dict[str, str]] = [
    {"id": "gemini-3.1-pro-preview", "label": "Gemini 3.1 Pro Preview", "tier": "pro"},
    {"id": "gemini-3-flash-preview", "label": "Gemini 3 Flash Preview", "tier": "flash"},
    {"id": "gemini-2.5-pro", "label": "Gemini 2.5 Pro", "tier": "pro"},
    {"id": "gemini-2.5-flash", "label": "Gemini 2.5 Flash", "tier": "flash"},
    {"id": "gemini-2.5-flash-lite", "label": "Gemini 2.5 Flash-Lite", "tier": "lite"},
]


def sanitize_model_name(raw: str) -> str:
    """Validate a Gemini model identifier."""
    s = raw.strip()
    if not s or len(s) > 80 or ".." in s or not _MODEL_RE.match(s):
        raise ValueError(
            "Invalid Gemini model name. Use 1-80 characters of letters, digits, '.', '_', or '-'."
        )
    return s


def sanitize_enabled_models(raw: list[str]) -> list[str]:
    """Validate and deduplicate a list of Gemini model identifiers."""
    cleaned: list[str] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, str):
            raise ValueError("Each enabled model must be a string.")
        norm = sanitize_model_name(item)
        if norm not in seen:
            seen.add(norm)
            cleaned.append(norm)
    return cleaned


def mask_api_key(key: str) -> Optional[str]:
    """Return a non-sensitive preview of an API key."""
    s = key.strip()
    if not s:
        return None
    if len(s) < 8:
        return "••••"
    return f"{s[:4]}...{s[-4:]}"


def _read_ai_file(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def load_ai_settings() -> dict[str, Any]:
    """Load effective Gemini API key and model (UI config/ai.json overrides .env)."""
    cfg = get_settings()
    file_data = _read_ai_file(Path(cfg.ai_config_path))

    ui_key = file_data.get("api_key")
    ui_key_clean = ui_key.strip() if isinstance(ui_key, str) else ""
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

    default_model = (cfg.gemini_model or "gemini-2.5-pro").strip() or "gemini-2.5-pro"
    ui_model = file_data.get("model")
    if isinstance(ui_model, str) and ui_model.strip():
        try:
            model = sanitize_model_name(ui_model)
        except ValueError:
            model = default_model
    else:
        model = default_model

    enabled_models: list[str] = []
    raw_enabled = file_data.get("enabled_models")
    if isinstance(raw_enabled, list):
        seen_enabled: set[str] = set()
        for item in raw_enabled:
            if isinstance(item, str) and item.strip():
                try:
                    norm = sanitize_model_name(item)
                except ValueError:
                    continue
                if norm not in seen_enabled:
                    seen_enabled.add(norm)
                    enabled_models.append(norm)

    raw_style = file_data.get("response_style")
    if isinstance(raw_style, str) and raw_style.strip().lower() in VALID_RESPONSE_STYLES:
        response_style = raw_style.strip().lower()
    else:
        response_style = "concise"

    raw_share_journal = file_data.get("share_journal_with_ai")
    share_journal_with_ai = raw_share_journal if isinstance(raw_share_journal, bool) else True

    return {
        "api_key": api_key,
        "key_source": key_source,
        "has_ui_key": bool(ui_key_clean),
        "has_env_key": bool(env_key_clean),
        "model": model,
        "response_style": response_style,
        "share_journal_with_ai": share_journal_with_ai,
        "enabled_models": enabled_models,
    }


def get_public_ai_settings() -> dict[str, Any]:
    """Return UI-safe AI settings without exposing the raw API key."""
    resolved = load_ai_settings()
    return {
        "configured": bool(resolved["api_key"]),
        "key_source": resolved["key_source"],
        "key_masked": mask_api_key(resolved["api_key"]),
        "has_ui_key": resolved["has_ui_key"],
        "has_env_key": resolved["has_env_key"],
        "model": resolved["model"],
        "response_style": resolved["response_style"],
        "share_journal_with_ai": resolved["share_journal_with_ai"],
        "enabled_models": resolved["enabled_models"],
        "available_models": AVAILABLE_MODELS,
    }


def save_ai_settings(
    api_key: Optional[str] = None,
    clear_api_key: bool = False,
    model: Optional[str] = None,
    enabled_models: Optional[list[str]] = None,
    response_style: Optional[str] = None,
    share_journal_with_ai: Optional[bool] = None,
) -> dict[str, Any]:
    """Persist AI settings atomically to config/ai.json with 0o600 permissions."""
    cfg = get_settings()
    ai_path = Path(cfg.ai_config_path)
    payload = _read_ai_file(ai_path)

    if clear_api_key:
        payload.pop("api_key", None)
    elif api_key is not None:
        cleaned = api_key.strip()
        if not cleaned:
            raise ValueError("API key cannot be empty.")
        payload["api_key"] = cleaned

    if enabled_models is not None:
        cleaned_enabled = sanitize_enabled_models(enabled_models)
        payload["enabled_models"] = cleaned_enabled
        if cleaned_enabled and model is None:
            current_model = payload.get("model") or load_ai_settings()["model"]
            if current_model not in cleaned_enabled:
                payload["model"] = cleaned_enabled[0]

    if model is not None:
        clean_model = sanitize_model_name(model)
        payload["model"] = clean_model
        existing_enabled = payload.get("enabled_models")
        if isinstance(existing_enabled, list) and len(existing_enabled) > 0 and clean_model not in existing_enabled:
            payload["enabled_models"] = [*existing_enabled, clean_model]

    if response_style is not None:
        payload["response_style"] = sanitize_response_style(response_style)

    if share_journal_with_ai is not None:
        payload["share_journal_with_ai"] = bool(share_journal_with_ai)

    ai_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".ai_", suffix=".json.tmp", dir=str(ai_path.parent))
    try:
        os.chmod(tmp_name, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(json.dumps(payload, indent=2) + "\n")
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_name, ai_path)
    except Exception:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)
        raise

    return get_public_ai_settings()
